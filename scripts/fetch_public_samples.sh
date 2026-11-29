#!/usr/bin/env bash
# Download the public sample clips the studio binds to its sample deliveries.
#
# The clips are public videos used locally for research only. They are never redistributed:
# data/ is gitignored, and nothing here uploads or shares them.
#
# Usage: scripts/fetch_public_samples.sh [output_dir]    (default: data/public_clips)
# Needs yt-dlp and ffmpeg on PATH. Clips already present are skipped.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="${1:-$ROOT/data/public_clips}"

for tool in yt-dlp ffmpeg ffprobe; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    echo "Missing $tool. Install it first (for example: pip install yt-dlp; brew install ffmpeg)." >&2
    exit 1
  fi
done

cat <<'NOTE'
Licence note: these are public videos, downloaded for local research use only.
They are never redistributed. Keep them in data/public_clips (gitignored) and do not share them.
NOTE

mkdir -p "$OUT"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# id | yt-dlp format | start s | end s ("-" "-" keeps the whole video) | what the studio uses it for
# The trim windows match the pose fixtures in tests/fixtures/ frame for frame, so do not change them
# without regenerating the fixtures.
while read -r vid fmt t0 t1 what; do
  [[ -z "$vid" || "$vid" == \#* ]] && continue
  dest="$OUT/$vid.mp4"
  if [[ -s "$dest" ]]; then
    echo "skip  $vid ($what): already at $dest"
    continue
  fi
  echo "fetch $vid ($what)"
  yt-dlp --quiet --no-warnings --no-playlist -f "$fmt" -o "$WORK/$vid.%(ext)s" "https://www.youtube.com/watch?v=$vid"
  raw="$(ls "$WORK/$vid".* | head -n 1)"
  if [[ "$t0" == "-" ]]; then
    ffmpeg -nostdin -hide_banner -loglevel error -y -i "$raw" -an -c:v copy -movflags +faststart "$WORK/out.mp4"
  else
    # Output-side seek decodes from the start, so the first kept frame is exact (fixture frame 0).
    ffmpeg -nostdin -hide_banner -loglevel error -y -i "$raw" -ss "$t0" -to "$t1" -an \
      -c:v libx264 -crf 17 -preset fast -vsync passthrough -pix_fmt yuv420p -movflags +faststart "$WORK/out.mp4"
  fi
  mv "$WORK/out.mp4" "$dest"
  rm -f "$raw"
  echo "      $(ffprobe -v error -select_streams v:0 -count_frames -show_entries stream=width,height,r_frame_rate,nb_read_frames -of csv=p=0 "$dest") -> $dest"
done <<'LIST'
uiZN5FHWjJk 137 - - nets from behind the bowler, 25 fps (whole clip)
ZpBNq8cIRoY 136 - - indoor nets front-on, 120 fps slow motion (whole clip)
kaHTRKZkV8g 136 0.0 6.5 side-on nets, 240 fps slow motion, ball 1
AHKo81bfj10 136 0.0 7.0 side-on nets, 240 fps slow motion, ball 2
LIST

echo "Done. Restart the studio (or open it fresh) and the samples bind to these clips."
