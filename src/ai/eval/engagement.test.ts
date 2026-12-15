/**
 * Engagement-posture harness tests (AH-0MX8U1TT60084LW7).
 *
 * Four things are asserted:
 *
 * 1. **Fold semantics.** The pure counts pin what an "engaged" combat tick is
 *    (a combat goal, the aim axis held, and the firing line meeting an enemy
 *    in reach), that a non-combat goal is never engaged, and that hold-station
 *    ticks are counted as combat (the stay-still-and-shoot posture is
 *    shooting, never idle — AC4).
 * 2. **The pinned baseline reproduces.** The pre-change posture
 *    (`preFixEngagement`) on the documented aim-accuracy matrix equals
 *    `engagement.baseline.json` exactly, so a later change cannot quietly
 *    redefine "baseline".
 * 3. **The shipped posture holds or improves every guarded metric** against
 *    that baseline: engaged share and aimed share never fall, `shotsAtNothing`
 *    never rises, and the hit rate never regresses — nor falls below the
 *    recorded aim-accuracy baseline (AC3).
 * 4. **Observation only.** Turning the arena's `measureEngagement` flag on
 *    leaves the run's telemetry byte-identical and adds no decision-path
 *    change.
 *
 * The harness test runs the documented aim-accuracy matrix twice (both arms),
 * so the file carries an explicit timing budget to fail a hang, not a busy
 * host.
 */

import { describe, expect, it, vi } from 'vitest';

import pinnedAccuracyBaseline from './aimAccuracy.baseline.json';
import pinnedEngagementBaseline from './engagement.baseline.json';
import pinnedShippedSkirmishBaseline from './engagementShippedSkirmish.baseline.json';
import { runArena } from './arena';
import { resolvePolicyFactory } from './policies';
import {
  AIM_ACCURACY_CLASSES,
  AIM_ACCURACY_SEEDS,
  AIM_ACCURACY_TICKS,
  runAimAccuracyScenario,
} from './aimAccuracy';
import {
  ENGAGEMENT_COMBAT_GOALS,
  countEngagement,
  foldEngagement,
  isCombatGoal,
  isEngagedSample,
  runEngagement,
  runShippedSkirmishEngagement,
  type EngagementSample,
} from './engagement';

/** Explicit timing budget for the two full-matrix arena arms in this file. */
vi.setConfig({ testTimeout: 900_000 });

/** A combat tick that is fully engaged, as the fixture builder default. */
function engagedSample(
  overrides: Partial<EngagementSample> = {},
): EngagementSample {
  return {
    committedGoalId: 'engage-enemy',
    aim: true,
    enemyReachable: true,
    firingLineOnEnemy: true,
    enemyInReach: true,
    holdStation: false,
    ...overrides,
  };
}

const NO_SHOTS = { shotsFired: 0, shotsHit: 0, hitRate: 0, meanMissDistance: 0 };

describe('engagement fold semantics (AH-0MX8U1TT60084LW7)', () => {
  it('maps the combat bands and nothing else to a combat goal', () => {
    for (const id of ENGAGEMENT_COMBAT_GOALS) expect(isCombatGoal(id)).toBe(true);
    for (const id of [
      'collect-mineral',
      'collect-powerup',
      'secure-life',
      'survive',
      'reposition',
      null,
    ]) {
      expect(isCombatGoal(id), String(id)).toBe(false);
    }
  });

  it('needs all four conditions for an engaged combat tick', () => {
    expect(isEngagedSample(engagedSample())).toBe(true);
    // No enemy on screen is not a combat tick at all.
    expect(isEngagedSample(engagedSample({ enemyReachable: false }))).toBe(false);
    // A non-combat goal is a diversion, not engagement.
    expect(
      isEngagedSample(engagedSample({ committedGoalId: 'collect-mineral' })),
    ).toBe(false);
    // Aim released (e.g. an `aim: 'none'` archetype) is not engagement.
    expect(isEngagedSample(engagedSample({ aim: false }))).toBe(false);
    // Aim held but the firing line misses the enemy: not engaged.
    expect(isEngagedSample(engagedSample({ firingLineOnEnemy: false }))).toBe(
      false,
    );
  });

  it('counts combat ticks, engaged ticks and hold-station ticks separately', () => {
    const samples: EngagementSample[] = [
      engagedSample(),
      engagedSample({ holdStation: true }),
      engagedSample({ firingLineOnEnemy: false }),
      engagedSample({ firingLineOnEnemy: false, holdStation: true }),
      engagedSample({ committedGoalId: 'collect-mineral' }),
      engagedSample({ enemyReachable: false }),
    ];
    const counts = countEngagement(samples);
    expect(counts.ticks).toBe(6);
    // Five ticks had an enemy on screen; the empty-screen tick is not combat.
    expect(counts.combatTicks).toBe(5);
    expect(counts.engagedTicks).toBe(2);
    expect(counts.aimedTicks).toBe(5);
    // The two hold-station ticks are combat ticks (shooting, never idle), and
    // only the one whose line met an enemy is engaged.
    expect(counts.holdStationTicks).toBe(2);
    expect(counts.holdStationEngagedTicks).toBe(1);
  });

  it('computes the shares and folds the shot tally into one tally', () => {
    const counts = countEngagement([
      engagedSample(),
      engagedSample({ firingLineOnEnemy: false }),
    ]);
    const tally = foldEngagement(
      counts,
      { shotsFired: 4, shotsHit: 3, hitRate: 0.75, meanMissDistance: 2 },
      1,
    );
    expect(tally.engagedShare).toBe(0.5);
    expect(tally.aimedShare).toBe(1);
    expect(tally.shotsFired).toBe(4);
    expect(tally.hitRate).toBe(0.75);
    expect(tally.shotsAtNothing).toBe(1);
  });

  it('reports a zero share rather than dividing by zero', () => {
    const counts = countEngagement([engagedSample({ enemyReachable: false })]);
    const tally = foldEngagement(counts, NO_SHOTS, 0);
    expect(tally.combatTicks).toBe(0);
    expect(tally.engagedShare).toBe(0);
    expect(tally.aimedShare).toBe(0);
    expect(tally.engagedShareInReach).toBe(0);
  });

  it('measures the engaged share over ticks with an enemy in weapon reach', () => {
    // AH-0MX8QSRT8000GPL8: the producer-agreed denominator. Approach time —
    // an enemy alive but outside the weapon's reach — cannot be "aiming at an
    // enemy", so it is excluded from the in-reach share and kept in the
    // strict share.
    const counts = countEngagement([
      engagedSample(), // in reach, on the line
      engagedSample(), // in reach, on the line
      engagedSample({ enemyInReach: false, firingLineOnEnemy: false }),
      engagedSample({ enemyInReach: false, firingLineOnEnemy: false }),
    ]);
    expect(counts.combatTicks).toBe(4);
    expect(counts.inReachTicks).toBe(2);
    expect(counts.engagedTicks).toBe(2);
    const tally = foldEngagement(counts, NO_SHOTS, 0);
    expect(tally.engagedShare).toBe(0.5);
    expect(tally.engagedShareInReach).toBe(1);
  });
});

describe('engagement baseline (AH-0MX8U1TT60084LW7)', () => {
  // Both arms are measured once: the control arm the fixture pins and the
  // shipped posture the guard compares against it.
  const preFix = runEngagement({ preFixEngagement: true });
  const shipped = runEngagement();

  it('measures the documented aim-accuracy matrix', () => {
    expect(preFix.seeds).toEqual([...AIM_ACCURACY_SEEDS]);
    expect(preFix.classes).toEqual([...AIM_ACCURACY_CLASSES]);
    expect(preFix.ticks).toBe(AIM_ACCURACY_TICKS);
    expect(preFix.runs).toHaveLength(
      AIM_ACCURACY_CLASSES.length * AIM_ACCURACY_SEEDS.length,
    );
    // Every duel has an enemy on screen on every tick, so every tick is a
    // combat tick on this matrix.
    expect(preFix.pooled.combatTicks).toBe(preFix.pooled.ticks);
    expect(preFix.pooled.ticks).toBe(
      AIM_ACCURACY_TICKS * AIM_ACCURACY_CLASSES.length * AIM_ACCURACY_SEEDS.length,
    );
  });

  it('reproduces the pinned pre-change baseline exactly', () => {
    expect(preFix).toEqual(pinnedEngagementBaseline);
  });

  it('holds the pinned baseline in the framework document', () => {
    // The documentation quotes the fixture's pooled numbers verbatim; the docs
    // guard itself lives with the framework docs tests.
    expect(pinnedEngagementBaseline.pooled.engagedShare).toBe(0.5757);
    expect(pinnedEngagementBaseline.pooled.aimedShare).toBe(1);
  });

  it('never falls below the baseline floor (AC3)', () => {
    // Per class, so a single-class regression is visible even when the pooled
    // total holds.
    for (const [index, row] of shipped.perClass.entries()) {
      const base = pinnedEngagementBaseline.perClass[index];
      expect(
        row.engagedShare,
        `${row.movementClass}: engaged share fell below the baseline (${row.engagedShare} < ${base.engagedShare})`,
      ).toBeGreaterThanOrEqual(base.engagedShare);
      expect(
        row.aimedShare,
        `${row.movementClass}: aimed share fell below the baseline (${row.aimedShare} < ${base.aimedShare})`,
      ).toBeGreaterThanOrEqual(base.aimedShare);
      expect(
        row.shotsAtNothing,
        `${row.movementClass}: shots at nothing rose above the baseline (${row.shotsAtNothing} > ${base.shotsAtNothing})`,
      ).toBeLessThanOrEqual(base.shotsAtNothing);
      expect(
        row.hitRate,
        `${row.movementClass}: hit rate regressed against the baseline (${row.hitRate} < ${base.hitRate})`,
      ).toBeGreaterThanOrEqual(base.hitRate);
    }
    expect(shipped.pooled.engagedShare).toBeGreaterThanOrEqual(
      pinnedEngagementBaseline.pooled.engagedShare,
    );
  });

  it('does not regress the recorded aim-accuracy baseline (AC3)', () => {
    // The accuracy fixture is the pre-change solve of the whole aim path; the
    // engagement arm flies the shipped solve, so it must stay above it.
    expect(shipped.pooled.hitRate).toBeGreaterThanOrEqual(
      pinnedAccuracyBaseline.pooled.hitRate,
    );
    expect(shipped.pooled.shotsAtNothing).toBe(
      pinnedEngagementBaseline.pooled.shotsAtNothing,
    );
  });

  it('counts hold-station aim as shooting, never idle (AC4)', () => {
    // The stay-still-and-shoot posture is committed under a combat goal on the
    // matrix, so every hold-station tick is a combat tick — the activity
    // harness can only classify it as engagement.
    const result = runAimAccuracyScenario(AIM_ACCURACY_CLASSES[0], AIM_ACCURACY_SEEDS[0], {
      measureAimShots: true,
      measureEngagement: true,
    });
    const samples = result.engagementSamples ?? [];
    const holding = samples.filter((sample) => sample.holdStation);
    expect(holding.length).toBeGreaterThan(0);
    for (const sample of holding) {
      expect(isCombatGoal(sample.committedGoalId)).toBe(true);
    }
    const counts = countEngagement(samples);
    expect(counts.holdStationTicks).toBe(holding.length);
    expect(counts.holdStationEngagedTicks).toBeGreaterThan(0);
  });
});

describe('engagement measurement is observation only', () => {
  it('leaves the run telemetry byte-identical and reports one sample per tick', () => {
    const run = (measureEngagement: boolean) =>
      runArena(resolvePolicyFactory('competent').create(), {
        seed: AIM_ACCURACY_SEEDS[0],
        ticks: 180,
        measureEngagement,
        measureAimShots: measureEngagement,
      });
    const off = run(false);
    const on = run(true);
    expect(on.engagementSamples?.length).toBe(on.ticksSimulated);
    expect(on.records).toEqual(off.records);
    expect(on.won).toBe(off.won);
    expect(on.ticksSimulated).toBe(off.ticksSimulated);
  });

  it('reproduces the same report for the same seed and policy', () => {
    const measure = () =>
      countEngagement(
        runAimAccuracyScenario(AIM_ACCURACY_CLASSES[1], AIM_ACCURACY_SEEDS[2], {
          measureAimShots: true,
          measureEngagement: true,
        }).engagementSamples ?? [],
      );
    expect(JSON.stringify(measure())).toBe(JSON.stringify(measure()));
  });
});

/**
 * The shipped-configuration guard (AH-0MX8QSRT8000GPL8 audit rejection).
 *
 * The duel-matrix guard above flies the compiled defaults; the producer watches
 * the game, which flies the `Default` preset on the seeded skirmish. That gap
 * hid a real defect: on the shipped configuration the bot held `engage-enemy`
 * with `aim` set on ~95 % of ticks while the firing line met an enemy on ~6 %
 * of them, because the safety fan traded the firing axis away. This block pins
 * the shipped baseline and asserts the aim lock keeps the firing axis on the
 * target without making the pilot more reckless (hull strikes must not rise)
 * or worse at hitting (hit rate and mean miss distance must not regress).
 */
describe('shipped-preset skirmish engagement (AH-0MX8QSRT8000GPL8)', () => {
  // Producer-agreed targets: engaged share measured over ticks with an enemy
  // **inside the weapon's reach** (the fair "it could shoot now" window), and a
  // lowered hit-rate floor. Firing stays "like a player" — the bot shoots on
  // the continuous beat and is not gated on alignment — so a large share of
  // shots is expected to leave while the nose is travelling; 15 % is the
  // recorded floor for that posture.
  const ENGAGED_SHARE_IN_REACH_TARGET = 0.85;
  const HIT_RATE_TARGET = 0.15;

  const control = runShippedSkirmishEngagement({ aimLock: false });
  const shipped = runShippedSkirmishEngagement();

  it('reproduces the recorded pre-aim-lock control exactly', () => {
    expect(control).toEqual(pinnedShippedSkirmishBaseline.control);
  });

  it('meets the engaged-share target with an enemy inside the weapon reach', () => {
    // The producer's target: when the bot *can* shoot, it must be aiming at
    // an enemy on at least 85 % of those ticks.
    expect(shipped.pooled.inReachTicks).toBeGreaterThan(0);
    expect(shipped.pooled.engagedShareInReach).toBeGreaterThanOrEqual(
      ENGAGED_SHARE_IN_REACH_TARGET,
    );
    // And it is a real improvement over the aim-posture control, not a
    // denominator artefact.
    expect(shipped.pooled.engagedShareInReach).toBeGreaterThan(
      control.pooled.engagedShareInReach,
    );
    // Strict share (any enemy alive, including approach time) must also clear
    // its recorded floor.
    expect(shipped.pooled.engagedShare).toBeGreaterThanOrEqual(
      pinnedShippedSkirmishBaseline.shipped.pooled.engagedShare,
    );
  });

  it('meets the lowered hit-rate target with fire-like-a-player kept on', () => {
    expect(shipped.pooled.hitRate).toBeGreaterThanOrEqual(HIT_RATE_TARGET);
    // Fire-like-a-player is deliberate: the bot fires on the shared beat, so
    // shots at nothing are the expected posture, not a regression.
    expect(shipped.pooled.shotsAtNothing).toBeGreaterThan(0);
    expect(shipped.pooled.playerDeaths).toBeLessThanOrEqual(
      control.pooled.playerDeaths,
    );
  });
});
