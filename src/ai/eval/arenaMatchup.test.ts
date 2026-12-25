/**
 * Hex strength/weakness charge in the headless arena (AH-0MXHFY230007CTR8).
 *
 * `npm run ring-timing` plays every hex deployment through the headless arena.
 * Before this change the arena applied a bullet's `damage` (and an AOE's
 * `damage`) straight to a hostile's `health` (barrier first) and modelled
 * **no** hex matchup multiplier, so the measured ring timings were blind to
 * the rule. These tests pin the modelled rule against the shipped pure pair
 * (`buildAuthoredVerdictLookup` / `resolveHexMatchup` + the resisted ledger):
 *
 * - a fought hex's authored `strengths`/`weaknesses` charge every connected
 *   shot: `effective` doubles the offered hit points, `resisted` pays one hit
 *   point per **two** connected shots through the ledger, neutral is unchanged;
 * - the charge is paid **per applied hit point**, so a force field is spent
 *   before the hull and a resisted one-hit chaff needs two connected shots
 *   (the widened scope of AH-0MXB0M3JA008X1X2);
 * - a run with **no** fought hex (the arcade/attract equivalent) resolves
 *   neutral and keeps today's numbers byte-for-byte;
 * - the result reports the matchup verdicts it modelled (AC3).
 *
 * The comparisons are behavioural: the kill tick of a resisted 1-health enemy
 * equals the kill tick of a neutral 2-health enemy, because both need two
 * connected shots from the same weapon at the same cadence. The arena's
 * scenario is the seeded skirmish (the same spawning seam the force-field
 * tests use) with every archetype pinned to an immobile single enemy.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

/** Real headless arena runs; generous cap for host contention. */
vi.setConfig({ testTimeout: 120000 });

import { DEFAULT_CONFIG } from '../../core/configDefaults';
import {
  loadAllEnemyConfigs,
  resetConfigStore,
  seedConfigStore,
} from '../../core/configStore';
import { createLegacyBotPolicy } from '../framework/legacyPolicy';
import { loadBalanceConfig } from './balanceConfig';
import { runArena } from './arena';
import { stableStringify } from './report';
import type {
  ArenaHexMatchupConfig,
  ArenaRunResult,
  TelemetryEventRecord,
} from './types';

/** A fought hex whose authored lists name no player weapon: every shot neutral. */
const NEUTRAL_HEX: ArenaHexMatchupConfig = { strengths: [], weaknesses: [] };

/** A fought hex that resists the cannon (the always-mounted weapon). */
const RESISTS_CANNON: ArenaHexMatchupConfig = { strengths: ['cannon'], weaknesses: [] };

/** A fought hex the cannon counters. */
const WEAK_TO_CANNON: ArenaHexMatchupConfig = { strengths: [], weaknesses: ['cannon'] };

/**
 * One seeded skirmish run against a single immobile enemy archetype with the
 * given hull `health` and `fieldHits` barrier hits. With no `hexMatchup` the
 * run is the arcade/attract equivalent (no fought hex).
 */
function runOneEnemy(
  health: number,
  options: { fieldHits?: number; hexMatchup?: ArenaHexMatchupConfig; ticks?: number } = {},
): ArenaRunResult {
  const fieldHits = options.fieldHits ?? 0;
  const seeded = loadAllEnemyConfigs().map((config) => ({
    ...config,
    health,
    shotProbability: 0,
    forceFieldStartLevel: fieldHits > 0 ? 1 : 0,
    forceFieldStartHits: fieldHits,
    forceFieldMaxHits: fieldHits,
  }));
  seedConfigStore(seeded, DEFAULT_CONFIG);
  return runArena(createLegacyBotPolicy(), {
    seed: 0x55,
    ticks: options.ticks ?? 1200,
    spawns: { minerals: 1, powerUps: 0, enemies: 1, asteroids: 0 },
    balance: loadBalanceConfig(),
    ...(options.hexMatchup ? { hexMatchup: options.hexMatchup } : {}),
  });
}

/** The tick of the first `enemy_killed` event, or Infinity when none died. */
function firstKillTick(result: ArenaRunResult): number {
  const killed = result.records.find(
    (record): record is TelemetryEventRecord =>
      record.kind === 'event' && record.event === 'enemy_killed',
  );
  return killed ? killed.tick : Number.POSITIVE_INFINITY;
}

describe('hex matchup charge in the headless arena (AH-0MXHFY230007CTR8)', () => {
  beforeEach(() => {
    resetConfigStore();
  });

  it('no fought hex resolves neutral and keeps today: no matchup model is reported and the records are unchanged', () => {
    const noHex = runOneEnemy(2);
    // The arcade/attract equivalent (no fought hex) reports no matchup model.
    expect(noHex.matchups).toBeUndefined();
    // A fought hex that names no player weapon is neutral for every shot and
    // must reproduce the no-hex run's records byte-for-byte (AC4).
    const neutralHex = runOneEnemy(2, { hexMatchup: NEUTRAL_HEX });
    expect(stableStringify(neutralHex.records)).toBe(
      stableStringify(noHex.records),
    );
    // ...and it does report what it modelled.
    expect(neutralHex.matchups).toBeDefined();
    expect(neutralHex.matchups!.effective).toBe(0);
    expect(neutralHex.matchups!.resisted).toBe(0);
    expect(neutralHex.matchups!.neutral).toBeGreaterThan(0);
  });

  it('a resisted one-hit chaff needs two connected shots (the widened scope)', () => {
    // Baseline cadence: a neutral 1-health enemy dies to the first shot, a
    // neutral 2-health enemy to the second.
    const neutralOne = firstKillTick(runOneEnemy(1, { hexMatchup: NEUTRAL_HEX }));
    const neutralTwo = firstKillTick(runOneEnemy(2, { hexMatchup: NEUTRAL_HEX }));
    expect(neutralTwo).toBeGreaterThan(neutralOne);

    // Resisted chaff (health 1) shrugs off the first connected shot (0 charged
    // hit points) and dies to the second — exactly the neutral 2-health tick.
    const resisted = runOneEnemy(1, { hexMatchup: RESISTS_CANNON });
    expect(firstKillTick(resisted)).toBe(neutralTwo);
    expect(resisted.matchups!.resisted).toBeGreaterThanOrEqual(2);
    expect(resisted.matchups!.effective).toBe(0);
  });

  it('an effective weapon doubles the charge: a 2-health enemy dies on the first shot', () => {
    const neutralOne = firstKillTick(runOneEnemy(1, { hexMatchup: NEUTRAL_HEX }));
    const neutralTwo = firstKillTick(runOneEnemy(2, { hexMatchup: NEUTRAL_HEX }));

    const effective = runOneEnemy(2, { hexMatchup: WEAK_TO_CANNON });
    expect(firstKillTick(effective)).toBe(neutralOne);
    expect(firstKillTick(effective)).toBeLessThan(neutralTwo);
    expect(effective.matchups!.effective).toBeGreaterThanOrEqual(1);
    expect(effective.matchups!.resisted).toBe(0);
  });

  it('spends the force field before the hull and charges per applied hit point', () => {
    const neutral = firstKillTick(runOneEnemy(1, { hexMatchup: NEUTRAL_HEX }));
    const neutralBarrier1 = firstKillTick(
      runOneEnemy(1, { hexMatchup: NEUTRAL_HEX, fieldHits: 1 }),
    );
    const neutralBarrier3 = firstKillTick(
      runOneEnemy(1, { hexMatchup: NEUTRAL_HEX, fieldHits: 3 }),
    );

    // Resisted: every connected shot is paired in the ledger, so a 1-hit
    // barrier costs two connected shots and the hull another two — the same
    // tick as three neutral barrier hits plus the hull (four connections).
    const resistedBarrier1 = runOneEnemy(1, {
      hexMatchup: RESISTS_CANNON,
      fieldHits: 1,
    });
    expect(firstKillTick(resistedBarrier1)).toBeGreaterThan(neutralBarrier1);
    expect(firstKillTick(resistedBarrier1)).toBe(neutralBarrier3);

    // Effective: one shot pays two hit points, so the first point spends the
    // 1-hit barrier and the second kills the 1-health hull on that same shot —
    // the unshielded neutral tick.
    const effectiveBarrier1 = runOneEnemy(1, {
      hexMatchup: WEAK_TO_CANNON,
      fieldHits: 1,
    });
    expect(firstKillTick(effectiveBarrier1)).toBe(neutral);
  });

  it('is deterministic with the matchup model on (same seed, same records and counts)', () => {
    const first = runOneEnemy(2, { hexMatchup: RESISTS_CANNON });
    const second = runOneEnemy(2, { hexMatchup: RESISTS_CANNON });
    expect(stableStringify(second.records)).toBe(stableStringify(first.records));
    expect(second.matchups).toEqual(first.matchups);
  });
});
