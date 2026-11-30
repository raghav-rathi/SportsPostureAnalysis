"""Command-Line Interface for the Automated Cricket Fast-Bowling Biomechanics Engine."""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Dict, Optional, Tuple

import typer
from rich.console import Console
from rich.table import Table

from .pipeline import analyze_delivery_video, fuse_dual_view_fact_sheets
from .schemas import BiomechanicalFactSheet, BowlingArm, MetricEstimate, WorkloadContext
from .stage2_nlf_3d import BowlerAnchorNotFoundError
from .stage5_evaluator import format_metric_display
from .stage6_coach_llm import generate_grounded_report, render_report_markdown

app = typer.Typer(help="Automated Cricket Fast-Bowling Biomechanics Analysis CLI")
console = Console()


def _default_nlf_model() -> Path:
    env_p = os.environ.get("NLF_MODEL_PATH")
    if env_p:
        return Path(env_p)
    return Path("models/nlf/nlf_l_multi.torchscript")


def _metric_rows(tbl: Table, metrics: Dict[str, MetricEstimate]) -> None:
    for m in metrics.values():
        value_text, range_text = format_metric_display(m)
        if m.suppressed or m.value is None or value_text is None:
            shown = f"withheld: {m.suppression_reason or m.observability.value}"
        else:
            shown = f"{value_text} {range_text or ''}".strip()
        status = m.verdict.status if m.verdict is not None else ""
        tbl.add_row(m.label, shown, m.observability.value, status)


@app.command()
def analyze(
    video: Path = typer.Argument(..., help="Path to fast-bowling video file"),
    bowler_id: str = typer.Option("Bowler", "--bowler-id", "-b"),
    nlf_model: Optional[Path] = typer.Option(None, "--nlf-model", help="Path to nlf_l_multi.torchscript (or set NLF_MODEL_PATH)"),
    output_dir: Path = typer.Option(Path("outputs/run"), "--output-dir", "-o"),
    start_frame: int = typer.Option(0, "--start-frame"),
    end_frame: Optional[int] = typer.Option(None, "--end-frame"),
    arm: Optional[BowlingArm] = typer.Option(None, "--arm", help="right | left (auto if omitted)"),
    anchor_xy: Optional[str] = typer.Option(None, "--anchor-xy", help="Normalized bowler anchor 'x,y' in [0,1] (e.g. '0.45,0.60')"),
    anchor_frame: Optional[int] = typer.Option(
        None, "--anchor-frame", min=0, help="Source frame number in the video file where --anchor-xy was tapped"
    ),
    mcc_landmarks: Optional[Path] = typer.Option(None, "--mcc-landmarks", help="JSON file mapping MCC pitch landmark names to [x_px, y_px]"),
    auto_two_wickets: bool = typer.Option(True, "--auto-two-wickets/--no-auto-two-wickets", help="Look for stumps (any colour) or creases to calibrate the camera before pose"),
    pitch_length: float = typer.Option(20.12, "--pitch-length", min=14.0, max=20.12, help="Pitch length in metres (junior pitches: 16 to 22 yd)"),
    height_m: Optional[float] = typer.Option(None, "--height", min=1.0, max=2.3, help="Bowler's height in metres, for hand height and stride length as a share of height"),
    age: Optional[int] = typer.Option(None, "--age"),
    sex: str = typer.Option("male", "--sex"),
    bowls_per_week: Optional[int] = typer.Option(None, "--bowls-per-week"),
    capture_fps: Optional[float] = typer.Option(None, "--capture-fps", min=10.0, max=1000.0, help="Frame rate the clip was filmed at (slow motion exported at normal speed)"),
    device: str = typer.Option("cuda", "--device"),
) -> None:
    """Analyse a fast-bowling video with the studio's analysis: v5 and v6 metrics, verdicts, capture check, report."""
    model_path = nlf_model if nlf_model is not None else _default_nlf_model()
    anchor_tuple: Optional[Tuple[float, float]] = None
    if anchor_xy:
        parts = [float(p.strip()) for p in anchor_xy.split(",")]
        if len(parts) != 2:
            raise typer.BadParameter("--anchor-xy must be formatted as 'x,y' in [0, 1].")
        anchor_tuple = (parts[0], parts[1])

    lm_dict: Optional[Dict[str, Tuple[float, float]]] = None
    if mcc_landmarks is not None:
        raw_lm = json.loads(mcc_landmarks.read_text(encoding="utf-8"))
        lm_dict = {str(k): (float(v[0]), float(v[1])) for k, v in raw_lm.items()}

    wk = WorkloadContext(age_years=age, sex=sex, bowls_per_week=bowls_per_week)
    if anchor_frame is not None and anchor_tuple is None:
        raise typer.BadParameter("--anchor-frame needs --anchor-xy as well.")
    try:
        fs, _, artifacts = analyze_delivery_video(
            video_path=video,
            bowler_id=bowler_id,
            nlf_model_path=model_path,
            output_dir=output_dir,
            start_frame=start_frame,
            end_frame=end_frame,
            bowling_arm=arm,
            mcc_landmarks_px=lm_dict,
            auto_two_wickets=auto_two_wickets,
            anchor_xy_norm=anchor_tuple,
            anchor_source_frame=anchor_frame,
            workload=wk,
            capture_fps_override=capture_fps,
            device=device,
            pitch_length_m=pitch_length,
            profile_height_m=height_m,
        )
    except BowlerAnchorNotFoundError as exc:
        console.print(f"[bold red]{exc}[/bold red] Tap the middle of the bowler's body on a frame where the bowler is visible.")
        raise typer.Exit(code=2) from exc

    refusal = (fs.metadata or {}).get("refusal")
    if not fs.usable:
        console.print(f"[bold red]Not analysed:[/bold red] {fs.unusable_reason}")
    prompt = (fs.metadata or {}).get("fps_prompt")
    if prompt:
        console.print(
            f"[bold yellow]{prompt['message']}[/bold yellow] Analysed at {prompt['analysed_at_fps']} fps "
            f"({prompt['status']}). Re-run with --capture-fps to confirm the rate."
        )
    for title, group in (("Metrics", fs.metrics), ("v5 metrics", fs.v5_metrics), ("Release profile (v6)", fs.v6_metrics)):
        if not group:
            continue
        tbl = Table(title=f"{title}: {fs.bowler_id} ({fs.bowling_arm.value}-arm, {fs.interval_type})")
        for col in ("Metric", "Value and range", "View clarity", "Verdict"):
            tbl.add_column(col)
        _metric_rows(tbl, group)
        console.print(tbl)
    if fs.capture_check is not None:
        cc = fs.capture_check
        console.print(f"[bold cyan]Capture check:[/bold cyan] {cc.grade} ({cc.measured} of {cc.total} measured)")
        for item in cc.checks:
            console.print(f"  - {item.label}: {item.status}. {item.detail}" + (f" Fix: {item.fix}" if item.fix else ""))
    console.print(
        f"[bold green]Time base:[/bold green] {fs.audit.timebase_status}, {fs.audit.fps:.2f} fps ({fs.audit.fps_status}) | "
        f"Complete delivery: {fs.events.is_complete_delivery}"
        + (f" | Refusal: {refusal['code']}" if isinstance(refusal, dict) else "")
    )
    console.print(f"[bold cyan]Calibration:[/bold cyan] {fs.calibration.method} (intrinsics_cal={fs.calibration.is_intrinsics_calibrated}, pan={fs.calibration.is_panning_camera})")
    for k, p in artifacts.items():
        console.print(f"  - {k}: {p}")


@app.command()
def fuse(
    side_fact_sheet: Path = typer.Argument(..., help="Side-on fact_sheet.json"),
    rear_fact_sheet: Path = typer.Argument(..., help="Rear-on fact_sheet.json"),
    output_dir: Path = typer.Option(Path("outputs/fused"), "--output-dir", "-o"),
    bowler_id: Optional[str] = typer.Option(None, "--bowler-id", "-b"),
) -> None:
    """Fuse complementary side-on and rear-on BiomechanicalFactSheet JSON files."""
    s_fs = BiomechanicalFactSheet.model_validate_json(side_fact_sheet.read_text(encoding="utf-8"))
    r_fs = BiomechanicalFactSheet.model_validate_json(rear_fact_sheet.read_text(encoding="utf-8"))
    fused = fuse_dual_view_fact_sheets(s_fs, r_fs, bowler_id=bowler_id)
    rep = generate_grounded_report(fused)
    md = render_report_markdown(fused, rep)

    output_dir.mkdir(parents=True, exist_ok=True)
    (output_dir / "fact_sheet_fused.json").write_text(fused.model_dump_json(indent=2), encoding="utf-8")
    (output_dir / "coaching_report_fused.md").write_text(md, encoding="utf-8")
    console.print(f"[bold green]Dual-View Fusion Complete:[/bold green] action={fused.action_class.value}")


_LOOPBACK = {"127.0.0.1", "localhost", "::1"}


def _prepare_studio_env(host: str, data_dir: Optional[Path], gpu_worker_url: Optional[str]) -> Path:
    """Set the studio's environment from CLI flags and return the data directory in use."""
    from .server.app import legacy_data_notice, resolve_data_root

    if data_dir is not None:
        os.environ["STUDIO_DATA_DIR"] = str(data_dir.expanduser().resolve())
    if gpu_worker_url:
        os.environ["GPU_WORKER_URL"] = gpu_worker_url
    if host not in _LOOPBACK and host not in ("0.0.0.0", "::"):
        extra = {h for h in os.environ.get("STUDIO_ALLOWED_HOSTS", "").split(",") if h.strip()}
        os.environ["STUDIO_ALLOWED_HOSTS"] = ",".join(sorted(extra | {host}))
    if host in ("0.0.0.0", "::"):
        console.print(
            "[bold yellow]Warning:[/bold yellow] binding to every network interface. Other devices can reach the "
            "studio only through host names listed in STUDIO_ALLOWED_HOSTS, and every change still needs the install token."
        )
    root, source = resolve_data_root()
    if source == "legacy":
        console.print(legacy_data_notice(root.resolve()))
        # Pin it so the server process opens the same folder whatever its working directory.
        os.environ["STUDIO_DATA_DIR"] = str(root.resolve())
    return root


def _run_studio_server(host: str, port: int) -> None:
    import uvicorn

    uvicorn.run("bowling_biomech.server.app:create_studio_app", factory=True, host=host, port=port, reload=False)


@app.command("serve-studio")
def serve_studio(
    host: str = typer.Option("127.0.0.1", help="Bind address. Keep 127.0.0.1 unless you know you need LAN access."),
    port: int = typer.Option(8000, help="Port for the studio"),
    data_dir: Optional[Path] = typer.Option(None, help="Data folder (default: STUDIO_DATA_DIR or ~/.sportsposture/studio)"),
    gpu_worker_url: Optional[str] = typer.Option(None, help="GPU worker URL, for example http://127.0.0.1:8090"),
) -> None:
    """Run the studio server (API plus the built web UI). Samples are added in the background on first start."""
    root = _prepare_studio_env(host, data_dir, gpu_worker_url)
    console.print(f"[bold cyan]Seam studio at http://{host}:{port}[/bold cyan]  (data: {root})")
    _run_studio_server(host, port)


@app.command("studio")
def studio(
    host: str = typer.Option("127.0.0.1", help="Bind address. Keep 127.0.0.1 unless you know you need LAN access."),
    port: int = typer.Option(8000, help="Port for the studio"),
    data_dir: Optional[Path] = typer.Option(None, help="Data folder (default: STUDIO_DATA_DIR or ~/.sportsposture/studio)"),
    gpu_worker_url: Optional[str] = typer.Option(None, help="GPU worker URL, for example http://127.0.0.1:8090"),
    build: bool = typer.Option(True, help="Build the web UI first when it is missing and npm is installed"),
    open_browser: bool = typer.Option(False, "--open/--no-open", help="Open the studio in your browser"),
) -> None:
    """One-command launcher: builds the UI if needed, then starts the studio on 127.0.0.1 and prints the URL."""
    import shutil
    import subprocess

    from .server.app import REPO_ROOT, web_dist_dir

    root = _prepare_studio_env(host, data_dir, gpu_worker_url)
    dist = web_dist_dir()
    web_src = REPO_ROOT / "web"
    if not (dist / "index.html").exists():
        npm = shutil.which("npm")
        if build and npm and (web_src / "package.json").exists():
            console.print("[cyan]Building the web UI (first run only)...[/cyan]")
            if not (web_src / "node_modules").exists():
                subprocess.run([npm, "install"], cwd=str(web_src), check=True)
            subprocess.run([npm, "run", "build"], cwd=str(web_src), check=True)
        else:
            console.print(
                "[yellow]The web UI is not built and npm was not found (or --no-build was given). "
                "The studio will show build instructions at its address: cd web && npm install && npm run build[/yellow]"
            )
    url_host = "127.0.0.1" if host in ("0.0.0.0", "::") else host
    url = f"http://{url_host}:{port}/"
    console.print(f"[bold green]Seam studio ready at {url}[/bold green]  (data: {root})")
    if open_browser:
        import threading
        import webbrowser

        threading.Timer(1.5, lambda: webbrowser.open(url)).start()
    _run_studio_server(host, port)


@app.command("serve-gpu-worker")
def serve_gpu_worker(
    host: str = typer.Option("127.0.0.1", help="Bind address for the GPU worker"),
    port: int = typer.Option(8090, help="Port for the GPU worker"),
) -> None:
    """Run the GPU worker that keeps NLF loaded in GPU memory, with a size-bounded disk cache."""
    import uvicorn

    console.print(f"[bold green]GPU worker at http://{host}:{port}[/bold green] (the model loads in the background)")
    uvicorn.run("bowling_biomech.gpu_worker.worker:app", host=host, port=port, reload=False)


if __name__ == "__main__":
    app()
