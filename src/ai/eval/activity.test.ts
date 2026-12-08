/**
 * Unit and harness tests for the bot-activity measurement
 * (AH-0MX8U1SF10071ZEF).
 *
 * Four things are asserted:
 *
 * 1. **Summariser semantics.** The pure fold pins the bucket mapping, the
 *    idle definition (idle fallback goal or all-false intent — never a
 *    hold-station aim), actionability gating, shares and the two streak
 *    accounts, on synthetic traces so the rules are testable without a run.
 * 2. **The pinned baseline reproduces.** The shipped compiled-default brain
 *    on the documented seeded matrix equals `activity.baseline.json` exactly,
 *    so a later behaviour change cannot silently redefine "baseline"; the
 *    improvement/guard assertions must compare against the fixture.
 * 3. **Observation only.** Turning the arena's `measureActivity` flag on
 *    leaves the run's telemetry byte-identical and adds no decision-path
 *    change; the same seed reproduces the same activity summary.
 * 4. **The engine seam.** `runEvaluation({ measureActivity: true })` surfaces
 *    each run's summary and the flag is off by default.
 *
 * The harness test runs three real headless 1 800-tick skirmishes, so the file
 * carries an explicit timing budget to fail a hang, not a busy host.
 */

import { readFileSync } from 'node:fs';
import * as path from 'node:path';

import { beforeAll, describe, expect, it, vi } from 'vitest';

import pinnedBaseline from './activity.baseline.json';
import {
  ACTIVITY_DT,
  ACTIVITY_KINDS,
  ACTIVITY_SEEDS,
  ACTIVITY_TICKS,
  IDLE_REACTION_WINDOW_SECONDS,
  classifyActivity,
  drivesIntent,
  foldActivitySummaries,
  holdsStationIntent,
  isActionableTargetReachable,
  isIdleSteeringIntent,
  runActivity,
  summariseActivity,
  type ActivityKind,
  type ActivitySample,
  type ActivitySummary,
} from './activity';
import { runArena } from './arena';
import { runEvaluation } from './engine';
import { resolvePolicyFactory } from './policies';
import type { BotSteeringIntent } from '../botDecision';

/** Explicit timing budget for the three real arena runs in this file. */
vi.setConfig({ testTimeout: 900_000 });

const DT = 0.1;

/** Builds a trace from goal ids, defaulting every flag to "active, actionable". */
function trace(
  goals: readonly (string | null)[],
  overrides: Partial<Omit<ActivitySample, 'committedGoalId'>> = {},
): ActivitySample[] {
  return goals.map((committedGoalId) => ({
    committedGoalId,
    thrust: true,
    holdStation: false,
    idleIntent: false,
    actionableTargetReachable: true,
    ...overrides,
  }));
}

/** The all-false intent the idle fallback returns. */
function idleIntent(): BotSteeringIntent {
  return {
    up: false,
    down: false,
    left: false,
    right: false,
    dirX: 0,
    dirY: 0,
    thrust: false,
    longTravel: false,
  };
}

/** A driving intent. */
function driveIntent(overrides: Partial<BotSteeringIntent> = {}): BotSteeringIntent {
  return { ...idleIntent(), thrust: true, dirX: 1, dirY: 0, ...overrides };
}

describe('activity bucket mapping', () => {
  it('maps every shipped competent goal to its documented bucket', () => {
    const expected: Readonly<Record<string, ActivityKind>> = {
      'collect-mineral': 'collect-mineral',
      'collect-powerup': 'collect-power-up',
      'secure-life': 'collect-power-up',
      'engage-enemy': 'engage-enemy',
      'engage-boss': 'engage-boss',
      'engage-asteroid': 'engage-asteroid',
      survive: 'survive-evade',
      reposition: 'reposition',
    };
    for (const [goal, kind] of Object.entries(expected)) {
      expect(classifyActivity(goal)).toBe(kind);
    }
  });

  it('reports uncommitted and unknown goal ids as other', () => {
    expect(classifyActivity(null)).toBe('other');
    expect(classifyActivity('a-goal-from-the-future')).toBe('other');
  });
});

describe('intent flags', () => {
  it('recognises the all-false idle intent and nothing else', () => {
    expect(isIdleSteeringIntent(idleIntent())).toBe(true);
    expect(isIdleSteeringIntent(driveIntent())).toBe(false);
    expect(isIdleSteeringIntent(driveIntent({ thrust: false }))).toBe(false);
    expect(
      isIdleSteeringIntent({ ...idleIntent(), left: true }),
    ).toBe(false);
  });

  it('separates drive from the hold-station aim posture', () => {
    expect(drivesIntent(driveIntent())).toBe(true);
    expect(drivesIntent(driveIntent({ thrust: false, reverse: true }))).toBe(true);
    expect(holdsStationIntent({ ...idleIntent(), aim: true })).toBe(true);
    expect(holdsStationIntent(driveIntent({ aim: true }))).toBe(false);
  });
});

describe('actionability', () => {
  it('is false only for an empty screen', () => {
    expect(
      isActionableTargetReachable({ enemies: 0, minerals: 0, powerUps: 0 }),
    ).toBe(false);
    for (const field of [
      { enemies: 1, minerals: 0, powerUps: 0 },
      { enemies: 0, minerals: 1, powerUps: 0 },
      { enemies: 0, minerals: 0, powerUps: 1 },
    ]) {
      expect(isActionableTargetReachable(field)).toBe(true);
    }
  });
});

describe('summariseActivity', () => {
  it('splits every tick into exactly one activity bucket', () => {
    const summary = summariseActivity(
      trace([
        'collect-mineral',
        'collect-mineral',
        'collect-powerup',
        'engage-enemy',
        'engage-boss',
        'engage-asteroid',
        'survive',
        'reposition',
        null,
      ]),
      DT,
    );
    expect(summary.ticks).toBe(9);
    expect(summary.counts).toEqual({
      'collect-mineral': 2,
      'collect-power-up': 1,
      'engage-enemy': 1,
      'engage-boss': 1,
      'engage-asteroid': 1,
      'survive-evade': 1,
      reposition: 1,
      other: 1,
    });
    // Shares are fractions of every tick and sum to 1 (within rounding).
    const shareTotal = ACTIVITY_KINDS.reduce(
      (sum, kind) => sum + summary.activeShare[kind],
      0,
    );
    expect(shareTotal).toBeCloseTo(1, 3);
    expect(summary.activeShare['collect-mineral']).toBe(0.2222);
  });

  it('counts an uncommitted all-false tick as idle, but not a driving one', () => {
    const idle = summariseActivity(
      trace([null, null], { thrust: false, idleIntent: true }),
      DT,
    );
    expect(idle.idleTicks).toBe(2);
    expect(idle.idleShare).toBe(1);
    expect(idle.activeShare.other).toBe(1);
    expect(idle.counts.other).toBe(2);

    const driving = summariseActivity(trace([null, null]), DT);
    expect(driving.idleTicks).toBe(0);
    expect(driving.counts.other).toBe(2);
  });

  it('counts the reposition fallback as idle even while it thrusts', () => {
    const summary = summariseActivity(
      trace(['reposition', 'reposition', 'engage-enemy'], { thrust: true }),
      DT,
    );
    expect(summary.counts.reposition).toBe(2);
    expect(summary.idleTicks).toBe(2);
    expect(summary.idleShare).toBe(0.6667);
  });

  it('never counts a hold-station aim as idle', () => {
    const summary = summariseActivity(
      trace(['engage-enemy'], { thrust: false, holdStation: true }),
      DT,
    );
    expect(summary.idleTicks).toBe(0);
    expect(summary.holdStationTicks).toBe(1);
    expect(summary.counts['engage-enemy']).toBe(1);
  });

  it('gates idle-while-actionable on reachability', () => {
    const samples: ActivitySample[] = [
      // idle + actionable → counted
      ...trace(['reposition'], {}),
      // idle + empty screen → idle, not actionable
      ...trace(['reposition'], { actionableTargetReachable: false }),
      // active + actionable → not idle
      ...trace(['engage-enemy'], {}),
      // all-false idle + actionable → counted
      ...trace([null], { thrust: false, idleIntent: true }),
    ];
    const summary = summariseActivity(samples, DT);
    expect(summary.idleTicks).toBe(3);
    expect(summary.idleWhileActionableTicks).toBe(2);
  });

  it('accounts the longest idle and idle-while-actionable streaks in seconds', () => {
    const samples: ActivitySample[] = [
      ...trace(['reposition', 'reposition'], {}), // idle 2 ticks, actionable
      ...trace(['engage-enemy'], {}), // breaks both streaks
      ...trace(['reposition'], { actionableTargetReachable: false }), // idle only
      ...trace(['reposition', 'reposition', 'reposition'], {}), // idle 3, actionable
      ...trace(['survive'], {}), // breaks both
    ];
    const summary = summariseActivity(samples, DT);
    // The non-actionable idle tick still continues the idle streak, so the
    // longest idle run is 1 + 3 = 4 ticks; only the actionable streak breaks.
    expect(summary.longestIdleStreakSeconds).toBeCloseTo(4 * DT, 6);
    expect(summary.longestIdleWhileActionableStreakSeconds).toBeCloseTo(
      3 * DT,
      6,
    );

    // A non-actionable idle tick ends the actionable streak even though the
    // idle streak continues.
    const broken = summariseActivity(
      [
        ...trace(['reposition', 'reposition'], {}),
        ...trace(['reposition'], { actionableTargetReachable: false }),
        ...trace(['reposition'], {}),
      ],
      DT,
    );
    expect(broken.longestIdleStreakSeconds).toBeCloseTo(4 * DT, 6);
    expect(broken.longestIdleWhileActionableStreakSeconds).toBeCloseTo(
      2 * DT,
      6,
    );
  });

  it('scales streak seconds from the injected tick duration only', () => {
    const samples = trace(['reposition', 'reposition', 'reposition']);
    const fast = summariseActivity(samples, 1 / 60);
    const slow = summariseActivity(samples, 1 / 30);
    expect(fast.longestIdleStreakSeconds).toBeCloseTo(3 / 60, 6);
    expect(slow.longestIdleStreakSeconds).toBeCloseTo(3 / 30, 6);
    // A non-positive or missing duration cannot invent seconds.
    expect(summariseActivity(samples, 0).longestIdleStreakSeconds).toBe(0);
    expect(summariseActivity(samples, Number.NaN).idleShare).toBe(1);
  });

  it('treats an empty trace as a zero measurement', () => {
    const summary = summariseActivity([], DT);
    expect(summary.ticks).toBe(0);
    expect(summary.idleShare).toBe(0);
    expect(summary.activeShare['collect-mineral']).toBe(0);
    expect(summary.longestIdleStreakSeconds).toBe(0);
  });

  it('is deterministic for the same trace and duration', () => {
    const samples = trace(['reposition', 'engage-enemy', null, 'engage-boss']);
    expect(JSON.stringify(summariseActivity(samples, DT))).toBe(
      JSON.stringify(summariseActivity(samples, DT)),
    );
  });
});

describe('foldActivitySummaries', () => {
  it('adds counts, recomputes pooled shares and keeps the longest streak', () => {
    const a = summariseActivity(trace(['reposition', 'engage-enemy']), DT);
    const b = summariseActivity(
      trace(['reposition', 'reposition', 'reposition']),
      DT,
    );
    const pooled = foldActivitySummaries([a, b]);
    expect(pooled.ticks).toBe(5);
    expect(pooled.idleTicks).toBe(4);
    expect(pooled.counts.reposition).toBe(4);
    expect(pooled.counts['engage-enemy']).toBe(1);
    expect(pooled.activeShare.reposition).toBeCloseTo(4 / 5, 6);
    expect(pooled.longestIdleStreakSeconds).toBeCloseTo(3 * DT, 6);
    expect(pooled.idleWhileActionableTicks).toBe(4);
  });
});

describe('activity baseline (AH-0MX8U1SF10071ZEF)', () => {
  /** The measured report, computed once for every assertion in this file. */
  let report: ReturnType<typeof runActivity>;

  beforeAll(() => {
    report = runActivity();
  });

  it('measures the documented seed matrix', () => {
    expect(report.seeds).toEqual([...ACTIVITY_SEEDS]);
    expect(report.ticks).toBe(ACTIVITY_TICKS);
    expect(report.dt).toBe(ACTIVITY_DT);
    expect(report.runs.map((run) => run.seed)).toEqual([...ACTIVITY_SEEDS]);
    for (const run of report.runs) {
      expect(run.ticks).toBe(ACTIVITY_TICKS);
      const shareTotal = ACTIVITY_KINDS.reduce(
        (sum, kind) => sum + run.activeShare[kind],
        0,
      );
      expect(shareTotal).toBeCloseTo(1, 3);
    }
  });

  it('reproduces the pinned baseline exactly', () => {
    expect(report).toEqual(pinnedBaseline);
  });

  it('publishes a per-run activity mix with the shipped bot busy on the matrix', () => {
    // The recorded observation: on the seeded skirmish the shipped bot is
    // engaged (collect/engage/evade) on every tick, so the idle share is zero.
    // The fixture is the before/after reference for the later invariant.
    expect(report.pooled.idleTicks).toBe(0);
    expect(report.pooled.idleShare).toBe(0);
    expect(report.pooled.idleWhileActionableTicks).toBe(0);
    expect(report.pooled.counts['collect-mineral']).toBeGreaterThan(0);
    expect(report.pooled.counts['engage-enemy']).toBeGreaterThan(0);
    expect(report.pooled.counts['survive-evade']).toBeGreaterThan(0);
    expect(report.pooled.holdStationTicks).toBeGreaterThan(0);
  });

  it('never idles while a target is actionable (AH-0MX8U1T4T006UYOG · AC1)', () => {
    // The later invariant the baseline exists to guard: whenever an enemy,
    // mineral or power-up was reachable the committed goal was an active one,
    // so the idle-while-actionable count is zero on every documented seed and
    // the longest such streak is bounded by the reaction window (in fact 0).
    for (const run of report.runs) {
      expect(run.idleWhileActionableTicks).toBe(0);
      expect(run.longestIdleWhileActionableStreakSeconds).toBe(0);
      expect(run.longestIdleWhileActionableStreakSeconds).toBeLessThanOrEqual(
        IDLE_REACTION_WINDOW_SECONDS,
      );
      // The sweep may legitimately be the committed goal on an empty screen;
      // on this matrix something is always actionable, so even the plain idle
      // streak stays inside the reaction window.
      expect(run.longestIdleStreakSeconds).toBeLessThanOrEqual(
        IDLE_REACTION_WINDOW_SECONDS,
      );
    }
    expect(report.pooled.idleWhileActionableTicks).toBe(0);
    expect(report.pooled.longestIdleWhileActionableStreakSeconds).toBe(0);
  });

  it('records the baseline in the framework document', () => {
    const doc = readFileSync(
      path.resolve(process.cwd(), 'docs/BOT_FRAMEWORK.md'),
      'utf8',
    );
    for (const text of [
      '### 9.15 Measure bot activity and idle share',
      'src/ai/eval/activity.ts',
      'src/ai/eval/activity.baseline.json',
      'idleWhileActionableTicks',
      'longestIdleStreakSeconds',
      'ACTIVITY_KINDS',
    ]) {
      expect(doc).toContain(text);
    }
    // The pooled shares are quoted verbatim from the fixture.
    expect(doc).toContain('48.00');
    expect(doc).toContain('47.41');
    expect(doc).toContain('4.59');
  });
});

describe('activity measurement is observation only', () => {
  it('leaves the run telemetry byte-identical and reports one sample per tick', () => {
    const off = runArena(resolvePolicyFactory('competent').create(), {
      seed: ACTIVITY_SEEDS[0],
      ticks: 180,
    });
    const on = runArena(resolvePolicyFactory('competent').create(), {
      seed: ACTIVITY_SEEDS[0],
      ticks: 180,
      measureActivity: true,
    });
    expect(JSON.stringify(on.records)).toBe(JSON.stringify(off.records));
    expect(on.ticksSimulated).toBe(off.ticksSimulated);
    expect(off.activitySamples).toBeUndefined();
    expect(on.activitySamples).toHaveLength(on.ticksSimulated);
  });

  it('samples the committed goal and the live reachability each tick', () => {
    const result = runArena(resolvePolicyFactory('competent').create(), {
      seed: ACTIVITY_SEEDS[0],
      ticks: 120,
      measureActivity: true,
    });
    const samples = result.activitySamples ?? [];
    expect(samples.length).toBeGreaterThan(0);
    const knownGoals = new Set([
      'survive',
      'secure-life',
      'engage-boss',
      'collect-mineral',
      'collect-powerup',
      'engage-enemy',
      'engage-asteroid',
      'reposition',
    ]);
    for (const sample of samples) {
      if (sample.committedGoalId !== null) {
        expect(knownGoals.has(sample.committedGoalId)).toBe(true);
      }
    }
    expect(samples.some((sample) => sample.actionableTargetReachable)).toBe(true);
  });

  it('reproduces the same summary for the same seed and policy', () => {
    const run = () =>
      runArena(resolvePolicyFactory('competent').create(), {
        seed: ACTIVITY_SEEDS[1],
        ticks: 180,
        measureActivity: true,
      });
    const first = summariseActivity(run().activitySamples ?? [], ACTIVITY_DT);
    const second = summariseActivity(run().activitySamples ?? [], ACTIVITY_DT);
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
  });
});

describe('engine activity seam', () => {
  it('surfaces a per-run activity summary only when requested', () => {
    const off = runEvaluation(resolvePolicyFactory('competent'), {
      seeds: [ACTIVITY_SEEDS[0]],
      ticks: 120,
    });
    expect(off.runs[0].activity).toBeUndefined();

    const on = runEvaluation(resolvePolicyFactory('competent'), {
      seeds: [ACTIVITY_SEEDS[0]],
      ticks: 120,
      measureActivity: true,
    });
    const activity = on.runs[0].activity as ActivitySummary | undefined;
    expect(activity).toBeDefined();
    expect(activity?.ticks).toBe(120);
    expect(activity?.idleTicks).toBeLessThanOrEqual(activity?.ticks ?? 0);
    const shareTotal = ACTIVITY_KINDS.reduce(
      (sum, kind) => sum + (activity?.activeShare[kind] ?? 0),
      0,
    );
    expect(shareTotal).toBeCloseTo(1, 3);
    // The activity seam does not change the run's telemetry or report.
    expect(on.runs[0].records).toEqual(off.runs[0].records);
    expect(on.report).toEqual(off.report);
  });
});
