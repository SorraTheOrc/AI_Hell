/**
 * Shared fixtures for the red-first ring-gating regression suite
 * (AH-0MXCJO73L000WWB7, parent AH-0MXCGXMUC009G97Q).
 *
 * Every expected id set is read back from the shared availability rule
 * (`availableDropIdsAtRing`) and every slot expectation from
 * `isWithinSlotPool` — nothing here hard-codes a ring-1/ring-2 list (AC5).
 *
 * Pure data/helpers only (no Phaser, no DOM) so both the unit draw-seam test
 * and the Phaser-booting integration tests can consume the same fixtures.
 *
 * @module src/test/ringGatingFixtures
 */

import { availableDropIdsAtRing } from '../core/hangarWar/availability';
import { VALID_HANGAR_WAR_PAYLOAD } from '../core/hangarWar/fixtures';
import { ringDefinitionsFor } from '../core/hangarWar/hexRing';
import type { HangarWarPayload, HexState } from '../core/hangarWar/types';
import { POWER_UP_WEIGHT_IDS, WEAPON_WEIGHT_IDS } from '../core/rules';
import type { DropId } from '../powerups/types';
import {
  buildHangarDeployment,
  type HangarWarDeployment,
} from '../scenes/hangarWar/hangarDeployment';

/** The complete shipped drop universe the default spawner draws from. */
export const RING_GATE_DROP_POOL: readonly DropId[] = [
  ...POWER_UP_WEIGHT_IDS,
  ...WEAPON_WEIGHT_IDS,
];

/** The expected ring-1 drop set, read from F1's shared rule. */
export const RING_1_ELIGIBLE: ReadonlySet<DropId> = availableDropIdsAtRing(1);

/** The expected ring-2 drop set, read from F1's shared rule. */
export const RING_2_ELIGIBLE: ReadonlySet<DropId> = availableDropIdsAtRing(2);

/** Shipped drops that ring 2 unlocks (derived set difference, never a list). */
export const RING_2_ONLY_IDS: readonly DropId[] = RING_GATE_DROP_POOL.filter(
  (id) => RING_2_ELIGIBLE.has(id) && !RING_1_ELIGIBLE.has(id),
);

/** Deterministic LCG (Numerical Recipes constants) — no `Math.random`. */
export function seededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

/**
 * Builds a real `HangarWarDeployment` whose payload carries the generated
 * state of `ringIndex` (so the payload ring and the hex ids agree).
 *
 * The loadout is empty so the run starts with no permanent holds (below the
 * six-slot cap), isolating the ring gate under test.
 */
export function deploymentAtRing(
  ringIndex: number,
  seed: number,
): HangarWarDeployment {
  const base = JSON.parse(
    JSON.stringify(VALID_HANGAR_WAR_PAYLOAD),
  ) as HangarWarPayload;
  const hexes: HexState[] = ringDefinitionsFor(seed, ringIndex).map(
    (definition) => ({
      id: definition.id,
      q: definition.q,
      r: definition.r,
      held: false,
      aggression: definition.baseAggression,
      defender: null,
      bossDefeated: false,
      grantedWeapon: null,
    }),
  );
  const payload: HangarWarPayload = {
    ...base,
    seed,
    hangar: {
      ...base.hangar,
      unlockedHulls: ['hull-1'],
      unlockedWeapons: [],
      ownedModifiers: [],
      activeHull: 'hull-1',
      activeLoadout: { startingWeapons: [], modifiers: [] },
    },
    ring: { ringIndex, hexes },
    pendingAttacks: [],
  };
  return buildHangarDeployment(payload, { seed });
}
