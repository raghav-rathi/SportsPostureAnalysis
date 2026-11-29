"""Shared studio fixtures: the samples are seeded once per test session and copied per test."""

from __future__ import annotations

from pathlib import Path
import shutil
import time
from typing import Any, Dict, Iterator

from fastapi.testclient import TestClient
import pytest


@pytest.fixture(autouse=True)
def _no_external_pose_engine(monkeypatch: pytest.MonkeyPatch) -> None:
    """Studio tests never talk to a real GPU worker or local model unless a test wires one in."""
    for key in ("GPU_WORKER_URL", "NLF_MODEL_PATH", "STUDIO_ALLOWED_HOSTS", "STUDIO_ALLOWED_ORIGINS", "STUDIO_DATA_DIR"):
        monkeypatch.delenv(key, raising=False)


@pytest.fixture(scope="session")
def seeded_studio_template(tmp_path_factory: pytest.TempPathFactory) -> Path:
    """A data folder with the samples seeded once (about 15 s) for the whole test session."""
    from bowling_biomech.server.app import create_app

    root = tmp_path_factory.mktemp("studio_template")
    app = create_app(data_root=root, seed_demo=True)
    app.state.jobs.shutdown()
    return root


@pytest.fixture
def studio_data_dir(seeded_studio_template: Path, tmp_path: Path) -> Path:
    """A private copy of the seeded folder. Stored paths are relative to it, so the copy is self-contained."""
    dest = tmp_path / "studio"
    shutil.copytree(seeded_studio_template, dest)
    return dest


def make_client(app: Any) -> TestClient:
    client = TestClient(app, base_url="http://localhost")
    token = client.get("/api/session/bootstrap").json()["token"]
    client.headers.update({"X-SPA-Token": token})
    return client


@pytest.fixture
def studio_app(studio_data_dir: Path) -> Iterator[Any]:
    from bowling_biomech.server.app import create_app

    app = create_app(data_root=studio_data_dir, seed_demo=True)
    yield app
    app.state.jobs.shutdown()


@pytest.fixture
def studio_client(studio_app: Any) -> TestClient:
    """Test client on a trusted host with the install token already set."""
    return make_client(studio_app)


def wait_for_job(client: TestClient, job_id: str, timeout_s: float = 90.0) -> Dict[str, Any]:
    deadline = time.monotonic() + timeout_s
    while True:
        job = client.get(f"/api/jobs/{job_id}").json()
        if job["status"] in ("done", "failed", "cancelled"):
            return job
        if time.monotonic() > deadline:
            raise AssertionError(f"job {job_id} did not finish: {job}")
        time.sleep(0.1)
