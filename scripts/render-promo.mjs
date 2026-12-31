#!/usr/bin/env node
/**
 * `capture:promo` — compile the captured gameplay into a promo whose edit
 * follows the recorded action (AH-0MWPD4VV300828HE; parent AH-0MWPCLYYG007NUJY).
 *
 * This entry point has **one behaviour**: plan the intensity arc from the
 * recorded action-intensity series, write it as an editable `.otio` document,
 * and hand that document to `vidc` as its timeline source. There is no flag
 * that selects or disables the arc — "cut to the action" is what the command is
 * *for*, so it is the default and the only path (the former concat-every-clip
 * behaviour is gone; `vidc render --dir` remains available as `vidc`'s own
 * escape hatch for a plain whole-clip concat).
 *
 * The run is three steps:
 *
 * 1. **Discover** candidate captures in `--dir` (default `capture-output`) with
 *    the default pattern, or the `--pattern` regex, as an *input* filter.
 * 2. **Plan and write** — load every candidate's `<stem>.action.jsonl` +
 *    `<stem>.capture.json` (`scripts/intensity-arc.mjs`), select the arc's
 *    windows, and write `<dir>/<output-stem>.otio`
 *    (`scripts/intensity-arc.mjs` + `scripts/otio-write.mjs`). The document is
 *    **always rewritten**, so a stale one can never drive a render.
 * 3. **Render** — `vidc render --timeline <promo.otio> --output <promo.mp4>`
 *    plus the surviving optional flags. `--dir`/`--pattern`/`--recursive` are
 *    never forwarded: with a document source `vidc` ignores them, and the
 *    document is the deliberate source rather than the auto-detected
 *    `<output>.otio` accident.
 *
 * ## What drops out (intended, documented, no compatibility shim)
 *
 * - Only captures with a usable series can appear. A capture with no series, a
 *   header-only or sample-less series, or a missing/`approximate` join anchor
 *   is skipped with **one** warning; when nothing usable remains the run fails
 *   with an actionable error.
 * - Clip order is arc order, never filename order.
 * - The promo is 34.4 s of gameplay plus one black hold per junction (an
 *   eight-frame hold snaps to 0.267 s at 30 fps), so ≈35.15 s rendered.
 * - Consecutive cuts are joined by a **dip-to-black** (333 ms fade out →
 *   250 ms hold → 333 ms fade in), declared in the `.otio` as two `fade`
 *   transitions around a pure-black filler clip (AH-0MX8097QJ005LUUV). The
 *   filler media is the committed `public/assets/promo/black-filler.webm`,
 *   copied next to the document before the render.
 *
 * ## Recording until the arc is fillable (AH-0MX2I9R9I003RJZB)
 *
 * A fresh machine has no corpus, so planning the arc used to fail immediately
 * and the producer had to loop `npm run capture` by hand. The command now runs
 * a **fill loop** unless the corpus already fills the arc:
 *
 * 1. plan (unchanged); a fillable corpus renders immediately and records
 *    nothing (AC1);
 * 2. on an `IntensityArcShortfallError` — or on a missing/empty `--dir`, which
 *    is the same case with zero footage — record one additional run per missing
 *    band into `--dir`, re-plan, and repeat until the plan succeeds (AC2);
 * 3. bound the attempt with `--max-runs` / `--max-wall-clock`, then fail with
 *    the planner's own per-band `needs Xs, longest available Ys` message and
 *    spawn no render (AC3);
 * 4. `--dry-run` reports the deficits and how many runs the first batch would
 *    record without recording, writing or spawning anything (AC5).
 *
 * ## The fill loop observes its own captures (AH-0MXQ4DSHX002RCEZ)
 *
 * A recorded run is not progress until its footage is usable. `runCapture`
 * returns a per-clip record and a failed clip comes back as
 * `{ ok: false, error, partialPath, salvageMessage }` rather than throwing, so
 * the loop used to count a salvaged `<stem>.partial.webm` — which
 * `DEFAULT_PROMO_PATTERN` deliberately excludes — as a recorded run, re-plan an
 * unchanged corpus and print the identical shortfall until the budget was spent
 * (21 attempts on 2026-12-16, blaming an unfillable `high` band).
 *
 * The loop now classifies every batch it records (:func:`classifyRecordedRuns`):
 *
 * - a **failed** clip (or a clip whose `<stem>.webm` never landed, :func:
 *   `inspectRecordedClip`) throws {@link PromoCaptureFailureError} naming the
 *   capture failure and its salvage path — the arc is never blamed for footage
 *   that was never recorded, so the message never advises retuning
 *   `DEFAULT_INTENSITY_ARC_CONFIG`;
 * - a batch that reported usable footage but left **every** short band's
 *   `longest available` unchanged (:func:`shortfallsAreUnchanged`) is a
 *   **non-improving batch**: the loop keeps rotating through the promo
 *   catalogue while untried scenarios remain, and stops with
 *   {@link PromoFillNoProgressError} only once a full rotation has been tried
 *   without an improvement (AH-0MY8UJUFL004OCJB) — an improving batch resets
 *   the rotation, and an empty catalogue keeps the single-batch stop;
 * - an **unknown** outcome (an injected runner that reports nothing) trips
 *   neither guard: the loop cannot tell an unlucky run from a broken capture,
 *   so it keeps the bounded retry it had.
 *
 * The arc itself remains the only behaviour — the new flags bound the fill
 * attempt, they do not select or tune the arc. Recording is additive: the loop
 * only writes fresh, collision-checked stems into `--dir` and never deletes or
 * overwrites an existing capture (AC4). Capture is driven programmatically
 * through `scripts/capture-gameplay.mjs`'s exported `runCapture`, never by
 * shelling out to `npm run capture`.
 *
 * ## No video knowledge here
 *
 * AI_Hell owns no FFmpeg/VP9/Opus logic (AH-0MWOUY9IK004QWCU): this script only
 * plans an edit document and forwards it. Everything about encoding belongs to
 * `vidc`.
 *
 * @module scripts/render-promo
 */

import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  readdirSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
} from 'node:fs';
import { basename, dirname, extname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  DEFAULT_INTENSITY_ARC_CONFIG,
  IntensityArcIngestError,
  IntensityArcShortfallError,
  loadIntensityCorpus,
  planIntensityArc,
  planTotals,
} from './intensity-arc.mjs';
import { renderOtioDocument, BLACK_FILLER_BASENAME, dipToBlackGeometry } from './otio-write.mjs';
import { partialPathFor } from './capture-chunk-sink.mjs';
import { captureSeriesStem } from './capture-series.mjs';
import { listCaptureScenarios } from './capture-scenarios.mjs';
import { DEMO_GAME_OVER_DWELL_MS } from './capture-run-lifecycle.mjs';

/** Default directory holding capture output (git-ignored). */
export const DEFAULT_CAPTURE_DIR = 'capture-output';

/**
 * Default capture-input pattern: every `.webm` basename except the salvage
 * `<stem>.partial.webm`. The seek-index remux `<stem>.seekable.webm` is
 * **included** because it is the only renderable input — the raw
 * MediaRecorder clip has no duration, so `vidc` cannot apply a `source_range`
 * to it (AH-0MX0RJJJ7003C44O). Where both exist, the remux is preferred and
 * the raw clip dropped (:func:`discoverCandidates`). An explicit `--pattern`
 * replaces it.
 */
export const DEFAULT_PROMO_PATTERN =
  '^(?!.*\\.partial\\.webm$)(?!^promo-black\\.webm$).*\\.webm$';

/** `<stem>.seekable.webm` — the seek-index remux that carries a duration. */
function isSeekableRemux(name) {
  return /\.seekable\.webm$/i.test(String(name));
}

/**
 * Default dip-to-black fade length in whole milliseconds, declared in the
 * `.otio` for each side of a junction.
 *
 * Derived from the planner's own `fadeSeconds` so the geometry the writer
 * declares is exactly the geometry the planner accounts for. `--fade-duration
 * <ms>` overrides the declaration (and the planner's account with it); the
 * value is still forwarded to `vidc`, but for a document source `vidc` renders
 * the document's own transitions, so the document is what decides the fade.
 */
export const DEFAULT_FADE_DURATION = String(
  Math.round(DEFAULT_INTENSITY_ARC_CONFIG.fadeSeconds * 1000),
);

/**
 * Default dip-to-black hold length in whole milliseconds: the pure-black span
 * between the two fades of a junction.
 *
 * The hold is declared in the `.otio` (a black filler clip's untouched middle),
 * because `vidc` has no native fade-to-black. There is no matching `vidc` flag,
 * so `--hold-duration` is a planner/writer input only.
 */
export const DEFAULT_HOLD_DURATION = String(
  Math.round(DEFAULT_INTENSITY_ARC_CONFIG.holdSeconds * 1000),
);

/**
 * The shipped pure-black filler media, copied next to the document so the
 * `.otio`'s bare-basename `target_url` resolves.
 *
 * Committed rather than generated at render time: this project owns no ffmpeg
 * logic (AH-0MWOUY9IK004QWCU), so the pipeline *references* a deterministic
 * asset instead of encoding one (`public/assets/promo/README.md` records how it
 * was produced). It is a 10 s 640x360 VP9 clip of pure black with no audio;
 * `vidc` scales it to the render geometry and renders silence across it, so the
 * soundtrack dips with the picture.
 */
export const BLACK_FILLER_ASSET_RELATIVE_PATH = 'public/assets/promo/black-filler.webm';

/**
 * Absolute path of the packaged black filler.
 *
 * Resolved from this module's own URL when it is a `file:` URL (plain Node,
 * `npm run capture:promo`). Under a bundler/SSR loader the module URL may not
 * be `file:`, so the documented entry point's working directory (the repository
 * root) is used instead.
 *
 * @returns {string}
 */
export function blackFillerAssetPath() {
  const moduleUrl = import.meta.url;
  if (typeof moduleUrl === 'string' && moduleUrl.startsWith('file:')) {
    return fileURLToPath(new URL(`../${BLACK_FILLER_ASSET_RELATIVE_PATH}`, moduleUrl));
  }
  return join(process.cwd(), BLACK_FILLER_ASSET_RELATIVE_PATH);
}

/**
 * Default bound on gameplay runs the fill loop may record before failing with
 * the planner's per-band shortfall (AH-0MX2I9R9I003RJZB).
 *
 * Generous on purpose: a fresh machine records a batch of one crafted promo
 * run per missing band, so an attempt costs up to four runs. A small cap (the
 * earlier default of 10) spent the whole budget in three attempts and failed
 * on footage that simply had not accumulated enough action yet. The wall-clock
 * budget remains the real guard on slow hardware; this cap only stops a
 * pathological loop, so it sits well above what a normal fill needs.
 */
export const DEFAULT_PROMO_MAX_RUNS = 60;

/**
 * Default wall-clock budget for the fill loop, in milliseconds (30 minutes).
 * Bounds the attempt even when `--max-runs` would permit more on a slow host.
 *
 * Each crafted promo run takes tens of seconds to record, so 30 minutes covers
 * roughly two full rotations of the promo catalogue — enough footage for every
 * intensity band — while still bounding a CI job.
 */
export const DEFAULT_PROMO_MAX_WALL_CLOCK_MS = 30 * 60 * 1000;

/**
 * The crafted promo scenarios the fill loop records, in catalogue order
 * (AH-0MX2I9R9I003RJZB).
 *
 * A plain demo run starts on the weak early-game campaign and rarely sustains
 * the arc's `very high` band, so the illustrated action never appears (the
 * manual audit's finding). The promo catalogue is the game's own library of
 * hand-authored **crafted waves** — dense fleets, high-tier tanks/phasers/
 * raiders and spawned hordes — each flown by an aggressive curated bot preset.
 * Recording these instead of the demo is what makes the desired intensity
 * likely to occur; rotating through the catalogue covers the whole arc (dense
 * scenarios carry `high`/`very high`, sparser movement showcases carry
 * `medium`/`medium+`).
 *
 * Derived from the registry rather than a hand-copied list, so a promo scenario
 * added or renamed there is picked up here automatically.
 */
export const PROMO_FILL_SCENARIOS = Object.freeze(
  listCaptureScenarios()
    .filter((scenario) => scenario.kind === 'promo')
    .map((scenario) => scenario.name),
);

/**
 * The promo scenario each run in a fill batch should record.
 *
 * Cycles `scenarios` from `scenarioOffset` so consecutive batches walk the
 * catalogue instead of repeating one scenario, and so a batch records a mix of
 * dense and sparse showcases (the arc needs every band, not just the top one).
 * Pure, so the rotation is unit-testable without recording anything. An empty
 * catalogue yields `null` entries, which the runner reads as the plain demo
 * (the safe fallback for a build with no promo catalogue).
 *
 * @param {number} count
 * @param {number} [scenarioOffset]
 * @param {readonly string[]} [scenarios]
 * @returns {Array<string|null>}
 */
export function planFillCaptures(count, scenarioOffset = 0, scenarios = PROMO_FILL_SCENARIOS) {
  const queue = Array.isArray(scenarios) && scenarios.length > 0 ? scenarios : [null];
  const size = queue.length;
  const start = ((Math.trunc(scenarioOffset) % size) + size) % size;
  return Array.from({ length: Math.max(0, Math.trunc(count)) }, (_, index) =>
    queue[(start + index) % size],
  );
}

/** Usage text printed by `--help` and on a usage error. */
export const USAGE_TEXT = `Usage: node scripts/render-promo.mjs [options]

Cut a promo from the recorded action: plan the intensity arc
(8.4 s high -> 8 s medium -> 8 s medium+ -> 10 s very high of gameplay), write
it as an editable .otio timeline, and compile that with vidc.

Consecutive cuts are joined by a **dip-to-black**: a 333 ms fade out, a 250 ms
hold on pure black and a 333 ms fade in. vidc has no native fade-to-black, so
the .otio composes one from a pure-black filler clip (promo-black.webm, copied
next to the document) joined to its neighbours by a \`fade\` on each side; the
two fades overlap the filler, leaving the hold visible. The holds extend the
rendered timeline, so the arc's 34.4 s of gameplay renders as ~35.15 s.

There is no flag to select or disable the arc — the intensity arc is the only
behaviour of this command. A plain whole-clip concat is vidc's own escape
hatch: \`vidc render --dir <dir> --output <file>\`.

Only captures with a recorded action-intensity series take part. A capture
with no <stem>.action.jsonl, a header-only/sample-less series, or a missing or
approximate <stem>.capture.json join anchor is skipped with a warning.

When the corpus cannot fill the arc the command records additional gameplay
runs into --dir, re-plans after each batch and then renders. A missing or
empty --dir counts as a corpus with no footage, so a fresh machine records
rather than failing with 'Capture directory not found'. It records the crafted
promo scenarios (dense fleets and high-tier enemies flown by the curated bot
presets) rather than the weak-start demo, rotating through the catalogue so the
whole arc is covered. That fill loop is bounded by --max-runs and
--max-wall-clock, and it stops early when recording cannot help: a run that
produces no usable capture (a failed clip, or one left as <stem>.partial.webm,
which the arc excludes) fails immediately with the capture's own reason and
salvage path rather than re-recording, and a batch whose footage moved no short
band keeps rotating through the promo catalogue until every scenario has been
tried without improving a band, then stops (naming how many scenarios were
tried) instead of spending the rest of the budget.
There is still no flag that selects, tunes or disables the arc.

Options:
  --dir <path>            directory of captures to plan from (default: "capture-output")
  --output <path>         MP4 to produce (default: "<dir>/promo.mp4"); the same
                          stem names the .otio, written next to the captures
  --pattern <regex>       which captures feed the arc (default: .webm except
                          .partial.webm; a .seekable.webm remux wins over its
                          raw clip)
  --format <preset>       render this output format (repeatable): 16:9, 9:16,
                          1:1, 4:5 or a platform alias (youtube, steam, tiktok,
                          shorts, instagram, mobile-ads)
  --resolution <WxH>      target resolution (vidc default: 1920x1080)
  --fps <number>          target frame rate (vidc default: 30)
  --fade-duration <ms>    dip-to-black fade-out and fade-in length in
                          milliseconds (default: 333). Declared in the .otio as
                          one \`fade\` per side of the black filler, and also
                          forwarded to vidc
  --hold-duration <ms>    pure-black hold between the two fades in milliseconds
                          (default: 250). Declared in the .otio through the
                          black filler clip's length; vidc has no matching
                          flag
  --seed <n>              seed for the per-selection A/C strategy choice
                          (default: 20261201). The same seed reproduces the
                          same .otio; a different seed varies which clips use
                          intensity-led (A) vs near-miss-led (C) selection
  --overwrite             overwrite the MP4 when it already exists
  --max-runs <n>          fill loop: maximum gameplay runs to record before
                          failing with the per-band shortfall (default: 60;
                          each attempt records one crafted promo run per
                          missing band, so this is ~15 attempts). The loop stops
                          earlier when a run records no usable capture, or when
                          a batch adds no usable footage after a full
                          rotation of the promo catalogue
  --max-wall-clock <ms>   fill loop: wall-clock budget in milliseconds
                          (default: 1800000, i.e. 30 min)
  --dry-run               print the fill plan (when the arc is short) or the
                          arc plan and the vidc argv; record nothing, write
                          nothing and spawn nothing
  --json                  emit vidc's JSON summary
  --vidc <path>           vidc executable (default: $VIDC_BIN or "vidc")
  -h, --help              display this help

The arc itself is not tunable from the command line: its bands, thresholds and
targets live in DEFAULT_INTENSITY_ARC_CONFIG (scripts/intensity-arc.mjs) and are
retuned by editing that one object. Only the deterministic A/C selection seed
is overridable (--seed), because it is an input to reproduction rather than a
retune of the arc.

Requires the vidc CLI on PATH (or --vidc / VIDC_BIN). Install it from the
video_compiler repository:

  cd ../video_compiler && npm install && npm run build && npm link

`;

/** A user-input error; the CLI prints it with the usage text and exits 2. */
export class UsageError extends Error {}

/** Options parsed from the CLI. */
export function parseArgs(argv = []) {
  const options = {
    dir: DEFAULT_CAPTURE_DIR,
    output: null,
    pattern: null,
    formats: [],
    resolution: null,
    fps: null,
    fadeDuration: DEFAULT_FADE_DURATION,
    holdDuration: DEFAULT_HOLD_DURATION,
    seed: DEFAULT_INTENSITY_ARC_CONFIG.seed,
    maxRuns: DEFAULT_PROMO_MAX_RUNS,
    maxWallClockMs: DEFAULT_PROMO_MAX_WALL_CLOCK_MS,
    overwrite: false,
    dryRun: false,
    json: false,
    vidc: process.env.VIDC_BIN || 'vidc',
    help: false,
  };

  const takeValue = (index, flag) => {
    const value = argv[index + 1];
    if (value === undefined || value.startsWith('--')) {
      throw new UsageError(`Missing value for ${flag}.`);
    }
    return value;
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    switch (arg) {
      case '--dir':
        options.dir = takeValue(index, '--dir');
        index += 1;
        break;
      case '--output':
        options.output = takeValue(index, '--output');
        index += 1;
        break;
      case '--pattern':
        options.pattern = takeValue(index, '--pattern');
        index += 1;
        break;
      case '--format':
        options.formats.push(takeValue(index, '--format'));
        index += 1;
        break;
      case '--resolution':
        options.resolution = takeValue(index, '--resolution');
        index += 1;
        break;
      case '--fps':
        options.fps = takeValue(index, '--fps');
        index += 1;
        break;
      case '--fade-duration':
        options.fadeDuration = takeValue(index, '--fade-duration');
        index += 1;
        break;
      case '--hold-duration':
        options.holdDuration = takeValue(index, '--hold-duration');
        index += 1;
        break;
      case '--seed':
        options.seed = takeValue(index, '--seed');
        index += 1;
        break;
      case '--vidc':
        options.vidc = takeValue(index, '--vidc');
        index += 1;
        break;
      case '--max-runs':
        options.maxRuns = takeValue(index, '--max-runs');
        index += 1;
        break;
      case '--max-wall-clock':
        options.maxWallClockMs = takeValue(index, '--max-wall-clock');
        index += 1;
        break;
      case '--overwrite':
        options.overwrite = true;
        break;
      case '--dry-run':
        options.dryRun = true;
        break;
      case '--json':
        options.json = true;
        break;
      case '-h':
      case '--help':
        options.help = true;
        break;
      default:
        throw new UsageError(`Unknown argument: ${arg}.`);
    }
  }

  // Validate the two values the pipeline itself consumes: the capture filter
  // must be a real regex, and the fade/hold are declared in the document the
  // renderer compiles, so a nonsense value must fail here.
  if (options.pattern !== null) {
    try {
      new RegExp(options.pattern);
    } catch (error) {
      throw new UsageError(
        `Invalid --pattern ${JSON.stringify(options.pattern)}: ${error instanceof Error ? error.message : String(error)}.`,
      );
    }
  }
  const fadeMs = Number(options.fadeDuration);
  if (!/^\d+(\.\d+)?$/.test(String(options.fadeDuration)) || !Number.isFinite(fadeMs)) {
    throw new UsageError(
      `Invalid --fade-duration ${JSON.stringify(options.fadeDuration)}: give a non-negative number of milliseconds.`,
    );
  }
  const holdMs = Number(options.holdDuration);
  if (!/^\d+(\.\d+)?$/.test(String(options.holdDuration)) || !Number.isFinite(holdMs)) {
    throw new UsageError(
      `Invalid --hold-duration ${JSON.stringify(options.holdDuration)}: give a non-negative number of milliseconds.`,
    );
  }
  // The dip-to-black junction must fit inside the packaged black filler source;
  // otherwise the emitted clip would reference frames the media does not have.
  const junctionRate = Number(options.fps) > 0 ? Number(options.fps) : 30;
  try {
    dipToBlackGeometry(
      { fadeSeconds: fadeMs / 1000, holdSeconds: holdMs / 1000 },
      junctionRate,
    );
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error));
  }
  const seed = Number(options.seed);
  if (!/^-?\d+$/.test(String(options.seed)) || !Number.isSafeInteger(seed)) {
    throw new UsageError(
      `Invalid --seed ${JSON.stringify(options.seed)}: give a safe integer.`,
    );
  }
  options.seed = seed;
  const maxRuns = Number(options.maxRuns);
  if (!/^\d+$/.test(String(options.maxRuns)) || !Number.isSafeInteger(maxRuns)) {
    throw new UsageError(
      `Invalid --max-runs ${JSON.stringify(options.maxRuns)}: give a non-negative integer.`,
    );
  }
  options.maxRuns = maxRuns;
  const maxWallClockMs = Number(options.maxWallClockMs);
  if (
    !/^\d+(\.\d+)?$/.test(String(options.maxWallClockMs)) ||
    !Number.isFinite(maxWallClockMs) ||
    maxWallClockMs < 0
  ) {
    throw new UsageError(
      `Invalid --max-wall-clock ${JSON.stringify(options.maxWallClockMs)}: give a non-negative number of milliseconds.`,
    );
  }
  options.maxWallClockMs = maxWallClockMs;

  return options;
}

/** The config the plan is built with: the shipped arc, with the CLI's fade/hold. */
export function resolveArcConfig(options) {
  return {
    ...DEFAULT_INTENSITY_ARC_CONFIG,
    fadeSeconds: Number(options.fadeDuration) / 1000,
    holdSeconds: Number(options.holdDuration) / 1000,
    // The seeded A/C selection input (AH-0MX5BJWVE008B7W1): a fixed default,
    // overridable, recorded in the .otio metadata.
    seed:
      options.seed === undefined || options.seed === null
        ? DEFAULT_INTENSITY_ARC_CONFIG.seed
        : Number(options.seed),
  };
}

/**
 * The MP4 and the `.otio` this run produces.
 *
 * `--output` names the MP4 (default `<dir>/promo.mp4`). The document is named
 * by the same stem and written **next to the captures**, so every
 * `media_reference.target_url` in it stays a bare basename resolved against the
 * document's own directory.
 */
export function resolveOutputPaths(options) {
  const dir = options.dir.replace(/[\\/]+$/, '');
  const mp4Path = options.output ?? join(dir, 'promo.mp4');
  const fileStem = basename(mp4Path).replace(/\.[^.]*$/, '');
  const otioPath = join(dir, `${fileStem}.otio`);
  return { mp4Path, otioPath };
}

/**
 * Copies the packaged pure-black filler next to the document.
 *
 * Every dip-to-black junction in the `.otio` references it by bare basename, so
 * the media must sit in the document's own directory. The project owns no
 * FFmpeg/VP9 logic (AH-0MWOUY9IK004QWCU), so the pipeline **references** a
 * deterministic committed asset (`public/assets/promo/black-filler.webm`)
 * rather than encoding one at render time.
 *
 * The copy is unconditional (a ~10 KB file) so a truncated or stale asset can
 * never drive a render. `--dry-run` returns before this point, so it still
 * writes nothing.
 *
 * @param {{
 *   dir: string,
 *   windowCount: number,
 *   config?: object,
 *   rate?: number,
 *   copyFile?: (source: string, destination: string) => void,
 *   exists?: (path: string) => boolean,
 * }} args
 * @returns {{ path: string|null, copied: boolean, error: string|null }}
 */
export function copyBlackFiller(args) {
  const {
    dir,
    windowCount,
    config = DEFAULT_INTENSITY_ARC_CONFIG,
    rate = 30,
    copyFile = copyFileSync,
    exists = existsSync,
  } = args;
  // A single window has no junction, so the document references no filler.
  if (Number(windowCount) < 2) return { path: null, copied: false, error: null };

  let geometry;
  try {
    geometry = dipToBlackGeometry(config, rate);
  } catch (error) {
    return {
      path: null,
      copied: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
  if (geometry.fadeFrames === 0 && geometry.holdFrames === 0) {
    // A hard cut: no filler is referenced.
    return { path: null, copied: false, error: null };
  }

  const source = blackFillerAssetPath();
  const destination = join(dir, BLACK_FILLER_BASENAME);
  if (!exists(source)) {
    return {
      path: destination,
      copied: false,
      error:
        `The packaged pure-black filler is missing: ${source}. ` +
        'Restore public/assets/promo/black-filler.webm (see its README) — the ' +
        'dip-to-black transitions cannot be rendered without it.',
    };
  }
  try {
    copyFile(source, destination);
  } catch (error) {
    return {
      path: destination,
      copied: false,
      error:
        `Could not copy the pure-black filler to ${destination}: ` +
        (error instanceof Error ? error.message : String(error)),
    };
  }
  return { path: destination, copied: true, error: null };
}

/**
 * Build the `vidc render` argv for *options*.
 *
 * The document is the **explicit** source (`--timeline`), never `--dir`:
 * `vidc`'s auto-detected `<output>.otio` path exists, but relying on it would
 * make the timeline source an accident. `--fade-duration` is always forwarded so
 * the render uses the overlap the planner compensated.
 *
 * @param {ReturnType<typeof parseArgs>} options
 * @returns {string[]}
 */
export function buildVidcArgv(options) {
  const { mp4Path, otioPath } = resolveOutputPaths(options);
  const argv = [options.vidc, 'render', '--timeline', otioPath, '--output', mp4Path];
  for (const format of options.formats) {
    argv.push('--format', format);
  }
  if (options.resolution !== null) argv.push('--resolution', options.resolution);
  if (options.fps !== null) argv.push('--fps', options.fps);
  argv.push('--fade-duration', options.fadeDuration);
  if (options.overwrite) argv.push('--overwrite');
  if (options.dryRun) argv.push('--dry-run');
  if (options.json) argv.push('--json');
  return argv;
}

/** Natural-order comparison for capture file names (clip2 before clip10). */
function compareNaturalOrder(a, b) {
  const chunk = /\d+|\D+/g;
  const left = String(a).match(chunk) ?? [];
  const right = String(b).match(chunk) ?? [];
  const shared = Math.min(left.length, right.length);
  for (let index = 0; index < shared; index += 1) {
    const x = left[index];
    const y = right[index];
    if (/^\d+$/.test(x) && /^\d+$/.test(y)) {
      const delta = Number(x) - Number(y);
      if (delta !== 0) return delta < 0 ? -1 : 1;
      continue;
    }
    if (x !== y) return x < y ? -1 : 1;
  }
  if (left.length !== right.length) return left.length - right.length;
  return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0;
}

/**
 * The capture files in `dir` that the `--pattern` filter admits, in natural
 * order (so the plan, and every warning, is deterministic). A base stem that
 * has both a raw clip and a seek-index remux collapses to **one** candidate:
 * the remux (`.seekable.webm`), because it is the renderable one.
 *
 * @param {string} dir
 * @param {string} [pattern]
 * @param {{ readdirSyncImpl?: typeof readdirSync }} [deps]
 * @returns {string[]}
 */
export function discoverCandidates(dir, pattern = DEFAULT_PROMO_PATTERN, deps = {}) {
  const readdir = deps.readdirSyncImpl ?? readdirSync;
  const filter = new RegExp(pattern);
  const entries = readdir(dir, { withFileTypes: true });
  const names = entries
    .filter((entry) => (typeof entry.isFile === 'function' ? entry.isFile() : true))
    .map((entry) => (typeof entry === 'string' ? entry : entry.name))
    .filter((name) => filter.test(name));
  // Prefer the seekable remux over the raw clip for the same base stem. A stem
  // that only has a raw clip is kept as-is (the render step will surface the
  // missing-duration problem for it).
  const byStem = new Map();
  for (const name of names) {
    const stem = captureSeriesStem(name);
    const current = byStem.get(stem);
    if (current === undefined || (isSeekableRemux(name) && !isSeekableRemux(current))) {
      byStem.set(stem, name);
    }
  }
  return [...byStem.values()].sort(compareNaturalOrder);
}

/**
 * Discover, ingest, plan and build the document — everything up to the render.
 *
 * Pure with respect to the filesystem when the `readdirSyncImpl` / `readFile`
 * seams are supplied, so the CLI can be tested without footage.
 *
 * @param {ReturnType<typeof parseArgs>} options
 * @param {{
 *   readdirSyncImpl?: typeof readdirSync,
 *   readFile?: (filePath: string) => string,
 *   warn?: (message: string) => void,
 * }} [deps]
 * @returns {{
 *   candidates: string[],
 *   captures: Array<object>,
 *   skipped: Array<object>,
 *   config: import('./intensity-arc.mjs').IntensityArcConfig,
 *   plan: Array<import('./intensity-arc.mjs').IntensityArcPlanWindow>,
 *   totals: import('./intensity-arc.mjs').IntensityArcPlanTotals,
 *   document: import('./otio-write.mjs').OtioTimelineDocument,
 *   text: string,
 * }}
 */
export function planPromo(options, deps = {}) {
  const readFile = deps.readFile ?? ((filePath) => readFileSync(filePath, 'utf8'));
  const warn = deps.warn ?? (() => {});
  const config = resolveArcConfig(options);

  const candidates = discoverCandidates(
    options.dir,
    options.pattern ?? DEFAULT_PROMO_PATTERN,
    deps,
  );
  const { captures, skipped } = loadIntensityCorpus(candidates, {
    dir: options.dir,
    readFile,
    warn,
    sampleRateHz: config.sampleRateHz,
  });
  const plan = planIntensityArc(captures, config);
  const { document, text } = renderOtioDocument(plan, {
    config,
    clipFileName: (window) =>
      window.sourceClip && window.sourceClip.length > 0
        ? window.sourceClip
        : `${window.sourceStem}.webm`,
  });
  return {
    candidates,
    captures,
    skipped,
    config,
    plan,
    totals: planTotals(plan, config),
    document,
    text,
  };
}

/** The arc plan, rendered for `--dry-run` (and for a producer's eyes). */
export function formatArcPlan(planned, options, vidcArgv) {
  const lines = [];
  lines.push('Intensity arc plan');
  lines.push('==================');
  for (const band of planned.config.bands) {
    const cuts = planned.plan.filter((window) => window.band === band.name);
    lines.push(
      `${band.name.padEnd(9)} target ${String(band.targetSeconds).padStart(2)}s  ` +
        `achieved ${planned.totals.byBand[band.name].toFixed(2)}s  ` +
        `${cuts.length} window${cuts.length === 1 ? '' : 's'}  (${formatBandRange(band)})`,
    );
    for (const cut of cuts) {
      lines.push(
        `  - ${cut.sourceClip || `${cut.sourceStem}.webm`}  in ${cut.inSeconds.toFixed(2)}s  +${cut.durationSeconds.toFixed(2)}s`,
      );
    }
  }
  const skipped = planned.skipped.length;
  lines.push('');
  lines.push(
    `${planned.plan.length} cuts from ${planned.captures.length} capture(s)` +
      (skipped > 0 ? `; ${skipped} candidate(s) skipped (see warnings)` : ''),
  );
  const junctions = Math.max(0, planned.plan.length - 1);
  if (junctions > 0) {
    const fade = planned.config.fadeSeconds.toFixed(3);
    const hold = planned.config.holdSeconds.toFixed(3);
    lines.push(
      `${junctions} dip-to-black junction${junctions === 1 ? '' : 's'} ` +
        `(fade ${fade}s -> hold ${hold}s -> fade ${fade}s)`,
    );
  }
  lines.push(
    `footage ${planned.totals.footageSeconds.toFixed(2)}s ` +
      `- fades ${planned.totals.fadeSeconds.toFixed(2)}s ` +
      `+ black fillers ${planned.totals.fillerSeconds.toFixed(2)}s ` +
      `= rendered ${planned.totals.renderedSeconds.toFixed(2)}s`,
  );
  lines.push(`document ${resolveOutputPaths(options).otioPath}`);
  lines.push(`vidc argv ${JSON.stringify(vidcArgv)}`);
  return `${lines.join('\n')}\n`;
}

/** `0.65 ≤ I < 0.75` (or `I ≥ 0.75` for the unbounded top band). */
function formatBandRange(band) {
  if (band.max === null || band.max === undefined) return `I >= ${band.min}`;
  return `${band.min} <= I < ${band.max}`;
}

/** The PATHEXT Windows falls back to when the environment omits it. */
const DEFAULT_WINDOWS_PATHEXT = '.COM;.EXE;.BAT;.CMD';

/**
 * Case-insensitive environment lookup — Windows env keys are not consistently
 * cased (`Path` vs `PATH`).
 *
 * @param {Record<string, string|undefined>} env
 * @param {string} name
 * @returns {string|undefined}
 */
function windowsEnvValue(env, name) {
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(env)) {
    if (key.toLowerCase() === wanted) return value;
  }
  return undefined;
}

/** The runnable extensions a Windows PATH lookup may try, in PATHEXT order. */
function windowsExtensions(env) {
  const raw = windowsEnvValue(env, 'PATHEXT') || DEFAULT_WINDOWS_PATHEXT;
  return raw
    .split(';')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
    .map((entry) => (entry.startsWith('.') ? entry : `.${entry}`));
}

/**
 * Resolves a Windows command to an existing executable file, the way `where`
 * does: an explicit path tries its own extension (or PATHEXT candidates when it
 * has none), a bare name walks PATH trying each PATHEXT extension. An
 * extension-less match is deliberately not accepted — an npm-linked `vidc`
 * shell script cannot be executed by `CreateProcess` or `cmd.exe`; the `.cmd`
 * shim beside it can (AH-0MYAHDP16007FIME).
 *
 * @param {string} command
 * @param {{ env: Record<string, string|undefined>, existsSyncImpl: (path: string) => boolean }} options
 * @returns {string|null}
 */
function resolveWindowsExecutable(command, options) {
  if (!command) return null;
  const { env, existsSyncImpl } = options;
  const extensions = windowsExtensions(env);
  const lower = command.toLowerCase();
  const hasExtension = extensions.some((ext) => lower.endsWith(ext.toLowerCase()));
  if (/[\\/]/.test(command) || hasExtension) {
    const candidates = hasExtension
      ? [command]
      : extensions.map((ext) => `${command}${ext}`);
    for (const candidate of candidates) {
      if (existsSyncImpl(candidate)) return candidate;
    }
    return null;
  }
  const pathValue = windowsEnvValue(env, 'PATH') ?? '';
  const dirs = pathValue
    .split(';')
    .map((entry) => entry.trim().replace(/^"(.*)"$/, '$1'))
    .filter((entry) => entry.length > 0);
  for (const dir of dirs) {
    const base = `${dir.replace(/[\\/]+$/, '')}\\${command}`;
    for (const ext of extensions) {
      const candidate = `${base}${ext}`;
      if (existsSyncImpl(candidate)) return candidate;
    }
  }
  return null;
}

/**
 * Quotes one token for a `cmd.exe /d /s /c` command line: the executable is
 * always quoted (so a space-bearing user-profile path survives), other tokens
 * only when they contain whitespace or cmd metacharacters. Embedded quotes and
 * trailing backslashes follow the CommandLineToArgvW rules so the callee reads
 * back exactly this token.
 *
 * @param {string} value
 * @param {{ always?: boolean }} [options]
 * @returns {string}
 */
function quoteWindowsArgument(value, options = {}) {
  const text = String(value);
  if (text.length === 0) return '""';
  const needsQuotes = options.always === true || /[\s"&|<>^()]/.test(text);
  if (!needsQuotes) return text;
  const escaped = text
    .replace(/(\\*)(?=")/g, '$1$1')
    .replace(/(\\+)$/, '$1$1')
    .replace(/"/g, '\\"');
  return `"${escaped}"`;
}

/** The actionable install hint for a missing `vidc` binary. */
function missingVidcError(command) {
  return (
    `vidc executable not found: ${command}.\n` +
    'Install it from the video_compiler repository ' +
    '(`cd ../video_compiler && npm install && npm run build && npm link`), ' +
    'or pass --vidc <path> / set VIDC_BIN.'
  );
}

/** Turns a `spawnSync` result into the `{code, error}` pair `runVidc` returns. */
function interpretSpawnResult(result, command) {
  if (result.error) {
    if (result.error.code === 'ENOENT') {
      return { code: 127, error: missingVidcError(command) };
    }
    return { code: 1, error: `Failed to run ${command}: ${result.error.message}` };
  }
  if (result.signal !== null && result.signal !== undefined) {
    return { code: 1, error: `${command} terminated by signal ${result.signal}.` };
  }
  return { code: result.status ?? 1, error: null };
}

/**
 * Run `vidc render` and return its exit code.
 *
 * The subprocess inherits stdio so vidc's progress and diagnostics reach the
 * terminal unchanged. A missing `vidc` binary is reported as an actionable
 * install hint (exit 127) rather than a raw `ENOENT` stack.
 *
 * On Windows the command is resolved through PATH + PATHEXT (an `npm link`
 * installs `vidc.cmd`, which `CreateProcess` cannot launch directly) and run
 * through the command interpreter with quoted arguments (AH-0MYAHDP16007FIME).
 *
 * @param {readonly string[]} argv
 * @param {{
 *   spawnSyncImpl?: typeof spawnSync,
 *   platform?: NodeJS.Platform,
 *   env?: Record<string, string|undefined>,
 *   existsSyncImpl?: (path: string) => boolean,
 * }} [deps]
 * @returns {{ code: number, error: string|null }}
 */
export function runVidc(argv, deps = {}) {
  const spawnSyncImpl = deps.spawnSyncImpl ?? spawnSync;
  const platform = deps.platform ?? process.platform;
  const [command, ...args] = argv;

  if (platform === 'win32') {
    const env = deps.env ?? /** @type {Record<string, string|undefined>} */ (process.env);
    const existsSyncImpl = deps.existsSyncImpl ?? existsSync;
    const resolved = resolveWindowsExecutable(command, { env, existsSyncImpl });
    if (resolved === null) {
      return { code: 127, error: missingVidcError(command) };
    }
    const shell = windowsEnvValue(env, 'COMSPEC') || 'cmd.exe';
    const commandLine = [
      quoteWindowsArgument(resolved, { always: true }),
      ...args.map((arg) => quoteWindowsArgument(arg)),
    ].join(' ');
    const result = spawnSyncImpl(shell, ['/d', '/s', '/c', `"${commandLine}"`], {
      stdio: 'inherit',
    });
    return interpretSpawnResult(result, command);
  }

  const result = spawnSyncImpl(command, args, { stdio: 'inherit' });
  return interpretSpawnResult(result, command);
}

/** Formats a seconds value for the fill loop's per-band progress lines. */
function formatProgressSeconds(value) {
  return `${Number(value).toFixed(3)}s`;
}

/**
 * The per-band progress line the fill loop prints for every attempt (AC6).
 *
 * Each line quotes exactly what the planner's shortfall entries carry — the
 * required seconds, the longest contiguous window available and the deficit
 * between them — so a producer can see which band keeps the arc short.
 *
 * @param {ReadonlyArray<{ band: string, requiredSeconds: number, longestAvailableSeconds: number }>} shortfalls
 * @param {number} attempt
 * @returns {string}
 */
export function formatShortfallProgress(shortfalls, attempt) {
  const lines = [
    `[promo] fill attempt ${attempt}: arc short of ${Math.max(shortfalls.length, 1)} band(s)`,
  ];
  for (const entry of shortfalls) {
    const deficit = Math.max(
      0,
      Number(entry.requiredSeconds) - Number(entry.longestAvailableSeconds),
    );
    lines.push(
      `  ${String(entry.band).padEnd(9)} ` +
        `needs ${formatProgressSeconds(entry.requiredSeconds)}, ` +
        `longest available ${formatProgressSeconds(entry.longestAvailableSeconds)}, ` +
        `deficit ${formatProgressSeconds(deficit)}`,
    );
  }
  return `${lines.join('\n')}\n`;
}

/**
 * A warning sink that emits each distinct message once.
 *
 * The fill loop re-plans after every batch, and each plan re-ingests the same
 * corpus, so an unusable capture would otherwise warn on every attempt. A
 * newly recorded capture that is skipped still produces a new message, so no
 * real warning is lost.
 *
 * @param {(message: string) => void} write
 * @returns {(message: string) => void}
 */
function createDedupingWarn(write) {
  const seen = new Set();
  return (message) => {
    if (seen.has(message)) return;
    seen.add(message);
    write(message);
  };
}

/** `demo.webm` → `demo-1.webm` (mirrors capture-gameplay's batch naming). */
function withIndexSuffix(filePath, index) {
  const extension = extname(filePath);
  const stem = extension ? filePath.slice(0, -extension.length) : filePath;
  return `${stem}-${index}${extension}`;
}

/**
 * The exact file paths `capture:promo`'s own batch naming would write for a
 * base stem (mirrors `resolveOutputPaths` in `scripts/capture-gameplay.mjs`:
 * `count === 1` keeps the bare name, otherwise each path gains `-<n>` before
 * its extension).
 *
 * @param {string} base
 * @param {number} count
 * @returns {string[]}
 */
function fillOutputPaths(base, count) {
  if (count <= 1) return [base];
  return Array.from({ length: count }, (_, index) => withIndexSuffix(base, index + 1));
}

/**
 * Returns a fill-loop output base whose resolved paths are all free.
 *
 * AC4: the fill loop is additive. A re-run in the same millisecond (or a
 * re-run of a timestamped stem already on disk) must never overwrite a file,
 * so a taken base is bumped (`…-a1.webm` → `…-a1-2.webm`) until every path the
 * batch would write is free. The predicate and the resolver are injected so
 * the behaviour is unit-testable without touching the filesystem.
 *
 * @param {string} outputBase
 * @param {number} [count]
 * @param {{ exists?: (path: string) => boolean, resolveOutputPaths?: (base: string, count: number) => string[] }} [deps]
 * @returns {string}
 */
export function uniqueCaptureOutputBase(outputBase, count = 1, deps = {}) {
  const exists = deps.exists ?? (() => false);
  const resolveOutputPaths = deps.resolveOutputPaths ?? fillOutputPaths;
  if (!resolveOutputPaths(outputBase, count).some((path) => exists(path))) {
    return outputBase;
  }
  const extension = extname(outputBase);
  const stem = extension ? outputBase.slice(0, -extension.length) : outputBase;
  let suffix = 2;
  for (;;) {
    const candidate = `${stem}-${suffix}${extension}`;
    if (!resolveOutputPaths(candidate, count).some((path) => exists(path))) {
      return candidate;
    }
    suffix += 1;
  }
}

/**
 * Thrown when a fill-loop batch produced no usable capture (AH-0MXQ4DSHX002RCEZ).
 *
 * Distinct from {@link IntensityArcShortfallError} on purpose: the shortfall's
 * remediation ("pool more runs, or retune `DEFAULT_INTENSITY_ARC_CONFIG`") is
 * advice for footage that exists. Here the footage never landed, so the message
 * names the capture failure and its salvage path and points at the capture, not
 * the arc.
 */
export class PromoCaptureFailureError extends Error {
  /**
   * @param {string} message
   * @param {{
   *   attempt?: number,
   *   reason?: string|null,
   *   partialPath?: string|null,
   *   failures?: object[],
   *   shortfalls?: object[],
   * }} [details]
   */
  constructor(message, details = {}) {
    super(message);
    this.name = 'PromoCaptureFailureError';
    this.attempt = details.attempt ?? null;
    this.reason = details.reason ?? null;
    this.partialPath = details.partialPath ?? null;
    this.failures = details.failures ?? [];
    this.shortfalls = details.shortfalls ?? [];
  }
}

/**
 * Thrown when a batch reported usable footage but the arc did not move
 * (AH-0MXQ4DSHX002RCEZ, AC2).
 *
 * A subclass of {@link IntensityArcShortfallError}, so `main` keeps its existing
 * handling (print the message, exit non-zero, spawn no render) while carrying
 * the `nonImproving` flag and the per-band detail.
 */
export class PromoFillNoProgressError extends IntensityArcShortfallError {
  /**
   * @param {string} message
   * @param {object[]} shortfalls
   * @param {number} [attempts]
   */
  constructor(message, shortfalls = [], attempts = 0) {
    super(message, shortfalls);
    this.name = 'PromoFillNoProgressError';
    this.nonImproving = true;
    this.attempts = attempts;
  }
}

/**
 * Normalises whatever a capture runner returned into a list of per-clip
 * records, or `null` when the shape carries no per-clip outcome.
 *
 * `runCapture` returns a single clip record for `count: 1` and a batch summary
 * (`{ count, succeeded, failed, iterations }`) otherwise; both are understood.
 * A bare number — the shape an injected legacy runner returns — is **not**
 * guessed at: it is reported as no outcome at all.
 *
 * @param {unknown} result
 * @returns {object[]|null}
 */
function normaliseRecordedClipRecords(result) {
  if (Array.isArray(result)) return result.filter((record) => record !== null && typeof record === 'object');
  if (result === null || typeof result !== 'object') return null;
  const summary = /** @type {{ iterations?: unknown }} */ (result);
  if (Array.isArray(summary.iterations)) {
    return summary.iterations.filter((record) => record !== null && typeof record === 'object');
  }
  if ('ok' in summary) return [/** @type {object} */ (summary)];
  return null;
}

/**
 * Classifies the outcome of one recorded fill batch.
 *
 * - `failed` — at least one clip reported `ok: false` (a crashed recording or
 *   the `.partial.webm` salvage path);
 * - `usable` — every clip reported success;
 * - `unknown` — the runner reported nothing classifiable (an injected stub, a
 *   bare count), so the loop must not infer a failure or a success from it.
 *
 * @param {unknown} result — the value returned by `recordRuns`.
 * @returns {{ outcome: 'failed'|'usable'|'unknown', failures: object[], usableCount: number }}
 */
export function classifyRecordedRuns(result) {
  const records = normaliseRecordedClipRecords(result);
  if (records === null || records.length === 0) {
    return { outcome: 'unknown', failures: [], usableCount: 0 };
  }
  const failures = records.filter((record) => record.ok === false);
  return {
    outcome: failures.length > 0 ? 'failed' : 'usable',
    failures,
    usableCount: records.length - failures.length,
  };
}

/**
 * Verifies that a recorded clip actually produced usable footage.
 *
 * The salvage path (`scripts/capture-chunk-sink.mjs`) writes `<stem>.partial
 * .webm` and renames it into place only on success, and `DEFAULT_PROMO_PATTERN`
 * excludes `*.partial.webm` — so a clip that is not on disk is not in the arc
 * corpus, whatever the record claims. The existence predicate is injected so
 * this stays hermetic.
 *
 * @param {object|null|undefined} record — the clip record `runCapture` returned.
 * @param {readonly string[]} expectedPaths — the paths the batch asked for.
 * @param {{ exists?: (path: string) => boolean }} [deps]
 * @returns {{ ok: boolean, output: string|null, partialPath: string|null, error: string|null, salvageMessage: string|null }}
 */
export function inspectRecordedClip(record, expectedPaths, deps = {}) {
  const exists = deps.exists ?? (() => false);
  const clip = record !== null && typeof record === 'object' ? record : {};
  const output =
    typeof clip.output === 'string' && clip.output ? clip.output : (expectedPaths[0] ?? null);
  const reported = clip.ok === false;
  const reportedError = typeof clip.error === 'string' && clip.error ? clip.error : null;
  const salvageMessage =
    typeof clip.salvageMessage === 'string' && clip.salvageMessage ? clip.salvageMessage : null;

  if (!reported && output !== null && exists(output)) {
    return { ok: true, output, partialPath: null, error: null, salvageMessage: null };
  }

  const partialPath =
    (typeof clip.partialPath === 'string' && clip.partialPath ? clip.partialPath : null) ??
    (output !== null && exists(partialPathFor(output)) ? partialPathFor(output) : null);
  const error =
    reportedError ??
    (reported
      ? 'the clip failed to record'
      : output === null
        ? 'the clip produced no output path'
        : `${output} was never written (the clip did not finish)`);
  return { ok: false, output, partialPath, error, salvageMessage };
}

/**
 * The actionable message for a batch whose clips produced no usable footage
 * (AH-0MXQ4DSHX002RCEZ, AC1/AC3).
 *
 * Names the capture failure and its salvage path, and points at the capture —
 * never at the arc. It deliberately says nothing about retuning
 * `DEFAULT_INTENSITY_ARC_CONFIG`, which is advice for footage that exists.
 *
 * @param {{ failures: object[] }} outcome — {@link classifyRecordedRuns}'s result.
 * @param {number} attempt
 * @param {object[]} shortfalls
 * @returns {string}
 */
function formatCaptureFailure(outcome, attempt, shortfalls) {
  const lines = [
    `[promo] fill attempt ${attempt}: ${outcome.failures.length} of ` +
      `${outcome.failures.length + (outcome.usableCount ?? 0)} recorded run(s) produced no ` +
      'usable capture — no footage was added to the arc corpus, so the fill loop stopped ' +
      'instead of re-recording.',
  ];
  outcome.failures.forEach((failure, index) => {
    const label = failure.scenario ? ` [${String(failure.scenario)}]` : '';
    lines.push(`  run ${index + 1}${label}: ${String(failure.error ?? 'the clip failed to record')}`);
    if (failure.partialPath) {
      lines.push(
        `    salvage kept at ${String(failure.partialPath)} — a .partial.webm is excluded ` +
          'from the arc corpus, so this run cannot fill the arc',
      );
    }
  });
  if (shortfalls.length > 0) {
    lines.push(`  the arc is still short: ${formatShortfallDetail(shortfalls)}`);
  }
  lines.push(
    'Fix the capture failure and re-run `npm run capture:promo`. No render was spawned and ' +
      'the arc targets were left unchanged.',
  );
  return lines.join('\n');
}

/**
 * Whether two shortfall lists describe the same arc: identical bands, identical
 * `longest available` seconds.
 *
 * A band that got filled leaves the list, and a band that grew moves its
 * `longestAvailableSeconds`, so an unchanged list is exactly "this batch added
 * nothing the arc can use".
 *
 * @param {object[]|null} before
 * @param {object[]|null} after
 * @returns {boolean}
 */
export function shortfallsAreUnchanged(before, after) {
  if (!Array.isArray(before) || !Array.isArray(after)) return false;
  if (before.length !== after.length) return false;
  return before.every((entry, index) => {
    const other = after[index];
    return (
      String(entry.band) === String(other.band) &&
      Number(entry.longestAvailableSeconds) === Number(other.longestAvailableSeconds)
    );
  });
}

/**
 * The per-band `band: needs Xs, longest available Ys` detail, shared by the
 * progress lines and the no-progress error.
 *
 * @param {object[]} shortfalls
 * @returns {string}
 */
function formatShortfallDetail(shortfalls) {
  return (Array.isArray(shortfalls) ? shortfalls : [])
    .map(
      (entry) =>
        `${String(entry.band)}: needs ${formatProgressSeconds(entry.requiredSeconds)}, ` +
        `longest available ${formatProgressSeconds(entry.longestAvailableSeconds)}`,
    )
    .join('; ');
}

/**
 * Safety margin, in milliseconds, between a fill batch's post-signal capture
 * tail and the game's defeat-restart dwell (AH-0MY7T2BC90075QP8).
 *
 * The demo `GameOverScene` restarts the run ≈`DEMO_GAME_OVER_DWELL_MS` after
 * `run_end` and resets the page's telemetry buffer (`window.__aiHellTelemetry`),
 * so the fill loop's telemetry snapshot must land **before** that restart or
 * every recorded clip comes out header-only / unusable. The margin keeps a
 * deterministic gap (the run-end poll adds ≤250 ms) even if the dwell constant
 * grows.
 */
export const PROMO_FILL_SNAPSHOT_MARGIN_MS = 2_000;

/**
 * Post-signal tail, in milliseconds, for every promo **fill batch** capture.
 *
 * Derived from `DEMO_GAME_OVER_DWELL_MS` minus {@link
 * PROMO_FILL_SNAPSHOT_MARGIN_MS} (3 000 ms at the shipped 5 000 ms dwell),
 * never from `DEFAULT_CAPTURE_TAIL_MS`: the defeat dwell is clamped to the
 * dwell **constant** regardless of the caller's `--tail`, so the default 5 000
 * ms tail snapshots only after the restart has already reset the buffer (the
 * fill-loop race this pins shut). 3 000 ms is also exactly what recorded the
 * clean 12-scenario corpus for the arc retune (AH-0MY3921WF0058GGX).
 */
export const PROMO_FILL_TAIL_MS = Math.max(
  1_000,
  DEMO_GAME_OVER_DWELL_MS - PROMO_FILL_SNAPSHOT_MARGIN_MS,
);

/**
 * Builds the capture argv for one fill batch run: the fill tail (see {@link
 * PROMO_FILL_TAIL_MS}) plus the scenario when one is planned. Exported so the
 * fill loop's snapshot-vs-dwell ordering is unit-testable without booting
 * Vite/Playwright.
 *
 * @param {string | null} scenario
 * @returns {string[]}
 */
export function fillCaptureArgv(scenario) {
  const argv = ['--tail', String(PROMO_FILL_TAIL_MS)];
  if (scenario) argv.push('--scenario', scenario);
  return argv;
}

/**
 * Records one batch of gameplay runs into the capture directory.

 * The default capture runner is imported lazily so `--dry-run`, `--help` and
 * the planner-only tests never pull in Vite/Playwright. Capture is driven
 * programmatically through `runCapture` (never by shelling out to `npm run
 * capture`), with a fresh, collision-checked output base inside `--dir` so the
 * batch is additive (AC4).
 *
 * Each run records one **crafted promo scenario** from
 * {@link PROMO_FILL_SCENARIOS}, not the weak-start demo: a fresh machine's demo
 * run does not sustain the arc's `very high` band, so the illustrated action
 * never appears. `scenarioOffset` rotates the catalogue across batches so a
 * batch is a mix of dense and sparse showcases (which is what covers every
 * band). An empty catalogue falls back to the plain demo.
 *
 * One `runCapture` call is made per run (each boots once) because a promo
 * scenario is selected per run; the loop is sequential and local-only by
 * design. Every batch captures with {@link PROMO_FILL_TAIL_MS} rather than the
 * 5 000 ms default tail, so the telemetry snapshot lands before the game's
 * defeat-restart dwell resets the page's telemetry buffer
 * (AH-0MY7T2BC90075QP8).
 *
 * Every run's outcome is kept (AH-0MXQ4DSHX002RCEZ): a crashed clip is reported
 * by `runCapture` as a record rather than thrown, so discarding the return value
 * is what let a salvage-only batch pass for progress. A run whose clip never
 * landed on disk is recorded as a failure here too, with its `.partial.webm`
 * salvage path when the sink left one behind.
 *
 * @param {{ count: number, outputBase: string, scenarioOffset?: number }} params
 * @returns {Promise<object[]>} one per-run record: `{ scenario, output, ok, error, partialPath, salvageMessage }`.
 */
async function defaultRecordRuns({ count, outputBase, scenarioOffset = 0 }) {
  const { parseCaptureArgs, runCapture, resolveOutputPaths } = await import(
    './capture-gameplay.mjs'
  );
  const scenarios = planFillCaptures(count, scenarioOffset);
  const records = [];
  for (let index = 0; index < count; index += 1) {
    const scenario = scenarios[index];
    const base = uniqueCaptureOutputBase(withIndexSuffix(outputBase, index + 1), 1, {
      exists: existsSync,
      resolveOutputPaths,
    });
    // The fill tail (not the 5 000 ms default) keeps the telemetry snapshot
    // ahead of the game's defeat-restart dwell (AH-0MY7T2BC90075QP8).
    const args = parseCaptureArgs(fillCaptureArgv(scenario));
    const expectedPaths = fillOutputPaths(base, 1);
    let clip;
    try {
      clip = await runCapture({ ...args, output: base, count: 1 });
    } catch (error) {
      clip = null;
      records.push({
        scenario,
        output: expectedPaths[0] ?? null,
        ok: false,
        error: error && error.message ? error.message : String(error),
        partialPath:
          error && error.salvage && typeof error.salvage.partialPath === 'string'
            ? error.salvage.partialPath
            : null,
        salvageMessage:
          error && error.salvage && typeof error.salvage.message === 'string'
            ? error.salvage.message
            : null,
      });
      continue;
    }
    const inspected = inspectRecordedClip(clip, expectedPaths, { exists: existsSync });
    records.push({ scenario, ...inspected });
  }
  return records;
}

/**
 * Whether `error` means "the corpus has no usable capture yet" rather than a
 * genuinely broken input: a missing `--dir` (`readdirSync` throws `ENOENT`) or
 * an ingest that skipped every candidate (`IntensityArcIngestError`).
 *
 * Both mean the same thing for the fill loop — there is nothing to plan from,
 * so every band is short by its full target — and both must record rather than
 * exit with "Capture directory not found" / "No usable capture remains". That
 * is exactly the fresh-machine case `capture:promo` is meant to handle
 * (AH-0MX2I9R9I003RJZB).
 *
 * @param {unknown} error
 * @returns {boolean}
 */
export function isNoUsableCorpusError(error) {
  if (error instanceof IntensityArcIngestError) return true;
  return Boolean(
    error && /** @type {{ code?: string }} */ (error).code === 'ENOENT',
  );
}

/**
 * The shortfall a fresh machine presents: every band short by its full target
 * with no footage available.
 *
 * Derived from the planner itself (plan an empty corpus) rather than
 * hand-built, so the required seconds, the band names and the message shape
 * can never drift from `planIntensityArc`'s own shortfall.
 *
 * @param {ReturnType<typeof parseArgs>} options
 * @returns {IntensityArcShortfallError}
 */
export function emptyCorpusShortfall(options) {
  try {
    planIntensityArc([], resolveArcConfig(options));
  } catch (error) {
    if (error instanceof IntensityArcShortfallError) return error;
    throw error;
  }
  // Unreachable: the planner always reports every band short for an empty
  // corpus. Keep a typed error so the loop has one shape to handle.
  return new IntensityArcShortfallError(
    'Intensity arc cannot be filled from the available footage — no usable capture yet.',
    [],
  );
}

/**
 * The fill loop: plan the arc, record missing footage, re-plan, then render
 * (AH-0MX2I9R9I003RJZB).
 *
 * Plans first (AC1: a fillable corpus records nothing). On a
 * `IntensityArcShortfallError` it prints the per-band deficit (AC6), records
 * one fresh **crafted promo run per missing band** into `--dir` (AC2),
 * re-plans after the batch and repeats. A missing or empty `--dir` is the same
 * case with every band at 0 s, so a fresh machine records instead of exiting
 * (`isNoUsableCorpusError`). `--max-runs` / `--max-wall-clock` bound the
 * attempt; when either is spent the planner's own error is re-thrown unchanged
 * (AC3), so `main` prints the familiar `needs Xs, longest available Ys` detail
 * and spawns no render. `--dry-run` stops after the first shortfall with the
 * deficits and the batch size it would record, recording/writing/spawning
 * nothing (AC5).
 *
 * Each batch's outcome is observed (AH-0MXQ4DSHX002RCEZ): a clip that produced
 * no usable capture throws {@link PromoCaptureFailureError} after that one
 * attempt. A batch that reported usable footage but moved no short band is a
 * **non-improving batch** (AH-0MY8UJUFL004OCJB): the guard is rotation-aware,
 * so while untried promo-catalogue scenarios remain the loop keeps recording
 * (advancing `scenarioOffset`), and only a usable, non-improving batch that
 * closes a full rotation of the catalogue throws {@link PromoFillNoProgressError}.
 * An improving batch resets the tried-scenario tracking, so the next plateau
 * again gets a full rotation; an empty catalogue keeps the single-batch stop.
 * A runner that reports no per-clip outcome trips neither guard.
 *
 * Recording a crafted promo scenario (rather than the demo) is what makes the
 * desired intensity likely to occur; `scenarioOffset` rotates the catalogue
 * across batches so the arc sees dense and sparse showcases alike
 * (AH-0MX2I9R9I003RJZB).
 *
 * The planner and the capture runner are injected, so the whole loop is
 * hermetic: no test boots a browser, records a clip or invokes ffmpeg.
 *
 * @param {ReturnType<typeof parseArgs>} options
 * @param {{
 *   plan?: (options: object) => ReturnType<typeof planPromo>,
 *   recordRuns?: (args: { count: number, attempt: number, outputBase: string, scenarioOffset: number, shortfalls: object[], options: object }) => Promise<unknown>,
 *   now?: () => number,
 *   stderr?: Pick<NodeJS.WriteStream,'write'>,
 *   readdirSyncImpl?: typeof readdirSync,
 *   readFile?: (filePath: string) => string,
 *   scenarios?: readonly string[],
 * }} [deps]
 *
 * `scenarios` is the promo catalogue the rotation walks; the rotation-aware
 * non-improving guard counts a full rotation of it before stopping
 * (AH-0MY8UJUFL004OCJB) and defaults to {@link PROMO_FILL_SCENARIOS}.
 * @returns {Promise<{
 *   status: 'filled'|'dry-run-short',
 *   planned: ReturnType<typeof planPromo>|null,
 *   attempts: number,
 *   runsRecorded: number,
 *   shortfalls: Array<object>,
 *   wouldRecordRuns: number,
 * }>}
 */
export async function fillIntensityArc(options, deps = {}) {
  const stderr = deps.stderr ?? process.stderr;
  const now = deps.now ?? (() => Date.now());
  const recordRuns = deps.recordRuns ?? defaultRecordRuns;
  const warn = createDedupingWarn((message) => stderr.write(`${message}\n`));
  const plan =
    deps.plan ?? ((planOptions) => planPromo(planOptions, { ...deps, warn }));

  const startedAt = now();
  const scenarios = deps.scenarios ?? PROMO_FILL_SCENARIOS;
  let runsRecorded = 0;
  let attempts = 0;
  let scenarioOffset = 0;
  // Shortfall list and batch outcome from the previous attempt, so a batch that
  // reported usable footage but moved no band can be recognised before the next
  // batch is recorded (AH-0MXQ4DSHX002RCEZ, AC2).
  let previousShortfalls = null;
  let previousBatchUsable = false;
  // Catalogue scenarios consumed since the last improving batch, so the
  // non-improving guard knows whether untried scenarios remain (AH-
  // 0MY8UJUFL004OCJB): one non-improving batch is one rotated scenario, not a
  // verdict. Reset to 0 whenever a batch moves a short band.
  let scenariosTried = 0;

  for (;;) {
    attempts += 1;
    let planned;
    try {
      planned = plan(options);
    } catch (error) {
      // A shortfall names the bands still to record; a missing or empty corpus
      // is the same situation with zero footage, so treat it as a shortfall
      // against every band (fresh machine, AH-0MX2I9R9I003RJZB).
      const shortfall =
        error instanceof IntensityArcShortfallError
          ? error
          : isNoUsableCorpusError(error)
            ? emptyCorpusShortfall(options)
            : null;
      if (shortfall === null) throw error;
      const shortfalls = Array.isArray(shortfall.shortfalls) ? shortfall.shortfalls : [];
      stderr.write(formatShortfallProgress(shortfalls, attempts));

      if (previousBatchUsable) {
        if (shortfallsAreUnchanged(previousShortfalls, shortfalls)) {
          // AC2, rotation-aware (AH-0MY8UJUFL004OCJB): the last batch produced
          // footage the arc cannot use, but one non-improving batch is only one
          // rotated scenario. Keep recording while untried catalogue scenarios
          // remain; an empty catalogue (the plain-demo fallback) has nothing to
          // rotate through and keeps the single-batch stop.
          const catalogueSize = Array.isArray(scenarios) ? scenarios.length : 0;
          if (catalogueSize === 0 || scenariosTried >= catalogueSize) {
            throw new PromoFillNoProgressError(
              `Intensity arc cannot be filled — the last recorded batch added no usable footage ` +
                `(${formatShortfallDetail(shortfalls)}). ` +
                (catalogueSize > 0
                  ? `Tried ${scenariosTried} promo-catalogue scenario(s) — a full rotation of the ` +
                    `${catalogueSize}-scenario catalogue since the last improving batch — without ` +
                    `moving a short band. `
                  : 'No promo-catalogue scenarios to rotate through (plain-demo fallback). ') +
                `Stopped after ${attempts} attempt(s) rather than spending the remaining ` +
                `--max-runs / --max-wall-clock budget. Check that each recorded clip landed in ` +
                `${options.dir} as a .webm (not .partial.webm) with a usable <stem>.action.jsonl ` +
                'series.',
              shortfalls,
              attempts,
            );
          }
        } else {
          // AC3: the batch moved a short band. The rotation starts over, so the
          // next plateau again gets a full rotation of untried scenarios before
          // the non-improving guard fires.
          scenariosTried = 0;
        }
      }

      const remainingRuns = Math.max(0, options.maxRuns - runsRecorded);
      // One run per missing band, capped by the run budget. Capture cannot
      // target a band, so this is a conservative batch size rather than a
      // band-specific capture request.
      const batchSize = Math.min(Math.max(shortfalls.length, 1), remainingRuns);

      if (options.dryRun) {
        return {
          status: 'dry-run-short',
          planned: null,
          attempts,
          runsRecorded,
          shortfalls,
          wouldRecordRuns: batchSize,
        };
      }

      const elapsedMs = now() - startedAt;
      if (remainingRuns <= 0 || options.maxWallClockMs - elapsedMs <= 0) {
        // Re-throw the planner's own shortfall: its message, per-band detail
        // and `shortfalls` are exactly what the CLI printed before the fill
        // loop, and a fresh machine's empty-corpus shortfall is built from the
        // planner too (`emptyCorpusShortfall`).
        throw shortfall;
      }

      const timestamp = new Date(now()).toISOString().replace(/[:.]/g, '-');
      const outputBase = join(
        options.dir.replace(/[\\/]+$/, ''),
        `promo-fill-${timestamp}-a${attempts}.webm`,
      );
      const batchResult = await recordRuns({
        count: batchSize,
        attempt: attempts,
        outputBase,
        scenarioOffset,
        shortfalls,
        options,
      });
      runsRecorded += batchSize;
      scenarioOffset += batchSize;
      scenariosTried += batchSize;

      // AC1: a run that produced no usable capture is a capture failure, not a
      // fill shortfall. Report it and stop — the arc is not the problem.
      const outcome = classifyRecordedRuns(batchResult);
      previousBatchUsable = outcome.outcome === 'usable';
      if (outcome.outcome === 'failed') {
        throw new PromoCaptureFailureError(
          formatCaptureFailure(outcome, attempts, shortfalls),
          {
            attempt: attempts,
            reason: outcome.failures[0]?.error ?? null,
            partialPath: outcome.failures[0]?.partialPath ?? null,
            failures: outcome.failures,
            shortfalls,
          },
        );
      }
      previousShortfalls = shortfalls;
      continue;
    }

    return {
      status: 'filled',
      planned,
      attempts,
      runsRecorded,
      shortfalls: [],
      wouldRecordRuns: 0,
    };
  }
}

/**
 * The `--dry-run` report for a corpus the arc still cannot fill (AC5).
 *
 * Quotes the same required/longest/deficit triple the progress lines do, names
 * how many runs the first batch would record, and states plainly that nothing
 * was recorded, written or spawned.
 *
 * @param {Awaited<ReturnType<typeof fillIntensityArc>>} report
 * @param {ReturnType<typeof parseArgs>} options
 * @param {readonly string[]} vidcArgv
 * @returns {string}
 */
export function formatFillDryRun(report, options, vidcArgv) {
  const lines = [];
  lines.push('Intensity arc fill (dry run)');
  lines.push('============================');
  lines.push('The arc cannot be filled from the current footage, so the fill loop');
  lines.push('would record more gameplay and re-plan before rendering.');
  lines.push('');
  for (const entry of report.shortfalls) {
    const deficit = Math.max(
      0,
      Number(entry.requiredSeconds) - Number(entry.longestAvailableSeconds),
    );
    lines.push(
      `  ${String(entry.band).padEnd(9)} ` +
        `needs ${formatProgressSeconds(entry.requiredSeconds)}, ` +
        `longest available ${formatProgressSeconds(entry.longestAvailableSeconds)}, ` +
        `deficit ${formatProgressSeconds(deficit)}`,
    );
  }
  if (report.shortfalls.length === 0) {
    lines.push('  (the selected windows did not satisfy the arc band targets)');
  }
  lines.push('');
  lines.push(
    `Would record up to ${report.wouldRecordRuns} run(s) in the first batch ` +
      `(one per short band), re-planning after each batch, bounded by ` +
      `--max-runs ${options.maxRuns} and --max-wall-clock ${options.maxWallClockMs} ms.`,
  );
  lines.push('Nothing was recorded, no document written, vidc not spawned.');
  lines.push(`vidc argv ${JSON.stringify(vidcArgv)}`);
  return `${lines.join('\n')}\n`;
}

/**
 * CLI entry point.
 *
 * Order of work: parse → (help) → fill loop (plan → record → re-plan until the
 * arc is fillable, or stop for `--dry-run`) → (`--dry-run` stops before the
 * write) → write the document → run `vidc`. The document is written before the
 * render so `vidc` always compiles what this run planned, never a leftover.
 *
 * @param {readonly string[]} argv - Arguments after `node script`.
 * @param {{
 *   readdirSyncImpl?: typeof readdirSync,
 *   readFile?: (filePath: string) => string,
 *   writeFile?: (filePath: string, text: string) => void,
 *   makeDir?: (dir: string) => void,
 *   spawnSyncImpl?: typeof spawnSync,
 *   plan?: (options: object) => ReturnType<typeof planPromo>,
 *   recordRuns?: Function,
 *   now?: () => number,
 *   exists?: (path: string) => boolean,
 *   stdout?: Pick<NodeJS.WriteStream,'write'>,
 *   stderr?: Pick<NodeJS.WriteStream,'write'>,
 * }} [deps]
 * @returns {Promise<number>} Process exit code.
 */
export async function main(argv = [], deps = {}) {
  const stdout = deps.stdout ?? process.stdout;
  const stderr = deps.stderr ?? process.stderr;

  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    if (error instanceof UsageError) {
      stderr.write(`${error.message}\n\n${USAGE_TEXT}\n`);
      return 2;
    }
    throw error;
  }

  if (options.help) {
    stdout.write(USAGE_TEXT);
    return 0;
  }

  let filled;
  try {
    filled = await fillIntensityArc(options, { ...deps, stderr });
  } catch (error) {
    if (
      error instanceof IntensityArcIngestError ||
      error instanceof IntensityArcShortfallError
    ) {
      stderr.write(`${error.message}\n`);
      return 1;
    }
    // A fill-loop batch that recorded no usable footage (AH-0MXQ4DSHX002RCEZ):
    // the message names the capture failure, never the arc, and nothing is
    // rendered from footage that was never written.
    if (error instanceof PromoCaptureFailureError) {
      stderr.write(`${error.message}\n`);
      return 1;
    }
    if (error && error.code === 'ENOENT') {
      stderr.write(
        `Capture directory not found: ${options.dir}.\n` +
          'Record a run first (`npm run capture`), or pass --dir <path>.\n',
      );
      return 1;
    }
    // A capture-side setup failure (missing Playwright/Chromium) carries an
    // actionable message; print that instead of an unhandled stack.
    if (error && error.name === 'CaptureSetupError' && typeof error.message === 'string') {
      stderr.write(`${error.message}\n`);
      return 1;
    }
    throw error;
  }

  const videoArgv = buildVidcArgv(options);
  if (filled.status === 'dry-run-short') {
    stdout.write(formatFillDryRun(filled, options, videoArgv));
    return 0;
  }
  const planned = filled.planned;
  if (options.dryRun) {
    // Nothing is written and vidc is never spawned, so --dry-run works on a
    // machine with no vidc installed.
    stdout.write(formatArcPlan(planned, options, videoArgv));
    return 0;
  }

  const { otioPath } = resolveOutputPaths(options);
  const writeFile = deps.writeFile ?? ((filePath, text) => writeFileSync(filePath, text, 'utf8'));
  const makeDir = deps.makeDir ?? ((dir) => mkdirSync(dir, { recursive: true }));
  makeDir(dirname(otioPath));

  // Every dip-to-black junction references the pure-black filler by bare
  // basename, so it must sit next to the document before vidc compiles it.
  const copyFiller = deps.copyBlackFiller ?? copyBlackFiller;
  const filler = copyFiller({
    dir: dirname(otioPath),
    windowCount: planned.plan.length,
    config: planned.config,
    rate: planned.document.metadata.vidc.dip_to_black.rate,
  });
  if (filler.error !== null) {
    stderr.write(`${filler.error}\n`);
    return 1;
  }

  writeFile(otioPath, planned.text);

  const { code, error } = runVidc(videoArgv, deps);
  if (error !== null) {
    stderr.write(`${error}\n`);
  }
  return code;
}

// Only run when executed directly, so tests can import the pure helpers.
if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      process.stderr.write(
        `${error instanceof Error ? error.stack ?? error.message : String(error)}\n`,
      );
      process.exitCode = 1;
    },
  );
}
