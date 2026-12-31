/**
 * Variation invariants harness (AH-0MY90LQGW002LH1P; parent AH-0MY8V8FZ7008YN1G).
 *
 * The test/verification-first foundation the music-variation slices build on:
 * pure, deterministic assertion helpers over an **arrangement timeline** — the
 * bar-indexed list of variation decisions a seeded scheduler produces. Every
 * helper is a pure function over plain data (no `AudioContext`, no DOM, no
 * wall-clock time), so a variation change can be checked against the
 * documented Audio Design Chapter rules headlessly, before any playback wiring
 * exists.
 *
 * The four invariants encoded here (Audio Design Chapter §4 Dynamic Mixing
 * Rules, §5.2 Transition Matrix):
 *
 * 1. **Bar-boundary commits** (`bar-boundary-commits`): every decision commits
 *    at a bar boundary of the shared beat clock — a multiple of
 *    `barPeriodMs(bpm)` on the clock's grid (`musicStateMachine.ts`).
 * 2. **Legal stems:** every decision's stem is legal for the §4 mix state it
 *    was chosen under (the state's `stems` table in `contract.ts`), and the
 *    decision's `state` is the mix state the timeline has committed at that
 *    point (a decision never borrows a stem from a state that is not sounding).
 * 3. **Gain ceilings:** every gain target is within the §4 `levelDb` ceiling
 *    for the decision's state/stem (`layerTargetDb` in `mixing.ts`): a stem
 *    that is silent in the state has no ceiling and cannot be targeted, and an
 *    explicit `targetLevelDb` may trim down to the ceiling but never exceed it.
 * 4. **4-bar ENGAGED hold** (`escalation-engaged`): no variation decision fires
 *    inside the `ENGAGED_HOLD_BARS`-bar hold window that follows an
 *    ESCALATION → ENGAGED state change.
 *
 * `assertTimelineInvariants` runs all four over a timeline and returns the
 * structured violations (empty for a conforming timeline); the individual
 * `assert*` helpers can be called directly when only one rule matters, and
 * `assertTimelineConforms` throws on the first violation for terse tests.
 *
 * ## Invariance checklist — guards that must stay green for variation work
 *
 * These existing guards pin the behaviour a variation slice must not quietly
 * break. The meta-guard in `variationInvariants.test.ts` fails if any listed
 * guard file goes missing:
 *
 * - `src/audio/music/musicPlayer.combat.test.ts` — duck tiers and priority
 *   (SFX-cue ducking, critical/telegraph/routine overlap rules, §6.3
 *   `MusicDuck`);
 * - `src/audio/music/musicPlayer.boss.test.ts` — stinger cut-ins, suppression
 *   and priority (§5.1/§5.3 boss arrival, 2 s stacking window);
 * - `src/audio/music/musicPlayer.test.ts` — autoplay gesture guard (nothing
 *   loads or plays before a user gesture, GDD §7.3);
 * - `src/audio/music/budget.test.ts` — §6.5 stem-count/size measurement
 *   (variation stems must stay inside the audio budget);
 * - `src/audio/sfxNoRegression.test.ts` — pinned ToneForge SFX catalogue
 *   (variation adds no SFX; the `no-new-sfx` rule).
 */

import { MUSIC_STATES, type MusicStateName, type MusicStemId } from './contract';
import { layerTargetDb } from './mixing';
import {
  ENGAGED_HOLD_BARS,
  barPeriodMs,
} from './musicStateMachine';

/**
 * Tolerance (ms) for bar-boundary grid comparisons: the beat module snaps to a
 * grid with `GRID_EPSILON` and callers use comparable fractional-ms
 * arithmetic, so a strict `===` would be brittle.
 */
export const BAR_GRID_EPSILON_MS = 1e-6;

/** The invariant ids reported in a {@link InvariantViolation}. */
export type VariationInvariant =
  | 'bar-boundary'
  | 'legal-stem'
  | 'gain-ceiling'
  | 'engaged-hold';

/** One variation decision in an arrangement timeline. */
export interface VariationDecision {
  /** Beat-clock time (ms) at which the decision commits. */
  readonly atMs: number;
  /** The mix state this decision was chosen under. */
  readonly state: MusicStateName;
  /** Stem id the decision activates or targets; `null` = bus-level decision. */
  readonly stem: MusicStemId | null;
  /**
   * Explicit gain target in dB for {@link stem}. Must not exceed the §4
   * `levelDb` ceiling for the state/stem.
   */
  readonly targetLevelDb?: number;
  /** True when the decision commits a mix-state change at this boundary. */
  readonly changesState?: boolean;
  /** The mix state entered when {@link changesState} is true. */
  readonly toState?: MusicStateName;
}

/** An arrangement timeline: bar-ordered variation decisions. */
export type ArrangementTimeline = readonly VariationDecision[];

/** A structured invariant violation with its index into the timeline. */
export interface InvariantViolation {
  /** Which invariant was violated. */
  readonly invariant: VariationInvariant;
  /** Index of the offending decision in the timeline. */
  readonly index: number;
  /** Human-readable explanation naming the rule. */
  readonly message: string;
}

/** Whether `timeMs` is a bar boundary of the shared beat clock's grid. */
export function isBarBoundary(
  bpm: number,
  anchorMs: number,
  timeMs: number,
): boolean {
  const period = barPeriodMs(bpm);
  if (!Number.isFinite(timeMs) || !Number.isFinite(period) || period <= 0) {
    return false;
  }
  const offset = (timeMs - anchorMs) / period;
  return Math.abs(offset - Math.round(offset)) * period <= BAR_GRID_EPSILON_MS;
}

/**
 * Invariant 1 — bar-boundary commits (§4 `bar-boundary-commits`): every
 * decision commits at a bar boundary of the shared beat clock (a multiple of
 * `barPeriodMs(bpm)` on the clock's grid).
 */
export function assertBarBoundaryCommits(
  timeline: ArrangementTimeline,
  bpm: number,
  anchorMs: number = 0,
): InvariantViolation[] {
  const violations: InvariantViolation[] = [];
  timeline.forEach((decision, index) => {
    if (isBarBoundary(bpm, anchorMs, decision.atMs)) return;
    violations.push({
      invariant: 'bar-boundary',
      index,
      message: `decision ${index} commits at ${decision.atMs} ms, which is not a bar boundary of the ${bpm} BPM grid (anchor ${anchorMs} ms, bar ${barPeriodMs(bpm)} ms) — §4 bar-boundary-commits`,
    });
  });
  return violations;
}

/**
 * Invariant 2 — legal stems: every decision's stem is listed for the §4 mix
 * state it was chosen under, and the decision's `state` matches the mix state
 * the timeline has committed at that point.
 */
export function assertLegalStems(
  timeline: ArrangementTimeline,
): InvariantViolation[] {
  const violations: InvariantViolation[] = [];
  // The timeline starts from the pre-session AMBIENT mix (SILENT/menu path).
  let committed: MusicStateName = 'AMBIENT';
  timeline.forEach((decision, index) => {
    if (decision.state !== committed) {
      violations.push({
        invariant: 'legal-stem',
        index,
        message: `decision ${index} is chosen under ${decision.state} but the committed mix state at ${decision.atMs} ms is ${committed} — a decision must be chosen under the state actually sounding`,
      });
    }
    if (decision.changesState === true && decision.toState !== undefined) {
      committed = decision.toState;
    }
    if (decision.stem === null) return;
    const mix = MUSIC_STATES.find((entry) => entry.name === decision.state);
    const legal =
      mix !== undefined && mix.stems.some((layer) => layer.stem === decision.stem);
    if (!legal) {
      violations.push({
        invariant: 'legal-stem',
        index,
        message: `decision ${index} uses stem "${decision.stem}", which is not legal for mix state ${decision.state} (§4 stems table)`,
      });
    }
  });
  return violations;
}

/**
 * Invariant 3 — gain ceilings (§4 `levelDb`): every gain target is within the
 * §4 `levelDb` ceiling for the decision's state/stem.
 */
export function assertGainCeilings(
  timeline: ArrangementTimeline,
): InvariantViolation[] {
  const violations: InvariantViolation[] = [];
  timeline.forEach((decision, index) => {
    if (decision.targetLevelDb === undefined || decision.stem === null) return;
    const ceiling = layerTargetDb(decision.state, decision.stem);
    if (ceiling === null) {
      violations.push({
        invariant: 'gain-ceiling',
        index,
        message: `decision ${index} targets ${decision.targetLevelDb} dB for "${decision.stem}" in ${decision.state}, which has no §4 levelDb target (silent or unknown) — no legal gain exists for it`,
      });
      return;
    }
    if (decision.targetLevelDb > ceiling) {
      violations.push({
        invariant: 'gain-ceiling',
        index,
        message: `decision ${index} targets ${decision.targetLevelDb} dB for "${decision.stem}" in ${decision.state}, above the §4 levelDb ceiling of ${ceiling} dB`,
      });
    }
  });
  return violations;
}

/** The hold length in ms for a tempo: `ENGAGED_HOLD_BARS` bars. */
export function engagedHoldMs(bpm: number): number {
  return ENGAGED_HOLD_BARS * barPeriodMs(bpm);
}

/**
 * Invariant 4 — 4-bar ENGAGED hold (§5.2 `escalation-engaged`): after an
 * ESCALATION → ENGAGED state change commits, no variation decision fires
 * inside the following `ENGAGED_HOLD_BARS`-bar window.
 */
export function assertEngagedHold(
  timeline: ArrangementTimeline,
  bpm: number,
): InvariantViolation[] {
  const violations: InvariantViolation[] = [];
  let holdUntilMs: number | null = null;
  timeline.forEach((decision, index) => {
    const withinHold =
      holdUntilMs !== null && decision.atMs < holdUntilMs - BAR_GRID_EPSILON_MS;
    if (withinHold) {
      violations.push({
        invariant: 'engaged-hold',
        index,
        message: `decision ${index} at ${decision.atMs} ms fires inside the 4-bar ENGAGED hold (which ends at ${holdUntilMs} ms) — §5.2 escalation-engaged forbids a decision while the hold is active`,
      });
      return;
    }
    if (
      decision.changesState === true &&
      decision.state === 'ESCALATION' &&
      decision.toState === 'ENGAGED'
    ) {
      holdUntilMs = decision.atMs + engagedHoldMs(bpm);
    }
  });
  return violations;
}

/**
 * Runs all four invariants over a timeline and returns every violation
 * (empty for a conforming timeline).
 */
export function assertTimelineInvariants(
  timeline: ArrangementTimeline,
  bpm: number,
  anchorMs: number = 0,
): InvariantViolation[] {
  return [
    ...assertBarBoundaryCommits(timeline, bpm, anchorMs),
    ...assertLegalStems(timeline),
    ...assertGainCeilings(timeline),
    ...assertEngagedHold(timeline, bpm),
  ];
}

/** Throws on the first invariant violation, naming it (test ergonomics). */
export function assertTimelineConforms(
  timeline: ArrangementTimeline,
  bpm: number,
  anchorMs: number = 0,
): void {
  const violations = assertTimelineInvariants(timeline, bpm, anchorMs);
  if (violations.length > 0) {
    const first = violations[0];
    throw new Error(
      `arrangement timeline violates ${violations.length} invariant(s); first: [${first.invariant}] ${first.message}`,
    );
  }
}