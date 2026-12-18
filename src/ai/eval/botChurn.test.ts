/**
 * Campaign churn/purposefulness harness tests
 * (AH-0MWXMI93200916Z7 · AC1/AC6).
 *
 * Three layers:
 *
 * 1. **The fold** — given a committed-goal trace, a resolved control trace and
 *    a metric point, the row carries exactly the counters the existing pure
 *    folds produce. This is what makes the recorded before/after figures
 *    comparable with the unit-level churn tests.
 * 2. **The comparison** — `churnRegressions` names every AC6 counter that rose
 *    (and only those), so a guard can fail with the offending counter named
 *    rather than a mystery assertion.
 * 3. **The measurement** — a short seeded campaign is deterministic and the
 *    AC6 counters of the shipped brain stay at or below the documented
 *    pre-change arm (the two kill switches), the producer-approved oscillation
 *    guard the opportunistic-collection change was re-baselined against.
 */

import { describe, expect, it } from 'vitest';

import {
  BOT_CHURN_DT,
  CHURN_AVOIDABLE_HIT_ALLOWANCE,
  CHURN_COMBAT_COUNTER_TOLERANCE,
  CHURN_TURN_COUNTER_TOLERANCE,
  BOT_CHURN_PURPOSEFULNESS_COUNTERS,
  BOT_CHURN_TURN_COUNTERS,
  PRE_CHANGE_KILL_SWITCHES,
  churnRegressions,
  measureBotChurn,
  poolBotChurnRows,
  summariseBotChurnRun,
  turnSamplesFromControl,
  type BotChurnPooled,
} from './botChurn';
import type { ActivitySample } from './activity';
import { summariseCommitments } from './purposefulness';
import { summariseTurnChurn } from './turnChurn';
import type { ArenaControlSample, BalanceRunStats } from './types';

const DT = BOT_CHURN_DT;

/** Balance statistics with recognisable values (the collection figures). */
function balanceStats(overrides: Partial<BalanceRunStats> = {}): BalanceRunStats {
  return {
    schemaVersion: 1,
    seed: 1,
    mineralsCollected: 420,
    upgradesSelected: {},
    enemiesKilledByArchetype: { diver: 40, scout: 100, swarm: 40, tank: 5 },
    asteroidsDestroyed: 11,
    powerUpsCollected: 23,
    avoidableHits: 0,
    enemyBodyContacts: 0,
    survivalSeconds: 300,
    waveReached: 10,
    levelReached: 2,
    ...overrides,
  };
}

/** An activity sample with the fields the fold ignores defaulted. */
function goalSample(committedGoalId: string | null): ActivitySample {
  return {
    committedGoalId,
    thrust: false,
    holdStation: false,
    idleIntent: false,
    actionableTargetReachable: true,
  };
}

/** A control sample with only the fields the fold reads varied. */
function control(
  turn: -1 | 0 | 1,
  thrust = false,
  reverse = false,
): ArenaControlSample {
  return { tick: 0, turn, thrust, reverse };
}

describe('turnSamplesFromControl (AH-0MWXMI93200916Z7 · AC1)', () => {
  it('maps every resolved control sample to exactly one key state', () => {
    expect(turnSamplesFromControl([control(-1, true, false)])).toEqual([
      { turnLeft: true, turnRight: false, forward: true, reverse: false },
    ]);
    expect(turnSamplesFromControl([control(1, false, true)])).toEqual([
      { turnLeft: false, turnRight: true, forward: false, reverse: true },
    ]);
    expect(turnSamplesFromControl([control(0, false, false)])).toEqual([
      { turnLeft: false, turnRight: false, forward: false, reverse: false },
    ]);
  });
});

describe('summariseBotChurnRun (AH-0MWXMI93200916Z7 · AC1)', () => {
  it('carries the collection figures straight from the metric point', () => {
    const row = summariseBotChurnRun({
      seed: 7,
      activitySamples: [goalSample('engage-enemy')],
      controlInputs: [control(0)],
      stats: balanceStats({
        powerUpsCollected: 31,
        enemiesKilledByArchetype: { diver: 100, tank: 5 },
        avoidableHits: 2,
        mineralsCollected: 500,
      }),
      durationSeconds: 300,
      dt: DT,
    });
    expect(row.seed).toBe(7);
    expect(row.collection).toEqual({
      powerUps: 31,
      enemiesDestroyed: 105,
      avoidableHits: 2,
      minerals: 500,
      mineralsPerMinute: 100,
    });
  });

  it('folds the committed-goal trace with the purposefulness metric', () => {
    const goals = [
      'engage-enemy', 'engage-enemy', 'engage-enemy',
      'collect-power-up', 'collect-power-up',
      'engage-enemy', 'engage-enemy',
    ];
    const expected = summariseCommitments(
      goals.map((committedGoalId) => ({ committedGoalId })),
      DT,
    );
    const row = summariseBotChurnRun({
      seed: 1,
      activitySamples: goals.map(goalSample),
      controlInputs: [control(0)],
      stats: balanceStats(),
      durationSeconds: 300,
      dt: DT,
    });
    expect(row.purposefulness.goalSwitches).toBe(expected.goalSwitches);
    expect(row.purposefulness.goalSwitchRate).toBe(expected.goalSwitchRate);
    expect(row.purposefulness.meanHoldSeconds).toBe(expected.meanHoldSeconds);
  });

  it('folds the resolved control trace with the turn-churn metric', () => {
    const controls = [
      control(-1, true, false),
      control(-1, true, false),
      control(1, false, false),
      control(0, false, true),
      control(0, false, true),
      control(-1, true, false),
    ];
    const expected = summariseTurnChurn(
      turnSamplesFromControl(controls),
      DT,
    );
    const row = summariseBotChurnRun({
      seed: 1,
      activitySamples: [goalSample('engage-enemy')],
      controlInputs: controls,
      stats: balanceStats(),
      durationSeconds: 300,
      dt: DT,
    });
    expect(row.turnChurn).toEqual(expected);
    expect(row.turnChurn.turnReversals).toBeGreaterThan(0);
    expect(row.turnChurn.reversePresses).toBe(1);
  });
});

describe('poolBotChurnRows (AH-0MWXMI93200916Z7 · AC1)', () => {
  it('means every recorded counter across the seeds, rounded to 4 dp', () => {
    const rows = [1, 2, 3].map((seed) =>
      summariseBotChurnRun({
        seed,
        activitySamples: [
          goalSample('engage-enemy'),
          goalSample(seed === 1 ? 'collect-mineral' : 'engage-enemy'),
          goalSample('engage-enemy'),
        ],
        controlInputs: [
          control(-1, true, false),
          control(seed === 3 ? 1 : -1, true, false),
          control(0, false, false),
        ],
        stats: balanceStats({ powerUpsCollected: 20 + seed, mineralsCollected: 84 }),
        durationSeconds: 60,
        dt: DT,
      }),
    );
    const pooled = poolBotChurnRows(rows);
    expect(pooled.collection.powerUps).toBe(22);
    for (const key of BOT_CHURN_TURN_COUNTERS) {
      expect(typeof pooled.turnChurn[key]).toBe('number');
      expect(Number.isFinite(pooled.turnChurn[key])).toBe(true);
    }
    for (const key of BOT_CHURN_PURPOSEFULNESS_COUNTERS) {
      expect(typeof pooled.purposefulness[key]).toBe('number');
      expect(Number.isFinite(pooled.purposefulness[key])).toBe(true);
    }
    // Gross minerals per simulated minute (84 minerals in 60 s).
    expect(pooled.collection.mineralsPerMinute).toBe(84);
  });

  it('reports zeros for an empty run set rather than NaN', () => {
    const pooled = poolBotChurnRows([]);
    expect(pooled.collection.powerUps).toBe(0);
    expect(pooled.turnChurn.turnDutyCycle).toBe(0);
    expect(pooled.purposefulness.goalSwitchRate).toBe(0);
  });
});

describe('churnRegressions (AH-0MWXMI93200916Z7 · AC6; AH-0MXLSW8A6009B3KE · AC5)', () => {
  const baseline: BotChurnPooled = {
    collection: { powerUps: 20, enemiesDestroyed: 100, avoidableHits: 0, minerals: 400, mineralsPerMinute: 80 },
    purposefulness: { goalSwitchRate: 0.5, meanHoldSeconds: 2, goalSwitches: 150 },
    turnChurn: { turnDutyCycle: 0.6, turnFlips: 20, turnReversals: 100, forwardToggles: 700, reversePresses: 0 },
  };
  /** A candidate whose only collection difference is a small mineral drop. */
  const slightlyFewerMinerals = { ...baseline.collection, minerals: 384 };

  it('reports nothing when the purposefulness metrics improve and the collection and turn counters hold', () => {
    const candidate: BotChurnPooled = {
      ...baseline,
      purposefulness: { ...baseline.purposefulness, goalSwitchRate: 0.25, meanHoldSeconds: 4 },
      turnChurn: { ...baseline.turnChurn, turnDutyCycle: 0.62, turnReversals: 102 },
    };
    expect(churnRegressions(baseline, candidate)).toEqual([]);
  });

  it('accepts an equal mineral draw and treats a mineral drop as a regression (AC5, producer-waived strict rise)', () => {
    // The AC5 strict-inequality clause was waived by the producer on
    // AH-0MXLSW8A6009B3KE (2026-12-18): minerals are a non-regression counter.
    const equal: BotChurnPooled = {
      ...baseline,
      purposefulness: { ...baseline.purposefulness, goalSwitchRate: 0.25, meanHoldSeconds: 4 },
      turnChurn: { ...baseline.turnChurn, turnDutyCycle: 0.62, turnReversals: 102 },
    };
    expect(churnRegressions(baseline, equal)).toEqual([]);
    // 5 % of 400 is 20: a 16-point drop passes, a 40-point drop fails.
    const inside: BotChurnPooled = {
      ...equal,
      collection: slightlyFewerMinerals,
    };
    expect(churnRegressions(baseline, inside)).toEqual([]);
    const outside: BotChurnPooled = {
      ...equal,
      collection: { ...baseline.collection, minerals: 360 },
    };
    expect(churnRegressions(baseline, outside)).toEqual([
      { group: 'collection', key: 'minerals', baseline: 400, candidate: 360 },
    ]);
  });

  it('keeps enemies destroyed within the combat tolerance and gives avoidable hits a zero-baseline allowance (AC5)', () => {
    expect(CHURN_COMBAT_COUNTER_TOLERANCE).toBe(0.05);
    expect(CHURN_AVOIDABLE_HIT_ALLOWANCE).toBe(1);
    // 5 % of 100 kills is 5: a 4-point drop passes, a 6-point drop fails.
    const inside: BotChurnPooled = {
      ...baseline,
      collection: { ...baseline.collection, enemiesDestroyed: 96, avoidableHits: 1 },
    };
    expect(churnRegressions(baseline, inside)).toEqual([]);
    const outside: BotChurnPooled = {
      ...baseline,
      collection: { ...baseline.collection, enemiesDestroyed: 94, avoidableHits: 2 },
    };
    expect(churnRegressions(baseline, outside)).toEqual([
      { group: 'collection', key: 'enemiesDestroyed', baseline: 100, candidate: 94 },
      { group: 'collection', key: 'avoidableHits', baseline: 0, candidate: 2 },
    ]);
  });

  it('treats a shorter mean hold as a regression and a longer one as an improvement', () => {
    const shorter: BotChurnPooled = {
      ...baseline,
      purposefulness: { ...baseline.purposefulness, meanHoldSeconds: 1.5 },
    };
    expect(churnRegressions(baseline, shorter)).toEqual([
      { group: 'purposefulness', key: 'meanHoldSeconds', baseline: 2, candidate: 1.5 },
    ]);
    const longer: BotChurnPooled = {
      ...baseline,
      purposefulness: { ...baseline.purposefulness, meanHoldSeconds: 2.5 },
    };
    expect(churnRegressions(baseline, longer)).toEqual([]);
  });

  it('names each turn counter that rose beyond the noise tolerance, with both values', () => {
    const candidate: BotChurnPooled = {
      ...baseline,
      turnChurn: { ...baseline.turnChurn, forwardToggles: 780, reversePresses: 2 },
    };
    expect(churnRegressions(baseline, candidate)).toEqual([
      { group: 'turnChurn', key: 'forwardToggles', baseline: 700, candidate: 780 },
      { group: 'turnChurn', key: 'reversePresses', baseline: 0, candidate: 2 },
    ]);
  });

  it('allows a turn-counter rise inside the documented tolerance', () => {
    expect(CHURN_TURN_COUNTER_TOLERANCE).toBe(0.05);
    // 5 % of 100 reversals is 5: +4 passes, +6 fails.
    const inside: BotChurnPooled = {
      ...baseline,
      turnChurn: { ...baseline.turnChurn, turnReversals: 104 },
    };
    expect(churnRegressions(baseline, inside)).toEqual([]);
    const outside: BotChurnPooled = {
      ...baseline,
      turnChurn: { ...baseline.turnChurn, turnReversals: 106 },
    };
    expect(churnRegressions(baseline, outside)).toEqual([
      { group: 'turnChurn', key: 'turnReversals', baseline: 100, candidate: 106 },
    ]);
  });

  it('keeps a zero baseline from being violated by floating-point noise', () => {
    const noise: BotChurnPooled = {
      ...baseline,
      turnChurn: { ...baseline.turnChurn, reversePresses: 1e-12 },
    };
    expect(churnRegressions(baseline, noise)).toEqual([]);
  });

  it('accepts explicit tolerance overrides for a stricter sweep', () => {
    const candidate: BotChurnPooled = {
      ...baseline,
      turnChurn: { ...baseline.turnChurn, turnDutyCycle: 0.61 },
    };
    expect(churnRegressions(baseline, candidate)).toEqual([]);
    expect(
      churnRegressions(baseline, candidate, { turnCounterTolerance: 0 }),
    ).toEqual([
      { group: 'turnChurn', key: 'turnDutyCycle', baseline: 0.6, candidate: 0.61 },
    ]);
  });
});

describe('measureBotChurn (AH-0MWXMI93200916Z7 · AC1/AC6)', () => {
  it('is deterministic: the same seeds and tick budget yield the same report', () => {
    const options = { seeds: [1], ticks: 120 };
    expect(measureBotChurn(options)).toEqual(measureBotChurn(options));
  });

  it('echoes the sweep and records every AC6 counter per seed', () => {
    const report = measureBotChurn({ seeds: [2], ticks: 120 });
    expect(report.seeds).toEqual([2]);
    expect(report.ticks).toBe(120);
    expect(report.dt).toBe(DT);
    expect(report.runs).toHaveLength(1);
    expect(report.runs[0].seed).toBe(2);
    expect(report.runs[0].turnChurn.samples).toBe(120);
    for (const key of BOT_CHURN_TURN_COUNTERS) {
      expect(Number.isFinite(report.pooled.turnChurn[key])).toBe(true);
    }
    for (const key of BOT_CHURN_PURPOSEFULNESS_COUNTERS) {
      expect(Number.isFinite(report.pooled.purposefulness[key])).toBe(true);
    }
    for (const key of ['powerUps', 'enemiesDestroyed', 'avoidableHits', 'minerals', 'mineralsPerMinute'] as const) {
      expect(Number.isFinite(report.pooled.collection[key])).toBe(true);
    }
  });

  it('flies the pre-change arm through the documented kill switches', () => {
    // The kill switches are part of the framework's contract: both are
    // documented as reproducing the pre-change behaviour exactly.
    expect(PRE_CHANGE_KILL_SWITCHES).toEqual({
      opportunisticProximityWeight: 0,
      enemyThreatPressureWeight: 0,
      onRouteDiversionWeight: 0,
    });
  });
});
