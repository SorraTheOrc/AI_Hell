/**
 * Tests for the headless ring-timing harness (AH-0MVUXCBQY001ESWT).
 *
 * The suite has two halves, on purpose:
 *
 * - **Model tests** drive {@link simulateRingTiming} with an injected
 *   deployment runner, so the ordering, the retry/exposure allowances, the
 *   determinism of the *model* and the budget verdict are pinned exactly and
 *   cheaply.
 * - **Arena tests** run the real harness against the real headless arena —
 *   the design's evidence (intake assumption A1): the same seed twice produces
 *   the same summed duration, the ring-1 grind sits **within-tolerance** of
 *   its derived 30–90 window and the ring-2 grind sits **within-tolerance** of
 *   its derived 60–180 window on the shipped one-level deployment
 *   (AH-0MWHU5AV800969NA, re-measured under the game-faithful mineral economy
 *   by AH-0MWT5CRJ600382MS), and the rush line is measurably faster but
 *   riskier than the grind.
 *
 * The ring-1 / ring-2 grind verdicts are pinned **literally** against the
 * committed artifact (`docs/dev/ring-timing-baseline.json`), so a future
 * re-measurement cannot move the derived budgets' standing silently: both
 * rulings are tracked as separate rebalancing items
 * (AH-0MWFDQ9EY004NO4X ring 1, AH-0MWFDQCFV007BZE5 ring 2).
 *
 * Every assertion is about observable report values, never about how the
 * module is written.
 */

import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { resolveHexCapture, resolveHexGrant } from '../../core/hangarWar/captureCycle';
import { createRingState } from '../../core/hangarWar/hexRing';
import {
  HEX_AGGRESSION_RAMP_PER_RING,
  deploymentAggressionFor,
  hexDifficultyProfile,
} from '../../core/hangarWar/hexDifficulty';
import { createDefaultPayload } from '../../core/hangarWar/hangarWarStore';
import type { HexRingDefinition } from '../../core/hangarWar/hexRing';
import {
  GENERATED_RING_DEFINITIONS as HEZ_RING_ONE_ALL,
  generatedRingDefinitions,
} from '../../core/hangarWar/__fixtures__/generatedRings';
import { CORE_MINERAL_EQUIVALENT } from '../../core/hangarWar/hangarEconomy';
import {
  DEPLOYMENT_WAVE_COUNT,
  truncateCampaignForDeployment,
} from '../../scenes/hangarWar/hangarDeployment';
import { getLevelDefinition } from '../../waves/Formations';
import { runArena } from './arena';
import { loadBalanceConfig } from './balanceConfig';
import { resolvePolicyFactory } from './policies';
import type { TelemetryEventRecord } from './types';
import {
  DEFAULT_BETWEEN_SORTIE_MINUTES,
  DEFAULT_RING_TIMING_DT,
  HEX_TIMING_TARGET,
  RING_DEPLOYMENT_TICKS,
  RING_TIMING_TARGETS,
  RING_TIMING_TOLERANCE_PERCENT,
  createArenaDeploymentRunner,
  createOneLevelArenaDeploymentRunner,
  buildOneLevelIncomeArtifact,
  buildOneLevelIncomeLine,
  incomeDivergenceProbeRequest,
  measureIncomeDivergenceProbes,
  ONE_LEVEL_INCOME_ARTIFACT_COMMAND,
  ONE_LEVEL_INCOME_ARTIFACT_VERSION,
  INCOME_DIVERGENCE_PROBE_RINGS,
  INCOME_DIVERGENCE_PROBE_SEED,
  derivePerDeploymentIncome,
  deriveRingTimingTarget,
  deriveUnlockPace,
  evaluateRingTimingBudget,
  formatIncomeReport,
  formatRingTimingReport,
  planRingDeployments,
  resolveDeploymentLoadout,
  ringEntryOwnership,
  ringTimingHexCount,
  ringTimingHexes,
  simulateRingTiming,
  withCapturedGrant,
  type PerDeploymentIncome,
  type OneLevelIncomeArtifact,
  type RingDeploymentLoadout,
  type RingDeploymentRequest,
  type RingDeploymentRunner,
  type RingLoadoutOwnership,
} from './ringTiming';

/** A minimal authored hex for model tests (only the fields the model reads). */
function hex(
  id: string,
  baseAggression: number,
  weaponHex = false,
): HexRingDefinition {
  return {
    id,
    q: 0,
    r: 0,
    ringIndex: 1,
    boss: `boss-${id}`,
    strengths: ['cannon'],
    weaknesses: ['nova'],
    grants: `grant-${id}`,
    weaponHex,
    baseAggression,
  };
}

/** A six-hex ring with the authored aggressions 2, 1, 3, 2, 4, 6. */
function modelRing(): HexRingDefinition[] {
  return [
    hex('hex-1', 2),
    hex('hex-2', 1),
    hex('hex-3', 3),
    hex('hex-4', 2),
    hex('hex-5', 4),
    hex('hex-6', 6, true),
  ];
}

/**
 * A runner that reports a fixed 300-second captured run for aggressions below
 * `riskyFrom`, and a 30-second lost run at or above it.
 */
function fakeRunner(riskyFrom = Number.POSITIVE_INFINITY): RingDeploymentRunner {
  return (request: RingDeploymentRequest) =>
    request.aggression >= riskyFrom
      ? { seconds: 30, captured: false, minerals: 5, hits: 3 }
      : { seconds: 300, captured: true, minerals: 18, hits: 0 };
}

/** Ring 1's authored definitions (the shipped capture-cycle data). */
const HEZ_RING_ONE = HEZ_RING_ONE_ALL.filter((entry) => entry.ringIndex === 1);

describe('ring timing: authored ring and deployment plan', () => {
  it('measures the generated rings (ring 1 = 6 hexes, ring 2 = 12, ring 3 = 18)', () => {
    expect(ringTimingHexes(1)).toHaveLength(6);
    expect(ringTimingHexes(2)).toHaveLength(12);
    expect(ringTimingHexes(3)).toHaveLength(18);
  });

  it('the grind plays every hex weakest-aggression-first, weapon hex last', () => {
    const { played, exposed } = planRingDeployments(modelRing(), 'grind');
    expect(played.map((entry) => entry.baseAggression)).toEqual([1, 2, 2, 3, 4, 6]);
    expect(played[played.length - 1].weaponHex).toBe(true);
    expect(exposed).toEqual([]);
  });

  it('the rush takes the weapon hex first and leaves the rest exposed', () => {
    const { played, exposed } = planRingDeployments(modelRing(), 'rush');
    expect(played.map((entry) => entry.id)).toEqual(['hex-6']);
    expect(exposed.map((entry) => entry.id).sort()).toEqual([
      'hex-1',
      'hex-2',
      'hex-3',
      'hex-4',
      'hex-5',
    ]);
  });

  it('the modelled rush is a legal play sequence (AH-0MVXSHAS100010S0)', () => {
    // The rush the harness measures must be reachable in the shipped capture
    // cycle: taking only the weapon hex has to open the next ring, or the
    // measured rush line would be a strategy no player can play.
    const ring = createRingState(1, HEZ_RING_ONE);
    const capstone = planRingDeployments(HEZ_RING_ONE, 'rush').played[0];
    expect(capstone.weaponHex).toBe(true);

    const captured = resolveHexCapture(
      { ...createDefaultPayload(), ring },
      {
        hexId: capstone.id,
        defenderHullId: 'hull-1',
        salvage: {
          runId: 'rush-proof',
          checkpointId: 'run-end',
          minerals: 0,
          cores: 0,
        },
        // Both rings authored: ring 2 must be generatable for the push to open.
        definitions: HEZ_RING_ONE_ALL,
      },
    );

    expect(captured.ok).toBe(true);
    expect(captured.ringAdvanced).toBe(true);
    expect(captured.ringIndex).toBe(2);
    // ... and the ring is not secured: the rush really did leave it exposed.
    expect(captured.ringSecured).toBe(false);
  });
});

describe('ring timing: the measured + modelled play time', () => {
  it('sums the measured runs and the between-sortie allowance for a safe ring', () => {
    const report = simulateRingTiming({
      ringIndex: 1,
      strategy: 'grind',
      seeds: [4],
      hexes: modelRing(),
      runDeployment: fakeRunner(),
    });
    const run = report.runs[0];
    // 6 deployments × 300 s = 30 min measured, plus 6 × 2 min between sorties.
    expect(run.deploymentMinutes).toBeCloseTo(30, 5);
    expect(run.betweenSortieMinutes).toBe(
      6 * DEFAULT_BETWEEN_SORTIE_MINUTES,
    );
    expect(run.retryMinutes).toBe(0);
    expect(run.totalMinutes).toBeCloseTo(42, 5);
    expect(run.losses).toBe(0);
    expect(run.ringSecured).toBe(true);
    expect(run.salvageBanked).toBe(6 * 18);
    expect(run.salvageForfeited).toBe(0);
  });

  it('charges one modelled retry per lost deployment and forfeits its salvage', () => {
    const report = simulateRingTiming({
      ringIndex: 1,
      strategy: 'grind',
      seeds: [1],
      hexes: modelRing(),
      runDeployment: fakeRunner(3),
    });
    const run = report.runs[0];
    // Aggressions 3, 4 and 6 are lost: 3 losses × 1 retry, each replaying the
    // SAME deployment at its measured 0.5 min (never the retired flat window).
    expect(run.losses).toBe(3);
    expect(run.retryMinutes).toBe(3 * (30 / 60));
    expect(run.salvageForfeited).toBe(3 * 5);
    expect(run.salvageBanked).toBe(3 * 18);
    // 3 safe runs × 5 min + 3 lost runs × 0.5 min + 3 measured retries ×
    // 0.5 min + 6 × 2 min between sorties.
    expect(run.totalMinutes).toBeCloseTo(3 * 5 + 3 * 0.5 + 3 * 0.5 + 12, 5);
    expect(run.ringSecured).toBe(true);
  });

  it('charges the rush line the expected re-capture work for its exposed hexes', () => {
    const report = simulateRingTiming({
      ringIndex: 1,
      strategy: 'rush',
      seeds: [1],
      hexes: modelRing(),
      runDeployment: fakeRunner(3),
      retakeChancePercent: 50,
    });
    const run = report.runs[0];
    // The weapon hex (aggression 6) is lost: 0.5 min measured, replayed once
    // at its own measured 0.5 min.
    expect(run.deployments).toHaveLength(1);
    expect(run.exposedHexes).toBe(5);
    expect(run.expectedRetakes).toBe(2.5);
    // 2.5 expected retakes × (the line's measured mean 0.5-min deployment +
    // the 2-minute visit) — never the retired 5-minute window.
    expect(run.retakeMinutes).toBeCloseTo(2.5 * (0.5 + 2), 5);
    expect(run.totalMinutes).toBeCloseTo(0.5 + 0.5 + 2 + 2.5 * (0.5 + 2), 5);
    expect(run.ringSecured).toBe(false);
  });

  it('resolves every deployment through the shipped aggression → level mapping', () => {
    const report = simulateRingTiming({
      ringIndex: 1,
      strategy: 'grind',
      seeds: [1],
      hexes: modelRing(),
      runDeployment: fakeRunner(),
    });
    const deployments = report.runs[0].deployments;
    deployments.forEach((deployment) => {
      expect(deployment.level).toBe(
        hexDifficultyProfile(deployment.aggression).level,
      );
    });
    expect(deployments.length).toBe(6);
  });

  it('ramps each deployment from the ring capture progress (AH-0MWFDQ9EY004NO4X)', () => {
    // The producer's ruling: a ring is relatively low at 0 owned hexes and
    // rises "a little" with each hex taken in it. The model measures the SAME
    // rule the game's deployment builder applies, so a capture raises every
    // later deployment in the ring (up to the authored per-ring ramp) while a
    // lost deployment raises nothing.
    const report = simulateRingTiming({
      ringIndex: 1,
      strategy: 'grind',
      seeds: [1],
      hexes: modelRing(),
      // Aggression 3+ is lost, so the first three hexes are taken and the
      // range stalls at three held hexes for the rest of the ring.
      runDeployment: fakeRunner(3),
    });
    const deployments = report.runs[0].deployments;
    const played = planRingDeployments(modelRing(), 'grind').played;
    deployments.forEach((deployment, index) => {
      expect(deployment.hexId).toBe(played[index].id);
      expect(deployment.baseAggression).toBe(played[index].baseAggression);
      // Held count is read BEFORE the sortie's own capture is applied.
      expect(deployment.heldInRing).toBe(Math.min(index, 3));
      expect(deployment.aggression).toBe(
        deploymentAggressionFor(
          played[index].baseAggression,
          deployment.heldInRing,
          modelRing().length,
        ),
      );
    });
    // The ramp is real: the ring's tail is harder than its authored value once
    // three hexes are held, and never more than the authored per-ring step.
    expect(deployments[3].aggression).toBeGreaterThan(
      deployments[3].baseAggression,
    );
    expect(
      deployments[5].aggression - deployments[5].baseAggression,
    ).toBeLessThanOrEqual(HEX_AGGRESSION_RAMP_PER_RING);
  });

  it('aggregates several seeds into a min/mean/max summary', () => {
    const report = simulateRingTiming({
      ringIndex: 1,
      strategy: 'grind',
      seeds: [1, 2, 3],
      hexes: modelRing(),
      runDeployment: fakeRunner(),
    });
    expect(report.seeds).toEqual([1, 2, 3]);
    expect(report.runs).toHaveLength(3);
    expect(report.summary.totalMinutes.count).toBe(3);
    expect(report.summary.totalMinutes.mean).toBeCloseTo(42, 5);
    expect(report.summary.totalMinutes.min).toBeCloseTo(42, 5);
    expect(report.summary.totalMinutes.max).toBeCloseTo(42, 5);
    expect(report.summary.ringSecuredRuns).toBe(3);
  });
});

describe('ring timing: the deployment loadout model (AH-0MW9QA2YC009PSF5)', () => {
  it('enters ring 1 with the starter kit and the bare cannon', () => {
    const ownership = ringEntryOwnership(1);
    // The fleet owns the starter hull and no catalogue weapon, so the run
    // starts with the bare cannon (AH-0MVZJ6V1J001DA9D, AH-0MXBCFE36007SV9C).
    expect(ownership.hulls).toEqual(['hull-1']);
    expect(ownership.weapons).toEqual([]);
    expect(ownership.modifiers).toEqual([]);

    const loadout = resolveDeploymentLoadout(ownership);
    expect(loadout.hullId).toBe('hull-1');
    expect(loadout.lives).toBe(3);
    expect(loadout.speedMultiplier).toBe(1);
    expect(loadout.weapons).toEqual([]);
  });

  it('enters ring 2 with every ring-1 grant, the strongest hull and the extra life', () => {
    const ownership = ringEntryOwnership(2);
    // `hull-4` (the ring-1 special reward, AH-0MWJ51KUS005WQK6) joins the
    // owned set; `core-bank` is no longer granted (the special converted it).
    expect(ownership.hulls).toEqual(['hull-1', 'hull-3']);
    // Grants are earned in the line's plan order (weakest aggression first),
    // from the generated ring-1 definitions for the harness content seed; the
    // generated ring grants a hull (`hull-3`) and five weapons (no modifier).
    expect(ownership.weapons).toEqual([
      'nova',
      'ricochet',
      'mortar',
      'arc',
      'shard_swarm',
    ]);
    expect(ownership.modifiers).toEqual([]);

    const loadout = resolveDeploymentLoadout(ownership);
    // `hull-3` (the ring-1 special reward) is the best owned *run* hull;
    // defence only matters for a bot left behind.
    expect(loadout.hullId).toBe('hull-3');
    expect(loadout.lives).toBe(5);
    expect(loadout.speedMultiplier).toBe(0.8);
    expect(loadout.weapons).toEqual([
      { id: 'nova', ownedLevel: 1 },
      { id: 'ricochet', ownedLevel: 1 },
      { id: 'mortar', ownedLevel: 1 },
      { id: 'arc', ownedLevel: 1 },
      { id: 'shard_swarm', ownedLevel: 1 },
    ]);
  });

  it('derives the ring-2 entry ownership from the authored ring-1 grants', () => {
    // The expectation is folded from the **authored** grants through the
    // shipped `resolveHexGrant` alias rule, not restated as a literal list: if
    // a ring-1 grant is re-authored (a weapon swapped, a hex added) this test
    // fails instead of silently pinning stale data.
    const expected = {
      hulls: new Set(['hull-1']),
      weapons: new Set<string>(),
      modifiers: new Set<string>(),
    };
    for (const deployment of planRingDeployments(
      ringTimingHexes(1),
      'grind',
    ).played) {
      const grant = resolveHexGrant(deployment.grants);
      if (grant === null) continue;
      if (grant.kind === 'weapon') {
        expected.weapons.add(grant.weaponId ?? grant.entryId);
      } else if (grant.kind === 'hull') {
        expected.hulls.add(grant.entryId);
      } else {
        expected.modifiers.add(grant.entryId);
      }
    }

    const ownership = ringEntryOwnership(2);
    expect([...ownership.hulls].sort()).toEqual([...expected.hulls].sort());
    expect([...ownership.weapons].sort()).toEqual([...expected.weapons].sort());
    expect([...ownership.modifiers].sort()).toEqual(
      [...expected.modifiers].sort(),
    );
    // The authored data really does grant something, so the derivation above
    // cannot pass vacuously if the grants were removed.
    expect(expected.weapons.size).toBeGreaterThan(0);
    expect(expected.hulls.size).toBeGreaterThan(1);
  });

  it('enters ring 2 on the rush line with the earned loadout and nothing more', () => {
    const report = simulateRingTiming({
      ringIndex: 2,
      strategy: 'rush',
      seeds: [1],
      runDeployment: fakeRunner(),
    });
    const entry = resolveDeploymentLoadout(ringEntryOwnership(2));

    expect(report.entryLoadout).toEqual(entry);
    // The rush line plays the weapon hex and pushes on, so its single ring-2
    // deployment launches with the ring-entry loadout — no within-ring growth.
    const run = report.runs[0];
    expect(run.deployments).toHaveLength(1);
    expect(run.deployments[0].loadout).toEqual(entry);
  });

  it('earns a captured hex grant for the deployments that follow it', () => {
    const entry = ringEntryOwnership(1);
    // hex-r1-1 grants `hull-2`; hex-r1-6 grants `waveLaser` → `wave_laser`.
    const afterHull = withCapturedGrant(entry, 'hull-2');
    expect(afterHull.hulls).toEqual(['hull-1', 'hull-2']);
    expect(resolveDeploymentLoadout(afterHull).lives).toBe(4);

    const afterWeapon = withCapturedGrant(entry, 'waveLaser');
    expect(afterWeapon.weapons).toEqual(['wave_laser']);
    expect(resolveDeploymentLoadout(afterWeapon).weapons).toEqual([
      { id: 'wave_laser', ownedLevel: 1 },
    ]);

    // Idempotent and total: a re-capture or a blank grant changes nothing.
    expect(withCapturedGrant(afterWeapon, 'waveLaser')).toEqual(afterWeapon);
    expect(withCapturedGrant(entry, '')).toEqual(entry);
    // The input ownership is never mutated.
    expect(entry.weapons).toEqual([]);
  });

  it('applies the earned grants progressively, in the line’s play order', () => {
    // A synthetic ring whose hexes grant a weapon, in aggression order.
    const authored = ['ricochet', 'cluster', 'nova', 'arc', 'dual', 'broadside'].map(
      (grants, index) => ({
        ...hex(`hex-grant-${index}`, index),
        grants,
      }),
    );
    const seen: string[][] = [];
    simulateRingTiming({
      ringIndex: 9,
      strategy: 'grind',
      seeds: [1],
      hexes: authored,
      // The starter kit, stated explicitly (ring 9 has no authored data to
      // derive an entry ownership from).
      ownership: { hulls: ['hull-1'], weapons: [], modifiers: [] },
      // The first (weakest) deployment is lost, so it grants nothing; every
      // later one is captured and arms the deployments that follow it.
      runDeployment: (request: RingDeploymentRequest) => {
        seen.push(request.loadout.weapons.map((weapon) => weapon.id));
        return {
          seconds: 300,
          captured: request.hexId !== 'hex-grant-0',
          minerals: 0,
          hits: 0,
        };
      },
    });
    expect(seen).toEqual([
      [],
      [],
      ['cluster'],
      ['cluster', 'nova'],
      ['cluster', 'nova', 'arc'],
      ['cluster', 'nova', 'arc', 'dual'],
    ]);
  });

  it('trims the equipped weapons to the shared slot pool', () => {
    const ownership: RingLoadoutOwnership = {
      hulls: ['hull-1'],
      weapons: [
        'wave_laser',
        'ricochet',
        'nova',
        'arc',
        'dual',
        'broadside',
        'cluster',
      ],
      modifiers: [],
    };
    // The six-slot cap is the shipped one (`capDropIdsToSlotPool`).
    expect(resolveDeploymentLoadout(ownership).weapons).toHaveLength(6);
    expect(
      resolveDeploymentLoadout(ownership).weapons.map((weapon) => weapon.id),
    ).toEqual(['wave_laser', 'ricochet', 'nova', 'arc', 'dual', 'broadside']);
  });

  it('picks the strongest itemised hull, including the ring-2 reward hull', () => {
    // `hull-3` is the ring-2 extra-hit-points hull (AH-0MWF0CUS3009M5SY): once
    // captured it is owned and itemised, so it flies instead of the Bulwark
    // (5 lives vs 4) and the slower hull speed is the trade-off.
    const ownership: RingLoadoutOwnership = {
      hulls: ['hull-1', 'hull-2', 'hull-3'],
      weapons: [],
      modifiers: [],
    };
    const loadout = resolveDeploymentLoadout(ownership);
    expect(loadout.hullId).toBe('hull-3');
    expect(loadout.lives).toBe(5);
    expect(loadout.speedMultiplier).toBe(0.8);
    expect(loadout.ownedHulls).toEqual(['hull-1', 'hull-2', 'hull-3']);
  });

  it('falls back to the strongest itemised hull when a grant is not in the catalogue', () => {
    // A hull grant the catalogue does not itemise (`hull-9`) is owned but
    // contributes no run stats, exactly like the capture cycle's defence-in-depth
    // fallback for any unknown upgrade id.
    const ownership: RingLoadoutOwnership = {
      hulls: ['hull-1', 'hull-2', 'hull-9'],
      weapons: [],
      modifiers: [],
    };
    const loadout = resolveDeploymentLoadout(ownership);
    expect(loadout.hullId).toBe('hull-2');
    expect(loadout.ownedHulls).toEqual(['hull-1', 'hull-2', 'hull-9']);
  });

  it('is deterministic: the same model inputs produce an identical report', () => {
    const options = {
      ringIndex: 1,
      strategy: 'grind' as const,
      seeds: [1, 2],
      runDeployment: fakeRunner(3),
    };
    const first = simulateRingTiming(options);
    const second = simulateRingTiming(options);
    expect(second).toEqual(first);
  });

  it('changes the report when the loadout model changes (negative control)', () => {
    // The equality pin above is only meaningful if the loadout is live input:
    // swapping the earned ownership must change the recorded report.
    const options = {
      ringIndex: 1,
      strategy: 'grind' as const,
      seeds: [1, 2],
      runDeployment: fakeRunner(3),
    };
    const bare = simulateRingTiming(options);
    const armed = simulateRingTiming({
      ...options,
      ownership: {
        hulls: ['hull-1', 'hull-2'],
        weapons: ['wave_laser'],
        modifiers: ['hardened_plating'],
      },
    });

    expect(armed).not.toEqual(bare);
    // The difference is the stated launch loadout, not a stray measurement.
    expect(armed.entryLoadout).not.toEqual(bare.entryLoadout);
    expect(armed.runs[0].deployments[0].loadout).not.toEqual(
      bare.runs[0].deployments[0].loadout,
    );
  });
});

describe('ring timing: budget verdicts', () => {
  it('accepts a measurement inside the window', () => {
    const verdict = evaluateRingTimingBudget(1, 'grind', 45);
    expect(verdict.applicable).toBe(true);
    expect(verdict.verdict).toBe('in-window');
    expect(verdict.withinTolerance).toBe(true);
    expect(verdict.target).toEqual(RING_TIMING_TARGETS[1]);
  });

  it('accepts a measurement inside the stated tolerance and states it', () => {
    // Ring 1's derived window (6 × 5–15) is 30–90, 60 minutes wide, so 10 % is
    // a 6-minute tolerance: 25 lies outside the window but inside it.
    const verdict = evaluateRingTimingBudget(1, 'grind', 25);
    expect(verdict.tolerancePercent).toBe(RING_TIMING_TOLERANCE_PERCENT);
    expect(verdict.toleranceMinutes).toBeCloseTo(6, 5);
    expect(verdict.verdict).toBe('within-tolerance');
    expect(verdict.withinTolerance).toBe(true);
  });

  it('misses a measurement outside the window and its tolerance', () => {
    const verdict = evaluateRingTimingBudget(1, 'grind', 20);
    expect(verdict.verdict).toBe('missed');
    expect(verdict.withinTolerance).toBe(false);
  });

  it('does not judge a rush segment or an unauthored ring against the budget', () => {
    expect(evaluateRingTimingBudget(1, 'rush', 20).verdict).toBe(
      'not-applicable',
    );
    expect(evaluateRingTimingBudget(3, 'grind', 20).verdict).toBe(
      'not-applicable',
    );
    expect(evaluateRingTimingBudget(3, 'grind', 20).target).toBeNull();
  });
});

/**
 * The budget is an **authored input at the deployment unit** — 5–15 minutes
 * per hex (AH-0MWHU5AV800969NA) — so it is pinned literally against
 * {@link HEX_TIMING_TARGET}, and the ring windows are pinned as derivations
 * from the authored hex counts (6 and 12), never as hand-pinned literals. The
 * measured-mean assertions in the real-arena suite compare a measurement
 * against whatever the constant says, so on its own each would happily follow
 * an accidental recalibration.
 *
 * Re-rated against the derived windows, the regenerated one-level sortie sits
 * ring 1 grind 39.4 min against 30–90 (`in-window`) and ring 2 grind
 * 57.8 min against 60–180 (`within-tolerance`): a window change is a producer
 * ruling, not a re-word of the measurement, so the per-hex pin stays authored
 * and each ruling is re-ruled by its linked rebalancing item
 * (AH-0MWFDQ9EY004NO4X ring 1, AH-0MWFDQCFV007BZE5 ring 2). The hex
 * strength/weakness charge became modelled by the arena
 * (AH-0MXHFY230007CTR8), moving the pair from 33.1/60.2 to 38.8/55.8 min;
 * retiring the edge clearance term (AH-0MXROBAX0002NNT0) then re-measured the
 * pair to 39.3/51.1 min, the producer-approved Quake/Arc AOE radius
 * increase (AH-0MXTO6GDK003K79Y) re-measured ring 2 to 57.3 min (ring 1 is
 * unchanged at 39.3 min), and judging bounded hazards on their raw route
 * (AH-0MXROBKRU0035UDM) re-measured them to 39.4/57.8 min.
 * Before that the figures were re-measured from 30.2/58.1 min when the
 * review follow-up retuned the bot's
 * mineral eagerness (AH-0MXLSW8A6009B3KE), after 30.2/58.1 min when the
 * on-route diversion bonus first changed the competent bot's pickup routing
 * (AH-0MXLSW8A6009B3KE), after 26.8/57.9 min
 * when the 75 % one-per-category hold-full guarantee landed (F6,
 * AH-0MXF0K6XG008WR7Z), following the Depth Charge
 * drop-pool addition (F4, AH-0MXF0K194003R5CD) and the opportunistic-collection
 * change that moved the competent bot's default decisions
 * (AH-0MWXMI93200916Z7); before that
 * they moved from a retry-dominated 15.4/57.0 min to 23.7/51.7 min when the
 * per-level arena began honouring the wave `shootEnabled` gate and the ring's
 * capture-progress aggression ramp landed (AH-0MWFDQ9EY004NO4X), ring 1
 * re-measured at 22.6 min when `hex-r1-1` dropped to aggression 1
 * (AH-0MWW28ET2002PNI8 — a mechanical re-measurement, not a budget ruling),
 * and the whole pair moved to 27.8/59.1 min when the arena began modelling the
 * shipped game's kill-drop mineral economy (AH-0MWT5CRJ600382MS), then ring 2
 * crossed into its window at 60.3 min once hostile **absorption** began
 * re-dropping the swallowed count (AH-0MWT5CSF8003CFQF).
 * `docs/EVALUATION.md` records the regenerated measurements as the evidence.
 */
describe('ring timing: the design windows are pinned literally', () => {
  it('authors the 5–15 per-hex budget and derives each ring window from its hex count', () => {
    // The authored budget is the unit a player actually experiences: one hex
    // deployment, 5–15 minutes. Each ring's window derives from its hex count
    // (6 × n) — ring 1 30–90, ring 2 60–180 — never a hand-pinned ring pair.
    expect(HEX_TIMING_TARGET).toEqual({ minMinutes: 5, maxMinutes: 15 });
    expect(ringTimingHexCount(1)).toBe(6);
    expect(ringTimingHexCount(2)).toBe(12);
    expect(RING_TIMING_TARGETS[1]).toEqual({ minMinutes: 30, maxMinutes: 90 });
    expect(RING_TIMING_TARGETS[2]).toEqual({
      minMinutes: 60,
      maxMinutes: 180,
    });
  });

  it('derives the ring windows as the pure hex-count multiple of the per-hex budget', () => {
    // 6 × [5, 15] = [30, 90] and 12 × [5, 15] = [60, 180]: a changed hex count
    // or per-hex window flows into the derived windows automatically.
    expect(deriveRingTimingTarget(1)).toEqual({ minMinutes: 30, maxMinutes: 90 });
    expect(deriveRingTimingTarget(2)).toEqual({
      minMinutes: 60,
      maxMinutes: 180,
    });
  });

  it('derives the stated ±12-minute tolerance from the ring-2 window width', () => {
    // 10 % of the 120-minute window (60–180) is 12 minutes: a measurement
    // inside the window passes as measured, and one up to 12 minutes outside
    // still passes.
    const measured = evaluateRingTimingBudget(2, 'grind', 175);
    expect(measured.tolerancePercent).toBe(RING_TIMING_TOLERANCE_PERCENT);
    expect(measured.toleranceMinutes).toBeCloseTo(12, 5);
    expect(measured.verdict).toBe('in-window');
    expect(evaluateRingTimingBudget(2, 'grind', 190).verdict).toBe(
      'within-tolerance',
    );
    expect(evaluateRingTimingBudget(2, 'grind', 200).verdict).toBe('missed');
  });
});

/**
 * Per-test cap for the real-arena evidence runs.
 *
 * These tests drive `simulateRingTiming` over the shipped arena, so their
 * runtime is pure simulation cost: the ring-2 grind (3 seeds x 12 hexes) takes
 * ~20 s on an idle machine and measured 126–220 s on a shared 16-core host
 * running several concurrent agent suites. The 60 s cap therefore expired as a
 * load-induced timeout rather than a behavioural regression
 * (AH-0MW0M42H1003J8HW), turning host contention into a red suite. A generous
 * cap keeps a genuine hang bounded while the assertions stay about modelled
 * in-game minutes, never about wall-clock speed.
 */
const REAL_ARENA_TIMEOUT_MS = 300_000;

/** One ring/line report as committed in `docs/dev/ring-timing-baseline.json`. */
type CommittedBaselineReport = {
  ringIndex: number;
  strategy: string;
  runs: Array<{
    ringSecured: boolean;
    totalMinutes: number;
    deploymentMinutes: number;
    betweenSortieMinutes: number;
    retryMinutes: number;
    retakeMinutes: number;
    captured: number;
    losses: number;
  }>;
  summary: {
    totalMinutes: { mean: number; min: number; max: number };
    deploymentMinutes: { mean: number; min: number; max: number };
  };
  budget: {
    verdict: string;
    measuredMinutes: number;
    toleranceMinutes: number;
    target: { minMinutes: number; maxMinutes: number } | null;
    withinTolerance: boolean;
    withinWindow: boolean;
  };
};

function readCommittedBaseline(): CommittedBaselineReport[] {
  const baselinePath = path.resolve(
    process.cwd(),
    'docs/dev/ring-timing-baseline.json',
  );
  return fs.existsSync(baselinePath)
    ? (JSON.parse(
        fs.readFileSync(baselinePath, 'utf8'),
      ) as CommittedBaselineReport[])
    : [];
}

/** The committed grind report for a ring — the line the authored budget judges. */
function committedGrindReport(ringIndex: number): CommittedBaselineReport {
  const report = readCommittedBaseline().find(
    (entry) => entry.ringIndex === ringIndex && entry.strategy === 'grind',
  );
  if (!report) throw new Error(`no committed grind report for ring ${ringIndex}`);
  return report;
}

/** Any committed ring/line report (`grind` or `rush`). */
function committedReport(
  ringIndex: number,
  strategy: 'grind' | 'rush',
): CommittedBaselineReport {
  const report = readCommittedBaseline().find(
    (entry) => entry.ringIndex === ringIndex && entry.strategy === strategy,
  );
  if (!report) {
    throw new Error(`no committed ${strategy} report for ring ${ringIndex}`);
  }
  return report;
}

describe('ring timing: real arena evidence', () => {
  it('is deterministic: the same seed measures the same summed duration', () => {
    const options = { ringIndex: 1, strategy: 'grind' as const, seeds: [7] };
    const first = simulateRingTiming(options);
    const second = simulateRingTiming(options);
    expect(second).toEqual(first);
    expect(second.summary.totalMinutes.mean).toBe(
      first.summary.totalMinutes.mean,
    );
    // The measurement is the real arena's durations, not a constant.
    expect(first.summary.deploymentMinutes.mean).toBeGreaterThan(0);
  }, REAL_ARENA_TIMEOUT_MS);

  it('the one-level MVP grind measures ~39.4 min and sits in-window of the derived 30–90 window (AH-0MWFDQ9EY004NO4X)', () => {
    // One hex, one level, five-wave sortie: the levels 1–3 opening is a
    // no-fire sortie (the per-level arena honours the wave `shootEnabled`
    // gate), so the weaker hexes are captured and the ring measures 39.4 min —
    // above the derived 30–90-minute window floor (6 × 5–15 per hex), so the
    // verdict is `in-window`. The verdict is pinned against the committed
    // artifact and tracked as the rebalancing item AH-0MWFDQ9EY004NO4X;
    // previously `missed` at 22.6 min, then lifted by the game-faithful
    // kill-drop mineral economy (AH-0MWT5CRJ600382MS). It was re-measured to
    // ~33.1 min by the review follow-up that retuned the bot's mineral
    // eagerness (AH-0MXLSW8A6009B3KE), after ~30.2 min when the on-route
    // diversion bonus first changed the pickup routing, to 38.8 min when
    // the arena began modelling the hex strength/weakness charge
    // (AH-0MXHFY230007CTR8), to 39.3 min after the edge clearance term retired
    // (AH-0MXROBAX0002NNT0), and to 39.4 min after bounded hazards were judged
    // on their raw route (AH-0MXROBKRU0035UDM).
    const report = simulateRingTiming({
      ringIndex: 1,
      strategy: 'grind',
      seeds: [1, 2, 3],
    });
    const committed = committedGrindReport(1);
    expect(report.runs[0].deployments).toHaveLength(6);
    // The grind plays every hex, so the ring is secured (the losing sorties are
    // retried, not abandoned).
    expect(report.summary.ringSecuredRuns).toBe(3);
    expect(report.budget.verdict).toBe('in-window');
    expect(report.budget.verdict).toBe(committed.budget.verdict);
    expect(report.budget.withinWindow).toBe(true);
    // The real arena still measures the regenerated artifact's numbers: 39.4 min
    // mean on seeds 1–3, inside the derived 30–90-minute window.
    expect(report.summary.totalMinutes.mean).toBeCloseTo(39.4361, 4);
    expect(report.summary.totalMinutes.mean).toBeCloseTo(
      committed.summary.totalMinutes.mean,
      6,
    );
    expect(report.budget.measuredMinutes).toBeGreaterThan(
      RING_TIMING_TARGETS[1].minMinutes,
    );
    expect(report.budget.measuredMinutes).toBeLessThan(
      RING_TIMING_TARGETS[1].maxMinutes,
    );
  }, REAL_ARENA_TIMEOUT_MS);

  it('the 12-hex one-level ring 2 grind measures ~57.8 min, within tolerance of its derived 60–180 window (AH-0MWFDQCFV007BZE5)', () => {
    // The same one-level model, twelve hexes: measured ≈ 57.8 min mean (seeds
    // 1–3), the six level-3 hexes captured and the firing tail lost. Against
    // the derived 60–180-minute window (12 × 5–15 per hex) the total sits
    // **below** the floor by 2.2 min — inside the 10 % (12-minute) tolerance —
    // so the verdict is `within-tolerance` (it was `in-window` at 60.2 min
    // before the hex matchup charge was modelled, AH-0MXHFY230007CTR8; earlier
    // `in-window` at 60.3 min before the opportunistic-collection change moved
    // the competent bot's default decisions, AH-0MWXMI93200916Z7; re-measured
    // after the F6 category guarantee, AH-0MXF0K6XG008WR7Z, when the
    // on-route diversion bonus and its review follow-up changed the pickup
    // routing, AH-0MXLSW8A6009B3KE, when the edge clearance term retired,
    // AH-0MXROBAX0002NNT0, after the producer-approved Quake/Arc AOE radius
    // increase, AH-0MXTO6GDK003K79Y, and after bounded hazards were judged on
    // their raw route, AH-0MXROBKRU0035UDM). It is pinned against the committed
    // artifact and tracked as the rebalancing item AH-0MWFDQCFV007BZE5.
    const report = simulateRingTiming({
      ringIndex: 2,
      strategy: 'grind',
      seeds: [1, 2, 3],
    });
    const committed = committedGrindReport(2);
    expect(report.runs[0].deployments).toHaveLength(12);
    expect(report.budget.verdict).toBe('within-tolerance');
    expect(report.budget.verdict).toBe(committed.budget.verdict);
    expect(report.budget.withinTolerance).toBe(true);
    expect(report.budget.withinWindow).toBe(false);
    expect(report.summary.totalMinutes.mean).toBeCloseTo(57.7611, 4);
    expect(report.summary.totalMinutes.mean).toBeCloseTo(
      committed.summary.totalMinutes.mean,
      6,
    );
    expect(report.budget.measuredMinutes).toBeLessThan(
      RING_TIMING_TARGETS[2].minMinutes,
    );
    expect(report.budget.measuredMinutes).toBeGreaterThan(
      RING_TIMING_TARGETS[2].minMinutes - report.budget.toleranceMinutes,
    );
    expect(report.budget.measuredMinutes).toBeLessThan(
      RING_TIMING_TARGETS[2].maxMinutes,
    );
  }, REAL_ARENA_TIMEOUT_MS);

  it('the rush line is faster but riskier than the grind, and neither dominates', () => {
    const grind = simulateRingTiming({
      ringIndex: 1,
      strategy: 'grind',
      seeds: [1],
    });
    const rush = simulateRingTiming({
      ringIndex: 1,
      strategy: 'rush',
      seeds: [1],
    });
    // Faster: the rush line spends less time in this ring.
    expect(rush.summary.totalMinutes.mean).toBeLessThan(
      grind.summary.totalMinutes.mean,
    );
    // Riskier: the rush line leaves the rest of the ring exposed to the
    // frontier (expected re-captures) and never secures it, while the grind
    // ends with the ring secured. First-attempt losses are deliberately *not*
    // the discriminator: both lines lose attempts at the ring's hard hexes,
    // and a lost grind attempt is retried with the ring still ending secured.
    expect(rush.runs[0].exposedHexes).toBe(5);
    expect(rush.runs[0].expectedRetakes).toBeGreaterThan(0);
    expect(grind.runs[0].expectedRetakes).toBe(0);
    expect(rush.runs[0].ringSecured).toBe(false);
    expect(grind.runs[0].ringSecured).toBe(true);
    // The rush line's one deployment is the ring's hardest hex (the weapon hex,
    // a firing level), so it is a first-attempt loss and banks nothing; the
    // grind captures the no-fire hexes on the way (the per-level arena honours
    // the wave `shootEnabled` gate, AH-0MWFDQ9EY004NO4X) and banks their
    // salvage. The discriminator is still exposure + the re-capture charge.
    expect(rush.runs[0].salvageBanked).toBe(0);
    expect(grind.runs[0].salvageBanked).toBeGreaterThan(0);
    // Neither line dominates: the rush is faster but leaves the ring open, the
    // grind spends more minutes and ends with the ring secured.
    expect(grind.summary.totalMinutes.mean).toBeGreaterThan(
      rush.summary.totalMinutes.mean,
    );
  }, REAL_ARENA_TIMEOUT_MS);

  it('the default runner plays the one-level deployment for the hex level', () => {
    const runner = createArenaDeploymentRunner();
    const campaignHex = generatedRingDefinitions(1).find(
      (entry) => entry.id === 'hex-r1-2',
    )!;
    const result = runner({
      seed: 5,
      hexId: campaignHex.id,
      aggression: campaignHex.baseAggression,
      level: hexDifficultyProfile(campaignHex.baseAggression).level,
      ticks: 600,
      dt: 1 / 60,
      balance: loadBalanceConfig(),
      loadout: resolveDeploymentLoadout(ringEntryOwnership(1)),
    });
    expect(result.seconds).toBeGreaterThan(0);
    expect(result.seconds).toBeLessThanOrEqual(10);
    expect(typeof result.captured).toBe('boolean');
    expect(result.minerals).toBeGreaterThanOrEqual(0);
  });
});

describe('ring timing: the arena starting-loadout seam is live (AH-0MW9QA2YC009PSF5)', () => {
  /**
   * The seam is proven by measurement, not by inspecting config: the same seed
   * and the same hex played twice, once with the launch loadout the model
   * resolved and once without it, must not measure the same run.
   *
   * Note the **direction** is not asserted for the weapon seam. Equipping the
   * Wave Laser does not make this arena's bot stronger: the arena fires it as a
   * 1-damage non-piercing travelling bullet (the unmodelled hitscan ray,
   * `docs/BALANCING.md` § *Fidelity boundary*), and a stronger loadout also
   * raises the kill-driven campaign escalation. What the test pins is that the
   * seam is **consumed** — the run changes.
   */
  /**
   * Plays one campaign level-4 deployment (the level whose slice reaches enemy
   * fire and ends in a death) at seed 1, with an explicit launch loadout.
   */
  const deploy = (
    loadout: RingDeploymentLoadout,
    level = 4,
    seed = 1,
  ) =>
    createArenaDeploymentRunner()({
      seed,
      hexId: 'hex-r1-1',
      aggression: 2,
      level,
      ticks: 18_000,
      dt: 1 / 60,
      balance: loadBalanceConfig(),
      loadout,
    });

  it('consumes the launched life count: a run that dies spends exactly its lives', () => {
    const hulled = resolveDeploymentLoadout(ringEntryOwnership(2));
    const bareHulled = { ...hulled, lives: 1 };
    const oneLife = deploy(bareHulled);
    const fiveLives = deploy(hulled);
    // Both runs die at level 4, and each spends exactly the lives it launched
    // with — one `player_hit` per life — so the seam really sets the run's
    // lives rather than being ignored.
    expect(oneLife.captured).toBe(false);
    expect(oneLife.hits).toBe(1);
    expect(fiveLives.captured).toBe(false);
    expect(fiveLives.hits).toBe(hulled.lives);
    // More lives also means more run time before the hull is spent.
    expect(fiveLives.seconds).toBeGreaterThan(oneLife.seconds);
  }, REAL_ARENA_TIMEOUT_MS);

  it('consumes the launched weapons and hull speed', () => {
    const starter = resolveDeploymentLoadout(ringEntryOwnership(1));
    const armed = resolveDeploymentLoadout(ringEntryOwnership(2));
    expect(armed.weapons.length).toBeGreaterThan(0);
    // The same seed no longer produces the same run once the fleet's weapons
    // are equipped, nor once the hull's slower speed multiplier applies.
    expect(deploy(armed)).not.toEqual(deploy(starter));
    expect(deploy({ ...armed, speedMultiplier: 0.5 })).not.toEqual(
      deploy({ ...armed, speedMultiplier: 1 }),
    );
  }, REAL_ARENA_TIMEOUT_MS);
});

describe('ring timing: the one-level fire-gate boundary under the deployment loadout', () => {
  /**
   * The one-level model plays the arena's **per-level mode**, which honours
   * each wave's authored `shootEnabled` gate (AH-0MWFDQ9EY004NO4X). GDD §2.4
   * makes levels 1–3 the "enemies are the bullets" opening — nothing fires —
   * so a one-level sortie at those levels is survivable and the competent bot
   * clears the five-wave composition with **zero hits**. From level 4 the
   * enemies fire (GDD §2.5) and the sortie is a first-attempt loss.
   *
   * This pin records the boundary the one-level budgets are measured at, so a
   * later fire-model or balance change cannot move it silently: a lost no-fire
   * sortie, or a captured firing sortie, would be the change.
   */
  it('a one-level sortie at levels 2–3 clears with no enemy fire, and a firing level does not', () => {
    const runner = createArenaDeploymentRunner();
    const balance = loadBalanceConfig();
    const loadout = resolveDeploymentLoadout(ringEntryOwnership(2));
    const deploy = (hexId: string, seed: number) => {
      const definition = generatedRingDefinitions(1).find(
        (entry) => entry.id === hexId,
      )!;
      return runner({
        seed,
        hexId: definition.id,
        aggression: definition.baseAggression,
        level: hexDifficultyProfile(definition.baseAggression).level,
        ticks: 18_000,
        dt: 1 / 60,
        balance,
        loadout,
      });
    };
    // hex-r1-2 is aggression 1 → level 2; hex-r1-4 is aggression 2 → level 3
    // (the aggression → level mapping is the shipped one). Both are no-fire
    // levels, so every seed clears the sortie without taking a hit. (`hex-r1-1`
    // used to carry the level-3 case; it dropped to aggression 1 → level 2 in
    // AH-0MWW28ET2002PNI8, so the level-3 pin moved to the next aggression-2
    // hex rather than being dropped.)
    for (const seed of [1, 2, 3]) {
      const atLevel2 = deploy('hex-r1-2', seed);
      expect(atLevel2.captured).toBe(true);
      expect(atLevel2.hits).toBe(0);
      const atLevel3 = deploy('hex-r1-4', seed);
      expect(atLevel3.captured).toBe(true);
      expect(atLevel3.hits).toBe(0);
    }
    // The gate is the boundary, not a muzzled arena: the ring-1 firing tail
    // (hex-r1-6 is aggression 6 → level 7) still shoots the sortie down.
    const firingHex = generatedRingDefinitions(1).find(
      (entry) => entry.id === 'hex-r1-6',
    )!;
    const atLevel7 = runner({
      seed: 1,
      hexId: firingHex.id,
      aggression: firingHex.baseAggression,
      level: hexDifficultyProfile(firingHex.baseAggression).level,
      ticks: 18_000,
      dt: 1 / 60,
      balance,
      loadout,
    });
    expect(atLevel7.captured).toBe(false);
    expect(atLevel7.hits).toBeGreaterThan(0);
  }, REAL_ARENA_TIMEOUT_MS);
});

describe('ring timing: the one-level income runner (AH-0MWCOWTOR00994NA)', () => {
  /** A level-2 (aggression 1) sortie request, the ring-1 opener. */
  const sortieRequest = (seed: number, balance: ReturnType<typeof loadBalanceConfig>) => ({
    seed,
    hexId: 'hex-r1-2',
    aggression: 1,
    level: hexDifficultyProfile(1).level,
    ticks: 18_000,
    dt: 1 / 60,
    balance,
    loadout: resolveDeploymentLoadout(ringEntryOwnership(1)),
  });

  it('is deterministic: the same sortie request measures an identical run', () => {
    const runner = createOneLevelArenaDeploymentRunner();
    const balance = loadBalanceConfig();
    const first = runner(sortieRequest(7, balance));
    const second = runner(sortieRequest(7, balance));
    expect(second).toEqual(first);
    // The measurement is the real arena, not a constant.
    expect(first.seconds).toBeGreaterThan(0);
  }, REAL_ARENA_TIMEOUT_MS);

  it('captures a sortie only when its mini-boss is wiped (the arena won)', () => {
    // Seed 7 on the ring-1 opener wipes its five-wave sortie and banks the
    // minerals it held at that checkpoint — a captured one-level deployment
    // is exactly what the mini-boss victory captures in the game.
    const result = createOneLevelArenaDeploymentRunner()(sortieRequest(7, loadBalanceConfig()));
    expect(result.captured).toBe(true);
    expect(result.minerals).toBeGreaterThanOrEqual(0);
  }, REAL_ARENA_TIMEOUT_MS);

  it('measures the same capture income as the per-level runner now both honour the fire gate', () => {
    // The full-campaign sortie honours the wave `shootEnabled` gate, and since
    // AH-0MWFDQ9EY004NO4X the default per-level runner does too — so the two
    // runners agree on WHICH hexes are captured (the no-fire levels 1–3) and on
    // the cores they bank. The income drop the baseline feared is refuted by
    // both measurements, not just the full-campaign one; the runners still
    // differ in measured duration (per-level mode plays the truncated wave set
    // without the campaign state machine).
    const sortie = simulateRingTiming({
      ringIndex: 1,
      strategy: 'grind',
      seeds: [1],
      runDeployment: createOneLevelArenaDeploymentRunner(),
    });
    const slice = simulateRingTiming({
      ringIndex: 1,
      strategy: 'grind',
      seeds: [1],
    });
    // The two arena modes can differ by a few captures on a seed (the
    // per-level runner plays the truncated sortie directly while the campaign
    // slice runs the full campaign state machine, and the retired edge
    // clearance term, AH-0MXROBAX0002NNT0, moved ring-1 seed 1 to 4 vs 1), so
    // the agreement is asserted with a bounded three-deployment tolerance
    // rather than as an exact hex set.
    expect(
      Math.abs(sortie.summary.captured.mean - slice.summary.captured.mean),
    ).toBeLessThanOrEqual(3);
    expect(sortie.summary.captured.mean).toBeGreaterThan(0);
    expect(slice.summary.captured.mean).toBeGreaterThan(0);
    // Each runner banks exactly one core per captured sortie.
    expect(sortie.summary.salvageCores.mean).toBe(sortie.summary.captured.mean);
    expect(slice.summary.salvageCores.mean).toBe(slice.summary.captured.mean);
    expect(sortie.runs[0].salvageCores).toBe(sortie.runs[0].captured);
  }, REAL_ARENA_TIMEOUT_MS);
});

describe('ring timing: committed baseline evidence', () => {
  const baseline = readCommittedBaseline();

  it('records one measurement per ring and line', () => {
    expect(baseline).toHaveLength(4);
    expect(
      baseline.map((report) => `${report.ringIndex}-${report.strategy}`),
    ).toEqual(['1-grind', '1-rush', '2-grind', '2-rush']);
  });

  /**
   * The two grind verdicts are pinned **explicitly and per ring**
   * (AH-0MWCQ4HTC004U73V, re-rated by AH-0MWHU5AV800969NA): the measured mean,
   * its min–max, the derived window, the tolerance and the delta to the window
   * floor, plus the loss/retry/re-capture split that produces the total. A
   * re-measurement that moves any of them fails here instead of silently
   * moving the verdicts, and each ruling is tracked as its own rebalancing
   * item.
   */
  it('ring 1 grind: 39.4 min (26.4–46.3) sits in-window of the derived 30–90 min window', () => {
    // Ruled by AH-0MWFDQ9EY004NO4X: the producer refused a window re-word,
    // refused the allowance changes, and asked for the ring's aggression to
    // ramp with in-ring captures plus the wave `shootEnabled` gate to be
    // honoured. The game-faithful kill-drop mineral economy
    // (AH-0MWT5CRJ600382MS) added salvage for every wreck. The ring measures
    // 33.1 min, inside the derived 30–90-minute window. It was re-measured to
    // ~33.1 min by the review follow-up that retuned the bot's mineral
    // eagerness (AH-0MXLSW8A6009B3KE), after 30.2 min when the on-route
    // diversion bonus first changed the pickup routing, after 26.8 min when
    // the F6 one-per-category hold-full guarantee re-rolled the choice offers
    // (AH-0MXF0K6XG008WR7Z) and the opportunistic-collection change moved the
    // bot's default decisions (AH-0MWXMI93200916Z7); to 38.8 min when the
    // arena began modelling the hex matchup charge (AH-0MXHFY230007CTR8), and
    // to 39.3 min after the edge clearance term retired
    // (AH-0MXROBAX0002NNT0), and to 39.4 min after bounded hazards were judged
    // on their raw route (AH-0MXROBKRU0035UDM).
    const report = committedGrindReport(1);
    expect(report.budget.verdict).toBe('in-window');
    expect(report.budget.withinWindow).toBe(true);
    expect(report.budget.withinTolerance).toBe(true);
    expect(report.summary.totalMinutes.mean).toBeCloseTo(39.4361, 4);
    expect(report.summary.totalMinutes.min).toBeCloseTo(26.3794, 4);
    expect(report.summary.totalMinutes.max).toBeCloseTo(46.35, 4);
    // The derived window (6 × 5–15) and its tolerance are computed, not pinned.
    expect(report.budget.target).toEqual(RING_TIMING_TARGETS[1]);
    expect(report.budget.toleranceMinutes).toBeCloseTo(6, 6);
    // Δ to the window floor: 39.4361 − 30 = +9.4361 min — inside the window.
    expect(
      report.summary.totalMinutes.mean - RING_TIMING_TARGETS[1].minMinutes,
    ).toBeCloseTo(9.4361, 4);
    // Re-judged through the shipped budget rule, the artifact's measurement is
    // `in-window`: the verdict is not merely a stored string.
    expect(
      evaluateRingTimingBudget(1, 'grind', report.summary.totalMinutes.mean)
        .verdict,
    ).toBe('in-window');
    // The split produces the total: measured replay, 2-minute visits, and a
    // retry bill smaller than the deployed time on every seed. Seed 1 captures
    // 1 of the 6 hexes, seed 2 captures 1 and seed 3 captures 3, so the split
    // is asserted per run rather than as one fixed capture count.
    for (const run of report.runs) {
      expect(
        run.deploymentMinutes +
          run.betweenSortieMinutes +
          run.retryMinutes +
          run.retakeMinutes,
      ).toBeCloseTo(run.totalMinutes, 9);
      expect(run.retakeMinutes).toBe(0);
      expect(run.betweenSortieMinutes).toBeCloseTo(12, 9);
      expect(run.captured + run.losses).toBe(6);
      expect(run.captured).toBeGreaterThan(0);
      expect(run.retryMinutes).toBeLessThan(run.deploymentMinutes);
      expect(run.ringSecured).toBe(true);
    }
  });

  it('ring 2 grind: 57.8 min (54.8–61.3) sits within-tolerance of the derived 60–180 min window', () => {
    // Tracked for its own producer ruling by AH-0MWFDQCFV007BZE5. The
    // game-faithful kill-drop mineral economy (AH-0MWT5CRJ600382MS) and
    // hostile absorption (AH-0MWT5CSF8003CFQF) lifted the ring into its window
    // at 60.3 min; the opportunistic-collection change
    // (AH-0MWXMI93200916Z7) then moved the competent bot's default decisions,
    // the F6 category guarantee (AH-0MXF0K6XG008WR7Z) re-measured it to
    // 57.9 min, the on-route diversion bonus re-measured it to 58.1 min and
    // its review follow-up (AH-0MXLSW8A6009B3KE) to 60.2 min — back inside
    // the 60–180 window by 0.2 min — and it measured 55.8 min once the arena
    // modelled the hex matchup charge (AH-0MXHFY230007CTR8); retiring the edge
    // clearance term (AH-0MXROBAX0002NNT0) re-measured it to 51.1 min, and the
    // producer-approved Quake/Arc AOE radius increase (AH-0MXTO6GDK003K79Y)
    // re-measured it to 57.3 min, and judging bounded hazards on their raw
    // route (AH-0MXROBKRU0035UDM) re-measured it to 57.8 min: 2.2 min below the
    // floor, inside the 10 % (12-minute) tolerance.
    const report = committedGrindReport(2);
    expect(report.budget.verdict).toBe('within-tolerance');
    expect(report.budget.withinWindow).toBe(false);
    expect(report.budget.withinTolerance).toBe(true);
    expect(report.summary.totalMinutes.mean).toBeCloseTo(57.7611, 4);
    expect(report.summary.totalMinutes.min).toBeCloseTo(54.8106, 4);
    expect(report.summary.totalMinutes.max).toBeCloseTo(61.2922, 4);
    expect(report.budget.target).toEqual(RING_TIMING_TARGETS[2]);
    expect(report.budget.toleranceMinutes).toBeCloseTo(12, 6);
    // Δ to the window floor: 57.7611 − 60 = −2.2389 min — below the floor but
    // inside the tolerance, computed from the producer's per-hex budget rather
    // than authored.
    expect(
      report.summary.totalMinutes.mean - RING_TIMING_TARGETS[2].minMinutes,
    ).toBeCloseTo(-2.2389, 4);
    expect(
      evaluateRingTimingBudget(2, 'grind', report.summary.totalMinutes.mean)
        .verdict,
    ).toBe('within-tolerance');
    for (const run of report.runs) {
      expect(
        run.deploymentMinutes +
          run.betweenSortieMinutes +
          run.retryMinutes +
          run.retakeMinutes,
      ).toBeCloseTo(run.totalMinutes, 9);
      expect(run.retakeMinutes).toBe(0);
      expect(run.betweenSortieMinutes).toBeCloseTo(24, 9);
      expect(run.captured).toBe(5);
      expect(run.losses).toBe(7);
      expect(run.retryMinutes).toBeLessThan(run.deploymentMinutes);
      expect(run.ringSecured).toBe(true);
    }
  });


  it('pins the per-deployment means the docs restate (AH-0MWFDQCFV007BZE5)', () => {
    // The docs' "Per-deployment (mean)" column and § Session shape split are
    // restated from the artifact's measured deployment length; pin those means
    // here so a re-measurement that moves them fails the docs guard instead of
    // letting prose silently drift. The values were re-measured when the
    // opportunistic-collection change moved the competent bot's default
    // decisions (AH-0MWXMI93200916Z7).
    expect(committedReport(1, 'grind').summary.deploymentMinutes.mean).toBeCloseTo(
      16.7524,
      4,
    );
    expect(committedReport(1, 'rush').summary.deploymentMinutes.mean).toBeCloseTo(
      0.2130,
      4,
    );
    expect(committedReport(2, 'grind').summary.deploymentMinutes.mean).toBeCloseTo(
      24.2944,
      4,
    );
    expect(committedReport(2, 'rush').summary.deploymentMinutes.mean).toBeCloseTo(
      1.2226,
      4,
    );
    // Ring 2 grind's split, stated term by term, sums to the measured total:
    // 24.2944 measured deployments + 24 modelled between-sortie visits +
    // 9.4668 modelled retries + 0.0 re-capture = 57.7611 min. The retry term
    // is the lost half of the ring (seven losses), not the whole set.
    const ring2 = committedReport(2, 'grind');
    const retryMean =
      ring2.runs.reduce((sum, run) => sum + run.retryMinutes, 0) /
      ring2.runs.length;
    expect(retryMean).toBeCloseTo(9.4668, 4);
    expect(
      ring2.summary.deploymentMinutes.mean + retryMean + 24,
    ).toBeCloseTo(ring2.summary.totalMinutes.mean, 3);
    expect(ring2.runs.every((run) => run.retakeMinutes === 0)).toBe(true);
  });

  it('records the rush line as faster and not ring-securing on both rings', () => {
    for (const ringIndex of [1, 2]) {
      const grind = baseline.find(
        (entry) => entry.ringIndex === ringIndex && entry.strategy === 'grind',
      )!;
      const rush = baseline.find(
        (entry) => entry.ringIndex === ringIndex && entry.strategy === 'rush',
      )!;
      expect(rush.summary.totalMinutes.mean).toBeLessThan(
        grind.summary.totalMinutes.mean,
      );
      expect(rush.runs.every((run) => run.ringSecured)).toBe(false);
    }
  });

  it('the README quotes the committed ring-2 mean and window', () => {
    // The README's Hangar War paragraph is the most-read statement of the ring
    // budget; it drifted from the artifact once (it still quoted the
    // pre-loadout 91.6 min and the superseded 70–100 window). Quote the
    // artifact and the constant instead of repeating literals by hand.
    const readme = fs.readFileSync(
      path.resolve(process.cwd(), 'README.md'),
      'utf8',
    );
    const ring2 = baseline.find(
      (entry) => entry.ringIndex === 2 && entry.strategy === 'grind',
    )!;
    const meanMinutes = `${ring2.summary.totalMinutes.mean.toFixed(1)} min`;
    expect(readme).toContain(meanMinutes);
    expect(readme).toMatch(/60\s*[–—-]\s*180/);
    expect(readme).not.toMatch(/70\s*[–—-]\s*100/);
  });
});

/**
 * The committed one-level income artifact (AH-0MWCOWTOR00994NA): the
 * re-baselined per-deployment income and unlock pace for the shipped
 * five-wave sortie, generated deterministically by
 * `npm run ring-timing -- --one-level --income-out docs/dev/one-level-income-baseline.json`.
 * The numbers are quoted in GDD §8.2 and pinned here so a change to the
 * harness model (e.g. the ring-timing chain's runner re-pointing) forces a
 * reviewed re-measurement instead of moving the docs silently.
 *
 * Since AH-0MWT5CTCO009MJ24 the artifact also carries **divergence probes** —
 * one sortie per ring, measured by the shipped bot — so the guard can compare
 * the committed file with a fresh measurement without running the whole
 * measurement again (two sorties, ~2 s).
 */
describe('one-level income baseline evidence (AH-0MWCOWTOR00994NA)', () => {
  const incomePath = path.resolve(
    process.cwd(),
    'docs/dev/one-level-income-baseline.json',
  );
  const artifact = fs.existsSync(incomePath)
    ? (JSON.parse(fs.readFileSync(incomePath, 'utf8')) as OneLevelIncomeArtifact)
    : null;
  const income = artifact?.lines ?? [];
  const line = (ringIndex: number, strategy: string) =>
    income.find(
      (entry) =>
        entry.ringIndex === ringIndex && entry.strategy === strategy,
    )!;

  it('stamps the artifact with its schema version and regenerating command', () => {
    // A hand-edited or stale-schema file fails here rather than being read as
    // the current shape.
    expect(artifact).not.toBeNull();
    expect(artifact!.version).toBe(ONE_LEVEL_INCOME_ARTIFACT_VERSION);
    expect(artifact!.command).toBe(ONE_LEVEL_INCOME_ARTIFACT_COMMAND);
  });

  it('records one measurement per ring and line, on the committed evidence seeds', () => {
    expect(
      income.map((entry) => `${entry.ringIndex}-${entry.strategy}`),
    ).toEqual(['1-grind', '1-rush', '2-grind', '2-rush']);
    for (const entry of income) expect(entry.seeds).toEqual([1, 2, 3]);
  });

  it('re-measures one sortie per ring and matches the recorded probes (divergence guard)', () => {
    // The deterministic artifact-divergence guard (AH-0MWT5CTCO009MJ24): the
    // committed probe values must equal a fresh measurement of the shipped
    // bot, on the committed seed, at the ring-data-derived request. Bounded by
    // the producer's constraint to one sortie per ring, so it costs ~2 s
    // instead of re-running the whole 60-sortie measurement.
    const probes = artifact!.probes;
    expect(probes.map((probe) => probe.ringIndex)).toEqual([
      ...INCOME_DIVERGENCE_PROBE_RINGS,
    ]);
    for (const probe of probes) {
      expect(probe.seed).toBe(INCOME_DIVERGENCE_PROBE_SEED);
      expect(
        line(probe.ringIndex, probe.strategy).seeds,
      ).toContain(probe.seed);
      // The probe's request is re-derived from the authored ring data, so an
      // invented hex/aggression/level fails here even before the run.
      const request = incomeDivergenceProbeRequest(probe.ringIndex);
      expect({
        hexId: request.hexId,
        aggression: request.aggression,
        level: request.level,
      }).toEqual({
        hexId: probe.hexId,
        aggression: probe.aggression,
        level: probe.level,
      });
    }
    // The measured sortie itself: a stale artifact (a changed arena, bot,
    // mineral payout or loadout resolution) fails this deep comparison.
    const fresh = measureIncomeDivergenceProbes();
    expect(fresh).toEqual(probes);
    // Sanity: the probes are real captured sorties that banked salvage, so the
    // comparison is not trivially satisfied by zeroed runs.
    expect(probes.every((probe) => probe.captured)).toBe(true);
    expect(probes.every((probe) => probe.minerals > 0)).toBe(true);
  }, REAL_ARENA_TIMEOUT_MS);

  it('derives every unlock-pace row from the recorded income', () => {
    for (const entry of income) {
      // The artifact is JSON, so a line that banks nothing records `null`
      // where the derivation returns `Infinity` — compare through the same
      // serialisation the CLI writes.
      expect(entry.unlockPace).toEqual(
        JSON.parse(JSON.stringify(deriveUnlockPace(entry.income))),
      );
    }
  });

  it('builds the artifact the CLI writes from the measured reports', () => {
    const report = simulateRingTiming({
      ringIndex: 1,
      strategy: 'grind',
      seeds: [1],
      hexes: modelRing(),
      runDeployment: fakeRunner(3),
    });
    const built = buildOneLevelIncomeArtifact([report], []);
    expect(built.version).toBe(ONE_LEVEL_INCOME_ARTIFACT_VERSION);
    expect(built.command).toBe(ONE_LEVEL_INCOME_ARTIFACT_COMMAND);
    expect(built.lines).toEqual([buildOneLevelIncomeLine(report)]);
    expect(built.probes).toEqual([]);
  });

  it('is internally consistent (capture rate, cores and the checkpoint hold)', () => {
    for (const entry of income) {
      const i = entry.income;
      expect(i.captureRate).toBeCloseTo(i.captured / i.deployments, 6);
      expect(i.coresPerCapturedDeployment).toBe(1);
      expect(i.mineralEquivalentPerDeployment).toBeCloseTo(
        i.mineralsPerDeployment + i.coresPerDeployment * CORE_MINERAL_EQUIVALENT,
        6,
      );
      if (i.captured > 0) {
        expect(i.mineralsPerCapturedDeployment).toBeCloseTo(
          (i.mineralsPerDeployment * i.deployments) / i.captured,
          6,
        );
      }
    }
  });

  it('records the re-baselined outcome: income rose vs the campaign slice', () => {
    // The item's working assumption — that the shorter sortie drops
    // per-deployment income — is **refuted** by the measurement: the
    // competent bot wipes the five-wave sortie far more often than it
    // cleared the slice, so capture rate (and therefore cores + banked
    // minerals per deployment) climbs well above the campaign-slice
    // figures (ring-1 grind 0.222 → 0.556, ring-2 grind 0.111 → 0.5).
    const r1g = line(1, 'grind').income;
    const r2g = line(2, 'grind').income;
    expect(r1g.captureRate).toBeGreaterThan(0.22);
    expect(r2g.captureRate).toBeGreaterThan(0.11);
    // The game-faithful kill-drop mineral economy (AH-0MWT5CRJ600382MS) lifted
    // per-deployment minerals past the parent's 9.0 / 6.0 target; hostile
    // mineral absorption (AH-0MWT5CSF8003CFQF) then re-dropped the swallowed
    // count. The opportunistic-collection change (AH-0MWXMI93200916Z7) moved
    // the competent bot's default decisions again and re-measured the pair: a
    // captured sortie banks ~116–157 minerals at its mini-boss checkpoint and
    // the grind line's mean is ~58–83 on the two rings (re-measured after the
    // F6 one-per-category hold-full guarantee, AH-0MXF0K6XG008WR7Z, following
    // the area weapon Depth Charge joining the drop pool, F4 AH-0MXF0K194003R5CD).
    // The before-figures are 5.83 / 3.06 per deployment.
    // Re-measured when the arena began modelling the hex strength/weakness
    // charge (AH-0MXHFY230007CTR8), again after the edge clearance term
    // retired (AH-0MXROBAX0002NNT0), and after the producer-approved Quake/Arc
    // AOE radius increase (AH-0MXTO6GDK003K79Y).
    expect(r1g.mineralsPerDeployment).toBeCloseTo(68.1111, 4);
    expect(r2g.mineralsPerDeployment).toBeCloseTo(50.8333, 4);
    expect(r1g.mineralsPerCapturedDeployment).toBeCloseTo(122.6, 4);
    expect(r2g.mineralsPerCapturedDeployment).toBeCloseTo(101.6667, 4);
    // The rush line (one weapon hex per ring) still banks nothing on ring 1;
    // on ring 2 the larger Quake/Arc AOE radius now lets one of its three
    // sorties capture (AH-0MXTO6GDK003K79Y) — recorded, not assumed.
    expect(line(1, 'rush').income.captured).toBe(0);
    expect(line(2, 'rush').income.captured).toBe(1);
  });

  it('records a shorter unlock pace for every rings-1-2 entry', () => {
    const pace = new Map(
      line(1, 'grind').unlockPace.map((entry) => [
        entry.id,
        entry.deploymentsToAfford,
      ]),
    );
    // Campaign-slice before: hull-2 55 / wave_laser 30 / ricochet 23 /
    // cluster 40 / hardened_plating 20 ring-1-grind deployments. Re-baselined
    // After pass-through collection and the ring's capture-progress aggression
    // ramp, then the ring-1 opening retune (AH-0MWFDQ9EY004NO4X re-baseline,
    // then AH-0MWW28ET2002PNI8's `hex-r1-1` 2 → 1): 38 / 21 / 16 / 28 / 14.
    // The game-faithful kill-drop economy (AH-0MWT5CRJ600382MS) then lifted
    // banked minerals ~7×, and hostile mineral absorption
    // (AH-0MWT5CSF8003CFQF) lifted them further, so every entry is affordable
    // in a handful of deployments: 6 / 2 / 4 / 3 / 2 — still shorter than the
    // campaign slice for every entry.
    expect(pace.get('hull-2')).toBe(6);
    expect(pace.get('wave_laser')).toBe(2);
    expect(pace.get('ricochet')).toBe(4);
    expect(pace.get('cluster')).toBe(3);
    expect(pace.get('hardened_plating')).toBe(2);
  });
});

describe('ring timing: report rendering', () => {
  it('renders the totals, the measured runs and the budget verdict', () => {
    const report = simulateRingTiming({
      ringIndex: 1,
      strategy: 'grind',
      seeds: [1],
      hexes: modelRing(),
      runDeployment: fakeRunner(),
    });
    const text = formatRingTimingReport(report);
    expect(text).toContain('Ring 1 · grind · seed 1');
    expect(text).toContain('measured runs');
    expect(text).toContain('42.0 min');
    expect(text).toContain('5–15 min per hex');
    expect(text).toContain('ring window 30–90 min');
    expect(text).toContain('in-window');
  });

  it('reports the banked cores alongside the banked salvage', () => {
    const report = simulateRingTiming({
      ringIndex: 1,
      strategy: 'grind',
      seeds: [1],
      hexes: modelRing(),
      runDeployment: fakeRunner(3),
    });
    // Six deployments, three captured (aggressions 1, 2, 2): one core each.
    expect(report.runs[0].salvageCores).toBe(3);
    expect(report.runs[0].salvageBanked).toBe(3 * 18);
    expect(report.summary.salvageCores.mean).toBe(3);
    expect(formatRingTimingReport(report)).toContain('3.0 cores');
  });

  /**
   * A fake runner whose riskiness differs **per seed**, so the same ring
   * measures different retry totals across seeds 1–3 — the population whose
   * aggregate the report must render (AH-0MWGVXB95002W7KI).
   *
   * Below `riskyFromBySeed[seed]` a deployment is a 300-second capture; at or
   * above it a 30-second loss. Each loss is replayed at its own measured
   * length, so `retryMinutes` is losses × 0.5 min, and `retakeMinutes` scales
   * with the line's measured mean deployment.
   */
  function seedVaryingRunner(
    riskyFromBySeed: Readonly<Record<number, number>>,
  ): RingDeploymentRunner {
    return (request) => {
      const riskyFrom =
        riskyFromBySeed[request.seed] ?? Number.POSITIVE_INFINITY;
      return request.aggression >= riskyFrom
        ? { seconds: 30, captured: false, minerals: 5, hits: 3 }
        : { seconds: 300, captured: true, minerals: 18, hits: 0 };
    };
  }

  /**
   * **GREEN-AFTER (AH-0MWGVXB95002W7KI, fixed by AH-0MWGVXJ5V008QV50).**
   * These cases pin the multi-seed population contract of
   * `formatRingTimingReport`: every metric line describes the seed set, never
   * `report.runs[0]` (seed 1). They were authored under Vitest's `it.fails`
   * (the repo's red-before/green-after convention) while the three per-run
   * lines still rendered from `report.runs[0]`; the implement sibling now
   * reads the summary aggregates, so this describe block is plain `it`.
   *
   * The seed-varying runner makes each seed's retry total differ, which is
   * what turns the population mixing back into a visible red assertion: on
   * the grind line seed 1 loses one deployment (0.5 min retried), seed 2
   * three (1.5 min) and seed 3 five (2.5 min) — the mean is 1.5 min while
   * `runs[0]` holds 0.5 min.
   */
  it(
    'renders the retries line from the seed-set mean, never seed 1’s sample',
    () => {
      const report = simulateRingTiming({
        ringIndex: 1,
        strategy: 'grind',
        seeds: [1, 2, 3],
        hexes: modelRing(),
        runDeployment: seedVaryingRunner({ 1: 6, 2: 3, 3: 2 }),
      });
      // The seed-varying runner really made the retry totals differ:
      // 0.5 / 1.5 / 2.5 min, mean 1.5 min — seed 1's 0.5 min is not the
      // seed-set figure.
      expect(report.runs.map((run) => run.retryMinutes)).toEqual([
        0.5,
        1.5,
        2.5,
      ]);
      const text = formatRingTimingReport(report);
      expect(text).toMatch(/retries\s+1\.5 min/);
      expect(text).not.toMatch(/retries\s+0\.5 min/);
    },
  );

  it(
    'renders the exposed re-capture line from the seed-set mean, never seed 1’s sample',
    () => {
      const report = simulateRingTiming({
        ringIndex: 1,
        strategy: 'rush',
        seeds: [1, 2, 3],
        hexes: modelRing(),
        retakeChancePercent: 50,
        runDeployment: seedVaryingRunner({
          1: 6,
          2: Number.POSITIVE_INFINITY,
          3: Number.POSITIVE_INFINITY,
        }),
      });
      // The rush line plays only the weapon hex (aggression 6): seed 1 loses
      // it (0.5-min measured deployment → 6.25 min re-capture), seeds 2–3
      // capture it (5.0 min → 17.5 min); the mean is 13.75 min → renders
      // "13.8 min", while runs[0] holds 6.25 min → "6.3 min".
      expect(report.runs.map((run) => run.retakeMinutes)).toEqual([
        6.25,
        17.5,
        17.5,
      ]);
      const text = formatRingTimingReport(report);
      expect(text).toMatch(/exposed re-capture\s+13\.8 min/);
      expect(text).not.toMatch(/exposed re-capture\s+6\.3 min/);
    },
  );

  it('keeps the between-sorties line on the aggregate (a seed-invariant 12.0 min)', () => {
    // The flat 2-minute visit per deployment is seed-invariant, so on this
    // ring the multi-seed mean coincides with every seed's value — the line
    // cannot distinguish populations, but it pins the aggregate contract:
    // after the implement sibling the rendered value comes from the
    // summary's betweenSortieMinutes mean, never `report.runs[0]`.
    const report = simulateRingTiming({
      ringIndex: 1,
      strategy: 'grind',
      seeds: [1, 2, 3],
      hexes: modelRing(),
      runDeployment: seedVaryingRunner({ 1: 6, 2: 3, 3: 2 }),
    });
    expect(report.runs.map((run) => run.betweenSortieMinutes)).toEqual([
      12,
      12,
      12,
    ]);
    expect(formatRingTimingReport(report)).toMatch(
      /between sorties\s+12\.0 min/,
    );
  });

  it('a single-seed report still renders that seed’s sole figures under the `seed 1` header', () => {
    // Single-seed means are the seed's own figures by identity: with the same
    // seed-varying runner the retries line shows seed 1's 0.5 min (its only
    // measurement), not an aggregate of several.
    const report = simulateRingTiming({
      ringIndex: 1,
      strategy: 'grind',
      seeds: [1],
      hexes: modelRing(),
      runDeployment: seedVaryingRunner({ 1: 6 }),
    });
    const text = formatRingTimingReport(report);
    expect(text).toContain('Ring 1 · grind · seed 1');
    expect(text).toMatch(/retries\s+0\.5 min/);
    expect(text).toMatch(/between sorties\s+12\.0 min/);
  });
});

/**
 * The per-deployment income view (AH-0MWCOWTOR00994NA): a captured
 * deployment banks exactly **one core** plus the minerals it held at the
 * mini-boss checkpoint, and a loss banks nothing — so per-deployment income
 * is the arithmetical mean over every deployment a line plays (losses count
 * as 0), and the checkpoint figure is the mean over captured deployments
 * only.
 */
describe('ring timing: per-deployment income (AH-0MWCOWTOR00994NA)', () => {
  it('derives the per-deployment income from a measured report', () => {
    const report = simulateRingTiming({
      ringIndex: 1,
      strategy: 'grind',
      seeds: [1],
      hexes: modelRing(),
      runDeployment: fakeRunner(3),
    });
    // Aggressions 1, 2, 2 captured (18 minerals each) and 3, 4, 6 lost: the
    // fake runner's safe runs collect 18 minerals, its lost runs 5 (forfeit).
    const income = derivePerDeploymentIncome(report);
    expect(income.deployments).toBe(6);
    expect(income.captured).toBe(3);
    expect(income.captureRate).toBeCloseTo(0.5, 6);
    expect(income.mineralsPerDeployment).toBeCloseTo(3 * 18 / 6, 6);
    expect(income.mineralsPerCapturedDeployment).toBe(18);
    expect(income.coresPerDeployment).toBeCloseTo(0.5, 6);
    expect(income.coresPerCapturedDeployment).toBe(1);
    // The comparison aid: each core is worth CORE_MINERAL_EQUIVALENT minerals.
    expect(income.mineralEquivalentPerDeployment).toBeCloseTo(
      income.mineralsPerDeployment + income.coresPerDeployment * CORE_MINERAL_EQUIVALENT,
      6,
    );
  });

  it('reports an all-loss line as zero income', () => {
    const report = simulateRingTiming({
      ringIndex: 1,
      strategy: 'rush',
      seeds: [1],
      hexes: modelRing(),
      runDeployment: fakeRunner(1),
    });
    const income = derivePerDeploymentIncome(report);
    expect(income.captured).toBe(0);
    expect(income.mineralsPerDeployment).toBe(0);
    expect(income.coresPerDeployment).toBe(0);
    expect(income.captureRate).toBe(0);
  });

  it('aggregates across seeds before deriving the income', () => {
    const report = simulateRingTiming({
      ringIndex: 1,
      strategy: 'grind',
      seeds: [1, 2, 3],
      hexes: modelRing(),
      runDeployment: fakeRunner(3),
    });
    const income = derivePerDeploymentIncome(report);
    // Every seed behaves identically under the fake runner.
    expect(income.deployments).toBe(18);
    expect(income.captured).toBe(9);
    expect(income.mineralsPerDeployment).toBeCloseTo(9, 6);
    expect(income.coresPerDeployment).toBeCloseTo(0.5, 6);
  });
});

/**
 * The unlock pace (AH-0MWCOWTOR00994NA, AC2): deployments needed to afford
 * each rings-1-2 catalogue entry from the measured per-deployment income.
 * A purchase needs **both** currencies at once (canBuy/buy), so the pace is
 * the slower of the two currency bounds — minerals and cores — never their
 * sum or a mineral-only rate.
 */
describe('ring timing: the unlock pace (AH-0MWCOWTOR00994NA)', () => {
  /** The buyable rings-1-2 catalogue entries, in catalogue order. */
  const BUYABLE = [
    'hull-2',
    'hull-3',
    'hardened_plating',
    // The defending-bot skill modifier (AH-0MVWZYJ740037EZ1).
    'anti_maw_plating',
    // The authored level-bearing power-ups (AH-0MWKT12BT001106T): the pace
    // report measures every buyable entry, not the attract bot's choice.
    'bomb',
    'magnet',
    // The derived weapon rows (AH-0MWWI3KIO001DY5C) are appended after the
    // authored set in `WEAPON_CATALOGUE` order. Every non-excluded weapon is
    // buyable since the producer's price ladder (AH-0MWWMIKCA0068VOT); the
    // legacy starter `spread` joined the measured set when it was priced like
    // its siblings (AH-0MXBCFMZE008TDVZ), so no zero-price weapon is skipped.
    'spread',
    'dual',
    'rapid',
    'wave_laser',
    'ricochet',
    'cluster',
    'options',
    'nova',
    'mortar',
    'arc',
    'quake',
    'depth_charge',
    'rear_guard',
    'broadside',
    'railgun',
    'shard_swarm',
    'heavy_slug',
    // The three weapon-evolution unlocks (AH-0MX4WTJVP009TPT5) are appended
    // after the weapon rows in `WEAPON_PAIRINGS` order. The pace report
    // measures every buyable entry, so the fusions appear whether or not their
    // half gate is met yet.
    'chain_ricochet',
    'cluster_barrage',
    'fan_escort',
  ];

  it('derives deployments-to-afford from both currency bounds', () => {
    const income: PerDeploymentIncome = {
      deployments: 6,
      captured: 3,
      captureRate: 0.5,
      mineralsPerDeployment: 9,
      coresPerDeployment: 0.5,
      mineralsPerCapturedDeployment: 18,
      coresPerCapturedDeployment: 1,
      mineralEquivalentPerDeployment: 9 + 0.5 * CORE_MINERAL_EQUIVALENT,
    };
    const pace = deriveUnlockPace(income);
    expect(pace.map((entry) => entry.id)).toEqual(BUYABLE);
    const byId = new Map(pace.map((entry) => [entry.id, entry]));
    // hull-2 (220 minerals / 3 cores): 220/9 → 25 deployments; cores are the
    // cheaper bound (3/0.5 = 6), so the mineral bound decides.
    expect(byId.get('hull-2')!.deploymentsToAfford).toBe(25);
    expect(byId.get('hull-2')!.mineralBoundDeployments).toBe(25);
    expect(byId.get('hull-2')!.coreBoundDeployments).toBe(6);
    expect(byId.get('hull-2')!.price).toEqual({ minerals: 220, cores: 3 });
    // hull-3 (320 minerals / 4 cores): 320/9 → 36 deployments; the cores are
    // still the cheaper bound (4/0.5 = 8), so minerals decide. The ring-2
    // special-reward hull is the tree's most expensive unlock.
    expect(byId.get('hull-3')!.deploymentsToAfford).toBe(36);
    expect(byId.get('hull-3')!.mineralBoundDeployments).toBe(36);
    expect(byId.get('hull-3')!.coreBoundDeployments).toBe(8);
    expect(byId.get('hull-3')!.price).toEqual({ minerals: 320, cores: 4 });
    // ricochet (90 minerals / 2 cores): 90/9 = 10 ≶ 2/0.5 = 4 → minerals.
    expect(byId.get('ricochet')!.deploymentsToAfford).toBe(10);
    // spread (100/1): 100/9 → 12 deployments (cores: 2), the entry tier.
    expect(byId.get('spread')!.deploymentsToAfford).toBe(12);
    expect(byId.get('spread')!.price).toEqual({ minerals: 100, cores: 1 });
    // hardened_plating (80/1): 80/9 → 9 deployments.
    expect(byId.get('hardened_plating')!.deploymentsToAfford).toBe(9);
    // wave_laser (120/1): 120/9 → 14.
    expect(byId.get('wave_laser')!.deploymentsToAfford).toBe(14);
    // cluster (160/1): 160/9 → 18.
    expect(byId.get('cluster')!.deploymentsToAfford).toBe(18);
    // The authored power-ups gain explicit rows while every pre-existing row's
    // number stays byte-identical (AH-0MWKT12BT001106T A6): bomb (130/1) →
    // 130/9 → 15 deployments; magnet (200/2) → 200/9 → 23.
    expect(byId.get('bomb')!.deploymentsToAfford).toBe(15);
    expect(byId.get('bomb')!.price).toEqual({ minerals: 130, cores: 1 });
    expect(byId.get('magnet')!.deploymentsToAfford).toBe(23);
    expect(byId.get('magnet')!.minRing).toBe(2);
    // The eleven promoted ladder rows (AH-0MWWMIKCA0068VOT) gain explicit
    // rows: `dual` (100/1) → 100/9 → 12 deployments; `rapid` (110/2) → 13
    // (cores are the cheaper bound: 4); `arc` (250/3) → 28 (cores: 6).
    expect(byId.get('dual')!.deploymentsToAfford).toBe(12);
    expect(byId.get('rapid')!.deploymentsToAfford).toBe(13);
    expect(byId.get('arc')!.deploymentsToAfford).toBe(28);
  });

  it('reports an infinite pace for a line that banks nothing', () => {
    const zero: PerDeploymentIncome = {
      deployments: 6,
      captured: 0,
      captureRate: 0,
      mineralsPerDeployment: 0,
      coresPerDeployment: 0,
      mineralsPerCapturedDeployment: 0,
      coresPerCapturedDeployment: 0,
      mineralEquivalentPerDeployment: 0,
    };
    const pace = deriveUnlockPace(zero);
    expect(pace.every((entry) => entry.deploymentsToAfford === Number.POSITIVE_INFINITY)).toBe(
      true,
    );
  });

  it('derives the pace from a measured report rather than hand-edited numbers', () => {
    const report = simulateRingTiming({
      ringIndex: 1,
      strategy: 'grind',
      seeds: [1],
      hexes: modelRing(),
      runDeployment: fakeRunner(3),
    });
    const pace = deriveUnlockPace(derivePerDeploymentIncome(report));
    // Same income (9 minerals / 0.5 cores per deployment) as the pinned case.
    expect(pace.find((entry) => entry.id === 'hull-2')!.deploymentsToAfford).toBe(25);
  });
});

describe('ring timing: income report rendering (AH-0MWCOWTOR00994NA)', () => {
  it('renders the checkpoint income and the unlock pace table', () => {
    const report = simulateRingTiming({
      ringIndex: 1,
      strategy: 'grind',
      seeds: [1],
      hexes: modelRing(),
      runDeployment: fakeRunner(3),
    });
    const text = formatIncomeReport(report);
    expect(text).toContain('Ring 1 · grind');
    expect(text).toContain('6 (3 captured, 50.0%)');
    expect(text).toContain('18.0 at the mini-boss checkpoint per captured');
    expect(text).toContain('1.0 per captured');
    expect(text).toContain('unlock pace');
    expect(text).toContain('hull-2');
    expect(text).toContain('25 deployments');
  });
});

/**
 * ## The one-level deployment model (parent: AH-0MWCOWSVN003X81A)
 *
 * A deployment is **one hex, one level**, played as the shipped **five-wave
 * sortie** — the level's first four regular waves plus the wave-5 mini-boss
 * composition, truncated with the same pure helper the game uses
 * (`truncateCampaignForDeployment` / `DEPLOYMENT_WAVE_COUNT` in
 * `src/scenes/hangarWar/hangarDeployment.ts`) — through the arena's per-level
 * mode. The arena emits `level_cleared` when the fifth wave's composition
 * clears (the mini-boss encounter itself is not simulated — the fidelity gap
 * stated on the parent), and the deployment's length is that event's tick ×
 * `dt`. Neither `ticksSimulated` nor `won` describes a deployment: the run
 * keeps simulating past the clear and `won` is false while the asteroid
 * shadow-hazard lingers.
 *
 * **Red-before/green-after (AH-0MWCQ4EZD006YWHV).** These cases pin the model
 * against the current campaign-slice harness: every case fails on the
 * pre-change harness at the intended assertion (the red witnesses are recorded
 * on the work item) and is wrapped in Vitest's `it.fails` — the repo's
 * red-before/green-after convention — so the suite stays green on pre-change
 * HEAD. The implementation item (AH-0MWCQ4FWN009J9DM) **flips every
 * `it.fails` back to a plain `it`** and implements the model; a leftover
 * `it.fails` then fails the suite, so this is a real target rather than a
 * permanent exemption.
 */
describe('ring timing: the one-level deployment model', () => {
  /**
   * A runner whose reports model the one-level deployment: a captured sortie
   * clears at `clearSeconds`, a death before it ends at `deathSeconds`.
   * Aggressions at or above `loseFrom` die before the clear (default: never).
   */
  function oneLevelRunner(options: {
    readonly clearSeconds?: number;
    readonly deathSeconds?: number;
    readonly loseFrom?: number;
  }): RingDeploymentRunner {
    const clearSeconds = options.clearSeconds ?? 45;
    const deathSeconds = options.deathSeconds ?? 12;
    const loseFrom = options.loseFrom ?? Number.POSITIVE_INFINITY;
    return (request) =>
      request.aggression >= loseFrom
        ? { seconds: deathSeconds, captured: false, minerals: 3, hits: 1 }
        : { seconds: clearSeconds, captured: true, minerals: 18, hits: 0 };
  }

  it(
    'a per-level deployment measures its level_cleared tick — one tick exactly, never the run length or won',
    () => {
      const dt = DEFAULT_RING_TIMING_DT;
      // This test pins the *event seam* (when `level_cleared` is emitted), not
      // the deployment's duration, so it gets a generous window: the
      // opportunistic-collection change made the bot spend longer clearing
      // level 1 with no enemy fire (AH-0MWXMI93200916Z7), and 18 000 ticks was
      // no longer enough. The ring-timing harness's own deployment budget is
      // unchanged.
      const ticks = RING_DEPLOYMENT_TICKS * 3;
      const seed = 11;
      const level = 1;

      // The sortie this measures is the shipped five-wave one: the level's
      // first four regular waves plus the wave-5 mini-boss composition,
      // truncated by the SAME pure helper the game uses — never a hard-coded
      // 5 or 10 (AH-0MWCQ4EZD006YWHV coordination note).
      const sortie = truncateCampaignForDeployment([getLevelDefinition(level)!])[0];
      expect(sortie.waves).toHaveLength(DEPLOYMENT_WAVE_COUNT);
      expect(sortie.waves[DEPLOYMENT_WAVE_COUNT - 1].miniBoss).toBe(true);
      expect(
        sortie.waves
          .slice(0, DEPLOYMENT_WAVE_COUNT - 1)
          .some((wave) => wave.miniBoss),
      ).toBe(false);

      // A deterministic no-fire balance: the per-level arena ignores the
      // wave `shootEnabled` gate (its documented fidelity boundary) and every
      // enemy fires, so the competent bot cannot survive one level long enough
      // to clear it. Zeroing `shotProbability` pins the seam the runner reads
      // (`level_cleared` with its tick) for a fixed seed instead of leaving it
      // hostage to the bot's survival. The armed ring-2 entry loadout (five
      // lives, three weapons) is what a measured deployment actually launches
      // with (AH-0MW9QA2YC009PSF5). The window is generous (three times the
      // deployment budget) so the seam is pinned regardless of how long the
      // opportunistic-collection bot takes to clear the no-fire sortie.
      const noFireBalance = {
        ...loadBalanceConfig(),
        enemies: loadBalanceConfig().enemies.map((enemy) => ({
          ...enemy,
          shotProbability: 0,
        })),
      };
      const armedLoadout = resolveDeploymentLoadout(ringEntryOwnership(2));

      // Read the seam the runner must consume: a per-level run emits
      // `level_cleared` on the same tick it detects the final wave's clear.
      // (The asteroid shadow-hazard is off here so the sortie clears
      // deterministically — nothing lingers, so `won` is true at the end; the
      // model's *other* guard shape — `won` false while an asteroid lingers —
      // is the real runner's everyday outcome and is why the duration must
      // never come from `won`.)
      const arena = runArena(resolvePolicyFactory('competent').create(), {
        seed,
        ticks,
        dt,
        level,
        balance: noFireBalance,
        spawns: { asteroids: 0 },
        sampleEveryTicks: ticks,
        startingLoadout: {
          lives: armedLoadout.lives,
          speedMultiplier: armedLoadout.speedMultiplier,
          weapons: armedLoadout.weapons,
        },
      });
      const cleared = arena.records.find(
        (record): record is TelemetryEventRecord =>
          record.kind === 'event' && record.event === 'level_cleared',
      );
      expect(cleared).toBeDefined();
      const finalWaveCleared = arena.records
        .filter(
          (record): record is TelemetryEventRecord =>
            record.kind === 'event' && record.event === 'wave_cleared',
        )
        .at(-1);
      const lastKill = arena.records
        .filter(
          (record): record is TelemetryEventRecord =>
            record.kind === 'event' && record.event === 'enemy_killed',
        )
        .at(-1);
      expect(finalWaveCleared).toBeDefined();
      expect(lastKill).toBeDefined();
      // The one-tick emission convention, pinned literally: the level-clear is
      // emitted on the tick the final wave-clear is detected — exactly one
      // tick after the final wave's last member fell — so a later refactor
      // cannot silently shift every deployment's measured length.
      expect(cleared!.tick).toBe(finalWaveCleared!.tick);
      expect(cleared!.tick).toBe(lastKill!.tick + 1);
      // The run keeps simulating past the clear to `config.ticks`, so the run
      // length (here 900 s) is not the deployment's length.
      expect(arena.ticksSimulated).toBeGreaterThan(cleared!.tick);
      expect(arena.ticksSimulated).toBe(ticks);

      const result = createArenaDeploymentRunner()({
        seed,
        hexId: 'hex-r1-2',
        aggression: 0,
        level,
        ticks,
        dt,
        balance: noFireBalance,
        loadout: armedLoadout,
      });
      // A cleared sortie is captured, and its duration is the clear tick × dt:
      // the deployment ends at the clear, not at the 900 s run window. (This
      // pair was the red witness while the runner still played the campaign
      // slice; the one-level runner turns it green, AH-0MWCQ4FWN009J9DM.)
      expect(result.captured).toBe(true);
      expect(result.seconds).toBeLessThan(ticks * dt);
    },
    REAL_ARENA_TIMEOUT_MS,
  );

  it(
    'a cleared sortie is captured; a death before it is a loss charged its own measured length',
    () => {
      const report = simulateRingTiming({
        ringIndex: 1,
        strategy: 'grind',
        seeds: [1],
        hexes: modelRing(),
        runDeployment: oneLevelRunner({ clearSeconds: 45, deathSeconds: 12, loseFrom: 3 }),
      });
      const run = report.runs[0];
      const capturedByHex = new Map<string, boolean>([
        ['hex-1', true],
        ['hex-2', true],
        ['hex-3', false],
        ['hex-4', true],
        ['hex-5', false],
        ['hex-6', false],
      ]);
      for (const deployment of run.deployments) {
        const captured = capturedByHex.get(deployment.hexId)!;
        expect(deployment.captured).toBe(captured);
        expect(deployment.retries).toBe(captured ? 0 : 1);
        if (captured) {
          // A captured sortie costs exactly its measured clear length.
          expect(deployment.minutes).toBeCloseTo(deployment.seconds / 60, 5);
        } else {
          // A loss costs the death's measured length, replayed once at that
          // same length — never the flat 5-minute retry window.
          expect(deployment.seconds).toBe(12);
          expect(deployment.minutes).toBeCloseTo(2 * (deployment.seconds / 60), 5);
        }
      }
      expect(run.captured).toBe(3);
      expect(run.losses).toBe(3);
    },
  );

  it(
    'a lost deployment’s retry is its own measured length × retriesPerLoss — never the flat 5-minute window',
    () => {
      const report = simulateRingTiming({
        ringIndex: 1,
        strategy: 'grind',
        seeds: [1],
        hexes: modelRing(),
        retriesPerLoss: 2,
        runDeployment: oneLevelRunner({ clearSeconds: 45, deathSeconds: 12, loseFrom: 0 }),
      });
      const run = report.runs[0];
      expect(run.losses).toBe(6);
      // Each loss replays its own measured 12 s, twice: 6 × 2 × 0.2 min.
      expect(run.retryMinutes).toBeCloseTo(6 * 2 * (12 / 60), 5);
      // The retired flat 5-minute window (RING_DEPLOYMENT_TICKS × dt / 60) is
      // no longer the retry price.
      const retiredFlatMinutes = (RING_DEPLOYMENT_TICKS * DEFAULT_RING_TIMING_DT) / 60;
      expect(run.retryMinutes).not.toBeCloseTo(6 * 2 * retiredFlatMinutes, 5);
    },
  );

  it(
    'the between-sortie allowance stays a flat, documented 2 minutes, and the total uses the measured retry',
    () => {
      const report = simulateRingTiming({
        ringIndex: 1,
        strategy: 'grind',
        seeds: [1],
        hexes: modelRing(),
        runDeployment: oneLevelRunner({ clearSeconds: 45, deathSeconds: 12, loseFrom: 3 }),
      });
      const run = report.runs[0];
      // The flat 2-minute visit is shipped data, pinned literally.
      expect(DEFAULT_BETWEEN_SORTIE_MINUTES).toBe(2);
      expect(run.betweenSortieMinutes).toBe(6 * DEFAULT_BETWEEN_SORTIE_MINUTES);
      // 3 clears × 0.75 min + 3 losses × (0.2 measured + 0.2 retried) + 12 min
      // of between-sortie visits.
      expect(run.totalMinutes).toBeCloseTo(
        3 * 0.75 + 3 * (0.2 + 0.2) + 6 * DEFAULT_BETWEEN_SORTIE_MINUTES,
        5,
      );
    },
  );

  it(
    'a rush re-capture charges the line’s measured mean deployment plus the 2-minute visit (Q4 = a)',
    () => {
      const report = simulateRingTiming({
        ringIndex: 1,
        strategy: 'rush',
        seeds: [1],
        hexes: modelRing(),
        runDeployment: oneLevelRunner({ clearSeconds: 45 }),
        retakeChancePercent: 70,
      });
      const run = report.runs[0];
      expect(run.deployments).toHaveLength(1);
      expect(run.exposedHexes).toBe(5);
      expect(run.expectedRetakes).toBeCloseTo(5 * 0.7, 5);
      // The line's measured mean deployment (here its single 45 s sortie)
      // plus the unchanged 2-minute visit — not the retired 18 000-tick window.
      const meanDeployment = run.deployments[0].seconds / 60;
      expect(run.retakeMinutes).toBeCloseTo(
        run.expectedRetakes * (meanDeployment + DEFAULT_BETWEEN_SORTIE_MINUTES),
        5,
      );
      const retiredWindowMinutes = (RING_DEPLOYMENT_TICKS * DEFAULT_RING_TIMING_DT) / 60;
      expect(run.retakeMinutes).not.toBeCloseTo(
        run.expectedRetakes * (retiredWindowMinutes + DEFAULT_BETWEEN_SORTIE_MINUTES),
        5,
      );
    },
  );

  it(
    'is deterministic: the same seeds and options reproduce the measured seconds, retries and re-capture',
    () => {
      const options = {
        ringIndex: 1,
        strategy: 'rush' as const,
        seeds: [1, 2],
        retriesPerLoss: 2,
        retakeChancePercent: 70,
        runDeployment: oneLevelRunner({ clearSeconds: 45, deathSeconds: 12, loseFrom: 3 }),
      };
      const first = simulateRingTiming(options);
      const second = simulateRingTiming(options);
      expect(second).toEqual(first);
      expect(second.runs[0]).toEqual(first.runs[0]);
      // The reported numbers are the new model's, not the campaign slice's:
      for (const run of first.runs) {
        // The one rush sortie is lost at its measured 12 s, replayed twice.
        expect(run.retryMinutes).toBeCloseTo(2 * (12 / 60), 5);
        // Re-capture: 5 exposed hexes × 70 % × (the measured 0.2 min + visit).
        expect(run.retakeMinutes).toBeCloseTo(
          5 * 0.7 * ((12 / 60) + DEFAULT_BETWEEN_SORTIE_MINUTES),
          5,
        );
      }
    },
  );
});
