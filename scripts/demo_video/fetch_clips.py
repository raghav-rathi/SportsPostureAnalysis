#!/usr/bin/env python3
"""Download and trim the public clips the demo film uses (clips.json).

    python scripts/demo_video/fetch_clips.py --out /tmp/seam/clips

Needs `yt-dlp` and `ffmpeg` on the PATH (or pass --yt-dlp). Downloads are kept under <out>/_src and reused.
The clips belong to their owners and must stay out of the repository.
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
from pathlib import Path
from typing import Any, Dict, Iterator, List

HERE = Path(__file__).resolve().parent


def all_clips(manifest: Dict[str, Any]) -> Iterator[Dict[str, Any]]:
    """Every clip in the manifest, with the download height of its group filled in."""
    for clip in manifest["pro"]["clips"]:
        yield clip
    club = manifest["club"]
    for clip in [c for s in club["sessions"] for c in s["clips"]] + [club["live"]]:
        yield {"height": club["height"], **clip}


def download(yt_dlp: str, video_id: str, dest: Path, height: int) -> None:
    if dest.exists():
        return
    fmt = f"bv*[height<={height}][ext=mp4]/b[height<={height}][ext=mp4]"
    subprocess.run(
        [yt_dlp, "-q", "--no-warnings", "-f", fmt, "-o", str(dest), f"https://www.youtube.com/watch?v={video_id}"],
        check=True,
    )


def trim(src: Path, dest: Path, clip: Dict[str, Any]) -> None:
    """Re-encode one cut: `cut_s` is [start, end] in seconds, `frames` is [first, last] counted from zero."""
    cmd: List[str] = ["ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-y"]
    if "cut_s" in clip:
        start, end = clip["cut_s"]
        cmd += ["-ss", f"{start}", "-i", str(src), "-t", f"{end - start:.3f}"]
    else:
        first, last = clip["frames"]
        cmd += ["-i", str(src), "-vf", f"select='between(n,{first},{last})',setpts=N/FRAME_RATE/TB"]
    cmd += ["-an", "-c:v", "libx264", "-preset", "medium", "-crf", "16", "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(dest)]
    subprocess.run(cmd, check=True)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--manifest", type=Path, default=HERE / "clips.json")
    ap.add_argument("--yt-dlp", default="yt-dlp")
    ap.add_argument("--force", action="store_true", help="trim again even when the clip is already there")
    args = ap.parse_args()

    manifest = json.loads(args.manifest.read_text())
    src_dir = args.out / "_src"
    src_dir.mkdir(parents=True, exist_ok=True)
    for clip in all_clips(manifest):
        src = src_dir / f"{clip['youtube']}.mp4"
        dest = args.out / f"{clip['stem']}.mp4"
        if dest.exists() and not args.force:
            print(f"have {dest.name}", flush=True)
            continue
        download(args.yt_dlp, clip["youtube"], src, int(clip["height"]))
        trim(src, dest, clip)
        print(f"made {dest.name}", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
