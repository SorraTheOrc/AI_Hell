# Automated gameplay capture (dev tooling)

> **Status: spike proof-of-concept** — AH-0MUWMFF3C002WOBK.
> The deliverable is a *working* capture path plus this written
> recommendation, not a production pipeline. Productionising it, seeding all
> RNG or wiring it into CI are explicitly **out of scope** (record those as
> follow-up work items instead).

> **See also:** frame-**time** measurement (as opposed to video capture) is a
> separate tool — `npm run perf:measure` (`scripts/measure-performance.mjs`,
> AH-0MVXV0DER009ER70). It reuses this tool's Playwright boot pattern but
> reports p50/p95 frame times, effective FPS, long frames and live entity
> counts; see [docs/PERFORMANCE.md](../PERFORMANCE.md).

This document records how AI_Hell can produce a gameplay video **without a
human recording their screen**: one opt-in command boots the game in a real
rendering browser, starts the **in-game attract/demo mode** (the shipped bot
plays itself), and writes a playable video file locally. A `--scripted`
fallback replays the original deterministic key plan instead
(AH-0MUX496IJ0041O3V).

## TL;DR — recommended approach

**Approach A: headless Chromium (Playwright) + `canvas.captureStream(60)` +
`MediaRecorder` → WebM.**

```bash
# one-time: install JS deps + the matching browser
npm install
npm run capture:install          # playwright install chromium (~278 MiB download)

# record a complete in-game demo run (start → game over + 5 s tail) to capture-output/…
npm run capture

# bound a long run or lengthen the post-signal tail
npm run capture -- --max-duration 1800000 --tail 5000

# or use the legacy fixed-length / scripted fallbacks
npm run capture -- --duration 20000 --output clips/demo.webm
npm run capture -- --headed      # watch it drive a visible browser
npm run capture -- --scripted    # fallback: replay the fixed scripted plan

# record the dev boss scenario: jump straight to a boss with 4 hits remaining
npm run capture -- --scenario boss-four-hits

# record the Hangar War screens through the normal menu (Tab → Enter)
# (hangar → hex map → config → deployment, driven by the shipped attract traversal)
npm run capture -- --hangar --output clips/hangar.webm

# discover every implemented dev scenario (no browser or server booted)
npm run capture -- --list-scenarios
npm run capture -- --list-scenarios --json

# record a batch of 3 clips in one process (one dev server + one browser)
npm run capture -- --count 3          # or the short alias: -n 3
npm run capture -- --count 3 --output clips/demo.webm   # clips/demo-1..3.webm

# record EVERY dev scenario in one process (one video per scenario, no demo)
npm run capture -- --all-scenarios
npm run capture -- --all-scenarios --output clips          # clips/<scenario>.webm

# record several gym scenes into ONE video, fading between them (0.25 s each way)
npm run capture:scenes -- --config scenes.json             # capture-output/scenes-<timestamp>.webm

# investigate a long-run crash (off by default; writes <stem>.diagnostics.json)
# write inside the repo root so a >32 MiB clip uses the streamed probe
npm run capture -- --diagnostics --duration 420000 --output capture-output/soak.webm

# compile the captured clips into a normalised MP4 with the vidc CLI
# (needs vidc on PATH — see Compiling captured clips with vidc below)
npm run capture:promo
```

This was proven end to end on 2026-10-06: a 12 s clip recorded at
**960×540, WebM/VP9 + Opus, ~2.4 MiB**, decoded back and probed at
**~1.5 % non-black pixels, ~590 distinct colours, non-zero inter-frame
motion**, with **zero page errors**. The clip also carries the **game's own
SFX** (audio peak ≈ 0.44, RMS ≈ 0.08), decoded and verified in-page — see
[Audio capture](#audio-capture).

A clip is **streamed to disk while it records** (`<stem>.partial.webm`,
renamed to `<stem>.webm` on success), so a long run's memory does not grow
with its length and a failed run keeps its bytes at the `.partial` path with
one actionable message (see
[Long-run memory budget and failure salvage](#long-run-memory-budget-and-failure-salvage)).

## Exact tooling & versions

| Component | Version / notes |
|---|---|
| Playwright (npm) | `1.55.1` (devDependency; pinned so the cached browser matches — any 1.55.x works). Its **bundled ffmpeg is `ffmpeg-1011`, which cannot perform the VP9 seek-index remux** (its bitstream-filter list is empty); the capture path therefore provisions its own VP9-capable build, revision `1013`, through `npm run capture:install` or lazily at capture time — see [Seekable output](#seekable-output-fast-forward-and-scrubbing) |
| Chromium | `140.0.7339.186` (Playwright build **v1193**) |
| Renderer | `Phaser.AUTO` → **WebGL**, on the host **hardware GPU** via ANGLE/Vulkan (`--use-gl=angle --use-angle=vulkan --ignore-gpu-blocklist`), with headless Chromium's software (SwiftShader) backend as the documented fallback (AH-0MY7A8715005UJBZ) |
| Encoder | browser-native `MediaRecorder`, preferring `video/webm;codecs=vp9,opus` (falls back to VP8+Opus, then plain WebM) |
| Audio | the game's own SFX, tapped from its single shared `AudioContext` and encoded as **Opus 48 kHz stereo** |
| Output | `.webm` (VP9 + Opus), **960×540 @ 60 fps** capture of the game canvas, plus **`<stem>.action.jsonl`** (per-run action-intensity series) and **`<stem>.capture.json`** (§7.5 video-join anchor) alongside each WebM (AH-0MVDV4DMY001Z7CU) |

## What the command does (pipeline)

`scripts/capture-gameplay.mjs` orchestrates the whole thing:

1. Starts the **Vite dev server programmatically** (`createServer` from the
   `vite` package) with `server.open: false`, so no browser window is opened
   by the usual `npm run dev` config.
2. Launches **headless Chromium** through Playwright on the **hardware GPU**
   (ANGLE/Vulkan: `--use-gl=angle --use-angle=vulkan --ignore-gpu-blocklist`,
   plus `--no-sandbox`), so the host iGPU renders the WebGL scene
   (AH-0MY7A8715005UJBZ). If the GPU launch fails or the browser's WebGL
   renderer turns out to be a software rasteriser
   (`WEBGL_debug_renderer_info.UNMASKED_RENDERER_WEBGL`), it falls back to
   `--enable-unsafe-swiftshader` and reports the reason. The active renderer is
   logged at launch and repeated as the `Renderer:` line in every clip
   report.
3. Installs the **page-side Web Audio tap** with `page.addInitScript`, before
   any game script runs, so the wrapper is in place when the game first
   connects its master gain to `context.destination` (see
   [Audio capture](#audio-capture)).
4. Loads the game and waits for the real `#game-container canvas` at
   `960×540`.
5. Starts a run through the **normal menu input path**: by default it presses
   **Tab**, **Tab**, **Enter** to activate the **Watch Demo** control (`Play
   Game` is focused by default and the Hangar War control sits next to it, so
   two Tabs move focus to Watch Demo on a fresh capture profile), which starts
   `PlayScene` in demo mode; with `--scripted` it presses **Enter** to
   activate the focused **Play Game** control instead; with `--hangar` it
   presses **Tab → Enter**, which lands on the adjacent **Hangar War** control
   and opens `HangarScene`. Either gesture resumes the shared `AudioContext`.
   Waits `--warmup` ms for the target scene to settle, **asserts the expected
   scene is active**, then waits (bounded) for the tap to expose an audio
   track.
6. Calls `canvas.captureStream(60)`, muxes the canvas video tracks with the
   tapped audio tracks and starts a `MediaRecorder` **inside the page** with
   the resolved VP9+Opus mime.
7. Records the run. The default **demo** path installs a run-end listener
   **before the game boots** (`page.addInitScript`), waits for the dev-gated
   `aihell:run-ended` signal and keeps recording for `--tail` ms after it,
   bounded by `--max-duration` ms — a whole run, win or lose, instead of a
   fixed clip (see [Full-run capture](#full-run-capture-default)). With
   `--scripted` the deterministic bot plan (below) is replayed as **real
   Playwright `keyboard.down`/`keyboard.up` events** (trusted input, not
   synthesised DOM events); `--duration` keeps the legacy fixed-length clip.
8. Stops the recorder and probes the clip through a `<video>` element — the
   **written file** when the clip is larger than the page's retained prefix,
   otherwise the retained in-page Blob — for **resolution, duration,
   non-black fraction, colour variety and frame-to-frame motion**, then
   decodes the audio with `decodeAudioData` for **peak and RMS** (see
   [Probing long clips from the streamed file](#probing-long-clips-from-the-streamed-file)).
9. Streams every encoded chunk to Node over an `exposeFunction` binding and
   writes it **straight to disk as it arrives** into `<stem>.partial.webm`
   (see [Streaming the recording to disk](#streaming-the-recording-to-disk-bounded-chunk-sink)).
   A successful clip renames it to `<stem>.webm` and then makes it **seekable**
   with a packet-preserving seek-index remux, so VLC can fast-forward and scrub
   it (see [Seekable output](#seekable-output-fast-forward-and-scrubbing)); any
   pipe/browser/recorder failure leaves the partial in place and prints one
   actionable salvage message (see
   [Failure and salvage](#failure-and-salvage-of-streamed-bytes)).
10. Before the game boots, opts the page **into telemetry**
    (`VITE_TELEMETRY_ENABLED=true`, `VITE_TELEMETRY_SINK=jsonl` — the same
    flags `scripts/record-session.mjs` uses) so the run's per-tick
    `state.actionIntensity` metric lands in the page's dev JSONL sink. After
    each clip it reads the sink back via `page.evaluate`, and writes the
    **action-intensity series** (`<stem>.action.jsonl`) and the **§7.5
    video-join anchor** (`<stem>.capture.json`) next to the WebM
    (AH-0MVDV4DMY001Z7CU). See [Action-intensity export](#action-intensity-export).

## Action-intensity export

Every clip exports two artefacts alongside the WebM (basename-matched, e.g.
`gameplay-2026-10-18T10-00-00-000Z.webm` →
`gameplay-2026-10-18T10-00-00-000Z.action.jsonl` + `…capture.json`):

- **`<stem>.action.jsonl`** — the standalone action-intensity series in the
  canonical format (`docs/dev/action-intensity.md` §7.2–§7.3), built by the
  pure helpers in `scripts/capture-series.mjs` from the recorded telemetry
  ticks: a self-describing header (`schemaVersion`, `runSeed`,
  `sampleRateHz`, `categories`) plus one line per recorded action-intensity
  sample (`t` = real ms since run start, from each tick's own `recordedAt`
  clock — see §7.2; `tick`, the four scores, the breakdown, and — on new
  captures — the additive optional **`nearMisses`** count since the previous
  sample). The near-miss measure is the retired danger multiplier's surviving
  signal: it is recorded for promo planning only and is never shown to the
  player (AH-0MX5BJWVE008B7W1). A series recorded before the field existed has
  no `nearMisses` key (absent, not zero). It is **byte-for-byte compatible**
  with `src/scenes/core/actionIntensitySerialiser.ts` (the parity is asserted
  by `scripts/capture-gameplay.test.ts`) — no format is forked.
- **`<stem>.capture.json`** — the §7.5 join anchor:
  `{ schemaVersion, kind: 'capture-join-anchor', captureStartedAtEpochMs,
  runStartedAtEpochMs, offsetMs, approximate }`. `offsetMs =
  capture_started − run_startedAt` is the exact constant a consumer
  subtracts from series `t` to get WebM timeline time
  (`videoTimeMs(t) = t − offsetMs`, clamped at 0). When either epoch is
  missing (an older clip, telemetry off, or a `null`/non-finite epoch — never
  coerced to epoch 0, AH-0MY7KUFU50063YV2) the anchor flags itself
  `approximate` and the consumer falls back to the documented `--warmup`
  heuristic (§7.5). The telemetry sink pins the run's `run_header` record, so a
  long capture (50 s+, past the retention cap) keeps its `runSeed`/`startedAt`
  and exports an exact anchor (AH-0MY7KUFU50063YV2). A **negative** `offsetMs`
  is never exported: it would mean
  the telemetry run header started *after* `capture_started`, i.e. the buffer
  holds a later run than the clip recorded, so the export is rejected and the
  reason recorded in `seriesExportError` (AH-0MY73UAV4005U4BB).

The telemetry buffer is **snapshotted at the end of recording** (promo and demo
paths alike), before the encode/probe/remux can take seconds, because the game
resets its per-run buffer when the next run starts; the exported buffer is then
validated against `captureStarted` and a later-run buffer is rejected rather
than silently written (AH-0MY73UAV4005U4BB).

The export is **additive and tolerant**: it cannot fail a clip (a failed
write degrades to `seriesOutput: null`/`anchorOutput: null` on the result),
and a telemetry-less or interrupted run writes a valid **header-only**
series (AC3). It is **never silently truncated** (AH-0MY7TW3810021I59): the
chunked read discards any partial/failed read and surfaces the reason in
`seriesExportError` on the clip result (and the batch iteration record), so a
degraded clip is visible instead of looking complete. The dev JSONL sink keeps
the run in an **in-memory, per-run
buffer** (`startRun()` resets it), which the dev-gated
`window.__aiHellTelemetry.read()` accessor exposes to the capture script
(AH-0MVIRYGD1000JVY3); its optional O(1) `byteLength()` lets the chunked read
detect a buffer reset between slices (AH-0MY7TW3810021I59). Telemetry never
uses `localStorage`, so a long busy
run is captured in full — there is no storage-quota truncation, and the
previous prefix-only series for long runs can no longer occur. The accessor
is installed only in a dev build, so a production bundle has no telemetry
page global at all. The same visible-degradation rule applies when
`scripts/record-session.mjs` finalises a recording through the same chunked
read: a failed final read keeps the crash-safe checkpoint partial and reports
the failure instead of writing a truncated recording.

## Compiling captured clips with vidc

Video compilation is delegated to the `vidc` CLI from the sibling
`video_compiler` repository (cloned at `../video_compiler`;
AH-0MWOUY9IK004QWCU). AI_Hell owns capture; `vidc` owns video processing: it
discovers the clips, orders them naturally, probes each with `ffprobe`, and
renders one normalised MP4 with a single FFmpeg invocation. This repository
contains no FFmpeg logic, edit planning or output validation of its own.

```bash
# one-off: build and link the CLI from the sibling repository
(cd ../video_compiler && npm install && npm run build && npm link)

# compile capture-output/ into capture-output/promo.mp4
npm run capture:promo

# forward any vidc option: platform formats, resolution, frame rate,
# a different pool or output, or a dry run of the FFmpeg argv
node scripts/render-promo.mjs --format 16:9 --format 9:16 --overwrite
node scripts/render-promo.mjs --dir clips --output out/promo.mp4 --dry-run
node scripts/render-promo.mjs --help
```

### The promo edit is cut to the recorded action

`capture:promo` does **not** concatenate every clip any more. It reads each
capture's recorded action-intensity series (`<stem>.action.jsonl`) and its join
anchor (`<stem>.capture.json`), plans an **intensity arc** — 8.4 s high → 8 s
medium → 8 s medium+ → 10 s very high of gameplay, ≈35.15 s rendered with the
black holds — and writes that
edit as an editable OpenTimelineIO document, `<dir>/promo.otio`
(`scripts/intensity-arc.mjs` plans; `scripts/otio-write.mjs` emits). The
document is then handed to `vidc render` as its **explicit** `--timeline`
source, and the same stem names the MP4, so `capture-output/promo.otio` pairs
with `capture-output/promo.mp4`.

This is the command's **only** behaviour: there is no flag that selects,
tunes or disables the arc (an opt-in flag would be pointless — cut-to-the-action
is what the command is for). The arc's bands, thresholds and targets live in one
config object, `DEFAULT_INTENSITY_ARC_CONFIG` in `scripts/intensity-arc.mjs`,
and are retuned by editing it. The metric itself, its thresholds and the
calibration behind them are documented in
[action-intensity.md](./action-intensity.md) §2–§7.

| Band | Threshold | Target |
|---|---|---|
| `high` | `0.62 ≤ I < 0.75` | 8.4 s |
| `medium` | `0.40 ≤ I < 0.55` | 8 s |
| `medium+` | `0.55 ≤ I < 0.62` | 8 s |
| `very high` | `I ≥ 0.75` | 10 s |

No cut is shorter than **8 s**: `DEFAULT_INTENSITY_ARC_CONFIG.minWindowSeconds`
is `8`, so the planner never emits a window under 8 s and every cut shows at
least 8 s of sustained gameplay (the `medium`/`medium+` targets are 8 s and the
planner drops a short remainder rather than emit a sub-floor cut).

Consecutive cuts are joined by a **dip-to-black**: a 333 ms fade out, a 250 ms
hold on pure black and a 333 ms fade in (AH-0MX8097QJ005LUUV). `vidc` has no
native fade-to-black, so the emitted `.otio` composes one from a pure-black
filler clip cross-faded on each side; the two fades overlap the filler, leaving
only the hold visible. The junction therefore consumes **no** gameplay footage —
the planner applies no fade compensation — and the holds extend the rendered
timeline, so the arc's 34.4 s of gameplay renders as ≈35.15 s (the 8-frame hold
snaps to 0.267 s at 30 fps). Cuts land on local `smoothed` minima within 0.25 s
of the planned edge, so a cut never falls mid-spike, and no footage is used
twice.

**What drops out.** Only captures with a usable series take part: a capture with
no `<stem>.action.jsonl`, a header-only or sample-less series, a series with **no
near-miss samples** (recorded before the signal), or a missing or `approximate`
`<stem>.capture.json` is skipped with **one warning** each. A run
in which nothing usable remains fails with an actionable error, and a band the
footage cannot fill (a shortfall) fails naming the band, the required seconds
and the longest window available — never a silently shorter arc. Clip order is
arc order, never filename order, and the promo is shorter than the summed
footage by design.

**Recording until the arc is fillable.** A corpus that is short of one or more
bands no longer fails the command outright: `capture:promo` starts a **fill
loop** (`fillIntensityArc` in `scripts/render-promo.mjs`). It records additional
**crafted promo scenarios** into `--dir` — programmatically through the exported
`runCapture` from `scripts/capture-gameplay.mjs`, never by shelling out to
`npm run capture` — re-plans after each batch of one run per missing band, and
renders only once the arc is fillable. The fill loop records the hand-authored
promo catalogue (dense fleets, high-tier tanks/phasers/raiders and spawned
hordes, each flown by an aggressive curated bot preset) rather than the plain
demo, because a demo run starts on the weak early-game campaign and rarely
sustains the arc's `very high` band; the run rotates through the catalogue so
dense and sparse showcases both feed the arc. A **missing or empty `--dir`** is
the same case with zero footage: a fresh machine records instead of exiting with
`Capture directory not found` or `No usable capture remains`, and the capture
creates the directory. Each attempt prints, per band, the required seconds, the
longest available seconds and the deficit. `--max-runs` (default 60) and
`--max-wall-clock <ms>` (default 30 minutes) bound the attempt; the run cap is
set well above a normal fill so the earlier three-attempt exhaustion cannot
recur, and the wall-clock budget is the real guard. When either is spent the
planner's per-band `needs Xs, longest available Ys` error is printed and no
render is spawned. Recording is **additive**: every batch writes a fresh,
collision-checked `promo-fill-…` stem into `--dir`, so pre-existing captures are
never deleted or overwritten (a re-run of the same timestamped stem is bumped
rather than clobbered). `--dry-run` reports the deficits and how many runs the
first batch would record, writing nothing, recording nothing and spawning no
`vidc`.

**Fill batches capture with a 3 000 ms tail, not the 5 000 ms default**
(AH-0MY7T2BC90075QP8). The demo `GameOverScene` restarts the run ≈5.0 s after
`run_end` and resets the page's telemetry buffer, so a fill clip recorded with
the default tail would snapshot only **after** the restart — yielding
header-only / unusable series. `defaultRecordRuns` therefore passes
`PROMO_FILL_TAIL_MS` (`scripts/render-promo.mjs`), derived as
`DEMO_GAME_OVER_DWELL_MS − PROMO_FILL_SNAPSHOT_MARGIN_MS` (3 000 ms at the
shipped 5 000 ms dwell) so the telemetry snapshot always lands before the
defeat-restart dwell resets the buffer. A regression test pins
fill-tail < dwell. The dwell clamp itself stays clamped to the 5 000 ms
`DEMO_GAME_OVER_DWELL_MS` **constant** regardless of the caller's `--tail`;
do not change it to track `--tail`, as that would re-open the race for any
tail ≥ dwell.

**The fill loop observes its own captures** (AH-0MXQ4DSHX002RCEZ). A recorded
run is not progress until its footage is usable: `runCapture` reports a failed
clip as `{ ok: false, error, partialPath, salvageMessage }` instead of throwing,
and a salvaged clip stays at `<stem>.partial.webm`, which the default `--pattern`
excludes. The loop therefore classifies each batch it records:

- a **failed clip** (`ok: false`, or a clip whose `<stem>.webm` never landed and
  is only present as `<stem>.partial.webm`) ends the run after that one attempt
  with the clip's own reason and salvage path, and spawns no render. The message
  does not advise retuning `DEFAULT_INTENSITY_ARC_CONFIG` — the arc was not the
  problem;
- a batch of **usable** clips that left every short band's `longest available`
  unchanged is a **non-improving batch**, and its stop is **rotation-aware**
  (AH-0MY8UJUFL004OCJB): while the promo catalogue (`PROMO_FILL_SCENARIOS`) still
  has scenarios untried since the last improving batch, the loop keeps
  recording (advancing `scenarioOffset`) instead of treating one unlucky rotated
  scenario as a verdict. Only a usable, non-improving batch that closes a full
  catalogue rotation ends the run, with the per-band
  `needs Xs, longest available Ys` detail and the number of catalogue scenarios
  tried — instead of re-recording until `--max-runs` / `--max-wall-clock` is
  spent. A batch that improves or fills a short band resets the tried-scenario
  tracking, so the next plateau again gets a full rotation. An empty catalogue
  (the plain-demo fallback) has nothing to rotate through and keeps the
  single-non-improving-batch stop;
- a runner that reports no per-clip outcome trips neither guard.

A batch that adds footage and still cannot fill the arc keeps recording, bounded
by `--max-runs` and `--max-wall-clock` as before.

**Options.** `--dir` names the directory of captures to plan **from** and
defaults to `capture-output/`; the output defaults to `<dir>/promo.mp4`; the
clip pattern filters **which captures feed the arc** (default: every `.webm`
except the salvage `<stem>.partial.webm` and the generated
`promo-black.webm` filler; where a seek-index
`<stem>.seekable.webm` remux exists it **wins** over the raw `<stem>.webm`,
because the remux is the only duration-bearing, boundable input `vidc` can
apply a `source_range` to — the raw MediaRecorder clip has no duration).
`--fade-duration <ms>` (default 333 ms) and `--hold-duration <ms>` (default
250 ms) declare the dip-to-black in the `.otio`: one `fade` per side of the
pure-black filler clip plus the filler's untouched middle. `--fade-duration` is
still forwarded to `vidc`, but for a document source `vidc` renders the
document's own transitions, so the document decides the geometry.
`--format`, `--resolution`, `--fps`, `--overwrite`,
`--json` and `--vidc` keep forwarding to `vidc render` (its README lists the full
option set); `--max-runs` and `--max-wall-clock` bound the fill loop. `--dry-run`
prints the fill report (short corpus) or the arc plan — per-band cuts with their
in points, the achieved seconds and the dip-to-black junction geometry — plus the
`vidc` argv, writing nothing and spawning nothing, so it works on a machine
without `vidc`. The `vidc` binary is
resolved from `PATH`, or from `--vidc` / `VIDC_BIN`, and a missing binary fails
with an install hint (exit 127) rather than an `ENOENT` stack.

**A plain whole-clip concat is still available** — from `vidc` itself, where
that escape hatch belongs:

```bash
vidc render --dir capture-output --output capture-output/concat.mp4
```

Deliverables are MP4 plus the `.otio` edit, and remain git-ignored with the
rest of `capture-output/`. The former in-repo compiler's automated highlight
selection, selection/coverage manifests and output pace/size validation are
removed with it; declarative trimming and transitions are tracked as
high-priority work in the `video_compiler` project
(`VC-0MWNOFIBI007J8UK`, `VC-0MWNW4SPX002J2SE`). Until `VC-0MWNOFIBI007J8UK`
lands, `vidc` renders each source file whole, so the arc's in points and
durations are recorded in the document but not yet applied to the footage.

## Dev scenarios (`--scenario`)

A real run reaches the Central AI boss only after all five levels, and the
boss then needs **200 hits** (4 phases × 50) to destroy — so neither the
recorder nor a human reviewer can practically observe the victory celebration
(AH-0MUWZ5HCV0034H44 producer-audit follow-up). A **dev scenario** is an
additive, dev-only shortcut that drops the run straight into a short,
deterministic encounter:

```bash
# dev builds only: Play Game loads /?scenario=boss-four-hits, jumps to the
# boss with 4 hits remaining and freezes the run until the recorder releases it
npm run capture -- --scenario boss-four-hits

# dev builds only: /?scenario=defeat clears the wave and ends the run in
# defeat on release, so the defeat end-of-run signal + tail can be verified
npm run capture -- --scenario defeat
```

The scenario is selected by the `scenario` URL query parameter, parsed by the
pure `src/core/devScenario.ts` resolver. The capture only appends the query to
the game URL it loads (`captureUrl`) — it never reaches into Phaser internals.
Supported values:

| `scenario` | Effect |
|---|---|
| `boss-four-hits` | Jump to the boss with **4** hits remaining (the recorded demo). |
| `boss` | The same jump, with the hits tunable via `&bossHits=N` (e.g. `?scenario=boss&bossHits=12`). |
| `defeat` | Clear the wave and end the run in **defeat** on release (the defeat-path demo for full-run capture verification). |

### Listing the implemented scenarios

`--list-scenarios` prints every implemented scenario — the `--scenario` value
plus its one-line effect — straight from the **shared registry**
(`scripts/capture-scenarios.mjs`, the same single source the game resolver
reads), so the CLI list can never drift from what the game accepts. The
listing path is **pure**: it exits **0** and boots neither Vite nor Chromium,
making it the cheap way to discover scenarios before a capture run
(AH-0MV6JGELV001FAX1).

```bash
# human-readable, one line per scenario (value — effect)
npm run capture -- --list-scenarios

# machine-readable array: every entry has name/effect/kind; a promo entry
# also carries preset/promoLevel/categories (and seed when declared)
npm run capture -- --list-scenarios --json
```

Every entry appears, including the `kind: 'promo'` catalogue. A promo entry's
human line additionally names its bot-tuning `preset` and the editorial
`categories` it evidences, on the same single line, e.g.

```text
  promo-blitz-hook — Dense opening hook. [promo: preset relentless-hunter; categories weapons, enemies]
```

so `--list-scenarios` alone shows why each promo is in the catalogue; the
`--json` form carries the same metadata as structured fields
(`{ "name", "effect", "kind", "preset", "promoLevel", "categories", "seed"? }`)
without dropping the original `name`/`effect` fields.

When `--list-scenarios` is passed, every other flag is ignored: all other
options describe a capture run, and the listing returns instead without
starting one.

The boss scenario clears the opening wave, spawns the boss in its final phase
with no minions and its attacks disabled, and places the ship to the boss's
left facing it, so the auto-fire lands without input. The defeat scenario
clears the opening wave and drains the ship's remaining lives through the
normal fatal-loss path once released. Both are then **frozen** so recording
starts before the deliberately short run ends; once the recorder is live the
capture releases it through the page-side scenario handle
(`window.__aiHellScenario.resume()`), so no keystroke is simulated and the
release is deterministic.

### Promo scenarios (`kind: 'promo'`)

A registry entry whose `kind` is `'promo'` is a **curated promo-video run**
(AH-0MVI5XI73000ZVYA): the recorder starts an ordinary `Play Game` run and
`PlayScene` turns it into the scenario, all through existing seams — the run
is bot-flown, plays the scenario's hand-authored promo level as its whole
campaign, flies the scenario's bot-tuning preset **by name** and seeds its RNG
from the scenario's seed. Nothing about the shipped campaign, the bot tuning
or the RNG changes for any other run.

The catalogue is authored in `scripts/capture-scenarios.mjs` (the single
source of truth) with its wave content in `scripts/promo-scenarios.mjs`, and
this table mirrors it one-to-one: the `scenario` value, the one-line `effect`
`--list-scenarios` prints, the bot-tuning `preset` the run flies and the
editorial `categories` the scenario was authored to evidence.

| `scenario` | Effect | `preset` | Categories |
|---|---|---|---|
| `promo-blitz-hook` | Open on a dense fleet and a wide swarm sweep: the high-intensity hook. | `relentless-hunter` | weapons, enemies |
| `promo-swarm-saturation` | Saturate the screen with swarm walls for maximal shots and drops. | `cautious-collector` | weapons, pickups |
| `promo-tank-wall` | Grind through heavy tank phalanxes and chase the drops they leave. | `glass-cannon` | weapons, pickups |
| `promo-march-columns` | Hold the line against reversing Space-Invaders march columns. | `aggressive-hunter` | enemies, weapons |
| `promo-centipede-tunnel` | Thread the centipede chain as it winds through a scout screen. | `evasive` | enemies |
| `promo-ghost-hunt` | Outrun Pac-Man pursuers hunting between non-targeting escorts. | `evasive` | enemies |
| `promo-horde-siege` | Survive the homing-horde rush pouring in from the arena edges. | `aggressive-hunter` | enemies, weapons |
| `promo-lane-runner` | Weave lane traffic while farming the fleet for drops. | `evasive` | enemies, pickups |
| `promo-orbital-barrage` | Crossfire of orbital phasers and telegraphed strike arcs. | `barrage-dodger` | weapons, enemies |
| `promo-capture-cordon` | Break a tractor-pull and attack-run cordon with a hard silhouette. | `cordon-breaker` | enemies |
| `promo-boss-prelude` | Pressure waves into a mini-boss cordon: the boss-category footage. | `glass-cannon` | boss, enemies |
| `promo-final-gauntlet` | Every showcase at once, closing on a double-raider mini-boss. | `gauntlet-runner` | weapons, pickups, enemies, boss |

**Catalogue ordering is deliberate** (parent AC3): the list opens with
`promo-blitz-hook`, the dense fleet-plus-swarm scene with the highest action
intensity, because `--all-scenarios` records in registry order — so the first
clip captured (and the first cut of a promo) has no dead air. The twelve
promo entries then run through the editorial categories and close with
`promo-final-gauntlet`, which evidences all four; the three original capture
shortcuts (`boss`, `boss-four-hits`, `defeat`) stay **after** the promo
catalogue so they never displace the hook.

A promo entry is resolved from the shared registry entry itself, so once the
catalogue registers one it is selectable exactly like the boss scenarios:

```bash
npm run capture -- --list-scenarios                  # discover the registered promos
npm run capture -- --scenario promo-blitz-hook       # record the opening hook
npm run capture -- --all-scenarios --output promo/   # one clip per scenario
```

The application order matters and is fixed: `PlayScene.init()` resolves the
promo scenario (the single `resolveEnabledDevScenario` dev gate), forces
demo-mode flight, selects the named preset and seeds the run **before**
`create()` applies bot tuning and starts the campaign — so the preset, the
promo level and the seed are live from the first frame. The campaign is
injected with `WaveManager.setLevels(...)`, so the shipped
`resolveCampaignLevels` path leaves it untouched; a later normal run in the
same scene instance drops the promo injection and resolves the shipped
campaign again. Promo scenarios never freeze the run (that is a boss/defeat
behaviour) and, like every dev scenario, are **inert in a production build**
and when no promo URL parameter is present.

Because a promo run is continuous, the capture plans its lifecycle from the
scenario's registry `kind` (`planScenarioLaunch`): Play Game is activated
with **Enter** and the clip records until the game's run-ended signal (or the
`--max-duration` cap), exactly like the default demo path. There is **no
page-side freeze/release step** — `window.__aiHellScenario` is only installed
by the boss/defeat jump scenarios, so the recorder never waits for or calls
`resume()` for a promo. `--all-scenarios` therefore records one clean clip
per registered scenario, promo entries included, with each clip taking the
lifecycle its kind requires.

Everything is gated behind `import.meta.env.DEV`: a production build ignores
the query parameter (`resolveDevScenario` is never consulted), so the shipped
bundle and normal runs are unchanged.

#### Verifying a promo scenario without recording

A recording is the final editorial check, not the acceptance check. The
acceptance property — every registered promo scenario survives at least 45 s
of bot-flown action — is pinned hermetically by
`src/scenes/PromoScenarioSurvival.integration.test.ts`: it boots the **real
`PlayScene`** for each registered `kind: 'promo'` entry, lets the `scenario`
URL parameter apply the hand-authored level, the preset by name and the seed,
and advances the scene at a fixed 1/60 s step until the run-ended signal
fires. No browser, no dev server and no video are involved, and the result is
deterministic (it does not move with host load), so it can be run through the
test skill on any machine:

```bash
/skill:test --type full            # or the implement/audit gate that runs it
```

The suite also asserts each measured run actually flew the scenario (its
preset, its promo level as the whole campaign), so a scenario that silently
fell back to the shipped campaign fails instead of passing vacuously. A
failure names the scenario and the measured duration.

#### Recording a clip for review (idle host)

A clip is only reviewable if the page rendered it at a usable rate. The
recorder rejects a **stalled take** below 15 effective fps and exits
non-zero, because Phaser caps its delta: a CPU-starved page advances game time
at a fraction of wall clock, so the clip shows almost no simulated action
even when it is long. Check the machine before recording:

```bash
uptime                             # load average should be well under the core count
npm run capture -- --scenario promo-blitz-hook   # records until run-ended
npm run capture -- --all-scenarios --output promo/   # one clip per scenario
```

On a busy host, or when the capture fell back to the software (SwiftShader)
WebGL backend, the capture reports `recording is stalled (N fps < 15 fps)` and
`Capture produced a trivial clip` — check the `WebGL renderer:` line in the
capture log first (a SwiftShader line means the GPU backend was not obtained;
see [Hardware GPU rendering and the SwiftShader fallback](#hardware-gpu-rendering-and-the-swiftshader-fallback)),
then wait for the host to be quiet and re-record. Each clip is
written next to its `<run-id>.action.jsonl` (action-intensity series) and
`<run-id>.capture.json` (video-join anchor), which are the machine-checkable
evidence for a cut.

### Promo scenario wave definitions

A promo scenario (`kind: 'promo'`) pairs a curated bot-tuning preset with a
**hand-authored promo level** (producer answer Q2 = c on AH-0MVI5XI73000ZVYA).
The levels live in `scripts/promo-scenarios.mjs` — one entry per catalogue
slot — and a registry entry references one by id through its `promoLevel`
field. The module is plain ESM (no Node APIs, no DOM, one dependency-free
schema import), so the capture CLI and the Vite game build import the same
bytes, with types in `scripts/promo-scenarios.d.mts`.

The bot's personality comes from the curated presets in
`src/data/bot-tuning.json` (`aggressive-hunter`, `cautious-collector`,
`evasive`, `glass-cannon`, the scenario-calibrated `relentless-hunter`,
`barrage-dodger`, `cordon-breaker` and `gauntlet-runner`, plus the shipped
`Default`), selected **by name** through the entry's `preset` field. Each
preset is a sparse override map the store completes with
`coerceTuningValues`, and the catalogue and its intents are documented in
[BOT_FRAMEWORK](../BOT_FRAMEWORK.md#12-tuning-the-bot-live-the-bot-tuning-gym).
A hermetic test (`src/data/bot-tuning.test.ts`) asserts every preset a
registered scenario names exists in the bundled state, so a typo fails the
suite rather than silently flying `Default`.

| `promoLevel` | Level content |
|---|---|
| `promo-blitz-hook` | Dense opening hook (the catalogue opener) |
| `promo-swarm-saturation` | Swarm wall, maximal shots and drops |
| `promo-tank-wall` | Heavy rectangular phalanxes |
| `promo-march-columns` | Space-Invaders `march` columns |
| `promo-centipede-tunnel` | Centipede chain through a screen |
| `promo-ghost-hunt` | Pac-Man pursuers between escorts |
| `promo-horde-siege` | Robotron homing-horde rush |
| `promo-lane-runner` | Frogger lane traffic over a fleet |
| `promo-orbital-barrage` | Orbital Phasers plus strike arcs |
| `promo-capture-cordon` | Tractor pull and attack runs |
| `promo-boss-prelude` | Pressure waves then a mini-boss cordon |
| `promo-final-gauntlet` | Both spawner showcases then a double-raider mini-boss |

The scenario → preset → editorial-category mapping for the same twelve slots
is the catalogue table above; a level's `categories` here and the scenario's
`categories` in the registry are the same authored vocabulary, checked by
`scripts/promo-scenarios.test.ts` and `scripts/capture-scenarios.test.ts`.

Promo waves are **content, not behaviour**: every group uses an archetype the
shipped campaign already places as a wave group (`scout`, `diver`, `tank`,
`phaser`, `swarm`, `march`, `capturer`, `raider`) with the shipped formation
builders, and every spawner opt-in is one `WaveDefinition` already understands
(`ghosts`, `centipede`, `horde`, `laneTraffic`, `miniBoss`). Nothing new is
spawned, so the gym↔game parity rule and the duplicate-body guard are not
triggered. Automatic hazards (asteroids, harvesters, orbital strikes) keep
their shipped scene schedules.

Waves are static, authored data; everything that varies per run (spawn
positions inside a group's range, firing, drops) comes from the run RNG, so a
promo run is a **pure function of the scenario's seed** — the same seed plans
the same spawns. Every level declares `level: 1`: a promo scenario is a
single-level injected campaign, and level 1 is the identity of the campaign
count-scaling curve, so the authored counts are played as authored.

The module validates itself as it loads (unknown archetype/formation/flag,
empty category set, over-declared `single` group, or a level number other than
1 all throw with the level, wave and group named), and
`scripts/promo-scenarios.test.ts` additionally runs `WaveManager`'s
own wave-group validation and the real spawn planner over every authored
wave. The tests also pin the archetype/formation/flag whitelists to the
shipped campaign data and assert every editorial category is evidenced by at
least one level.

### Sustained footage: the ≥45 s survival check

A promo clip is only usable if the bot **survives and keeps producing action**
long enough to cut, so every scenario is measured against a **≥45 s** target.
Exactly one check is authoritative for that target
(AH-0MW06XJKA009WX4B):

- **Authoritative — `src/scenes/PromoScenarioSurvival.integration.test.ts`.**
  It boots the real `PlayScene` for every registered promo scenario, applies
  the scenario through the URL seam (its preset by name, its promo level as
  the whole campaign, its seed), steps at a fixed 1/60 s until the run-ended
  signal and fails, naming the scenario and its measured duration, when any
  scenario ends before 45 s. No browser, no dev server and no video are
  involved, and the result is deterministic.
- **Smoke signal only — `src/waves/promoScenario.survival.test.ts`** (harness
  `src/waves/promoSurvival.ts`). It plays each promo level through the
  evaluation arena (`src/ai/eval/arena.ts`) — fast, and bounded at ≃100 s
  simulated per scenario — and asserts parity, measurement shape,
  determinism and the tick budget. It makes **no ≥45 s claim**: the arena
  omits Phaser formation movement/descent and the real collision loop, so its
  durations track the competent bot's steering rather than the shipped game
  (its failing set changed with bot-steering commits while the real game
  stayed green). Use it as a cheap regression signal, not as evidence for the
  promo target.

Calibration (AC3) used only the two data knobs this section describes:

- **wave composition** — `promo-tank-wall` grew to six phalanx waves and
  `promo-boss-prelude` to three pressure waves before its mini-boss cordon,
  both composed from the existing group vocabulary; and
- **preset tuning** — `relentless-hunter`, `barrage-dodger`,
  `cordon-breaker` and `gauntlet-runner` are survival-calibrated variants of
the aggressive/evasive presets for the four scenarios that were dying below
the target.

No spawner, movement class or enemy config was added, so the gym↔game parity
rule and the duplicate-body guard are untouched.

## Hangar War screens (`--hangar` and capture targets)

Build Candidate D added the **Hangar War** outer loop: a hangar screen
(`HangarScene`) and a hex ring map (`HexMapScene`), which also carries the
between-sortie defence report (attack arrows on the ring plus a left-hand
attack panel — there is no separate report screen). `npm run capture` can
record them two ways
(AH-0MVWMUQUC003WXF5):

1. **`--hangar`** navigates the main menu with the same trusted input a player
   uses — **Tab** moves focus from the focused **Play Game** control to the
   adjacent **Hangar War** button, **Enter** activates it — then records the
   hangar screen for a short hold and hands the bot over to the **shipped
   Hangar War attract traversal**, so the clip continues to the hex map and the
   deployment instead of resting on the hangar's loadout selector.
2. **`capture:scenes`** can target `HangarScene` and
   `HexMapScene` directly in a multi-scene config, switching to them
   in-page through the dev-gated director (see
   [Multi-scene capture](#multi-scene-capture-capturescenes)).

```bash
# hangar screen, then the shipped traversal (hex map → config → deployment), 15 s
npm run capture -- --hangar

# longer window, explicit output
npm run capture -- --hangar --duration 30000 --output clips/hangar.webm
```

The `--duration` window contains **the hangar screen** (the first 2.5 s, or
half the window when that is shorter) followed by the **traversal**: the hex
map, the **target-aware config screen** it opens pre-targeted at the weakest
adjacent hex (the `map → config → deployment` hop, whose `TARGET INTEL` block
and `▲ EFFECTIVE` / `▼ RESISTED` marks are display-only),
the deployment that screen's `▶ DEPLOY` launches, and — once that deployment
ends — the same map again, now carrying the between-sortie report arrows and
attack panel. Nothing about which hex to take, what to buy or when to continue
is decided by the capture: it only starts the traversal hub in demo mode,
exactly like
`MenuScene.startHangarWarDemo()` (the screens apply
`src/ai/hangarWarTraversal.ts` themselves). Lengthen `--duration` to see
further into the loop.

A Hangar War **screen has no run-end signal**, so `--hangar` is a
**fixed-length** capture: it records `--duration` ms (default 15000) rather
than waiting for `aihell:run-ended`, and `--tail` / `--max-duration` do not
apply.

**The `⟲ RESTART WAR` row is never selected by capture tooling.** It sits in a
third bottom-row slot beneath `▶ DEPLOY` and `⌗ HEX MAP`, but the attract
traversal's decision function (`decideHangarAction`) gains no restart branch, so
the bot that drives `--hangar` never focuses or activates it. The reset is a
two-step confirm driven only by a real player (arm, then confirm inside the 5 s
window); under `demo` the row is rendered non-actionable and the scene performs
no store write. A capture that wants to show a fresh war should start from a
fresh profile rather than drive the control (AH-0MW8F7NH1002PQE3).

**The menu entry is enabled for the capture.** The Hangar War control sits
behind the `hangarWar` feature flag (AH-0MVZ0VGGQ0032KDP), which ships ON by
default now that the flow works (AH-0MVZ4S9ZU004GXUM). `--hangar` still seeds
the flag record (`ai_hell_feature_flags` → `{ "hangarWar": true }`) through a
pre-boot `addInitScript`, before `MenuScene.create()` builds the focus cycle, so
a capture profile that carries the kill switch (`hangarWar: false`) cannot leave
Tab landing on **Watch Demo**.

**The activation is proved before recording.** After the warm-up the capture
reads the dev-gated director's read-only `activeSceneKeys()` snapshot and
fails with an actionable `CaptureSetupError` unless `HangarScene` is active.
A lost Tab/Enter gesture — which would otherwise record the static menu and
still pass the non-trivial-frame probe — can therefore never be reported as a
good clip. `evaluateHangarActivation()` is the pure predicate behind that
check, so the failure mode is unit-tested without a browser. The **traversal
start is proved the same way**: the clip fails unless the director reports
`HexMapScene` active shortly after the hand-over, so a `--hangar` clip can
never be accepted for resting on the static hangar screen.

The **default `npm run capture` path asserts its target too**: it presses
**Tab → Tab → Enter** to reach **Watch Demo** (`Play Game` → `Hangar War` →
`Watch Demo` on a fresh profile) and fails with an actionable
`CaptureSetupError` unless `PlayScene` is active. A single Tab now lands on
the Hangar War screen — which has no run-end signal — and that regression is
exactly what made a default capture record the static loadout selector until
the duration cap (AH-0MVWMUQUC003WXF5).

A `--hangar` clip mixes screens and gameplay, so it is judged on **render**
evidence. The shared probe demands motion and a non-silent audio track, which
a player-facing UI screen (the hangar, the map with its rolled-in report) never
has — judging it by the gameplay rule alone would reject a legitimate screen
beat.
The clip is therefore accepted on decodable frames, a non-black frame, colour
variety and the effective-FPS floor (so a blank, stalled or menu-resting clip
is still rejected), while motion is recorded as a note (`static screen: no
motion required`) and the silent audio track is not required. Gameplay paths
(`npm run capture`, the gyms, `capture:scenes`) keep the strict motion +
audio verdict unchanged.

**Capture targets and launch data.** The two screens are registered in
`HANGAR_WAR_SCENE_KEYS` (`scripts/capture-scenes.mjs`) and are
**boot-registered** in `src/core/gameConfig.ts`, so the in-page director
starts them without the dev-gym page-discovery check (they are shipped
scenes, not gyms). A finished deployment now lands on `HexMapScene` with its
tick record, which is why the map — not a report screen — is the capture
target after a sortie.

The map's launch data now carries a **sortie result** (`sortieResult`): the
target hex id, `won`, the run's final `score`, `winBonusMinerals`, the win
path's own capture record and the defeat path's `forfeited` salvage. When one
is present the map opens the **post-battle results dialog**
(`HexCombatResultScene`) over the paused map — the outcome and final score,
every reward actually paid and, on a defeat, only the target boss's authored
strengths/weaknesses in sentence case (the unclaimed grant and forfeited
salvage rows were removed). A capture
that targets `HexMapScene` therefore records the map *with* that dialog on a
deployment landing; dismiss it (`Enter`, `Space` or a pointer press) or let the
demo dwell auto-dismiss it to reach the map itself.

`HexCombatResultScene` is **boot-registered but not capturable**
(`NON_CAPTURABLE_SCENE_KEYS`, AH-0MWMGPTNF004EX3T): it renders the caller's
title and rows and has nothing meaningful to show standalone, exactly like
`MineralChoiceScene` and `MiniBossWheelScene`. `scripts/capture-scenes.test.ts`
pins that classification against the shipped boot list, so a capture config can
never target the overlay directly.

Each screen accepts an optional `setup` carrying only its own launch data:

| Field | Type | Default | Meaning |
|---|---|---|---|
| `demo` | boolean | `false` | attract traversal: `true` makes the screen auto-buy then deploy/continue after the dwell, so the clip runs into `PlayScene`; `false` keeps the static, player-facing screen on display |
| `demoDwellMs` | positive integer | the shared traversal dwell | how long the attract traversal pauses on this screen before acting |

Gym-only fields (`player`, `powerUps`, `seed`, `level`, …) are rejected on
these targets with `setup-not-supported`, because the screens cannot consume
them. `examples/scenes.json` ships one `{ "demo": false }` entry for each of
the two screens as a copy-paste starting point.

## Full-run capture (default)

`npm run capture` records a **complete run**, not a fixed clip
(AH-0MUX2K8U7000GFNU). From the demo's start (Play Game / Watch Demo) through
_every level the run spans_ to the first game over, the recorder keeps
running, then continues for a **`--tail`** (default **5000 ms**) after the run
ends so the victory/defeat screen is visible, and stops.

### End-of-run signal

Because the run length varies (unseeded wave/spawn RNG), capture cannot assume
a duration — it detects the end from a small, additive, **dev-gated**
page-side signal emitted by `PlayScene._finishRun`
(AH-0MUXZ4BXK001QCEK, `src/core/runEndedSignal.ts`):

- a `CustomEvent` on `window` named **`aihell:run-ended`** whose `detail` is
  `{ won, score }`; and
- **`window.__aiHellRunState = { ended: true, won, score }`** as a race
  fallback.

Both fire for **victory and defeat**. The capture installs its listener with
`page.addInitScript` before the game boots (so a short run cannot end before
it is listening) and also polls the `window.__aiHellRunState` flag, so an
early end is still detected. The payload shape is owned by the pure
`buildRunEndedDetail` / `decodeRunEndedDetail` helpers in
`scripts/capture-run-lifecycle.mjs`, shared by the game emitter and the
capture decoder. The signal is gated by `import.meta.env.DEV`, so the shipped
bundle stays inert (`npm run check-bundle` — `scripts/check-bundle-hygiene.mjs`
— still passes).

### Tail, cap and exit code

- **`--tail <ms>`** — how long to keep recording after the signal (default
  `5000`). Recording stops one tail after the signal, clamped to the cap.
- **`--max-duration <ms>`** — safety cap (default `1800000` = 30 min). If a
  run never signals, the recorder stops at the cap and the command **reports
  it and exits non-zero** — a capped clip is never presented as a complete
  run. The `--json` payload carries `fullRun`, `complete`, `capHit`,
  `runOutcome` (`{ won, score }` or `null`) and `runLengthMs`.
- **Backwards compatibility:** `--duration` and `--scripted` keep the legacy
  fixed-length behaviour; only the default demo path is a full run.

The stop/cap decision is the pure `evaluateRunStop` / `waitForRunEnd` pair in
`scripts/capture-run-lifecycle.mjs`, unit-tested with a fake clock and a
stubbed signal source.

### Bot-tuning configuration (`--bot-config`)

The recorded demo flies whatever bot-tuning configuration the recording page
sees. The Bot Tuning gym persists that configuration to `localStorage`
(`ai-hell-bot-tuning`), and `PlayScene` demo mode reads it when the demo
starts (AH-0MV6MFDYG001E6PL). The capture tool launches a **fresh** browser
with an empty profile, so it cannot see a designer's saved configuration by
itself — pass the gym's **Export** output to seed it:

```bash
# In the Bot Tuning gym: tune, tweak, then click Export → bot-tuning.json
npm run capture -- --bot-config bot-tuning.json
```

`--bot-config <file>` installs a page-side `addInitScript` (the same pre-boot
pattern as the run-end listener) that writes the exported store state into
`localStorage` before the game boots, so the demo reads it and flies the saved
tuning. The file is the exact JSON the gym's Export button produces
(`{ version, current, configs }`). A missing, unreadable, or malformed file
fails fast with an actionable message **before** the server or browser
launches.

**Without `--bot-config` the fresh browser flies the bundled baseline**, not
factory defaults: the Git-tracked `src/data/bot-tuning.json` ships with every
build (via `src/core/bundledConfig.ts`) and the store seeds from it when
`localStorage` is empty (AH-0MV9GZD2C005IIU3). So a plain
`npm run capture` in a fresh Chromium records the tuned demo — exactly what a
distributed build (e.g. GitHub Pages) shows. Passing `--bot-config` still
overrides the baseline for a specific clip. Precedence everywhere is
`localStorage` → bundled baseline.

The pure `installBotTuningConfig` / `loadBotTuningConfigFile` helpers live in
`scripts/capture-gameplay.mjs` and are unit-tested in
`scripts/capture-gameplay.test.ts` (no browser needed).

#### Which bot values ship (and verifying they are used)

The bundled `src/data/bot-tuning.json` is the **single source of the shipped
baseline**, so the *values it contains* are exactly what a fresh browser or a
distributed build (e.g. the GitHub Pages alpha) flies. Two equivalent refresh
workflows keep it in sync (both produce the same bytes — the pretty-printed
store Export plus a trailing newline):

- **Dev server:** in the Bot Tuning gym click **Save to repo**. The dev-only
  middleware (`vite/plugins/botTuningPlugin.ts`) validates the store's blob
  against the shared schema (`src/core/botTuningSchema.ts`) and atomically
  rewrites `src/data/bot-tuning.json`; review and commit the diff
  (AH-0MVBJ0DUI009B6AM).
- **No dev server:** click **Export** and overwrite
  `src/data/bot-tuning.json` with the download
  (see [BOT_FRAMEWORK.md §12](../BOT_FRAMEWORK.md#12-tuning-the-bot-live-the-bot-tuning-gym)),
  then commit.

The file is semantically equivalent to the gym's Export output, so it is safe
to overwrite it wholesale with an Export download. Export writes every
configuration fully coerced, while the committed curated presets are authored
as **sparse overrides** completed by `coerceTuningValues`; after an Export
round-trip, re-sparsify the presets (keep only the keys that differ from
`Default`) so the catalogue stays readable (AH-0MVSDM5T1007KBB8).

Because the committed file originally equalled the built-in factory `Default`,
an un-wired build looked identical to a wired one — a test that compares the
demo against the committed file cannot, by itself, prove the file was used. Two
guards close that hole:

- `src/core/botTuningStore.test.ts` (`AC1 — a DISTINCTIVE bundled baseline is
  served verbatim`) mocks the bundle with non-default values and asserts the
  store returns *those* values — not the built-in fallback.
- `src/scenes/demoBaselineDiscriminating.test.ts` boots the shipped demo against
  a non-default mocked bundle and asserts the live governor receives it, so the
  whole bundle → store → `PlayScene` chain is exercised, not just the store.

A build only picks up a changed baseline when it is **built**; the GitHub Pages
alpha is cut from release tags (`.github/workflows/deploy-pages.yml`), so a
baseline committed to `dev` reaches the alpha at the next `dev` → `main`
release, not before.

### Demo game-over dwell

For the captured tail to show the outcome, the demo/attract mode holds on the
game-over screen for **5 s**, then starts the next demo run **directly**
(AH-0MUXZ4CAE008QRFZ, AH-0MXHE4NJS0092TUM). On game over the demo starts the
shared `GameOverScene` with `{ demo: true, demoCycleIndex }`, which renders
VICTORY/DEFEAT + the final score without leaderboard qualification or
initials and holds for **`DEMO_GAME_OVER_DWELL_MS`** (5 000 ms; single-source,
**>= the capture tail**). When the dwell elapses, `GameOverScene` starts the
next demo run directly — the arcade demo (`PlayScene`) or, when the Hangar War
flag is ON, the Hangar War traversal (`HexMapScene`) — without routing through
`MenuScene` and without waiting for the 15 s idle-attract timer. The
arcade/Hangar War alternation continues across restarts; with the Hangar War
flag OFF the cycle collapses to the arcade demo only. The 15 s
`ATTRACT_IDLE_TIMEOUT_MS` timer is **entry-only**: it starts the watch loop
from the menu idle state, and once a demo is running the loop restarts itself
from the game-over dwell. Player input still wins: the **Return to Menu**
control on the demo game-over screen (and ESC during the run) exits to
`MenuScene`. Normal (non-demo) play is unchanged, and a demo run is
**non-scoring**.

Both decisions have a **single source** in `scripts/capture-run-lifecycle.mjs`:
`resolveDemoGameOverDwellMs` (with `shouldDemoReturnToMenu`) resolves and
clamps the dwell — against the 5 000 ms `DEMO_GAME_OVER_DWELL_MS` **constant**,
never the caller's `--tail` — and `resolveDemoKindAfterAdvance` picks the next
demo (`arcade` vs `hangarWar`) and advances the cycle index for both
`GameOverScene` and `MenuScene.scheduleAttractTimer`, so the defeat restart
and the menu's attract timer cannot drift. Because the restart resets the page's
telemetry buffer, the promo fill loop captures with a shorter tail
(`PROMO_FILL_TAIL_MS`, 3 000 ms) so its telemetry snapshot lands before the
dwell elapses (AH-0MY7T2BC90075QP8); see the fill-loop section above. `demoDwellMs` and `demoCycleIndex` travel in the
scene-start data (`MenuScene → PlayScene → GameOverScene` and the Hangar War
`PlayScene → HexMapScene` return), so both survive a restart.

### Cost of long runs

A full victory run is far longer than the original 15 s spike clip: it spans
every level and the boss, so expect **minutes** of wall clock, a
correspondingly larger WebM file, and a non-deterministic length (the game is
not yet fully deterministic). A **defeat** run is typically much shorter. The
`--max-duration` cap and the heartbeat bound and surface the cost; there is
no frame-exact reproducibility yet (see
[Determinism gaps](#determinism-gaps)).

**Wall clock and disk are the only costs that grow with the run — memory is
not.** The recording streams to disk as it is produced (one chunk at a time)
and the page retains only a bounded prefix, so node and page memory are
**capped per component, not per duration** (see
[Streaming the recording to disk](#streaming-the-recording-to-disk-bounded-chunk-sink)
and the budget table in
[Long-run memory budget](#long-run-memory-budget-and-failure-salvage)). The
measured budget on a 420 s `--diagnostics` soak (dev telemetry parts and the
run-end final part capped; provenance in the table) was:

- **Node process:** peak RSS **~411 MiB** on a 420 s clip — under the
  documented < 512 MiB target — with the recorder buffer contributing at most
  one chunk (max observed **253 KiB**) because each chunk is decoded, written
  and dropped in the same call.
- **Page side:** the page retains at most **32 MiB** of recorded Blob data
  (the probe's prefix budget), so the renderer's share of the recording never
  grows with `--max-duration`; heap used at clip end was **~95 MiB** (of ~148
  MiB total) on the same soak.
- **Disk:** a 420 s clip is **~37.8 MB** of WebM (VP9 + Opus, ≈8 Mbps). A
  **failed** clip keeps whatever had streamed at `<stem>.partial.webm` — see
  [Failure and salvage of streamed bytes](#failure-and-salvage-of-streamed-bytes).

To measure your own host, add `--diagnostics` (see
[Diagnostics](#diagnostics---diagnostics)); the same soak parameters as the
budget table are in that section.

### Streaming the recording to disk (bounded chunk sink)

Both capture paths (`--count`, `--all-scenarios` and `capture:scenes`) stream
every recorder chunk **straight to disk** through
`scripts/capture-chunk-sink.mjs` (AH-0MVNT26AQ005LDNS). Each base64 chunk is
decoded, appended and dropped in the same call, so node peak memory is O(one
chunk) rather than O(run duration): a 30-minute clip (≈1.8 GB at 8 Mbps)
never has to fit in the heap, and the whole-run `Buffer.concat` is gone.

- **Write target.** The bytes are appended to the documented partial path
  `<stem>.partial.webm` (e.g. `gameplay-<timestamp>.webm` is written to
  `gameplay-<timestamp>.partial.webm`). Only a **successful** clip renames it
  to `<stem>.webm`; a failed clip leaves the partial file in place, which is
  the seam the salvage work (AH-0MVNT29MC008BQPY) builds on.
- **Memory bound.** The sink reports `bytesWritten`, `chunkCount` and
  `peakPendingBytes`; `peakPendingBytes` never exceeds a single chunk and
  nothing is retained between writes. A chunk larger than the cap is refused
  with an actionable error (`CAPTURE_CHUNK_TOO_LARGE`) **before** it is
  decoded; the page-side guard below slices payloads first
  (AH-0MVNT27XR0080I3C), so in normal operation the sink never sees an
  oversized chunk.
- **Oversized payload guard (page side).** A stalled or retried recorder can
  emit one `dataavailable` Blob far above the normal ~1 MiB cadence. The
  page-side retention controller (`scripts/capture-recorder-page.mjs`) is
  installed with the same cap and, when a chunk exceeds it, slices the Blob
  into pieces at or below `MAX_CAPTURE_CHUNK_BYTES` and makes **one
  `__aiHellCaptureChunk` binding call per slice** — the concatenation order
  and total bytes are unchanged, but no single CDP message ever carries an
  oversized base64 payload (the message class that overflows
  `PipeTransport._dispatch`). A payload that cannot be split (no `slice()`,
  a produced slice itself above the cap, or an unusable recorder state) is
  rejected **before** it reaches the pipe with one actionable error naming the
  payload size, the cap and the recorder state (audio track count, mime type,
  elapsed recording ms); the clip then fails with that message instead of an
  `ERR_STRING_TOO_LONG` stack, and the bytes already streamed stay at
  `<stem>.partial.webm`.
- **Shared limits.** Both capture limits are declared once, next to
  `DEFAULT_MAX_CAPTURE_DURATION_MS` in `scripts/capture-run-lifecycle.mjs`,
  and imported rather than re-declared:
  - `MAX_CAPTURE_CHUNK_BYTES` (**16 MiB**) — the single-chunk cap, ~16x a
    normal 1 MiB/s chunk and far below the ≈512 MiB CDP pipe ceiling that
    overflows with `ERR_STRING_TOO_LONG`. It is the per-slice cap for the
    page-side guard and the backstop the sink enforces.
  - `CAPTURE_PROBE_PREFIX_BUDGET_BYTES` (**32 MiB**) — the bounded prefix the
    page-side retention and the streamed probe measure from (≈32 s of 8 Mbps
    footage).
- **One recording pipeline for both paths.** The chunk sink, the page-side
  guard install and the probe source are obtained from a single shared helper,
  `scripts/capture-recording-pipeline.mjs` (AH-0MVNT2AFI00639N3). Both the
  single/batch clip path and `capture:scenes` construct it once per clip, so a
  change to the recording plumbing cannot drift into two divergent copies; the
  `capture-gameplay.test.ts` duplication guard fails the suite if a second
  `__aiHellCaptureChunk` binding, a second decode/append call or an in-memory
  `Buffer.concat` of recorder chunks reappears.

`scripts/capture-chunk-sink.test.ts` proves the bound hermetically: it drives
the sink with simulated chunks whose cumulative total exceeds the 512 MiB CDP
pipe budget, writing to a temp file (so the bound is tested without a
30-minute soak), and asserts on-disk bytes equal the sum of the chunk sizes,
`peakPendingBytes` stays at one chunk, nothing is retained, and repeated runs
in fresh directories are byte-identical.

### Proving the bound: disk footprint and temp-root resolution (AH-0MVS1O1ZG007VCX3)

The memory-bound test writes **512 MiB** of real bytes: `ceil((CDP_PIPE_STRING_LIMIT_CHARS
+ 1) / MAX_CAPTURE_CHUNK_BYTES)` = **32 chunks x 16 MiB** = 536,870,912 B,
streamed to `<dir>/long.partial.webm` (renamed by `finalise({ success: true })`)
and re-read for the streaming sha256. That is deliberate real disk I/O — it
exercises the shipped write path — so the test needs a temp filesystem with
that much free headroom.

- **Disk footprint.** 512 MiB file plus a 512 MiB margin: the test picks a
temp root with at least **1 GiB** free.
- **Temp-root resolution order.** The single >512 MiB test resolves its root
through `resolveTempRootForLargeFile()` (`scripts/tempRootForLargeFiles.ts`),
**not** `os.tmpdir()` directly: an explicit `TMPDIR` first, then the
**disk-backed `/var/tmp`** (the root filesystem), then `os.tmpdir()` — the
first whose filesystem reports the 1 GiB headroom wins. On hosts whose
`/tmp` is a small shared tmpfs (a 16 GiB `/tmp` shared by every concurrent
agent session failed here), the disk-backed fallback is what keeps the proof
running.
- **Labelled environmental skip.** When **no** candidate has headroom, this
one test reports a labelled environmental skip naming AH-0MVS1O1ZG007VCX3 and
the required footprint instead of failing on an opaque `ENOSPC` /
`UNKNOWN: unknown error, write`. The skip decision and its label are unit
tested with injected free-space figures (`scripts/tempRootForLargeFiles.test.ts`)
— no test fills a disk to prove it. Every other test in the file keeps
`os.tmpdir()` (small files only).
- **Running on a squeezed host.** Point `TMPDIR` at a disk-backed directory
with headroom, e.g. `TMPDIR=/var/tmp/aihell-tmp`. This replaces the previous
undocumented ad-hoc workaround that every agent had to rediscover.
- **Exercising the skip deliberately.** `AIHELL_CAPTURE_SINK_TEMP_REQUIRED_BYTES`
(any positive integer) raises the required footprint so a gate run can
demonstrate the labelled skip without filling a disk.

### Probing long clips from the streamed file

The end-of-clip probe used to hand the recording to the page as one
`new Blob(chunks)`: for a 30-minute clip that materialises the recording in
the renderer again. The probe therefore picks its source by the clip's
**final streamed size** (`scripts/capture-probe.mjs`, AH-0MVNT28SJ008ZHDB):

- **At or below the in-page threshold** (≤ `CAPTURE_PROBE_STREAM_THRESHOLD_BYTES`
  = `CAPTURE_PROBE_PREFIX_BUDGET_BYTES` = **32 MiB**) the clip fits entirely
  in the page's retained prefix and keeps the **byte-identical in-page Blob
  probe** — same verdict fields, same `durationSeconds`/fraction/colour/motion
  values, whole-recording audio decode.
- **Above the threshold** the page could only hold a truncated prefix, so the
  probe reads the **written file back over the capture dev server's HTTP URL**
  (the Vite server serves the repo root; `capture-output/` lives under it, and
  the server answers byte-range requests for the `<video>` element). The
  clip is probed at its `.partial` path **before** the success rename.
  Audio peak/RMS are measured from a **bounded prefix** of the file
  (`CAPTURE_PROBE_AUDIO_PREFIX_BYTES`, also 32 MiB — the same budget the
  page retention keeps), so the renderer never holds the whole recording.

The probe contract is unchanged on both paths (`durationSeconds`,
`videoWidth`/`videoHeight`, `nonBlackFraction`, colour variety, `motion`,
`audioPeak`, `audioRms`, `audioDecodeError`, `audioTrackCount`, the
`sampleProbes` the multi-scene fade verification runs on). The streamed path
additionally reports its measurement bounds additively:
`audioProbeBytes` (bytes the peak/RMS came from) and `audioProbeCapped`
(`true` when the decode was capped to the prefix). A capped or failed decode
is reported through those fields and/or `audioDecodeError` — never silently
passed. Each clip result also carries an additive `probeSource`
(`'stream' | 'in-page'`) and `probeSourceReason`, so a soak run can confirm
which source produced the verdicts.

**The streamed probe needs the output inside the served repository root.**
The capture dev server serves the repository root, so a clip above the
threshold is streamed back over HTTP only when its file resolves under that
root (e.g. `capture-output/…`). An output written outside the root (e.g.
`--output /tmp/soak.webm`) cannot be served, so the probe **falls back to the
in-page prefix probe** and records why in `probeSourceReason` instead of
failing the clip or widening into a new dependency. That fallback is the
documented residual path, never a silent one.

The fallback is **not** the cause of the long-run memory peak. A controlled
A/B on 2026-11-01 (same 420 s scripted workload, one clip per arm) measured
the in-page fallback at only **~+14 MiB** during the probe window and
**~+33 MiB** after it versus the streamed in-root arm; the dominant peak was
path-independent process startup (see
[Long-run memory budget](#long-run-memory-budget-and-failure-salvage)).
Provenance for the A/B is the measurement comment on **AH-0MVOJ76MJ0039HNE**.

### Long-run memory budget and failure salvage

These are the documented budgets for a long capture, and where each number
came from. They are **overflow defences**, not tuning knobs: every cap exists
because crossing it risks a corrupted clip or a dead process, so the fix for a
threshold being hit is to find out why the recorder or the telemetry upload
grew — not to raise the number.

| Component | Documented bound | Measured on a 420 s `--diagnostics` soak |
|---|---|---|
| Node process memory | peak RSS **< 512 MiB** (the reported failure crossed 512 MiB) | **411 MiB** peak (`process.memoryUsage().rss`), 346 MiB at clip end |
| Node recorder buffer | **O(one chunk)** — decoded, written and dropped per chunk | 401 chunks, **max 253 KiB** (base64 payload total 48.1 MiB) |
| Page-side retained Blobs | `CAPTURE_PROBE_PREFIX_BUDGET_BYTES` = **32 MiB** prefix | heap used **95 MiB** / total **148 MiB** at clip end, backing 73 MiB |
| Single recorder chunk | `MAX_CAPTURE_CHUNK_BYTES` = **16 MiB** (page slices above it) | max 253 KiB — ~0.05 % of V8's 512 MiB string limit |
| Single CDP message | each dev telemetry part (one flushed batch) and the run-end final part capped at **8 MiB** | **4.63 MiB** largest message, `transport.overflow` empty |
| Clip on disk | one WebM per clip, ≈8 Mbps | **37.8 MB** for 420 s |

Provenance: the soak was a fixed-length 420 s clip (`--duration 420000`)
recorded with `--diagnostics` on the committed fix; the raw artefact is the
run's `<stem>.diagnostics.json` (per-chunk size timeline, RSS samples, page
heap, transport tap). The pre-fix comparison comes from the diagnosis runs
recorded in AH-0MVNT25JI004OVKQ — a 226 s full run peaked at **531 MiB RSS**
with a single **59.5 MiB** CDP message (the whole-run telemetry upload, which
only existed before streaming) and a
420 s clip at **416 MiB RSS** with a **14.7 MB** message — i.e. node RSS and
page heap both tracked run length and telemetry density, which is exactly what
the streaming sink, the 32 MiB prefix budget and the upload cap remove. The
long-run (30-minute) confirmation is a separate manual soak, not a CI test
(see [Estimated CI cost](#estimated-ci-cost)).

**What the `< 512 MiB` target measures (and what it does not).** The node
figure in the table is the heartbeat-sampled `process.memoryUsage().rss`
reported as `node.peakRssBytes` **during recording** — the window the recorder
and the streaming sink are active. It does not measure the whole process
lifetime: a follow-up A/B on 2026-11-01 (same 420 s scripted workload, one clip
per arm) found that the whole-process high-water mark (~**767–784 MiB**) is
reached at **Vite server boot (~3.1–3.3 s)**, before recording starts, and is
the same for an in-root streamed clip and an outside-root in-page fallback.
That startup term is a tooling/host baseline, not recording growth and not the
in-page fallback; it is recorded here so a soak operator does not mistake it
for a regression. The budget is **not** raised. A fresh idle-host baseline is
still required before publishing a whole-process number: the 2026-11-01 host
was loaded (~0.7 fps under SwiftShader), so the figures are directional.
Provenance: the A/B on **AH-0MVOJ76MJ0039HNE**.

To reproduce the streamed-path figure, write **inside the repository root**
(so a clip above 32 MiB uses the streamed probe) and read the diagnostics
artefact next to it: `npm run capture -- --diagnostics --duration 420000
--output capture-output/soak.webm`, then read `transport.maxMessageBytes`,
`node.peakRssBytes`, `page.heapUsedBytes` and `chunks.maxBytes` from
`capture-output/soak.diagnostics.json`.

To exercise the residual fallback deliberately, use `--output /tmp/soak.webm`;
that path is expected to report `probeSource: 'in-page'` with an outside-root
reason.

### Failure and salvage of streamed bytes

Because the recording is on disk from the first chunk, a capture that dies
mid-run (the reported `ERR_STRING_TOO_LONG` CDP transport crash, a closed
page, a dead recorder) no longer loses the whole run:

1. **The bytes already streamed stay.** Everything written so far is already
   at the documented partial path `<stem>.partial.webm` (e.g.
   `capture-output/gameplay-<timestamp>.partial.webm`) and the sink only
   **renames** a partial into `<stem>.webm` after a successful clip. A failure
   never renames, never deletes and never truncates, so the partial is left in
   place for you to inspect or salvage with any WebM-capable player or tool.
   A previous good clip with the same stem is never clobbered by a failure.
2. **Exactly one actionable message is printed first,** before the report, the
   `--json` payload or any raw stack. It names what failed, how many bytes
   were salvaged, the `.partial.webm` path and the next action:

   ```text
   Capture failed (Target page, context or browser has been closed): salvaged
   18734210 B (17.9 MiB) of streamed video at
   capture-output/gameplay-2026-10-25T12-00-00-000Z.partial.webm. Next: re-run
   the capture to record a fresh clip; the partial file keeps the streamed
   bytes and is not a finished clip.
   ```

   When the failure precedes the first chunk there is nothing to salvage: the
   message says so and **no** empty partial file is created.
3. **The CLI exits non-zero** and the failure is attributed in the machine
   output. A failed batch iteration / `--json` record gains **additive**
   `salvagedBytes`, `partialPath` and `salvageMessage` fields — the success
   shape, the probe verdicts and the exit codes are unchanged, and the
   `.action.jsonl` / `.capture.json` sidecars belong to successful clips only
   (a failed clip writes none).

A salvaged partial is **not** a finished clip: it was never probed, has no
sidecars, and its last GOP may be incomplete, so it can lose a fraction of a
second at the tail. Treat it as recoverable footage, not as a capture result.
The salvage seam lives in `scripts/capture-salvage.mjs`
(AH-0MVNT29MC008BQPY).

### Seekable output (fast-forward and scrubbing)

Chromium's `MediaRecorder` writes a WebM whose Segment Info has **no
Duration**, and whose clusters have **no SeekHead and no Cues** (the seek
index). Players tolerate it; VLC does not — fast-forward/seek do nothing,
`ffprobe` reports `duration=N/A`, and the timeline is unusable
(AH-0MVMIK8EM001JAYR).

Every successful capture is therefore made seekable at the single finalise
seam (`recording.finalise({ success: true })`, see
`scripts/capture-recording-pipeline.mjs`) — the same seam every path uses, so
single clips, `--count` batches, `--all-scenarios` clips and the
`capture:scenes` multi-scene WebM all get it:

```text
ffmpeg -i <stem>.webm -c copy <stem>.seekable.webm   # packet-preserving
```

`-c copy` copies the VP9 and Opus packets **bit for bit** — there is no
re-encode, no encoder in the command line at all, so quality, codecs, stream
layout and timeline content are unchanged. Only the container's index metadata
(Duration, SeekHead → Info/Tracks/Cues, Cues) is added.

**The remux needs no system ffmpeg — the VP9-capable build is provisioned
automatically.** Playwright's bundled ffmpeg (`ffmpeg-1011`) ships an empty
bitstream-filter list, so it cannot remux VP9 at all; the later revision
**`1013`** on the same Playwright CDN can. That build is pinned by
`scripts/capture-ffmpeg-provision.mjs` and obtained without any manual step:

- **What is pinned.** Per-platform archives for revision `1013`, each with its
  CDN URL, **sha256 digest** and executable name, verified against the CDN
  before use.
- **How it is obtained.** `npm run capture:install` (= `playwright install
  chromium && node scripts/capture-ffmpeg-provision.mjs`) downloads, verifies
  and installs it. If it is still missing when a clip is finalised — e.g. a
  host that skipped the provisioning step — the **finalise seam provisions it
  lazily** (bounded, failure-safe) and tries it once. The archive download is
  streamed to disk in a child node process, so node memory stays O(1); an
  already-installed build is a **verified cache hit** and downloads nothing.
- **Where it lives.** Beside the Playwright browsers, under
  `<registryDirectory>/ffmpeg-1013/<executable>`, installed
  temp → verify → atomic rename.

**ffmpeg resolution order (deterministic, and still no *system* dependency):**

1. `FFMPEG_BIN`, when set and present on disk;
2. the **provisioned pinned** ffmpeg, `ffmpeg-1013`, under
   `<registryDirectory>/ffmpeg-1013/<executable>`;
3. the **Playwright-bundled** ffmpeg, resolved through the Playwright registry;
4. `ffmpeg` on `PATH` (platform delimiter; `ffmpeg.exe` on `win32`).

Duplicates are dropped by path (first wins). Candidates are **attempted**, not
merely found: each is capability-probed (`-bsfs` must list `vp9_superframe`)
and then run, so a build that cannot remux VP9 — the bundled `ffmpeg-1011`,
which fails with `Unknown bitstream filter 'vp9_superframe'` — is skipped in
favour of the next candidate. When **no** candidate produced a verified
seekable file, the finalise seam lazily provisions revision `1013` and tries it
once. **Graceful degradation (the last-resort fallback):** only when nothing
capable exists — provisioning itself failed, e.g. an offline host or an
unsupported platform/arch — does the capture still **succeed** and deliver the
current unseekable WebM, preceded by a warning that names the consequence, the
fix and how to enable it:

```text
[capture] WARNING: clip is NOT seekable — Chromium writes no Duration/Cues/SeekHead,
so VLC cannot fast-forward it. Fix: install a full ffmpeg with VP9 support
(sudo apt-get install ffmpeg (Debian/Ubuntu); brew install ffmpeg (macOS); or point
FFMPEG_BIN at a full ffmpeg build) and re-run the capture. Attempts: …
```

Read that warning as the fallback it is, not the normal path: it means the
automatic provisioning could not supply a VP9-capable build. The first remedy
is to (re-)run `npm run capture:install` — or restore network access and re-run
the capture, so the pinned `1013` build is provisioned — and the attempts list
names exactly what was tried and why each failed. A full system `ffmpeg` (or
pointing `FFMPEG_BIN` at one) stays available as the manual override.

**Verification before delivery.** The remux is written to
`<stem>.seekable.webm` and checked *before* it replaces the clip:
`ffprobe -show_entries format=duration` must report a finite non-zero duration
(when ffprobe is unavailable the container's own Info/Duration element is used
instead), and the EBML structure must contain a Cues index plus a SeekHead
referencing Info, Tracks and Cues. Only a verified file is renamed over the
clip, so a failed or half-written remux can **never** destroy the raw capture —
the same rename discipline as the `.partial.webm` sink.

**Known limits.**

- **A second pass over the clip.** The remux reads and re-writes the whole
  file, so it needs temporary space for one extra clip
  (`<stem>.seekable.webm`, removed on failure) and adds roughly one read+write
  pass to the end of a capture. It streams through the ffmpeg child: node
  memory stays O(one chunk), so a 1.8 GB long run is bounded exactly as before.
- **The probe is unaffected.** Probing happens before finalising, from the
  streamed `.partial` file or the retained in-page prefix; the remux does not
  change the decoded frames, so the probe verdict describes the delivered clip.
- **Salvaged `.partial.webm` files are not remuxed.** A failed capture is
  recoverable footage, not a deliverable, so it keeps whatever index Chromium
  wrote (none). Remux one by hand if you need to scrub it:
  `ffmpeg -i clip.partial.webm -c copy clip.webm`.
- **No backfill.** Clips captured before this change stay unseekable; the same
  one-line `ffmpeg -c copy` remux fixes any of them.

The remux itself lives in `scripts/capture-seekable.mjs`
(AH-0MVMIK8EM001JAYR); its hermetic tests are
`scripts/capture-seekable.test.ts` and the real-binary verification is
`scripts/capture-seekable.e2e.test.ts` (`/skill:test --type e2e`).

### Dev telemetry upload cap (streamed parts and the run-end final part)

A capture leaves the page's dev telemetry upload **on** (the action-intensity
series and join anchor are read from the same in-memory buffer). The run is now
**streamed** to `POST /api/telemetry/upload` while it is being captured — one
**part** per flushed batch, each carrying only the records the dev server has
not confirmed yet — and a **final part** at run end completes it
(AH-0MW6NI6BW003RJWH / AH-0MW6NJ3VU0038JHZ, parent AH-0MVJUAADW0033QBD).

That bounds the page→node message on the capture path: Playwright reports each
request body as `request.postData` inside a single
`Network.requestWillBeSent` CDP message, so a part's size is one message's
size. A mid-run part is at most one flushed batch (tens of KB) and cannot grow
with the run — which is the class that killed long captures with
`ERR_STRING_TOO_LONG` before streaming (diagnosed in AH-0MVNT25JI004OVKQ,
fixed in AH-0MVNVGP55002G0KH).

After an outage the run-end final part carries the whole unconfirmed tail as
one request, so it keeps the **client-side cap** applied before `fetch`:
`DEFAULT_MAX_DEV_UPLOAD_MESSAGE_BYTES` = **8 MiB**
(`src/telemetry/devUpload.ts`). A final part whose message would exceed the cap
is **not uploaded** — it is skipped with one actionable line in the page
console (`[telemetry] run-end upload skipped: …`) — while the capture artefacts
are unaffected: `.action.jsonl` / `.capture.json` are read from the page's
in-memory buffer, not from the upload.
`VITE_TELEMETRY_MAX_UPLOAD_MESSAGE_BYTES` configures the cap (positive integer
bytes, clamped to the server's 16 MiB bound), e.g.
`VITE_TELEMETRY_MAX_UPLOAD_MESSAGE_BYTES=4194304 npm run capture`.

The cap is metered on the **message**, not the raw telemetry: the body reaches
Playwright as an escaped JSON string inside the CDP message, so real NDJSON
inflates by ~2.4× (a 4.0 MiB body produced a **9.7 MiB** message). An 8 MiB cap
therefore allows roughly 3 MiB of telemetry per request — a normal demo run
(0.67 MiB) still finalises, while a 420 s capture that had buffered its whole
4.0 MiB run for one final part is skipped rather than shipped as one oversized
message.

**What a capture keeps.** The page's telemetry buffer is **retention-bounded**
(AH-0MWDGPZL8005QU13): streaming never clears it mid-run, but once a session's
buffer outgrows the retention cap (`VITE_TELEMETRY_MAX_RETAINED_MESSAGE_BYTES`,
default 16 MiB) the **oldest** records the dev server already confirmed — or
that were finally skipped as over-cap — are dropped first, oldest first, with
the oldest unconfirmed dropping only as the final bound. Below the cap every
normal run is retained byte-identically, so
`window.__aiHellTelemetry.read()` still returns the full run and the capture's
own reads are unchanged. A part is staged at
`recordings/parts/<runKey>.jsonl`, deliberately outside the
`session-*.jsonl` glob the CLI tooling matches, so a capture in progress is
never mistaken for a finished recording; only the final part writes
`recordings/session-<timestamp>.jsonl` and enqueues the one automatic
evaluation. A capture whose page dies before its final part leaves that partial
— valid NDJSON, inspectable with `npm run telemetry:inspect -- <partial>` and
evaluable by hand — but it is not auto-evaluated.

To confirm the bound on a real long run, add `--diagnostics` and check
`transport.maxMessageBytes` in `<stem>.diagnostics.json`. The same
run-length-proportional message class existed when the capture reads the buffer
back for the series export, so that read is **chunked** too
(`readDevTelemetryBufferInChunks`, ≤ `TELEMETRY_READ_CHUNK_CHARS` = 2 Mi chars
per slice) — no single page→node message on the capture path grows with the
run. Each chunked read takes **one** in-page snapshot of the buffer and slices
from it (`readDevTelemetryChunk`), so the whole NDJSON is never re-joined per
chunk; a page-side read failure returns an explicit `ok: false`/`error` result
and the caller discards the partial read and surfaces `seriesExportError`
(AH-0MY7TW3810021I59). Measured on a 420 s `--diagnostics` soak
(AH-0MVNVGP55002G0KH):
`transport.maxMessageBytes` fell from **37.9 MiB** pre-fix (the whole run's
upload delivered as one message) to **4.63 MiB** post-fix — the largest
message left on the path is a single chunked telemetry read, comfortably under
the 8 MiB cap — with `transport.overflow` empty and no transport error.

### Diagnostics (`--diagnostics`)

`--diagnostics` is an **off-by-default** investigation mode for the long-run
crash where Playwright's CDP pipe transport (`pipeTransport._dispatch`) throws
`ERR_STRING_TOO_LONG` (AH-0MVNT25JI004OVKQ). It exists so a fix targets the
*observed* overflowing message instead of a speculative buffer increase.

```bash
# a diagnostic soak: fixed 7-minute clip, diagnostics artefacts next to it
# (write inside the repo root so a >32 MiB clip uses the streamed probe)
npm run capture -- --diagnostics --duration 420000 --output capture-output/soak.webm
```

Writing to `/tmp/soak.webm` instead is still supported, but that path takes the
documented in-page fallback for a clip above 32 MiB (see
[Probing long clips from the streamed file](#probing-long-clips-from-the-streamed-file)).

While enabled it records:

- the **base64 payload size handed to the CDP binding** for every recorder
  chunk, with a size-only timeline, and summarises count / max / p50 / p95; the
  cumulative total is reported as a fraction of V8's 512 MiB string limit (the
  ceiling the transport's `Buffer#toString` hits when it accumulates
  undelimited JSON);
- node **peak `process.memoryUsage().rss`**, sampled at the existing progress
  heartbeat cadence;
- the **page-side heap** at clip end (CDP `Runtime.getHeapUsage`, falling back
  to `performance.memory`) plus the bytes written to disk and the chunk count;
- a tap on the **CDP pipe transport itself**: the pending (undelimited) byte
  count per data event and, on overflow, the accumulated buffer count, bytes,
  a sanitised prefix and the JSON `method` / binding `name` — i.e. the class of
  the overflowing message.

The results are written next to the clip as **`<stem>.diagnostics.json`** (so
`gameplay-<timestamp>-5.webm` gets `gameplay-<timestamp>-5.diagnostics.json`).
The write is additive: a read-only output directory is reported as a warning
and never fails the clip. On an actual transport overflow the process is about
to die, so the same summary is written synchronously from the tap's overflow
hook before the error propagates. The heartbeat also gains a `diag …` suffix
(chunks, max, cumulative bytes, RSS, pending bytes) while enabled.

A run **without** `--diagnostics` prints the same output, writes the same
artefacts and returns the same `--json` shape as before.

## Batch capture (`--count` / `-n`)

`--count <n>` (alias `-n`) records **`n` clips in a single process**
(AH-0MUYTK941005E2M4). The Vite dev server and the headless Chromium browser
are booted **once** and reused for every iteration; each iteration gets a
**fresh page** (the audio tap and run-end listener are re-installed), so there
is no per-clip boot cost and no game state leaks between clips.

```bash
# record 3 clips in one process (one server + one browser)
npm run capture -- --count 3
npm run capture -- -n 3

# every existing flag applies to each iteration
npm run capture -- --count 5 --scripted --duration 20000
```

### Output naming

`--count` makes the output paths deterministic:

| Invocation | Output files |
|---|---|
| *(no `--count`)* | `capture-output/gameplay-<ISO-timestamp>.webm` (unchanged) |
| `--count 1` | same as above |
| `--count 3` | `capture-output/gameplay-<ISO-timestamp>-1.webm`, `…-2.webm`, `…-3.webm` |
| `--count 3 --output clips/demo.webm` | `clips/demo-1.webm`, `clips/demo-2.webm`, `clips/demo-3.webm` |

- With `--count > 1` and no `--output`, every clip appends a **1-based
  iteration index** to one batch timestamp, so a tight loop can never collide
  on the same millisecond.
- With `--output <file>`, the index is inserted **before the extension**
  (`demo.webm` -> `demo-1.webm`); a path with no extension gains a `-<n>`
  suffix (`demo` -> `demo-1`).
- `--count 1` (and omitting `--count`) is byte-for-byte the historical
  single-clip path — no index suffix — so existing invocations are unchanged.

Naming is resolved by the pure `resolveOutputPaths` helper and covered by unit
tests in `scripts/capture-gameplay.test.ts`.

### Validation

`--count` accepts a **positive integer** only. A non-positive or non-numeric
value (`0`, `-2`, `abc`, `1.5`) fails fast with a clear message and a
**non-zero exit code**, before any capture starts:

```
Invalid --count value: "0" (expected a positive integer)
```

### Continue-on-failure and exit codes

A failure in one iteration does **not** abort the batch: the remaining
iterations still run so partial results are captured. The summary names every
failing iteration and the process exits **non-zero**:

- a batch where **all clips are ok** exits `0`;
- **any failed iteration** (it threw, produced a trivial clip, or a full run
  hit the `--max-duration` cap without a signal) exits `1`, and the batch
  report lists each `FAIL` iteration with its reason.

The batch report and the `--json` aggregate both carry a per-iteration
`ok`/`error` status, so automation can attribute a failure to an iteration.

### `--json` shape

`--json` is unchanged for a single clip (no regression). A `--count > 1` run
emits an aggregate object:

```json
{
  "count": 3,
  "succeeded": 2,
  "failed": 1,
  "iterations": [
    { "index": 1, "output": "…/gameplay-…-1.webm", "ok": true, "exitCode": 0, "nonTrivial": true },
    { "index": 2, "output": "…/gameplay-…-2.webm", "ok": false, "error": "no supported WebM MediaRecorder codec" },
    { "index": 3, "output": "…/gameplay-…-3.webm", "ok": true, "exitCode": 0, "nonTrivial": true }
  ]
}
```

Each `iterations[]` entry carries the 1-based `index`, the absolute `output`
path and an `ok` flag; a failed iteration adds `error` and omits the clip
fields. `succeeded`/`failed` tally the batch.

## Batch scenarios (`--all-scenarios`)

`--all-scenarios` records **one video per registered dev scenario** in a
single process (AH-0MV6JGQFK007MXGX). It reuses the exact batch machinery
above — one Vite dev server and one headless Chromium browser booted once,
a fresh page per item, per-item failure isolation, an aggregate summary and a
non-zero exit code. Per the producer decision, the default no-scenario demo
run is deliberately **not** included: only the shared registry
(`scripts/capture-scenarios.mjs`) is expanded, so the set cannot drift from
what `--list-scenarios` shows.

```bash
# one video per registered scenario (boss, boss-four-hits, defeat) in one process
npm run capture -- --all-scenarios

# write into a directory: <dir>/<scenario>.webm
npm run capture -- --all-scenarios --output clips

# N videos of EVERY scenario in one process (N x all)
npm run capture -- --count 3 --all-scenarios
```

### Combining with `--count` (N x all)

`--count n` combines with `--all-scenarios` to record **n clips of every
registered scenario** in a single process (producer decision Q3=b,
AH-0MV6JGQSA0054CYY): `--count 3 --all-scenarios` yields `3 x all` clips —
one batch of N-video-per-scenario evidence. The standalone `--count n`
behaviour (with or without `--scenario`) is unchanged.

Ordering across the combined batch is **scenario-major**: all `n` repeats of
the first registered scenario, then all `n` of the second, and so on — the
per-scenario iteration index resets at each scenario (`boss-1, boss-2, …,
boss-four-hits-1, …`). The plan positions (`#1 … #(n × scenarios)`) run
across the whole batch, and every iteration is attributable by scenario and
iteration in the batch report and `--json` aggregate.

### Output naming

`--output` is treated as a **directory** for a batch (producer decision Q2):

| Invocation | Output files |
|---|---|
| `--all-scenarios` | `capture-output/<scenario>-<ISO-timestamp>.webm` (one timestamp per batch) |
| `--all-scenarios --output clips` | `clips/<scenario>.webm` |
| `--count 3 --all-scenarios` | `capture-output/<scenario>-<ISO-timestamp>-1.webm`, `…-2.webm`, `…-3.webm` (per scenario) |
| `--count 3 --all-scenarios --output clips` | `clips/<scenario>-1.webm`, `clips/<scenario>-2.webm`, `clips/<scenario>-3.webm` (per scenario) |

With `--count > 1` every name carries a **per-scenario 1-based iteration
suffix**, so `n` repeats of one scenario can never collide; `--count 1` (and
omitting `--count`) is byte-for-byte the plain `--all-scenarios` naming.
Names are **deterministic and collision-free** within a batch, and an existing
file is **never silently overwritten**: if a target name is already in use —
by an earlier item in the plan or on disk — a `-<n>` suffix is inserted
before the extension (`boss.webm` → `boss-2.webm`), resolved by the pure
`uniquifyOutputPath` helper. The batch report and `--json` aggregate name the
scenario per item (`#1 [boss] ok …`), so results are attributable without
parsing paths.

### Validation and exit codes

- `--all-scenarios` takes no value and cannot be combined with `--scenario`
  (it already selects every scenario).
- `--count` keeps its positive-integer-only validation (`0`, missing or
  non-numeric values fail fast) whether or not `--all-scenarios` is present.
- The aggregate summary prints every item and the process exits **non-zero**
  if any scenario failed or hit the `--max-duration` cap; a single-scenario
  failure does not abort the remaining scenarios (AC6).

## Multi-scene capture (`capture:scenes`)

`npm run capture:scenes` records **several gym scenes in config order** and
compiles them into **one** WebM, with a **fade to black and back (0.25 s each
way)** between consecutive scenes (feature AH-0MUX2NLFZ00128WC, driver
AH-0MVFC70GT000B96J). One Vite dev server, one browser, **one page and one
continuously running `MediaRecorder`** span every scene; the transitions are
drawn page-side, so the recorder captures them and no relaunch is needed.

```bash
# one-time (if not already done)
npm install
npm run capture:install

# compile the scenes listed in scenes.json into one WebM
npm run capture:scenes -- --config scenes.json
npm run capture:scenes -- --config scenes.json --output clips/showcase.webm

# equivalent through the main capture command (`--scenes` is the older alias)
npm run capture -- --config scenes.json
```

### Config schema

A scene list is a JSON object with a non-empty `scenes` array; entries keep
the file order and the list may be any length (at least one scene):

| Field | Type | Required | Meaning |
|---|---|---|---|
| `target` | string | yes | a **capturable scene key**: a watchable gym, a parameterised gym with its `setup`, or a shipped Hangar War screen (see below) |
| `playMs` | positive integer | yes | warm-up play window for this scene |
| `captureMs` | positive integer | yes | recorded capture window for this scene |
| `label` | string | no | one-line note for your own reference (not written into the video) |

```json
{
  "scenes": [
    { "target": "GymPlayer", "playMs": 2000, "captureMs": 3000, "label": "player control" },
    { "target": "GymWeapons", "playMs": 1500, "captureMs": 2500, "label": "weapons" },
    { "target": "GymBoss", "playMs": 3000, "captureMs": 4000 }
  ]
}
```

#### Scene setups (`setup`)

An entry may carry an optional `setup` object that configures the scene's
**content** — the level and starting wave, the formation enemy, the player
loadout, power-up levels and a determinism seed. Absent `setup`, the scene
starts exactly as it does interactively (unchanged behaviour). Present, the
setup is validated before boot and forwarded to the scene as its launch data.

| Field | Type | Applies to | Default | Meaning |
|---|---|---|---|---|
| `level` | object | `GymLevel`, `GymBotTuning` | — | a `LevelDefinition`-shaped level (see below) |
| `startWave` | positive integer | `GymLevel`, `GymBotTuning` | `1` | 1-based wave to start at (clamped to the level) |
| `enemy` | enemy key | `GymFodderEnemies` | — | the formation enemy key (required for that target) |
| `player` | object | all setup-capable gyms | see below | the player loadout (`player.weapons` / `player.timedWeapons`) |
| `player.weapons` | weapon id array | all setup-capable gyms | `["spread", "dual"]` | permanent weapons for the run (one grant each) |
| `player.timedWeapons` | weapon id array | all setup-capable gyms | `[]` | weapons granted with the timed countdown |
| `player.weaponLevels` | `{ id: level }` | all setup-capable gyms | `{}` | per-weapon permanent level `1`–`SCENE_SETUP_WEAPON_LEVEL_MAX` (`5`), applied as that many permanent grants on top of `player.weapons` |
| `player.heading` | degrees (`0` = right/east, positive clockwise) | all setup-capable gyms | — (player default: right) | the heading the ship holds **while stationary**, normalised into `(-180, 180]`; a captured scene takes no input, so without it the ship keeps `Player`'s default heading (right) and every shot flies sideways past the enemies above it — capture setups set `-90` to aim up the screen |
| `powerUps` | `{ id: level }` | all setup-capable gyms | `{}` | power-up id → permanent level |
| `mineralReward` | hold-full reward id | `GymLevel`, `GymBotTuning` | — (random) | forces the reward a full mineral hold resolves to, instead of the gym's random choice |
| `bossHitsRemaining` | positive integer | `GymBoss`, `GymMiniBoss` | — (full pool) | hits the spawned boss/mini-boss has left when the scene starts, via the entity's existing `initialHp` seam; bounded by the target's total hit pool (`SCENE_SETUP_BOSS_TOTAL_HITS`: 200 for `GymBoss`, 10 for `GymMiniBoss`) |
| `shootEnabled` | boolean | `GymBoss`, `GymFodderEnemies`, `GymMiniBoss`, `GymPowerUpsCombat`, `GymSwooper`, `GymSineWaver`, `GymLooper` | `false` (formation family) / `true` (`GymPowerUpsCombat`) | initial state of the HUD SHOOT toggle; every spawned entity inherits it. Not accepted on `GymCentipede`/`GymMinerals`, whose entities never fire |
| `obstacles` | boolean | `GymPlayer` | `true` | `false` records a clean-flight capture with no obstacle course |
| `practiceTargets` | boolean | `GymWeapons` | `true` | `false` omits the inert AOE practice-target tripod |
| `threatCount` | integer `1`–`12` | `GymPowerUpsCombat` | `3` | size of the scout threat wave (`SCENE_SETUP_SCENARIO_COUNT_BOUNDS.threatCount`) |
| `minerals` | integer `0`–`200` | `GymPowerUpsUtility` | `40` | size of the seeded demonstration mineral field (`SCENE_SETUP_SCENARIO_COUNT_BOUNDS.minerals`) |
| `count` | positive integer | `GymPerformance` | `100` (the historical stress load) | enemy count for the measured load; the sweep driver sets it per step (50, 100, 150, …) |
| `enemyMix` | `{ archetype, count }[]` | `GymPerformance` | the historical late-game round-robin roster | per-archetype shares of `count`, in spawn order; the scene assigns each grid slot from this roster deterministically |
| `autoFire` | boolean | `GymPerformance` | `false` | whether the shared player auto-fire path runs; the sweep turns it on so the measured load keeps firing (a capture of the shipped 100-enemy stress load leaves it off so the load cannot decay) |
| `demo` | boolean | `HangarScene`, `HexMapScene` | `false` | attract traversal: `true` auto-advances the screen after the dwell (buy, then deploy/continue), `false` records the static, player-facing screen |
| `demoDwellMs` | positive integer | `HangarScene`, `HexMapScene` | the shared traversal dwell | how long the attract traversal pauses on the screen before acting |
| `seed` | uint32 | all setup-capable gyms | `0` | determinism seed for content RNGs |

`level` is a `LevelDefinition`-shaped object: `{ level, name, waves[] }` where
`level` is `1`–`LEVEL_COUNT`, `name` is a non-empty string, and each wave is
`{ groups[], shootEnabled, ghosts?, centipede?, horde?, laneTraffic?, miniBoss? }`
with groups of `{ enemyKey, formation, count, spacingX, spacingY, startX,
startY, startXMin?, startXMax?, startYMin?, startYMax? }`. **Group counts are
base counts**: the shared `applyEnemyCountScaling` grows them for the level, so
the spawned count can exceed the configured `count` (the authored config is
never mutated).

`GymLevel`/`GymBotTuning` and `GymFodderEnemies` were previously rejected as
parameterised; supplying the required parameter (`level` / `enemy`) makes them
capturable. Formation gyms accept the loadout/power-up/seed fields; their enemy
roster stays fixed by the scene config (only `GymFodderEnemies` selects its
roster from a setup).

**In-scene adoption (AH-0MVRMHYJR000Y9H8).** Every gym scene now applies the
shared `applySceneSetup` applier and re-seeds its content RNG from
`resolveSetupSeed` (through `CombatCoreScene._adoptCaptureSetup`), so the
`player`, `powerUps` and `seed` fields are live **before the first captured
frame** in every gym — including the six combat gyms (`GymPlayer`, `GymWeapons`,
`GymPowerUpsCombat`, `GymPowerUpsUtility`, `GymRechargeTuning`,
`GymWeaponLeveling`, `GymPowerUpLeveling`) that previously ignored an incoming
setup, and the
`GymRhythm` audition, whose fixed six-voice cast is completed on top of any
setup-granted voices. An absent setup
remains a no-op. `GymCurveSequencer` has no player and no intrinsic random
content (its waves are derived deterministically from the curve), so it applies
the shared seam as a documented no-op and **forwards** the setup (loadout,
power-up levels and resolved seed) to the `GymLevel` it launches — the recorded
gameplay is the launched level. Its registry entry now accepts the common
fields too (`SCENE_SETUP_INCAPABLE_TARGETS` is empty), so a setup is never
rejected or silently ignored there.

**A recorded gym is a faithful preview (spawn parity).** Because every gym
consumes the shared spawn seams, a capture records the game's behaviour rather
than a gym-only approximation: the wormhole-transit destination comes from
`resolveSpawnTransitTarget` (`src/scenes/core/spawnTransit.ts`), the
level-launch path copies each wave's `shootEnabled` and drives `march` waves
through the shared block (AH-0MVRMHSKH0066J9B), and
`src/scenes/gym/spawnParity.test.ts` pins the orbital transit, fire cadence and
march block against `PlayScene`. Per-gym verdicts and intentional divergences
(e.g. a gym-only HUD) are recorded in
[`docs/GYM_PARITY.md`](../GYM_PARITY.md#matrix).

**Per-gym scenario parameters (AH-0MVRMI0Q7001KG4Y).** The fields above are the
whole schema: each gym's scenario knobs that used to be fixed constants are now
first-class `setup` fields consumed by that scene — the formation-family SHOOT
toggle (`shootEnabled`, inherited by every spawned entity, accepted on the
fire-capable `GymBoss`/`GymFodderEnemies`/`GymMiniBoss`),
`GymPowerUpsCombat`'s threat-wave size (`threatCount`), `GymPlayer`'s obstacle
course (`obstacles`), `GymWeapons`' practice targets (`practiceTargets`) and
`GymPowerUpsUtility`'s mineral-field size (`minerals`). Because
`SCENE_SETUP_TARGET_EXTRA_FIELDS` is the whitelist the validator checks, a field
is only accepted on a target that actually consumes it; everything else is
rejected with `setup-not-supported`. `GymCentipede` and `GymMinerals`
intentionally do **not** accept `shootEnabled`: their entities are no-fire by
design and ignore the flag, so accepting it would silently drop it. The
round-robin **drop cadence** and the leveling gyms' **mineral-hold cadence** stay
fixed at the gyms' historical values (they are parity/tuning constants, not
capture framing), recorded with their reason in
[`docs/GYM_PARITY.md`](../GYM_PARITY.md#scripted-scene-setup-adoption-ah-0mvrmhyjr000y9h8).

**Every gym is representable in `examples/scenes.json`.** The shipped example
carries one scripted entry for every gym scene — all 17, including the
parameterised `GymLevel`/`GymFodderEnemies`, the boss gyms (`GymBoss`,
`GymMiniBoss`), the curve editor, the read-only `GymHangar` payload view and
the read-only `GymHexWar` ring harness. The seven-beat excitement-curve teaser
lives in its own file, `examples/teaserVideoScript.json`, and records the
shipped game scene rather than a gym (AH-0MVTNTHTI0041QIF); the two files are
kept separate so neither duplicates the other. `scripts/capture-scenes.test.ts`
and `src/multiSceneCaptureDocs.test.ts` pin the showcase against the full gym
registry, so dropping any gym's example fails the suite.

```json
{
  "scenes": [
    {
      "target": "GymPowerUpsCombat",
      "playMs": 1500,
      "captureMs": 5000,
      "label": "five-scout wave, firing on, shield 2",
      "setup": {
        "player": { "weapons": ["cannon"], "timedWeapons": [] },
        "powerUps": { "shield": 2 },
        "shootEnabled": true,
        "threatCount": 5,
        "seed": 8088
      }
    },
    {
      "target": "GymWeapons",
      "playMs": 1500,
      "captureMs": 5000,
      "label": "weapon showcase, practice targets on",
      "setup": {
        "player": { "weapons": ["spread", "dual", "rapid"], "timedWeapons": [] },
        "practiceTargets": true,
        "seed": 8091
      }
    },
    {
      "target": "GymPlayer",
      "playMs": 1500,
      "captureMs": 5000,
      "label": "clean flight, no obstacles",
      "setup": { "player": { "weapons": ["cannon"], "timedWeapons": [] }, "obstacles": false, "seed": 8086 }
    }
  ]
}
```

**Determinism.** A `seed` seeds the scene's content RNGs (mineral field, drop
cadence and random picks), so the same `scenes.json` reproduces the same
content. Every gym consumes it through the shared `resolveSetupSeed`; where a
gym has no random content (e.g. `GymPlayer`'s fixed obstacle course) the seed
is simply inert. It is content-level, not frame-level: frame timing, audio and
bot micro-jitter are not byte-identical, so clips are re-recordable but not
byte-reproducible. The resolved seed is reported per scene in the `--json`
payload.

```json
{
  "scenes": [
    {
      "target": "GymLevel",
      "playMs": 2000,
      "captureMs": 5000,
      "label": "level 4, wave 2, rapid + shield 2",
      "setup": {
        "level": {
          "level": 4,
          "name": "The Core",
          "waves": [
            {
              "groups": [
                { "enemyKey": "scout", "formation": "v", "count": 6, "spacingX": 26, "spacingY": 22, "startX": 240, "startY": 270 }
              ],
              "shootEnabled": true
            }
          ]
        },
        "startWave": 1,
        "player": { "weapons": ["rapid"], "timedWeapons": [] },
        "powerUps": { "shield": 2 },
        "seed": 42
      }
    },
    {
      "target": "GymFodderEnemies",
      "playMs": 1500,
      "captureMs": 2500,
      "setup": { "enemy": "grunt", "player": { "weapons": ["spread"] }, "seed": 7 }
    }
  ]
}
```

#### Generated-level scenes (`PlayScene`)

An entry may target the **shipped game** (`target: "PlayScene"`) instead of a
dev gym, so a clip shows real, procedurally generated campaign gameplay. A
`PlayScene` run is started **in-place** in the same page (no navigation, so the
single `MediaRecorder` keeps rolling) as a fresh **demo (bot-driven)** run
flying the persisted bot-tuning configuration, seeded from the entry's `seed`.

| Field | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `target` | `"PlayScene"` | yes | — | the shipped gameplay scene |
| `playMs` | positive integer | yes | — | warm-up play window |
| `captureMs` | positive integer | yes | — | nominal recorded capture window |
| `seed` | uint32 | no | a fresh random seed | determinism seed for the run |
| `level` | integer `1`–`LEVEL_COUNT` | no | `1` | campaign level to start at |
| `minWaves` | positive integer | no | `2` | waves that must start before the window may end |
| `maxCaptureMs` | positive integer | no | `3 × captureMs` | hard cap so a stalled run cannot hang |
| `startWave` | positive integer | no | `1` | wave of `level` the beat begins at (clamped to the level's wave list) — the way to show mid-level pressure or the **wave-10 mini-boss** in a short beat |
| `startBoss` | boolean | no | `false` | begin at the level's **final boss encounter** (no regular waves) so a beat can show the boss fight and its death |
| `setup` | object | no | — | dev-gated run configuration (loadout, power-ups, forced hold-full reward, boss hit preview) — see below |

Levels are **not** fixed-length, so the capture window is multi-wave-aware:
it runs for at least `captureMs`, extends until `minWaves` regular waves have
started, is hard-capped by `maxCaptureMs`, and ends early (reporting
`endedEarly: true`) if the run ends first. A truncated segment is **not** a
capture failure. Generated-level and gym scenes may be mixed in one config.

`level`, `seed`, `startWave` and `startBoss` are also dev-gated at the game
seam: `PlayScene` honours the launch-data start position only in dev builds (a
production build always starts at level 1, wave 1, before the boss), and the
live run position is published to the dev-only `window.__aiHellRunProgress`
handle the driver polls. These `seed` / `level` / `minWaves` / `maxCaptureMs` /
`startWave` / `startBoss` fields are **siblings** of `playMs`/`captureMs`
(they are generated-level-only; supplying them on a gym target is rejected
with `unsupported-scene-field`, and gym configuration belongs in `setup`).

##### Configuring a game-scene run (`setup`)

A `PlayScene` entry may also carry a `setup`, which the game scene applies as
**dev-gated launch data** (AH-0MVTNTHE0008UT2C). It is the same vocabulary the
gyms use, minus the level/formation fields (those are the campaign's job here):

| Field | Type | Default | Meaning |
|---|---|---|---|
| `player.weapons` | weapon id array | `["spread", "dual"]` | permanent weapons for the run |
| `player.timedWeapons` | weapon id array | `[]` | weapons granted with the timed countdown |
| `player.weaponLevels` | `{ id: level }` | `{}` | per-weapon permanent level `1`–`SCENE_SETUP_WEAPON_LEVEL_MAX` (`5`) |
| `player.heading` | degrees (`0` = right, `-90` = up) | — | stationary facing; ignored by the bot, which steers |
| `powerUps` | `{ id: level }` | `{}` | power-up id → permanent level |
| `mineralReward` | hold-full reward id | — (random) | forces the reward a full mineral hold resolves to; a demo (bot) run always takes it |
| `bossHitsRemaining` | positive integer | — (full pool) | hits the boss has left when it spawns (the entity's `initialHp` seam), bounded by the 200-hit pool |

Absent `setup` (and every production build) behaves exactly as an ordinary
run. A field the game scene cannot consume is rejected with
`setup-not-supported`; the hold-full reward id must be one of
`SCENE_SETUP_MINERAL_REWARD_IDS` (`unknown-mineral-reward`), and the hit
preview must be `1`–`200` (`invalid-boss-hits`).

```json
{
  "scenes": [
    {
      "target": "PlayScene",
      "playMs": 2000,
      "captureMs": 8000,
      "level": 4,
      "seed": 42,
      "minWaves": 3,
      "startWave": 2,
      "label": "generated level 4 from wave 2, three waves"
    },
    { "target": "GymBoss", "playMs": 3000, "captureMs": 4000, "label": "boss" }
  ]
}
```

#### Which config ships what: teaser vs gym family

Two example configs ship, each with a single purpose:

| File | Purpose | Targets |
|---|---|---|
| `examples/teaserVideoScript.json` | the **teaser/showcase video** — the real game, played by the bot, no debug chrome | `PlayScene` only |
| `examples/scenes.json` | the **gym-family showcase plus the Hangar War screens** — one entry per gym, as a copy-paste guide to each scenario's setup, and one static entry per Hangar War screen | dev gyms + `HangarScene`/`HexMapScene` |

Record the teaser with:

```bash
npm run capture:scenes -- --config examples/teaserVideoScript.json \
  --output capture-output/teaser.webm --json
```

The teaser is **seven beats** with a deliberate difficulty curve, each a short
window into a campaign level with its own determinism seed, start position and
`setup`:

| # | Beat | Level | Start | Pay-off |
|---|---|---|---|---|
| 1 | Opening spectacle — maxed arsenal, dense waves | 7 | wave 6 | six-slot level 2–5 loadout in a late-level fight |
| 2 | Humble origins — default cannon | 1 | wave 1 | forced `mineral_scoop` hold-full resolution |
| 3 | First steps up | 2 | wave 2 | three weapons at level 1 |
| 4 | Escalation | 4 | wave 4 | five slots at levels 1–2 |
| 5 | Mini-boss | 5 | **wave 10** | the wave-10 mini-boss dies on camera |
| 6 | Reprise — horde and lane traffic | 8 | wave 5 | stronger guns, different pressure |
| 7 | Main boss — the Gauntlet finale | 10 | **boss encounter** | boss spawns with 40 hits left and dies on camera |

**When to use which target.** Use `PlayScene` when the clip should look like
the game a player buys — the bot playing, shipped HUD, no dev overlays — and
when the beat's state can be expressed with `level`/`seed`/`startWave`/
`startBoss` plus the `setup` above. Use a **gym** when you need to demonstrate
one mechanic in isolation with exact state (formations, weapon benches,
power-up utilities): gyms draw a scene index link and on-screen DAMAGE/SHOOT
controls, so they are for feature demos, not for the teaser.

Each generated-level scene in the `--json` payload additionally reports
`seed`, `level`, `wavesCaptured` and `endedEarly` alongside its timings.

#### The shipped examples: the teaser arc and the gym showcase

Two config files ship with the repo, each with one purpose:

- **`examples/teaserVideoScript.json`** — the **seven-beat excitement-curve
  arc** the scripted showcase video is recorded from (parent
  AH-0MVPJ3NSK008V5VB). Every beat targets the shipped `PlayScene`, played by
  the demo bot with no gym chrome, and carries an explicit campaign `level`, a
  pinned `seed` and a `playMs`/`captureMs` window, so its loadout and its
  on-camera pay-off are deterministic (AH-0MVTNTHTI0041QIF).
- **`examples/scenes.json`** — the **gym showcase**: one scripted entry for
  every gym scene under `src/scenes/gym/` (all 17, including the parameterised
  `GymLevel`/`GymFodderEnemies`, the boss gyms, the curve editor, the
  read-only `GymHangar` payload view and the read-only `GymHexWar` ring
  harness), each carrying a copy-paste `setup`, plus a static
  `{ "demo": false }` entry for each shipped Hangar War screen
  (`HangarScene`, `HexMapScene`, AH-0MVWMUQUC003WXF5).

The teaser arc, in order:

| # | Beat | Level | Seed | Pay-off |
|---|---|---|---|---|
| 1 | Opening spectacle | 7 | `1101` | maxed arsenal against dense waves from wave 6 |
| 2 | Humble origins | 1 | `2202` | default cannon only; the full mineral hold resolves to the **Hull Full** (`mineral_scoop`) reward |
| 3 | First steps up | 2 | `3303` | three weapon slots at level 1 |
| 4 | Escalation | 4 | `4404` | five slots at levels 1–2, denser waves |
| 5 | Mini-boss | 5 | `5505` | the **mini-boss death** on the wave-10 encounter |
| 6 | Reprise | 8 | `6606` | horde and lane traffic with stronger guns |
| 7 | Main boss | 10 | `7707` | the **Gauntlet finale** and its death, shortened by `bossHitsRemaining: 40` |

The seeds (`1101`…`7707`) are pinned, so re-running the teaser reproduces the
same loadouts and content. The two boss beats carry a **broadside** weapon on
purpose: a captured scene takes no player input, so the auto-firing ship keeps
its default heading (`0` = right) and its forward guns can never reach a boss
that sits directly above it — broadside fires perpendicular to the heading,
sending one shot straight up the screen. The boss beats reach their encounter
on schedule through `level`/`startWave`/`startBoss`, and `bossHitsRemaining`
starts the boss inside its pool so the death lands within the beat window.
Three setup fields exist for these examples:

- **`player.weaponLevels`** grants a weapon above level 1: each entry
  `{ "<weapon id>": <level> }` applies that many **permanent** grants with
  `equipWeapon(id, true)`, so a weapon listed in both `player.weapons` (the
  level-1 grant) and `weaponLevels` starts at `1 + level`. Levels must be
  integers `1`–`SCENE_SETUP_WEAPON_LEVEL_MAX` (`5`); omit the field (or leave
  it `{}`) for no extra grants, so every weapon stays at the level
  `player.weapons` gives it. Any setup-capable gym accepts it; an out-of-range
  level raises `invalid-weapon-level` (and an unknown weapon id raises
  `unknown-weapon-id`).
- **`setup.mineralReward`** forces the reward a **full mineral hold** resolves
  to in the level gyms (`GymLevel`, `GymBotTuning`), instead of their random
  pick — the deterministic Hull Full pay-off in scene 2. The value must be one
  of the hold-full choice ids (`SCENE_SETUP_MINERAL_REWARD_IDS`: the drop
  catalogue minus the `reset` utility); omit it to keep the random choice. A
  non-choice id raises `unknown-mineral-reward`, and the field on a target
  that cannot consume it raises `setup-not-supported`.
- **`setup.bossHitsRemaining`** starts the spawned boss/mini-boss with that
  many hits left, through the entity's existing `initialHp` seam. It is
  accepted only on the boss-capable gyms (`GymBoss`, `GymMiniBoss`) and must
  be a positive integer no greater than the target's total hit pool
  (`SCENE_SETUP_BOSS_TOTAL_HITS`: `200` for `GymBoss`, `10` for `GymMiniBoss`);
  omit it for the full pool. A non-integer, non-positive or out-of-pool value
  raises `invalid-boss-hits`; the field on any other target raises
  `setup-not-supported`.
- **Scenario knobs** (`shootEnabled`, `threatCount`, `obstacles`,
  `practiceTargets`, `minerals`) configure the gym-only training layers listed
  in the table above. Booleans accept only `true`/`false`
  (`invalid-setup-type`); counts must be integers inside
  `SCENE_SETUP_SCENARIO_COUNT_BOUNDS` (`invalid-scenario-count`). Supplying one
  on a target that does not declare it raises `setup-not-supported`, so an
  accepted field is always consumed by the scene.

These fields configure state the game already has (permanent weapon grants,
`initialHp`, the hold-full choice), so they are config-only and dev-gated: the
shipped bundle and the gym↔game parity contract are unchanged.

```json
{
  "scenes": [
    {
      "target": "GymLevel",
      "playMs": 2000,
      "captureMs": 8000,
      "label": "Opening spectacle — maxed arsenal",
      "setup": {
        "level": {
          "level": 7,
          "name": "Opening Spectacle",
          "waves": [
            {
              "groups": [
                { "enemyKey": "scout", "formation": "v", "count": 12, "spacingX": 30, "spacingY": 22, "startX": 180, "startY": 140 }
              ],
              "shootEnabled": true
            }
          ]
        },
        "player": {
          "weapons": [],
          "timedWeapons": [],
          "weaponLevels": { "spread": 5, "dual": 4, "rapid": 5 }
        },
        "powerUps": { "magnet": 3, "mineral_scoop": 3 },
        "seed": 1101
      }
    },
    {
      "target": "GymMiniBoss",
      "playMs": 2000,
      "captureMs": 8000,
      "label": "Mini-boss — escort and death",
      "setup": {
        "player": { "weapons": ["spread", "dual", "rapid", "broadside"], "weaponLevels": { "wave_laser": 2, "ricochet": 2, "broadside": 3 } },
        "bossHitsRemaining": 1,
        "seed": 5505
      }
    }
  ]
}
```

Record the teaser arc once with `npm run capture:scenes -- --config
examples/teaserVideoScript.json`, and the gym showcase with `--config
examples/scenes.json`; `--json` reports each scene's timings and seeds
(see [Output](#output) and [`--json` shape](#json-shape)).

#### Capturable scenes

`target` may be any **capturable scene key**: the dev gym scenes discovered
under `src/scenes/gym/` (`Gym<Name>`) plus the shipped Hangar War screens
(`HangarScene`, `HexMapScene`). The two registries in
`scripts/capture-scenes.mjs` are the single source of truth shared by the
CLI's pre-boot validation and the page-side director's `start(key)` guard:
`WATCHABLE_GYM_SCENE_KEYS` + `PARAMETERISED_GYM_SCENE_KEYS` partition the
gyms, and `HANGAR_WAR_SCENE_KEYS` names the shipped screens.

**Hangar War screens** are boot-registered in `src/core/gameConfig.ts` (not
dev gyms), so the director starts them without the gym page-discovery check.
They need no launch parameter; an optional `setup` may carry `demo` and
`demoDwellMs` (see the table above), and the shipped example uses
`{ "demo": false }`. A `--hangar` capture reaches the hangar through the
normal menu instead; see
[Hangar War screens](#hangar-war-screens---hangar-and-capture-targets).

**Watchable gym scenes.** `target` may be one of the dev gym scenes discovered
under `src/scenes/gym/` (`Gym<Name>`), minus the two **parameterised** scenes
that cannot start without a caller-supplied parameter:

`GymAsteroidStress`, `GymBoss`, `GymBotTuning`, `GymCentipede`,
`GymCurveSequencer`, `GymHangar`,
`GymHexWar`, `GymLooper`, `GymMinerals`, `GymMiniBoss`, `GymPerformance`, `GymPlayer`,
`GymPowerUpLeveling`,
`GymPowerUpsCombat`, `GymPowerUpsUtility`, `GymRechargeTuning`, `GymRhythm`,
`GymSineWaver`, `GymSwooper`, `GymWeaponLeveling`, `GymWeapons`, `GymWeaponTuning`.

`GymFodderEnemies` (needs an `enemy` setup) and `GymLevel` (needs a `level`
setup) are **rejected** with `unsupported-target` when no setup is supplied;
give them a valid `setup` and they become capturable. Every gym is therefore
either **watchable directly** or **watchable with a required launch
parameter** — the two registries (`WATCHABLE_GYM_SCENE_KEYS` and
`PARAMETERISED_GYM_SCENE_KEYS` in `scripts/capture-scenes.mjs`) exhaustively
partition the gyms, with no gym in both and none in neither; the pinning test
asserts that partition against the gym files on disk. The registry is the
**single source of truth** shared by the CLI's pre-boot validation and the
page-side director's `start(key)` guard, so adding or removing a gym scene
without updating it fails the suite instead of silently drifting.

#### Hangar-war gym scenes

`GymHangar` and `GymHexWar` are the two watchable scenes of the Hangar War
(GDD §8.1/§8.2). Both are **read-only** views of shipped code — they render the
same model/renderer pair the game's screens render and own no rule of their own,
so a capture shows exactly what a player sees:

- **`GymHangar`** — the hangar screen. It calls the game's own
  `buildHangarScreenModel` + `renderHangarScreen`
  (`src/scenes/hangarWar/hangarScreen.ts`) against an injected hangar-war
  payload: banked minerals and cores, ring progress, the unlock tree
  (cost/owned/gated) and the hull / starting-weapon / modifier deployment
  selector with its `▶ DEPLOY` row. No handlers are attached, so a purchase
  cannot be triggered from the gym.
- **`GymHexWar`** — the hex ring. It renders the shipped hex map
  (`buildHexMapModel` + `renderHexMap`) — the hangar at the centre, the ring
  around it and every hex's known-ahead intel — **with the between-sortie
  report rolled in**: the shipped **attack arrows** (one per attack in the
  record the **shipped** frontier tick, `runFrontierTick`, produces over the
  payload) and the left-hand attack panel for the inspected hex's arrow
  endpoint — that attack's `buildDefenceReport` row, copied verbatim (no
  recomputation). There is no separate report view: `focusMapRow(key)` selects
  which hex the read-only panels describe, so a capture can show the arrows and
  the numbers behind any attack. Its control surface drives `take hex → leave
  bot → tick` through the documented deterministic harness double
  (`src/core/hangarWar/fakeFrontierClock.ts`) and re-renders the integrated view
  from the shipped record for the resulting payload, so a capture can show a
  hold, a fall, and the arrows/panel without simulating a battle. It can also
  declare the sortie's outcome (`setDeploymentWon(won)`, or launch-data
  `deploymentWon`, beside `setPlayerAttackingHex`) so a capture can show a
  **winning** deployment at a queued attack's natural origin **defusing** it —
  the shared map copies the report's own `DEFUSED: struck first at <origin> —
  the attack on <hex> never launched` line into `LAST SORTIE` (parent
  AH-0MWL7P5T50030229), with no gym-local copy of the rule.

Both scenes consume the shared capture `setup` seam as a documented no-op (they
have no player) and use `setup.seed` for their deterministic sample payload; a
supplied `payload` wins. They are listed in `WATCHABLE_GYM_SCENE_KEYS`, carry
current rows in [`docs/GYM_PARITY.md`](../GYM_PARITY.md#hangar-war-rows-ah-0mvuxcc5j0028ogq)
and their parity is pinned by `src/scenes/core/gymParityDocs.test.ts`.

### Validation (before anything boots)

The config is read and validated **before any Vite server or browser starts**.
A bad config fails fast, prints `Scene config error: <actionable message>` to
stderr and exits **1** — it never records a partial or blank video:

| Error code | Cause |
|---|---|
| `missing-file` / `unreadable-file` | the path does not exist / cannot be read |
| `malformed-json` | the file is not valid JSON |
| `invalid-config` | the JSON is not an object with a `scenes` list |
| `empty-scenes` | `scenes` is empty |
| `invalid-target` | `target` is missing or not a non-empty string |
| `unknown-target` | `target` is not a discovered gym scene key |
| `unsupported-target` | `target` is one of the parameterised gym scenes |
| `invalid-duration` | `playMs`/`captureMs` is not a positive integer (mirrors `--count`) |
| `unknown-setup-field` | a `setup` field that does not exist |
| `invalid-setup-type` | a `setup` field has the wrong type or shape |
| `unknown-enemy-key` | an unknown `enemy` / group `enemyKey` |
| `unknown-formation-kind` | an unknown group `formation` |
| `unknown-weapon-id` | an unknown weapon id in `player` |
| `unknown-power-up-id` | an unknown `powerUps` key |
| `invalid-level-index` | `level.level` is not an integer `1`–`LEVEL_COUNT` |
| `invalid-wave-index` | `startWave` is not a valid 1-based wave index |
| `missing-setup-parameter` | a parameterised target's setup omits `level`/`enemy` |
| `setup-not-supported` | a `setup` (or a field it cannot consume) on a target that cannot accept it |
| `invalid-seed` | `seed` is not a 32-bit unsigned integer |
| `invalid-weapon-level` | a `player.weaponLevels` level is not an integer `1`–`5` |
| `invalid-player-heading` | a `player.heading` is not a finite number of degrees |
| `unknown-mineral-reward` | a `mineralReward` is not a hold-full choice reward id |
| `invalid-boss-hits` | a `bossHitsRemaining` is not a positive integer within the target's hit pool |
| `invalid-scenario-count` | a `threatCount`/`minerals` value is not an integer within `SCENE_SETUP_SCENARIO_COUNT_BOUNDS` |
| `invalid-scene-level` | a generated-level `level` is not an integer `1`–`LEVEL_COUNT` |
| `invalid-scene-field` | a generated-level `minWaves`/`maxCaptureMs` is not a positive integer |
| `unsupported-scene-field` | a generated-level-only field (`seed`/`level`/`minWaves`/`maxCaptureMs`) is supplied on a gym target |

### Fades and timing

Between consecutive scenes the page-side overlay **fades to black over
`SCENE_FADE_MS` (250 ms)**, the next scene is started **behind the black**, and
the overlay **fades from black over another 250 ms** — a 500 ms transition.
The recorded timeline is therefore:

```text
scene i window :  [startMs, endMs]  = playMs + captureMs
next startMs   :  endMs + 2 * 250 ms
totalMs        :  last endMs
```

`startMs`/`endMs` are the **planned** offsets in the output timeline, i.e.
exactly what a `--json` consumer (or an editor) needs to locate each scene.
The fade probe does not trust them alone: the driver records each scene's
actual wall-clock start and probes the measured transition windows, so a short
pre-roll or page round-trip jitter cannot desynchronise the verification.
After recording it probes a frame at each scene midpoint and several frames
across every transition window; a transition that never darkens the picture,
or a fade with no measurable contrast, **fails the capture** rather than
reporting a fade-less clip as OK (thresholds `SCENE_FADE_DARK_LUMA` /
`SCENE_FADE_CONTRAST_LUMA` in `scripts/capture-scenes.mjs`).

### Output

A multi-scene capture writes exactly **one** WebM:

| Invocation | Output file |
|---|---|
| `npm run capture:scenes -- --config scenes.json` | `capture-output/scenes-<ISO-timestamp>.webm` (git-ignored) |
| `… --config scenes.json --output clips/showcase.webm` | `clips/showcase.webm` (a relative path resolves against the cwd — the package root under `npm run`; missing parent directories are created) |

The video is **960×540** with the game's own SFX, preferring
`video/webm;codecs=vp9,opus` and falling back per the shared
`resolveCaptureMimeType` order (VP8+Opus, then plain WebM). The scene list is
one output file recorded on one page, so `--count`/`--all-scenarios` do not
apply to it.

### `--json` shape

`--json` prints the scene payload (the required fields) plus the shared probe
fields (e.g. `output`, `bytes`, `nonTrivial`, `fadeVerified`, `fadeReasons`,
`outputDurationMs`, `pageErrors`):

```json
{
  "outputPath": "capture-output/scenes-2026-10-24T20-00-00-000Z.webm",
  "sceneCount": 3,
  "fadeMs": 250,
  "totalMs": 17000,
  "scenes": [
    { "target": "GymPlayer", "playMs": 2000, "captureMs": 3000, "startMs": 0, "endMs": 5000 },
    { "target": "GymWeapons", "playMs": 1500, "captureMs": 2500, "startMs": 5500, "endMs": 9500 },
    { "target": "GymBoss", "playMs": 3000, "captureMs": 4000, "startMs": 10000, "endMs": 17000 }
  ],
  "output": "…/capture-output/scenes-2026-10-24T20-00-00-000Z.webm",
  "nonTrivial": true,
  "durationMs": 17000,
  "outputDurationMs": 17020,
  "fadeVerified": true,
  "fadeReasons": []
}
```

`durationMs` is the planned timeline; `outputDurationMs` is the decoded length
of the written WebM (they differ by a few tens of milliseconds of encoder
padding). `nonTrivial` is true only when **both** the shared video+audio
verdict **and** the fade verification pass. The process exits `0` on success
and `1` for an invalid config or a failed video/audio/fade verdict.

### How it works

The dedicated path reuses the existing capture session machinery rather than
duplicating it:

1. Read and validate the scene list (above), then boot one Vite dev server and
   one headless Chromium browser.
2. Load the game, press **Enter** (a trusted gesture that resumes the shared
   `AudioContext`), and wait out `--warmup`.
3. Install the audio tap, resolve the mime, and install the page-side
   **composite overlay** canvas that mirrors the game canvas (plus a black fade
   layer).
4. Start **one** `MediaRecorder` on the composite canvas, then drive the scene
   sequence: for each scene call the director's `start(key)`, wait `playMs`
   then `captureMs`; between scenes fade to black, start the next scene behind
   the black, and fade from black.
5. Stop the recorder once, probe the decoded WebM (video, audio and the fade
   windows), write the single output file and print the report / `--json`
   payload.

The page-side director is registered **at boot in dev builds only**
(`import.meta.env.DEV`, mirroring `window.__aiHellScenario`); Vite folds the
flag to `false` in a production build, so the registration body is
dead-code-eliminated and `npm run check-bundle` stays green. `start(key)`
switches scenes **in-page** through the Phaser scene manager — no navigation
or reload, so the single recorder survives — and throws a typed
`SceneConfigError` for an unknown, blank or parameterised key rather than
recording a blank scene. Targets are **dev gym scenes**, not generated
shipped-game levels.

#### Exactly one scene runs and it is the visible one

`start(key)` guarantees that after any switch **exactly one scene is running
and it is the requested scene**, independent of Phaser's registration order
and of whatever was running before (AH-0MVNWJ5FH006QD8V). It stops **every
active scene other than the target** and then brings the target to the top.
This matters because Phaser's `SceneManager.start(key)` only shuts down and
restarts the **target** scene, while its renderer draws every running scene
in **registration** order:

- the **very first** switch already has a scene running — the capture pipeline
  presses Enter to satisfy the autoplay policy, which starts `PlayScene` — so
  without the stop it would be recorded underneath the first gym scene;
- a boot-registered `PlayScene` renders **above** a lazily-added gym scene, so
  later gym → level switches would record the wrong scene;
- every previous capture scene would keep updating (CPU, timers, spawners and
  in-flight SFX on the shared `AudioContext`) for the rest of the recording.

Scenes are stopped, not slept, so re-requesting a scene records a **fresh**
run rather than resuming a half-finished one. This is a capture-only
behaviour: gameplay, scene registration order and the shipped bundle are
unchanged.

## Progress output & dependency preflight

A capture spends ~20 s producing no output (Vite + browser startup, warm-up,
recording, decode), which is easy to mistake for a hang. The command therefore
writes **milestone lines and a recording heartbeat to stderr** while reserving
stdout for the final report / `--json` payload
(AH-0MUWTNPY8003GGAA):

```
[capture] Starting Vite dev server…
[capture] Launching headless Chromium…
[capture] Loading http://127.0.0.1:46321/…
[capture] Starting in-game demo (Watch Demo)…
[capture] Recording the full run (tail 5.0s, cap 1800.0s)…
Recording [------------------------]   0%  2.0s/1800.0s  ETA 1798.0s
Recording [#-----------------------]   4%  65.0s/1800.0s  ETA 1735.0s
[capture] Encoding and probing the clip…
```

The full-run heartbeat reports **elapsed against the `--max-duration` cap**,
not against an assumed run length (the run length is not known in advance).

On a TTY the heartbeat overwrites itself in place; when redirected (logs, CI)
each heartbeat is a separate line. `--json` suppresses the human report and
prints only the JSON payload on stdout.

If the `playwright` devDependency or its Chromium binary is missing, the
command fails fast with the fix instead of a raw module-resolution stack:

```
playwright is required for automated gameplay capture but is not available.
Run: npm install && npm run capture:install
```

## The automated player (the bot)

**Default: the shipped in-game demo.** Since AH-0MUX496IJ0041O3V the capture
records the game's own **attract/demo mode** — the survival-first bot in
`src/ai/` plays a real run (seeking power-ups/minerals, dodging fire) with no
external input. The capture only starts the demo (Tab → Enter on **Watch
Demo**) and records it. `resolveCaptureMode` / `captureStartKeys` in
`scripts/capture-gameplay.mjs` select this path (default) versus the scripted
fallback; `planScenarioLaunch` additionally selects the per-kind dev-scenario
lifecycle (jump vs bot-flown promo) when `--scenario` is used. This is the
higher-quality clip and exercises the same code that
ships.

**Fallback: the scripted sweep plan.** `scripts/capture-bot.mjs` owns the
legacy player, retained behind `--scripted`. It deliberately does **not**
reach into Phaser internals — it is a fixed, wall-clock-relative key plan:

- The ship **auto-fires**, so steering is the whole job.
- `BASE_SWEEP_PATTERN` is a deterministic left↔right sweep with small
  vertical bobs; `buildScriptedPlan(durationMs)` repeats it (truncating the
  final step) until the requested clip length is covered.
- Each step becomes a real `ArrowLeft` / `ArrowRight` / `ArrowUp` /
  `ArrowDown` hold via Playwright.

It drives **`PlayScene`, level 1, wave 1** (6 Scouts in a `v` formation)
straight from **Play Game** — nothing else needs to be navigated. This is the
`--scripted` fallback path; the default demo mode instead runs the shipped
`src/ai/` bot through the `Watch Demo` control.

The plan builder and the clip-verification predicate are pure functions,
unit-tested in `scripts/capture-gameplay.test.ts` (no browser
required). The browser/encode path itself is **not** unit-tested: the vitest
suite stubs the canvas (`src/test/setup.ts`), so there is nothing real to
record — it is exercised by `npm run capture` instead.

## Output & how "non-trivial" is verified

Output is a standard WebM file in `capture-output/` (git-ignored) by default.
`npm run capture` prints a report and exits **non-zero** if the clip is
trivial, so it can gate a future job:

```
AI_Hell automated gameplay capture
=================================
Output:     …/capture-output/gameplay-….webm
Size:       3561.3 KiB
Resolution: 960x540 @ 12799 ms
Renderer:   WebKit WebGL
Non-black:  1.29% of pixels
Colours:    564 distinct (16-level buckets)
Motion:     0.0033 mean frame delta
Audio:      1 track(s), peak 0.4447, rms 0.0775
Non-trivial: yes
```

The probe (`isNonTrivialClip`) rejects an **empty** recording, a clip with **no
decodable frames**, an essentially **black** frame, a frame with **too few
colours**, and **static** frames. AI_Hell is intentionally dark (neon sprites
on black), so the thresholds are deliberately loose — "actual gameplay/VFX,
not black or static" — rather than requiring a bright image.

The clip verdict is now the **combination** of the video probe and the audio
probe (see [Audio capture](#audio-capture)): a clip with no audio track, or
with decoded audio at/below the silence floor, fails and the command exits
non-zero — so `npm run capture` can no longer silently emit a silent clip.

### Effective frame rate: rejecting a starved recording

The probe also counts the clip's **video frames** and reports the
**effective frame rate** (`effectiveFps` = video frames ÷ clip duration,
alongside `frameCount`; `null` when no frame count is available). The frame
count comes from the recorded WebM **container** — the `SimpleBlock`/`Block`
elements of the video track, counted by `scripts/capture-webm-frames.mjs`,
which agrees with `ffprobe -select_streams v:0 -count_packets` — and is handed
to the page probe as `containerFrameCount`. It used to come from the page's
`<video>.getVideoPlaybackQuality().totalVideoFrames`, which only counts the
frames the decoder read around the probe's seeks: a healthy 256 s clip with
14,131 frames (≈55 fps) was reported as 366 frames / 1.4 fps and rejected as
stalled (AH-0MY7A8715005UJBZ). The decoded count is kept as the fallback when
no container count is available (or when the probe can only measure a
truncated in-page prefix).
`isNonTrivialClip` rejects a recording below **`MIN_EFFECTIVE_FPS` (15 fps)**
with the reason `recording is stalled (<fps> fps < 15 fps): the page rendered
too slowly to record the scene — the WebGL backend (SwiftShader software
rendering instead of the hardware GPU) and host load both starve the capture;
check the capture log's renderer line (docs/dev/gameplay-capture.md) and
re-record on an idle host` (AH-0MVTI3O650064IM7, reworded by
AH-0MY7A8715005UJBZ).

Why it matters: the capture encodes with `MediaRecorder` on the CPU, and when
the WebGL backend falls back to SwiftShader (or the GPU request silently lands
on it) it also renders on the same CPU. On a busy host the page can drop
to a few frames per second — a 78 s clip was once recorded in 441 frames
(≈5.7 fps) — and because Phaser **caps its delta**, game time then advances at
a fraction of wall clock: a 10 s `captureMs` window contains almost no
simulated time, so scenes freeze on camera and scripted pay-offs (boss deaths,
hold-full rewards) cannot happen. Such a clip used to pass every other verdict.
**Record scripted scenes on an idle host** and check `effectiveFps` in the
`--json` payload before accepting a take.

For a `--count` **batch**, the report lists one line per iteration and the
command exits non-zero if any iteration failed; the naming, validation,
continue-on-failure and `--json` rules are documented in the **Batch capture**
section above.

## Rejected alternatives

### B. CDP screencast / per-frame capture

Playwright's built-in `recordVideo` (CDP `Page.startScreencast`, muxed by
Playwright's bundled ffmpeg) or `canvas.toDataURL()` per frame piped to
ffmpeg.

**Rejected because:** the screencast captures the **browser viewport**, not
the canvas, at a browser-driven cadence, so it can drop/duplicate frames under
load and may include letterboxing; and its encode path depends on Playwright's
**minimal ffmpeg build**, which (verified) ships only `libvpx` **VP8** and no
VP9/H.264 decoder — a dead end for any in-house transcoding, frame extraction
or inspection. Approach A instead yields a WebM blob we fully control and can
decode/probe in-page.

### C. In-engine snapshot loop

A dev-only mode calling `Phaser game.renderer.snapshot()` on a fixed tick,
writing frames and encoding externally.

**Rejected because:** snapshotting is synchronous and stalls the game loop;
it needs in-engine dev hooks (touching `src/`, against the spike's "opt-in,
no shipped-bundle impact" constraint); it captures only what the renderer
draws (no live composited canvas / any overlay); and audio would still need a
separate path. Strictly more code than A for no gain here.

### D. Deterministic replay

Drive `src/test/gameHarness.ts` with a recorded/seeded input sequence, render
headless and encode.

**Rejected for this spike because:** the game is **not deterministic yet** —
wave/spawn timing still draws from wall-clock and `Math.random()` (see below)
and there is no input-recording/replay format. Best long-term
reproducibility, but it would require seeding all RNG *and* building a replay
format — both explicitly out of scope. Revisit once determinism lands.

## Known limits

### Headless WebGL reliability

#### Hardware GPU rendering and the SwiftShader fallback

`Phaser.AUTO` resolves to **WebGL** in headless Chromium. The capture asks for
the host **hardware GPU** through ANGLE's Vulkan backend and adds
`--ignore-gpu-blocklist` and `--enable-gpu-rasterization`:

```
--no-sandbox
--disable-background-timer-throttling
--disable-backgrounding-occluded-windows
--disable-renderer-backgrounding
--ignore-gpu-blocklist
--enable-gpu-rasterization
--use-gl=angle
--use-angle=vulkan
```

The explicit `--use-gl=angle --use-angle=vulkan` pair is required: with only
the blocklist/rasterisation switches Chromium still picks ANGLE's SwiftShader
Vulkan device on a GPU-capable host (the same finding as the frame-time
harness, `scripts/perf-launch.mjs`). Both the capture and the harness build
their switches from that module, so the two can never drift apart.

**Requirement:** a **Vulkan-capable GPU with a working driver on the capture
host** (this host: the AMD Renoir iGPU, `/dev/dri/renderD128`, rendering as
`ANGLE (AMD, Vulkan 1.4.335 (AMD Radeon Graphics (RADV RENOIR)), radv)`). With
that backend the page clears the 15 effective-fps floor on an idle host, where
SwiftShader stalls at 4–10 fps and every take is rejected as stalled
(AH-0MY7A8715005UJBZ).

**Fallback:** the capture never fails just because the GPU is unavailable. If
the hardware launch throws, or the browser's unmasked renderer
(`WEBGL_debug_renderer_info.UNMASKED_RENDERER_WEBGL`, classified by the shared
software-rasteriser patterns in `scripts/perf-report.mjs`) is a software
rasteriser (SwiftShader, llvmpipe, …) or cannot be read at all, the hardware
browser is closed and the capture relaunches with
`--enable-unsafe-swiftshader` (the software backend), reporting why in the
capture log (`GPU WebGL backend unavailable (…); falling back to the software
(SwiftShader) WebGL backend.`). SwiftShader renders correctly but on the CPU,
so expect low effective fps there — see
[Effective frame rate](#effective-frame-rate-rejecting-a-starved-recording).

The active backend is printed at launch (`WebGL renderer: … (hardware GPU)` or
`… (software SwiftShader fallback)`) and each clip report's `Renderer:` line
carries the unmasked string, so a capture log always says which backend
rendered it.

If a future browser/config loses WebGL altogether, force the renderer
explicitly (`type: Phaser.CANVAS`) or fall back to approach C. Treat headless
WebGL as "works, but verify after Playwright/Chromium upgrades".

### Audio capture

The captured clip carries the game's **own SFX**, synchronised with the
recorded gameplay — no separately generated bed and no external mux
(AH-0MUWTNPYJ0031FQE).

**How the tap works (approach A1 — page-side, no `src/` change).** The game
owns exactly one `AudioContext`: `installGameAudio` pins it to Phaser's sound
manager at boot and every SFX routes through a single master `GainNode`
connected to `context.destination` (`src/audio/sfxPlayback.ts`,
`src/audio/effects.ts`). Before the page's first script runs, the capture
installs a wrapper via Playwright's `page.addInitScript` that intercepts
`AudioNode.prototype.connect`: whenever a node is connected to
`context.destination`, the same source is **also** connected to a
`MediaStreamAudioDestinationNode` created lazily on that same context. The
recorder stream is then the canvas video tracks plus the capture
destination's audio tracks:

```js
new MediaStream([
  ...canvas.captureStream(60).getVideoTracks(),
  ...captureDest.stream.getAudioTracks(),
]);
```

Only connections to `context.destination` are mirrored, so the tap cannot
feed back into itself, and a node that bridges several inputs is still
tapped once per context. The wrapper mirrors the original `connect` return
value and never throws — a tap failure must not break the game's own audio.

Because the tap is injected page-side, `src/` and the shipped Vite bundle are
untouched (`npm run check-bundle` still passes). The recorder mime is chosen
by `resolveCaptureMimeType`: **`video/webm;codecs=vp9,opus`**, then
`video/webm;codecs=vp8,opus`, then plain `video/webm`; when no game audio is
available it falls back to the matching video-only list so the container
never advertises an Opus track it will not contain.

**Why it works under the browser autoplay policy.** Browsers block an
`AudioContext` from starting until a user gesture. The capture's Enter
keypress (which activates **Play Game**) is a real, trusted gesture, and
`MenuScene`'s handler calls `resumeAudioContext(this.sound)` — the same path
a human player uses. The capture waits (bounded, 3 s) for the shared context
to report `running` before recording; if audio never becomes available it
records video-only and reports the track as absent rather than failing.

**No system audio device needed.** Headless Chromium is CPU-rendered and has
no sound card, but `MediaStreamAudioDestinationNode` renders the Web Audio
graph into the media stream regardless of any hardware output device, so the
tap works in CI exactly as it does locally.

**How audio is verified (no auditioning).** After the recorder stops, the
in-page probe decodes the produced WebM/Opus blob with
`AudioContext.decodeAudioData`, samples every channel and reports
`audioTrackCount`, `audioPeak` and `audioRms`. The pure `evaluateAudioTrack`
helper turns those into a verdict against documented floors
(`AUDIO_SILENCE_PEAK_FLOOR = 0.005`, `AUDIO_SILENCE_RMS_FLOOR = 0.0005`);
AI_Hell's early levels are sparse, so a low but non-zero **peak** is the
primary gate. `combineClipVerdict` then requires **both** the video and the
audio verdict to pass, and the report and `--json` payload expose the result.
If decoding is unsupported or the blob cannot be decoded, the failure is
reported explicitly (`audioDecodeError` / an `Audio:` report note) and the
clip fails rather than silently passing. A clip with no audio track, or with
decoded audio at/below the floor, exits non-zero.

### Determinism gaps

Only the VFX RNG is seeded (`src/vfx/explosionParticles.ts`,
`src/vfx/playerDeathJuice.ts`). Wave/spawn/timing randomness still uses
wall-clock and `Math.random()`, so **two captures of the same scripted input
are not frame-identical**. Identified unseeded sources:
`src/waves/WaveManager.ts`, `src/entities/Swarm.ts`, `src/entities/Boss.ts`,
`src/entities/Scout.ts`, `src/entities/Mineral.ts` and
`src/entities/Asteroid.ts`. The clip is still valuable (the bot input is
identical run to run); full reproducibility needs the seeding work tracked
separately.

### No MP4 output (ffmpeg)

Capture writes **WebM only**. Playwright's bundled ffmpeg is a minimal build
(no VP9/H.264 *encoder*), so it cannot transcode or extract frames, and the
capture path never requires a system ffmpeg. The **audio tap** deliberately
needs no full `ffmpeg`: the game's Opus track is muxed in-browser by
`MediaRecorder`.

The one place capture invokes an ffmpeg is the **packet-preserving
seek-index remux** that makes the delivered WebM seekable — `-c copy` only, no
encoder, no transcode (see
[Seekable output](#seekable-output-fast-forward-and-scrubbing)). It **provisions
the capable build itself**: after `FFMPEG_BIN`, it tries the pinned Playwright
ffmpeg revision `1013` (installed by `npm run capture:install`, or provisioned
lazily at the finalise seam) ahead of the bundled `ffmpeg-1011` and `PATH`, so
`npm run capture` delivers a seekable clip with **no system ffmpeg at all**.
Only when no candidate — including the provisioned one — can perform the remux
does it degrade to delivering the unseekable clip with the `NOT seekable`
warning, which is therefore the last-resort fallback rather than the expected
outcome.

A full `ffmpeg` is required only by `vidc`, which AI_Hell delegates video
compilation to (`npm run capture:promo`, see
[Compiling captured clips with vidc](#compiling-captured-clips-with-vidc)).
That is a post-processing step over already-captured WebMs and never changes
the capture path; vidc renders MP4 directly.

### Rejected fallback: offline WAV + external mux

The alternative — reuse the offline WAV pipeline (`npm run build-audio`,
`scripts/build-audio.mjs`) and mux the WAV with the captured WebM using a full
`ffmpeg` — is **not** used. It is a separately generated bed, not the game's
own SFX, so it cannot be synchronised with in-game events (against
AH-0MUWTNPYJ0031FQE AC1), and it needs a full `ffmpeg` install that the
Playwright bundle does not provide. The shipped path requires **no full
`ffmpeg`**; retain this only as a documented fallback if the in-page Web
Audio tap ever proves impossible.

### Long-run memory and partial-output limits

A long capture is bounded on every side, and the bounds have consequences worth
knowing before a soak:

- **Memory is capped per component, not per duration.** Node keeps at most one
  recorder chunk in flight (`MAX_CAPTURE_CHUNK_BYTES` = 16 MiB, ~16x a normal
  ~1 MiB/s chunk) and the page retains at most a 32 MiB prefix
  (`CAPTURE_PROBE_PREFIX_BUDGET_BYTES`) of the clip, so a 30-minute clip does
  **not** need 30 minutes' worth of RAM (see
  [Long-run memory budget and failure salvage](#long-run-memory-budget-and-failure-salvage)).
  The price is that the page can only reconstruct the **head** of a long clip;
  that is why a clip above the threshold is probed by reading the written file
  back over HTTP when the output is inside the served repository root — an
  outside-root output falls back to the in-page prefix probe
  ([Probing long clips from the streamed file](#probing-long-clips-from-the-streamed-file)).
- **Caps are overflow defences, not tuning knobs.** `MAX_CAPTURE_CHUNK_BYTES`
  (16 MiB), the 32 MiB prefix budget and the 8 MiB telemetry-upload cap all sit
  far below V8's 512 MiB string limit so no single CDP message can approach it.
  Hitting one means a recorder flush or a telemetry upload grew pathologically —
  diagnose with `--diagnostics`, do not raise the cap.
- **A failure keeps a partial file, not a clip.** `<stem>.partial.webm` holds
  the streamed bytes of a failed run (never renamed, never deleted); it was not
  probed, has no `.action.jsonl` / `.capture.json` sidecars and can lose a
  fraction of a second at the tail, so it is recovered footage rather than a
  capture result (see
  [Failure and salvage of streamed bytes](#failure-and-salvage-of-streamed-bytes)).
- **The remux needs disk, not memory.** Making a delivered clip seekable is a
  second `-c copy` pass through ffmpeg into `<stem>.seekable.webm` (renamed
  over the clip once verified), so a long run needs temporary disk space for
  one extra clip but never extra node memory (see
  [Seekable output](#seekable-output-fast-forward-and-scrubbing)).
- **The probe is bounded too.** Audio peak/RMS for a streamed clip is measured
  from a 32 MiB prefix and reported as such (`audioProbeBytes` /
  `audioProbeCapped`), so a long clip's audio verdict describes its opening, not
  its whole length; a manipulated or silent tail would not be caught.
- **`--diagnostics` adds artefact writes, not memory unboundedness.** It keeps a
  size-only per-chunk timeline and RSS samples for the clip's length (tens of
  KiB to a few hundred KiB of JSON), and writes `<stem>.diagnostics.json`
  additively — a read-only output directory degrades to a warning and never
  fails the clip.

### Estimated CI cost

Measured on the reference host (2026-10-06):

- **Browser download (one-time):** `playwright install chromium` fetches
  **~174 MiB** (full Chromium) **+ ~104 MiB** (headless shell) ≈ **278 MiB**;
  ~**915 MiB** on disk for both. `playwright install --only-shell chromium`
  avoids the full build where only headless capture is needed.
- **Encode/wall time:** a 12 s **video + Opus audio** clip completes in
  **~19 s** wall clock (≈ 1.6× realtime), peak RSS ≈ **660 MB**; the
  video-only spike measured ~18 s / ~500 MB, so the audio tap and Opus encode
  are close to run-to-run variation on this host. The Opus track adds only
  ~0.1–0.2 MiB to the file (reference 12 s clip: **2.35 MiB**).
- **No audio device:** the tap renders `MediaStreamAudioDestinationNode`
  without any system sound card, so headless CI needs no audio hardware.
- **Node dependency:** the `playwright` npm package (~a few MB; browsers are
  a separate download).

Recommendation: run capture as an **opt-in local/CI job**, never as part of
the audit-accepted test suite (`npm --silent test`, i.e. `/skill:test --type
full`) or `npm run build`.

### Additive / opt-in guarantee

- The capture code lives entirely under `scripts/` and is **never imported by
  `src/`**, so it cannot enter the shipped Vite bundle.
- `playwright` is a **devDependency**; browser binaries are downloaded by an
  explicit command.
- `capture-output/` is git-ignored.
- `npm --silent test` (the `unit` + `integration` full suite) and
  `npm run build` are unchanged and still pass.

## Files

| File | Purpose |
|---|---|
| `scripts/capture-gameplay.mjs` | Orchestrator: Vite server, headless Chromium, record, drive bot, probe, write WebM; progress + preflight |
| `scripts/capture-bot.mjs` | Deterministic bot plan + `isNonTrivialClip` / `evaluateAudioTrack` / `combineClipVerdict` predicates + the page-side `AudioNode.connect` tap (pure, testable) |
| `scripts/capture-bot.d.mts` | Types for the plain-JS bot module |
| `scripts/capture-gameplay.d.mts` | Types for the capture orchestrator's pure arg/mode helpers |
| `scripts/capture-progress.mjs` | Pure duration / ETA / progress-bar + audio-summary formatting + setup hint |
| `scripts/capture-progress.d.mts` | Types for the progress module |
| `scripts/capture-run-lifecycle.mjs` | Pure run-lifecycle contracts: signal encode/decode, tail/cap arithmetic, the `waitForRunEnd` loop, run summary, the demo game-over dwell and next-demo decision helpers (`resolveDemoGameOverDwellMs` / `shouldDemoReturnToMenu`, `resolveDemoKindAfterAdvance`) and the shared capture limits (`MAX_CAPTURE_CHUNK_BYTES`, `CAPTURE_PROBE_PREFIX_BUDGET_BYTES`) |
| `scripts/capture-run-lifecycle.d.mts` | Types for the run-lifecycle module |
| `scripts/capture-chunk-sink.mjs` | Bounded streaming chunk sink: append-decode-write each recorder chunk to `<stem>.partial.webm`, report `bytesWritten`/`chunkCount`/`peakPendingBytes`, finalise by rename |
| `scripts/capture-chunk-sink.d.mts` | Types for the chunk sink |
| `scripts/capture-chunk-sink.test.ts` | Hermetic tests for the sink's write path, memory bound beyond the 512 MiB CDP pipe budget, cap rejection and finalise/partial seam; the >512 MiB proof's temp root is resolved by `tempRootForLargeFiles.ts` (labelled environmental skip when no temp filesystem has headroom) |
| `scripts/tempRootForLargeFiles.ts` | Test-only temp-root resolution for the >512 MiB proof (`TMPDIR` → `/var/tmp` → `os.tmpdir()`, first with 1 GiB headroom wins), with unit tests in `scripts/tempRootForLargeFiles.test.ts` (AH-0MVS1O1ZG007VCX3) |
| `scripts/capture-recorder-page.mjs` | Page-side bounded Blob retention + oversized-payload slicing: installs a controller that forwards every chunk to the sink exactly once and retains at most `CAPTURE_PROBE_PREFIX_BUDGET_BYTES` (uninstallable; self-contained for `addInitScript`) |
| `scripts/capture-recorder-page.d.mts` | Types for the retention/payload-guard controller |
| `scripts/capture-recording-pipeline.mjs` | Shared recording pipeline: one sink + guard install + `__aiHellCaptureChunk` binding + probe source per capture path (single-source rule, both paths) |
| `scripts/capture-recording-pipeline.d.mts` | Types for the shared pipeline |
| `scripts/capture-diagnostics.mjs` | Additive `--diagnostics` investigation mode: per-chunk base64 sizing, node RSS samples, page heap at clip end, CDP pipe transport tap + overflow classification, `<stem>.diagnostics.json` writer |
| `scripts/capture-diagnostics.d.mts` | Types for the diagnostics tracker/tap |
| `scripts/capture-launch.mjs` | Capture-browser launch args (hardware GPU via ANGLE/Vulkan, SwiftShader fallback), the pure renderer classification and the GPU→SwiftShader fallback launcher (AH-0MY7A8715005UJBZ) |
| `scripts/capture-launch.d.mts` | Types for the capture-launch module |
| `scripts/capture-launch.test.ts` | Hermetic tests for the GPU/SwiftShader launch args, renderer probe/classification and the fallback path |
| `scripts/capture-webm-frames.mjs` | Streaming EBML walker counting a recorded WebM's video-track frames (`SimpleBlock`/`Block`), the authoritative `effectiveFps` numerator (agrees with `ffprobe -count_packets`) (AH-0MY7A8715005UJBZ) |
| `scripts/capture-webm-frames.d.mts` | Types for the WebM frame counter |
| `scripts/capture-webm-frames.test.ts` | Hermetic tests for the counter (live unknown-size masters, video/audio track filtering, chunk boundaries, missing file) |
| `scripts/capture-probe.mjs` | Probe-source selection + streamed probe: pure `chooseProbeSource`/`resolveAudioProbeRange`/`buildProbeFileUrl` helpers and the self-contained page-side `probeRecordingInPage` (long clips probe the streamed file over HTTP, short clips keep the in-page Blob) |
| `scripts/capture-probe.d.mts` | Types for the probe-source selection + streamed probe |
| `scripts/capture-probe.test.ts` | Hermetic tests for source selection, the bounded audio prefix, the served-URL builder and the page-side probe (capped-audio reporting, contract fields, fade `sampleProbes`) |
| `scripts/capture-salvage.mjs` | Salvage seam: keeps a failed clip's streamed bytes at `<stem>.partial.webm`, formats the one actionable message, attributes `salvagedBytes`/`partialPath`/`salvageMessage` |
| `scripts/capture-salvage.d.mts` | Types for the salvage seam |
| `scripts/capture-salvage.test.ts` | Hermetic tests for the injected mid-recording failure: partial kept, one actionable line, non-zero exit, additive `--json` fields |
| `scripts/capture-scenes.mjs` | Pure multi-scene core: scene-list config parsing/validation, shared watchable-gym + Hangar War scene registry, scene/fade timeline and `--json` payload (browser-free) |
| `scripts/capture-scenes.d.mts` | Types for the multi-scene core |
| `scripts/capture-scenes.test.ts` | Hermetic tests for config validation, the scene/fade plan, the payload, fade-sample verification and the watchable-scene registry |
| `src/core/captureDirector.ts` | Dev-gated `window.__aiHellCaptureDirector` in-page scene director (key validation shared with the CLI, `activeSceneKeys()` read-only snapshot, no navigation); inert in production |
| `src/core/captureDirector.test.ts` | Unit tests for the director's key validation, discovery and dev gate |
| `scripts/capture-scenarios.mjs` | Shared dev-capture scenario registry (single source of truth for the game resolver and the capture CLI) |
| `scripts/capture-scenarios.d.mts` | Types for the shared scenario registry |
| `scripts/capture-scenario-schema.mjs` | Dependency-free enriched-entry schema and validation (kinds, promo metadata, editorial vocabulary) |
| `scripts/capture-scenario-schema.d.mts` | Types for the enriched-entry schema |
| `scripts/promo-scenarios.mjs` | Hand-authored promo wave definitions: 12 branded promo levels keyed by `promoLevel`, built only from shipped archetypes/flags; self-validating data module |
| `scripts/promo-scenarios.d.mts` | Types for the promo wave definitions (`PromoLevelDefinition` extends `LevelDefinition`) |
| `scripts/promo-scenarios.test.ts` | Hermetic tests: WaveManager validation over every promo wave, archetype/formation/flag whitelists pinned to shipped content, per-seed determinism, editorial-category coverage, bare-Node import, and the authoring validator |
| `scripts/capture-series.d.mts` | Types for the series/anchor module |
| `scripts/render-promo.mjs` | Thin `vidc` driver: defaults the capture directory/output and clip pattern, builds `vidc render …`, forwards output and exit code |
| `scripts/render-promo.d.mts` | Types for the `vidc` driver |
| `scripts/render-promo.test.ts` | Hermetic tests for argument parsing, argv forwarding, exit-code propagation and missing-binary remediation |
| `scripts/capture-gameplay.test.ts` | Hermetic unit tests for the plan builder, probe/audio-verdict predicates, audio tap, progress helpers, the shared pipeline and the duplication guard |
| `src/core/devScenario.ts` | Dev-gated scenario resolver + page-side release handle consumed by `--scenario` (pure, testable; no-op in production) |
| `package.json` | `capture` / `capture:scenes` / `capture:install` / `capture:promo` scripts; `playwright` devDependency |
| `.gitignore` | ignores `capture-output/` |

#### The recorder must never be interrupted by a page reload

The single-`MediaRecorder` invariant is fragile: the recorder and the fade
overlay (`window.__aiHellFade`) live in the **page**, so a page reload
mid-recording wipes both and every later `fadeTo` call fails with an opaque
`Cannot read properties of undefined (reading 'fadeTo')`
(AH-0MVTEKPM6003R5NW).

Two things keep a reload out of the recording window:

- **A private Vite dependency cache.** The capture boots its dev server with a
  per-run `cacheDir` under the OS temp directory (removed when the run ends)
  instead of the workspace default `node_modules/.vite`. That default is
  **shared** by every Vite instance in every worktree (worktrees symlink
  `node_modules`), so a concurrent dev server or test run could re-optimise it
  mid-recording; the Vite dev client then reloads the page on the now-outdated
  dependency URL. The capture also disables HMR and file watching
  (`server.hmr: false`, `server.watch: null`), so editing a file mid-run
  cannot reload the page either. `--cache-dir` is not a CLI flag: pass
  `options.cacheDir` when embedding `runCaptureSession`.
- **A dependency settle before recording starts.** After the first page load —
  which triggers the cold private cache's optimisation — the driver awaits
  `server.waitForRequestsIdle()` so the graph is warm before the recorder
  starts.

If the page still navigates mid-run, the capture fails loudly with an
actionable error naming the reload time and the likely cause (another Vite
process on the same workspace), instead of surfacing the `fadeTo` `TypeError`
and a silently truncated `*.partial.webm`.
