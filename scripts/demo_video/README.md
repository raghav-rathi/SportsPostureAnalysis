# The Seam demo film

A two-minute film of the studio, built from the real app. Every screen in it is a capture of the running studio, and every number is what the pipeline returned for that clip. The film is a web page (`compose/`) that draws any frame on request; a script screenshots each frame and ffmpeg joins them with a music bed made in `music.py`.

The finished film goes to `outputs/demo/seam_demo.mp4`, which git ignores. The clips, captures and frames stay outside the repository.

![Six scenes from the film](../../docs/figures/seam_demo_scenes.jpg)

## What is staged

- **The club bowler's name** ("Arjun Rao") is made up. The clips are public side-on slow-motion net videos from the YouTube channel "Gaurav" (2023).
- **One date.** `seed_demo.py --stage-dates` moves the first net session back a week in the scratch database, so Progress has two dates to show. No caption mentions the gap, but the dates on the Progress chart are the staged ones.
- **The Brett Lee clip** (Kolkata Knight Riders, "BRETT LEE: A SLOW MOTION STUDY", 2013) has no stated capture rate. The studio's estimate, 480 fps, is accepted through the page in the film. Its three moments were nudged by hand by 15 to 50 ms, and the film says so.
- **"About ten seconds"** for the upload is the first run of that clip (9.5 s on an RTX 4090). The run that was filmed took 5.5 s because the engine had the clip cached.
- Nothing else. No page is edited: states are reached by clicking, typing and stepping the playhead, or through the same API the app uses.

The clips belong to their owners. They are fine for a demo on your own machine. Ask the owners before you publish the film.

## Files

| File | What it does |
|---|---|
| `clips.json` | The clips: YouTube ids, cuts, session layout, the nudged moments |
| `fetch_clips.py` | Downloads and trims the clips (needs `yt-dlp` and `ffmpeg`) |
| `seed_demo.py` | Fills a scratch studio through the upload API and logs four weeks of bowling |
| `capture.mjs` | The shots: stills and frame sequences of the app, plus the rectangles the cursor visits |
| `compose/` | The film as a page: `timeline.js` (scenes, captions, camera moves), `player.js`, `index.html` |
| `render.mjs` | Screenshots every frame of the page |
| `make_film.mjs` | Runs the capture and the render in a Chrome you start |
| `music.py` | Builds the music bed from sines (no samples, so it is free to ship) |

## Make it

You need the studio installed with its web build, a pose engine (`GPU_WORKER_URL`), Node 20 or newer, Chrome, `yt-dlp` and `ffmpeg`. The paths below use `/tmp/seam`; any scratch folder works.

```bash
W=/tmp/seam

# 1. Clips
python scripts/demo_video/fetch_clips.py --out $W/clips

# 2. A scratch studio (never your real data folder), then the balls
STUDIO_DATA_DIR=$W/studio GPU_WORKER_URL=http://127.0.0.1:8090 bowling-biomech serve-studio --port 8100 &
python scripts/demo_video/seed_demo.py --studio http://127.0.0.1:8100 --data-dir $W/studio \
    --clips $W/clips --out $W/seed.json --stage-dates

# 3. Chrome with a debugging port (macOS path shown)
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --remote-debugging-port=9222 \
    --user-data-dir=$W/chrome-profile --autoplay-policy=no-user-gesture-required --window-size=1440,900 about:blank &

# 4. Capture the app
cd scripts/demo_video && npm install
node make_film.mjs capture --studio http://127.0.0.1:8100 --data-dir $W/studio --seed $W/seed.json \
    --clips $W/clips --out $W/cap

# 5. Serve the film page next to the captures and the fonts, then draw the frames
mkdir -p $W/www && ln -sfn "$PWD/compose" $W/www/compose && ln -sfn $W/cap $W/www/cap \
    && ln -sfn "$PWD/../../web/node_modules/@fontsource-variable" $W/www/fonts
(cd $W/www && python3 -m http.server 8200 --bind 127.0.0.1) &
node make_film.mjs render --film http://127.0.0.1:8200/compose/index.html --out $W/frames
cd ../..

# 6. Music, with the two numbers the render printed
python scripts/demo_video/music.py --seconds 124.45 --cues 21.65,116.2 --out $W/music.wav

# 7. Join. The frames are full-range BT.601 JPEGs; the scale filter converts them to BT.709 video range exactly.
mkdir -p outputs/demo
ffmpeg -framerate 30 -i $W/frames/%05d.jpg -i $W/music.wav \
    -vf "scale=in_color_matrix=bt601:out_color_matrix=bt709:in_range=pc:out_range=tv:flags=accurate_rnd+full_chroma_int,format=yuv420p,setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv" \
    -c:v libx264 -preset slow -crf 17 -profile:v high -level 4.1 \
    -colorspace bt709 -color_primaries bt709 -color_trc bt709 -color_range tv \
    -c:a aac -b:a 192k -shortest -movflags +faststart outputs/demo/seam_demo.mp4
```

## Change it

- **Words, timing and camera moves** live in `compose/timeline.js`. Open the page in a browser and call `film.seek(n)` in the console to look at frame `n`.
- **One scene again:** `node make_film.mjs render ... --from 3560 --to 3733` draws part of the film. A frame comes out the same however it is reached, so a partial render can be joined with the old frames.
- **One shot again:** `node make_film.mjs capture ... --only shotNumbers,shotTrack`. Shots after `shotUpload` use the ball it uploaded. `shotFps`, `shotUpload` and `shotReview` change the scratch studio (they reset the frame rate, add a ball, and reset the focus).
- **Sequence lengths.** `timeline.js` holds the frame count of each sequence (`seq/hero`, `seq/three`, `seq/upload`, `seq/compare`). The upload sequence depends on how long the analysis takes, so after a new capture copy the counts from `cap/manifest.json`.
- **The app changed?** Shots find controls by their visible text. A renamed button stops the shot with the text it could not find.

## Checks that were run on the first cut

- The film is 124.45 s, 3734 frames at 30 fps, 1920 x 1080, H.264 with AAC stereo.
- Paper decodes to RGB 250, 250, 250 in the finished file, as in the app.
- A frame rendered alone matches the same frame in a full render, byte for byte on most frames checked and within 6 of 255 levels on the rest, so partial renders can be spliced in.
- Music: about -16 LUFS integrated, true peak about -6 dBFS. It was checked by level and spectrum only. Listen to it before you show the film to anyone.
- `seed_demo.py`, given the same clip files the film used, rebuilt a fresh studio with the same 68 metrics and moments on every one of the ten net balls. `fetch_clips.py` re-encodes its cuts, so a fresh download gives the same frames but different bytes, and the numbers can move slightly.
- `make_film.mjs capture --only shotNumbers` reproduced the film's five number stills pixel for pixel.
