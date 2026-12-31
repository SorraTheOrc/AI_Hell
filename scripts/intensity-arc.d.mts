/**
 * Type declarations for the pure `scripts/intensity-arc.mjs` planner
 * primitives (AH-0MWPD4QRO007WMJ1). The implementation is plain ESM
 * JavaScript so the Node scripts run it without a TypeScript loader; these
 * declarations let the Vitest suite (and the follow-up planner slices) consume
 * it without `any` leaks.
 */

import type { CaptureJoinAnchor } from './capture-series.mjs';

/** The canonical arc band names, in the order the promo is cut. */
export type IntensityArcBandName = 'high' | 'medium' | 'medium+' | 'very high';

/**
 * One arc band: an inclusive `min`, an exclusive `max` (`null` for the
 * unbounded top band) and the footage target in seconds.
 */
export interface IntensityArcBand {
  name: IntensityArcBandName;
  min: number;
  /** Exclusive upper bound; `null` means unbounded (`I ≥ min`). */
  max: number | null;
  targetSeconds: number;
}

/**
 * The single intensity-arc config object. The arc is not user-selectable:
 * retune by editing `DEFAULT_INTENSITY_ARC_CONFIG`, never through a flag.
 */
export interface IntensityArcConfig {
  /** The four bands, in arc order (high → medium → medium+ → very high). */
  bands: readonly IntensityArcBand[];
  /** Minimum window length the planner may emit, in seconds. */
  minWindowSeconds: number;
  /** One dip-to-black fade side's length, in seconds (0.333 s). */
  fadeSeconds: number;
  /** The pure-black hold between a junction's two fades, in seconds (0.25 s). */
  holdSeconds: number;
  /** The recorded series cadence, in Hz. */
  sampleRateHz: number;
  /**
   * How far a window edge may move to land on a local `smoothed` minimum,
   * in seconds (0.25 s = 2.5 samples at 10 Hz).
   */
  edgeNudgeSeconds: number;
  /**
   * Seed for the deterministic per-selection A/C strategy choice
   * (AH-0MX5BJWVE008B7W1 Q3). Fixed default, overridable, recorded in the
   * `.otio` metadata.
   */
  seed: number;
}

/** One parsed series sample line (`docs/dev/action-intensity.md` §7.2). */
export interface IntensityArcSample {
  schemaVersion?: number;
  /** Milliseconds since run start (real time, from the tick's own clock). */
  t: number;
  /** Zero-based simulation tick the sample was current on. */
  tick: number;
  rawScore: number;
  intensity: number;
  smoothed: number;
  burstiness: number;
  breakdown: Record<string, number>;
  /** Near misses since the previous recorded sample (optional, additive). */
  nearMisses?: number;
  [field: string]: unknown;
}

/** The recorded series header (§7.2). */
export interface IntensityArcSeriesHeader {
  schemaVersion: number;
  runSeed: number | null;
  sampleRateHz: number;
  categories: string[];
  [field: string]: unknown;
}

/** A usable capture admitted to the planner corpus. */
export interface IntensityArcCapture {
  /** The candidate clip path/stem as supplied. */
  clip: string;
  /** The capture stem (the WebM basename without its extension). */
  stem: string;
  /** `<stem>.action.jsonl` basename used at ingest. */
  seriesFileName: string;
  /** `<stem>.capture.json` basename used at ingest. */
  anchorFileName: string;
  /** The parsed series header. */
  header: IntensityArcSeriesHeader;
  /** The series cadence the ingest used for run lengths, in Hz. */
  sampleRateHz: number;
  /** The usable series samples (finite `t` and `intensity`). */
  samples: IntensityArcSample[];
  /** The non-approximate join anchor. */
  anchor: CaptureJoinAnchor;
  /** `capture_started − run_startedAt`, in ms. */
  offsetMs: number;
  /** Map one of this capture's series times onto its video timeline. */
  videoTimeMs: (t: number) => number;
}

/** Why a candidate capture was skipped, and the names used to look for it. */
export interface IntensityArcSkippedCapture {
  clip: string;
  stem: string;
  seriesFileName: string;
  anchorFileName: string;
  reason:
    | 'missing-series'
    | 'malformed-series'
    | 'header-only'
    | 'sample-less'
    | 'missing-near-miss'
    | 'missing-anchor'
    | 'malformed-anchor'
    | 'approximate-anchor';
}

/** The ingest result: the usable corpus plus what was skipped and why. */
export interface IntensityArcCorpus {
  captures: IntensityArcCapture[];
  skipped: IntensityArcSkippedCapture[];
}

/**
 * One planned footage window: a contiguous in-band stretch of **one** capture.
 *
 * `inSeconds` and `videoTimeSeconds` are the same value under two names: the in
 * point in seconds on the source clip's video timeline (the series time joined
 * through the capture's anchor). The `.otio` writer emits it as
 * `source_range.start_time`; the CLI's `--dry-run` prints it next to the
 * window's duration.
 */
export interface IntensityArcPlanWindow {
  /** The band this window belongs to. */
  band: IntensityArcBandName;
  /** The capture stem the window is cut from (`.otio` `target_url` basename). */
  sourceStem: string;
  /**
   * The renderable source clip the window is cut from (e.g.
   * `<stem>.seekable.webm` — the seek-index remux `vidc` can bound — or
   * `<stem>.webm` when no derivative exists). Document-relative basename.
   */
  sourceClip: string;
  /** In point, in seconds on the source clip's video timeline. */
  inSeconds: number;
  /** Window length, in seconds. */
  durationSeconds: number;
  /** In point, in seconds on the source clip's video timeline (alias of `inSeconds`). */
  videoTimeSeconds: number;
  /** Which seeded strategy selected this window: A (intensity-led) or C (near-miss-led). */
  strategy: 'A' | 'C';
  /** Near-miss density of the chosen slice (near misses per second). */
  nearMissDensity: number;
  /**
   * The whole source clip's known footage extent, in seconds on its video
   * timeline: the video time of the capture's last series sample. The `.otio`
   * writer declares it as the media reference's `available_range`, so a window
   * is never mistaken for the whole media (AH-0MX6DN1KH003XTW6).
   */
  sourceDurationSeconds: number;
}

/** The planner's own totals for a plan (footage, junctions, rendered, per band). */
export interface IntensityArcPlanTotals {
  /** Number of windows in the plan. */
  windows: number;
  /** Summed window durations, in seconds. */
  footageSeconds: number;
  /** Total time spent in fades (both sides of every junction), in seconds. */
  fadeSeconds: number;
  /** Total pure-black hold across the junctions, in seconds. */
  holdSeconds: number;
  /** Total pure-black filler footage the document carries, in seconds. */
  fillerSeconds: number;
  /** What the rendered timeline delivers: `footageSeconds + holdSeconds`. */
  renderedSeconds: number;
  /** Delivered seconds per band, in arc order. */
  byBand: Record<string, number>;
}

/** One dip-to-black junction's structure, in seconds. */
export interface DipToBlackJunction {
  fadeSeconds: number;
  holdSeconds: number;
  fillerSeconds: number;
}

/** Per-band coverage: target, longest available window and satisfiability. */
export interface BandAvailability {
  band: IntensityArcBandName;
  requiredSeconds: number;
  longestAvailableSeconds: number;
  satisfiable: boolean;
}

/** Options for `loadIntensityCorpus`. */
export interface LoadIntensityCorpusOptions {
  /** Directory to resolve series/anchor filenames against. */
  dir?: string;
  /** Injectable reader (defaults to UTF-8 `node:fs`). */
  readFile?: (filePath: string) => string;
  /** Injectable warning sink (one line per skipped capture). */
  warn?: (message: string) => void;
  /** Fallback cadence when a header omits `sampleRateHz`. */
  sampleRateHz?: number;
}

/** Options for `longestWindowSeconds`. */
export interface LongestWindowOptions {
  /** Series cadence, in Hz (defaults to 10). */
  sampleRateHz?: number;
}

/** The canonical arc band order: high → medium → medium+ → very high. */
export const INTENSITY_ARC_BAND_ORDER: readonly IntensityArcBandName[];
/** The one and only definition of the promo intensity arc. */
export const DEFAULT_INTENSITY_ARC_CONFIG: IntensityArcConfig;

/** Thrown when the arc config is malformed. */
export class IntensityArcConfigError extends Error {}
/** Thrown when the series ingest cannot produce a usable corpus. */
export class IntensityArcIngestError extends Error {}
/** Thrown when one or more arc bands cannot be filled from the footage. */
export class IntensityArcShortfallError extends Error {
  shortfalls: BandAvailability[];
  constructor(message: string, shortfalls?: BandAvailability[]);
}

/** True when `intensity` is inside `band` (inclusive min, exclusive max). */
export function bandContains(
  band: Pick<IntensityArcBand, 'min' | 'max'>,
  intensity: number,
): boolean;

/** The near-miss count of one sample, or `undefined` when it has none. */
export function sampleNearMisses(sample: { nearMisses?: unknown }): number | undefined;

/** True when at least one sample carries a usable near-miss count. */
export function hasNearMissSamples(
  samples: ReadonlyArray<{ nearMisses?: unknown }>,
): boolean;

/** The deterministic seeded A/C strategy for one selection opportunity. */
export function selectionStrategy(seed: number, opportunity: number): 'A' | 'C';

/** Map series time to video time (`t − offsetMs`, clamped at 0). */
export function videoTimeMs(t: number, offsetMs: number): number;

/** Validate an arc config, throwing `IntensityArcConfigError` when malformed. */
export function validateIntensityArcConfig(config: unknown): IntensityArcConfig;

/** Split `.action.jsonl` text into its header and raw sample lines. */
export function parseActionIntensitySeries(text: string): {
  header: IntensityArcSeriesHeader;
  samples: IntensityArcSample[];
};

/** Load the usable captures for the arc, skipping unusable ones with one warning each. */
export function loadIntensityCorpus(
  candidates: ReadonlyArray<string>,
  options?: LoadIntensityCorpusOptions,
): IntensityArcCorpus;

/** Longest contiguous in-band window, in seconds. */
export function longestWindowSeconds(
  band: Pick<IntensityArcBand, 'min' | 'max'>,
  samples: ReadonlyArray<Pick<IntensityArcSample, 't' | 'intensity'>>,
  options?: LongestWindowOptions,
): number;

/** Per-band coverage across the corpus. */
export function bandAvailability(
  captures: ReadonlyArray<IntensityArcCapture>,
  config?: IntensityArcConfig,
): BandAvailability[];

/** Throw `IntensityArcShortfallError` when any band cannot be filled. */
export function assertArcBandsSatisfiable(
  captures: ReadonlyArray<IntensityArcCapture>,
  config?: IntensityArcConfig,
): BandAvailability[];

/**
 * Plan the arc: the ordered, non-overlapping windows delivering 8.4/8/8/10 s of
 * gameplay (retuned by AH-0MY69WT6J003XRCY), joined by dip-to-black transitions
 * (the holds extend the rendered timeline; there is no fade compensation).
 *
 * Throws `IntensityArcShortfallError` when a band cannot be filled.
 */
export function planIntensityArc(
  captures: ReadonlyArray<IntensityArcCapture>,
  config?: IntensityArcConfig,
): IntensityArcPlanWindow[];

/** One dip-to-black junction's structure, derived from the config. */
export function dipToBlackJunction(config?: IntensityArcConfig): DipToBlackJunction;

/**
 * The rendered timeline length of `footageSeconds` cut into `windowCount`
 * dip-to-black-joined windows: `footageSeconds + (windowCount − 1) × holdSeconds`.
 */
export function renderedTimelineSeconds(
  footageSeconds: number,
  windowCount: number,
  config?: IntensityArcConfig,
): number;

/** The planner's own totals for a plan. */
export function planTotals(
  plan: ReadonlyArray<IntensityArcPlanWindow>,
  config?: IntensityArcConfig,
): IntensityArcPlanTotals;
