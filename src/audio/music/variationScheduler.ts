/**
 * Seeded deterministic variation scheduler (AH-0MY90LSBP002PSVZ; parent
 * AH-0MY8V8FZ7008YN1G).
 *
 * Pure module: turns the live battle signals into a bar-indexed arrangement
 * timeline for the audio variation layer. It consumes, per bar, the §4 mix
 * state, the §6.3 combat parameters (`enemyDensity`, `waveProgress`,
 * `livesRemaining` — see `src/scenes/core/musicParameters.ts`) and a live
 * action-intensity sample (`src/scenes/core/actionIntensity.ts`), plus the
 * caller's `seed` and the shared beat clock (`bpm`/`anchorMs`). It reads
 * nothing else: no audio graph, no DOM, no wall-clock time and no ambient
 * randomness — every stochastic choice comes from the seeded deterministic
 * PRNG in this module, so a captured run replays the same arrangement.
 *
 * Each bar's arrangement decides:
 *
 * - **layer gain trims** — every active layer's target dB is the §4 `levelDb`
 *   ceiling trimmed down by a seeded 1 dB-step amount; the trim range widens
 *   as the drive drops (so the mix thins when calm and sits at the ceiling
 *   when busy);
 * - **layer activation** — non-core layers (everything except the bass
 *   foundation) can be dropped; the drop chance rises as the drive drops;
 * - **percussion density tier** — `sparse`/`dense`, bound to the baked
 *   `PERCUSSION_DENSITY_STEMS` (`music/combat/perc-sparse` / `perc-dense`);
 * - **arpeggio note-rate tier** — `slow` (8ths)/`fast` (16ths), bound to the
 *   baked `ARPEGGIO_RATE_STEMS` (`music/combat/arp-slow` / `arp-fast`);
 * - **phrase rests / recombination** — a full-bar rest (every layer muted)
 *   at least once per `REST_CYCLE_BARS` (four 4-bar phrases), placed at a
 *   seeded bar, and a fresh seeded layer/trim combination on every bar.
 *
 * The tier thresholds are a pure monotone function of the **drive** — a
 * clamped blend of the intensity sample and the §6.3 parameters dominated by
 * `EnemyDensity` (the §6.3 mapping that drives percussion density and
 * arpeggio note rate) — so a low→high intensity ramp raises both tiers
 * monotonically. The seed never touches the tiers; it shapes the trims,
 * activation, rest placement and recombination.
 *
 * ## Invariants
 *
 * Every bar commits on a bar boundary of the shared beat clock
 * (`anchorMs + barIndex * barPeriodMs(bpm)`), starting from the pre-session
 * `AMBIENT` mix state, and the emitted `decisions` satisfy the invariant
 * harness in `variationInvariants.ts`:
 *
 * - **legal stems** — only stems legal for the committed mix state are
 *   activated or targeted;
 * - **gain ceilings** — every target is at or below the state's §4 `levelDb`
 *   ceiling (trims only ever go down);
 * - **4-bar ENGAGED hold** — an `ESCALATION → ENGAGED` transition sets the
 *   `ENGAGED_HOLD_BARS`-bar hold; bar arrangements are frozen (no decision
 *   fires, and a state change requested inside the hold is deferred to the
 *   hold's end) until the hold elapses.
 *
 * ## Anti-repetition
 *
 * Two equal windows of length L ≥ 2 imply two equal windows of length 2, so
 * the scheduler guarantees every adjacent-bar pair of arrangement signatures
 * is unique across the timeline; that keeps every repeated window of any
 * length ≥ 2 out of a long session. Frozen hold bars are exempt by design
 * (invariant 4 requires the arrangement to hold), so uniqueness is enforced
 * over the decision-bearing bars that follow it.
 *
 * @module audio/music/variationScheduler
 */

import {
  MUSIC_STATES,
  type MusicStateName,
  type MusicStemId,
} from './contract';
import { layerTargetDb } from './mixing';
import { ENGAGED_HOLD_BARS, barPeriodMs } from './musicStateMachine';
import {
  ARPEGGIO_RATE_STEMS,
  PERCUSSION_DENSITY_STEMS,
} from './stemManifest';
import {
  type ArrangementTimeline,
  type VariationDecision,
} from './variationInvariants';

// ---------------------------------------------------------------------------
// Tunables (documented defaults; calibration can revisit them)
// ---------------------------------------------------------------------------

/** Drive at/above which the percussion density tier is `dense`. */
export const PERC_DENSE_THRESHOLD = 0.4;

/** Drive at/above which the arpeggio note-rate tier is `fast` (16ths). */
export const ARP_FAST_THRESHOLD = 0.6;

/** Trim range (dB, 1 dB steps) kept even at full drive so bars stay distinct. */
export const MIN_LAYER_TRIM_RANGE_DB = 1;

/** Trim range (dB) available at zero drive (quietest arrangement). */
export const MAX_LAYER_TRIM_RANGE_DB = 6;

/** Minimum per-layer drop chance at full drive (keeps activation varied). */
export const MIN_LAYER_DROP_CHANCE = 0.04;

/** Maximum per-layer drop chance at zero drive. */
export const MAX_LAYER_DROP_CHANCE = 0.33;

/** Bars in one phrase. */
export const PHRASE_BARS = 4;

/** Bars in one rest cycle: one guaranteed phrase rest per cycle. */
export const REST_CYCLE_BARS = 4 * PHRASE_BARS;

/** A seeded phrase rest is skipped when the drive is at/above this. */
export const PHRASE_REST_MAX_DRIVE = 0.85;

/** The bass foundation is never dropped (only a full-bar rest mutes it). */
const CORE_LAYER: MusicStemId = 'bass';

/** Candidate redraws before a bar's pair-uniqueness attempt fails loudly. */
const MAX_CANDIDATE_ATTEMPTS = 64;

/** Derived-seed retries before the scheduler fails loudly. */
const MAX_SEED_ATTEMPTS = 8;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** The §6.3 combat parameters the scheduler reads (structural match with `CombatMusicParameters`). */
export interface VariationParameters {
  readonly enemyDensity: number;
  readonly waveProgress: number;
  readonly livesRemaining: number;
}

/** The live intensity reading (structural match with `ActionIntensitySample`). */
export interface VariationIntensitySample {
  readonly intensity: number;
}

/** One bar of live input: the sounding mix state, §6.3 parameters and intensity. */
export interface VariationBarInput {
  readonly state: MusicStateName;
  readonly parameters: VariationParameters;
  /** An intensity sample (its `intensity` field) or a bare intensity scalar. */
  readonly intensity: VariationIntensitySample | number;
}

/** Input to {@link buildVariationSchedule}. */
export interface VariationScheduleInput {
  /** The deterministic seed; the same seed + inputs always replay the same timeline. */
  readonly seed: number;
  /** Shared beat clock tempo in BPM. */
  readonly bpm: number;
  /** Beat-clock grid anchor in ms (default 0). */
  readonly anchorMs?: number;
  /** One live sample per bar, in bar order. */
  readonly bars: readonly VariationBarInput[];
}

/** Percussion density tier (§6.3 `EnemyDensity` → noise-percussion density). */
export type PercussionDensityTier = 'sparse' | 'dense';

/** Arpeggio note-rate tier (§6.3 `EnemyDensity` → arpeggio note rate). */
export type ArpeggioRateTier = 'slow' | 'fast';

/** Bar-boundary arrangement for one bar. */
export interface ArrangementBar {
  readonly barIndex: number;
  /** Bar-boundary time (ms) of the shared beat clock. */
  readonly atMs: number;
  /** The committed mix state sounding in this bar. */
  readonly state: MusicStateName;
  /** Percussion density tier, or null when percussion is not legal in the state. */
  readonly percussionTier: PercussionDensityTier | null;
  /** Arpeggio note-rate tier, or null when arpeggio is not legal in the state. */
  readonly arpeggioTier: ArpeggioRateTier | null;
  /** The baked variation stems the tiers bind to (stem-manifest ids). */
  readonly variationStemIds: {
    readonly percussion: string | null;
    readonly arpeggio: string | null;
  };
  /** True for a full-bar rest (all layers muted for the bar). */
  readonly phraseRest: boolean;
  /** True while the bar is frozen by the 4-bar ENGAGED hold (no decision fires). */
  readonly held: boolean;
  /** Active layers, in the §4 state table's stem order. */
  readonly activeLayers: readonly MusicStemId[];
  /** Absolute gain target (dB) per active layer, at or below the §4 ceiling. */
  readonly layerTargetsDb: Readonly<Partial<Record<MusicStemId, number>>>;
}

/** The scheduler output: bar-indexed arrangements plus the harness timeline. */
export interface VariationSchedule {
  /** The effective (normalised) seed the timeline was built from. */
  readonly seed: number;
  readonly bpm: number;
  readonly anchorMs: number;
  readonly bars: readonly ArrangementBar[];
  /** Bar-boundary decisions for the `variationInvariants` harness. */
  readonly decisions: ArrangementTimeline;
}

/** A small deterministic PRNG (mulberry32) seeded from a number. */
export interface SeededRng {
  /** Uniform float in `[0, 1)`. */
  next(): number;
  /** Uniform integer in `[0, bound)`. */
  int(bound: number): number;
}

// ---------------------------------------------------------------------------
// Deterministic primitives
// ---------------------------------------------------------------------------

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function normaliseSeed(seed: number): number {
  if (!Number.isFinite(seed)) return 0;
  return Math.trunc(seed) >>> 0;
}

/** Deterministically derives a retry seed from the caller's seed and attempt. */
function deriveSeed(seed: number, attempt: number): number {
  let hash = (normaliseSeed(seed) ^ Math.imul(attempt + 1, 0x9e3779b1)) >>> 0;
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b) >>> 0;
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35) >>> 0;
  return (hash ^ (hash >>> 16)) >>> 0;
}

/** Creates the seeded deterministic PRNG (mulberry32). */
export function createSeededRng(seed: number): SeededRng {
  let state = normaliseSeed(seed);
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t = (t + Math.imul(t ^ (t >>> 7), t | 61)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (bound: number): number => {
    const size =
      Number.isFinite(bound) && bound >= 1 ? Math.floor(bound) : 1;
    return Math.min(size - 1, Math.floor(next() * size));
  };
  return { next, int };
}

// ---------------------------------------------------------------------------
// Drive and tiers
// ---------------------------------------------------------------------------

/**
 * The clamped variation drive in `[0, 1]`: a blend of the live intensity
 * sample and the §6.3 parameters, dominated by `EnemyDensity` (the §6.3
 * driver of percussion density and arpeggio note rate). Monotone
 * non-decreasing in intensity, enemy density and wave progress.
 */
export function variationDrive(
  intensity: VariationIntensitySample | number,
  parameters: VariationParameters,
): number {
  const intensityValue =
    typeof intensity === 'number' ? intensity : intensity.intensity;
  const intensityNorm = clamp01(intensityValue);
  const enemyDensity = clamp01(parameters.enemyDensity);
  const waveProgress = clamp01(parameters.waveProgress);
  const lives = Number.isFinite(parameters.livesRemaining)
    ? Math.max(0, parameters.livesRemaining)
    : 3;
  const lowHealthTilt = clamp01(1 - lives / 3);
  return clamp01(
    0.55 * intensityNorm +
      0.35 * enemyDensity +
      0.07 * waveProgress +
      0.03 * lowHealthTilt,
  );
}

/** Percussion density tier for a drive: monotone non-decreasing, strict at the threshold. */
export function percussionTierFor(drive: number): PercussionDensityTier {
  return clamp01(drive) >= PERC_DENSE_THRESHOLD ? 'dense' : 'sparse';
}

/** Arpeggio note-rate tier for a drive: monotone non-decreasing, strict at the threshold. */
export function arpeggioTierFor(drive: number): ArpeggioRateTier {
  return clamp01(drive) >= ARP_FAST_THRESHOLD ? 'fast' : 'slow';
}

/** The baked variation stem id for a percussion density tier. */
export function percussionStemId(tier: PercussionDensityTier): string {
  return PERCUSSION_DENSITY_STEMS[tier].id;
}

/** The baked variation stem id for an arpeggio note-rate tier. */
export function arpeggioStemId(tier: ArpeggioRateTier): string {
  return ARPEGGIO_RATE_STEMS[tier].id;
}

function variationStemIdsFor(
  percussionTier: PercussionDensityTier | null,
  arpeggioTier: ArpeggioRateTier | null,
): ArrangementBar['variationStemIds'] {
  return {
    percussion:
      percussionTier === null ? null : percussionStemId(percussionTier),
    arpeggio: arpeggioTier === null ? null : arpeggioStemId(arpeggioTier),
  };
}

function layerTrimRangeDb(drive: number): number {
  return (
    MIN_LAYER_TRIM_RANGE_DB +
    (MAX_LAYER_TRIM_RANGE_DB - MIN_LAYER_TRIM_RANGE_DB) * (1 - clamp01(drive))
  );
}

function layerDropChance(drive: number): number {
  return (
    MIN_LAYER_DROP_CHANCE +
    (MAX_LAYER_DROP_CHANCE - MIN_LAYER_DROP_CHANCE) * (1 - clamp01(drive))
  );
}

// ---------------------------------------------------------------------------
// Arrangement helpers
// ---------------------------------------------------------------------------

/** Legal (non-silent) stems for a mix state, in the §4 state table order. */
function legalLayersFor(state: MusicStateName): readonly MusicStemId[] {
  const mix = MUSIC_STATES.find((entry) => entry.name === state);
  if (mix === undefined) return [];
  return mix.stems
    .filter((layer) => layer.levelDb !== null)
    .map((layer) => layer.stem);
}

function tiersFor(
  state: MusicStateName,
  drive: number,
): {
  readonly percussionTier: PercussionDensityTier | null;
  readonly arpeggioTier: ArpeggioRateTier | null;
} {
  const legal = new Set(legalLayersFor(state));
  return {
    percussionTier: legal.has('perc') ? percussionTierFor(drive) : null,
    arpeggioTier: legal.has('arp') ? arpeggioTierFor(drive) : null,
  };
}

/** Canonical, comparable signature of a bar's arrangement. */
export function arrangementSignature(bar: ArrangementBar): string {
  const tiers = `${bar.percussionTier ?? '-'}/${bar.arpeggioTier ?? '-'}`;
  if (bar.phraseRest) return `${bar.state}|rest|${tiers}`;
  const layers = bar.activeLayers
    .map((stem) => `${stem}:${bar.layerTargetsDb[stem] ?? '?'}`)
    .join(',');
  return `${bar.state}|play|${tiers}|${layers}`;
}

function pairKey(previous: string, current: string): string {
  return `${previous}\u0000${current}`;
}

interface DrawnArrangement {
  readonly activeLayers: MusicStemId[];
  readonly layerTargetsDb: Partial<Record<MusicStemId, number>>;
}

function drawArrangement(
  rng: SeededRng,
  state: MusicStateName,
  drive: number,
): DrawnArrangement {
  const legal = legalLayersFor(state);
  const maxTrim = Math.ceil(layerTrimRangeDb(drive));
  const dropChance = layerDropChance(drive);
  const activeLayers: MusicStemId[] = [];
  const layerTargetsDb: Partial<Record<MusicStemId, number>> = {};
  for (const stem of legal) {
    const ceiling = layerTargetDb(state, stem);
    if (ceiling === null) continue;
    const trimDb = rng.int(maxTrim + 1);
    const dropped = stem !== CORE_LAYER && rng.next() < dropChance;
    if (dropped) continue;
    activeLayers.push(stem);
    layerTargetsDb[stem] = ceiling - trimDb;
  }
  if (activeLayers.length === 0) {
    const fallback = legal[0];
    if (fallback !== undefined) {
      const ceiling = layerTargetDb(state, fallback) ?? 0;
      activeLayers.push(fallback);
      layerTargetsDb[fallback] = ceiling;
    }
  }
  return { activeLayers, layerTargetsDb };
}

interface FrozenArrangement {
  readonly percussionTier: PercussionDensityTier | null;
  readonly arpeggioTier: ArpeggioRateTier | null;
  readonly phraseRest: boolean;
  readonly activeLayers: MusicStemId[];
  readonly layerTargetsDb: Partial<Record<MusicStemId, number>>;
}

/**
 * The arrangement carried through a held bar: the previous bar's arrangement
 * frozen (no new variation decision), restricted to stems/ceilings legal in
 * the committed state. Used for the `ESCALATION → ENGAGED` change bar and the
 * rest of the 4-bar hold.
 */
function frozenArrangement(
  previous: ArrangementBar | null,
  state: MusicStateName,
  fallbackDrive: number,
): FrozenArrangement {
  const legal = new Set(legalLayersFor(state));
  const derived = tiersFor(state, fallbackDrive);
  const percussionTier = legal.has('perc')
    ? (previous?.percussionTier ?? derived.percussionTier)
    : null;
  const arpeggioTier = legal.has('arp')
    ? (previous?.arpeggioTier ?? derived.arpeggioTier)
    : null;
  if (previous?.phraseRest === true) {
    return {
      percussionTier,
      arpeggioTier,
      phraseRest: true,
      activeLayers: [],
      layerTargetsDb: {},
    };
  }
  const activeLayers: MusicStemId[] = [];
  const layerTargetsDb: Partial<Record<MusicStemId, number>> = {};
  for (const stem of previous?.activeLayers ?? []) {
    if (!legal.has(stem)) continue;
    const ceiling = layerTargetDb(state, stem);
    if (ceiling === null) continue;
    const previousTarget = previous?.layerTargetsDb[stem] ?? ceiling;
    activeLayers.push(stem);
    layerTargetsDb[stem] = Math.min(previousTarget, ceiling);
  }
  if (activeLayers.length === 0) {
    for (const stem of legal) {
      const ceiling = layerTargetDb(state, stem);
      if (ceiling === null) continue;
      activeLayers.push(stem);
      layerTargetsDb[stem] = ceiling;
    }
  }
  return {
    percussionTier,
    arpeggioTier,
    phraseRest: false,
    activeLayers,
    layerTargetsDb,
  };
}

/** Whether two decision-bearing bars ever carry an identical window (length ≥ 2). */
function hasRepeatedWindow(bars: readonly ArrangementBar[]): boolean {
  const signatures = bars
    .filter((bar) => !bar.held)
    .map(arrangementSignature);
  const pairs = new Set<string>();
  for (let index = 1; index < signatures.length; index += 1) {
    const key = pairKey(signatures[index - 1], signatures[index]);
    if (pairs.has(key)) return true;
    pairs.add(key);
  }
  return false;
}

// ---------------------------------------------------------------------------
// Scheduler
// ---------------------------------------------------------------------------

function scheduleOnce(
  input: VariationScheduleInput,
  anchorMs: number,
  periodMs: number,
  effectiveSeed: number,
): VariationSchedule {
  const rng = createSeededRng(effectiveSeed);
  const bars: ArrangementBar[] = [];
  const decisions: VariationDecision[] = [];
  const seenPairs = new Set<string>();

  let previousSignature: string | null = null;
  let previousBar: ArrangementBar | null = null;
  let committedState: MusicStateName = 'AMBIENT';
  let holdBarsRemaining = 0;

  let restCycleStart = 0;
  let restSlot = rng.int(REST_CYCLE_BARS);
  let restPlaced = false;
  let restOwed = false;

  for (let barIndex = 0; barIndex < input.bars.length; barIndex += 1) {
    if (barIndex > 0 && barIndex % REST_CYCLE_BARS === 0) {
      restOwed = !restPlaced;
      restCycleStart = barIndex;
      restSlot = restCycleStart + rng.int(REST_CYCLE_BARS);
      restPlaced = false;
    }

    const atMs = anchorMs + barIndex * periodMs;
    const barInput = input.bars[barIndex];
    const drivenHold = holdBarsRemaining > 0;
    if (drivenHold) holdBarsRemaining -= 1;

    let held = drivenHold;
    if (!drivenHold && barInput.state !== committedState) {
      const from = committedState;
      const to: MusicStateName = barInput.state;
      decisions.push({
        atMs,
        state: from,
        stem: null,
        changesState: true,
        toState: to,
      });
      committedState = to;
      if (from === 'ESCALATION' && to === 'ENGAGED') {
        holdBarsRemaining = ENGAGED_HOLD_BARS - 1;
        held = true;
      }
    }
    const state = committedState;

    if (held) {
      const drive = variationDrive(barInput.intensity, barInput.parameters);
      const frozen = frozenArrangement(previousBar, state, drive);
      const bar: ArrangementBar = {
        barIndex,
        atMs,
        state,
        percussionTier: frozen.percussionTier,
        arpeggioTier: frozen.arpeggioTier,
        variationStemIds: variationStemIdsFor(
          frozen.percussionTier,
          frozen.arpeggioTier,
        ),
        phraseRest: frozen.phraseRest,
        held: true,
        activeLayers: frozen.activeLayers,
        layerTargetsDb: frozen.layerTargetsDb,
      };
      bars.push(bar);
      previousBar = bar;
      continue;
    }

    const drive = variationDrive(barInput.intensity, barInput.parameters);
    const { percussionTier, arpeggioTier } = tiersFor(state, drive);
    const variationStemIds = variationStemIdsFor(
      percussionTier,
      arpeggioTier,
    );

    const cycleEnd = restCycleStart + REST_CYCLE_BARS - 1;
    let restHere = false;
    if (!restPlaced) {
      if (restOwed) restHere = true;
      else if (barIndex === restSlot && drive < PHRASE_REST_MAX_DRIVE) {
        restHere = true;
      } else if (barIndex >= cycleEnd) restHere = true;
    }
    if (restHere) {
      restPlaced = true;
      restOwed = false;
      const bar: ArrangementBar = {
        barIndex,
        atMs,
        state,
        percussionTier,
        arpeggioTier,
        variationStemIds,
        phraseRest: true,
        held: false,
        activeLayers: [],
        layerTargetsDb: {},
      };
      decisions.push({ atMs, state, stem: null });
      bars.push(bar);
      previousBar = bar;
      const signature = arrangementSignature(bar);
      if (previousSignature !== null) {
        seenPairs.add(pairKey(previousSignature, signature));
      }
      previousSignature = signature;
      continue;
    }

    let chosen: ArrangementBar | null = null;
    let chosenSignature = '';
    for (let attempt = 0; attempt < MAX_CANDIDATE_ATTEMPTS; attempt += 1) {
      const drawn = drawArrangement(rng, state, drive);
      const candidate: ArrangementBar = {
        barIndex,
        atMs,
        state,
        percussionTier,
        arpeggioTier,
        variationStemIds,
        phraseRest: false,
        held: false,
        activeLayers: drawn.activeLayers,
        layerTargetsDb: drawn.layerTargetsDb,
      };
      const signature = arrangementSignature(candidate);
      if (
        previousSignature === null ||
        !seenPairs.has(pairKey(previousSignature, signature))
      ) {
        chosen = candidate;
        chosenSignature = signature;
        break;
      }
    }
    if (chosen === null) {
      throw new Error(
        `variationScheduler: could not find a non-repeating arrangement for bar ${barIndex} (seed ${effectiveSeed})`,
      );
    }

    for (const stem of chosen.activeLayers) {
      decisions.push({
        atMs,
        state,
        stem,
        targetLevelDb: chosen.layerTargetsDb[stem],
      });
    }
    bars.push(chosen);
    previousBar = chosen;
    if (previousSignature !== null) {
      seenPairs.add(pairKey(previousSignature, chosenSignature));
    }
    previousSignature = chosenSignature;
  }

  return {
    seed: effectiveSeed,
    bpm: input.bpm,
    anchorMs,
    bars,
    decisions,
  };
}

/**
 * Builds the bar-indexed arrangement timeline for `input`.
 *
 * Pure and deterministic: the same seed and input sequence always produce an
 * identical timeline; a different seed produces a different arrangement
 * (tiers stay intensity-driven). Guarantees that no two distinct windows of
 * length ≥ 2 among the decision-bearing bars carry an identical arrangement,
 * that every bar commits on a bar boundary of the shared beat clock and that
 * the emitted `decisions` satisfy the `variationInvariants` harness.
 */
export function buildVariationSchedule(
  input: VariationScheduleInput,
): VariationSchedule {
  const anchorMs = Number.isFinite(input.anchorMs)
    ? (input.anchorMs as number)
    : 0;
  const requestedSeed = Number.isFinite(input.seed) ? input.seed : 0;
  const periodMs = barPeriodMs(input.bpm);
  for (let attempt = 0; attempt < MAX_SEED_ATTEMPTS; attempt += 1) {
    const effectiveSeed =
      attempt === 0
        ? normaliseSeed(requestedSeed)
        : deriveSeed(requestedSeed, attempt);
    const schedule = scheduleOnce(input, anchorMs, periodMs, effectiveSeed);
    if (!hasRepeatedWindow(schedule.bars)) return schedule;
  }
  throw new Error(
    `variationScheduler: could not build a non-repeating arrangement for seed ${requestedSeed}`,
  );
}
