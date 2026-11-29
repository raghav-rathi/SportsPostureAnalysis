"""Persisted background jobs for the studio (F-04, F-05).

Long work (upload ingest, net-session scans, imports, dual-phone fusion, live sessions) runs in a thread pool so the
event loop keeps serving every other request. Job state lives in SQLite, so a page reload or a second tab sees the
same progress, and the plain-language error reaches the client. Calls to the 3D pose engine go through one queue
(`JobContext.gpu_slot`) so the GPU never runs two clips at once.
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
import threading
from typing import Any, Callable, Dict, Iterator, List, Optional
import uuid

from .db import StudioDatabase
from .errors import ApiError


class JobCancelled(Exception):
    """Raised inside a job when the user asked to cancel it."""


ErrorMapper = Callable[[Exception], Dict[str, Any]]


def default_error_mapper(exc: Exception) -> Dict[str, Any]:
    if isinstance(exc, ApiError):
        return exc.as_dict()
    return {
        "code": "analysis_failed",
        "message": "We could not finish this job.",
        "hint": "Try again. If it keeps failing, check the studio console for details.",
    }


class JobContext:
    """Handle passed to a job function for progress updates, cancellation checks and the GPU queue."""

    def __init__(self, manager: "JobManager", job_id: str) -> None:
        self.manager = manager
        self.job_id = job_id
        self.delivery_ids: List[str] = []

    def update(self, stage: Optional[str] = None, progress: Optional[float] = None, message: Optional[str] = None) -> None:
        self.check_cancelled()
        fields: Dict[str, Any] = {}
        if stage is not None:
            fields["stage"] = stage
        if progress is not None:
            fields["progress"] = round(max(0.0, min(1.0, float(progress))), 3)
        if message is not None:
            fields["message"] = message
        if fields:
            self.manager.db.update_job(self.job_id, **fields)

    def add_delivery(self, delivery_id: str) -> None:
        self.delivery_ids.append(delivery_id)
        self.manager.db.update_job(self.job_id, delivery_ids=list(self.delivery_ids))

    def check_cancelled(self) -> None:
        if self.manager.is_cancel_requested(self.job_id):
            raise JobCancelled()

    @contextmanager
    def gpu_slot(self) -> Iterator[None]:
        with self.manager.gpu_slot(self):
            yield


class JobManager:
    def __init__(self, db: StudioDatabase, error_mapper: ErrorMapper = default_error_mapper, max_workers: int = 2) -> None:
        self.db = db
        self.error_mapper = error_mapper
        self._executor = ThreadPoolExecutor(max_workers=max(1, int(max_workers)), thread_name_prefix="studio-job")
        self._gpu_lock = threading.Lock()
        self._state_lock = threading.Lock()
        self._gpu_waiting = 0
        self._gpu_active = False
        self._cancel_requested: set[str] = set()
        self.db.fail_interrupted_jobs()

    # ---- GPU queue -------------------------------------------------------------------------------------------
    @property
    def gpu_active(self) -> bool:
        return self._gpu_active

    @property
    def gpu_queue_depth(self) -> int:
        return self._gpu_waiting + (1 if self._gpu_active else 0)

    @contextmanager
    def gpu_slot(self, ctx: Optional[JobContext] = None) -> Iterator[None]:
        with self._state_lock:
            ahead = self._gpu_waiting + (1 if self._gpu_active else 0)
            self._gpu_waiting += 1
        try:
            if ahead and ctx is not None:
                ctx.update(message=f"Waiting for the 3D pose engine ({ahead} clip{'s' if ahead != 1 else ''} ahead).")
            while not self._gpu_lock.acquire(timeout=1.0):
                if ctx is not None:
                    ctx.check_cancelled()
        finally:
            with self._state_lock:
                self._gpu_waiting -= 1
        self._gpu_active = True
        try:
            yield
        finally:
            self._gpu_active = False
            self._gpu_lock.release()

    # ---- lifecycle -------------------------------------------------------------------------------------------
    def submit(
        self,
        kind: str,
        fn: Callable[[JobContext], Optional[Dict[str, Any]]],
        *,
        session_id: Optional[str] = None,
        bowler_id: Optional[str] = None,
        message: str = "Waiting to start.",
        params: Optional[Dict[str, Any]] = None,
        on_abort: Optional[Callable[[], None]] = None,
    ) -> str:
        """Queue `fn`. `on_abort` runs when the job is cancelled before `fn` starts (so `fn`'s own cleanup never ran),
        for example to delete the uploaded video the job would have consumed."""
        job_id = f"job_{uuid.uuid4().hex[:12]}"
        self.db.create_job(job_id, kind=kind, session_id=session_id, bowler_id=bowler_id, message=message, params=params or {})
        self._executor.submit(self._run, job_id, fn, on_abort)
        return job_id

    def _run(
        self,
        job_id: str,
        fn: Callable[[JobContext], Optional[Dict[str, Any]]],
        on_abort: Optional[Callable[[], None]] = None,
    ) -> None:
        ctx = JobContext(self, job_id)
        started = False
        try:
            ctx.check_cancelled()
            self.db.update_job(job_id, status="running", message="Starting.")
            started = True
            result = fn(ctx) or {}
            # No cancel check here: once `fn` returned, its work is committed and the job is done.
            self.db.update_job(
                job_id,
                status="done",
                stage="done",
                progress=1.0,
                message=str(result.pop("_message", "Finished.")),
                result=result,
                delivery_ids=list(ctx.delivery_ids),
            )
        except JobCancelled:
            self.db.update_job(job_id, status="cancelled", message="Cancelled.", delivery_ids=list(ctx.delivery_ids))
        except Exception as exc:  # every failure becomes a plain-language job error
            err = self.error_mapper(exc)
            self.db.update_job(
                job_id,
                status="failed",
                message=err.get("message") or "Failed.",
                error=err,
                delivery_ids=list(ctx.delivery_ids),
            )
        finally:
            with self._state_lock:
                self._cancel_requested.discard(job_id)
            if not started and on_abort is not None:
                try:
                    on_abort()
                except Exception:
                    pass

    def get(self, job_id: str) -> Optional[Dict[str, Any]]:
        return self.db.get_job(job_id)

    def is_cancel_requested(self, job_id: str) -> bool:
        with self._state_lock:
            return job_id in self._cancel_requested

    def cancel(self, job_id: str) -> Optional[Dict[str, Any]]:
        job = self.db.get_job(job_id)
        if job is None:
            return None
        if job["status"] in ("queued", "running"):
            with self._state_lock:
                self._cancel_requested.add(job_id)
            if job["status"] == "queued":
                self.db.update_job(job_id, status="cancelled", message="Cancelled.")
            else:
                self.db.update_job(job_id, message="Cancelling after the current step.")
        return self.db.get_job(job_id)

    def shutdown(self) -> None:
        self._executor.shutdown(wait=False, cancel_futures=True)
