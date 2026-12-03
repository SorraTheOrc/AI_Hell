/**
 * Pure intensity-arc planner primitives for the `capture:promo` pipeline
 * (AH-0MWPD4QRO007WMJ1, first slice of AH-0MWPCLYYG007NUJY).
 *
 * This module owns two slices of the planner: it ingests every capture's
 * recorded action-intensity series, joins series time to video time through the
 * §7.5 anchor, owns the **single** band/target config object the promo arc is
 * planned from, and turns that corpus into the ordered, non-overlapping
 * footage windows of the arc (`planIntensityArc`) with the inter-window fade
 * overlap compensated — rounded up to the planner's sample grid — so the
 * **rendered** timeline delivers the 36 s arc (at most one sample step longer
 * for an off-grid fade).
 * `.otio` emission is the following slice; it consumes the plan and the totals
 * here (in particular `planTotals`) rather than re-deriving anything.
 *
 * ## Inputs (reused, never re-derived)
 *
 * The recorded artefacts are documented in `docs/dev/action-intensity.md`:
 *
 * - `<stem>.action.jsonl` — the 10 Hz series: a self-describing header
 *   (`schemaVersion`, `runSeed`, `sampleRateHz`, `categories`) followed by one
 *   sample line per recorded sample (§7.2).
 * - `<stem>.capture.json` — the join anchor
 *   (`capture_started`, `run_startedAt`, `offsetMs`, `approximate`) (§7.5).
 *
 * The filenames/extensions and the anchor shape come from
 * `scripts/capture-series.mjs`; this module imports those helpers so a
 * filename or extension change cannot drift between the writer and the
 * reader. The series/anchor format itself is parsed here because the planner
 * is a production consumer (the corpus parser in
 * `scripts/intensity-arc-fixtures.mjs` is fixture-build tooling).
 *
 * ## The arc is not a user-selectable value
 *
 * The intensity arc is the **only** behaviour of `capture:promo`, so there is
 * deliberately **no `--arc` flag and no spec parser**. The arc lives in
 * `DEFAULT_INTENSITY_ARC_CONFIG` and is retuned by editing that one object
 * (a plain Node script — no rebuild). `validateIntensityArcConfig` runs at
 * module load, so a malformed retune fails immediately with an actionable
 * message instead of silently shipping a broken arc.
 *
 * ## Failure posture
 *
 * A series is **skipped, never silently truncated**, when it cannot be joined:
 * a header-only/sample-less series, a missing/malformed anchor or an
 * `approximate` anchor each produce **exactly one** warning per capture. When
 * no usable capture remains the ingest fails loudly. A band that cannot be
 * filled fails naming the band, the required seconds and the longest window
 * available — never a quietly shorter arc.
 *
 * Every function here is pure: no clock, no randomness. The ingest reads
 * committed files but takes an injectable `readFile` and `warn` sink, so it is
 * unit-testable over synthetic fixtures with no browser and no network.
 *
 * @module scripts/intensity-arc
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  CAPTURE_ANCHOR_KIND,
  actionIntensitySeriesFileName,
  captureAnchorFileName,
  captureSeriesStem,
} from './capture-series.mjs';

/**
 * The canonical arc order the promo is cut in: **high → medium → medium+ →
 * very high** (parent item AC3(b)). The order is deliberately *not* the
 * threshold order — the arc opens on the strongest beat and releases through
 * the lower bands.
 */
export const INTENSITY_ARC_BAND_ORDER = Object.freeze([
  'high',
  'medium',
  'medium+',
  'very high',
]);

/**
 * The one and only definition of the promo intensity arc
 * (`docs/dev/action-intensity.md` §6.6's knob-object pattern, extended to the
 * planner). Thresholds are calibrated from the 35 recorded series in
 * `capture-output` (parent item "Band definitions"), not guesses; the targets
 * are the 10/8/8/10 s arc.
 *
 * **This object is the only place the arc is defined.** There is no CLI flag
 * or spec parser: retune by editing this object (a plain Node script, no
 * rebuild). The module validates it at load, so a broken retune cannot ship.
 *
 * Band membership uses the instantaneous `intensity` field with an inclusive
 * `min` and an exclusive `max`; the top band is unbounded (`max: null`) and is
 * `I ≥ min`.
 *
 * | Band        | Threshold        | Target |
 * |-------------|------------------|--------|
 * | `high`      | `0.65 ≤ I < 0.75`| 10 s   |
 * | `medium`    | `0.40 ≤ I < 0.55`| 8 s    |
 * | `medium+`   | `0.55 ≤ I < 0.65`| 8 s    |
 * | `very high` | `I ≥ 0.75`       | 10 s   |
 *
 * `fadeSeconds: 0.3` mirrors `vidc`'s `DEFAULT_FADE_DURATION_MS` (300 ms), the
 * only softening mechanism available today (document transitions are not
 * rendered yet: VC-0MWNW4SPX002J2SE / VC-0MWNW4T81005YFBJ). `sampleRateHz: 10`
 * matches the recorded series cadence (§6.5).
 *
 * `edgeNudgeSeconds: 0.25` bounds the cut-placement nudge: a window edge may
 * move at most this far (2.5 samples at 10 Hz) to land on a local `smoothed`
 * minimum instead of cutting mid-spike (parent item assumption 2). The bound
 * is small enough that a cut never strays into another band's footage.
 *
 * `seed: 20261201` is the fixed default for the per-selection A/C strategy
 * choice (AH-0MX5BJWVE008B7W1 Q3): at each window selection a deterministic
 * seeded bit picks strategy **A** (intensity band authoritative, near-miss
 * density biases/tie-breaks) or **C** (near-miss density decides inside the
 * band). The seed is overridable (`render-promo --seed`) and recorded in the
 * `.otio` metadata, so an edit is auditable and reproducible.
 *
 * @type {IntensityArcConfig}
 */
export const DEFAULT_INTENSITY_ARC_CONFIG = Object.freeze({
  bands: Object.freeze([
    Object.freeze({ name: 'high', min: 0.65, max: 0.75, targetSeconds: 10 }),
    Object.freeze({ name: 'medium', min: 0.4, max: 0.55, targetSeconds: 8 }),
    Object.freeze({ name: 'medium+', min: 0.55, max: 0.65, targetSeconds: 8 }),
    Object.freeze({ name: 'very high', min: 0.75, max: null, targetSeconds: 10 }),
  ]),
  minWindowSeconds: 8,
  fadeSeconds: 0.3,
  sampleRateHz: 10,
  edgeNudgeSeconds: 0.25,
  seed: 20261201,
});

/**
 * Thrown when the arc config is malformed. A retune is developer input, so it
 * must fail at module load with an actionable message rather than ship a
 * silently broken arc.
 */
export class IntensityArcConfigError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = 'IntensityArcConfigError';
  }
}

/**
 * Thrown when the series ingest cannot produce a corpus: no usable capture
 * remains, or a series/anchor is structurally unusable in a way that must stop
 * the run.
 */
export class IntensityArcIngestError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = 'IntensityArcIngestError';
  }
}

/**
 * Thrown when one or more arc bands cannot be filled from the available
 * footage. The message names every shortfall's band, required seconds and the
 * longest window available, so a producer can see exactly what to re-capture or
 * retune.
 */
export class IntensityArcShortfallError extends Error {
  /**
   * @param {string} message
   * @param {BandAvailability[]} [shortfalls]
   */
  constructor(message, shortfalls = []) {
    super(message);
    this.name = 'IntensityArcShortfallError';
    /** @type {BandAvailability[]} */
    this.shortfalls = shortfalls;
  }
}

/**
 * True when `intensity` falls inside `band`: inclusive `min`, exclusive `max`,
 * with an unbounded top band (`max: null` / non-finite) meaning `I ≥ min`.
 *
 * @param {{ min: number, max?: number | null }} band
 * @param {number} intensity
 * @returns {boolean}
 */
export function bandContains(band, intensity) {
  if (!band || !Number.isFinite(intensity)) return false;
  if (!Number.isFinite(band.min) || intensity < band.min) return false;
  if (band.max === null || band.max === undefined) return true;
  if (!Number.isFinite(band.max)) return true;
  return intensity < band.max;
}

/**
 * The near-miss count carried by one recorded sample, or `undefined` when the
 * series predates the field. Per-interval (since the previous sample), so a
 * window's near-miss density is the sum over its samples
 * (AH-0MX5BJWVE008B7W1).
 *
 * @param {{ nearMisses?: unknown }} sample
 * @returns {number | undefined}
 */
export function sampleNearMisses(sample) {
  const value = Number(sample?.nearMisses);
  return Number.isFinite(value) ? Math.max(0, value) : undefined;
}

/**
 * True when at least one sample carries a usable near-miss count. A series
 * with none is reported as absent and skipped at ingest rather than treated
 * as zero density (AH-0MX5BJWVE008B7W1).
 *
 * @param {ReadonlyArray<{ nearMisses?: unknown }>} samples
 * @returns {boolean}
 */
export function hasNearMissSamples(samples) {
  return (Array.isArray(samples) ? samples : []).some(
    (sample) => sampleNearMisses(sample) !== undefined,
  );
}

/**
 * Maps series time (`t`, ms since run start) onto the WebM playback timeline
 * exactly as `docs/dev/action-intensity.md` §7.5 documents:
 *
 *   `videoTimeMs(t) = t − offsetMs`, clamped at 0
 *
 * The clamp matters because the first recorded sample may predate
 * `capture_started` (warm-up). `offsetMs` is `capture_started − run_startedAt`
 * from the join anchor; a non-finite offset is a programming error (the ingest
 * skips `approximate`/missing anchors, so a usable capture always has one).
 *
 * @param {number} t — series time in ms.
 * @param {number} offsetMs — `capture_started − run_startedAt` in ms.
 * @returns {number} video time in ms, never negative.
 */
export function videoTimeMs(t, offsetMs) {
  const seriesTime = Number(t);
  const offset = Number(offsetMs);
  if (!Number.isFinite(seriesTime)) {
    throw new TypeError(`videoTimeMs: series time t must be a finite number (got ${String(t)}).`);
  }
  if (!Number.isFinite(offset)) {
    throw new TypeError(
      `videoTimeMs: offsetMs must be a finite number from a non-approximate join anchor (got ${String(offsetMs)}).`,
    );
  }
  return Math.max(0, seriesTime - offset);
}

/**
 * Validates an arc config and throws an actionable `IntensityArcConfigError`
 * for a malformed retune. Called at module load on the default config and
 * exported so tests (and any future retune harness) can prove a config is
 * sound before it is used.
 *
 * Rejected shapes, per the acceptance criteria:
 *
 * - **unknown band name** — a name outside {@link INTENSITY_ARC_BAND_ORDER};
 * - **non-positive duration** — `targetSeconds`, `minWindowSeconds` or
 *   `sampleRateHz` ≤ 0 (or a negative `fadeSeconds`);
 * - **unordered arc** — the bands are not in arc order, or their threshold
 *   ranges are not a contiguous partition of the intensity domain.
 *
 * @param {unknown} config
 * @returns {IntensityArcConfig} the same config, for chaining.
 */
export function validateIntensityArcConfig(config) {
  if (!config || typeof config !== 'object') {
    throw new IntensityArcConfigError(
      'Intensity arc config must be an object with `bands`, `minWindowSeconds`, `fadeSeconds` and `sampleRateHz`.',
    );
  }
  const { bands, minWindowSeconds, fadeSeconds, sampleRateHz } =
    /** @type {IntensityArcConfig} */ (config);

  if (!Array.isArray(bands) || bands.length !== INTENSITY_ARC_BAND_ORDER.length) {
    throw new IntensityArcConfigError(
      `Intensity arc config.bands must list exactly the ${INTENSITY_ARC_BAND_ORDER.length} bands (${INTENSITY_ARC_BAND_ORDER.join(', ')}).`,
    );
  }

  const seen = new Set();
  bands.forEach((band, index) => {
    if (!band || typeof band !== 'object') {
      throw new IntensityArcConfigError(`Intensity arc config.bands[${index}] must be an object.`);
    }
    const { name, min, max } = /** @type {IntensityArcBand} */ (band);
    if (!INTENSITY_ARC_BAND_ORDER.includes(/** @type {any} */ (name))) {
      throw new IntensityArcConfigError(
        `Unknown intensity band name ${JSON.stringify(name)} at index ${index}; expected one of ${INTENSITY_ARC_BAND_ORDER.map((n) => JSON.stringify(n)).join(', ')}.`,
      );
    }
    if (seen.has(name)) {
      throw new IntensityArcConfigError(
        `Duplicate intensity band name ${JSON.stringify(name)}; each band may appear only once.`,
      );
    }
    seen.add(name);
    if (name !== INTENSITY_ARC_BAND_ORDER[index]) {
      throw new IntensityArcConfigError(
        `Unordered arc: band ${index} is ${JSON.stringify(name)} but the arc order is ${INTENSITY_ARC_BAND_ORDER.map((n) => JSON.stringify(n)).join(' → ')}.`,
      );
    }
    if (!Number.isFinite(min) || min < 0 || min >= 1) {
      throw new IntensityArcConfigError(
        `Intensity band ${JSON.stringify(name)} has min ${JSON.stringify(min)}; min must be a finite number in [0, 1).`,
      );
    }
    if (max !== null && (!Number.isFinite(max) || max <= min || max > 1)) {
      throw new IntensityArcConfigError(
        `Intensity band ${JSON.stringify(name)} has max ${JSON.stringify(max)}; max must be null (unbounded top band) or a finite number greater than min and at most 1.`,
      );
    }
    const targetSeconds = /** @type {IntensityArcBand} */ (band).targetSeconds;
    if (!Number.isFinite(targetSeconds) || targetSeconds <= 0) {
      throw new IntensityArcConfigError(
        `Intensity band ${JSON.stringify(name)} has targetSeconds ${JSON.stringify(targetSeconds)}; targetSeconds must be a positive, finite number.`,
      );
    }
  });

  // The threshold ranges must be a contiguous partition of the intensity
  // domain in threshold order: an overlap or a gap is an "unordered arc" and
  // would make band membership ambiguous. The lower bound of the lowest band
  // may be > 0 (intensity below the arc is simply unbanded).
  const sorted = [...bands].sort(
    (a, b) => /** @type {IntensityArcBand} */ (a).min - /** @type {IntensityArcBand} */ (b).min,
  );
  sorted.forEach((band, index) => {
    const { name, max } = /** @type {IntensityArcBand} */ (band);
    const isTop = index === sorted.length - 1;
    if (isTop && max !== null) {
      throw new IntensityArcConfigError(
        `Unordered arc: top band ${JSON.stringify(name)} must be unbounded (max: null).`,
      );
    }
    if (!isTop && max === null) {
      throw new IntensityArcConfigError(
        `Unordered arc: only the top band may be unbounded, but ${JSON.stringify(name)} has max: null.`,
      );
    }
    if (!isTop) {
      const next = /** @type {IntensityArcBand} */ (sorted[index + 1]);
      if (max !== next.min) {
        throw new IntensityArcConfigError(
          `Unordered arc: band ${JSON.stringify(name)} ends at ${JSON.stringify(max)} but ${JSON.stringify(next.name)} starts at ${JSON.stringify(next.min)}; bands must form a contiguous threshold partition.`,
        );
      }
    }
  });

  if (!Number.isFinite(minWindowSeconds) || minWindowSeconds <= 0) {
    throw new IntensityArcConfigError(
      `Intensity arc config.minWindowSeconds must be a positive, finite number (got ${JSON.stringify(minWindowSeconds)}).`,
    );
  }
  if (!Number.isFinite(fadeSeconds) || fadeSeconds < 0) {
    throw new IntensityArcConfigError(
      `Intensity arc config.fadeSeconds must be a non-negative, finite number (got ${JSON.stringify(fadeSeconds)}).`,
    );
  }
  if (!Number.isFinite(sampleRateHz) || sampleRateHz <= 0) {
    throw new IntensityArcConfigError(
      `Intensity arc config.sampleRateHz must be a positive, finite number (got ${JSON.stringify(sampleRateHz)}).`,
    );
  }
  const edgeNudgeSeconds = /** @type {IntensityArcConfig} */ (config).edgeNudgeSeconds;
  if (!Number.isFinite(edgeNudgeSeconds) || edgeNudgeSeconds < 0) {
    throw new IntensityArcConfigError(
      `Intensity arc config.edgeNudgeSeconds must be a non-negative, finite number (got ${JSON.stringify(edgeNudgeSeconds)}).`,
    );
  }
  const seed = /** @type {IntensityArcConfig} */ (config).seed;
  if (!Number.isSafeInteger(seed)) {
    throw new IntensityArcConfigError(
      `Intensity arc config.seed must be a safe integer (got ${JSON.stringify(seed)}); it drives the deterministic per-selection A/C strategy choice.`,
    );
  }

  return /** @type {IntensityArcConfig} */ (config);
}

// Fail fast: a malformed default retune must never ship a broken arc.
validateIntensityArcConfig(DEFAULT_INTENSITY_ARC_CONFIG);

/**
 * Parses `.action.jsonl` text into its header and raw sample lines (§7.2).
 *
 * Only structural JSON errors and an empty file are rejected here; whether a
 * sample carries a usable `intensity` is decided by the ingest (so the
 * `no-samples`/header-only cases skip with a warning rather than throwing at
 * this layer as well).
 *
 * @param {string} text
 * @returns {{ header: IntensityArcSeriesHeader, samples: IntensityArcSample[] }}
 */
export function parseActionIntensitySeries(text) {
  const lines = String(text)
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length === 0) {
    throw new IntensityArcIngestError(
      'Series is empty: expected a header line first (see docs/dev/action-intensity.md §7.2).',
    );
  }

  /** @type {IntensityArcSeriesHeader} */
  let header;
  try {
    header = JSON.parse(lines[0]);
  } catch (error) {
    throw new IntensityArcIngestError(
      `Series header (line 1) is not valid JSON: ${error instanceof Error ? error.message : String(error)}.`,
    );
  }
  if (!header || typeof header !== 'object') {
    throw new IntensityArcIngestError('Series header (line 1) must be a JSON object.');
  }

  /** @type {IntensityArcSample[]} */
  const samples = [];
  for (let index = 1; index < lines.length; index += 1) {
    /** @type {IntensityArcSample} */
    let sample;
    try {
      sample = JSON.parse(lines[index]);
    } catch (error) {
      throw new IntensityArcIngestError(
        `Series line ${index + 1} is not valid JSON: ${error instanceof Error ? error.message : String(error)}.`,
      );
    }
    if (!sample || typeof sample !== 'object') {
      throw new IntensityArcIngestError(`Series line ${index + 1} must be a JSON object.`);
    }
    samples.push(sample);
  }

  return { header, samples };
}

/** Default file reader: UTF-8 from disk. Injectable so tests stay hermetic. */
function defaultReadFile(filePath) {
  return readFileSync(filePath, 'utf8');
}

/** Default warning sink: one line per skipped capture on stderr. */
function defaultWarn(message) {
  process.stderr.write(`${message}\n`);
}

/**
 * Resamples one capture's series onto a uniform grid at `sampleRateHz`.
 *
 * A recorded series declares a nominal rate but its samples jitter and drop:
 * the `capture-output` corpus runs at a ~100–305 ms median delta against a
 * declared 10 Hz. The planner reasons in whole sample steps, so it needs a
 * uniform grid; raw uneven times make it over-size windows and shatter runs
 * (AH-0MX0Q680V00951NR). Linear interpolation onto the declared grid restores
 * the invariant. A gap wider than one dropped sample at the series' own
 * cadence (2.5 × the median delta) is treated as missing footage: the grid
 * point is emitted out of band (intensity 0) so a run still breaks rather than
 * inventing action across a hole.
 *
 * @param {ReadonlyArray<{ t: number, intensity: number, smoothed?: number, nearMisses?: number }>} samples
 * @param {number} sampleRateHz
 * @returns {Array<{ t: number, intensity: number, smoothed: number, nearMisses?: number }>}
 */
function resampleSeries(samples, sampleRateHz) {
  const stepMs = 1000 / sampleRateHz;
  const ordered = (Array.isArray(samples) ? samples : [])
    .filter(
      (sample) =>
        Number.isFinite(Number(sample?.t)) &&
        Number.isFinite(Number(sample?.intensity)),
    )
    .map((sample) => ({
      t: Number(sample.t),
      intensity: Number(sample.intensity),
      smoothed: Number.isFinite(Number(sample?.smoothed))
        ? Number(sample.smoothed)
        : Number(sample.intensity),
      nearMisses: Number.isFinite(Number(sample?.nearMisses))
        ? Number(sample.nearMisses)
        : undefined,
    }))
    .sort((left, right) => left.t - right.t);
  if (ordered.length === 0) return [];
  if (ordered.length === 1) return [{ ...ordered[0] }];

  const maxGapMs = Math.ceil(effectiveStepMs(ordered, stepMs) * 2.5);
  const startT = ordered[0].t;
  const endT = ordered[ordered.length - 1].t;
  const count = Math.floor((endT - startT) / stepMs) + 1;

  /** @type {Array<{ t: number, intensity: number, smoothed: number, nearMisses?: number }>} */
  const grid = [];
  let index = 0;
  for (let step = 0; step < count; step += 1) {
    const t = startT + step * stepMs;
    while (index < ordered.length - 1 && ordered[index + 1].t <= t) index += 1;
    const left = ordered[index];
    const right = ordered[Math.min(index + 1, ordered.length - 1)];
    if (right.t - left.t > maxGapMs) {
      grid.push({ t, intensity: 0, smoothed: 0 });
      continue;
    }
    const span = right.t - left.t;
    const fraction = span > 0 ? (t - left.t) / span : 0;
    // Near misses are a per-interval count, so they are carried from the
    // nearest (lower) sample rather than interpolated; a missing value stays
    // absent on the grid point.
    grid.push({
      t,
      intensity: left.intensity + (right.intensity - left.intensity) * fraction,
      smoothed: left.smoothed + (right.smoothed - left.smoothed) * fraction,
      ...(left.nearMisses !== undefined ? { nearMisses: left.nearMisses } : {}),
    });
  }
  return grid;
}

/**
 * Loads the usable captures for the arc from a list of candidate clips.
 *
 * For each candidate (a `.webm` path or a capture stem) the ingest derives the
 * series/anchor filenames through `scripts/capture-series.mjs`, reads both and
 * either admits the capture or **skips it with exactly one warning**:
 *
 * - header-only series (no sample lines);
 * - sample-less series (no sample with a usable `intensity`);
 * - a missing or unparsable `.capture.json`;
 * - an `approximate` anchor (`offsetMs` unavailable).
 *
 * A missing or unparsable series is skipped the same way. When no usable
 * capture remains the ingest throws an `IntensityArcIngestError` naming the
 * remediation — never an empty, silently short corpus.
 *
 * @param {ReadonlyArray<string>} candidates — capture clip paths or stems.
 * @param {{
 *   dir?: string,
 *   readFile?: (filePath: string) => string,
 *   warn?: (message: string) => void,
 *   sampleRateHz?: number,
 * }} [options]
 * @returns {{ captures: IntensityArcCapture[], skipped: IntensityArcSkippedCapture[] }}
 */
export function loadIntensityCorpus(candidates, options = {}) {
  const {
    dir,
    readFile = defaultReadFile,
    warn = defaultWarn,
    sampleRateHz = DEFAULT_INTENSITY_ARC_CONFIG.sampleRateHz,
  } = options;

  const list = Array.isArray(candidates) ? candidates : [];
  const read = (fileName) => readFile(dir ? join(dir, fileName) : fileName);

  /** @type {IntensityArcCapture[]} */
  const captures = [];
  /** @type {IntensityArcSkippedCapture[]} */
  const skipped = [];

  for (const candidate of list) {
    const stem = captureSeriesStem(candidate);
    const seriesFileName = actionIntensitySeriesFileName(candidate);
    const anchorFileName = captureAnchorFileName(candidate);

    /** Record a skip with **exactly one** warning and move on. */
    const skip = (reason, detail) => {
      skipped.push({ clip: candidate, stem, seriesFileName, anchorFileName, reason });
      warn(`Intensity arc: skipping "${candidate}" — ${detail}`);
    };

    let seriesText;
    try {
      seriesText = read(seriesFileName);
    } catch {
      skip('missing-series', `no action-intensity series file (${seriesFileName}).`);
      continue;
    }

    let parsed;
    try {
      parsed = parseActionIntensitySeries(seriesText);
    } catch (error) {
      skip(
        'malformed-series',
        `series ${seriesFileName} could not be parsed: ${error instanceof Error ? error.message : String(error)}`,
      );
      continue;
    }

    if (parsed.samples.length === 0) {
      skip('header-only', `series ${seriesFileName} is header-only (no sample lines).`);
      continue;
    }

    const samples = parsed.samples.filter(
      (sample) => Number.isFinite(Number(sample.t)) && Number.isFinite(Number(sample.intensity)),
    );
    if (samples.length === 0) {
      skip('sample-less', `series ${seriesFileName} has no sample with a usable intensity.`);
      continue;
    }
    // Near misses are the promo editing signal: a capture recorded before the
    // field existed cannot feed it, so warn and skip it rather than fail the
    // whole arc (AH-0MX5BJWVE008B7W1).
    if (!hasNearMissSamples(samples)) {
      skip(
        'missing-near-miss',
        `series ${seriesFileName} has no near-miss samples (recorded before the near-miss signal); re-capture with current telemetry to use it in promo planning.`,
      );
      continue;
    }
    const captureRate = Number.isFinite(parsed.header?.sampleRateHz)
      ? Number(parsed.header.sampleRateHz)
      : sampleRateHz;
    // Normalise the recorded cadence onto the declared grid so the index-based
    // planner reasons in real whole steps (AH-0MX0Q680V00951NR).
    const uniformSamples = resampleSeries(samples, captureRate);

    let anchorText;
    try {
      anchorText = read(anchorFileName);
    } catch {
      skip('missing-anchor', `join anchor ${anchorFileName} is missing.`);
      continue;
    }

    let anchor;
    try {
      anchor = JSON.parse(anchorText);
    } catch (error) {
      skip(
        'malformed-anchor',
        `join anchor ${anchorFileName} could not be parsed: ${error instanceof Error ? error.message : String(error)}`,
      );
      continue;
    }
    if (!anchor || typeof anchor !== 'object') {
      skip('malformed-anchor', `join anchor ${anchorFileName} must be a JSON object.`);
      continue;
    }
    if (anchor.kind !== undefined && anchor.kind !== CAPTURE_ANCHOR_KIND) {
      skip(
        'malformed-anchor',
        `join anchor ${anchorFileName} has kind ${JSON.stringify(anchor.kind)}; expected ${JSON.stringify(CAPTURE_ANCHOR_KIND)}.`,
      );
      continue;
    }
    if (anchor.approximate === true || !Number.isFinite(anchor.offsetMs)) {
      skip(
        'approximate-anchor',
        `join anchor ${anchorFileName} is approximate (offsetMs unavailable).`,
      );
      continue;
    }

    const offsetMs = Number(anchor.offsetMs);
    captures.push(
      Object.freeze({
        clip: candidate,
        stem,
        seriesFileName,
        anchorFileName,
        header: parsed.header,
        sampleRateHz: captureRate,
        samples: uniformSamples,
        anchor,
        offsetMs,
        /** Map one of this capture's series times onto its video timeline. */
        videoTimeMs: (t) => videoTimeMs(t, offsetMs),
      }),
    );
  }

  if (captures.length === 0) {
    const reasons =
      skipped.length > 0 ? skipped.map((entry) => entry.reason).join(', ') : 'none supplied';
    throw new IntensityArcIngestError(
      `No usable capture remains: all ${list.length} candidate capture(s) were skipped (${reasons}). ` +
        'Each capture needs a non-approximate <stem>.capture.json join anchor and a <stem>.action.jsonl series with at least one usable intensity sample ' +
        '(docs/dev/action-intensity.md §7.2–§7.5). Re-capture with telemetry enabled, or pass a directory that contains captured runs.',
    );
  }

  return { captures, skipped };
}

/**
 * The cadence a recorded series was **actually** sampled at, in milliseconds.
 *
 * The series header declares a nominal `sampleRateHz`, but recorded runs jitter
 * and drop samples: the `capture-output` corpus has a ~137 ms median
 * inter-sample delta against a declared 10 Hz, with single dropped samples
 * producing ~276 ms gaps. Pacing a run detector by the nominal rate therefore
 * shatters real plateaus into fragments, so the effective cadence is the median
 * positive delta. Falls back to the declared step when the series has no usable
 * delta.
 *
 * @param {ReadonlyArray<{ t?: number }>} samples
 * @param {number} declaredStepMs
 * @returns {number}
 */
function effectiveStepMs(samples, declaredStepMs) {
  const times = (Array.isArray(samples) ? samples : [])
    .map((sample) => Number(sample?.t))
    .filter((time) => Number.isFinite(time))
    .sort((left, right) => left - right);
  const deltas = [];
  for (let index = 1; index < times.length; index += 1) {
    const delta = times[index] - times[index - 1];
    if (delta > 0) deltas.push(delta);
  }
  if (deltas.length === 0) return declaredStepMs;
  deltas.sort((left, right) => left - right);
  const median = deltas[Math.floor(deltas.length / 2)];
  return Math.max(declaredStepMs, median);
}

/**
 * Gap tolerance, in milliseconds, for run detection.
 *
 * A run may bridge a **single** dropped sample at the series' real cadence
 * (2 × the median delta) but never **two** consecutive drops (3 × the median
 * delta): the 2.5 × multiplier sits between those with headroom for jitter, so
 * a one-sample hole no longer splits a genuine plateau while a real band exit
 * still does.
 *
 * @param {ReadonlyArray<{ t?: number }>} samples
 * @param {number} sampleRateHz
 * @returns {number}
 */
function runGapToleranceMs(samples, sampleRateHz) {
  const declaredStepMs = 1000 / sampleRateHz;
  return Math.ceil(effectiveStepMs(samples, declaredStepMs) * 2.5);
}

/**
 * The longest **contiguous** run, in seconds, during which the series stays
 * inside `band` — the shared run-length primitive used by the shortfall
 * diagnosis here and by window assembly in the follow-up slice.
 *
 * A run covers `(lastT − firstT) + oneSampleInterval`, so a contiguous
 * plateau of N samples at the series cadence measures `N × step` seconds. A
 * gap larger than the cadence-derived tolerance (:func:`runGapToleranceMs`)
 * breaks the run rather than bridging it — one dropped sample is tolerated, two
 * consecutive drops are not. Only samples with a finite `t` and `intensity`
 * can join a run.
 *
 * @param {{ min: number, max?: number | null }} band
 * @param {ReadonlyArray<{ t: number, intensity: number }>} samples
 * @param {{ sampleRateHz?: number }} [options]
 * @returns {number} longest contiguous in-band window, in seconds (0 when none).
 */
export function longestWindowSeconds(band, samples, options = {}) {
  const rate = Number(options.sampleRateHz);
  const sampleRateHz =
    Number.isFinite(rate) && rate > 0 ? rate : DEFAULT_INTENSITY_ARC_CONFIG.sampleRateHz;
  const stepMs = 1000 / sampleRateHz;
  const gapToleranceMs = runGapToleranceMs(samples, sampleRateHz);

  let best = 0;
  /** @type {number | null} */
  let runStartT = null;
  /** @type {number | null} */
  let runEndT = null;

  const closeRun = () => {
    if (runStartT === null || runEndT === null) return;
    best = Math.max(best, (runEndT - runStartT + stepMs) / 1000);
    runStartT = null;
    runEndT = null;
  };

  for (const sample of Array.isArray(samples) ? samples : []) {
    const t = Number(sample?.t);
    const intensity = Number(sample?.intensity);
    if (!Number.isFinite(t) || !bandContains(band, intensity)) {
      closeRun();
      continue;
    }
    if (runStartT === null || runEndT === null) {
      runStartT = t;
      runEndT = t;
      continue;
    }
    if (t - runEndT > gapToleranceMs) {
      // A gap between samples means the band was not continuously present.
      closeRun();
      runStartT = t;
      runEndT = t;
      continue;
    }
    runEndT = Math.max(runEndT, t);
  }
  closeRun();

  return best;
}

// ── Window selection and fade compensation (AH-0MWPD4SGJ005LAPR) ──────────

/**
 * Float tolerance for sample-grid arithmetic, in seconds.
 *
 * Windows are built from **sample indices** rather than float times, so this
 * only absorbs the rounding of a duration derived from a sample count.
 */
const TIME_EPSILON = 1e-9;

/**
 * Firewall on the fade-compensation distribution loop. Each window can only
 * grow into its own run's slack, so the loop converges in at most one pass per
 * window; the bound exists so a future bug can never spin forever.
 */
const FADE_COMPENSATION_MAX_PASSES = 64;

/**
 * Locale-independent natural ordering for clip names.
 *
 * `gameplay-2.webm` sorts before `gameplay-10.webm` (digit runs compare
 * numerically, everything else compares by code unit, so the result never
 * depends on the host's ICU data). This is the "clip natural order" the plan's
 * tie-breaks are defined on, and it makes the plan independent of the
 * filesystem's iteration order.
 *
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
function compareClipNaturalOrder(a, b) {
  const left = String(a ?? '');
  const right = String(b ?? '');
  const chunk = /\d+|\D+/g;
  const leftParts = left.match(chunk) ?? [];
  const rightParts = right.match(chunk) ?? [];
  const shared = Math.min(leftParts.length, rightParts.length);
  for (let index = 0; index < shared; index += 1) {
    const x = leftParts[index];
    const y = rightParts[index];
    const xNumeric = /^\d+$/.test(x);
    const yNumeric = /^\d+$/.test(y);
    if (xNumeric && yNumeric) {
      const delta = Number(x) - Number(y);
      if (delta !== 0) return delta < 0 ? -1 : 1;
      continue;
    }
    if (x !== y) return x < y ? -1 : 1;
  }
  if (leftParts.length !== rightParts.length) {
    return leftParts.length < rightParts.length ? -1 : 1;
  }
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

/**
 * The maximal contiguous in-band runs of one capture, in **video** time.
 *
 * A run is the same primitive `longestWindowSeconds` measures — the same
 * cadence step and the same `1.5 × step` gap tolerance — but it keeps the
 * samples, so window edges can be nudged onto a local `smoothed` minimum and
 * growth can snap to real sample times instead of accumulating float drift.
 * Every sample in a run is in-band, so a window that stays inside its run can
 * never wander into another band.
 *
 * @param {IntensityArcCapture} capture
 * @param {IntensityArcBand} band
 * @param {number} sampleRateHz
 * @returns {Array<{ samples: Array<{ seconds: number, smoothed: number, nearMisses: number }>, durationSeconds: number }>}
 */
function captureBandRuns(capture, band, sampleRateHz) {
  const stepSeconds = 1 / sampleRateHz;
  const gapToleranceSeconds =
    runGapToleranceMs(capture?.samples ?? [], sampleRateHz) / 1000;
  const offsetMs = Number(capture?.offsetMs);
  const toVideoSeconds = (seriesMs) => {
    // Deliberately **unclamped**: a sample recorded before `capture_started`
    // maps to a negative video time, and that footage does not exist. Clamping
    // it to 0 (as `videoTimeMs` does) would pile those samples onto the first
    // frame and make a run look longer than the video really is.
    if (Number.isFinite(offsetMs)) return (seriesMs - offsetMs) / 1000;
    if (typeof capture?.videoTimeMs === 'function') {
      return capture.videoTimeMs(seriesMs) / 1000;
    }
    return seriesMs / 1000;
  };

  const samples = (Array.isArray(capture?.samples) ? capture.samples : [])
    .map((sample) => ({
      seriesMs: Number(sample?.t),
      intensity: Number(sample?.intensity),
      smoothed: Number.isFinite(Number(sample?.smoothed))
        ? Number(sample?.smoothed)
        : Number(sample?.intensity),
      nearMisses: sampleNearMisses(sample) ?? 0,
    }))
    .filter((sample) => Number.isFinite(sample.seriesMs))
    .sort((left, right) => left.seriesMs - right.seriesMs);

  /** @type {Array<{ samples: Array<{ seconds: number, smoothed: number, nearMisses: number }>, durationSeconds: number }>} */
  const runs = [];
  /** @type {Array<{ seconds: number, smoothed: number, nearMisses: number }>} */
  let current = [];

  const closeRun = () => {
    if (current.length === 0) return;
    const first = current[0].seconds;
    const last = current[current.length - 1].seconds;
    runs.push({ samples: current, durationSeconds: roundSeconds(last - first + stepSeconds) });
    current = [];
  };

  for (const sample of samples) {
    if (!bandContains(band, sample.intensity)) {
      closeRun();
      continue;
    }
    const seconds = toVideoSeconds(sample.seriesMs);
    if (seconds < 0) {
      // Recorded before the capture started: there is no footage for it, so it
      // can never be part of a window (the planner measures *video* time).
      closeRun();
      continue;
    }
    const previous = current[current.length - 1];
    if (previous !== undefined && seconds - previous.seconds > gapToleranceSeconds) {
      // A gap between samples means the band was not continuously present.
      closeRun();
    }
    current.push({ seconds, smoothed: sample.smoothed, nearMisses: sample.nearMisses });
  }
  closeRun();

  return runs;
}

/**
 * The sample-index intervals of `run` that no already-planned window occupies.
 *
 * A window occupies `[startIndex, endIndex]` inclusive, so a run that an
 * earlier band (or an earlier window of the same band) consumed is split into
 * the pieces that are still free — the mechanism that makes "no footage is
 * reused" structural rather than a post-hoc check.
 *
 * @param {{ samples: ReadonlyArray<{ seconds: number }> }} run
 * @param {ReadonlyArray<[number, number]>} consumed — inclusive index pairs.
 * @returns {Array<[number, number]>} inclusive, ascending, non-overlapping.
 */
function freeIndexPieces(run, consumed) {
  const last = run.samples.length - 1;
  /** @type {Array<[number, number]>} */
  const pieces = [];
  let cursor = 0;
  const sorted = [...consumed].sort((left, right) => left[0] - right[0]);
  for (const [startIndex, endIndex] of sorted) {
    if (endIndex < cursor) continue;
    if (startIndex > cursor && startIndex <= last) {
      pieces.push([cursor, Math.min(startIndex - 1, last)]);
    }
    cursor = Math.max(cursor, endIndex + 1);
    if (cursor > last) break;
  }
  if (cursor <= last) pieces.push([cursor, last]);
  return pieces;
}

/**
 * Picks the sample a cut should land on: the lowest `smoothed` value in range,
 * with ties resolved by distance to the original edge and then by the earlier
 * sample. A cut therefore lands on (at worst) a local `smoothed` minimum, never
 * mid-spike (parent item assumption 2).
 *
 * @param {ReadonlyArray<{ seconds: number, smoothed: number }>} samples
 * @param {ReadonlyArray<number>} indices
 * @param {number} originalSeconds
 * @returns {number} the chosen index.
 */
function pickSmoothedMinimum(samples, indices, originalSeconds) {
  let best = indices[0];
  for (const index of indices) {
    const candidate = samples[index];
    const incumbent = samples[best];
    if (candidate.smoothed < incumbent.smoothed - TIME_EPSILON) {
      best = index;
      continue;
    }
    if (Math.abs(candidate.smoothed - incumbent.smoothed) > TIME_EPSILON) continue;
    const candidateDistance = Math.abs(candidate.seconds - originalSeconds);
    const incumbentDistance = Math.abs(incumbent.seconds - originalSeconds);
    if (candidateDistance < incumbentDistance - TIME_EPSILON) {
      best = index;
      continue;
    }
    if (Math.abs(candidateDistance - incumbentDistance) <= TIME_EPSILON && index < best) {
      best = index;
    }
  }
  return best;
}

/**
 * Moves one window's edges onto local `smoothed` minima within
 * `config.edgeNudgeSeconds`, keeping the window inside its own run piece and no
 * shorter than `config.minWindowSeconds`.
 *
 * A window at the floor can still slide forward when its own run has room: the
 * forward start bound is derived from the furthest end the nudge may reach
 * (`maxEndIndex`), so the end can follow the start and the window stays at
 * least the floor long. This keeps the cut-placement guard meaningful for a
 * window whose target equals the floor (the `medium` / `medium+` bands).
 *
 * The nudge is bounded to the same contiguous in-band run, so it can never
 * overlap another window, leave the band, or change the window's source clip.
 *
 * @param {{
 *   run: { samples: ReadonlyArray<{ seconds: number, smoothed: number }> },
 *   pieceStartIndex: number,
 *   pieceEndIndex: number,
 *   startIndex: number,
 *   endIndex: number,
 * }} window
 * @param {IntensityArcConfig} config
 * @returns {{ startIndex: number, endIndex: number }}
 */
function nudgeWindowEdges(window, config) {
  const { samples } = window.run;
  const nudgeSamples = Math.max(
    0,
    Math.round(config.edgeNudgeSeconds * config.sampleRateHz),
  );
  const minSamples = Math.max(
    1,
    Math.round(config.minWindowSeconds * config.sampleRateHz),
  );

  let startIndex = window.startIndex;
  let endIndex = window.endIndex;

  const startCandidates = [];
  // The furthest end this nudge may reach; a forward start is only legal when
  // the end can follow it and still keep the window at least the floor long.
  const maxEndIndex = Math.min(endIndex + nudgeSamples, window.pieceEndIndex);
  const latestStart = Math.min(
    startIndex + nudgeSamples,
    maxEndIndex - (minSamples - 1),
  );
  for (
    let index = Math.max(window.pieceStartIndex, startIndex - nudgeSamples);
    index <= latestStart;
    index += 1
  ) {
    startCandidates.push(index);
  }
  if (startCandidates.length > 0) {
    startIndex = pickSmoothedMinimum(samples, startCandidates, samples[window.startIndex].seconds);
  }

  const endCandidates = [];
  const earliestEnd = Math.max(
    endIndex - nudgeSamples,
    startIndex + (minSamples - 1),
    window.pieceStartIndex,
  );
  const latestEnd = maxEndIndex;
  for (let index = earliestEnd; index <= latestEnd; index += 1) {
    endCandidates.push(index);
  }
  if (endCandidates.length > 0) {
    endIndex = pickSmoothedMinimum(samples, endCandidates, samples[window.endIndex].seconds);
  }

  return { startIndex, endIndex };
}

/**
 * The deterministic seeded strategy choice for one selection opportunity
 * (AH-0MX5BJWVE008B7W1 Q3): **A** (intensity band authoritative, near-miss
 * density biases/tie-breaks) or **C** (near-miss density decides inside the
 * band). A pure 32-bit hash of `(seed, opportunity)` — no RNG state, no clock —
 * so the same seed and opportunity always choose the same strategy and a
 * double run is byte-identical.
 *
 * @param {number} seed
 * @param {number} opportunity — zero-based window-selection index.
 * @returns {'A' | 'C'}
 */
export function selectionStrategy(seed, opportunity) {
  let x = (Math.trunc(seed) >>> 0) ^ Math.imul((opportunity + 1) >>> 0, 0x9e3779b1);
  x = Math.imul(x ^ (x >>> 16), 0x21f0aaad);
  x = Math.imul(x ^ (x >>> 15), 0x735a2d97);
  x = (x ^ (x >>> 15)) >>> 0;
  return (x & 1) === 1 ? 'C' : 'A';
}

/**
 * The near-miss density of one run slice: total near misses per second across
 * `[startIndex, endIndex]` inclusive (0 when the slice has no duration).
 *
 * @param {{ samples: ReadonlyArray<{ seconds: number, nearMisses?: number }> }} run
 * @param {number} startIndex
 * @param {number} endIndex
 * @param {number} stepSeconds
 * @returns {number}
 */
function sliceNearMissDensity(run, startIndex, endIndex, stepSeconds) {
  let total = 0;
  for (let index = startIndex; index <= endIndex; index += 1) {
    total += run.samples[index].nearMisses ?? 0;
  }
  const spanSeconds =
    run.samples[endIndex].seconds - run.samples[startIndex].seconds + stepSeconds;
  return spanSeconds > 0 ? total / spanSeconds : 0;
}

/**
 * The start index of the densest `takeSamples`-length slice inside
 * `[pieceStartIndex, pieceEndIndex]` (ties resolve to the earliest). Strategy
 * **C** uses this so near-miss density decides where the cut lands inside the
 * intensity band (AH-0MX5BJWVE008B7W1).
 *
 * @param {{ samples: ReadonlyArray<{ nearMisses?: number }> }} run
 * @param {number} pieceStartIndex
 * @param {number} pieceEndIndex
 * @param {number} takeSamples
 * @returns {number}
 */
function densestStartIndex(run, pieceStartIndex, pieceEndIndex, takeSamples) {
  const available = pieceEndIndex - pieceStartIndex + 1;
  const take = Math.min(Math.max(1, takeSamples), available);
  if (take >= available) return pieceStartIndex;

  let bestSum = 0;
  for (let index = pieceStartIndex; index < pieceStartIndex + take; index += 1) {
    bestSum += run.samples[index].nearMisses ?? 0;
  }
  let bestStart = pieceStartIndex;
  let windowSum = bestSum;
  for (
    let start = pieceStartIndex + 1;
    start + take - 1 <= pieceEndIndex;
    start += 1
  ) {
    windowSum -= run.samples[start - 1].nearMisses ?? 0;
    windowSum += run.samples[start + take - 1].nearMisses ?? 0;
    if (windowSum > bestSum + TIME_EPSILON) {
      bestSum = windowSum;
      bestStart = start;
    }
  }
  return bestStart;
}

/**
 * Selects the footage windows for **one** band, applying the per-selection A/C
 * strategy choice (AH-0MX5BJWVE008B7W1).
 *
 * At each window-selection opportunity a seeded bit chooses:
 *
 * - **A** — the intensity band is authoritative: take the longest free piece
 *   first (fewest windows), using near-miss density only to bias/tie-break;
 * - **C** — near-miss density decides inside the band: pick the piece whose
 *   best `takeSamples` slice is densest, and cut that densest slice.
 *
 * Runs come from every capture in the corpus (pooling), in clip natural order,
 * and whatever a window occupies is recorded in `consumedByKey`, so no later
 * band can reuse that footage. When the free footage cannot reach the target
 * the band is reported as a **shortfall** with the required seconds and the
 * longest single window any capture offers — computed from this real selection
 * pass, never an estimate.
 *
 * @param {IntensityArcBand} band
 * @param {ReadonlyArray<{ key: string, capture: IntensityArcCapture }>} orderedCorpus
 * @param {Map<string, Array<[number, number]>>} consumedByKey — inclusive index pairs per capture key.
 * @param {IntensityArcConfig} config
 * @param {{ opportunity: number }} selectionState — shared, mutable strategy counter.
 * @returns {{ windows: Array<any>, shortfall: BandAvailability | null }}
 */
function selectBandWindows(band, orderedCorpus, consumedByKey, config, selectionState) {
  const stepSeconds = 1 / config.sampleRateHz;
  const minSamples = Math.max(1, Math.round(config.minWindowSeconds * config.sampleRateHz));

  /** @type {Array<{ key: string, capture: IntensityArcCapture, run: any, pieceStartIndex: number, pieceEndIndex: number, durationSeconds: number }>} */
  const candidates = [];
  let longestAvailableSeconds = 0;

  for (const entry of orderedCorpus) {
    const runs = captureBandRuns(entry.capture, band, config.sampleRateHz);
    for (const run of runs) {
      longestAvailableSeconds = Math.max(longestAvailableSeconds, run.durationSeconds);
      // Sample indices are run-local, so consumption is tracked per
      // (capture, band) — the only scope in which a run can be split.
      const consumed = consumedByKey.get(`${entry.key}|${band.name}`) ?? [];
      for (const [pieceStartIndex, pieceEndIndex] of freeIndexPieces(run, consumed)) {
        const durationSeconds = roundSeconds(
          run.samples[pieceEndIndex].seconds - run.samples[pieceStartIndex].seconds + stepSeconds,
        );
        if (durationSeconds + TIME_EPSILON < config.minWindowSeconds) continue;
        candidates.push({
          key: entry.key,
          capture: entry.capture,
          run,
          pieceStartIndex,
          pieceEndIndex,
          durationSeconds,
        });
      }
    }
  }

  const totalAvailableSeconds = candidates.reduce(
    (total, candidate) => total + candidate.durationSeconds,
    0,
  );
  const shortfall = {
    band: band.name,
    requiredSeconds: band.targetSeconds,
    longestAvailableSeconds,
    satisfiable: false,
  };
  if (totalAvailableSeconds + TIME_EPSILON < band.targetSeconds) {
    return { windows: [], shortfall };
  }

  // Candidate order in the build (clip natural order) is the deterministic
  // final tie-breaker.
  /** @type {Array<{ candidate: any, order: number }>} */
  const remainingCandidates = candidates.map((candidate, order) => ({ candidate, order }));

  /** @type {Array<any>} */
  const windows = [];
  let remainingSeconds = band.targetSeconds;
  while (remainingSeconds > TIME_EPSILON && remainingCandidates.length > 0) {
    const opportunity = selectionState.opportunity;
    selectionState.opportunity += 1;
    const strategy = selectionStrategy(config.seed, opportunity);

    const wantedSamples = Math.max(1, Math.round(remainingSeconds * config.sampleRateHz));
    const annotated = remainingCandidates.map((entry) => {
      const candidate = entry.candidate;
      const availableSamples = candidate.pieceEndIndex - candidate.pieceStartIndex + 1;
      let takeSamples = Math.min(availableSamples, wantedSamples);
      if (takeSamples < minSamples) {
        // A short remainder cannot stand alone: over-deliver to the minimum
        // window length from this piece instead of emitting a stub window.
        takeSamples = Math.min(availableSamples, minSamples);
      }
      // Strategy C cuts the densest slice; A cuts from the piece start.
      const startIndex =
        strategy === 'C'
          ? densestStartIndex(candidate.run, candidate.pieceStartIndex, candidate.pieceEndIndex, takeSamples)
          : candidate.pieceStartIndex;
      const endIndex = startIndex + takeSamples - 1;
      const density = sliceNearMissDensity(candidate.run, startIndex, endIndex, stepSeconds);
      const durationSeconds = roundSeconds(
        candidate.run.samples[endIndex].seconds - candidate.run.samples[startIndex].seconds + stepSeconds,
      );
      return { entry, candidate, startIndex, endIndex, density, durationSeconds };
    });

    annotated.sort((left, right) => {
      if (strategy === 'C') {
        const densityDelta = right.density - left.density;
        if (Math.abs(densityDelta) > TIME_EPSILON) return densityDelta;
      }
      const durationDelta = right.durationSeconds - left.durationSeconds;
      if (Math.abs(durationDelta) > TIME_EPSILON) return durationDelta;
      if (strategy === 'A') {
        const densityDelta = right.density - left.density;
        if (Math.abs(densityDelta) > TIME_EPSILON) return densityDelta;
      }
      return left.entry.order - right.entry.order;
    });

    const chosen = annotated[0];
    const chosenIndex = remainingCandidates.findIndex(
      (entry) => entry.order === chosen.entry.order,
    );
    if (chosenIndex >= 0) remainingCandidates.splice(chosenIndex, 1);

    windows.push({
      band: band.name,
      key: chosen.candidate.key,
      capture: chosen.candidate.capture,
      run: chosen.candidate.run,
      pieceStartIndex: chosen.candidate.pieceStartIndex,
      pieceEndIndex: chosen.candidate.pieceEndIndex,
      startIndex: chosen.startIndex,
      endIndex: chosen.endIndex,
      strategy,
    });
    remainingSeconds -= chosen.durationSeconds;
    const consumedKey = `${chosen.candidate.key}|${band.name}`;
    const consumed = consumedByKey.get(consumedKey) ?? [];
    consumed.push([chosen.startIndex, chosen.endIndex]);
    consumedByKey.set(consumedKey, consumed);
  }

  if (remainingSeconds > TIME_EPSILON) {
    // Defensive: the feasibility check above guarantees this cannot happen, so
    // a residual means the selection pass and the availability sum disagree.
    return { windows: [], shortfall };
  }
  return { windows, shortfall: null };
}

/** One window's footage length, in seconds, from its sample indices. */
function windowDurationSeconds(window, stepSeconds) {
  return (
    window.run.samples[window.endIndex].seconds -
    window.run.samples[window.startIndex].seconds +
    stepSeconds
  );
}

/**
 * The footage extent of a capture: the video time of its last series sample.
 *
 * This is the only media extent known offline — the promo never probes the
 * clip — so the `.otio` writer declares it as the media reference's
 * `available_range` (AH-0MX6DN1KH003XTW6). Series times are joined through the
 * capture's own offset, **unclamped** exactly as the run builder does, so the
 * extent describes real footage and never the window cut from it.
 *
 * @param {IntensityArcCapture} capture
 * @returns {number} whole seconds on the capture's video timeline.
 */
function captureFootageSeconds(capture) {
  const offsetMs = Number(capture?.offsetMs);
  const toVideoSeconds = (seriesMs) => {
    if (Number.isFinite(offsetMs)) return (seriesMs - offsetMs) / 1000;
    if (typeof capture?.videoTimeMs === 'function') return capture.videoTimeMs(seriesMs) / 1000;
    return seriesMs / 1000;
  };
  let extent = 0;
  for (const sample of Array.isArray(capture?.samples) ? capture.samples : []) {
    const seriesMs = Number(sample?.t);
    if (!Number.isFinite(seriesMs)) continue;
    extent = Math.max(extent, toVideoSeconds(seriesMs));
  }
  return roundSeconds(extent);
}

/**
 * Grows one window by up to `amountSeconds` of extra footage, **end edge
 * first**, staying inside its own run piece (so it can never overlap another
 * window or leave the band).
 *
 * @returns {number} the footage actually added, in seconds.
 */
function growWindowBy(window, amountSeconds, sampleRateHz) {
  const stepSeconds = 1 / sampleRateHz;
  let remaining = amountSeconds;
  let grew = 0;

  const endRoomSamples = window.pieceEndIndex - window.endIndex;
  if (endRoomSamples > 0 && remaining > TIME_EPSILON) {
    const takeSamples = Math.min(
      endRoomSamples,
      Math.max(0, Math.floor((remaining + TIME_EPSILON) / stepSeconds)),
    );
    if (takeSamples > 0) {
      const before = window.run.samples[window.endIndex].seconds;
      window.endIndex += takeSamples;
      const added = window.run.samples[window.endIndex].seconds - before;
      grew += added;
      remaining -= added;
    }
  }

  const startRoomSamples = window.startIndex - window.pieceStartIndex;
  if (startRoomSamples > 0 && remaining > TIME_EPSILON) {
    const takeSamples = Math.min(
      startRoomSamples,
      Math.max(0, Math.floor((remaining + TIME_EPSILON) / stepSeconds)),
    );
    if (takeSamples > 0) {
      const before = window.run.samples[window.startIndex].seconds;
      window.startIndex -= takeSamples;
      const added = before - window.run.samples[window.startIndex].seconds;
      grew += added;
      remaining -= added;
    }
  }

  return grew;
}

/**
 * Rounds a seconds value **up** to the nearest whole sample step.
 *
 * The planner can only grow windows in whole samples, so a compensation demand
 * that is not a whole number of steps must be absorbed by rounding the demand
 * up — never by delivering a shorter arc (AH-0MWXJKONT0059CT6).  The epsilon
 * matters: an on-grid total such as 3 × 0.4 s evaluates to `1.2000000000000002`,
 * whose quotient would otherwise round up to 13 samples; subtracting the
 * module's time epsilon snaps it back to 12 while a genuine sub-step residual
 * still rounds up.
 *
 * @param {number} seconds
 * @param {number} stepSeconds
 * @returns {number} the smallest whole number of sample steps that covers
 *   `seconds`.
 */
function roundUpToSampleGrid(seconds, stepSeconds) {
  const samples = Math.ceil((seconds - TIME_EPSILON) / stepSeconds);
  return Math.max(seconds, samples * stepSeconds);
}

/**
 * Distributes the inter-window fade overlap across the planned windows so the
 * **rendered** timeline delivers the arc's targets.
 *
 * `vidc` cross-fades consecutive clips, so `n` windows render
 * `Σ durations − (n − 1) × fadeSeconds` seconds (parent item assumption 3).
 * The planner therefore adds *at least* `(n − 1) × fadeSeconds` of footage:
 * the compensation demand is quantised up to the nearest whole sample step
 * (derived from `config.sampleRateHz`), so a fade whose total overlap is off
 * the sample grid is rounded up to the next step — the planner never delivers
 * a quieter (shorter) arc.  The extra footage is shared evenly, in arc order,
 * by growing each window into the slack of its own contiguous in-band run
 * (end edge first).
 *
 * @returns {number} the extra footage the plan could not accommodate (0 when
 *   the compensation was applied in full).
 */
function compensateFadeOverlap(windows, config) {
  const extraSeconds = Math.max(0, (windows.length - 1) * config.fadeSeconds);
  if (extraSeconds <= TIME_EPSILON) return 0;

  const stepSeconds = 1 / config.sampleRateHz;
  // Quantise the demand up to the sample grid so the loop never drops a
  // sub-step remainder (AH-0MWXJKONT0059CT6).  The planner can only absorb
  // whole sample steps, so any fractional remainder must be absorbed by
  // rounding the *demand* up — never by delivering less than the target arc.
  const roundedCompensation = roundUpToSampleGrid(extraSeconds, stepSeconds);
  let remaining = roundedCompensation;
  // One sample per window per pass, so the extra footage is shared evenly in
  // arc order (an uneven remainder lands on the earlier bands). The pass bound
  // is the sample count needed plus a window's worth of no-progress passes.
  const maxPasses = Math.ceil(roundedCompensation / stepSeconds) + windows.length + 8;
  let passes = 0;
  while (remaining > TIME_EPSILON && passes < maxPasses) {
    passes += 1;
    let progressed = false;
    for (const window of windows) {
      if (remaining <= TIME_EPSILON) break;
      const added = growWindowBy(
        window,
        Math.min(remaining, stepSeconds),
        config.sampleRateHz,
      );
      if (added > TIME_EPSILON) {
        remaining -= added;
        progressed = true;
      }
    }
    if (!progressed) break;
  }
  return remaining > TIME_EPSILON ? remaining : 0;
}

/** The arc's rendered total, in seconds: the sum of every band target. */
function planTargetSeconds(config) {
  return config.bands.reduce((total, band) => total + band.targetSeconds, 0);
}

/**
 * Rounds a seconds value to microseconds.
 *
 * Sample-grid arithmetic accumulates binary rounding (`10.299999999999999`).
 * Six decimals is far below a video frame (33.3 ms at 30 fps) and keeps the
 * emitted plan, its metadata and the `.otio` numbers readable while staying
 * deterministic.
 */
function roundSeconds(value) {
  return Math.round(Number(value) * 1e6) / 1e6;
}

/** Round-trip formatting used only in shortfall messages. */
function formatSeconds(value) {
  return `${Number(value).toFixed(3)}s`;
}

/**
 * Plans the promo's intensity arc: the ordered, non-overlapping footage windows
 * that deliver **10 s high → 8 s medium → 8 s medium+ → 10 s very high** on the
 * rendered timeline.
 *
 * Selection rules (parent item AC3):
 *
 * - arc order comes from `config.bands` (high → medium → medium+ → very high);
 * - windows are never reused and never overlap inside one source clip —
 *   consumption is tracked per capture as inclusive sample-index intervals;
 * - each band uses the **fewest** windows that reach its target, every window
 *   at least `config.minWindowSeconds`;
 * - each selection opportunity applies a seeded **A/C** strategy
 *   (AH-0MX5BJWVE008B7W1 Q3): **A** takes the longest free run first and uses
 *   near-miss density only to bias/tie-break; **C** lets near-miss density
 *   decide, cutting the densest slice inside the band;
 * - footage is pooled across captures, but one window always comes from one
 *   capture (an `.otio` `source_range` is per clip);
 * - window edges are nudged to local `smoothed` minima within
 *   `config.edgeNudgeSeconds`;
 * - the fade overlap is compensated so the rendered total reaches the arc's
 *   36 s, not 36 s minus the overlaps; the compensation is quantised **up**
 *   to the sample grid, so an off-grid fade total renders within one sample
 *   step of the target rather than below it (AH-0MWXJKONT0059CT6);
 * - ties resolve by clip natural order, then earliest `t`, so the plan is
 *   reproducible byte-for-byte from the same inputs.
 *
 * A band that cannot be filled throws {@link IntensityArcShortfallError} naming
 * the band, the required seconds and the longest window available — never a
 * silently shorter arc.
 *
 * @param {ReadonlyArray<IntensityArcCapture>} captures — the ingest corpus.
 * @param {IntensityArcConfig} [config]
 * @returns {IntensityArcPlanWindow[]} windows in arc order, each with its in
 *   point (`inSeconds` / `videoTimeSeconds`, seconds on the source clip's video
 *   timeline) and its duration (`durationSeconds`).
 * @throws {IntensityArcShortfallError}
 */
export function planIntensityArc(captures, config = DEFAULT_INTENSITY_ARC_CONFIG) {
  const orderedCorpus = (Array.isArray(captures) ? captures : [])
    .map((capture, index) => ({
      key: `${capture?.stem ?? capture?.clip ?? ''}#${index}`,
      capture,
      index,
      clip: String(capture?.clip ?? capture?.stem ?? ''),
    }))
    .sort((left, right) => {
      const byName = compareClipNaturalOrder(left.clip, right.clip);
      return byName !== 0 ? byName : left.index - right.index;
    });

  /** @type {Map<string, Array<[number, number]>>} */
  const consumedByKey = new Map();
  /** @type {Array<any>} */
  const chosen = [];
  /** @type {BandAvailability[]} */
  const shortfalls = [];
  // One shared, increasing counter across every band, so the seeded A/C choice
  // is defined per window-selection opportunity in arc order
  // (AH-0MX5BJWVE008B7W1 Q3).
  /** @type {{ opportunity: number }} */
  const selectionState = { opportunity: 0 };

  for (const band of config.bands) {
    const selection = selectBandWindows(
      band,
      orderedCorpus,
      consumedByKey,
      config,
      selectionState,
    );
    if (selection.shortfall !== null) {
      shortfalls.push(selection.shortfall);
      continue;
    }
    chosen.push(...selection.windows);
  }

  if (shortfalls.length > 0) {
    const detail = shortfalls
      .map(
        (entry) =>
          `${entry.band}: needs ${entry.requiredSeconds}s, longest available ${entry.longestAvailableSeconds}s`,
      )
      .join('; ');
    throw new IntensityArcShortfallError(
      `Intensity arc cannot be filled from the available footage — ${detail}. ` +
        'Re-capture footage with longer stretches of that band, pool more runs, or retune DEFAULT_INTENSITY_ARC_CONFIG (scripts/intensity-arc.mjs).',
      shortfalls,
    );
  }

  // Nudge every cut onto a local smoothed minimum before any compensation
  // growth: the nudge is inward-biased by the target window, and the fade
  // compensation pass below tops the plan back up to the arc length.
  const nudged = chosen.map((window) => ({
    ...window,
    ...nudgeWindowEdges(window, config),
  }));

  const uncompensated = compensateFadeOverlap(nudged, config);
  const stepSeconds = 1 / config.sampleRateHz;
  if (uncompensated > TIME_EPSILON) {
    const footageSeconds = nudged.reduce(
      (total, window) => total + windowDurationSeconds(window, stepSeconds),
      0,
    );
    // The demand was already rounded up to the sample grid inside
    // compensateFadeOverlap (AH-0MWXJKONT0059CT6), so any remainder here is a
    // genuine footage shortage — the windows simply cannot grow enough even
    // for the quantised demand.  Name the rounded demand and the step so the
    // diagnosis points at the planner's quantisation, not at the footage.
    const rawCompensation = Math.max(0, (nudged.length - 1) * config.fadeSeconds);
    const roundedCompensation = roundUpToSampleGrid(rawCompensation, stepSeconds);
    throw new IntensityArcShortfallError(
      `Intensity arc cannot deliver the ${planTargetSeconds(config)}s rendered arc: ` +
        `the selected windows leave only ${formatSeconds(footageSeconds)} of footage, ` +
        `which cannot absorb the sample-step-quantised fade compensation of ` +
        `${formatSeconds(roundedCompensation)} (rounded up to the ${config.sampleRateHz} Hz / ` +
        `${formatSeconds(stepSeconds)} sample grid). ` +
        'Re-capture longer runs of the arc bands, or lower DEFAULT_INTENSITY_ARC_CONFIG.fadeSeconds.',
      [],
    );
  }

  return nudged.map((window) => {
    const startSeconds = roundSeconds(window.run.samples[window.startIndex].seconds);
    return Object.freeze({
      band: /** @type {IntensityArcBandName} */ (window.band),
      sourceStem: String(window.capture?.stem ?? ''),
      // The renderable clip the window is cut from: the candidate when it is a
      // `.webm` (e.g. `<stem>.seekable.webm`, the duration-bearing remux), else
      // `<stem>.webm` (a bare-stem capture). AH-0MX0RJJJ7003C44O.
      sourceClip: /\.webm$/i.test(String(window.capture?.clip ?? ''))
        ? String(window.capture.clip)
        : `${String(window.capture?.stem ?? '')}.webm`,
      inSeconds: startSeconds,
      durationSeconds: roundSeconds(windowDurationSeconds(window, stepSeconds)),
      videoTimeSeconds: startSeconds,
      // The whole source clip's known extent, so the `.otio` writer can declare
      // the media's `available_range` without ever restating the window as the
      // whole media (AH-0MX6DN1KH003XTW6).
      sourceDurationSeconds: Math.max(
        roundSeconds(startSeconds + windowDurationSeconds(window, stepSeconds)),
        captureFootageSeconds(window.capture),
      ),
      // Which seeded strategy selected this window (A/C) — recorded so a
      // producer can audit the mix a promo applied (AH-0MX5BJWVE008B7W1 Q3).
      strategy: /** @type {'A' | 'C'} */ (window.strategy),
      // Near-miss density of the chosen slice (near misses per second), so the
      // metadata shows why strategy C preferred it.
      nearMissDensity: roundSeconds(
        sliceNearMissDensity(
          window.run,
          window.startIndex,
          window.endIndex,
          stepSeconds,
        ),
      ),
    });
  });
}

/**
 * Summarises a plan: delivered footage, the rendered total (footage minus the
 * inter-window fade overlaps) and the per-band delivered seconds.
 *
 * When the fade overlap is off the planner's sample grid the compensation is
 * rounded **up**, so `renderedSeconds` may exceed the arc target by less than
 * one sample step (AH-0MWXJKONT0059CT6).  `footageSeconds` and `fadeSeconds`
 * stay individually truthful — only the rounded-up compensation shows up as
 * extra footage.
 *
 * The planner's own totals, not a re-derivation: the CLI's `--dry-run` output
 * and the `.otio` metadata both quote this, so the numbers a producer reads are
 * the numbers the plan actually contains.
 *
 * @param {ReadonlyArray<IntensityArcPlanWindow>} plan
 * @param {IntensityArcConfig} [config]
 * @returns {IntensityArcPlanTotals}
 */
export function planTotals(plan, config = DEFAULT_INTENSITY_ARC_CONFIG) {
  const windows = Array.isArray(plan) ? plan : [];
  /** @type {Record<string, number>} */
  const byBand = {};
  for (const band of config.bands) byBand[band.name] = 0;
  let footageSeconds = 0;
  for (const window of windows) {
    const duration = Number(window?.durationSeconds) || 0;
    footageSeconds += duration;
    if (window?.band !== undefined) {
      byBand[window.band] = (byBand[window.band] ?? 0) + duration;
    }
  }
  const fadeSeconds = windows.length > 0 ? (windows.length - 1) * config.fadeSeconds : 0;
  return {
    windows: windows.length,
    footageSeconds,
    fadeSeconds,
    renderedSeconds: footageSeconds - fadeSeconds,
    byBand,
  };
}

/**
 * Per-band availability across the usable corpus: the target, the longest
 * contiguous window any single capture offers, and whether that window meets
 * the target.
 *
 * A window comes from one source clip (an `.otio` `source_range` is per clip),
 * so the longest available window for a band is the **maximum** contiguous run
 * across captures — not a sum, and never a window that straddles two clips.
 *
 * @param {ReadonlyArray<IntensityArcCapture>} captures
 * @param {IntensityArcConfig} [config]
 * @returns {BandAvailability[]}
 */
export function bandAvailability(
  captures,
  config = DEFAULT_INTENSITY_ARC_CONFIG,
) {
  const corpus = Array.isArray(captures) ? captures : [];
  return config.bands.map((band) => {
    let longestAvailableSeconds = 0;
    for (const capture of corpus) {
      const sampleRateHz = Number(capture?.sampleRateHz) || config.sampleRateHz;
      longestAvailableSeconds = Math.max(
        longestAvailableSeconds,
        longestWindowSeconds(band, capture?.samples ?? [], { sampleRateHz }),
      );
    }
    return {
      band: band.name,
      requiredSeconds: band.targetSeconds,
      longestAvailableSeconds,
      satisfiable: longestAvailableSeconds >= band.targetSeconds,
    };
  });
}

/**
 * Fails loudly when any band cannot be filled: the error names the band, the
 * required seconds and the longest window available for every shortfall, so
 * the run never delivers a silently shorter arc. Returns the full availability
 * table when every band is satisfiable.
 *
 * @param {ReadonlyArray<IntensityArcCapture>} captures
 * @param {IntensityArcConfig} [config]
 * @returns {BandAvailability[]}
 * @throws {IntensityArcShortfallError}
 */
export function assertArcBandsSatisfiable(
  captures,
  config = DEFAULT_INTENSITY_ARC_CONFIG,
) {
  const availability = bandAvailability(captures, config);
  const shortfalls = availability.filter((entry) => !entry.satisfiable);
  if (shortfalls.length === 0) return availability;

  const detail = shortfalls
    .map(
      (entry) =>
        `${entry.band}: needs ${entry.requiredSeconds}s, longest available ${entry.longestAvailableSeconds}s`,
    )
    .join('; ');
  throw new IntensityArcShortfallError(
    `Intensity arc cannot be filled from the available footage — ${detail}. ` +
      'Re-capture footage with longer stretches of that band, pool more runs, or retune DEFAULT_INTENSITY_ARC_CONFIG (scripts/intensity-arc.mjs).',
    shortfalls,
  );
}
