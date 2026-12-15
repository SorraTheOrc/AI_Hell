/**
 * Evaluation-level regression guard for the bot activity invariant
 * (AH-0MX8U1V56001IOD6, child 5 of AH-0MX8QSRT8000GPL8).
 *
 * ## Why a guard
 *
 * Prior bot postures — oscillation, reverse-thrust overuse, fire discipline —
 * were fixed and then silently regressed because the correction was only
 * visible to a human watching the demo. Each part of the activity invariant is
 * measured by an existing harness:
 *
 * - the activity mix and the idle counts (`./activity`),
 * - the documented empty-screen inter-wave scenario (`./activity`),
 * - the standing engagement posture and the aim-accuracy tallies
 *   (`./engagement`).
 *
 * This module is the one place that turns those measurements into pass/fail:
 * it is a **pure function** of the reports and their recorded baselines, so a
 * failure is diagnosable from the message alone (the scenario, the temporary
 * class, the seed, the metric and the measured value). It adds **no scenario
 * sweep**: the guard consumes the documented seeded matrices the harnesses
 * already run.
 *
 * ## The guarded invariant
 *
 * 1. **Never idle while actionable.** On the seeded skirmish every decision
 *    tick has a live enemy, asteroid, mineral or power-up. `idleWhileActionableTicks`
 *    must therefore be `0` on every documented seed (a hard invariant, with no
 *    tolerance).
 * 2. **No dead time on an empty screen.** On the documented inter-wave
 *    scenario nothing is actionable, so the bot must fly the lifecycle patrol
 *    rather than the centre drift. The idle share must stay inside
 *    {@link NOTHING_ACTIONABLE_IDLE_SHARE_MAX} (one human reaction window
 *    across the ten-second scenario, derived from the reaction window and the
 *    scenario length — never a copied measurement) and the longest idle streak
 *    must stay inside `IDLE_REACTION_WINDOW_SECONDS`.
 * 3. **The engaged share never falls below the recorded baseline floor.** The
 *    shipped posture is compared with the pinned pre-change engagement fixture
 *    (`engagement.baseline.json`) per class and seed, and pooled, with the
 *    documented {@link ENGAGED_SHARE_TOLERANCE}.
 * 4. **No aim-accuracy regression.** `hitRate` may not fall below either
 *    recorded baseline (`engagement.baseline.json` and
 *    `aimAccuracy.baseline.json`) beyond {@link HIT_RATE_TOLERANCE}, and
 *    `shotsAtNothing` may not rise above {@link SHOTS_AT_NOTHING_TOLERANCE_RATIO}
 *    over the recorded count.
 *
 * ## Determinism
 *
 * Every input is a deterministic harness report or a recorded baseline; the
 * guard reads no wall clock, no environment and no random source. The same
 * reports always produce the same violations (and the harnesses themselves
 * already assert same-seed reproducibility).
 *
 * @module src/ai/eval/activityGuard
 */

import {
  IDLE_REACTION_WINDOW_SECONDS,
  INTER_WAVE_SCENARIO,
  INTER_WAVE_TICKS,
} from './activity';

/**
 * Allowed fall in the engaged share of combat ticks, as an absolute fraction
 * of combat ticks (1 percentage point). A larger drop below the recorded
 * baseline is a regression; smaller movement is inside the recorded tolerance.
 */
export const ENGAGED_SHARE_TOLERANCE = 0.01;

/** Allowed fall in the aim hit rate (absolute, 1 percentage point). */
export const HIT_RATE_TOLERANCE = 0.01;

/**
 * Allowed rise in shots fired at nothing, as a fraction of the recorded
 * baseline count (10 %). The fixture records an integer count, so a
 * proportional tolerance keeps a low-count run from failing on a single stray
 * shot while still catching a posture that stops aiming.
 */
export const SHOTS_AT_NOTHING_TOLERANCE_RATIO = 0.1;

/**
 * The documented idle-share bound on an empty screen: at most one human
 * reaction window of idle across the documented inter-wave scenario.
 *
 * Derived from the reaction window and the scenario length
 * (`IDLE_REACTION_WINDOW_SECONDS / (INTER_WAVE_TICKS × dt)`, i.e. 0.25 s over
 * ten simulated seconds = 2.5 %), never copied from a measured run. The
 * shipped posture measures `0`, so the bound is a ceiling with headroom, not a
 * target.
 */
export const NOTHING_ACTIONABLE_IDLE_SHARE_MAX =
  IDLE_REACTION_WINDOW_SECONDS / (INTER_WAVE_TICKS * INTER_WAVE_SCENARIO.dt);

/** Which measurement produced a violation. */
export type ActivityGuardScenario = 'activity' | 'inter-wave' | 'engagement';

/** The metric a violation names. */
export type ActivityGuardMetric =
  | 'idleWhileActionableTicks'
  | 'idleShare'
  | 'longestIdleStreakSeconds'
  | 'engagedShare'
  | 'hitRate'
  | 'shotsAtNothing'
  | 'baseline';

/** One reported violation; `message` names scenario, seed, metric and value. */
export interface ActivityGuardViolation {
  /** The measurement the guard read. */
  readonly scenario: ActivityGuardScenario;
  /** The metric that broke its floor/ceiling/bound. */
  readonly metric: ActivityGuardMetric;
  /** The documented seed, or `pooled` for a whole-matrix assertion. */
  readonly seed: number | 'pooled';
  /** The temporary movement class, when the metric is per class. */
  readonly movementClass?: string;
  /** The measured value. */
  readonly measured: number;
  /** The floor, ceiling or bound the value had to respect. */
  readonly expected: string;
  /** Human-readable failure naming metric, seed and measured value. */
  readonly message: string;
}

/** The per-seed activity fields the guard reads. */
export interface ActivityGuardActivityRow {
  readonly seed: number;
  readonly idleWhileActionableTicks: number;
}

/** The per-seed inter-wave fields the guard reads. */
export interface ActivityGuardInterWaveRow {
  readonly seed: number;
  readonly idleShare: number;
  readonly longestIdleStreakSeconds: number;
}

/** The per-class-and-seed engagement fields the guard reads. */
export interface ActivityGuardEngagementRow {
  readonly movementClass: string;
  readonly seed: number;
  readonly engagedShare: number;
  readonly hitRate: number;
  readonly shotsAtNothing: number;
}

/** The pooled engagement metrics the guard reads. */
export interface ActivityGuardEngagementTally {
  readonly engagedShare: number;
  readonly hitRate: number;
  readonly shotsAtNothing: number;
}

/** Everything the guard needs: the measured reports and their baselines. */
export interface ActivityGuardInput {
  /** The seeded skirmish, one row per documented seed. */
  readonly activityRuns: readonly ActivityGuardActivityRow[];
  /** The inter-wave scenario flown with the shipped posture. */
  readonly interWaveRuns: readonly ActivityGuardInterWaveRow[];
  /** The shipped engagement posture, one row per class and seed. */
  readonly engagementRuns: readonly ActivityGuardEngagementRow[];
  /** The shipped engagement posture folded over the matrix. */
  readonly engagementPooled: ActivityGuardEngagementTally;
  /** The pinned pre-change engagement baseline, one row per class and seed. */
  readonly engagementBaselineRuns: readonly ActivityGuardEngagementRow[];
  /** The pinned pre-change engagement baseline, folded over the matrix. */
  readonly engagementBaselinePooled: ActivityGuardEngagementTally;
  /** The recorded pre-change aim-accuracy hit rate (`aimAccuracy.baseline.json`). */
  readonly aimAccuracyBaselineHitRate: number;
}

/** Builds a violation with its diagnosable message. */
function violation(
  fields: Omit<ActivityGuardViolation, 'message'>,
): ActivityGuardViolation {
  const classPart =
    fields.movementClass === undefined ? '' : ` [${fields.movementClass}]`;
  const seedPart =
    fields.seed === 'pooled' ? 'pooled' : `seed ${fields.seed}`;
  return {
    ...fields,
    message: `${fields.scenario}${classPart} ${seedPart}: ${fields.metric} = ${fields.measured} (${fields.expected})`,
  };
}

/** Key for matching a baseline row to a measured class-and-seed row. */
function engagementKey(row: {
  readonly movementClass: string;
  readonly seed: number;
}): string {
  return `${row.movementClass}#${row.seed}`;
}

/**
 * Evaluates the activity invariant against the measured reports.
 *
 * @returns every violation, in report order; an empty array means the
 *   invariant holds. Never throws on a measured miss (the caller asserts the
 *   array is empty so the failure message survives).
 */
export function checkActivityInvariant(
  input: ActivityGuardInput,
): ActivityGuardViolation[] {
  const violations: ActivityGuardViolation[] = [];

  // 1. Never idle while a target is actionable (hard, no tolerance).
  for (const run of input.activityRuns) {
    if (run.idleWhileActionableTicks !== 0) {
      violations.push(
        violation({
          scenario: 'activity',
          metric: 'idleWhileActionableTicks',
          seed: run.seed,
          measured: run.idleWhileActionableTicks,
          expected: 'expected 0 (never idle while a target is actionable)',
        }),
      );
    }
  }

  // 2. No dead time on an empty screen.
  for (const run of input.interWaveRuns) {
    if (run.idleShare > NOTHING_ACTIONABLE_IDLE_SHARE_MAX) {
      violations.push(
        violation({
          scenario: 'inter-wave',
          metric: 'idleShare',
          seed: run.seed,
          measured: run.idleShare,
          expected: `<= ${NOTHING_ACTIONABLE_IDLE_SHARE_MAX} (one reaction window across the inter-wave gap)`,
        }),
      );
    }
    if (run.longestIdleStreakSeconds > IDLE_REACTION_WINDOW_SECONDS) {
      violations.push(
        violation({
          scenario: 'inter-wave',
          metric: 'longestIdleStreakSeconds',
          seed: run.seed,
          measured: run.longestIdleStreakSeconds,
          expected: `<= ${IDLE_REACTION_WINDOW_SECONDS} s (one human reaction window)`,
        }),
      );
    }
  }

  // 3 + 4. Engagement floor and aim accuracy, per class and seed.
  const baselines = new Map<string, ActivityGuardEngagementRow>();
  for (const row of input.engagementBaselineRuns) {
    baselines.set(engagementKey(row), row);
  }
  for (const run of input.engagementRuns) {
    const base = baselines.get(engagementKey(run));
    if (base === undefined) {
      violations.push(
        violation({
          scenario: 'engagement',
          metric: 'baseline',
          seed: run.seed,
          movementClass: run.movementClass,
          measured: run.engagedShare,
          expected: 'a recorded baseline row for this class and seed',
        }),
      );
      continue;
    }
    const engagedFloor = base.engagedShare - ENGAGED_SHARE_TOLERANCE;
    if (run.engagedShare < engagedFloor) {
      violations.push(
        violation({
          scenario: 'engagement',
          metric: 'engagedShare',
          seed: run.seed,
          movementClass: run.movementClass,
          measured: run.engagedShare,
          expected: `>= ${engagedFloor} (baseline ${base.engagedShare} - ${ENGAGED_SHARE_TOLERANCE})`,
        }),
      );
    }
    const hitFloor = base.hitRate - HIT_RATE_TOLERANCE;
    if (run.hitRate < hitFloor) {
      violations.push(
        violation({
          scenario: 'engagement',
          metric: 'hitRate',
          seed: run.seed,
          movementClass: run.movementClass,
          measured: run.hitRate,
          expected: `>= ${hitFloor} (baseline ${base.hitRate} - ${HIT_RATE_TOLERANCE})`,
        }),
      );
    }
    const shotsCeiling =
      base.shotsAtNothing * (1 + SHOTS_AT_NOTHING_TOLERANCE_RATIO);
    if (run.shotsAtNothing > shotsCeiling) {
      violations.push(
        violation({
          scenario: 'engagement',
          metric: 'shotsAtNothing',
          seed: run.seed,
          movementClass: run.movementClass,
          measured: run.shotsAtNothing,
          expected: `<= ${shotsCeiling} (baseline ${base.shotsAtNothing} + ${SHOTS_AT_NOTHING_TOLERANCE_RATIO * 100} %)`,
        }),
      );
    }
  }

  // 3 + 4. The pooled aggregates, including the recorded aim-accuracy floor.
  const pooled = input.engagementPooled;
  const basePooled = input.engagementBaselinePooled;

  const pooledEngagedFloor =
    basePooled.engagedShare - ENGAGED_SHARE_TOLERANCE;
  if (pooled.engagedShare < pooledEngagedFloor) {
    violations.push(
      violation({
        scenario: 'engagement',
        metric: 'engagedShare',
        seed: 'pooled',
        measured: pooled.engagedShare,
        expected: `>= ${pooledEngagedFloor} (baseline ${basePooled.engagedShare} - ${ENGAGED_SHARE_TOLERANCE})`,
      }),
    );
  }

  const pooledHitFloor = basePooled.hitRate - HIT_RATE_TOLERANCE;
  if (pooled.hitRate < pooledHitFloor) {
    violations.push(
      violation({
        scenario: 'engagement',
        metric: 'hitRate',
        seed: 'pooled',
        measured: pooled.hitRate,
        expected: `>= ${pooledHitFloor} (engagement baseline ${basePooled.hitRate} - ${HIT_RATE_TOLERANCE})`,
      }),
    );
  }

  const aimFloor =
    input.aimAccuracyBaselineHitRate - HIT_RATE_TOLERANCE;
  if (pooled.hitRate < aimFloor) {
    violations.push(
      violation({
        scenario: 'engagement',
        metric: 'hitRate',
        seed: 'pooled',
        measured: pooled.hitRate,
        expected: `>= ${aimFloor} (aim-accuracy baseline ${input.aimAccuracyBaselineHitRate} - ${HIT_RATE_TOLERANCE})`,
      }),
    );
  }

  const pooledShotsCeiling =
    basePooled.shotsAtNothing * (1 + SHOTS_AT_NOTHING_TOLERANCE_RATIO);
  if (pooled.shotsAtNothing > pooledShotsCeiling) {
    violations.push(
      violation({
        scenario: 'engagement',
        metric: 'shotsAtNothing',
        seed: 'pooled',
        measured: pooled.shotsAtNothing,
        expected: `<= ${pooledShotsCeiling} (baseline ${basePooled.shotsAtNothing} + ${SHOTS_AT_NOTHING_TOLERANCE_RATIO * 100} %)`,
      }),
    );
  }

  return violations;
}
