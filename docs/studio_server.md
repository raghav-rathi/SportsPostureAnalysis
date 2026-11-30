# Studio server: running, security and API rules

## Running it

```
pip install -e ".[dev,server]"
bowling-biomech studio
```

`studio` builds the web UI when `web/dist` is missing and npm is installed, binds to 127.0.0.1, prints the URL and
starts. Samples are added in the background, so the server answers at once; `GET /api/health` reports
`samples.status` (`running`, `ready` or `error`). `bowling-biomech serve-studio` does the same without the UI build.
Settings are listed in `.env.example`.

### Samples

The sample session holds synthetic 240 fps balls (four side-on, one from behind the bowler with a simulated ball
flight whose bounce is pre-marked, so the Ball tab shows a measured speed, and the two-phone 3D fusion) plus pose
samples from public net clips. `scripts/fetch_public_samples.sh` downloads and trims those clips into
`data/public_clips/` (gitignored; public videos used locally for research only, never redistributed). The two
side-on 240 fps net samples appear only once their clips are there; restart the studio after fetching.

### Data folder

Both commands (and `create_app()` without `data_root`) pick the data folder in this order:

1. `STUDIO_DATA_DIR` (or `--data-dir`) when set.
2. `./data/studio`, when `./data/studio/studio.db` already exists in the working directory. This is the older
   default, kept so an update never opens an empty library. The studio prints one line saying so and how to move it:
   stop the studio, then `mkdir -p ~/.sportsposture && mv data/studio ~/.sportsposture/studio`.
3. Otherwise `~/.sportsposture/studio`.

If the UI is not built, the root page explains how to build it (`cd web && npm install && npm run build`).

## Security model

The studio holds bowlers' videos (some of them juniors) and pain and soreness logs. It is built for one computer.

1. **Loopback only.** Requests must name the studio as `127.0.0.1`, `localhost` or `::1`. Other host names must be
   listed in `STUDIO_ALLOWED_HOSTS`. This stops DNS-rebinding pages.
2. **No cross-site access.** The UI is served by the studio itself, so the API sends no CORS headers. A request with
   an `Origin` from another site gets 403 `foreign_origin`, unless the origin is in `STUDIO_ALLOWED_ORIGINS`.
3. **Install token.** The data folder holds a random `install_token` (file mode 0600). Every `POST`, `PUT`, `PATCH`
   and `DELETE` under `/api/` must send it as `X-SPA-Token`; otherwise the answer is 403 `bad_token`. The UI reads the
   token from `GET /api/session/bootstrap`, which other sites cannot read because of rule 2.
4. **Limits.** Uploads above `STUDIO_MAX_UPLOAD_MB` are refused from `Content-Length` before anything is stored, and
   while streaming. Voice-over recordings have their own 200 MB cap and stream the same way. Uploads that would
   leave less than `STUDIO_MIN_FREE_MB` free get 507 `disk_full`. JSON bodies above 5 MB are refused, and a chunked
   state-changing body with no `Content-Length` gets 411 `length_required`. Non-video files get 415 `not_a_video`.
5. **External language models** are off unless the server sets `STUDIO_ALLOW_EXTERNAL_LLM=1`.

Do not bind to `0.0.0.0` unless you need LAN access, and then list the host names you use in `STUDIO_ALLOWED_HOSTS`.

## Errors

Every error body is `{"detail": {"code", "message", "hint"}}`. Validation errors (422, code `invalid_input`) add
`fields: [{field, problem}]`. Two-phone refusals (409, code `fusion_refused`) add `reasons: [{code, message}]`.

## Background jobs

Upload, scan, import from a scan, two-phone fusion, live sessions and re-tracking return `202 {job_id, status_url}`
at once. Poll `GET /api/jobs/{id}`:

```
{id, kind, status: queued|running|done|failed|cancelled, stage, progress, message,
 delivery_ids, error: {code, message, hint} | null, result, created_at, updated_at}
```

`POST /api/jobs/{id}/cancel` cancels a queued job at once and a running job after its current step. Jobs live in
SQLite; a job cut off by a restart is marked failed with code `interrupted`. Calls to the 3D pose engine run one at
a time. A failed ingest leaves no files behind.

## Recompute override merge rule

`POST /api/deliveries/{id}/recompute` takes a partial update and echoes the merged `overrides` back. The client
should replace its copy with the echoed value.

1. Keys listed in `reset` are removed first.
2. A field present in the body replaces the stored value; `null` removes it. Absent fields keep their value.
3. `event_overrides` merges per event (`bfc_frame`, `ffc_frame`, `uah_frame`, `br_frame`, `ft_frame`): each key
   replaces that event, `null` removes that event's nudge.

Fields are typed and bounded: `bowling_arm` is `right` or `left`, `capture_fps_override` is 1 to 1000, landmark
maps need 4 or more known landmark names with finite pixel coordinates inside the frame, event frames must lie in
the clip, `pitch_length_m` (junior pitches, for marked crease corners and stump bases) is 14 to 20.12. Calibration
failures return 422 `calibration_failed`. `POST /preview-calibration` also takes an optional `pitch_length_m`.

## Frame rate

Every analysis records where its frame rate came from in `audit.fps_status`:

- `metadata`: a QuickTime or Android capture-rate tag in the file.
- `confirmed`: entered by the user (`capture_fps_override`, or `POST /api/deliveries/{id}/confirm-fps
  {capture_fps}`, 10 to 1000 and not slower than the file plays back). Time-derived metrics carry a 2% rate term and
  are never graded high.
- `estimated`: inferred from the bowler's arm speed and back-foot-landing-to-release time (`audit.fps_estimate`
  holds the candidates). Time-derived metrics are widened by about 25% and graded low.
- `container`: the file's playback rate. When the motion says slow motion, time-derived metrics are withheld with
  "Frame rate not confirmed".

A change of rate rescales every frame time, so durations, angular speeds and ball speed follow it. It never clears a
repeated-frames flag. Recompute, confirm-fps and the upload job result carry `fps_prompt` ("This looks like slow
motion. What frame rate was it filmed at?") and `refusal` (`{code, message, hint}`: `lost_bowler`,
`bowler_too_small`, `slow_motion_unconfirmed`, `repeated_frames`, `camera_moved`, `no_release`) when they apply; both
are also in `fact_sheet.metadata`. A refused ball has every metric withheld with that message.

## Learn, review and next step (Studio v7)

The teaching content lives in `src/bowling_biomech/action_guide.py`: six phases, fourteen checkpoints, each with
what to look for, common faults, a Your eye question, why it matters and its evidence. Every metric key and drill id
in it exists (tests enforce this), and none is an ICC elbow key. Status words in every payload below are the stored
Stage 5 verdicts; nothing here decides a status.

- `GET /api/learn/guide?bowler_id=&arm=`: `{schema_version: "action_guide/1", arm, phases, checkpoints, latest,
  notices}`. Each phase has a 2D line `figure` (`joints2d` in a 0..1 box with y down, `bones`, `ground_y`) drawn from
  the side-on reference model and mirrored for left-arm bowlers; `highlight_joints` index the same joints for that
  arm. `arm` defaults to the bowler's arm, else right. With `bowler_id`, `latest` says per checkpoint which ball its
  status comes from: the newest usable ball that measured it (`state: measured`), else the newest usable ball with
  how to unlock it (`not_visible`), else `no_balls`. `delivery_label` and `created_at` are always filled for the
  first two. The bowler's own balls are used; samples only when the bowler has none (`is_sample` says so).
- `GET /api/deliveries/{id}/review`: the guide joined to one ball. `summary` (`headline`; `capture_line`, how it was
  filmed in plain words, for example "Filmed side-on at 240 fps.", plus one clause when timing is edited or the
  frame rate is unconfirmed; `counts` by verdict status; `counts_line` with the counts in words; `lead`, one plain
  opening sentence built from the counts), `steps` in time order (checkpoint, phase, `moment` with the analysis
  frame, `state`, `status`, `metric`, `supporting`, a short `sentence`, the long `detail` with cohort and source,
  `unlock`, `frame_url`, `focus_box` as frame fractions or null, `drills`, `self_check`) and `next` (`set_focus`,
  `practise`, `retest`, `refilm` or `set_fps`). A not-measured step gives the real reason for this clip (repeated
  frames, low frame rate, a cut-off body point, no marked pitch, a range too wide, or a view the check cannot be seen
  from) and never asks for the view the clip already has unless the advice is about frame rate, timing or framing. An
  unusable ball returns `usable: false`, the `refusal` and no steps. Its `next` is `set_fps` when the clip is fine and
  only waits for its frame rate (refusal code `slow_motion_unconfirmed`); the ball page then asks the question in
  place of the review. Otherwise it is `refilm`.
- `POST /api/deliveries/{id}/review/done` stamps `reviewed_at`.
- `PUT /api/deliveries/{id}/checks/{checkpoint_id}` with `{answer: "looks_right" | "needs_work" | "unsure"}` and
  `DELETE` the same path record and clear Your eye. A self-check is the user's observation: it is stored apart from
  measurements, never used for a verdict, included in the review, the guide's `latest` and the bowler export, and
  removed when the ball or bowler is deleted for good.
- `GET /api/bowlers/{id}/next-step`: `{stage, stages, kind, title, body, cta, secondary, checkpoint_id, drill_id}`.
  Rules, first match wins, on the bowler's own balls (samples never count): pain in the latest workload log (`rest`,
  the referral text, no drill), no balls (`film_first`), the latest ball could not be analysed (`set_fps` when it only
  waits for its frame rate, with a link to the ball; else `refilm`: its refusal message, a link to it), then on usable
  balls only: latest ball not reviewed (`review_latest`), no focus
  (`pick_focus`, naming a checkpoint with a Focus or Watch verdict or a "Needs work" self-check), a focus with no
  newer ball from the same view (`practise`), a newer comparable ball (`see_change`). This week's drill is the first
  assigned drill of the focus's ladder (its drills, lowest level first), else the bottom rung, as the Plan shows it.
  Bodies hold no ungrounded number: a drill whose title has a number is not quoted.
- A sample ball's review `next` is always the generic "Pick one thing to work on" card, and Your eye answers given
  on samples stay on those balls: `latest[*].self_check` comes only from the bowler's own balls.
- The plan focus gains `source` (`measured`, `self` or `coach`) and `checkpoint_id`. A focus may name only a
  checkpoint; its first metric is then used. Refused keys are still rejected. An optional `set_at` (not in the
  future) restores a cleared focus with its original start time, so balls filmed since still count as retests. Rows
  saved before v7 read `measured` when they were set on a ball and `coach` otherwise.
- `GET /api/metrics/dictionary` entries carry `superseded_by`: set on the older of two keys that measure the same
  thing under one plain label, pointing at the key the story and the guide use. Both are still computed.
- Workload guidance and rule text spell out "the England and Wales Cricket Board (ECB)" on its first mention in a
  line. Official document titles in `source` records stay as published.

## Data safety

- Updates to deliveries never replace rows, so notes and drawings survive recompute, re-tracking and sample upgrades.
- Sample seeding only adds what is missing. It never deletes notes, reverts renames or brings back a sample you
  deleted. Samples carry `is_sample` and neutral labels; none names a real player.
- The inputs used at upload (arm, frame rates, frame range, pitch length, camera matrix) are stored per delivery and
  reused by recompute and re-tracking.
