/**
 * Pure defence resolver and frontier aggression clock tests
 * (AH-0MVUXCA0J0011W88, part of **Build Candidate D — Hangar War**).
 *
 * The ring's defence is **algorithmic**: a hex holds or falls from stored
 * numbers, with no simulated battle and no flown defender. These tests pin the
 * contract the rest of the ring builds on:
 *
 * - the resolver's table-driven outcomes (defender ahead, attacker ahead, exact
 *   tie, outmatched defence), its aggression scaling and its bounded seeded
 *   jitter;
 * - the frontier tick's aggression rise, its hold/fall transition, its answerable
 *   attacker origin and its queued (`pendingAttacks`) resolutions;
 * - replay determinism — the same payload, seed and clock reproduce every hold
 *   and fall;
 * - the hangar assault resolver (AH-0MWEZZ4U70069RC6): repel/fall/tie from the
 *   stored defender sum vs the massed force, the massed-force derivation from
 *   the ring's stored aggressions, the shared seeded jitter stream, replay
 *   determinism and totality on corrupt inputs;
 * - the two ring-side derivations the capture-cycle gate feeds the resolver
 *   (AH-0MWEZZ5AQ000W3M8): the massed-force base and the held-ring defender
 *   sum, both from stored numbers only, so no caller re-derives a figure;
 * - the deferred-scope guarantee (producer decision Q2 = a): a secured ring has
 *   no neighbour to be attacked from, so a tick reports **no** attacks and there
 *   is no hangar-defence pass.
 *
 * The ring data is the **real generated ring 1** (`ringDefinitionsFor`,
 * `src/core/hangarWar/hexRing.ts`; the authored ring table was retired by
 * AH-0MWLE773R001WCC2) for the tick tests, so the geometry (which hex is
 * adjacent to which) is never
 * re-declared here; the resolver's own tests use plain numbers and inject a
 * jitter-free tuning so every expected figure is a documented one.
 */

import { describe, expect, it } from 'vitest';

import { GENERATED_RING_DEFINITIONS } from './__fixtures__/generatedRings';
import { findRingDefinition, ringDefinitionsFor } from './hexRing';
import {
  DEFAULT_FRONTIER_TUNING,
  HEX_INCOME_MINERALS_PER_AGGRESSION,
  advanceClock,
  attackingNeighbour,
  createFrontierClock,
  defenderHasPersistedUpgrades,
  frontierClockFor,
  hexAggressionEligibleToReceive,
  authoredRingBaseMass,
  heldRingDefenderSum,
  hexIncome,
  massedAssaultBase,
  redistributeAggression,
  resolveDefence,
  resolveHangarAssault,
  ringAggressionBudget,
  runFrontierTick,
  rankAttackTargets,
  selectReinforcedHex,
  weakenedAggression,
  type FrontierTickOptions,
  type FrontierTickRecord,
  type FrontierTuning,
} from './hexDefence';
import { areNeighbours, createRingState } from './hexRing';
import {
  aggressionMapOf,
  aggressionScenario,
  everyHexMax,
  runTickSequence,
} from './__fixtures__/aggressionScenarios';
import { checkRingAggression, ringAggressionTotal } from './aggressionInvariants';
import { MINIMUM_PLAYER_STRENGTH } from './hangarEconomy';
import type {
  DefenceSkill,
  DefenderUpgradeSnapshot,
  HangarWarPayload,
  HexDefender,
  HexState,
  PendingAttack,
} from './types';

/** Ring 1's authored ids, in clockwise generation order. */
const RING_ONE_IDS = createRingState(1, GENERATED_RING_DEFINITIONS).hexes.map(
  (hex) => hex.id,
);

/** The plain comparison tuning: no jitter, so expectations are exact. */
const NO_JITTER: FrontierTuning = Object.freeze({
  ...DEFAULT_FRONTIER_TUNING,
  jitterPercent: 0,
});

/** A tick that always attacks and never jitters (deterministic transitions). */
const ALWAYS_ATTACK: FrontierTuning = Object.freeze({
  ...NO_JITTER,
  attackChancePercent: 100,
});

/** A tick that raises no aggression, so a test can pin the stored value. */
const QUIET_RISE: FrontierTuning = Object.freeze({
  ...ALWAYS_ATTACK,
  aggressionRiseMin: 0,
  aggressionRiseMax: 0,
});

/** Always-attack, no rise, but the shipped jitter kept (seed tests pin it). */
const SEEDED_JITTER: FrontierTuning = Object.freeze({
  ...DEFAULT_FRONTIER_TUNING,
  attackChancePercent: 100,
  aggressionRiseMin: 0,
  aggressionRiseMax: 0,
});

/** The seed the default payload builder carries. */
const DEFAULT_TEST_SEED = 424242;

/**
 * A fresh ring 1 state (every hex unheld) with its **generated** base
 * aggression for the default payload seed (AH-0MWLE74ZV002QDS5), so the ring
 * state and the seed-aware frontier budget agree.
 */
function ringOne(): HexState[] {
  return createRingState(1, ringDefinitionsFor(DEFAULT_TEST_SEED, 1)).hexes;
}

/** Marks `id` held, defended by a bot with `defenceRating`. */
function hold(hexes: HexState[], id: string, defenceRating: number): void {
  const hex = hexes.find((candidate) => candidate.id === id);
  if (!hex) throw new Error(`no hex ${id}`);
  hex.held = true;
  hex.bossDefeated = true;
  hex.defender = { hullId: 'hull-1', defenceRating, bankedMinerals: 5 };
}

/** Sets a hex's stored aggression directly (a payload read from storage). */
function setAggression(hexes: HexState[], id: string, aggression: number): void {
  const hex = hexes.find((candidate) => candidate.id === id);
  if (!hex) throw new Error(`no hex ${id}`);
  hex.aggression = aggression;
}

/** A minimal, valid payload carrying `hexes`. */
function payloadWith(
  hexes: HexState[],
  options: {
    seed?: number;
    ringIndex?: number;
    pendingAttacks?: PendingAttack[];
  } = {},
): HangarWarPayload {
  return {
    version: 1,
    seed: options.seed ?? DEFAULT_TEST_SEED,
    hangar: {
      bankedMinerals: 120,
      bankedCores: 1,
      unlockedHulls: ['hull-1'],
      unlockedWeapons: ['spread'],
      ownedModifiers: [],
      activeHull: 'hull-1',
      activeLoadout: { startingWeapons: ['spread'], modifiers: [] },
    },
    ring: { ringIndex: options.ringIndex ?? 1, hexes },
    pendingAttacks: options.pendingAttacks ?? [],
    bestScore: 0,
  };
}

/** The hex with `id` in `payload`, or a loud failure. */
function hexOf(payload: HangarWarPayload, id: string): HexState {
  const hex = payload.ring.hexes.find((candidate) => candidate.id === id);
  if (!hex) throw new Error(`no hex ${id}`);
  return hex;
}

describe('resolveDefence', () => {
  it.each([
    {
      name: 'defender ahead holds the line',
      defenderRating: 12,
      attackingForce: 5,
      aggression: 0,
      outcome: 'held' as const,
      attackStrength: 5,
      margin: 7,
    },
    {
      name: 'attacker ahead takes the hex',
      defenderRating: 3,
      attackingForce: 5,
      aggression: 0,
      outcome: 'fell' as const,
      attackStrength: 5,
      margin: -2,
    },
    {
      name: 'an exact tie holds the line',
      defenderRating: 5,
      attackingForce: 5,
      aggression: 0,
      outcome: 'held' as const,
      attackStrength: 5,
      margin: 0,
    },
  ])('$name', ({ defenderRating, attackingForce, aggression, outcome, attackStrength, margin }) => {
    const resolution = resolveDefence(
      { defenderRating, attackingForce, aggression, seed: 1 },
      NO_JITTER,
    );

    expect(resolution.outcome).toBe(outcome);
    expect(resolution.attackStrength).toBe(attackStrength);
    expect(resolution.margin).toBe(margin);
    expect(resolution.aggressionMultiplierPercent).toBe(100);
    expect(resolution.jitterPercent).toBe(0);
  });

  it('scales the attack by the hex aggression, and never weakens it', () => {
    const strengths = [0, 1, 2, 3, 4, 6].map((aggression) => {
      const resolution = resolveDefence(
        { defenderRating: 0, attackingForce: 4, aggression, seed: 1 },
        NO_JITTER,
      );
      expect(resolution.aggressionMultiplierPercent).toBe(100 + 15 * aggression);
      return resolution.attackStrength;
    });

    // 4, 4.6 → 5, 5.2 → 5, 5.8 → 6, 6.4 → 6, 7.6 → 8
    expect(strengths).toEqual([4, 5, 5, 6, 6, 8]);
  });

  it('turns a hold into a fall as the frontier aggression rises (outmatched)', () => {
    const atRest = resolveDefence(
      { defenderRating: 5, attackingForce: 4, aggression: 0, seed: 7 },
      NO_JITTER,
    );
    const risen = resolveDefence(
      { defenderRating: 5, attackingForce: 4, aggression: 3, seed: 7 },
      NO_JITTER,
    );

    expect(atRest.outcome).toBe('held');
    expect(atRest.margin).toBe(1);
    expect(risen.outcome).toBe('fell');
    expect(risen.margin).toBe(-1);
    expect(risen.attackStrength).toBeGreaterThan(atRest.attackStrength);
  });

  it('draws jitter within its documented bounds, deterministically per seed', () => {
    const bounds = DEFAULT_FRONTIER_TUNING.jitterPercent;
    const jitters = new Set<number>();

    for (let seed = 0; seed < 200; seed += 1) {
      const input = {
        defenderRating: 10,
        attackingForce: 10,
        aggression: 0,
        seed,
      };
      const resolution = resolveDefence(input);

      expect(resolution.jitterPercent).toBeGreaterThanOrEqual(-bounds);
      expect(resolution.jitterPercent).toBeLessThanOrEqual(bounds);
      // ±10 % of an unscaled force of 10 can only reach 9…11.
      expect(resolution.attackStrength).toBeGreaterThanOrEqual(9);
      expect(resolution.attackStrength).toBeLessThanOrEqual(11);
      // Same seed, same numbers, same resolution (a replay is exact).
      expect(resolveDefence(input)).toEqual(resolution);
      jitters.add(resolution.jitterPercent);
    }

    // The draw is jitter, not a constant: different seeds must differ.
    expect(jitters.size).toBeGreaterThan(1);
  });

  it('is a pure function of the four stored numbers (no battle state)', () => {
    const input = {
      defenderRating: 7,
      attackingForce: 6,
      aggression: 2,
      seed: 99,
    };
    const before = { ...input };

    const first = resolveDefence(input);
    const second = resolveDefence({ ...input });

    expect(first).toEqual(second);
    expect(input).toEqual(before);
  });
});

/**
 * A first-slate style defending skill: a flat bonus against one boss identity.
 *
 * Skills are **stored data** (`HexDefender.skills`), so the tests author them
 * inline rather than reading the catalogue — the resolver must never depend on
 * which hull or modifier happens to grant one.
 */
function skill(
  bossType: string,
  bonus: number,
  id = `vs-${bossType}`,
): DefenceSkill {
  return { id, name: `Trained against ${bossType}`, bossType, bonus };
}

describe('resolveDefence — defending-bot skills (AH-0MVWZYJ740037EZ1)', () => {
  it('adds a matching skill’s bonus to the effective rating (a bonus that saves the hex)', () => {
    // Baseline: rating 3 against a force of 5 falls by 2.
    const plain = resolveDefence(
      { defenderRating: 3, attackingForce: 5, aggression: 0, seed: 1 },
      NO_JITTER,
    );
    expect(plain.outcome).toBe('fell');
    expect(plain.attackStrength).toBe(5);
    expect(plain.margin).toBe(-2);

    // The same bot, trained against the attacking boss, holds on the tie rule.
    const skilled = resolveDefence(
      {
        defenderRating: 3,
        attackingForce: 5,
        aggression: 0,
        seed: 1,
        attackerType: 'maw-of-ashes',
        skills: [skill('maw-of-ashes', 2)],
      },
      NO_JITTER,
    );

    expect(skilled.outcome).toBe('held');
    expect(skilled.attackStrength).toBe(5);
    expect(skilled.skillBonusTotal).toBe(2);
    expect(skilled.effectiveDefenderRating).toBe(5);
    expect(skilled.margin).toBe(0);
    // The stored rating is published unchanged beside the effective one.
    expect(skilled.defenderRating).toBe(3);
  });

  it('falls short when the bonus does not cover the deficit (the boundary is exact)', () => {
    const oneShort = resolveDefence(
      {
        defenderRating: 3,
        attackingForce: 5,
        aggression: 0,
        seed: 1,
        attackerType: 'maw-of-ashes',
        skills: [skill('maw-of-ashes', 1)],
      },
      NO_JITTER,
    );

    expect(oneShort.effectiveDefenderRating).toBe(4);
    expect(oneShort.margin).toBe(-1);
    expect(oneShort.outcome).toBe('fell');
  });

  it('leaves a non-matching attack resolved exactly as before', () => {
    const plain = resolveDefence(
      { defenderRating: 3, attackingForce: 5, aggression: 2, seed: 31 },
      NO_JITTER,
    );
    const mismatched = resolveDefence(
      {
        defenderRating: 3,
        attackingForce: 5,
        aggression: 2,
        seed: 31,
        attackerType: 'iron-crusher',
        skills: [skill('maw-of-ashes', 9)],
      },
      NO_JITTER,
    );

    expect(mismatched).toEqual({
      ...plain,
      skillBonusTotal: 0,
      effectiveDefenderRating: plain.defenderRating,
      appliedSkills: [],
    });
  });

  it('resolves an untyped attack unmodified, even when the bot carries skills', () => {
    // A hex with no authored definition has no boss identity, so there is
    // nothing for a skill to match: documented total behaviour, never a throw.
    const untyped = resolveDefence(
      {
        defenderRating: 3,
        attackingForce: 5,
        aggression: 0,
        seed: 5,
        skills: [skill('maw-of-ashes', 9), skill('the-dawnbreaker', 9)],
      },
      NO_JITTER,
    );

    expect(untyped.skillBonusTotal).toBe(0);
    expect(untyped.appliedSkills).toEqual([]);
    expect(untyped.effectiveDefenderRating).toBe(3);
    expect(untyped.margin).toBe(-2);
    expect(untyped.outcome).toBe('fell');
  });

  it('sums every matching skill and reports only the ones applied', () => {
    const hullSkill = skill('maw-of-ashes', 2, 'bulwark-line-breaker');
    const modifierSkill = skill('maw-of-ashes', 3, 'maw-warded');
    const unused = skill('the-dawnbreaker', 9);

    const resolution = resolveDefence(
      {
        defenderRating: 1,
        attackingForce: 5,
        aggression: 0,
        seed: 2,
        attackerType: 'maw-of-ashes',
        skills: [hullSkill, unused, modifierSkill],
      },
      NO_JITTER,
    );

    // Both grants coexist on one defender: the bonuses add.
    expect(resolution.skillBonusTotal).toBe(5);
    expect(resolution.appliedSkills).toEqual([hullSkill, modifierSkill]);
    expect(resolution.effectiveDefenderRating).toBe(6);
    expect(resolution.outcome).toBe('held');
    expect(resolution.margin).toBe(1);
  });

  it('does not consume the seeded jitter stream (skills touch only the rating)', () => {
    const base = {
      defenderRating: 10,
      attackingForce: 10,
      aggression: 1,
      seed: 424242,
    };
    const plain = resolveDefence(base);
    const skilled = resolveDefence({
      ...base,
      attackerType: 'maw-of-ashes',
      skills: [skill('maw-of-ashes', 4)],
    });

    // The draw is identical, so a replay reproduces every hold and fall.
    expect(skilled.jitterPercent).toBe(plain.jitterPercent);
    expect(skilled.attackStrength).toBe(plain.attackStrength);
    expect(skilled.margin).toBe(plain.margin + 4);
  });

  it('is total on corrupt skills: unusable entries contribute nothing', () => {
    const resolution = resolveDefence(
      {
        defenderRating: 3,
        attackingForce: 5,
        aggression: 0,
        seed: 1,
        attackerType: 'maw-of-ashes',
        skills: [
          null as unknown as DefenceSkill,
          { id: 'bad', name: 'Bad', bossType: 'maw-of-ashes', bonus: -6 },
          { id: 'nan', name: 'NaN', bossType: 'maw-of-ashes', bonus: Number.NaN },
          { id: 'frac', name: 'Frac', bossType: 'maw-of-ashes', bonus: 1.9 },
        ],
      },
      NO_JITTER,
    );

    // Negative/NaN collapse to 0, a fractional bonus truncates to 1.
    expect(resolution.skillBonusTotal).toBe(1);
    expect(resolution.appliedSkills).toHaveLength(1);
    expect(resolution.appliedSkills[0].id).toBe('frac');
  });
});

describe('resolveHangarAssault', () => {
  it.each([
    {
      name: 'the held ring ahead repels the massed assault',
      defenderSum: 12,
      attackerBase: 5,
      aggression: 0,
      outcome: 'repelled' as const,
      attackStrength: 5,
      margin: 7,
    },
    {
      name: 'a heavier massed force breaks the hangar',
      defenderSum: 3,
      attackerBase: 5,
      aggression: 0,
      outcome: 'fell' as const,
      attackStrength: 5,
      margin: -2,
    },
    {
      name: 'an exact tie holds the line (margin 0 repels)',
      defenderSum: 5,
      attackerBase: 5,
      aggression: 0,
      outcome: 'repelled' as const,
      attackStrength: 5,
      margin: 0,
    },
  ])('$name', ({ defenderSum, attackerBase, aggression, outcome, attackStrength, margin }) => {
    const resolution = resolveHangarAssault(
      { defenderSum, attackerBase, aggression, seed: 1 },
      NO_JITTER,
    );

    expect(resolution.outcome).toBe(outcome);
    expect(resolution.attackStrength).toBe(attackStrength);
    expect(resolution.margin).toBe(margin);
    expect(resolution.aggressionMultiplierPercent).toBe(100);
    expect(resolution.jitterPercent).toBe(0);
  });

  it('scales the massed force by the ring aggression, and never weakens it', () => {
    const strengths = [0, 1, 2, 3, 4, 6].map((aggression) => {
      const resolution = resolveHangarAssault(
        { defenderSum: 0, attackerBase: 4, aggression, seed: 1 },
        NO_JITTER,
      );
      expect(resolution.aggressionMultiplierPercent).toBe(100 + 15 * aggression);
      return resolution.attackStrength;
    });

    // The exact hex-resolver figures: a risen ring presses harder.
    expect(strengths).toEqual([4, 5, 5, 6, 6, 8]);
  });

  it('turns a repel into a fall as the ring aggression rises (outmatched)', () => {
    const atRest = resolveHangarAssault(
      { defenderSum: 5, attackerBase: 4, aggression: 0, seed: 7 },
      NO_JITTER,
    );
    const risen = resolveHangarAssault(
      { defenderSum: 5, attackerBase: 4, aggression: 3, seed: 7 },
      NO_JITTER,
    );

    expect(atRest.outcome).toBe('repelled');
    expect(atRest.margin).toBe(1);
    expect(risen.outcome).toBe('fell');
    expect(risen.margin).toBe(-1);
    expect(risen.attackStrength).toBeGreaterThan(atRest.attackStrength);
  });

  it('uses the same bounded seeded jitter stream as the hex resolver', () => {
    const input = {
      defenderSum: 10,
      attackerBase: 8,
      aggression: 2,
      seed: 1234,
    };
    const defence = resolveDefence(
      { defenderRating: input.defenderSum, attackingForce: input.attackerBase, aggression: 2, seed: 1234 },
    );
    const assault = resolveHangarAssault(input);

    // The same seed, the same draw: the assault reuses the hex resolver's
    // bounded (±10 %) jitter stream bit-for-bit.
    expect(assault.jitterPercent).toBe(defence.jitterPercent);
    expect(assault.attackStrength).toBe(defence.attackStrength);
  });

  it('draws jitter within its documented ±10 % bounds, deterministically per seed', () => {
    const bounds = DEFAULT_FRONTIER_TUNING.jitterPercent;
    const jitters = new Set<number>();

    for (let seed = 0; seed < 200; seed += 1) {
      const input = { defenderSum: 10, attackerBase: 10, aggression: 0, seed };
      const resolution = resolveHangarAssault(input);

      expect(resolution.jitterPercent).toBeGreaterThanOrEqual(-bounds);
      expect(resolution.jitterPercent).toBeLessThanOrEqual(bounds);
      // ±10 % of an unscaled massed force of 10 can only reach 9…11.
      expect(resolution.attackStrength).toBeGreaterThanOrEqual(9);
      expect(resolution.attackStrength).toBeLessThanOrEqual(11);
      // Same seed, same numbers, same resolution (a replay is exact).
      expect(resolveHangarAssault(input)).toEqual(resolution);
      jitters.add(resolution.jitterPercent);
    }

    // The draw is jitter, not a constant: different seeds must differ.
    expect(jitters.size).toBeGreaterThan(1);
  });

  it('is a pure function of the four stored numbers (no battle state)', () => {
    const input = { defenderSum: 7, attackerBase: 6, aggression: 2, seed: 99 };
    const before = { ...input };

    const first = resolveHangarAssault(input);
    const second = resolveHangarAssault({ ...input });

    expect(first).toEqual(second);
    expect(input).toEqual(before);
  });

  it('is total on corrupt numbers: negative, fractional and non-finite collapse to 0, never throwing', () => {
    const corrupt = [
      { defenderSum: Number.NaN, attackerBase: 8, aggression: 1, seed: 5 },
      { defenderSum: -3, attackerBase: 8, aggression: 1, seed: 5 },
      { defenderSum: 2.9, attackerBase: 8, aggression: 1, seed: 5 },
      { defenderSum: 8, attackerBase: Number.POSITIVE_INFINITY, aggression: 1, seed: 5 },
      { defenderSum: 8, attackerBase: -6, aggression: -2, seed: 5 },
      { defenderSum: 8, attackerBase: 2, aggression: Number.NaN, seed: Number.NaN },
    ];
    for (const input of corrupt) {
      const resolution = resolveHangarAssault(input);
      // Every figure collapses to a whole, non-negative number — never a throw.
      expect(resolution.defenderSum).toBeGreaterThanOrEqual(0);
      expect(resolution.attackerBase).toBeGreaterThanOrEqual(0);
      expect(resolution.aggression).toBeGreaterThanOrEqual(0);
      expect(Number.isFinite(resolution.attackStrength)).toBe(true);
      expect(['repelled', 'fell']).toContain(resolution.outcome);
      expect(resolution.margin).toBe(resolution.defenderSum - resolution.attackStrength);
    }
  });
});

describe('massedAssaultBase — the massed-force derivation from stored ring numbers', () => {
  it('sums the ring hexes\' stored aggressions (Q2 answer A: sum of ring hex aggression)', () => {
    const hexes = ringOne();
    RING_ONE_IDS.forEach((id, index) => setAggression(hexes, id, index + 1));

    expect(massedAssaultBase({ ringIndex: 1, hexes })).toBe(1 + 2 + 3 + 4 + 5 + 6);
  });

  it('derives from stored aggression alone — hold state and defender ratings never matter', () => {
    const hexes = ringOne();
    RING_ONE_IDS.forEach((id) => setAggression(hexes, id, 2));
    const unheldBase = massedAssaultBase({ ringIndex: 1, hexes });

    hold(hexes, RING_ONE_IDS[0], 50);
    hold(hexes, RING_ONE_IDS[1], 9);

    expect(massedAssaultBase({ ringIndex: 1, hexes })).toBe(unheldBase);
  });

  it('is total on corrupt hex aggressions (each collapses to 0)', () => {
    const hexes = ringOne();
    RING_ONE_IDS.forEach((id, index) =>
      setAggression(hexes, id, index % 2 === 0 ? Number.NaN : -1),
    );

    expect(massedAssaultBase({ ringIndex: 1, hexes })).toBe(0);
  });

  it('feeds a derived base into the resolver: the ring repels a quiet frontier and falls to a risen one', () => {
    // Every hex held and defended by the basic hull (rating 2) — 6 hexes.
    const hexes = ringOne();
    RING_ONE_IDS.forEach((id) => hold(hexes, id, 2));
    const ring = { ringIndex: 1, hexes };
    const defenderSum = hexes.reduce(
      (sum, hex) => sum + (hex.defender?.defenceRating ?? 0),
      0,
    );
    RING_ONE_IDS.forEach((id) => setAggression(hexes, id, 0));

    const quiet = resolveHangarAssault(
      { defenderSum, attackerBase: massedAssaultBase(ring), aggression: 0, seed: 42 },
      NO_JITTER,
    );
    expect(quiet.outcome).toBe('repelled');
    expect(quiet.attackerBase).toBe(0);
    expect(quiet.margin).toBe(defenderSum);

    RING_ONE_IDS.forEach((id) => setAggression(hexes, id, 3));
    const risen = resolveHangarAssault(
      { defenderSum, attackerBase: massedAssaultBase(ring), aggression: 3, seed: 42 },
      NO_JITTER,
    );
    expect(risen.attackerBase).toBe(18);
    expect(risen.aggressionMultiplierPercent).toBe(145);
    // round(18 × 145 × 100 / 10000) = round(26.1) = 26 > 12 held ratings.
    expect(risen.attackStrength).toBe(26);
    expect(risen.outcome).toBe('fell');
    expect(risen.margin).toBe(12 - 26);
  });
});

describe('heldRingDefenderSum — the defender-side derivation from stored ring numbers', () => {
  it('sums the held hexes\' stored defender ratings (AH-0MWEZZ5AQ000W3M8 AC3)', () => {
    const hexes = ringOne();
    hold(hexes, RING_ONE_IDS[0], 6);
    hold(hexes, RING_ONE_IDS[1], 9);
    hold(hexes, RING_ONE_IDS[2], 2);

    expect(heldRingDefenderSum({ ringIndex: 1, hexes })).toBe(17);
  });

  it('ignores unheld hexes even when they still carry a stale defender', () => {
    const hexes = ringOne();
    hold(hexes, RING_ONE_IDS[0], 5);
    // A corrupt/stale payload: an unheld hex that still has a defender object.
    const unheld = hexes.find((hex) => hex.id === RING_ONE_IDS[1]);
    if (!unheld) throw new Error('no hex');
    unheld.held = false;
    unheld.defender = { hullId: 'hull-1', defenceRating: 40, bankedMinerals: 0 };

    expect(heldRingDefenderSum({ ringIndex: 1, hexes })).toBe(5);
  });

  it('is 0 for an unheld ring and for hexes with no defender', () => {
    const hexes = ringOne();
    expect(heldRingDefenderSum({ ringIndex: 1, hexes })).toBe(0);

    for (const id of RING_ONE_IDS) {
      const hex = hexes.find((candidate) => candidate.id === id);
      if (!hex) throw new Error(`no hex ${id}`);
      hex.held = true;
      hex.defender = null;
    }

    expect(heldRingDefenderSum({ ringIndex: 1, hexes })).toBe(0);
  });

  it('derives from stored defender ratings alone — stored aggression never matters', () => {
    const hexes = ringOne();
    RING_ONE_IDS.forEach((id) => hold(hexes, id, 3));
    const quiet = heldRingDefenderSum({ ringIndex: 1, hexes });

    RING_ONE_IDS.forEach((id, index) => setAggression(hexes, id, index + 5));

    expect(heldRingDefenderSum({ ringIndex: 1, hexes })).toBe(quiet);
    expect(quiet).toBe(18);
  });

  it('is total on corrupt defender ratings: negative, fractional and non-finite collapse to 0', () => {
    const hexes = ringOne();
    const corrupt = [Number.NaN, -4, 2.9, Number.POSITIVE_INFINITY];
    RING_ONE_IDS.forEach((id, index) => {
      const hex = hexes.find((candidate) => candidate.id === id);
      if (!hex) throw new Error(`no hex ${id}`);
      hex.held = true;
      hex.defender = {
        hullId: 'hull-1',
        defenceRating: corrupt[index % corrupt.length] as number,
        bankedMinerals: 0,
      };
    });

    // Only the fractional 2.9 survives, truncated to 2 — never a throw.
    expect(heldRingDefenderSum({ ringIndex: 1, hexes })).toBe(2);
  });

  it('feeds the resolver end-to-end from one ring: the ring defends against its own quiet frontier', () => {
    const hexes = ringOne();
    RING_ONE_IDS.forEach((id) => hold(hexes, id, 2));
    RING_ONE_IDS.forEach((id) => setAggression(hexes, id, 0));
    const ring = { ringIndex: 1, hexes };

    const resolution = resolveHangarAssault(
      {
        defenderSum: heldRingDefenderSum(ring),
        attackerBase: massedAssaultBase(ring),
        aggression: 0,
        seed: 11,
      },
      NO_JITTER,
    );

    expect(resolution.defenderSum).toBe(12);
    expect(resolution.attackerBase).toBe(0);
    expect(resolution.outcome).toBe('repelled');
  });
});

describe('hexIncome — the pure held-hex income rule (AH-0MWL8CDGN005878A)', () => {
  it('pays nothing for an empty ring', () => {
    expect(hexIncome([])).toBe(0);
  });

  it('pays HEX_INCOME_MINERALS_PER_AGGRESSION × aggression for one held hex', () => {
    // The doubled rate (AH-0MX2GWXO0006Q7NZ): 20 minerals per aggression point.
    expect(HEX_INCOME_MINERALS_PER_AGGRESSION).toBe(20);
    expect(hexIncome([{ held: true, aggression: 4 }])).toBe(80);
    expect(hexIncome([{ held: true, aggression: 0 }])).toBe(0);
  });

  it('counts only held hexes (a partially held ring)', () => {
    const income = hexIncome([
      { held: true, aggression: 2 },
      { held: false, aggression: 9 },
      { held: true, aggression: 3 },
    ]);
    expect(income).toBe(20 * (2 + 3));
  });

  it('pays nothing for a fallen hex (held === false, aggression retained)', () => {
    // `applyDefence` keeps a fallen hex's aggression, so the rule gates on
    // `held`, not on the aggression value.
    expect(hexIncome([{ held: false, aggression: 6 }])).toBe(0);
  });

  it('normalises hostile input to a non-negative whole number', () => {
    expect(
      hexIncome([
        { held: true, aggression: -5 },
        { held: true, aggression: Number.NaN },
        { held: true, aggression: 2.9 },
        { held: true, aggression: Number.POSITIVE_INFINITY },
        { held: true },
      ]),
    ).toBe(20 * 2);
  });

  it('is total over a malformed hex list', () => {
    expect(hexIncome(undefined as unknown as never)).toBe(0);
    expect(
      hexIncome([null as unknown as never, 'oops' as unknown as never]),
    ).toBe(0);
  });

  it('consumes no RNG (a repeated call is identical, no seeded stream touched)', () => {
    const hexes = [{ held: true, aggression: 7 }];
    expect(hexIncome(hexes)).toBe(hexIncome(hexes));
  });
});

describe('createFrontierClock / advanceClock', () => {
  it('normalises the seed and the tick count', () => {
    expect(createFrontierClock(-1, 3).seed).toBe(0xffff_ffff);
    expect(createFrontierClock(Number.NaN).seed).toBe(0);
    expect(createFrontierClock(7, -5).tick).toBe(0);
    expect(createFrontierClock(7, 2.9).tick).toBe(2);
  });

  it('advances only forwards, and is total', () => {
    const clock = createFrontierClock(5, 4);
    expect(advanceClock(clock).tick).toBe(5);
    expect(advanceClock(clock, 3).tick).toBe(7);
    expect(advanceClock(clock, -2)).toBe(clock);
    expect(advanceClock(clock, Number.NaN)).toBe(clock);
    expect(advanceClock(clock, 1.9).tick).toBe(5);
    expect(clock.tick).toBe(4);
  });
});

describe('attackingNeighbour', () => {
  it('presses from the most aggressive unheld ring neighbour', () => {
    const hexes = ringOne();
    // hex-r1-1 (1,0) is adjacent to hex-r1-2 (1,-1) and hex-r1-6 (0,1).
    hold(hexes, RING_ONE_IDS[0], 8);
    setAggression(hexes, RING_ONE_IDS[1], 0);
    setAggression(hexes, RING_ONE_IDS[5], 9);
    const target = hexOf(payloadWith(hexes), RING_ONE_IDS[0]);

    expect(attackingNeighbour(target, hexes)?.id).toBe(RING_ONE_IDS[5]);

    setAggression(hexes, RING_ONE_IDS[5], 0);
    setAggression(hexes, RING_ONE_IDS[1], 5);
    expect(attackingNeighbour(target, hexes)?.id).toBe(RING_ONE_IDS[1]);
  });

  it('settles equally aggressive neighbours by id, not array order', () => {
    const hexes = ringOne();
    hold(hexes, RING_ONE_IDS[0], 8);
    setAggression(hexes, RING_ONE_IDS[1], 5);
    setAggression(hexes, RING_ONE_IDS[5], 5);
    const target = hexOf(payloadWith(hexes), RING_ONE_IDS[0]);

    expect(attackingNeighbour(target, hexes)?.id).toBe(RING_ONE_IDS[1]);
    expect(attackingNeighbour(target, [...hexes].reverse())?.id).toBe(
      RING_ONE_IDS[1],
    );
  });

  it('reports no origin when every neighbour is held (secured ring)', () => {
    const hexes = ringOne();
    for (const id of RING_ONE_IDS) hold(hexes, id, 10);
    const target = hexOf(payloadWith(hexes), RING_ONE_IDS[0]);

    expect(attackingNeighbour(target, hexes)).toBeNull();
  });

  it('reports no origin when the ring has no neighbours (a partial save)', () => {
    const hexes = ringOne().slice(0, 1);
    hold(hexes, RING_ONE_IDS[0], 10);
    const target = hexOf(payloadWith(hexes), RING_ONE_IDS[0]);

    expect(attackingNeighbour(target, hexes)).toBeNull();
  });
});

describe('runFrontierTick', () => {
  it('redistributes within the strength budget instead of raising every hex', () => {
    const payload = payloadWith(ringOne());
    const total = (hexes: readonly HexState[]): number =>
      hexes.reduce((sum, hex) => sum + hex.aggression, 0);
    const beforeTotal = total(payload.ring.hexes);

    const { payload: next, record } = runFrontierTick(payload);
    const afterTotal = total(next.ring.hexes);

    expect(record.attacks).toEqual([]);
    expect(record.playerStrength).toBeGreaterThan(0);
    expect(record.beatableCeiling).toBeGreaterThanOrEqual(0);
    // The minimum fleet carries the authored base mass: no net growth.
    expect(afterTotal).toBe(beforeTotal);
    expect(afterTotal).toBe(record.aggressionBudget);
    // A rise on any hex is paid for by a fall on another.
    if (record.rose > 0) expect(record.fell).toBeGreaterThan(0);
    // At least one deployment stays within reach.
    expect(
      next.ring.hexes.some((hex) => hex.aggression <= record.beatableCeiling),
    ).toBe(true);
  });

  it('advances the injected clock by exactly one tick', () => {
    const payload = payloadWith(ringOne());

    const { clock, record } = runFrontierTick(payload, {
      clock: createFrontierClock(payload.seed, 42),
    });

    expect(record.tick).toBe(42);
    expect(clock).toEqual({ seed: payload.seed, tick: 43 });
  });

  it('is order-free: a clock advanced to tick N matches one created at tick N', () => {
    const payload = payloadWith(ringOne());
    let advanced = createFrontierClock(payload.seed);
    for (let index = 0; index < 42; index += 1) advanced = advanceClock(advanced);

    expect(advanced.tick).toBe(42);
    expect(
      runFrontierTick(payload, { clock: advanced, tuning: ALWAYS_ATTACK }),
    ).toEqual(
      runFrontierTick(payload, {
        clock: createFrontierClock(payload.seed, 42),
        tuning: ALWAYS_ATTACK,
      }),
    );
  });

  it('takes a hex back when the defender is outmatched and names the attacker', () => {
    const hexes = ringOne();
    hold(hexes, RING_ONE_IDS[0], 0);
    const payload = payloadWith(hexes);

    // The frontier telegraphs the attack; the next tick resolves it.
    const queued = runFrontierTick(payload, { tuning: QUIET_RISE });
    expect(queued.record.attacks).toEqual([]);
    expect(queued.payload.pendingAttacks).toHaveLength(1);

    const { payload: next, record } = runFrontierTick(queued.payload, {
      tuning: { ...QUIET_RISE, attackChancePercent: 0 },
    });

    expect(record.attacks).toHaveLength(1);
    const [attack] = record.attacks;
    expect(attack.hexId).toBe(RING_ONE_IDS[0]);
    expect(attack.outcome).toBe('fell');
    expect(attack.source).toBe('pending');
    expect(attack.defenderRating).toBe(0);
    expect(attack.attackStrength).toBeGreaterThan(0);
    expect(attack.margin).toBeLessThan(0);

    // The named origin is an unheld neighbouring hex the player can strike.
    const origin = hexOf(payload, attack.attackerOriginId);
    expect(origin.held).toBe(false);
    expect(attack.attackerOrigin).toEqual({ q: origin.q, r: origin.r });

    const taken = hexOf(next, RING_ONE_IDS[0]);
    expect(taken.held).toBe(false);
    expect(taken.defender).toBeNull();
    // The hex keeps its captured progress: only the hold was lost.
    expect(taken.bossDefeated).toBe(true);
  });

  it('holds the line when the defending bot beats the attack', () => {
    const hexes = ringOne();
    hold(hexes, RING_ONE_IDS[0], 99);
    const payload = payloadWith(hexes, {
      pendingAttacks: [{ hexId: RING_ONE_IDS[0], force: 2 }],
    });

    const { payload: next, record } = runFrontierTick(payload, {
      tuning: { ...QUIET_RISE, attackChancePercent: 0 },
    });

    expect(record.attacks).toHaveLength(1);
    expect(record.attacks[0].outcome).toBe('held');
    expect(record.attacks[0].margin).toBeGreaterThan(0);
    expect(hexOf(next, RING_ONE_IDS[0]).held).toBe(true);
    expect(hexOf(next, RING_ONE_IDS[0]).defender).toEqual({
      hullId: 'hull-1',
      defenceRating: 99,
      bankedMinerals: 5,
    });
  });

  it("records the hex's aggression as the multiplier the attack faced", () => {
    const hexes = ringOne();
    hold(hexes, RING_ONE_IDS[0], 0);
    const payload = payloadWith(hexes, {
      pendingAttacks: [{ hexId: RING_ONE_IDS[0], force: 4 }],
    });

    const { payload: next, record } = runFrontierTick(payload, {
      tuning: { ...ALWAYS_ATTACK, attackChancePercent: 0 },
    });

    const [attack] = record.attacks;
    expect(attack.aggression).toBe(hexOf(next, attack.hexId).aggression);
    expect(attack.aggressionMultiplierPercent).toBe(
      100 + DEFAULT_FRONTIER_TUNING.aggressionPercentPerPoint * attack.aggression,
    );
    // Aggression scales the force up, never down, and the margin is its deficit.
    expect(attack.attackStrength).toBeGreaterThanOrEqual(attack.attackingForce);
    expect(attack.margin).toBe(attack.defenderRating - attack.attackStrength);
    expect(attack.outcome).toBe(attack.margin >= 0 ? 'held' : 'fell');
  });

  it('resolves and consumes a queued attack (pendingAttacks)', () => {
    const hexes = ringOne();
    hold(hexes, RING_ONE_IDS[0], 4);
    const payload = payloadWith(hexes, {
      pendingAttacks: [{ hexId: RING_ONE_IDS[0], force: 100 }],
    });

    const { payload: next, record } = runFrontierTick(payload, {
      // No rise, no jitter and no new front: only the queued attack resolves.
      tuning: { ...QUIET_RISE, attackChancePercent: 0 },
    });

    expect(record.attacks).toHaveLength(1);
    expect(record.attacks[0].source).toBe('pending');
    expect(record.attacks[0].outcome).toBe('fell');
    expect(record.attacks[0].attackingForce).toBe(100);
    expect(next.pendingAttacks).toEqual([]);
    expect(hexOf(next, RING_ONE_IDS[0]).held).toBe(false);
  });

  it('drops a stale queued attack instead of retrying it forever', () => {
    const hexes = ringOne();
    // The queued target is not held any more (a fall already happened).
    const payload = payloadWith(hexes, {
      pendingAttacks: [{ hexId: RING_ONE_IDS[0], force: 100 }],
    });

    const { payload: next, record } = runFrontierTick(payload, {
      tuning: { ...QUIET_RISE, attackChancePercent: 0 },
    });

    expect(record.attacks).toEqual([]);
    expect(next.pendingAttacks).toEqual([]);
  });

  it('opens no new front when nothing is held', () => {
    const { record } = runFrontierTick(payloadWith(ringOne()), {
      tuning: ALWAYS_ATTACK,
    });

    expect(record.attacks).toEqual([]);
  });

  it('never attacks a hex with no unheld neighbour to strike from', () => {
    const hexes = ringOne();
    // Everything is held except the far side of the ring, which is two steps
    // from the target: the frontier cannot reach it, so the target is quiet.
    for (const id of RING_ONE_IDS) hold(hexes, id, 0);
    const payload = payloadWith(hexes);

    const { payload: next, record } = runFrontierTick(payload, {
      tuning: ALWAYS_ATTACK,
    });

    expect(record.attacks).toEqual([]);
    for (const hex of next.ring.hexes) expect(hex.held).toBe(true);
  });

  it('does not mutate the caller payload (the transition is pure)', () => {
    const hexes = ringOne();
    hold(hexes, RING_ONE_IDS[0], 0);
    const payload = payloadWith(hexes, {
      pendingAttacks: [{ hexId: RING_ONE_IDS[0], force: 100 }],
    });
    const before = JSON.parse(JSON.stringify(payload)) as HangarWarPayload;

    runFrontierTick(payload, { tuning: ALWAYS_ATTACK });

    expect(payload).toEqual(before);
  });

  it('replays identically from the same payload and seed', () => {
    const hexes = ringOne();
    hold(hexes, RING_ONE_IDS[0], 6);
    hold(hexes, RING_ONE_IDS[1], 2);
    setAggression(hexes, RING_ONE_IDS[0], 4);
    const payload = payloadWith(hexes);

    const replay = (): HangarWarPayload => {
      let state = payload;
      let clock = createFrontierClock(payload.seed);
      for (let index = 0; index < 6; index += 1) {
        const tick = runFrontierTick(state, { clock });
        state = tick.payload;
        clock = tick.clock;
      }
      return state;
    };

    const first = replay();
    const second = replay();
    expect(second).toEqual(first);
  });

  it('is driven by a different seed when the injected clock says so', () => {
    const hexes = ringOne();
    hold(hexes, RING_ONE_IDS[0], 0);
    const payload = payloadWith(hexes, {
      pendingAttacks: [{ hexId: RING_ONE_IDS[0], force: 4 }],
    });
    const tuning: FrontierTuning = {
      ...SEEDED_JITTER,
      attackChancePercent: 0,
    };

    const withStoredSeed = runFrontierTick(payload, {
      clock: createFrontierClock(payload.seed),
      tuning,
    });
    const storedJitter = withStoredSeed.record.attacks[0].jitterPercent;

    // Across the first 40 seeds, the jitter draw must differ from the stored
    // seed's draw (every outcome is deterministic, so this cannot flake).
    const aDifferentSeedDiffers = Array.from(
      { length: 40 },
      (_, index) => index,
    ).some((seed) => {
      const tick = runFrontierTick(payload, {
        clock: createFrontierClock(seed),
        tuning,
      });
      return tick.record.attacks[0].jitterPercent !== storedJitter;
    });

    expect(aDifferentSeedDiffers).toBe(true);
  });
});

/**
 * Marks `id` held with a defending bot carrying `skills`.
 *
 * The bot's stored `defenceRating` is deliberately *not* inflated by the
 * skills: a skill is a separate stored list the resolver applies, which is what
 * lets the report show the stored and effective ratings side by side.
 */
function holdWithSkills(
  hexes: HexState[],
  id: string,
  defenceRating: number,
  skills: readonly DefenceSkill[],
): void {
  const hex = hexes.find((candidate) => candidate.id === id);
  if (!hex) throw new Error(`no hex ${id}`);
  hex.held = true;
  hex.bossDefeated = true;
  hex.defender = {
    hullId: 'hull-1',
    defenceRating,
    bankedMinerals: 0,
    skills: [...skills],
  };
}

/**
 * Holds a hex with a defender carrying a run-upgrade snapshot
 * (AH-0MWH42DWQ004SAOJ, C6).
 */
function holdWithUpgrades(
  hexes: HexState[],
  id: string,
  defenceRating: number,
  upgradeSnapshot?: DefenderUpgradeSnapshot,
): void {
  const hex = hexes.find((candidate) => candidate.id === id);
  if (!hex) throw new Error(`no hex ${id}`);
  hex.held = true;
  hex.bossDefeated = true;
  if (upgradeSnapshot !== undefined) {
    hex.defender = {
      hullId: 'hull-1',
      defenceRating,
      bankedMinerals: 0,
      upgradeSnapshot,
    };
  } else {
    hex.defender = { hullId: 'hull-1', defenceRating, bankedMinerals: 0 };
  }
}

describe('runFrontierTick — defending-bot skills (AH-0MVWZYJ740037EZ1)', () => {
  it("derives the attacker type from the origin hex's authored boss", () => {
    const hexes = ringOne();
    hold(hexes, RING_ONE_IDS[0], 0);
    const payload = payloadWith(hexes, {
      pendingAttacks: [{ hexId: RING_ONE_IDS[0], force: 4 }],
    });

    const { record } = runFrontierTick(payload, {
      tuning: { ...QUIET_RISE, attackChancePercent: 0 },
    });

    const [attack] = record.attacks;
    expect(attack.attackerType).toBe(
      findRingDefinition(payload.seed, payload.ring.ringIndex, attack.attackerOriginId)
        ?.boss ?? null,
    );
    // The authored origin always names a real boss in the shipped rings.
    expect(attack.attackerType).not.toBeNull();
  });

  it('threads the defender’s skills through so a trained bot keeps a hex a plain one loses', () => {
    // Both payloads hold the same hex with the same stored rating; only the
    // skills differ, so the difference in the outcome is the skill's effect.
    const pending: PendingAttack[] = [{ hexId: RING_ONE_IDS[0], force: 4 }];
    const resolving: FrontierTuning = {
      ...QUIET_RISE,
      attackChancePercent: 0,
    };
    const plainHexes = ringOne();
    hold(plainHexes, RING_ONE_IDS[0], 0);
    const plainTick = runFrontierTick(
      payloadWith(plainHexes, { pendingAttacks: pending }),
      { tuning: resolving },
    );
    const plainAttack = plainTick.record.attacks[0];
    const boss = plainAttack.attackerType as string;
    expect(plainAttack.outcome).toBe('fell');

    // A skill good enough to cover the whole deficit holds the line.
    const skilledHexes = ringOne();
    holdWithSkills(
      skilledHexes,
      RING_ONE_IDS[0],
      0,
      [skill(boss, plainAttack.attackStrength)],
    );
    const skilledTick = runFrontierTick(
      payloadWith(skilledHexes, { pendingAttacks: pending }),
      { tuning: resolving },
    );
    const skilledAttack = skilledTick.record.attacks[0];

    expect(skilledAttack.attackerType).toBe(boss);
    expect(skilledAttack.skillBonusTotal).toBe(plainAttack.attackStrength);
    expect(skilledAttack.appliedSkills).toHaveLength(1);
    expect(skilledAttack.defenderRating).toBe(0);
    expect(skilledAttack.effectiveDefenderRating).toBe(plainAttack.attackStrength);
    expect(skilledAttack.attackStrength).toBe(plainAttack.attackStrength);
    expect(skilledAttack.outcome).toBe('held');
    expect(skilledAttack.margin).toBe(0);
    // The hex is still held afterwards, with its stored rating untouched.
    expect(hexOf(skilledTick.payload, RING_ONE_IDS[0]).held).toBe(true);
    expect(
      hexOf(skilledTick.payload, RING_ONE_IDS[0]).defender?.defenceRating,
    ).toBe(0);
  });

  it('leaves a bot with no skills resolving exactly as it did before', () => {
    const hexes = ringOne();
    hold(hexes, RING_ONE_IDS[0], 4);
    const payload = payloadWith(hexes, {
      pendingAttacks: [{ hexId: RING_ONE_IDS[0], force: 4 }],
    });

    const [attack] = runFrontierTick(payload, {
      tuning: { ...QUIET_RISE, attackChancePercent: 0 },
    }).record.attacks;

    expect(attack.skillBonusTotal).toBe(0);
    expect(attack.appliedSkills).toEqual([]);
    expect(attack.effectiveDefenderRating).toBe(attack.defenderRating);
    expect(attack.margin).toBe(attack.defenderRating - attack.attackStrength);
  });

  it("carries the defender's run-upgrade snapshot on the record (C6, survives a fall)", () => {
    const hexes = ringOne();
    const snapshot: DefenderUpgradeSnapshot = {
      weaponLevels: [{ id: 'spread', level: 2 }],
      powerUpLevels: [{ id: 'shield', level: 1 }],
      consumablePools: [{ id: 'shield', charges: 1 }],
    };
    holdWithUpgrades(hexes, RING_ONE_IDS[0], 15, snapshot);
    const payload = payloadWith(hexes, {
      pendingAttacks: [{ hexId: RING_ONE_IDS[0], force: 100 }],
    });

    const { payload: next, record } = runFrontierTick(payload, {
      tuning: { ...QUIET_RISE, attackChancePercent: 0 },
    });
    const [attack] = record.attacks;
    expect(attack.upgradeSnapshot).toEqual(snapshot);
    // The record keeps the snapshot even when the hex falls (the resolver
    // reads it before `applyDefence` clears the defender post-tick), so the
    // defence report can publish the breakdown of the bot that was there.
    if (attack.outcome === 'fell') {
      expect(hexOf(next, RING_ONE_IDS[0]).defender).toBeNull();
      expect(attack.upgradeSnapshot).toEqual(snapshot);
    }
  });

  it('omits the snapshot field on a record for an un-upgraded defender (byte-identical)', () => {
    const hexes = ringOne();
    hold(hexes, RING_ONE_IDS[0], 4);
    const payload = payloadWith(hexes, {
      pendingAttacks: [{ hexId: RING_ONE_IDS[0], force: 4 }],
    });

    const [attack] = runFrontierTick(payload, {
      tuning: { ...QUIET_RISE, attackChancePercent: 0 },
    }).record.attacks;

    expect('upgradeSnapshot' in attack).toBe(false);
  });

  it('replays identically with skills on the payload (the jitter stream is unchanged)', () => {
    const build = (): HangarWarPayload => {
      const hexes = ringOne();
      holdWithSkills(hexes, RING_ONE_IDS[0], 2, [skill('maw-of-ashes', 3)]);
      holdWithSkills(hexes, RING_ONE_IDS[2], 2, [skill('maw-of-ashes', 3)]);
      return payloadWith(hexes, { seed: 987654 });
    };

    // The same payload + seed reproduces the same record and next payload.
    const first = runFrontierTick(build(), { tuning: SEEDED_JITTER });
    const second = runFrontierTick(build(), { tuning: SEEDED_JITTER });

    expect(second.record).toEqual(first.record);
    expect(second.payload).toEqual(first.payload);
    // And the skills never touched the draw itself.
    for (const attack of first.record.attacks) {
      expect(attack.jitterPercent).toBeGreaterThanOrEqual(
        -DEFAULT_FRONTIER_TUNING.jitterPercent,
      );
      expect(attack.jitterPercent).toBeLessThanOrEqual(
        DEFAULT_FRONTIER_TUNING.jitterPercent,
      );
    }
  });
});

describe('a secured ring (deferred hangar assault, Q2 = a)', () => {
  it('reports no attacks, banks only the held-hex income and gates no hangar defence', () => {
    const hexes = ringOne();
    for (const id of RING_ONE_IDS) hold(hexes, id, 99);
    const payload = payloadWith(hexes);
    const hangarBefore = JSON.parse(JSON.stringify(payload.hangar));

    const { payload: next, record } = runFrontierTick(payload, {
      tuning: ALWAYS_ATTACK,
    });

    // No massed hangar assault: a tick of a completed ring resolves nothing.
    expect(record.attacks).toEqual([]);
    expect(Object.keys(record).sort()).toEqual([
      'aggressionBudget',
      'attacks',
      'beatableCeiling',
      'deltas',
      'fell',
      'hexIncome',
      'playerStrength',
      'rose',
      'tick',
    ]);
    // The only hangar change a quiet tick makes is the held-hex income
    // (AH-0MWL8CDGN005878A); ownership, cores and the loadout are untouched.
    expect(next.hangar.bankedMinerals).toBe(
      hangarBefore.bankedMinerals + record.hexIncome,
    );
    expect({ ...next.hangar, bankedMinerals: hangarBefore.bankedMinerals }).toEqual(
      hangarBefore,
    );
    expect(next.ring.hexes.every((hex) => hex.held)).toBe(true);

    // The next ring opens from data alone — there is no defence pass to run.
    const ringTwo = createRingState(2, GENERATED_RING_DEFINITIONS);
    expect(ringTwo.ringIndex).toBe(2);
    expect(ringTwo.hexes).toHaveLength(12);
    expect(ringTwo.hexes.every((hex) => !hex.held)).toBe(true);
  });
});

describe('frontier tick integration (AH-0MVUXCBBK004EJIP)', () => {
  it('advances the payload\'s own frontier clock position on every tick', () => {
    const hexes = ringOne();
    hold(hexes, RING_ONE_IDS[0], 0);
    const payload = payloadWith(hexes);
    expect(payload.frontierTick).toBeUndefined();

    const first = runFrontierTick(payload, { tuning: ALWAYS_ATTACK });
    expect(first.payload.frontierTick).toBe(1);
    // The payload's clock position always matches the returned clock, so a
    // caller can resume from the persisted payload alone.
    expect(frontierClockFor(first.payload)).toEqual(first.clock);

    const second = runFrontierTick(first.payload, {
      clock: frontierClockFor(first.payload),
      tuning: ALWAYS_ATTACK,
    });
    expect(second.record.tick).toBe(1);
    expect(second.payload.frontierTick).toBe(2);
    expect(frontierClockFor(second.payload)).toEqual(second.clock);
  });

  it('reads an absent frontier tick as the start of the war', () => {
    const payload = payloadWith(ringOne());
    expect(payload.frontierTick).toBeUndefined();
    expect(frontierClockFor(payload)).toEqual({
      seed: payload.seed,
      tick: 0,
    });
  });

  it('resumes the stored position after a save round-trip', () => {
    const hexes = ringOne();
    hold(hexes, RING_ONE_IDS[0], 0);
    const ticked = runFrontierTick(payloadWith(hexes), {
      tuning: ALWAYS_ATTACK,
    });
    const stored = JSON.parse(JSON.stringify(ticked.payload)) as HangarWarPayload;
    expect(stored.frontierTick).toBe(1);
    expect(frontierClockFor(stored)).toEqual(ticked.clock);
  });
});

describe('ringAggressionBudget — the strength → ring budget mapping', () => {
  const ring1 = createRingState(1, GENERATED_RING_DEFINITIONS);
  const ring2 = createRingState(2, GENERATED_RING_DEFINITIONS);

  it('equals the authored base mass at the minimum fleet', () => {
    for (const ring of [ring1, ring2]) {
      expect(ringAggressionBudget(MINIMUM_PLAYER_STRENGTH, ring)).toBe(
        authoredRingBaseMass(ring),
      );
    }
  });

  it('is monotonic non-decreasing in strength', () => {
    let previous = -1;
    for (const strength of [2, 3, 5, 9, 20]) {
      const budget = ringAggressionBudget(strength, ring1);
      expect(budget).toBeGreaterThanOrEqual(previous);
      previous = budget;
    }
  });

  it('clamps at the ring capacity', () => {
    const max = DEFAULT_FRONTIER_TUNING.maxAggression;
    for (const ring of [ring1, ring2]) {
      expect(ringAggressionBudget(1_000, ring)).toBe(max * ring.hexes.length);
    }
  });

  it('leaves room for one beatable hex at the given ceiling', () => {
    const max = DEFAULT_FRONTIER_TUNING.maxAggression;
    for (const ring of [ring1, ring2]) {
      const ceiling = 2;
      expect(ringAggressionBudget(1_000, ring, undefined, ceiling)).toBeLessThanOrEqual(
        max * (ring.hexes.length - 1) + ceiling,
      );
    }
  });

  it('is total on corrupt strength', () => {
    for (const ring of [ring1, ring2]) {
      expect(ringAggressionBudget(Number.NaN, ring)).toBe(authoredRingBaseMass(ring));
      expect(ringAggressionBudget(-10, ring)).toBe(authoredRingBaseMass(ring));
    }
  });
});

describe('ringAggressionBudget — generated rings above 2 (AH-0MWLE7628003D0V5)', () => {
  it.each([3, 4, 10] as const)(
    'derives ring %i’s budget from its generated base mass',
    (ringIndex) => {
      const seed = 0x5eed_1234;
      const ring = createRingState(ringIndex, [], seed);
      const generatedMass = ringDefinitionsFor(seed, ringIndex).reduce(
        (sum, definition) => sum + definition.baseAggression,
        0,
      );

      expect(authoredRingBaseMass(ring, seed)).toBe(generatedMass);
      expect(
        ringAggressionBudget(
          MINIMUM_PLAYER_STRENGTH,
          ring,
          DEFAULT_FRONTIER_TUNING,
          2,
          seed,
        ),
      ).toBe(generatedMass);
    },
  );

  it('holds the mass, floor and beatable-hex guarantee across ticks on a generated ring 4', () => {
    const payload = aggressionScenario(4);
    const expectedMass = ringDefinitionsFor(payload.seed, 4).reduce(
      (sum, definition) => sum + definition.baseAggression,
      0,
    );
    const totalOf = (hexes: readonly HexState[]): number =>
      hexes.reduce((sum, hex) => sum + hex.aggression, 0);
    expect(authoredRingBaseMass(payload.ring, payload.seed)).toBe(expectedMass);
    expect(totalOf(payload.ring.hexes)).toBe(expectedMass);

    for (const snapshot of runTickSequence(payload, 12)) {
      // The minimum fleet never grows the generated mass …
      expect(
        authoredRingBaseMass(snapshot.payload.ring, snapshot.payload.seed),
      ).toBe(expectedMass);
      expect(totalOf(snapshot.payload.ring.hexes)).toBe(expectedMass);
      // … and at least one hex stays beatable within the ceiling.
      expect(
        snapshot.payload.ring.hexes.some(
          (hex) => hex.aggression <= snapshot.record.beatableCeiling,
        ),
      ).toBe(true);
      expect(
        snapshot.payload.ring.hexes.every((hex) => hex.aggression >= 0),
      ).toBe(true);
    }
  });
});

describe('redistributeAggression — the conserving ring mover', () => {
  const MAX = DEFAULT_FRONTIER_TUNING.maxAggression;
  const CEILING = 2;

  /** Turns an aggression map into the mover's input shape. */
  function toHexes(map: ReadonlyMap<string, number>): { id: string; aggression: number }[] {
    return [...map].map(([id, aggression]) => ({ id, aggression }));
  }

  function totalOf(map: ReadonlyMap<string, number>): number {
    let total = 0;
    for (const value of map.values()) total += value;
    return total;
  }

  it.each([1, 2, 3] as const)(
    'conserves the ring total across 20 ticks at ring size %i×6',
    (ringIndex) => {
      const scenario = aggressionScenario(ringIndex);
      let current = aggressionMapOf(scenario);
      const budget = ringAggressionTotal(current);
      for (let tick = 0; tick < 20; tick += 1) {
        const before = totalOf(current);
        const result = redistributeAggression({
          hexes: toHexes(current),
          budget,
          beatableCeiling: CEILING,
          seed: 42,
          tick,
        });
        expect(totalOf(result.aggressions)).toBe(before);
        const rose = result.deltas.some((delta) => delta.delta > 0);
        const fell = result.deltas.some((delta) => delta.delta < 0);
        if (rose) expect(fell).toBe(true);
        current = result.aggressions;
      }
    },
  );

  it('moves the total by exactly the budget change', () => {
    const start = aggressionMapOf(aggressionScenario(2));
    const startTotal = ringAggressionTotal(start);
    const grown = redistributeAggression({
      hexes: toHexes(start),
      budget: startTotal + 3,
      beatableCeiling: CEILING,
      seed: 7,
      tick: 1,
    });
    expect(totalOf(grown.aggressions)).toBe(startTotal + 3);

    const shrunk = redistributeAggression({
      hexes: toHexes(start),
      budget: startTotal - 3,
      beatableCeiling: CEILING,
      seed: 7,
      tick: 1,
    });
    expect(totalOf(shrunk.aggressions)).toBe(startTotal - 3);
  });

  it('keeps every aggression a whole number in [0, maxAggression]', () => {
    const result = redistributeAggression({
      hexes: toHexes(aggressionMapOf(aggressionScenario(2))),
      budget: DEFAULT_FRONTIER_TUNING.maxAggression * 12,
      beatableCeiling: CEILING,
      seed: 9,
      tick: 3,
    });
    for (const value of result.aggressions.values()) {
      expect(Number.isInteger(value)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(MAX);
    }
  });

  it('leaves a beatable hex even when every hex starts at the ceiling', () => {
    const rules = everyHexMax(1);
    const feasible = MAX * (rules.hexes.size - 1) + CEILING;
    const result = redistributeAggression({
      hexes: toHexes(rules.hexes),
      budget: feasible,
      beatableCeiling: CEILING,
      seed: 11,
      tick: 0,
    });
    expect([...result.aggressions.values()].some((value) => value <= CEILING)).toBe(
      true,
    );
  });

  it('clamps an impossible budget so a beatable hex remains', () => {
    const rules = everyHexMax(1);
    const result = redistributeAggression({
      hexes: toHexes(rules.hexes),
      budget: MAX * rules.hexes.size,
      beatableCeiling: CEILING,
      seed: 11,
      tick: 0,
    });
    expect(result.budget).toBeLessThanOrEqual(MAX * (rules.hexes.size - 1) + CEILING);
    expect([...result.aggressions.values()].some((value) => value <= CEILING)).toBe(
      true,
    );
  });

  it('is deterministic for the same seed and tick', () => {
    const hexes = toHexes(aggressionMapOf(aggressionScenario(2)));
    const a = redistributeAggression({ hexes, budget: 30, beatableCeiling: CEILING, seed: 5, tick: 4 });
    const b = redistributeAggression({ hexes, budget: 30, beatableCeiling: CEILING, seed: 5, tick: 4 });
    expect([...a.aggressions]).toEqual([...b.aggressions]);
    expect(a.deltas).toEqual(b.deltas);
  });

  it('does not depend on the input order', () => {
    const hexes = toHexes(aggressionMapOf(aggressionScenario(2)));
    const forward = redistributeAggression({ hexes, budget: 30, beatableCeiling: CEILING, seed: 5, tick: 4 });
    const reversed = redistributeAggression({ hexes: [...hexes].reverse(), budget: 30, beatableCeiling: CEILING, seed: 5, tick: 4 });
    expect([...forward.aggressions].sort()).toEqual([...reversed.aggressions].sort());
  });

  it('never mutates the input hexes', () => {
    const hexes = toHexes(aggressionMapOf(aggressionScenario(1)));
    const snapshot = JSON.stringify(hexes);
    redistributeAggression({ hexes, budget: 20, beatableCeiling: CEILING, seed: 1, tick: 1 });
    expect(JSON.stringify(hexes)).toBe(snapshot);
  });

  it('passes the shared invariant checker', () => {
    const result = redistributeAggression({
      hexes: toHexes(aggressionMapOf(aggressionScenario(2))),
      budget: DEFAULT_FRONTIER_TUNING.maxAggression * 6,
      beatableCeiling: CEILING,
      seed: 3,
      tick: 2,
    });
    expect(
      checkRingAggression({
        hexes: result.aggressions,
        budget: result.budget,
        beatableCeiling: CEILING,
        maxAggression: MAX,
      }),
    ).toHaveLength(0);
  });

  it('records a delta for every hex that moved', () => {
    const result = redistributeAggression({
      hexes: [
        { id: 'a', aggression: 0 },
        { id: 'b', aggression: 6 },
        { id: 'c', aggression: 0 },
      ],
      budget: 6,
      beatableCeiling: CEILING,
      seed: 2,
      tick: 0,
    });
    expect(result.deltas.length).toBeGreaterThan(0);
    for (const delta of result.deltas) {
      expect(delta.to - delta.from).toBe(delta.delta);
    }
  });
});

describe('pay to grow — owned hexes only rise when upgraded (AH-0MXDWODBK009GAV3)', () => {
  const MAX = DEFAULT_FRONTIER_TUNING.maxAggression;
  const CEILING = 2;

  /** A held defender carrying no upgrade snapshot (an un-upgraded defender). */
  const plainDefender = (): HexDefender => ({
    hullId: 'hull-1',
    defenceRating: 4,
    bankedMinerals: 0,
  });

  const EMPTY_SNAPSHOT: DefenderUpgradeSnapshot = {
    weaponLevels: [],
    powerUpLevels: [],
    consumablePools: [],
  };

  describe('hexAggressionEligibleToReceive — the one eligibility rule (AC1/AC2/AC3/AC5)', () => {
    it('allows every unheld hex, whatever its defender state (AC3)', () => {
      expect(hexAggressionEligibleToReceive({ held: false })).toBe(true);
      expect(
        hexAggressionEligibleToReceive({ held: false, defender: null }),
      ).toBe(true);
    });

    it('is total over a hex carrying no held flag at all', () => {
      // A hand-built fixture without `held` reads as unheld (today's rule).
      expect(hexAggressionEligibleToReceive({})).toBe(true);
    });

    it('refuses a held hex with no defender, no snapshot or an all-empty snapshot (AC1/AC5)', () => {
      expect(hexAggressionEligibleToReceive({ held: true })).toBe(false);
      expect(
        hexAggressionEligibleToReceive({ held: true, defender: null }),
      ).toBe(false);
      expect(
        hexAggressionEligibleToReceive({ held: true, defender: plainDefender() }),
      ).toBe(false);
      expect(
        hexAggressionEligibleToReceive({
          held: true,
          defender: { ...plainDefender(), upgradeSnapshot: EMPTY_SNAPSHOT },
        }),
      ).toBe(false);
    });

    it('allows a held hex carrying a non-empty snapshot in any one row list (AC2)', () => {
      const snapshots: DefenderUpgradeSnapshot[] = [
        { ...EMPTY_SNAPSHOT, weaponLevels: [{ id: 'spread', level: 1 }] },
        { ...EMPTY_SNAPSHOT, powerUpLevels: [{ id: 'shield', level: 1 }] },
        { ...EMPTY_SNAPSHOT, consumablePools: [{ id: 'shield', charges: 1 }] },
      ];
      for (const upgradeSnapshot of snapshots) {
        expect(
          hexAggressionEligibleToReceive({
            held: true,
            defender: { ...plainDefender(), upgradeSnapshot },
          }),
        ).toBe(true);
      }
    });

    it('shares the emptiness definition with the capture cycle (AC5)', () => {
      expect(defenderHasPersistedUpgrades(undefined)).toBe(false);
      expect(defenderHasPersistedUpgrades(null)).toBe(false);
      expect(defenderHasPersistedUpgrades(EMPTY_SNAPSHOT)).toBe(false);
      expect(
        defenderHasPersistedUpgrades({
          ...EMPTY_SNAPSHOT,
          consumablePools: [{ id: 'shield', charges: 1 }],
        }),
      ).toBe(true);
    });
  });

  describe('redistributeAggression — sink eligibility (AC1/AC2/AC4)', () => {
    it('never tops up an un-upgraded held hex across repeated ticks below budget (AC1)', () => {
      let hexes: {
        id: string;
        aggression: number;
        eligibleToReceive: boolean;
      }[] = [
        { id: 'owned', aggression: 0, eligibleToReceive: false },
        { id: 'a', aggression: 4, eligibleToReceive: true },
        { id: 'b', aggression: 4, eligibleToReceive: true },
      ];
      for (let tick = 0; tick < 12; tick += 1) {
        const result = redistributeAggression({
          hexes,
          budget: MAX * 2,
          beatableCeiling: CEILING,
          seed: 42,
          tick,
        });
        expect(result.aggressions.get('owned')).toBe(0);
        hexes = [...result.aggressions].map(([id, aggression]) => ({
          id,
          aggression,
          eligibleToReceive: id !== 'owned',
        }));
      }
      // The eligible sinks did absorb the shortfall (the budget is still met).
      expect(hexes.reduce((sum, hex) => sum + hex.aggression, 0)).toBeGreaterThan(8);
    });

    it('never trades aggression into an un-upgraded held hex at budget (AC1)', () => {
      // The owned hex is the least aggressive, so the pre-eligibility mover
      // would have picked it as the trade sink; the eligible hexes trade
      // between themselves instead.
      let hexes: {
        id: string;
        aggression: number;
        eligibleToReceive: boolean;
      }[] = [
        { id: 'owned', aggression: 2, eligibleToReceive: false },
        { id: 'high', aggression: 8, eligibleToReceive: true },
        { id: 'mid', aggression: 5, eligibleToReceive: true },
      ];
      let moved = false;
      for (let tick = 0; tick < 10; tick += 1) {
        const result = redistributeAggression({
          hexes,
          budget: 15,
          beatableCeiling: CEILING,
          seed: 7,
          tick,
        });
        expect(result.aggressions.get('owned')).toBe(2);
        if (result.deltas.length > 0) moved = true;
        hexes = [...result.aggressions].map(([id, aggression]) => ({
          id,
          aggression,
          eligibleToReceive: id !== 'owned',
        }));
      }
      expect(moved).toBe(true);
    });

    it('leaves the total short of budget when every eligible sink is full — the top-up has no override (Q4)', () => {
      const result = redistributeAggression({
        hexes: [
          { id: 'owned', aggression: 1, eligibleToReceive: false },
          { id: 'enemy', aggression: MAX, eligibleToReceive: true },
        ],
        budget: 11,
        beatableCeiling: CEILING,
        seed: 1,
        tick: 0,
      });
      expect(result.aggressions.get('owned')).toBe(1);
      expect(result.aggressions.get('enemy')).toBe(MAX);
    });

    it('still lets an eligible (upgraded) held hex rise as a sink (AC2)', () => {
      const result = redistributeAggression({
        hexes: [
          { id: 'upgraded-owned', aggression: 0, eligibleToReceive: true },
          { id: 'enemy', aggression: 3, eligibleToReceive: true },
        ],
        budget: 6,
        beatableCeiling: CEILING,
        seed: 3,
        tick: 0,
      });
      expect(result.aggressions.get('upgraded-owned')).toBeGreaterThan(0);
      expect(
        result.deltas.some(
          (delta) => delta.hexId === 'upgraded-owned' && delta.delta > 0,
        ),
      ).toBe(true);
    });

    it('derives nothing when the caller omits eligibility — absent reads as eligible', () => {
      const withField = redistributeAggression({
        hexes: [
          { id: 'a', aggression: 0, eligibleToReceive: true },
          { id: 'b', aggression: 4, eligibleToReceive: true },
        ],
        budget: 8,
        beatableCeiling: CEILING,
        seed: 5,
        tick: 2,
      });
      const withoutField = redistributeAggression({
        hexes: [
          { id: 'a', aggression: 0 },
          { id: 'b', aggression: 4 },
        ],
        budget: 8,
        beatableCeiling: CEILING,
        seed: 5,
        tick: 2,
      });
      expect([...withoutField.aggressions]).toEqual([...withField.aggressions]);
    });

    it('lets the beatable guarantee raise an ineligible hex as a last resort (AC4 / Q4)', () => {
      const result = redistributeAggression({
        hexes: [
          { id: 'a', aggression: 4, eligibleToReceive: false },
          { id: 'b', aggression: 4, eligibleToReceive: false },
        ],
        budget: 8,
        beatableCeiling: CEILING,
        seed: 1,
        tick: 0,
      });
      expect(
        [...result.aggressions.values()].some((value) => value <= CEILING),
      ).toBe(true);
      // One ineligible hex had to rise: the guarantee wins over eligibility.
      expect(Math.max(...result.aggressions.values())).toBeGreaterThan(4);
    });

    it('overrides to an ineligible sink when the eligible hexes are all at maxAggression (AC4 / Q4)', () => {
      const result = redistributeAggression({
        hexes: [
          { id: 'a', aggression: 3, eligibleToReceive: false },
          { id: 'b', aggression: 3, eligibleToReceive: false },
          { id: 'c', aggression: MAX, eligibleToReceive: true },
        ],
        budget: 3 + 3 + MAX,
        beatableCeiling: CEILING,
        seed: 1,
        tick: 0,
      });
      expect(
        [...result.aggressions.values()].some((value) => value <= CEILING),
      ).toBe(true);
    });

    it('keeps paying the guarantee to an eligible sink when one exists (AC4)', () => {
      const result = redistributeAggression({
        hexes: [
          { id: 'owned', aggression: 3, eligibleToReceive: false },
          { id: 'enemy', aggression: 8, eligibleToReceive: true },
          { id: 'enemy-2', aggression: 8, eligibleToReceive: true },
        ],
        budget: 19,
        beatableCeiling: CEILING,
        seed: 4,
        tick: 1,
      });
      expect(
        [...result.aggressions.values()].some((value) => value <= CEILING),
      ).toBe(true);
      // An eligible sink existed (the enemy hexes), so the ineligible one was
      // never used as a sink: it can only have stayed level or fallen.
      expect(result.aggressions.get('owned')).toBeLessThanOrEqual(3);
    });
  });

  describe('runFrontierTick — the mixed-owned ring (AC1–AC4)', () => {
    it('never raises an un-upgraded held hex while up/upgraded/unheld hexes share the frontier', () => {
      const base = aggressionScenario(1);
      const hexes = base.ring.hexes;
      const upgradedId = hexes[0].id;
      const unUpgradedId = hexes[1].id;
      const unheldIds = hexes.slice(2).map((hex) => hex.id);
      holdWithUpgrades(hexes, upgradedId, 15, {
        weaponLevels: [{ id: 'spread', level: 1 }],
        powerUpLevels: [],
        consumablePools: [],
      });
      hold(hexes, unUpgradedId, 15);
      setAggression(hexes, upgradedId, 0);
      setAggression(hexes, unUpgradedId, 1);
      for (const id of unheldIds) setAggression(hexes, id, 5);

      // A stronger fleet raises the budget above the stored mass, so the tick
      // has shortfall points to hand out (the below-budget top-up path).
      const payload: HangarWarPayload = {
        ...base,
        hangar: {
          ...base.hangar,
          unlockedHulls: [...base.hangar.unlockedHulls, 'hull-2'],
          activeHull: 'hull-2',
        },
      };
      const quiet: FrontierTuning = {
        ...DEFAULT_FRONTIER_TUNING,
        attackChancePercent: 0,
      };

      let current = payload;
      let clock = createFrontierClock(payload.seed, 0);
      let sawUnheldRise = false;
      for (let tick = 0; tick < 16; tick += 1) {
        const result = runFrontierTick(current, {
          clock,
          tuning: quiet,
          playerStrength: MINIMUM_PLAYER_STRENGTH + 20,
        });
        expect(result.record.attacks).toHaveLength(0);
        const nextHexes = result.payload.ring.hexes;
        expect(hexOf(result.payload, unUpgradedId).held).toBe(true);
        expect(hexOf(result.payload, unUpgradedId).aggression).toBeLessThanOrEqual(1);
        expect(
          nextHexes.some(
            (hex) => hex.aggression <= result.record.beatableCeiling,
          ),
        ).toBe(true);
        const total = nextHexes.reduce((sum, hex) => sum + hex.aggression, 0);
        expect(total).toBeLessThanOrEqual(result.record.aggressionBudget);
        if (
          nextHexes.some(
            (hex) =>
              !hex.held && hex.aggression > 5,
          )
        ) {
          sawUnheldRise = true;
        }
        current = result.payload;
        clock = advanceClock(clock, 1);
      }
      // The enemy side still took the aggression the owned hex was denied.
      expect(sawUnheldRise).toBe(true);
      // The upgraded held hex was eligible to receive all along.
      expect(hexAggressionEligibleToReceive(hexOf(current, upgradedId))).toBe(true);
      expect(hexAggressionEligibleToReceive(hexOf(current, unUpgradedId))).toBe(false);
    });

    it('leaves the unheld reinforcement transfer untouched by eligibility (AC3)', () => {
      const hexes = ringOne();
      holdWithUpgrades(hexes, RING_ONE_IDS[0], 15, {
        weaponLevels: [{ id: 'spread', level: 1 }],
        powerUpLevels: [],
        consumablePools: [],
      });
      hold(hexes, RING_ONE_IDS[1], 15);
      // Every held hex is skipped: only an unheld hex may be reinforced.
      const reinforced = selectReinforcedHex(
        hexes,
        RING_ONE_IDS[0],
        MAX,
      );
      expect(reinforced).not.toBeNull();
      expect(reinforced?.held).not.toBe(true);
    });
  });
});

describe('runFrontierTick — strength-budgeted redistribution (AH-0MWBBUAAT00340FS)', () => {
  const totalOf = (hexes: readonly HexState[]): number =>
    hexes.reduce((sum, hex) => sum + hex.aggression, 0);

  it.each([1, 2] as const)(
    'does not grow the ring total over 24 ticks at ring size %i×6',
    (ringIndex) => {
      const payload = aggressionScenario(ringIndex);
      const expectedTotal = totalOf(payload.ring.hexes);
      const snapshots = runTickSequence(payload, 24);
      for (const snapshot of snapshots) {
        // The fleet did not grow, so the ring's aggression mass did not grow.
        expect(totalOf(snapshot.payload.ring.hexes)).toBe(expectedTotal);
        // No hex marches to the ceiling unchallenged: one stays within reach.
        expect(
          snapshot.payload.ring.hexes.some(
            (hex) => hex.aggression <= snapshot.record.beatableCeiling,
          ),
        ).toBe(true);
        expect(
          snapshot.payload.ring.hexes.every(
            (hex) => hex.aggression === DEFAULT_FRONTIER_TUNING.maxAggression,
          ),
        ).toBe(false);
      }
    },
  );

  it('raises the budget and total for a stronger fleet and lowers them when swapped back', () => {
    const starter = aggressionScenario(1);
    const upgradedHangar = {
      ...starter.hangar,
      unlockedHulls: [...starter.hangar.unlockedHulls, 'hull-2'],
      activeHull: 'hull-2',
    };
    const upgraded = { ...starter, hangar: upgradedHangar };

    const starterTick = runFrontierTick(starter);
    const upgradedTick = runFrontierTick(upgraded);

    expect(upgradedTick.record.playerStrength).toBeGreaterThan(
      starterTick.record.playerStrength,
    );
    expect(upgradedTick.record.aggressionBudget).toBeGreaterThan(
      starterTick.record.aggressionBudget,
    );
    expect(totalOf(upgradedTick.payload.ring.hexes)).toBeGreaterThan(
      totalOf(starterTick.payload.ring.hexes),
    );

    // Swap the starter fleet back in: the budget returns to the authored mass.
    const back = { ...upgradedTick.payload, hangar: starter.hangar };
    const backTick = runFrontierTick(back);
    expect(backTick.record.aggressionBudget).toBeLessThan(
      upgradedTick.record.aggressionBudget,
    );
    expect(totalOf(backTick.payload.ring.hexes)).toBe(
      backTick.record.aggressionBudget,
    );
  });

  it('produces the same next distribution for the same payload, seed and tick', () => {
    const payload = aggressionScenario(2);
    const clock = createFrontierClock(payload.seed, 5);
    const a = runFrontierTick(payload, { clock });
    const b = runFrontierTick(payload, { clock });
    expect(a.payload).toEqual(b.payload);
    expect(a.record).toEqual(b.record);
  });

  it('never mutates the input payload', () => {
    const payload = aggressionScenario(1);
    const before = JSON.stringify(payload);
    runFrontierTick(payload);
    expect(JSON.stringify(payload)).toBe(before);
  });

  it('ticks a save written before the between-sortie clock landed', () => {
    const payload = aggressionScenario(1);
    const legacy = { ...payload };
    delete (legacy as { frontierTick?: number }).frontierTick;

    const result = runFrontierTick(legacy);
    expect(result.record.tick).toBe(0);
    expect(result.clock.tick).toBe(1);
    expect(result.payload.frontierTick).toBe(1);
  });
});


describe('shipped frontier tuning (AH-0MWBBUBZ90066H68)', () => {
  it('pins the strength-budgeted knobs and their recorded rationale', () => {
    // Rationale and measured evidence live in docs/OUTER_LOOP_CANDIDATES.md,
    // "Frontier aggression clock — strengths, budget and conservation".
    expect(DEFAULT_FRONTIER_TUNING).toMatchObject({
      maxAggression: 9,
      gainPerStrengthPoint: 1,
      redistributionCap: 2,
      beatableCeilingSlack: 0,
    });
  });

  it('raises the attack chance and scales the wave with held hexes (AH-0MXCHSUB60010V8J)', () => {
    // Producer answers 2026-12-14: raise the chance above the old 70 % and
    // grow the number of attacks as the player's held-hex count grows.
    expect(DEFAULT_FRONTIER_TUNING.attackChancePercent).toBe(85);
    expect(DEFAULT_FRONTIER_TUNING.heldHexesPerExtraAttack).toBe(3);
  });
});

describe('attackingNeighbour — origin exclusion (AH-0MWH3A87Z005LLOX)', () => {
  it('skips the excluded origin and presses from the next neighbour', () => {
    const hexes = ringOne();
    hold(hexes, RING_ONE_IDS[0], 8);
    setAggression(hexes, RING_ONE_IDS[1], 5);
    setAggression(hexes, RING_ONE_IDS[5], 9);
    const target = hexOf(payloadWith(hexes), RING_ONE_IDS[0]);

    // The most aggressive neighbour wins first ...
    expect(attackingNeighbour(target, hexes)?.id).toBe(RING_ONE_IDS[5]);
    // ... and excluding it hands the origin to the neighbour named next.
    expect(attackingNeighbour(target, hexes, [RING_ONE_IDS[5]])?.id).toBe(
      RING_ONE_IDS[1],
    );
    // Excluding the next one too leaves no origin at all.
    expect(
      attackingNeighbour(target, hexes, [RING_ONE_IDS[5], RING_ONE_IDS[1]]),
    ).toBeNull();
  });

  it('reports no origin when the attacked hex was the only neighbour', () => {
    const hexes = ringOne();
    for (const id of RING_ONE_IDS) hold(hexes, id, 8);
    // Leave exactly one unheld neighbour of hex-r1-1: hex-r1-6.
    const onlyOrigin = hexes.find((hex) => hex.id === RING_ONE_IDS[5])!;
    onlyOrigin.held = false;
    onlyOrigin.defender = null;
    const target = hexOf(payloadWith(hexes), RING_ONE_IDS[0]);

    expect(attackingNeighbour(target, hexes)?.id).toBe(RING_ONE_IDS[5]);
    expect(attackingNeighbour(target, hexes, [RING_ONE_IDS[5]])).toBeNull();
  });

  it('excludes nothing when no exclusion is supplied', () => {
    const hexes = ringOne();
    hold(hexes, RING_ONE_IDS[0], 8);
    const target = hexOf(payloadWith(hexes), RING_ONE_IDS[0]);

    expect(attackingNeighbour(target, hexes, null)).toEqual(
      attackingNeighbour(target, hexes),
    );
    expect(attackingNeighbour(target, hexes, [])).toEqual(
      attackingNeighbour(target, hexes),
    );
  });
});

describe('runFrontierTick — the attacked hex defends (AH-0MWH3A87Z005LLOX)', () => {
  /** Ring 1 with `hex-r1-1` held at `rating` and everything else unheld. */
  function weakTargetPayload(rating = 0): HangarWarPayload {
    const hexes = ringOne();
    hold(hexes, RING_ONE_IDS[0], rating);
    return payloadWith(hexes);
  }

  it('never records the player-attacking hex as an origin (frontier draw)', () => {
    const payload = weakTargetPayload();
    const clock = createFrontierClock(payload.seed, 7);

    // The frontier telegraphs its attack; resolve it on the next tick to read
    // the origin the unexcluded draw named.
    const baseline = runFrontierTick(payload, { clock, tuning: QUIET_RISE });
    expect(baseline.payload.pendingAttacks).toHaveLength(1);
    const resolvedBaseline = runFrontierTick(baseline.payload, {
      clock: baseline.clock,
      tuning: { ...QUIET_RISE, attackChancePercent: 0 },
    });
    expect(resolvedBaseline.record.attacks).toHaveLength(1);
    const excludedOriginId =
      resolvedBaseline.record.attacks[0].attackerOriginId;
    // The excluded hex is still unheld at tick time: it qualifies today.
    expect(hexOf(baseline.payload, excludedOriginId).held).toBe(false);

    const excluded = runFrontierTick(payload, {
      clock,
      tuning: QUIET_RISE,
      playerAttackingHexId: excludedOriginId,
    });
    // The telegraphed wave's force is the next neighbour's, never the excluded
    // hex's own.
    const [queued] = excluded.payload.pendingAttacks;
    expect(queued).toBeDefined();
    const legalOrigin = attackingNeighbour(
      hexOf(excluded.payload, queued.hexId),
      excluded.payload.ring.hexes,
      [excludedOriginId],
    );
    expect(legalOrigin).not.toBeNull();
    expect(queued.force).toBe(
      QUIET_RISE.baseAttackingForce +
        legalOrigin!.aggression * QUIET_RISE.forcePerOriginAggression,
    );

    // And on resolution that excluded hex is never named as an origin.
    const resolvedExcluded = runFrontierTick(excluded.payload, {
      clock: excluded.clock,
      tuning: { ...QUIET_RISE, attackChancePercent: 0 },
      playerAttackingHexId: excludedOriginId,
    });
    expect(resolvedExcluded.record.attacks).toHaveLength(1);
    for (const attack of resolvedExcluded.record.attacks) {
      expect(attack.attackerOriginId).not.toBe(excludedOriginId);
    }
  });

  it('presses from the next neighbour, with that neighbour’s force and type', () => {
    const payload = weakTargetPayload();
    const clock = createFrontierClock(payload.seed, 7);
    const baseline = runFrontierTick(payload, { clock, tuning: QUIET_RISE });
    const baselineResolved = runFrontierTick(baseline.payload, {
      clock: baseline.clock,
      tuning: { ...QUIET_RISE, attackChancePercent: 0 },
    });
    const excludedOriginId =
      baselineResolved.record.attacks[0].attackerOriginId;

    // The telegraph tick queues the attack from the neighbour the selection
    // order names next: its force is that neighbour's own.
    const excluded = runFrontierTick(payload, {
      clock,
      tuning: QUIET_RISE,
      playerAttackingHexId: excludedOriginId,
    });
    const [queued] = excluded.payload.pendingAttacks;
    expect(queued).toBeDefined();
    const queuedTarget = hexOf(excluded.payload, queued.hexId);
    const expectedOrigin = attackingNeighbour(
      queuedTarget,
      excluded.payload.ring.hexes,
      [excludedOriginId],
    );
    expect(expectedOrigin).not.toBeNull();
    expect(queued.force).toBe(
      QUIET_RISE.baseAttackingForce +
        expectedOrigin!.aggression * QUIET_RISE.forcePerOriginAggression,
    );

    // The next tick resolves that queued attack from the next neighbour, with
    // its queued force, type, strength and margin.
    const { payload: next, record } = runFrontierTick(excluded.payload, {
      clock: excluded.clock,
      tuning: { ...QUIET_RISE, attackChancePercent: 0 },
      playerAttackingHexId: excludedOriginId,
    });

    expect(record.attacks).toHaveLength(1);
    const [attack] = record.attacks;
    const resolvedOrigin = attackingNeighbour(
      hexOf(next, attack.hexId),
      next.ring.hexes,
      [excludedOriginId],
    );
    expect(resolvedOrigin).not.toBeNull();
    expect(attack.attackerOriginId).toBe(resolvedOrigin!.id);
    expect(attack.attackerOrigin).toEqual({
      q: resolvedOrigin!.q,
      r: resolvedOrigin!.r,
    });
    expect(attack.attackingForce).toBe(queued.force);
    expect(attack.attackerType).toBe(
      findRingDefinition(payload.seed, payload.ring.ringIndex, resolvedOrigin!.id)
        ?.boss ?? null,
    );
    // The strength/margin are the ones that force produces under the (jitter-free)
    // tuning the test pins.
    expect(attack.attackStrength).toBe(
      Math.round(
        (attack.attackingForce * attack.aggressionMultiplierPercent) / 100,
      ),
    );
    expect(attack.margin).toBe(
      attack.effectiveDefenderRating - attack.attackStrength,
    );
  });

  it('draws no attack when the held target’s only origin is the attacked hex (queued)', () => {
    const hexes = ringOne();
    for (const id of RING_ONE_IDS) hold(hexes, id, 0);
    // Leave one unheld hex, and make it the attacked hex. hex-r1-1 is then
    // reachable only from hex-r1-6.
    const excluded = hexes.find((hex) => hex.id === RING_ONE_IDS[5])!;
    excluded.held = false;
    excluded.defender = null;
    const payload = payloadWith(hexes, {
      pendingAttacks: [{ hexId: RING_ONE_IDS[0], force: 100 }],
    });

    const { payload: next, record } = runFrontierTick(payload, {
      tuning: { ...QUIET_RISE, attackChancePercent: 0 },
      playerAttackingHexId: RING_ONE_IDS[5],
    });

    // No record entry, no throw — and the queue is consumed, not retried.
    expect(record.attacks).toEqual([]);
    expect(next.pendingAttacks).toEqual([]);
    expect(hexOf(next, RING_ONE_IDS[0]).held).toBe(true);
  });

  it('resolves that same queued attack from the attacked hex when it is not excluded', () => {
    const hexes = ringOne();
    for (const id of RING_ONE_IDS) hold(hexes, id, 0);
    const onlyOrigin = hexes.find((hex) => hex.id === RING_ONE_IDS[5])!;
    onlyOrigin.held = false;
    onlyOrigin.defender = null;
    const payload = payloadWith(hexes, {
      pendingAttacks: [{ hexId: RING_ONE_IDS[0], force: 100 }],
    });

    const { record } = runFrontierTick(payload, {
      tuning: { ...QUIET_RISE, attackChancePercent: 0 },
    });

    // Without the exclusion the same queued attack is launched from that hex:
    // the rule suppresses the origin, it does not suppress the feature.
    expect(record.attacks).toHaveLength(1);
    expect(record.attacks[0].source).toBe('pending');
    expect(record.attacks[0].attackerOriginId).toBe(RING_ONE_IDS[5]);
  });

  it('is byte-identical to today when no attacking hex is supplied', () => {
    const hexes = ringOne();
    hold(hexes, RING_ONE_IDS[0], 3);
    hold(hexes, RING_ONE_IDS[1], 2);
    const payload = payloadWith(hexes);
    const clock = createFrontierClock(payload.seed, 5);

    expect(runFrontierTick(payload, { clock })).toEqual(
      runFrontierTick(payload, { clock, playerAttackingHexId: null }),
    );
  });

  it('replays identically for the same payload, clock and attacking hex', () => {
    const payload = weakTargetPayload();
    const clock = createFrontierClock(payload.seed, 7);
    const baseline = runFrontierTick(payload, { clock, tuning: QUIET_RISE });
    const attacking = runFrontierTick(baseline.payload, {
      clock: baseline.clock,
      tuning: { ...QUIET_RISE, attackChancePercent: 0 },
    }).record.attacks[0].attackerOriginId;

    expect(
      runFrontierTick(payload, {
        clock,
        tuning: QUIET_RISE,
        playerAttackingHexId: attacking,
      }),
    ).toEqual(
      runFrontierTick(payload, {
        clock,
        tuning: QUIET_RISE,
        playerAttackingHexId: attacking,
      }),
    );
  });
});

describe('runFrontierTick — owned hexes provide minerals (AH-0MWL8CDGN005878A)', () => {
  /** A fully held ring 1 (a strong defender on every hex) — a secured ring. */
  function fullyHeldRingOne(): HangarWarPayload {
    const hexes = ringOne();
    RING_ONE_IDS.forEach((id) => hold(hexes, id, 99));
    return payloadWith(hexes);
  }

  it('banks one tick of held-hex income into the persistent balance', () => {
    const payload = fullyHeldRingOne();
    const startBalance = payload.hangar.bankedMinerals;

    const { payload: next, record } = runFrontierTick(payload);

    // A secured ring draws no attack, so every held hex survives the tick.
    expect(record.attacks).toEqual([]);
    expect(record.hexIncome).toBe(
      HEX_INCOME_MINERALS_PER_AGGRESSION * authoredRingBaseMass(next.ring),
    );
    // The doubled rate (AH-0MX2GWXO0006Q7NZ) × the ring's generated base
    // aggression mass for the payload seed.
    expect(record.hexIncome).toBe(
      HEX_INCOME_MINERALS_PER_AGGRESSION *
        authoredRingBaseMass(payload.ring, payload.seed),
    );
    expect(next.hangar.bankedMinerals).toBe(startBalance + record.hexIncome);
    // The transition stays pure: the input payload is never mutated.
    expect(payload.hangar.bankedMinerals).toBe(startBalance);
  });

  it('banks again on a second tick (income is per-tick, not one-off)', () => {
    const first = runFrontierTick(fullyHeldRingOne());
    const second = runFrontierTick(first.payload);

    expect(first.record.hexIncome).toBeGreaterThan(0);
    expect(second.record.hexIncome).toBeGreaterThan(0);
    expect(second.payload.hangar.bankedMinerals).toBe(
      first.payload.hangar.bankedMinerals + second.record.hexIncome,
    );
  });

  it('reads income from the post-tick ring (a hex lost this tick pays nothing)', () => {
    const hexes = ringOne();
    hold(hexes, RING_ONE_IDS[0], 0); // weak: falls to the queued attack
    hold(hexes, RING_ONE_IDS[1], 99); // strong: holds
    setAggression(hexes, RING_ONE_IDS[0], 5);
    setAggression(hexes, RING_ONE_IDS[1], 4);
    const payload = payloadWith(hexes, {
      pendingAttacks: [{ hexId: RING_ONE_IDS[0], force: 1000 }],
    });

    const { payload: next, record } = runFrontierTick(payload, {
      tuning: QUIET_RISE,
    });

    const fallen = hexOf(next, RING_ONE_IDS[0]);
    const survivor = hexOf(next, RING_ONE_IDS[1]);
    expect(fallen.held).toBe(false);
    // `applyDefence` keeps the fallen hex's aggression — the rule gates on
    // `held`, so a post-tick fall pays nothing even though aggression survives.
    expect(fallen.aggression).toBeGreaterThan(0);
    expect(survivor.held).toBe(true);

    expect(record.hexIncome).toBe(
      HEX_INCOME_MINERALS_PER_AGGRESSION * survivor.aggression,
    );
  });

  it('never consumes a seeded RNG draw (bankedMinerals cannot shift the frontier)', () => {
    const base = payloadWith(ringOne());
    const rich: HangarWarPayload = {
      ...base,
      hangar: {
        ...base.hangar,
        bankedMinerals: base.hangar.bankedMinerals + 5_000,
      },
    };

    const sequence = (payload: HangarWarPayload) => {
      const first = runFrontierTick(payload, { tuning: SEEDED_JITTER });
      const second = runFrontierTick(first.payload, {
        clock: first.clock,
        tuning: SEEDED_JITTER,
      });
      return [first.record, second.record];
    };

    // Two payloads that differ only in the banked balance produce byte-identical
    // records (deltas, attacks and income alike): income is pure arithmetic and
    // never draws from the seeded aggression/attack stream.
    expect(sequence(rich)).toEqual(sequence(base));
  });
});

describe('weakenedAggression — the failed-attack cap (AH-0MX2J3RET00715E5)', () => {
  it('drops exactly one point of aggression', () => {
    expect(weakenedAggression(9)).toBe(8);
    expect(weakenedAggression(5)).toBe(4);
    expect(weakenedAggression(1)).toBe(0);
  });

  it('floors at campaign level 1 (aggression 0)', () => {
    expect(weakenedAggression(0)).toBe(0);
  });

  it('is total over fractional, negative and non-finite input', () => {
    expect(weakenedAggression(2.7)).toBe(1);
    expect(weakenedAggression(-3)).toBe(0);
    expect(weakenedAggression(Number.NaN)).toBe(0);
    expect(weakenedAggression(Number.POSITIVE_INFINITY)).toBe(0);
  });
});

describe('runFrontierTick — a failed attack weakens the attacked hex (AH-0MX2J3RET00715E5)', () => {
  /** A tick with no AI attack, so only the failed-attack rule differs. */
  const NO_AI_ATTACK: FrontierTuning = Object.freeze({
    ...DEFAULT_FRONTIER_TUNING,
    attackChancePercent: 0,
  });

  it('caps the attacked hex one below its attack-time aggression and publishes it', () => {
    const payload = aggressionScenario(1);
    const clock = createFrontierClock(payload.seed, 3);
    const baseline = runFrontierTick(payload, { clock, tuning: NO_AI_ATTACK });

    // A hex the conserving clock leaves where it was, at 1+ aggression: the cap
    // then costs exactly one point on top of the clock.
    const target = baseline.payload.ring.hexes.find(
      (hex) =>
        hex.aggression >= 1 &&
        hex.aggression === hexOf(payload, hex.id).aggression,
    );
    expect(target).toBeDefined();
    const attackTime = hexOf(payload, target!.id).aggression;

    const { payload: next, record } = runFrontierTick(payload, {
      clock,
      tuning: NO_AI_ATTACK,
      failedAttackHexId: target!.id,
    });

    expect(hexOf(next, target!.id).aggression).toBe(attackTime - 1);
    expect(record.weakenedHex).toEqual({
      hexId: target!.id,
      attackTimeAggression: attackTime,
      aggression: attackTime - 1,
    });
    // The lost point is **moved** onto the strategic enemy hex, never lost: the
    // attacked hex ends at its cap and exactly one other hex gains the point.
    const receiver = selectReinforcedHex(
      baseline.payload.ring.hexes,
      target!.id,
    );
    expect(receiver).not.toBeNull();
    expect(hexOf(next, receiver!.id).aggression).toBe(receiver!.aggression + 1);
    expect(record.reinforcedHex).toEqual({
      hexId: receiver!.id,
      from: receiver!.aggression,
      to: receiver!.aggression + 1,
    });
    // Every other hex is exactly what the clock shipped: only the attacked and
    // reinforced hexes move because of the failed-attack rule.
    for (const hex of baseline.payload.ring.hexes) {
      if (hex.id === target!.id || hex.id === receiver!.id) continue;
      expect(hexOf(next, hex.id).aggression).toBe(hex.aggression);
    }
    // The published delta spans the whole pre-tick → post-tick movement, so the
    // drop is counted as a fall.
    expect(record.deltas.find((delta) => delta.hexId === target!.id)).toEqual({
      hexId: target!.id,
      from: attackTime,
      to: attackTime - 1,
      delta: -1,
    });
    expect(record.rose).toBe(
      record.deltas.filter((delta) => delta.delta > 0).length,
    );
    expect(record.fell).toBe(
      record.deltas.filter((delta) => delta.delta < 0).length,
    );
    // The transfer conserves the ring's total for a one-point loss above the
    // floor: the cap's point is the reinforced hex's gain.
    expect(ringAggressionTotal(aggressionMapOf(next))).toBe(
      ringAggressionTotal(aggressionMapOf(baseline.payload)),
    );
    expect(baseline.record.aggressionBudget).toBe(
      ringAggressionTotal(aggressionMapOf(baseline.payload)),
    );
    // ... and the next tick's redistribution restores the budget as shipped.
    const restored = runFrontierTick(next, {
      clock: advanceClock(clock, 1),
      tuning: NO_AI_ATTACK,
    });
    expect(ringAggressionTotal(aggressionMapOf(restored.payload))).toBe(
      restored.record.aggressionBudget,
    );
  });

  it('caps a hex the clock raised instead of raising a hex the clock lowered', () => {
    // A positive, budget-matched ring so the clock has a genuine trade to make.
    const shape = [1, 1, 2, 2, 3, 4];
    const payload = aggressionScenario(
      1,
      new Map(RING_ONE_IDS.map((id, index) => [id, shape[index]])),
    );
    const clock = createFrontierClock(payload.seed, 2);
    const tuning = NO_AI_ATTACK;
    const baseline = runFrontierTick(payload, { clock, tuning });
    const attackTimeOf = (id: string): number => hexOf(payload, id).aggression;
    const postOf = (id: string): number => hexOf(baseline.payload, id).aggression;

    // The at-budget clock trades points from the most aggressive hex to the
    // least, so both kinds of movement exist in one tick.
    const raised = baseline.payload.ring.hexes.find(
      (hex) => hex.aggression > attackTimeOf(hex.id),
    );
    const lowered = baseline.payload.ring.hexes.find(
      (hex) => hex.aggression < attackTimeOf(hex.id),
    );
    expect(raised).toBeDefined();
    expect(lowered).toBeDefined();

    const capped = runFrontierTick(payload, {
      clock,
      tuning,
      failedAttackHexId: raised!.id,
    });
    const cappedValue = Math.max(0, attackTimeOf(raised!.id) - 1);
    // A cap, not an assignment: the raised hex is pulled back to one below its
    // attack-time aggression ...
    expect(hexOf(capped.payload, raised!.id).aggression).toBe(cappedValue);
    expect(capped.record.weakenedHex).toEqual({
      hexId: raised!.id,
      attackTimeAggression: attackTimeOf(raised!.id),
      aggression: cappedValue,
    });
    // ... and one other hex — the strategic receiver — gains the lost point.
    const raisedReceiver = selectReinforcedHex(
      baseline.payload.ring.hexes,
      raised!.id,
    );
    expect(raisedReceiver).not.toBeNull();
    for (const hex of baseline.payload.ring.hexes) {
      if (hex.id === raised!.id || hex.id === raisedReceiver!.id) continue;
      expect(hexOf(capped.payload, hex.id).aggression).toBe(postOf(hex.id));
    }
    expect(hexOf(capped.payload, raisedReceiver!.id).aggression).toBe(
      raisedReceiver!.aggression + 1,
    );

    // The cap's drop is greater than one when the clock had raised the hex; the
    // transfer moves exactly one point, so the ring ends `lost − 1` below the
    // budget this tick (the accepted failed-attack departure).
    const lost = postOf(raised!.id) - cappedValue;
    expect(lost).toBeGreaterThanOrEqual(2);
    const cappedTotal = ringAggressionTotal(aggressionMapOf(capped.payload));
    expect(cappedTotal).toBe(
      ringAggressionTotal(aggressionMapOf(baseline.payload)) - lost + 1,
    );
    expect(cappedTotal).toBeLessThanOrEqual(capped.record.aggressionBudget);

    // A hex the clock already took to or below its cap above the floor is never
    // raised back up, and because the loss removed **no** point nothing is
    // transferred: reinforcing here would raise the ring total with no source
    // (the audit fix for AH-0MXCK2QGQ003P2E1).
    expect(postOf(lowered!.id)).toBeLessThanOrEqual(
      Math.max(0, attackTimeOf(lowered!.id) - 1),
    );
    expect(postOf(lowered!.id)).toBeGreaterThan(0);
    const untouched = runFrontierTick(payload, {
      clock,
      tuning,
      failedAttackHexId: lowered!.id,
    });
    expect(hexOf(untouched.payload, lowered!.id).aggression).toBe(
      postOf(lowered!.id),
    );
    expect(untouched.record.weakenedHex).toBeUndefined();
    expect(untouched.record.reinforcedHex).toBeUndefined();
    for (const hex of baseline.payload.ring.hexes) {
      expect(hexOf(untouched.payload, hex.id).aggression).toBe(postOf(hex.id));
    }
    expect(ringAggressionTotal(aggressionMapOf(untouched.payload))).toBe(
      ringAggressionTotal(aggressionMapOf(baseline.payload)),
    );

    // ... and the following tick's redistribution restores the budget as shipped.
    const restored = runFrontierTick(capped.payload, {
      clock: advanceClock(clock, 1),
      tuning,
    });
    expect(ringAggressionTotal(aggressionMapOf(restored.payload))).toBe(
      restored.record.aggressionBudget,
    );
  });

  it('leaves a hex already at aggression 0 at 0 and publishes nothing', () => {
    const hexes = ringOne();
    const zeroId = RING_ONE_IDS[0];
    setAggression(hexes, zeroId, 0);
    const payload = payloadWith(hexes);
    const clock = createFrontierClock(payload.seed, 6);
    const tuning = NO_AI_ATTACK;
    const baseline = runFrontierTick(payload, { clock, tuning });
    // The clock lifts the least aggressive hex toward the budget, so the 0 hex
    // rises without the rule ...
    expect(hexOf(baseline.payload, zeroId).aggression).toBeGreaterThan(0);

    const { payload: next, record } = runFrontierTick(payload, {
      clock,
      tuning,
      failedAttackHexId: zeroId,
    });

    // ... and the cap takes it straight back to the campaign-level floor.
    expect(hexOf(next, zeroId).aggression).toBe(0);
    expect(record.weakenedHex).toBeUndefined();
    // Net zero movement: no delta entry (so no `fall` for the floor hex).
    expect(record.deltas.some((delta) => delta.hexId === zeroId)).toBe(false);
    // The floor hex could not be weakened, yet the loss still reinforces the
    // strategic receiver (producer answer Q3 = B).
    const receiver = selectReinforcedHex(
      baseline.payload.ring.hexes,
      zeroId,
    );
    expect(receiver).not.toBeNull();
    expect(record.reinforcedHex).toEqual({
      hexId: receiver!.id,
      from: receiver!.aggression,
      to: receiver!.aggression + 1,
    });
    expect(hexOf(next, receiver!.id).aggression).toBe(
      receiver!.aggression + 1,
    );
    for (const hex of baseline.payload.ring.hexes) {
      if (hex.id === zeroId || hex.id === receiver!.id) continue;
      expect(hexOf(next, hex.id).aggression).toBe(hex.aggression);
    }
  });

  it('is byte-identical to today for an omitted, null, empty or unknown input', () => {
    const payload = aggressionScenario(1);
    const clock = createFrontierClock(payload.seed, 4);
    const baseline = runFrontierTick(payload, { clock });

    for (const value of [undefined, null, '', 'hex-r1-not-a-hex']) {
      const tick = runFrontierTick(payload, {
        clock,
        failedAttackHexId: value as never,
      });
      expect(tick.payload).toEqual(baseline.payload);
      expect(tick.record).toEqual(baseline.record);
      expect(tick.record.weakenedHex).toBeUndefined();
    }
  });

  it('draws no RNG: the seeded attack stream is unchanged', () => {
    const hexes = ringOne();
    const heldIds = [RING_ONE_IDS[0], RING_ONE_IDS[2]];
    for (const id of heldIds) {
      hold(hexes, id, 0);
      setAggression(hexes, id, 4);
    }
    const payload = payloadWith(hexes);
    const clock = createFrontierClock(payload.seed, 9);
    const tuning: FrontierTuning = Object.freeze({
      ...DEFAULT_FRONTIER_TUNING,
      attackChancePercent: 100,
    });

    const baseline = runFrontierTick(payload, { clock, tuning });
    expect(baseline.payload.pendingAttacks).toHaveLength(1);
    // Resolve the telegraphed wave to read the target and jitter it chose.
    const resolvedTuning: FrontierTuning = {
      ...tuning,
      attackChancePercent: 0,
    };
    const resolvedBaseline = runFrontierTick(baseline.payload, {
      clock: baseline.clock,
      tuning: resolvedTuning,
    });
    expect(resolvedBaseline.record.attacks).toHaveLength(1);
    // Weakening the hex the AI did not attack adds no seeded draw: the same
    // target is picked from the same stream and the same jitter is applied. The
    // origin/force may differ only because the transfer moved aggression onto an
    // unheld neighbour, which the deterministic origin selection legitimately
    // reads — no extra draw was consumed to make that choice.
    const baseAttack = resolvedBaseline.record.attacks[0];
    const attackedId = baseAttack.hexId;
    const otherId = heldIds.find((id) => id !== attackedId)!;
    const weakened = runFrontierTick(payload, {
      clock,
      tuning,
      failedAttackHexId: otherId,
    });

    expect(weakened.payload.pendingAttacks).toHaveLength(1);
    expect(weakened.payload.pendingAttacks[0].hexId).toBe(baseAttack.hexId);
    const resolvedWeakened = runFrontierTick(weakened.payload, {
      clock: weakened.clock,
      tuning: resolvedTuning,
    });
    expect(resolvedWeakened.record.attacks).toHaveLength(1);
    expect(resolvedWeakened.record.attacks[0].hexId).toBe(baseAttack.hexId);
    expect(resolvedWeakened.record.attacks[0].jitterPercent).toBe(
      baseAttack.jitterPercent,
    );
    expect(weakened.record.weakenedHex?.hexId).toBe(otherId);
    expect(hexOf(weakened.payload, otherId).aggression).toBe(
      hexOf(baseline.payload, otherId).aggression - 1,
    );
  });

  it('replays identically for the same payload, clock and failed-attack hex', () => {
    const payload = aggressionScenario(2);
    const clock = createFrontierClock(payload.seed, 5);
    const hexId = payload.ring.hexes[3].id;
    const options = { clock, failedAttackHexId: hexId } as const;
    expect(runFrontierTick(payload, options)).toEqual(
      runFrontierTick(payload, options),
    );
  });

  it('never mutates the input payload', () => {
    const payload = aggressionScenario(1);
    const before = JSON.stringify(payload);
    runFrontierTick(payload, { failedAttackHexId: RING_ONE_IDS[5] });
    expect(JSON.stringify(payload)).toBe(before);
  });
});

/**
 * Strategic failed-attack reinforcement (AH-0MXCHFD8W008IS7A).
 *
 * A lost sortie no longer just weakens a hex: the aggression it takes off the
 * attacked hex is **moved** onto the enemy hex that most directly threatens the
 * player's holdings (producer Q1: most player-facing borders, ties by highest
 * aggression then ascending id). The selection is a pure, exported helper so
 * the game, the report and the `GymHexWar` harness double apply one rule.
 * Ring 1's hexes form a six-hex cycle, so a hex has exactly two same-ring
 * neighbours — the geometry the held-border counts below rely on.
 */
describe('selectReinforcedHex — the strategic receiver (AH-0MXCHFD8W008IS7A)', () => {
  /** Marks `id` held (the player's territory). */
  function holdHex(hexes: HexState[], id: string): void {
    const hex = hexes.find((candidate) => candidate.id === id);
    if (!hex) throw new Error(`no hex ${id}`);
    hex.held = true;
  }

  it('chooses the unheld hex bordering the most player-held hexes', () => {
    const hexes = ringOne();
    // hex-r1-1 and hex-r1-3 are held, so only hex-r1-2 touches two player
    // hexes — even though it is the ring's least aggressive hex.
    holdHex(hexes, RING_ONE_IDS[0]);
    holdHex(hexes, RING_ONE_IDS[2]);
    const receiver = selectReinforcedHex(hexes, RING_ONE_IDS[3]);
    expect(receiver?.id).toBe(RING_ONE_IDS[1]);
  });

  it('breaks a border tie by highest aggression', () => {
    const hexes = ringOne();
    holdHex(hexes, RING_ONE_IDS[0]);
    // Attacking hex-r1-3 leaves hex-r1-2 and hex-r1-6 each bordering one held
    // hex; make hex-r1-6 the more aggressive so it wins.
    setAggression(hexes, RING_ONE_IDS[1], 1);
    setAggression(hexes, RING_ONE_IDS[5], 5);
    const receiver = selectReinforcedHex(hexes, RING_ONE_IDS[2]);
    expect(receiver?.id).toBe(RING_ONE_IDS[5]);
  });

  it('breaks a full tie by ascending hex id', () => {
    const hexes = ringOne();
    holdHex(hexes, RING_ONE_IDS[0]);
    // Give the two one-border candidates the same aggression: the lower id wins.
    setAggression(hexes, RING_ONE_IDS[1], 5);
    setAggression(hexes, RING_ONE_IDS[5], 5);
    const receiver = selectReinforcedHex(hexes, RING_ONE_IDS[2]);
    expect(receiver?.id).toBe(RING_ONE_IDS[1]);
  });

  it('never selects the attacked hex', () => {
    const hexes = ringOne();
    // Excluding hex-r1-6 must pick the next-best receiver: give hex-r1-5 the
    // highest aggression among the remaining candidates.
    RING_ONE_IDS.forEach((id) => setAggression(hexes, id, 1));
    setAggression(hexes, RING_ONE_IDS[4], 5);
    const receiver = selectReinforcedHex(hexes, RING_ONE_IDS[5]);
    expect(receiver?.id).not.toBe(RING_ONE_IDS[5]);
    expect(receiver?.id).toBe(RING_ONE_IDS[4]);
  });

  it('only ever reinforces an unheld hex', () => {
    const hexes = ringOne();
    for (const id of RING_ONE_IDS.slice(0, 4)) holdHex(hexes, id);
    // Only hex-r1-5 and hex-r1-6 are unheld; attacking r1-5 must reinforce r1-6.
    const receiver = selectReinforcedHex(hexes, RING_ONE_IDS[4]);
    expect(receiver?.id).toBe(RING_ONE_IDS[5]);
    expect(receiver?.held).not.toBe(true);
  });

  it('skips a receiver already at maxAggression', () => {
    const hexes = ringOne();
    holdHex(hexes, RING_ONE_IDS[0]);
    holdHex(hexes, RING_ONE_IDS[2]);
    // The two-border hex cannot accept the point, so the next-best wins.
    setAggression(hexes, RING_ONE_IDS[1], DEFAULT_FRONTIER_TUNING.maxAggression);
    setAggression(hexes, RING_ONE_IDS[3], 1);
    setAggression(hexes, RING_ONE_IDS[5], 5);
    const receiver = selectReinforcedHex(hexes, RING_ONE_IDS[4]);
    expect(receiver?.id).toBe(RING_ONE_IDS[5]);
  });

  it('returns null when no eligible receiver can accept the point', () => {
    const hexes = ringOne();
    for (const hex of hexes) {
      hex.aggression = DEFAULT_FRONTIER_TUNING.maxAggression;
    }
    expect(selectReinforcedHex(hexes, RING_ONE_IDS[0])).toBeNull();

    // Every other hex held likewise leaves no unheld candidate.
    const allHeld = ringOne();
    for (const id of RING_ONE_IDS.slice(1)) {
      const hex = allHeld.find((candidate) => candidate.id === id)!;
      hex.held = true;
    }
    expect(selectReinforcedHex(allHeld, RING_ONE_IDS[0])).toBeNull();
  });

  it('is deterministic for a reordered ring (no RNG, no wall clock)', () => {
    const hexes = ringOne();
    holdHex(hexes, RING_ONE_IDS[0]);
    setAggression(hexes, RING_ONE_IDS[1], 5);
    setAggression(hexes, RING_ONE_IDS[5], 5);
    const first = selectReinforcedHex(hexes, RING_ONE_IDS[2]);
    const reordered = selectReinforcedHex(
      [...hexes].reverse(),
      RING_ONE_IDS[2],
    );
    expect(first?.id).toBe(reordered?.id);
    expect(selectReinforcedHex(hexes, RING_ONE_IDS[2])?.id).toBe(first?.id);
  });
});

/**
 * Strategic AI attack target selection (AH-0MXCHFD8W008IS7A, producer
 * clarification 2026-12-14: the manual-review rejection was about the AI's
 * **selection of strategic targets**, not attack frequency).
 *
 * A telegraphed frontier wave now attacks the most strategic held hex instead
 * of a uniform random draw: fewest player-held borders first (an isolated
 * foothold is the softest target), then the weakest defending bot, then
 * ascending hex id — deterministic arithmetic with no RNG draw, so the seeded
 * frontier stream is untouched and the game and the gym apply one helper.
 *
 * Ring 1's hexes form a six-hex cycle, so with held hexes in ring order the
 * border counts below are their held neighbours on that cycle.
 */
describe('rankAttackTargets — the AI picks strategic targets (AH-0MXCHFD8W008IS7A)', () => {
  it('attacks the held hex with the fewest player-held borders first', () => {
    const hexes = ringOne();
    // r1-1 and r1-2 border each other (1 held border each); r1-4 is isolated (0).
    hold(hexes, RING_ONE_IDS[0], 0);
    hold(hexes, RING_ONE_IDS[1], 0);
    hold(hexes, RING_ONE_IDS[3], 99);
    const ranked = rankAttackTargets(
      hexes.filter((hex) => hex.held),
      hexes,
    );
    // Border count outranks defender strength: the isolated hex wins even
    // though its defender is the strongest on the ring.
    expect(ranked.map((hex) => hex.id)).toEqual([
      RING_ONE_IDS[3],
      RING_ONE_IDS[0],
      RING_ONE_IDS[1],
    ]);
  });

  it('breaks a border tie by the weakest defending bot first', () => {
    const hexes = ringOne();
    hold(hexes, RING_ONE_IDS[0], 8);
    hold(hexes, RING_ONE_IDS[1], 2);
    const ranked = rankAttackTargets(
      hexes.filter((hex) => hex.held),
      hexes,
    );
    expect(ranked.map((hex) => hex.id)).toEqual([
      RING_ONE_IDS[1],
      RING_ONE_IDS[0],
    ]);
  });

  it('breaks a full tie by ascending hex id (order-free, deterministic)', () => {
    const hexes = ringOne();
    // Non-adjacent held hexes: each has 0 held borders and rating 5.
    hold(hexes, RING_ONE_IDS[0], 5);
    hold(hexes, RING_ONE_IDS[2], 5);
    const forward = rankAttackTargets(
      hexes.filter((hex) => hex.held),
      hexes,
    );
    const reversed = rankAttackTargets(
      hexes.filter((hex) => hex.held).reverse(),
      hexes,
    );
    expect(forward.map((hex) => hex.id)).toEqual([
      RING_ONE_IDS[0],
      RING_ONE_IDS[2],
    ]);
    expect(reversed.map((hex) => hex.id)).toEqual(forward.map((hex) => hex.id));
    // Pure: the caller's candidates array is never mutated by the ranking.
    const candidates = hexes.filter((hex) => hex.held).reverse();
    const before = candidates.map((hex) => hex.id);
    rankAttackTargets(candidates, hexes);
    expect(candidates.map((hex) => hex.id)).toEqual(before);
  });

  it('counts a held hex with no defender as the weakest possible garrison', () => {
    const hexes = ringOne();
    for (const id of [RING_ONE_IDS[0], RING_ONE_IDS[2]]) {
      const hex = hexes.find((candidate) => candidate.id === id)!;
      hex.held = true;
      hex.defender = null;
    }
    hold(hexes, RING_ONE_IDS[4], 7);
    const ranked = rankAttackTargets(
      hexes.filter((hex) => hex.held),
      hexes,
    );
    // The two undefended hexes (rating 0) come before the rated one; the id
    // tie-break keeps their relative order deterministic.
    expect(ranked.map((hex) => hex.id)).toEqual([
      RING_ONE_IDS[0],
      RING_ONE_IDS[2],
      RING_ONE_IDS[4],
    ]);
  });

  it('makes the frontier wave queue the ranked targets (not a random draw)', () => {
    const hexes = ringOne();
    // r1-1 and r1-2 border each other (1 held border each); r1-4 is isolated.
    hold(hexes, RING_ONE_IDS[0], 9);
    hold(hexes, RING_ONE_IDS[1], 1);
    hold(hexes, RING_ONE_IDS[3], 99);
    const payload = payloadWith(hexes);
    // Seed 7's tick-0 chance draw passes; the target choice draws no RNG.
    const clock = createFrontierClock(payload.seed, 0);
    const { payload: next } = runFrontierTick(payload, {
      clock,
      tuning: QUIET_RISE,
    });
    expect(next.pendingAttacks.length).toBeGreaterThanOrEqual(1);
    // Top rank = isolated r1-4; second = the weaker of the bordered pair r1-2.
    expect(next.pendingAttacks[0].hexId).toBe(RING_ONE_IDS[3]);
    if (next.pendingAttacks.length > 1) {
      expect(next.pendingAttacks[1].hexId).toBe(RING_ONE_IDS[1]);
    }
  });

  it('picks the same target for different seeds (the rank draws no RNG)', () => {
    const make = (seed: number): HangarWarPayload => {
      const hexes = ringOne();
      hold(hexes, RING_ONE_IDS[0], 9);
      hold(hexes, RING_ONE_IDS[1], 1);
      return payloadWith(hexes, { seed });
    };
    const first = runFrontierTick(make(11), { tuning: QUIET_RISE });
    const second = runFrontierTick(make(999983), { tuning: QUIET_RISE });
    expect(first.payload.pendingAttacks).toHaveLength(1);
    expect(first.payload.pendingAttacks[0].hexId).toBe(RING_ONE_IDS[1]);
    expect(second.payload.pendingAttacks[0].hexId).toBe(
      first.payload.pendingAttacks[0].hexId,
    );
  });
});

describe('runFrontierTick — the failed-attack transfer (AH-0MXCHFD8W008IS7A)', () => {
  /** No AI attack, no redistribution cap: only the failed-attack rule moves. */
  const STILL_TUNING: FrontierTuning = Object.freeze({
    ...DEFAULT_FRONTIER_TUNING,
    attackChancePercent: 0,
    redistributionCap: 0,
  });

  /** `options` that keep the authored ring exactly at its base budget. */
  const atBaseBudget = (payload: HangarWarPayload) => ({
    clock: createFrontierClock(payload.seed, 0),
    tuning: STILL_TUNING,
    playerStrength: MINIMUM_PLAYER_STRENGTH,
    beatableCeiling: DEFAULT_FRONTIER_TUNING.maxAggression,
  });

  it('moves the lost point onto the strategic hex and conserves the ring total', () => {
    const payload = payloadWith(ringOne());
    const options = atBaseBudget(payload);
    const baseline = runFrontierTick(payload, options);
    // The authored ring sits exactly at its base budget, so the clock moves
    // nothing and the only movement is the failed-attack rule.
    for (const hex of payload.ring.hexes) {
      expect(hexOf(baseline.payload, hex.id).aggression).toBe(hex.aggression);
    }

    const attackedId = RING_ONE_IDS[2];
    const attackTime = hexOf(payload, attackedId).aggression;
    const { payload: next, record } = runFrontierTick(payload, {
      ...options,
      failedAttackHexId: attackedId,
    });

    expect(hexOf(next, attackedId).aggression).toBe(attackTime - 1);
    const receiver = selectReinforcedHex(
      baseline.payload.ring.hexes,
      attackedId,
    )!;
    expect(record.reinforcedHex).toEqual({
      hexId: receiver.id,
      from: receiver.aggression,
      to: receiver.aggression + 1,
    });
    expect(hexOf(next, receiver.id).aggression).toBe(receiver.aggression + 1);
    expect(ringAggressionTotal(aggressionMapOf(next))).toBe(
      ringAggressionTotal(aggressionMapOf(payload)),
    );
    // Both movements are truthful in `deltas`.
    expect(record.deltas.find((delta) => delta.hexId === attackedId)).toEqual({
      hexId: attackedId,
      from: attackTime,
      to: attackTime - 1,
      delta: -1,
    });
    expect(
      record.deltas.find((delta) => delta.hexId === receiver.id),
    ).toEqual({
      hexId: receiver.id,
      from: receiver.aggression,
      to: receiver.aggression + 1,
      delta: 1,
    });
  });

  it('reinforces the receiver even when the attacked hex is at the floor (Q3 = B)', () => {
    const hexes = ringOne();
    const attackedId = RING_ONE_IDS[2];
    // Keep the base budget exactly with the attacked hex at the floor and
    // hex-r1-6 at the ceiling: 1 + 1 + 0 + 1 + 2 + 9 = 14 = the generated
    // ring-1 base mass for this payload seed.
    const shape = [1, 1, 0, 1, 2, DEFAULT_FRONTIER_TUNING.maxAggression];
    RING_ONE_IDS.forEach((id, index) => setAggression(hexes, id, shape[index]));
    const payload = payloadWith(hexes);
    const options = atBaseBudget(payload);
    const baseline = runFrontierTick(payload, options);

    const { payload: next, record } = runFrontierTick(payload, {
      ...options,
      failedAttackHexId: attackedId,
    });

    // Nothing can be taken off a hex already at `0` ...
    expect(hexOf(next, attackedId).aggression).toBe(0);
    expect(record.weakenedHex).toBeUndefined();
    // ... yet the loss still reinforces the most strategic eligible hex, and the
    // ring total rises by exactly one for this tick.
    const receiver = selectReinforcedHex(
      baseline.payload.ring.hexes,
      attackedId,
    )!;
    expect(record.reinforcedHex).toEqual({
      hexId: receiver.id,
      from: receiver.aggression,
      to: receiver.aggression + 1,
    });
    expect(ringAggressionTotal(aggressionMapOf(next))).toBe(
      ringAggressionTotal(aggressionMapOf(payload)) + 1,
    );
    expect(ringAggressionTotal(aggressionMapOf(next))).toBe(
      baseline.record.aggressionBudget + 1,
    );

    // The next tick's redistribution restores the strength-derived budget.
    const restored = runFrontierTick(next, {
      ...options,
      clock: advanceClock(options.clock, 1),
    });
    expect(ringAggressionTotal(aggressionMapOf(restored.payload))).toBe(
      restored.record.aggressionBudget,
    );
  });

  it('transfers nothing when the clock already took the attacked hex below its cap', () => {
    // The cap cannot remove a point the redistribution had already taken off, so
    // the loss has no source point to move: the ring keeps the baseline total
    // and neither record fires (AH-0MXCK2QGQ003P2E1, parent AC2).
    const payload = aggressionScenario(1);
    const clock = createFrontierClock(payload.seed, 2);
    const tuning: FrontierTuning = Object.freeze({
      ...DEFAULT_FRONTIER_TUNING,
      attackChancePercent: 0,
    });
    const baseline = runFrontierTick(payload, { clock, tuning });
    const lowered = baseline.payload.ring.hexes.find(
      (hex) =>
        hex.aggression < hexOf(payload, hex.id).aggression &&
        hex.aggression > 0,
    );
    expect(lowered).toBeDefined();
    const attackTime = hexOf(payload, lowered!.id).aggression;
    // The clock alone already reached (or passed) one below the attack-time
    // aggression, so the failed-attack cap is a no-op.
    expect(lowered!.aggression).toBeLessThanOrEqual(
      Math.max(0, attackTime - 1),
    );

    const { payload: next, record } = runFrontierTick(payload, {
      clock,
      tuning,
      failedAttackHexId: lowered!.id,
    });

    expect(record.weakenedHex).toBeUndefined();
    expect(record.reinforcedHex).toBeUndefined();
    for (const hex of baseline.payload.ring.hexes) {
      expect(hexOf(next, hex.id).aggression).toBe(hex.aggression);
    }
    expect(ringAggressionTotal(aggressionMapOf(next))).toBe(
      ringAggressionTotal(aggressionMapOf(baseline.payload)),
    );
  });

  it('transfers nothing when no eligible receiver can accept the point', () => {
    const hexes = ringOne();
    for (const hex of hexes) {
      hex.aggression = DEFAULT_FRONTIER_TUNING.maxAggression;
    }
    const payload = payloadWith(hexes);
    // Size the budget to the maxed ring so the clock moves nothing.
    const strength =
      MINIMUM_PLAYER_STRENGTH +
      (DEFAULT_FRONTIER_TUNING.maxAggression * hexes.length -
        authoredRingBaseMass({ ringIndex: 1, hexes }, payload.seed));
    const options = {
      clock: createFrontierClock(payload.seed, 0),
      tuning: STILL_TUNING,
      playerStrength: strength,
      beatableCeiling: DEFAULT_FRONTIER_TUNING.maxAggression,
    };
    const attackedId = RING_ONE_IDS[0];
    const { payload: next, record } = runFrontierTick(payload, {
      ...options,
      failedAttackHexId: attackedId,
    });

    expect(record.reinforcedHex).toBeUndefined();
    // The weakening itself still ships (the cap at one below attack time).
    expect(record.weakenedHex).toEqual({
      hexId: attackedId,
      attackTimeAggression: DEFAULT_FRONTIER_TUNING.maxAggression,
      aggression: DEFAULT_FRONTIER_TUNING.maxAggression - 1,
    });
    for (const hex of hexes) {
      if (hex.id === attackedId) continue;
      expect(hexOf(next, hex.id).aggression).toBe(hex.aggression);
    }
  });

  it('omits the reinforcement record for an omitted, null, empty or unknown input', () => {
    const payload = aggressionScenario(1);
    const clock = createFrontierClock(payload.seed, 4);
    const baseline = runFrontierTick(payload, { clock });

    for (const value of [undefined, null, '', 'hex-r1-not-a-hex']) {
      const tick = runFrontierTick(payload, {
        clock,
        failedAttackHexId: value as never,
      });
      expect(tick.payload).toEqual(baseline.payload);
      expect(tick.record).toEqual(baseline.record);
      expect(tick.record.reinforcedHex).toBeUndefined();
    }
  });

  it('replays identically for the same payload, clock and failed-attack hex', () => {
    const payload = aggressionScenario(1);
    const clock = createFrontierClock(payload.seed, 5);
    const options = {
      clock,
      failedAttackHexId: payload.ring.hexes[3].id,
    } as const;
    const first = runFrontierTick(payload, options);
    expect(first.record.reinforcedHex).toBeDefined();
    expect(runFrontierTick(payload, options)).toEqual(first);
  });
});

/**
 * Pre-emptive counter-push: defuse a queued attack by winning at its origin
 * (AH-0MWR34J8G0023VTS, parent AH-0MWL7P5T50030229).
 *
 * **TEST-FIRST.** A **winning** deployment whose target is a queued attack's
 * **natural pre-redistribution origin** cancels that attack inside the pure
 * tick (parent Q2 = A / Q3 = A); a loss resolves exactly as today, including
 * the shipped fair-origin re-origination (AH-0MWH3A87Z005LLOX); and with the
 * transient inputs absent the tick stays byte-identical to today.
 *
 * The new-behaviour assertions were authored under Vitest's `it.fails` (the
 * repo's red-before/green-after convention) so this suite stayed green on
 * pre-change HEAD while pinning the exact post-change contract. The defusal
 * child (AH-0MWR34PFI008LYGQ) has landed the rule and flipped them back to
 * `it`; the regression cases (a loss and the byte-identical fixture) were plain
 * `it` because they must hold on both sides.
 *
 * ## Pinned contract (matched by AH-0MWR34PFI008LYGQ)
 *
 * - `FrontierTickOptions.deploymentWon?: boolean` — transient, defaults
 *   `false`, never persisted.
 * - `FrontierTickRecord.defusals?: readonly { hexId, originId, force }[]` —
 *   additive and **omitted when empty** (the `weakenedHex` precedent), so an
 *   ordinary tick's record stays deep-equal to the pre-change fixture.
 * - The defusal origin is derived from the **input** payload via the shipped
 *   `attackingNeighbour` with **no** exclusion; the check consumes no seeded
 *   draw.
 */

/** One cancelled attack, as the tick's record carries it. */
interface DefusalRecord {
  /** The hex the attack would have hit. */
  readonly hexId: string;
  /** The struck hex the attack would have launched from. */
  readonly originId: string;
  /** The force that never launched. */
  readonly force: number;
}

/** The record shape this test-first item pins (the shipped fields plus one). */
type DefusalAwareRecord = FrontierTickRecord & {
  readonly defusals?: readonly DefusalRecord[];
};

/** The tick options this test-first item pins (the shipped options plus one). */
type DeploymentAwareOptions = FrontierTickOptions & {
  readonly deploymentWon?: boolean;
};

/** The record's defusal entries (absent → none). */
function defusalsOf(record: FrontierTickRecord): readonly DefusalRecord[] {
  return (record as DefusalAwareRecord).defusals ?? [];
}

/**
 * Runs a tick through a seam that accepts the pinned `deploymentWon` option, so
 * the object literal is type-checked against this item's contract rather than
 * the shipped options type.
 */
function runDeploymentTick(
  payload: HangarWarPayload,
  options: DeploymentAwareOptions = {},
): ReturnType<typeof runFrontierTick> {
  return runFrontierTick(payload, options);
}

/** A tick that never opens a new front, so only the queue can attack. */
const DEFUSAL_TUNING: FrontierTuning = Object.freeze({
  ...NO_JITTER,
  attackChancePercent: 0,
});

/**
 * A ring-1 payload with `targetId` held (rating 0, so any resolved queued
 * attack would take it) and every other hex unheld. One neighbour carries
 * aggression 9, so the shipped `attackingNeighbour` names it as the natural
 * origin; the queue carries a force that would fall.
 */
function queuedAttackRing(
  targetId: string,
  options: { force?: number } = {},
): { payload: HangarWarPayload; deploymentId: string } {
  const hexes = ringOne();
  for (const hex of hexes) {
    hex.aggression = 0;
    hex.held = false;
    hex.defender = null;
    hex.bossDefeated = false;
  }
  hold(hexes, targetId, 0);
  const target = hexes.find((hex) => hex.id === targetId)!;
  const deployment = hexes.find(
    (hex) => hex.id !== targetId && areNeighbours(target, hex),
  )!;
  deployment.aggression = 9;
  const payload = payloadWith(hexes, {
    pendingAttacks: [{ hexId: targetId, force: options.force ?? 100 }],
  });
  return { payload, deploymentId: deployment.id };
}

describe('runFrontierTick — defusing a queued attack at its origin (AH-0MWR34J8G0023VTS)', () => {
  it('defuses a queued attack when the deployment wins at its natural origin', () => {
    const targetId = RING_ONE_IDS[0];
    const { payload, deploymentId } = queuedAttackRing(targetId);
    const clock = createFrontierClock(payload.seed, 4);

    // The natural origin is the stored payload's answer, before redistribution.
    expect(
      attackingNeighbour(hexOf(payload, targetId), payload.ring.hexes)?.id,
    ).toBe(deploymentId);

    // Sanity: with no defusal this queue takes the hex on this tick.
    const resolved = runFrontierTick(payload, { clock, tuning: DEFUSAL_TUNING });
    expect(resolved.record.attacks).toHaveLength(1);
    expect(resolved.record.attacks[0].outcome).toBe('fell');
    expect(hexOf(resolved.payload, targetId).held).toBe(false);

    // Striking first cancels it outright.
    const result = runDeploymentTick(payload, {
      clock,
      tuning: DEFUSAL_TUNING,
      playerAttackingHexId: deploymentId,
      deploymentWon: true,
    });
    // No HexDefenceRecord for the attacked hex — its defence is not resolved.
    expect(result.record.attacks).toEqual([]);
    // The queue is consumed, exactly as today.
    expect(result.payload.pendingAttacks).toEqual([]);
    // The hex is untouched, defender included.
    expect(hexOf(result.payload, targetId).held).toBe(true);
    expect(hexOf(result.payload, targetId).defender).not.toBeNull();
    // The cancellation is recorded for the report, with the record's own ids.
    expect(defusalsOf(result.record)).toEqual([
      { hexId: targetId, originId: deploymentId, force: 100 },
    ]);
  });

  it('resolves a queued attack exactly as today when the deployment loses at its origin', () => {
    const targetId = RING_ONE_IDS[0];
    const { payload, deploymentId } = queuedAttackRing(targetId);
    const clock = createFrontierClock(payload.seed, 4);

    const result = runDeploymentTick(payload, {
      clock,
      tuning: DEFUSAL_TUNING,
      playerAttackingHexId: deploymentId,
      deploymentWon: false,
    });

    // The shipped fair-origin rule re-originates from the next neighbour.
    const expected = attackingNeighbour(
      hexOf(result.payload, targetId),
      result.payload.ring.hexes,
      [deploymentId],
    );
    expect(expected).not.toBeNull();
    expect(result.record.attacks).toHaveLength(1);
    expect(result.record.attacks[0].hexId).toBe(targetId);
    expect(result.record.attacks[0].attackerOriginId).toBe(expected!.id);
    expect(result.record.attacks[0].attackerOriginId).not.toBe(deploymentId);
    expect(result.record.attacks[0].source).toBe('pending');
    // Nothing was defused.
    expect(defusalsOf(result.record)).toEqual([]);
  });

  it('never defuses a winning deployment that is not the natural origin', () => {
    const targetId = RING_ONE_IDS[0];
    const { payload, deploymentId } = queuedAttackRing(targetId);
    const target = hexOf(payload, targetId);
    // A second unheld neighbour, which is not the natural origin.
    const other = payload.ring.hexes.find(
      (hex) =>
        hex.id !== deploymentId && !hex.held && areNeighbours(target, hex),
    )!;

    const result = runDeploymentTick(payload, {
      clock: createFrontierClock(payload.seed, 4),
      tuning: DEFUSAL_TUNING,
      playerAttackingHexId: other.id,
      deploymentWon: true,
    });

    // The natural origin still launches the attack; nothing was cancelled.
    expect(result.record.attacks).toHaveLength(1);
    expect(result.record.attacks[0].attackerOriginId).toBe(deploymentId);
    expect(defusalsOf(result.record)).toEqual([]);
    expect(result.payload.pendingAttacks).toEqual([]);
  });

  it('replays a defusal identically for the same inputs', () => {
    const targetId = RING_ONE_IDS[0];
    const { payload, deploymentId } = queuedAttackRing(targetId);
    const options: DeploymentAwareOptions = {
      clock: createFrontierClock(payload.seed, 4),
      tuning: DEFUSAL_TUNING,
      playerAttackingHexId: deploymentId,
      deploymentWon: true,
    };

    const first = runFrontierTick(payload, options);
    const second = runFrontierTick(payload, options);

    expect(second.payload).toEqual(first.payload);
    expect(second.clock).toEqual(first.clock);
    expect(second.record).toEqual(first.record);
    expect(defusalsOf(first.record)).toHaveLength(1);
  });

  it('consumes no seeded draw when it defuses an attack', () => {
    const targetId = RING_ONE_IDS[0];
    const { payload, deploymentId } = queuedAttackRing(targetId);
    // The control is the same ring with the queue removed, ticked with the same
    // transient options. Both ticks end with no resolved attack, so both reach
    // the frontier draw with the same RNG state and the same origin exclusion —
    // unless the defusal check consumed a draw.
    const control: HangarWarPayload = { ...payload, pendingAttacks: [] };

    let chosen: {
      clock: ReturnType<typeof createFrontierClock>;
      result: ReturnType<typeof runFrontierTick>;
    } | null = null;
    for (let tick = 0; tick < 40; tick += 1) {
      const clock = createFrontierClock(payload.seed, tick);
      const result = runFrontierTick(control, {
        clock,
        tuning: DEFAULT_FRONTIER_TUNING,
        playerAttackingHexId: deploymentId,
        deploymentWon: true,
      });
      if (result.payload.pendingAttacks.length > 0) {
        chosen = { clock, result };
        break;
      }
    }
    // The chosen tick proves the frontier draw passed (a wave was telegraphed).
    expect(chosen).not.toBeNull();

    const defused = runDeploymentTick(payload, {
      clock: chosen!.clock,
      tuning: DEFAULT_FRONTIER_TUNING,
      playerAttackingHexId: deploymentId,
      deploymentWon: true,
    });

    expect(defusalsOf(defused.record)).toHaveLength(1);
    // The draw after the defusal is the draw without it: same payload, clock
    // and telegraphed wave.
    expect(defused.payload).toEqual(chosen!.result.payload);
    expect(defused.clock).toEqual(chosen!.result.clock);
    expect(defused.payload.pendingAttacks).toEqual(
      chosen!.result.payload.pendingAttacks,
    );
  });
});

/**
 * A scripted multi-tick sweep over mixed defusing and non-defusing ticks
 * (AH-0MWR34VYA002NIFV, the verification slice of AH-0MWL7P5T50030229).
 *
 * The single-tick cases above pin each branch in isolation. This sweep runs a
 * *scripted* sequence — a defusal, an ordinary tick, a losing deployment that
 * resolves, another defusal and a second ordinary tick — through the shipped
 * `runFrontierTick`, carrying the payload and clock forward exactly as the game
 * does, and proves the whole run replays deep-equal. It then shows that a
 * defusal consumes no seeded draw, so the draw a *later* tick makes is identical
 * with and without the defusal (AC1 of the verification slice).
 */
describe('runFrontierTick — replay sweep over mixed defusing/non-defusing ticks (AH-0MWR34VYA002NIFV)', () => {
  /**
   * A defence the frontier and a queued force can never beat on ring 1 (the
   * frontier's force peaks around 11, scaled to a few hundred), so the held set
   * is stable for the whole sweep and a later step's target is still held when
   * it arrives.
   */
  const STABLE_DEFENCE = 1000;

  /** One scripted tick. */
  type ScriptStep =
    | { readonly kind: 'defuse'; readonly targetId: string }
    | { readonly kind: 'resolve'; readonly targetId: string }
    | { readonly kind: 'ordinary' };

  interface SweepTick {
    readonly step: ScriptStep;
    readonly result: ReturnType<typeof runFrontierTick>;
  }

  /**
   * A ring-1 payload holding hexes 1, 3 and 5 (alternating, so each keeps two
   * unheld neighbours) at a defence the tick can never beat.
   */
  function sweepBasePayload(): HangarWarPayload {
    const hexes = ringOne();
    for (const hex of hexes) {
      hex.aggression = 0;
      hex.held = false;
      hex.defender = null;
      hex.bossDefeated = false;
    }
    for (const index of [0, 2, 4]) {
      hold(hexes, RING_ONE_IDS[index], STABLE_DEFENCE);
    }
    return payloadWith(hexes);
  }

  /**
   * The five-tick script. Both a winning deployment (a defusal) and a losing
   * one (a resolution) appear, interleaved with ordinary ticks that let the
   * shipped 70 % frontier draw fire.
   */
  const SCRIPT: readonly ScriptStep[] = [
    { kind: 'defuse', targetId: RING_ONE_IDS[0] },
    { kind: 'ordinary' },
    { kind: 'resolve', targetId: RING_ONE_IDS[2] },
    { kind: 'defuse', targetId: RING_ONE_IDS[4] },
    { kind: 'ordinary' },
  ];

  /**
   * Runs the script from `start`, injecting each tick's queue and carrying the
   * payload and clock forward (the game's between-sortie loop).
   */
  function runScriptedSweep(
    start: HangarWarPayload,
    steps: readonly ScriptStep[],
    tuning: FrontierTuning = NO_JITTER,
  ): readonly SweepTick[] {
    const out: SweepTick[] = [];
    let payload = start;
    let clock = createFrontierClock(start.seed, start.frontierTick ?? 0);
    for (const step of steps) {
      const queued: HangarWarPayload =
        step.kind === 'ordinary'
          ? payload
          : {
              ...payload,
              pendingAttacks: [{ hexId: step.targetId, force: 100 }],
            };
      let playerAttackingHexId: string | null = null;
      let deploymentWon = false;
      if (step.kind !== 'ordinary') {
        const origin = attackingNeighbour(
          hexOf(queued, step.targetId),
          queued.ring.hexes,
        );
        if (origin === null) throw new Error(`no origin for ${step.targetId}`);
        playerAttackingHexId = origin.id;
        deploymentWon = step.kind === 'defuse';
      }
      const result = runDeploymentTick(queued, {
        clock,
        tuning,
        playerAttackingHexId,
        deploymentWon,
      });
      out.push({ step, result });
      payload = result.payload;
      clock = result.clock;
    }
    return out;
  }

  it('replays a scripted mix of defusing and non-defusing ticks deep-equal', () => {
    const first = runScriptedSweep(sweepBasePayload(), SCRIPT);
    const second = runScriptedSweep(sweepBasePayload(), SCRIPT);

    // The whole run is reproducible: every tick's payload, clock and record.
    for (let index = 0; index < SCRIPT.length; index += 1) {
      expect(second[index].result.payload).toEqual(first[index].result.payload);
      expect(second[index].result.clock).toEqual(first[index].result.clock);
      expect(second[index].result.record).toEqual(first[index].result.record);
    }

    // The script really did exercise both halves of the rule — a defusal and a
    // resolved queued attack — so the replay above is not vacuous.
    const defusals = first.flatMap((tick) => defusalsOf(tick.result.record));
    expect(defusals).toHaveLength(2);
    expect(defusals.map((entry) => entry.hexId)).toEqual([
      RING_ONE_IDS[0],
      RING_ONE_IDS[4],
    ]);
    const resolvedPending = first.flatMap((tick) =>
      tick.result.record.attacks.filter((attack) => attack.source === 'pending'),
    );
    // Every queued attack that resolved travelled the `pending` path; the
    // scripted `resolve` step's forced attack on hex-r1-3 is among them.
    expect(resolvedPending.length).toBeGreaterThanOrEqual(1);
    expect(
      resolvedPending.some((attack) => attack.hexId === RING_ONE_IDS[2]),
    ).toBe(true);
  });

  it("leaves a later tick's draws unchanged after a defusal", () => {
    const targetId = RING_ONE_IDS[0];
    const { payload, deploymentId } = queuedAttackRing(targetId);
    // The same ring with the queue removed: no defusal and no resolution, so a
    // tick that opens a frontier attack did so with the same RNG state the
    // defusing tick reached — the defusal must not have moved that draw.
    const control: HangarWarPayload = { ...payload, pendingAttacks: [] };

    let chosen:
      | {
          readonly defused: ReturnType<typeof runFrontierTick>;
          readonly control: ReturnType<typeof runFrontierTick>;
        }
      | null = null;
    for (let tick = 0; tick < 40; tick += 1) {
      const clock = createFrontierClock(payload.seed, tick);
      const controlResult = runFrontierTick(control, {
        clock,
        tuning: DEFAULT_FRONTIER_TUNING,
        playerAttackingHexId: deploymentId,
        deploymentWon: true,
      });
      // Only a tick whose frontier draw telegraphed a wave proves the draw ran.
      if (controlResult.payload.pendingAttacks.length === 0) continue;
      chosen = {
        control: controlResult,
        defused: runDeploymentTick(payload, {
          clock,
          tuning: DEFAULT_FRONTIER_TUNING,
          playerAttackingHexId: deploymentId,
          deploymentWon: true,
        }),
      };
      break;
    }
    expect(chosen).not.toBeNull();
    expect(defusalsOf(chosen!.defused.record)).toHaveLength(1);

    // Defusal consumed no draw: the defusing tick and the queue-removed control
    // converge on the same payload and clock, and telegraph the *same* wave
    // (the control's queue was empty, so this is the draw the defusal must not
    // have shifted). The control telegraphed a wave by construction.
    expect(chosen!.control.payload.pendingAttacks.length).toBeGreaterThan(0);
    expect(chosen!.defused.payload).toEqual(chosen!.control.payload);
    expect(chosen!.defused.clock).toEqual(chosen!.control.clock);
    expect(chosen!.defused.payload.pendingAttacks).toEqual(
      chosen!.control.payload.pendingAttacks,
    );

    // So the *next* tick draws exactly the same numbers with and without the
    // defusal — a defusal never shifts a later tick's seeded stream.
    const nextDefused = runFrontierTick(chosen!.defused.payload, {
      clock: chosen!.defused.clock,
      tuning: DEFAULT_FRONTIER_TUNING,
    });
    const nextControl = runFrontierTick(chosen!.control.payload, {
      clock: chosen!.control.clock,
      tuning: DEFAULT_FRONTIER_TUNING,
    });
    expect(nextDefused.payload).toEqual(nextControl.payload);
    expect(nextDefused.clock).toEqual(nextControl.clock);
    expect(nextDefused.record).toEqual(nextControl.record);
  });
});

/**
 * The telegraphed-tick regression snapshot (re-captured for
 * AH-0MXCHSUB60010V8J: the frontier draw now queues its attack rather than
 * resolving it, and the shipped attack chance is raised above the old 70 %).
 *
 * The synthetic three-hex ring is deliberately literal: a held `hex-a` at
 * aggression 3, an unheld `hex-b` at 2 (its only neighbour, so the frontier's
 * attack origin) and an unheld `hex-c` at 1. The default tuning is used, so
 * the snapshot exercises the seeded redistribution, the raised attack-chance
 * draw, the frontier target pick and the teleported wave's queued force —
 * every stream whose order a defusal must not disturb.
 *
 * `RECORD` carries **no** `defusals` key: the field is additive and omitted
 * when empty (the `weakenedHex` precedent), so an ordinary tick stays
 * byte-identical to today's telegraphed tick.
 */
const REGRESSION_INPUT: HangarWarPayload = {
  version: 1,
  seed: 424242,
  hangar: {
    bankedMinerals: 120,
    bankedCores: 1,
    unlockedHulls: ['hull-1'],
    unlockedWeapons: ['spread'],
    ownedModifiers: [],
    activeHull: 'hull-1',
    activeLoadout: { startingWeapons: ['spread'], modifiers: [] },
  },
  ring: {
    ringIndex: 1,
    hexes: [
      {
        id: 'hex-a',
        q: 1,
        r: 0,
        held: true,
        aggression: 3,
        defender: { hullId: 'hull-1', defenceRating: 2, bankedMinerals: 5 },
        bossDefeated: true,
        grantedWeapon: null,
      },
      {
        id: 'hex-b',
        q: 0,
        r: 1,
        held: false,
        aggression: 2,
        defender: null,
        bossDefeated: false,
        grantedWeapon: null,
      },
      {
        id: 'hex-c',
        q: -1,
        r: 1,
        held: false,
        aggression: 1,
        defender: null,
        bossDefeated: false,
        grantedWeapon: null,
      },
    ],
  },
  pendingAttacks: [],
  bestScore: 0,
};

const REGRESSION_CLOCK = { seed: 424242, tick: 1 };

const REGRESSION_PAYLOAD: HangarWarPayload = {
  version: 1,
  seed: 424242,
  hangar: {
    bankedMinerals: 160,
    bankedCores: 1,
    unlockedHulls: ['hull-1'],
    unlockedWeapons: ['spread'],
    ownedModifiers: [],
    activeHull: 'hull-1',
    activeLoadout: { startingWeapons: ['spread'], modifiers: [] },
  },
  ring: {
    ringIndex: 1,
    hexes: [
      {
        id: 'hex-a',
        q: 1,
        r: 0,
        held: true,
        aggression: 2,
        defender: { hullId: 'hull-1', defenceRating: 2, bankedMinerals: 5 },
        bossDefeated: true,
        grantedWeapon: null,
      },
      {
        id: 'hex-b',
        q: 0,
        r: 1,
        held: false,
        aggression: 2,
        defender: null,
        bossDefeated: false,
        grantedWeapon: null,
      },
      {
        id: 'hex-c',
        q: -1,
        r: 1,
        held: false,
        aggression: 2,
        defender: null,
        bossDefeated: false,
        grantedWeapon: null,
      },
    ],
  },
  pendingAttacks: [{ hexId: 'hex-a', force: 4 }],
  bestScore: 0,
  frontierTick: 1,
};

const REGRESSION_RECORD = {
  tick: 0,
  playerStrength: 2,
  aggressionBudget: 6,
  beatableCeiling: 2,
  deltas: [
    { hexId: 'hex-a', from: 3, to: 2, delta: -1 },
    { hexId: 'hex-c', from: 1, to: 2, delta: 1 },
  ],
  rose: 1,
  fell: 1,
  hexIncome: 40,
  attacks: [],
};

describe('runFrontierTick — byte-identical no-change regression (AH-0MWR34J8G0023VTS)', () => {
  it('reproduces the pre-change payload, clock and record exactly', () => {
    const result = runFrontierTick(REGRESSION_INPUT, {
      clock: createFrontierClock(REGRESSION_INPUT.seed, 0),
    });

    expect(result).toEqual({
      payload: REGRESSION_PAYLOAD,
      clock: REGRESSION_CLOCK,
      record: REGRESSION_RECORD,
    });
  });

  it('is unchanged when the transient inputs default to today', () => {
    const clock = createFrontierClock(REGRESSION_INPUT.seed, 0);
    const baseline = runFrontierTick(REGRESSION_INPUT, { clock });

    // Omitted, `deploymentWon: false` and `playerAttackingHexId: null` are the
    // same tick: the new inputs are transient and defaulted off.
    expect(
      runDeploymentTick(REGRESSION_INPUT, {
        clock,
        playerAttackingHexId: null,
        deploymentWon: false,
      }),
    ).toEqual(baseline);
    expect(
      runDeploymentTick(REGRESSION_INPUT, { clock, deploymentWon: false }),
    ).toEqual(baseline);
  });
});

describe('telegraphed frontier attacks and scaled waves (AH-0MXCHSUB60010V8J)', () => {
  /** Ring 1 with `heldCount` hexes held (defence `rating`), the rest unheld. */
  function heldRing(heldCount: number, rating = 0): HexState[] {
    const hexes = ringOne();
    for (const id of RING_ONE_IDS.slice(0, heldCount)) hold(hexes, id, rating);
    return hexes;
  }

  it('queues a passing frontier draw instead of resolving it in the same tick', () => {
    const payload = payloadWith(heldRing(1, 0));
    const { payload: next, record } = runFrontierTick(payload, {
      tuning: QUIET_RISE,
    });

    // The attack is telegraphed, not resolved: no record, no defence applied.
    expect(record.attacks).toEqual([]);
    expect(next.pendingAttacks).toHaveLength(1);
    const [queued] = next.pendingAttacks;
    expect(queued.hexId).toBe(RING_ONE_IDS[0]);
    // The queued force is the origin's own: base + origin aggression × 1.
    const origin = attackingNeighbour(hexOf(next, queued.hexId), next.ring.hexes);
    expect(origin).not.toBeNull();
    expect(queued.force).toBe(
      DEFAULT_FRONTIER_TUNING.baseAttackingForce +
        origin!.aggression * DEFAULT_FRONTIER_TUNING.forcePerOriginAggression,
    );
    // The hex is untouched this tick — the attack has not landed.
    expect(hexOf(next, RING_ONE_IDS[0]).held).toBe(true);

    // The NEXT tick resolves it through the pending path (red PAST arrow).
    const resolved = runFrontierTick(next, {
      tuning: { ...QUIET_RISE, attackChancePercent: 0 },
    });
    expect(resolved.record.attacks).toHaveLength(1);
    expect(resolved.record.attacks[0].hexId).toBe(RING_ONE_IDS[0]);
    expect(resolved.record.attacks[0].source).toBe('pending');
    expect(resolved.payload.pendingAttacks).toEqual([]);
  });

  it('opens a new wave on every passing tick, even when a queued wave resolved', () => {
    const payload = payloadWith(heldRing(3, 4), {
      pendingAttacks: [{ hexId: RING_ONE_IDS[0], force: 100 }],
    });
    const { payload: next, record } = runFrontierTick(payload, {
      tuning: QUIET_RISE,
    });

    // The queued wave resolved (and took the hex) ...
    expect(record.attacks).toHaveLength(1);
    expect(record.attacks[0].source).toBe('pending');
    // ... and the same tick still opens the next telegraphed wave.
    expect(next.pendingAttacks.length).toBeGreaterThan(0);
  });

  it('scales the wave size with the number of held hexes', () => {
    const one = runFrontierTick(payloadWith(heldRing(1, 0)), {
      tuning: QUIET_RISE,
    });
    // Four held hexes leave two unheld origins (hex-r1-5, hex-r1-6) and two
    // attackable border hexes, each with its own origin — so the divisor (not
    // the one-attack-per-origin cap, AH-0MXNV14NK004769S) sets the size.
    const four = runFrontierTick(payloadWith(heldRing(4, 0)), {
      tuning: QUIET_RISE,
    });

    // Default heldHexesPerExtraAttack = 3: 1 held → 1 attack, 4 held → 2.
    expect(one.payload.pendingAttacks).toHaveLength(1);
    expect(four.payload.pendingAttacks).toHaveLength(2);
    // The wave hits distinct held hexes.
    const ids = four.payload.pendingAttacks.map((attack) => attack.hexId);
    expect(new Set(ids).size).toBe(2);
  });

  it('honours an injected heldHexesPerExtraAttack divisor', () => {
    // Alternating held/unheld ring 1: three held, three attackable.
    const hexes = ringOne();
    hold(hexes, RING_ONE_IDS[0], 0);
    hold(hexes, RING_ONE_IDS[2], 0);
    hold(hexes, RING_ONE_IDS[4], 0);

    const byDefault = runFrontierTick(payloadWith(hexes), {
      tuning: QUIET_RISE,
    });
    const byKnob = runFrontierTick(payloadWith(hexes), {
      tuning: { ...QUIET_RISE, heldHexesPerExtraAttack: 1 },
    });

    // Default divisor 3: 1 + floor(3 / 3) = 2 attacks. With divisor 1 the
    // wave grows to 1 + 3 = 4, capped at the three attackable held hexes.
    expect(byDefault.payload.pendingAttacks).toHaveLength(2);
    expect(byKnob.payload.pendingAttacks).toHaveLength(3);
  });

  it('queues at most one attack per origin across the wave (no fallback reuse)', () => {
    const hexes = ringOne();
    hold(hexes, RING_ONE_IDS[0], 0);
    hold(hexes, RING_ONE_IDS[2], 0);
    hold(hexes, RING_ONE_IDS[4], 0);
    const result = runFrontierTick(payloadWith(hexes), {
      tuning: { ...QUIET_RISE, heldHexesPerExtraAttack: 1 },
    });
    // The wave is capped by the origins the ring offers (AH-0MXNV14NK004769S):
    // at most one attack per unheld origin hex.
    expect(result.payload.pendingAttacks.length).toBeGreaterThan(0);
    expect(result.payload.pendingAttacks.length).toBeLessThanOrEqual(3);

    // Re-derive each queued origin the way the queueing rule did: the shipped
    // neighbour selection with origins already taken by the wave as a **hard**
    // exclusion — no fallback reuse (AH-0MXNV14NK004769S).
    const used: string[] = [];
    for (const attack of result.payload.pendingAttacks) {
      const target = hexOf(result.payload, attack.hexId);
      const origin = attackingNeighbour(target, result.payload.ring.hexes, used);
      expect(origin).not.toBeNull();
      expect(
        DEFAULT_FRONTIER_TUNING.baseAttackingForce +
          origin!.aggression * DEFAULT_FRONTIER_TUNING.forcePerOriginAggression,
      ).toBe(attack.force);
      used.push(origin!.id);
    }
    // The rule itself: every queued attack launched from a distinct origin.
    expect(new Set(used).size).toBe(result.payload.pendingAttacks.length);
  });

  it('drops the attacks a wave cannot launch from an unused origin (hard cap)', () => {
    // Five held hexes leave a single unheld origin hex: every attackable
    // target shares it, so the wave can hold at most one attack however large
    // the divisor would grow it (the remainder is dropped, never reassigned).
    const payload = payloadWith(heldRing(5, 0));
    const result = runFrontierTick(payload, {
      tuning: { ...QUIET_RISE, heldHexesPerExtraAttack: 1 },
    });

    expect(result.payload.pendingAttacks).toHaveLength(1);
  });

  it('never resolves two pending attacks from one origin in one tick', () => {
    // Five held hexes leave a single unheld origin hex, and two queued attacks
    // name targets it borders: only one may launch — the second has no unused
    // origin left and is dropped, consistent with "unanswerable attacks are
    // dropped" (AH-0MXNV14NK004769S).
    const payload = payloadWith(heldRing(5, 0), {
      pendingAttacks: [
        { hexId: RING_ONE_IDS[0], force: 100 },
        { hexId: RING_ONE_IDS[4], force: 100 },
      ],
    });
    const result = runFrontierTick(payload, {
      // No new wave: pin the record to the pending path alone.
      tuning: { ...QUIET_RISE, attackChancePercent: 0 },
    });

    expect(result.record.attacks).toHaveLength(1);
    const [resolved] = result.record.attacks;
    expect(resolved.hexId).toBe(RING_ONE_IDS[0]);
    expect(resolved.source).toBe('pending');
    // The dropped entry is consumed, not retried: the queue is empty next.
    expect(result.payload.pendingAttacks).toEqual([]);
  });

  it('replays identically from the same payload and seed', () => {
    const payload = payloadWith(heldRing(4, 0));
    const clock = createFrontierClock(payload.seed, 7);
    expect(runFrontierTick(payload, { clock, tuning: QUIET_RISE })).toEqual(
      runFrontierTick(payload, { clock, tuning: QUIET_RISE }),
    );
  });
});
