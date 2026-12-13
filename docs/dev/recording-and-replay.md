# Dev recording, analysis and replay/ghost tooling

> Landed in AH-0MUY08W7Y004GATZ (child 4 of epic AH-0MUY089KR003F8S4). The
> recording path is the telemetry framework
> ([docs/TELEMETRY.md](../TELEMETRY.md)); this document covers the **dev tools**
> built on top of it: `record`, `analyse` and `replay`.

The data loop for tuning and evaluating the bot:

```
play (human or bot)  →  JSONL recording  →  offline analysis  →  replay / ghost overlay
      npm run record        recordings/…        npm run analyse          npm run replay
```

Recording goes through the **existing telemetry framework** — no separate
recording path. A recording is the framework's `run_header` + per-tick
`state`/`input` + discrete `event` records, each tagged with `schemaVersion`.

## 1. Record a session (`npm run record`)

`scripts/record-session.mjs` starts the Vite dev server with
`VITE_TELEMETRY_ENABLED=true VITE_TELEMETRY_SINK=jsonl`, opens the game in a
real (by default **headed**) browser so a human can play, then reads the run's
in-memory telemetry buffer through the dev-gated
`window.__aiHellTelemetry.read()` accessor and writes it to `recordings/`.
Telemetry never uses `localStorage` (AH-0MVIRYGD1000JVY3).

```bash
# Human plays; press Ctrl+C in the terminal to finish and save.
npm run record

# Deterministic seed, so a bot run can be compared on the same seed.
npm run record -- --seed 12345

# Record the in-game demo bot instead of a human (ghost target).
npm run record -- --bot --seed 12345

# Non-interactive: stop automatically at run end (human death, or bot).
npm run record -- --auto --output recordings/human.jsonl
```

| Flag | Meaning | Default |
|---|---|---|
| `--output FILE` | Output `.jsonl` path | `recordings/session-<seed-><timestamp>.jsonl` |
| `--seed N` | Force a deterministic run seed (dev builds; `?seed=N`) | random per run |
| `--bot` | Record the in-game demo bot (Watch Demo) instead of a human | human |
| `--bot-config FILE` | Exported bot-tuning JSON (the Bot Tuning gym's Export button) injected into the recording browser before boot, so a `--bot` recording flies the saved tuning (AH-0MV6MFDYG001E6PL) | none → bundled baseline (the Git-tracked `src/data/bot-tuning.json` every build ships, AH-0MV9GZD2C005IIU3); passing `--bot-config` overrides for a specific clip |
| `--headless` | Run headless (the default is headed, for human play) | headed |
| `--auto` | Stop as soon as the run ends (no Ctrl+C needed) | wait for Ctrl+C |
| `--max-duration MS` | Safety cap on recording length | 30 min |
| `--poll MS` | Run-end poll interval | 250 ms |
| `--checkpoint-ms MS` | Interval between crash-safe appends of new telemetry to `<output>.partial.jsonl` (a browser close keeps everything up to the last checkpoint); `0` disables checkpointing (AH-0MVWIDN5G006IZ58) | 15 s |
| `--json` | Print the summary as JSON | text |

### Stopping a recording (Ctrl+C saves; a browser close salvages a partial)

The stop procedure decides whether the recording survives, because the run
lives **only** in the page's in-memory buffer (`window.__aiHellTelemetry`,
[../TELEMETRY.md](../TELEMETRY.md)) and the recorder reads it from the page:

- **Clean stop — Ctrl+C in this terminal**, the run ending under `--auto`, or
  the `--max-duration` safety cap: the whole run is written to `<output>`
  (`recordings/session-<seed-><timestamp>.jsonl` by default), `balance-stats.json`
  is written beside it, any leftover partial is removed, and the exit code is
  `0`.
- **Interrupted — the browser window is closed** or the page crashes: this does
  **not** save a completed recording. The run's buffer goes away with the page,
  so the recorder keeps only what the crash-safe checkpoint had already
  appended to `<output>.partial.jsonl` (a complete newline-terminated NDJSON
  file, readable with `npm run analyse` / `npm run replay`, never a half-written
  record). The un-checkpointed tail — at most one `--checkpoint-ms` interval —
  is lost, no `balance-stats.json` is written for an interrupted run (it is not
  a completed run), one actionable line names the partial path, and the exit
  code is `1`. A salvage is collision-safe: it never overwrites an existing
  recording or an earlier salvage.
- **Nothing captured — the browser closes during startup, before the first
  checkpoint**, or the page buffer is unreachable: one actionable line names the
  output path that was **not** written and the Ctrl+C stop procedure, and the
  exit code is `1`. A close during startup takes this path even though setup has
  not finished: the recorder's rescue boundary covers the whole session (path
  resolution, page setup, the wait loop and the final telemetry read,
  AH-0MWB6OG5T007BYXP), so it prints the same lost line instead of a raw
  Playwright `Target page, context or browser has been closed` message.

`--checkpoint-ms 0` disables checkpointing, so an interrupted run is a *lost*
run (the "nothing captured" line) rather than a salvaged one.

> **`--auto` needs npm's `--` separator.** `npm run record -- --auto` forwards
> the flag; a bare `npm run record --auto` is consumed by npm, so the recorder
> starts a normal wait-for-Ctrl+C session that never stops at run end.

> **Prerequisites:** `npm install` then `npm run capture:install` (Playwright
> Chromium), the same as the capture tooling.

### Recording a same-seed human-vs-bot ghost

```bash
npm run record -- --seed 12345 --output recordings/human.jsonl   # play, Ctrl+C
npm run record -- --bot --seed 12345 --output recordings/bot.jsonl
npm run replay  -- recordings/human.jsonl --bot-file recordings/bot.jsonl --svg ghost.svg
```

### Automatic dev-mode streaming upload and automatic evaluation

> Landed in **Dev-mode telemetry upload to dev server with automatic evaluation**
> (AH-0MVBHRLY8004BGDN; docs slice AH-0MVBMRR4R004UOLH) and extended by the
> **streaming part protocol** (AH-0MVJUAADW0033QBD, children
> AH-0MW6NFRQR0062D90 / AH-0MW6NI6BW003RJWH / AH-0MW6NJ3VU0038JHZ; docs slice
> AH-0MW6NNRJ0009FRTO). See
> [../TELEMETRY.md#streaming-upload-during-the-run-the-part-protocol](../TELEMETRY.md#streaming-upload-during-the-run-the-part-protocol)
> for the full contract.

A **stock** `npm run dev` (no `VITE_TELEMETRY_*` variables) is enough for the
recording + evaluation loop: the game collects the run into the local JSONL
sink by default (Settings → **Share with dev server: ON**, see
[../TELEMETRY.md](../TELEMETRY.md)) and **streams** it to the dev server's
`POST /api/telemetry/upload` while the run is in progress — one request (one
**part**) per flushed batch, each carrying only the records the server has not
confirmed yet. At run end the game sends a **final part**; the dev-only
middleware (`vite/plugins/telemetryUploadPlugin.ts`) then stores the run as a
collision-safe `recordings/session-<timestamp>.jsonl` and runs the existing
`--human` evaluation as a background, serialised child process:

```
recordings/parts/<runKey>.jsonl        (staged during the run)
                      └→ recordings/session-<timestamp>.jsonl   (on the final part)
                           └→ eval-output/uploaded/<session-stamp>/
                                ├── evaluation.log    (child stdout/stderr, summary)
                                ├── human-balance-report.json
                                ├── comparison.json   (same-seed human vs bot)
                                └── ghost.svg
```

What this means for the recording flows in this document:

- **The page buffer is retention-bounded, never cleared mid-run.** Streaming
  advances an upload watermark only; the sink keeps every record below the
  retention cap (`VITE_TELEMETRY_MAX_RETAINED_MESSAGE_BYTES`, default 16 MiB)
  and past it drops the **oldest** already-confirmed (or finally-skipped)
  records first, with the oldest unconfirmed dropped only as the final bound
  (AH-0MWDGPZL8005QU13). Below the cap — every normal demo run — the buffer is
  byte-identical to today's, so `window.__aiHellTelemetry.read()` still
  returns the **full run** after run end. `npm run record`, `npm run capture`
  and `npm run telemetry:inspect` therefore behave exactly as before (AC3).
- **Parts stay off the `session-*.jsonl` glob.** A run in progress lives in
  `recordings/parts/<runKey>.jsonl`, so it can never be mistaken for a finished
  recording. The `session-*.jsonl` name is written once, on finalisation, and
  exactly one evaluation is enqueued per completed run.
- **A crashed run leaves a usable partial.** A page reload/crash before the
  final part leaves `recordings/parts/<runKey>.jsonl` — valid NDJSON, readable
  with `npm run telemetry:inspect -- recordings/parts/<runKey>.jsonl` and
  evaluable with `node scripts/evaluate.mjs --human <that file>`, but **not**
  auto-evaluated (evaluation belongs to complete runs).
- **Fire-and-forget.** The upload and the evaluation never block the dev
  server or run end, and turning the setting off stops both collection and
  upload (zero part requests). None of this is reachable from a production
  build — see the TELEMETRY docs section linked above.

## 2. Dataset format and versioning (AC4)

A recording is newline-delimited JSON. Each line is one schema-versioned
telemetry record (see the [schema reference](../TELEMETRY.md#schema-reference-version-1)):

```jsonl
{"kind":"run_header","schemaVersion":1,"runSeed":12345,"build":{...},"startedAt":...}
{"kind":"tick","schemaVersion":1,"tick":0,"state":{...},"input":{...}}
{"kind":"event","schemaVersion":1,"tick":42,"event":"enemy_killed","payload":{...}}
```

Two version numbers matter to the tools:

| Version | Where | Meaning |
|---|---|---|
| `schemaVersion` | every record | Envelope format; the tools interpret `1` (`SUPPORTED_TELEMETRY_SCHEMA_VERSIONS`) |
| `RECORDING_DATASET_VERSION` | `scripts/recording.mjs` | The tooling's **interpretation** (which record kinds it groups into runs). Bump on a re-interpretation, not a payload change |
| `v` (state / event) | inside `state` / `event.payload` | Concrete payload shape (`RUN_TELEMETRY_STATE_VERSION` / `RUN_TELEMETRY_EVENT_VERSION` in `src/scenes/core/runTelemetry.ts`) |

Parsing is tolerant: blank, corrupt and unsupported lines are skipped and
counted (`skippedLines`, `unsupportedLines`) rather than aborting, so a file
written by a newer engine can still be inspected. A new `run_header` starts a
new run; ticks/events are attributed to the most recent header.

## 3. Analyse a recording (`npm run analyse`)

`scripts/analyse-recording.mjs` prints an offline report over one run. The
statistics are pure and browser-free (`scripts/recording-analysis.mjs`).

```bash
npm run analyse -- recordings/human.jsonl
npm run analyse -- recordings/human.jsonl --json          # machine-readable
npm run analyse -- recordings/human.jsonl --seed 12345    # pick a run by seed
npm run analyse -- recordings/human.jsonl --output report.txt
```

Metrics (AC2):

| Metric | Meaning |
|---|---|
| **Key-hold duration histogram** | Per channel (`fourDirectional:right`, `asteroids:forward`, …) and overall: distribution of contiguous hold durations |
| **Input-change cadence** | Number of input changes, changes/second, mean/median interval and a gap histogram |
| **Reaction latency proxy** | Time from an incoming threat (an enemy bullet entering 140 px) to the player's next input change |
| **Target-choice stats** | How often the player's velocity is most aligned with a mineral, a power-up or an enemy |
| **Engagement distances** | Distance to the enemy at a kill, to a drop at a pickup, and to a mineral at a collection |
| **Dodge outcomes** | Threat windows rated as dodged vs hit (a hit event occurred during the window) |
| **Survival / minerals per minute** | Run duration, survived/won/score, total minerals, minerals/min |

These are **proxies** derived from sampled state + input + events, not exact
physics measurements; the definitions are documented on the result fields and
intended as directional tuning signals.

## 4. Replay and the ghost overlay (`npm run replay`)

`scripts/replay-recording.mjs` steps a recording deterministically and, when a
second run on the **same seed** is supplied, overlays human vs bot input and
position (AC3).

```bash
npm run replay -- recordings/human.jsonl --list                # list runs
npm run replay -- recordings/human.jsonl --tick 240            # inspect one frame
npm run replay -- recordings/human.jsonl --verbose             # every frame
npm run replay -- recordings/human.jsonl --bot-file recordings/bot.jsonl --svg ghost.svg
npm run replay -- recordings/human.jsonl --bot-seed 12345 --json
```

> A recording file may contain one or more runs. `--seed`/`--run` select the
> human run; `--bot-file` (or `--bot-seed`/`--bot-run` within the same file)
> selects the bot run. When two runs in one file share a seed, the bot
> selection skips the already-selected human run, so `--seed N --bot-seed N`
> compares them rather than collapsing onto one.

The deterministic replay primitive is
[`createRecordingStepper`](../scripts/recording.mjs): it walks the recorded
ticks in order and derives elapsed time from the tick number and an injected
tick duration, so the same recording always steps identically (no wall clock).

The ghost overlay (`buildGhostOverlay`) pairs the human and bot frames by tick
number over the intersection of the two runs and reports, per tick:

- human vs bot **input** (equality + overall match rate);
- human vs bot **position** (delta, mean and max).

`--svg FILE` renders a standalone SVG trajectory plot (human path in cyan, bot
path in magenta) with no browser or game instance, and `--json` dumps the
aligned frames. The overlay **requires the same seed** and throws otherwise —
comparing two different seeded runs is meaningless.

> Full same-seed simulation (driving the shipped bot through the game for
> metrics and side-by-side clips) is the sibling evaluation harness
> (AH-0MUY08XLD009K4W4); this tool is the deterministic data/replay layer it
> builds on.

## 5. Testing

| File | Covers |
|---|---|
| [`scripts/recording.test.ts`](../../scripts/recording.test.ts) | JSONL parsing/grouping, input model, deterministic stepper, ghost overlay, SVG renderer |
| [`scripts/recording-analysis.test.ts`](../../scripts/recording-analysis.test.ts) | Every statistics metric with exact expected values |
| [`src/core/devScenario.test.ts`](../../src/core/devScenario.test.ts) | The dev-gated `?seed=N` override |

Run them with (all three are `unit`-project files, so the fast loop also works):

```bash
npx vitest run --project unit scripts/recording.test.ts scripts/recording-analysis.test.ts src/core/devScenario.test.ts
```

`scripts/recording-cli.test.ts` spawns real subprocesses and lives in the
`integration` project. The audit-accepted full suite is `npm --silent test`
(`/skill:test --type full`), which runs `unit` + `integration`.

### Settling the dev streaming pipeline in tests

Dev streaming is fire-and-forget, so a part (or the bounded retry ladder of a
failed one) can outlive the test that started it. A test that enables dev
recording must settle the pipeline **before** it tears the scene down and
restores `fetch`:

```ts
const play = game.scene.getScene('PlayScene') as PlayScene;
await play.settleTelemetry(); // recorder flush → run-end delivery → parts idle
```

`settleTelemetry()` flushes the recorder, awaits the in-flight run-end delivery
and then waits for every queued part, so nothing is still in flight when the
test hands over. Without it a previous test's pending part is delivered into
the **next** test's `fetch` stub — `PlaySceneTelemetry.test.ts` sees two runs'
records in one spy and fails on the "records tile the run exactly once"
assertion (AH-0MXM1TDCA007CLBE).
