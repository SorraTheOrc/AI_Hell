/**
 * Evaluation-level tests for the bot activity invariant guard
 * (AH-0MX8U1V56001IOD6, child 5 of AH-0MX8QSRT8000GPL8).
 *
 * The guard itself is a pure fold (`./activityGuard`). These tests do three
 * things:
 *
 * 1. **The shipped behaviour passes.** The guard runs against the live
 *    activity, inter-wave and engagement harnesses and reports no violation —
 *    the invariant is locked in, not merely observed.
 * 2. **It reuses the documented matrices.** No second sweep: the guard reads
 *    the same documented seeds, classes, ticks and scenarios the harnesses
 *    already run.
 * 3. **A regression is diagnosable.** Each metric is deliberately broken in a
 *    synthetic input and the resulting failure message names the scenario, the
 *    metric, the seed (or `pooled`) and the measured value.
 *
 * The live harness exercise runs the documented matrices once, so the file
 * carries an explicit timing budget to fail a hang, not a busy host — the
 * budget covers **both** the `beforeAll` hook (which runs the matrices) and
 * the cases that assert on them (AH-0MXHEAP59004F8U9: the hook kept Vitest's
 * 10 s default and timed out on a loaded host while the same work passed the
 * 900 s case budget).
 */

import { beforeAll, describe, expect, it, vi } from 'vitest';

import {
  ACTIVITY_SEEDS,
  ACTIVITY_TICKS,
  INTER_WAVE_SCENARIO,
  INTER_WAVE_TICKS,
  IDLE_REACTION_WINDOW_SECONDS,
  runActivity,
  runInterWaveActivity,
  type ActivityReport,
  type InterWaveActivityReport,
} from './activity';
import {
  AIM_ACCURACY_CLASSES,
  AIM_ACCURACY_SEEDS,
  AIM_ACCURACY_TICKS,
} from './aimAccuracy';
import pinnedAccuracyBaseline from './aimAccuracy.baseline.json';
import { runEngagement, type EngagementReport } from './engagement';
import pinnedEngagementBaseline from './engagement.baseline.json';
import {
  ENGAGED_SHARE_TOLERANCE,
  HIT_RATE_TOLERANCE,
  NOTHING_ACTIONABLE_IDLE_SHARE_MAX,
  SHOTS_AT_NOTHING_TOLERANCE_RATIO,
  checkActivityInvariant,
  type ActivityGuardInput,
} from './activityGuard';

/**
 * Explicit timing budget for the live matrix runs in this file.
 *
 * `hookTimeout` is set alongside `testTimeout` because the matrices run in a
 * `beforeAll` hook: leaving it at Vitest's 10 s default makes the suite fail on
 * a busy host even though the same work is allowed 900 s once a case is
 * running (AH-0MXHEAP59004F8U9 — observed as
 * `Error: Hook timed out in 10000ms` at load average ≈ 39 on 16 cores).
 */
vi.setConfig({ testTimeout: 900_000, hookTimeout: 900_000 });

/** Builds the guard's input from the live reports and the pinned baselines. */
function inputFromReports(
  activity: ActivityReport,
  interWave: InterWaveActivityReport,
  engagement: EngagementReport,
): ActivityGuardInput {
  return {
    activityRuns: activity.runs.map((run) => ({
      seed: run.seed,
      idleWhileActionableTicks: run.idleWhileActionableTicks,
    })),
    interWaveRuns: interWave.runs.map((run) => ({
      seed: run.seed,
      idleShare: run.idleShare,
      longestIdleStreakSeconds: run.longestIdleStreakSeconds,
    })),
    engagementRuns: engagement.runs.map((run) => ({
      movementClass: run.movementClass,
      seed: run.seed,
      engagedShare: run.engagedShare,
      hitRate: run.hitRate,
      shotsAtNothing: run.shotsAtNothing,
    })),
    engagementPooled: {
      engagedShare: engagement.pooled.engagedShare,
      hitRate: engagement.pooled.hitRate,
      shotsAtNothing: engagement.pooled.shotsAtNothing,
    },
    engagementBaselineRuns: pinnedEngagementBaseline.runs.map((run) => ({
      movementClass: run.movementClass,
      seed: run.seed,
      engagedShare: run.engagedShare,
      hitRate: run.hitRate,
      shotsAtNothing: run.shotsAtNothing,
    })),
    engagementBaselinePooled: {
      engagedShare: pinnedEngagementBaseline.pooled.engagedShare,
      hitRate: pinnedEngagementBaseline.pooled.hitRate,
      shotsAtNothing: pinnedEngagementBaseline.pooled.shotsAtNothing,
    },
    aimAccuracyBaselineHitRate: pinnedAccuracyBaseline.pooled.hitRate,
  };
}

describe('guard thresholds are documented, derived baselines (AH-0MX8U1V56001IOD6)', () => {
  it('derives the empty-screen idle bound from the reaction window and scenario', () => {
    // One human reaction window (0.25 s) across the ten-second inter-wave gap.
    expect(INTER_WAVE_SCENARIO.dt).toBeCloseTo(1 / 60, 10);
    expect(NOTHING_ACTIONABLE_IDLE_SHARE_MAX).toBeCloseTo(
      IDLE_REACTION_WINDOW_SECONDS / (INTER_WAVE_TICKS * INTER_WAVE_SCENARIO.dt),
      10,
    );
    // The documented scenario is ten simulated seconds, so the bound is 2.5 %.
    expect(INTER_WAVE_TICKS * INTER_WAVE_SCENARIO.dt).toBeCloseTo(10, 10);
    expect(NOTHING_ACTIONABLE_IDLE_SHARE_MAX).toBeCloseTo(0.025, 10);
  });

  it('states a non-zero, bounded tolerance for every floor and ceiling', () => {
    expect(ENGAGED_SHARE_TOLERANCE).toBeGreaterThan(0);
    expect(ENGAGED_SHARE_TOLERANCE).toBeLessThan(0.05);
    expect(HIT_RATE_TOLERANCE).toBeGreaterThan(0);
    expect(HIT_RATE_TOLERANCE).toBeLessThan(0.05);
    expect(SHOTS_AT_NOTHING_TOLERANCE_RATIO).toBeGreaterThan(0);
    expect(SHOTS_AT_NOTHING_TOLERANCE_RATIO).toBeLessThanOrEqual(0.25);
  });
});

describe('activity invariant guard (AH-0MX8U1V56001IOD6)', () => {
  let activity: ActivityReport;
  let interWave: InterWaveActivityReport;
  let engagement: EngagementReport;
  let input: ActivityGuardInput;

  // This hook runs three full seeded simulation sweeps (activity, inter-wave
  // and engagement), not one representative pass, so it blows through Vitest's
  // 10 s default hook budget on a contended host — the whole suite then fails
  // before an assertion runs (AH-0MXHLKWLI007VJ9G). The explicit budget keeps
  // ~6x headroom over the observed contended worst case while still failing a
  // genuine hang, matching the load-robust reasoning of the engine,
  // evaluation and sinks suites.
  beforeAll(() => {
    activity = runActivity();
    interWave = runInterWaveActivity();
    engagement = runEngagement();
    input = inputFromReports(activity, interWave, engagement);
  }, 180_000);

  it('passes on the shipped behaviour on every documented matrix', () => {
    expect(checkActivityInvariant(input)).toEqual([]);
  });

  it('reuses the documented seeded matrices (no second sweep)', () => {
    // The guard reads exactly the documented seeds, classes and tick budgets;
    // it introduces no new scenario and no extra run count.
    expect(activity.seeds).toEqual([...ACTIVITY_SEEDS]);
    expect(activity.ticks).toBe(ACTIVITY_TICKS);
    expect(activity.runs).toHaveLength(ACTIVITY_SEEDS.length);

    expect(interWave.seeds).toEqual([...ACTIVITY_SEEDS]);
    expect(interWave.ticks).toBe(INTER_WAVE_TICKS);
    expect(interWave.runs).toHaveLength(ACTIVITY_SEEDS.length);
    expect(interWave.spawns).toEqual(INTER_WAVE_SCENARIO.spawns);

    expect(engagement.seeds).toEqual([...AIM_ACCURACY_SEEDS]);
    expect(engagement.classes).toEqual([...AIM_ACCURACY_CLASSES]);
    expect(engagement.ticks).toBe(AIM_ACCURACY_TICKS);
    expect(engagement.runs).toHaveLength(
      AIM_ACCURACY_CLASSES.length * AIM_ACCURACY_SEEDS.length,
    );

    // The guard consumes those reports and nothing else.
    expect(input.activityRuns).toHaveLength(activity.runs.length);
    expect(input.interWaveRuns).toHaveLength(interWave.runs.length);
    expect(input.engagementRuns).toHaveLength(engagement.runs.length);
  });

  it('is deterministic and stateless: the same input yields the same result', () => {
    const first = checkActivityInvariant(input);
    const second = checkActivityInvariant(input);
    expect(second).toEqual(first);
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
  });
});

/** A synthetic, passing input so each failure can be exercised in isolation. */
function validInput(): ActivityGuardInput {
  const baselineRow = {
    movementClass: 'chaser',
    seed: 7,
    engagedShare: 0.5,
    hitRate: 0.6,
    shotsAtNothing: 10,
  };
  return {
    activityRuns: [
      { seed: 1, idleWhileActionableTicks: 0 },
      { seed: 7, idleWhileActionableTicks: 0 },
      { seed: 42, idleWhileActionableTicks: 0 },
    ],
    interWaveRuns: [
      { seed: 1, idleShare: 0, longestIdleStreakSeconds: 0 },
      { seed: 7, idleShare: 0, longestIdleStreakSeconds: 0 },
      { seed: 42, idleShare: 0, longestIdleStreakSeconds: 0 },
    ],
    engagementRuns: [{ ...baselineRow }],
    engagementPooled: {
      engagedShare: baselineRow.engagedShare,
      hitRate: baselineRow.hitRate,
      shotsAtNothing: baselineRow.shotsAtNothing,
    },
    engagementBaselineRuns: [{ ...baselineRow }],
    engagementBaselinePooled: {
      engagedShare: baselineRow.engagedShare,
      hitRate: baselineRow.hitRate,
      shotsAtNothing: baselineRow.shotsAtNothing,
    },
    aimAccuracyBaselineHitRate: baselineRow.hitRate,
  };
}

describe('a regression message names the metric, the seed and the measured value', () => {
  it('has a passing synthetic control', () => {
    expect(checkActivityInvariant(validInput())).toEqual([]);
  });

  it('reports idle ticks while a target is actionable', () => {
    const input: ActivityGuardInput = {
      ...validInput(),
      activityRuns: [
        { seed: 1, idleWhileActionableTicks: 0 },
        { seed: 7, idleWhileActionableTicks: 3 },
      ],
    };
    const violations = checkActivityInvariant(input);
    expect(violations).toHaveLength(1);
    expect(violations[0].metric).toBe('idleWhileActionableTicks');
    expect(violations[0].seed).toBe(7);
    expect(violations[0].measured).toBe(3);
    expect(violations[0].message).toContain('idleWhileActionableTicks');
    expect(violations[0].message).toContain('seed 7');
    expect(violations[0].message).toContain('= 3');
  });

  it('reports dead time on the empty-screen inter-wave scenario', () => {
    const input: ActivityGuardInput = {
      ...validInput(),
      interWaveRuns: [
        {
          seed: 1,
          idleShare: NOTHING_ACTIONABLE_IDLE_SHARE_MAX + 0.01,
          longestIdleStreakSeconds: 0,
        },
      ],
    };
    const violations = checkActivityInvariant(input);
    expect(violations).toHaveLength(1);
    expect(violations[0].metric).toBe('idleShare');
    expect(violations[0].seed).toBe(1);
    expect(violations[0].measured).toBeCloseTo(
      NOTHING_ACTIONABLE_IDLE_SHARE_MAX + 0.01,
      10,
    );
    expect(violations[0].message).toContain('idleShare');
    expect(violations[0].message).toContain('seed 1');
    expect(violations[0].message).toContain(
      String(NOTHING_ACTIONABLE_IDLE_SHARE_MAX + 0.01),
    );
  });

  it('reports an over-long idle streak on the empty screen', () => {
    const input: ActivityGuardInput = {
      ...validInput(),
      interWaveRuns: [
        { seed: 42, idleShare: 0, longestIdleStreakSeconds: 0.5 },
      ],
    };
    const violations = checkActivityInvariant(input);
    expect(violations).toHaveLength(1);
    expect(violations[0].metric).toBe('longestIdleStreakSeconds');
    expect(violations[0].seed).toBe(42);
    expect(violations[0].measured).toBe(0.5);
    expect(violations[0].message).toContain('longestIdleStreakSeconds');
    expect(violations[0].message).toContain('seed 42');
    expect(violations[0].message).toContain('= 0.5');
  });

  it('reports an engaged-share regression with the class and seed', () => {
    const input: ActivityGuardInput = {
      ...validInput(),
      engagementRuns: [
        {
          movementClass: 'chaser',
          seed: 7,
          engagedShare: 0.4,
          hitRate: 0.6,
          shotsAtNothing: 10,
        },
      ],
    };
    const violations = checkActivityInvariant(input);
    expect(violations).toHaveLength(1);
    expect(violations[0].metric).toBe('engagedShare');
    expect(violations[0].seed).toBe(7);
    expect(violations[0].movementClass).toBe('chaser');
    expect(violations[0].measured).toBe(0.4);
    expect(violations[0].message).toContain('engagedShare');
    expect(violations[0].message).toContain('[chaser]');
    expect(violations[0].message).toContain('seed 7');
    expect(violations[0].message).toContain('= 0.4');
  });

  it('reports an aim-accuracy regression with the seed', () => {
    const input: ActivityGuardInput = {
      ...validInput(),
      engagementRuns: [
        {
          movementClass: 'chaser',
          seed: 7,
          engagedShare: 0.5,
          hitRate: 0.4,
          shotsAtNothing: 10,
        },
      ],
    };
    const violations = checkActivityInvariant(input);
    expect(violations).toHaveLength(1);
    expect(violations[0].metric).toBe('hitRate');
    expect(violations[0].seed).toBe(7);
    expect(violations[0].message).toContain('hitRate');
    expect(violations[0].message).toContain('seed 7');
    expect(violations[0].message).toContain('= 0.4');
  });

  it('reports a rise in shots fired at nothing', () => {
    const input: ActivityGuardInput = {
      ...validInput(),
      engagementRuns: [
        {
          movementClass: 'chaser',
          seed: 7,
          engagedShare: 0.5,
          hitRate: 0.6,
          shotsAtNothing: 20,
        },
      ],
    };
    const violations = checkActivityInvariant(input);
    expect(violations).toHaveLength(1);
    expect(violations[0].metric).toBe('shotsAtNothing');
    expect(violations[0].seed).toBe(7);
    expect(violations[0].measured).toBe(20);
    expect(violations[0].message).toContain('shotsAtNothing');
    expect(violations[0].message).toContain('seed 7');
    expect(violations[0].message).toContain('= 20');
  });

  it('reports a pooled hit rate below the recorded aim-accuracy baseline', () => {
    const input: ActivityGuardInput = {
      ...validInput(),
      engagementPooled: {
        engagedShare: 0.5,
        hitRate: 0.4,
        shotsAtNothing: 10,
      },
    };
    const violations = checkActivityInvariant(input);
    // Both the engagement and the aim-accuracy pooled floors are violated.
    expect(violations).toHaveLength(2);
    expect(
      violations.some((v) => v.message.includes('aim-accuracy baseline')),
    ).toBe(true);
    for (const violation of violations) {
      expect(violation.metric).toBe('hitRate');
      expect(violation.seed).toBe('pooled');
      expect(violation.message).toContain('pooled');
      expect(violation.message).toContain('= 0.4');
    }
  });

  it('reports a missing baseline row for a new class or seed', () => {
    const input: ActivityGuardInput = {
      ...validInput(),
      engagementRuns: [
        {
          movementClass: 'a-new-class',
          seed: 7,
          engagedShare: 0.5,
          hitRate: 0.6,
          shotsAtNothing: 10,
        },
      ],
    };
    const violations = checkActivityInvariant(input);
    expect(violations).toHaveLength(1);
    expect(violations[0].metric).toBe('baseline');
    expect(violations[0].message).toContain('a-new-class');
    expect(violations[0].message).toContain('seed 7');
  });
});
