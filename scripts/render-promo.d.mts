/**
 * Types for `scripts/render-promo.mjs` — the arc-planned `capture:promo` CLI
 * (AH-0MWPD4VV300828HE). The command has no arc flag: the intensity arc is its
 * only behaviour.
 */

import type {
  IntensityArcConfig,
  IntensityArcPlanTotals,
  IntensityArcPlanWindow,
  IntensityArcShortfallError,
  IntensityArcSkippedCapture,
  IntensityArcCapture,
} from './intensity-arc.mjs';
import type { OtioTimelineDocument } from './otio-write.mjs';

export const DEFAULT_CAPTURE_DIR: string;
export const DEFAULT_PROMO_PATTERN: string;
export const DEFAULT_FADE_DURATION: string;
export const DEFAULT_HOLD_DURATION: string;
/** The packaged pure-black filler asset's repository-relative path. */
export const BLACK_FILLER_ASSET_RELATIVE_PATH: string;
/** Default bound on runs the fill loop records before failing (AC3). */
export const DEFAULT_PROMO_MAX_RUNS: number;
/** Default wall-clock budget for the fill loop, in milliseconds. */
export const DEFAULT_PROMO_MAX_WALL_CLOCK_MS: number;
/**
 * The crafted promo scenarios the fill loop records, in catalogue order
 * (AH-0MX2I9R9I003RJZB). Derived from the capture-scenario registry.
 */
export const PROMO_FILL_SCENARIOS: readonly string[];
/**
 * Safety margin between a fill batch's post-signal capture tail and the
 * game's defeat-restart dwell, in milliseconds (AH-0MY7T2BC90075QP8).
 */
export const PROMO_FILL_SNAPSHOT_MARGIN_MS: number;
/**
 * Post-signal tail for every promo fill batch capture: `DEMO_GAME_OVER_DWELL_MS`
 * minus `PROMO_FILL_SNAPSHOT_MARGIN_MS` (3 000 ms at the shipped 5 000 ms
 * dwell), so the telemetry snapshot lands before the defeat restart resets the
 * page's telemetry buffer.
 */
export const PROMO_FILL_TAIL_MS: number;
/**
 * Capture argv for one fill batch run: the fill tail plus the scenario when
 * one is planned (AH-0MY7T2BC90075QP8).
 */
export function fillCaptureArgv(scenario: string | null): string[];
export const USAGE_TEXT: string;

/** The surviving option surface (discovery is this script's job now). */
export interface PromoOptions {
  dir: string;
  output: string | null;
  pattern: string | null;
  formats: string[];
  resolution: string | null;
  fps: string | null;
  fadeDuration: string;
  holdDuration: string;
  /** Fill loop: maximum gameplay runs to record before failing (AC3). */
  maxRuns: number;
  /** Fill loop: wall-clock budget in milliseconds (AC3). */
  maxWallClockMs: number;
  overwrite: boolean;
  dryRun: boolean;
  json: boolean;
  vidc: string;
  help: boolean;
}

export class UsageError extends Error {}

export interface SpawnResultLike {
  status?: number | null;
  error?: (Error & { code?: string }) | null;
  signal?: string | null;
}

export type SpawnSyncLike = (
  command: string,
  args?: readonly string[],
  options?: { stdio?: 'inherit' | 'pipe' | 'ignore' }
) => SpawnResultLike;

/** A minimal `readdirSync(..., { withFileTypes: true })` entry. */
export interface DirEntryLike {
  name: string;
  isFile?: () => boolean;
}

export type ReaddirSyncLike = (dir: string, options?: unknown) => DirEntryLike[];

/** Everything planned for one promo run, up to the render. */
export interface PlannedPromo {
  candidates: string[];
  captures: IntensityArcCapture[];
  skipped: IntensityArcSkippedCapture[];
  config: IntensityArcConfig;
  plan: IntensityArcPlanWindow[];
  totals: IntensityArcPlanTotals;
  document: OtioTimelineDocument;
  text: string;
}

export interface PlanPromoDeps {
  readdirSyncImpl?: ReaddirSyncLike;
  readFile?: (filePath: string) => string;
  warn?: (message: string) => void;
}

export interface PromoMainDeps extends FillDeps {
  writeFile?: (filePath: string, text: string) => void;
  makeDir?: (dir: string) => void;
  spawnSyncImpl?: SpawnSyncLike;
  /** Copies the pure-black filler next to the document (injected in tests). */
  copyBlackFiller?: (args: {
    dir: string;
    windowCount: number;
    config: object;
    rate: number;
  }) => { path: string | null; copied: boolean; error: string | null };
  stdout?: { write: (chunk: string) => boolean };
}

/** One unfillable band, exactly as the planner's shortfall entries carry it. */
export interface FillShortfall {
  band: string;
  requiredSeconds: number;
  longestAvailableSeconds: number;
  satisfiable?: boolean;
}

/** The evidence one batch of the fill loop records. */
export interface RecordRunsArgs {
  count: number;
  attempt: number;
  outputBase: string;
  /** Rotating catalogue index so consecutive batches record different scenarios. */
  scenarioOffset: number;
  shortfalls: FillShortfall[];
  options: PromoOptions;
}

/** Injectable seams for the fill loop (hermetic tests inject the planner and runner). */
export interface FillDeps extends PlanPromoDeps {
  plan?: (options: PromoOptions) => PlannedPromo;
  recordRuns?: (args: RecordRunsArgs) => Promise<unknown> | unknown;
  now?: () => number;
  exists?: (path: string) => boolean;
  stderr?: { write: (chunk: string) => boolean };
  /**
   * The promo catalogue the fill rotation walks; the rotation-aware
   * non-improving guard counts a full rotation of it before stopping
   * (AH-0MY8UJUFL004OCJB). Defaults to `PROMO_FILL_SCENARIOS`.
   */
  scenarios?: readonly string[];
}

/** The fill loop's outcome: fillable (render) or a dry-run shortfall report. */
export interface FillReport {
  status: 'filled' | 'dry-run-short';
  planned: PlannedPromo | null;
  attempts: number;
  runsRecorded: number;
  shortfalls: FillShortfall[];
  wouldRecordRuns: number;
}

export function parseArgs(argv?: readonly string[]): PromoOptions;
export function resolveArcConfig(options: PromoOptions): IntensityArcConfig;
export function resolveOutputPaths(options: PromoOptions): {
  mp4Path: string;
  otioPath: string;
};
/** Absolute path of the packaged pure-black filler. */
export function blackFillerAssetPath(): string;
/** Copies the packaged pure-black filler next to the document. */
export function copyBlackFiller(args: {
  dir: string;
  windowCount: number;
  config?: IntensityArcConfig;
  rate?: number;
  copyFile?: (source: string, destination: string) => void;
  exists?: (path: string) => boolean;
}): { path: string | null; copied: boolean; error: string | null };
export function buildVidcArgv(options: PromoOptions): string[];
export function discoverCandidates(
  dir: string,
  pattern?: string,
  deps?: { readdirSyncImpl?: ReaddirSyncLike },
): string[];
export function planPromo(options: PromoOptions, deps?: PlanPromoDeps): PlannedPromo;
export function formatArcPlan(
  planned: PlannedPromo,
  options: PromoOptions,
  vidcArgv: readonly string[],
): string;
export function runVidc(
  argv: readonly string[],
  deps?: {
    spawnSyncImpl?: SpawnSyncLike;
    platform?: string;
    env?: Record<string, string | undefined>;
    existsSyncImpl?: (path: string) => boolean;
  }
): { code: number; error: string | null };
export function uniqueCaptureOutputBase(
  outputBase: string,
  count?: number,
  deps?: {
    exists?: (path: string) => boolean;
    resolveOutputPaths?: (base: string, count: number) => string[];
  },
): string;
/**
 * The promo scenario each run in a fill batch should record, cycling
 * `scenarios` from `scenarioOffset`. An empty catalogue yields `null` entries
 * (the plain-demo fallback).
 */
export function planFillCaptures(
  count: number,
  scenarioOffset?: number,
  scenarios?: readonly string[],
): Array<string | null>;
export function formatShortfallProgress(
  shortfalls: readonly FillShortfall[],
  attempt: number,
): string;

/** One recorded clip's outcome as the fill loop observes it. */
export interface RecordedClipRecord {
  ok?: boolean;
  output?: string | null;
  scenario?: string | null;
  error?: string | null;
  partialPath?: string | null;
  salvageMessage?: string | null;
  [key: string]: unknown;
}

/**
 * Thrown when a fill-loop batch recorded no usable capture
 * (AH-0MXQ4DSHX002RCEZ): the arc was never the problem, so the message names the
 * capture failure and its salvage path and never advises retuning the arc.
 */
export class PromoCaptureFailureError extends Error {
  attempt: number | null;
  reason: string | null;
  partialPath: string | null;
  failures: RecordedClipRecord[];
  shortfalls: FillShortfall[];
  constructor(
    message: string,
    details?: {
      attempt?: number;
      reason?: string | null;
      partialPath?: string | null;
      failures?: RecordedClipRecord[];
      shortfalls?: FillShortfall[];
    },
  );
}

/**
 * Thrown when a batch reported usable footage but moved no short band
 * (AH-0MXQ4DSHX002RCEZ, AC2); a shortfall error, so `main` still prints the
 * per-band detail and spawns no render.
 */
export class PromoFillNoProgressError extends IntensityArcShortfallError {
  nonImproving: boolean;
  attempts: number;
  constructor(message: string, shortfalls?: FillShortfall[], attempts?: number);
}

/**
 * Classifies one recorded batch: `failed` (any clip `ok: false`), `usable`
 * (every clip reported success) or `unknown` (no per-clip outcome reported).
 */
export function classifyRecordedRuns(result: unknown): {
  outcome: 'failed' | 'usable' | 'unknown';
  failures: RecordedClipRecord[];
  usableCount: number;
};

/**
 * Verifies a recorded clip produced usable footage on disk; a clip present only
 * as `<stem>.partial.webm` is a failure carrying that salvage path.
 */
export function inspectRecordedClip(
  record: RecordedClipRecord | null | undefined,
  expectedPaths: readonly string[],
  deps?: { exists?: (path: string) => boolean },
): {
  ok: boolean;
  output: string | null;
  partialPath: string | null;
  error: string | null;
  salvageMessage: string | null;
};

/**
 * True when two shortfall lists describe the same arc: identical bands and
 * identical `longest available` seconds (the batch added no usable footage).
 */
export function shortfallsAreUnchanged(
  before: readonly FillShortfall[] | null,
  after: readonly FillShortfall[] | null,
): boolean;
/**
 * True when `error` means "no usable capture yet": a missing `--dir`
 * (`ENOENT`) or an `IntensityArcIngestError`. The fill loop records from that
 * state rather than exiting.
 */
export function isNoUsableCorpusError(error: unknown): boolean;
/**
 * The shortfall an empty/missing corpus presents — every band short by its full
 * target — derived from the planner so it cannot drift from its own message.
 */
export function emptyCorpusShortfall(options: PromoOptions): IntensityArcShortfallError;
export function fillIntensityArc(
  options: PromoOptions,
  deps?: FillDeps,
): Promise<FillReport>;
export function formatFillDryRun(
  report: FillReport,
  options: PromoOptions,
  vidcArgv: readonly string[],
): string;
export function main(argv?: readonly string[], deps?: PromoMainDeps): Promise<number>;
