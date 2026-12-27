/**
 * Red-first ring-gating tests for the shared drop-draw seam
 * (AH-0MXCJO73L000WWB7, parent AH-0MXCGXMUC009G97Q).
 *
 * These pin F3's contract (`AH-0MXCJO9F0002K66D` AC2): `drawNextDrop` accepts
 * an optional ring-eligible id set and composes it with the six-slot gate —
 * below the cap the effective filter is the ring set; at/above the cap it is
 * `ring ∩ slot-eligible`. A cycle source skips ineligible candidates and
 * degrades to a ring-eligible id.
 *
 * The expected ids come from `availableDropIdsAtRing` and the slot expectation
 * from `isWithinSlotPool`, never a hard-coded ring list (AC5).
 *
 * F3 (`AH-0MXCJO9F0002K66D`) flipped the three red-first ring assertions to
 * plain `it` when `drawNextDrop` gained its optional fourth ring-set argument,
 * and added the filter-composition and degradation cases below.
 */

import { describe, expect, it } from 'vitest';

import { loadRules } from '../../core/rules';
import {
  isWithinSlotPool,
  resolveSlotState,
  type PowerUpSlotState,
} from '../../powerups/slots';
import { WeightedRandomSpawner } from '../../powerups/spawner';
import {
  isWeaponDrop,
  type DropId,
  type PowerUpId,
} from '../../powerups/types';
import type { WeaponId } from '../../utils/weapons';
import {
  RING_1_ELIGIBLE,
  RING_2_ONLY_IDS,
  RING_GATE_DROP_POOL,
  seededRng,
} from '../../test/ringGatingFixtures';
import {
  buildDefaultDropSpawner,
  drawNextDrop,
  type AdaptiveExtraLifeWeight,
  type SlotGatedDropSpawner,
} from './dropLayer';

/**
 * The F3 contract this suite pins: an optional ring-eligible id set as the
 * fourth argument of `drawNextDrop(spawner, state, adaptive, ringEligibleIds)`.
 * The structural cast keeps this red-first file compiling against today's
 * three-argument signature, where the argument is ignored (so the ring-1
 * assertions fail red until F3 lands).
 */
type RingAwareDraw = <T extends string>(
  spawner: SlotGatedDropSpawner<T>,
  state: PowerUpSlotState,
  adaptive?: AdaptiveExtraLifeWeight,
  ringEligibleIds?: ReadonlySet<DropId>,
) => T;
const ringAwareDrawNextDrop = drawNextDrop as unknown as RingAwareDraw;

/** Builds the shipped weighted spawner with an injected deterministic RNG. */
function makeSpawner(seed: number): SlotGatedDropSpawner<DropId> {
  const rules = loadRules();
  return buildDefaultDropSpawner(
    rules.powerUpWeights,
    rules.weaponWeights,
    seededRng(seed),
  );
}

/** A deterministic cycle source exposing its order (the round-robin shape). */
function makeCycleSpawner(
  order: readonly DropId[],
): SlotGatedDropSpawner<DropId> {
  let index = 0;
  return {
    next: () => order[index++ % order.length],
    getOrder: () => [...order],
  };
}

/** Reads the weighted spawner's active eligibility filter (null = no filter). */
function eligibleFilterOf(
  spawner: unknown,
): readonly DropId[] | null | undefined {
  return (
    spawner as { getEligibleIds?(): readonly DropId[] | null }
  ).getEligibleIds?.();
}

/** A concrete below-cap slot state (no permanent or temporary holdings). */
function belowCapState(): PowerUpSlotState {
  const state = resolveSlotState([], []);
  expect(state.isFull).toBe(false);
  return state;
}

/**
 * A full six-slot state built from derived ring-eligible kinds plus one
 * ring-2-only held kind, so the unfiltered slot-gated draw can emit an
 * out-of-ring id and prove the intersection.
 */
function fullCapStateWithRing2Held(): {
  state: PowerUpSlotState;
  ring2OnlyHeldId: DropId;
} {
  const ring1PowerUps = RING_GATE_DROP_POOL.filter(
    (id) => RING_1_ELIGIBLE.has(id) && !isWeaponDrop(id),
  ).slice(0, 4) as PowerUpId[];
  const ring1Weapon = RING_GATE_DROP_POOL.find(
    (id) =>
      RING_1_ELIGIBLE.has(id) && isWeaponDrop(id) && id !== 'reset',
  ) as unknown as WeaponId;
  const ring2OnlyHeldId = RING_2_ONLY_IDS.find((id) => !isWeaponDrop(id))!;
  expect(ring1PowerUps).toHaveLength(4);
  expect(ring1Weapon).toBeDefined();
  expect(ring2OnlyHeldId).toBeDefined();

  const state = resolveSlotState(
    [
      ...ring1PowerUps.map((id) => ({ id, level: 1 })),
      { id: ring2OnlyHeldId as PowerUpId, level: 1 },
    ],
    [{ id: ring1Weapon, level: 1 }],
  );
  expect(state.isFull).toBe(true);
  expect(state.used).toBe(6);
  return { state, ring2OnlyHeldId };
}

describe('drawNextDrop — ring gating (AH-0MXCJO73L000WWB7)', () => {
  it('AC1/AC5 — the expected sets come from availableDropIdsAtRing, never a ring list', () => {
    expect(RING_1_ELIGIBLE.size).toBeGreaterThan(0);
    expect(RING_1_ELIGIBLE.size).toBeLessThan(RING_GATE_DROP_POOL.length);
    expect(RING_2_ONLY_IDS.length).toBeGreaterThan(0);
    for (const id of RING_2_ONLY_IDS) {
      expect(RING_1_ELIGIBLE.has(id), `${id} is not ring-1 eligible`).toBe(
        false,
      );
    }
  });

  it('AC5 — the full-cap fixture is a real six-kind full pool holding one ring-2-only kind', () => {
    const { state, ring2OnlyHeldId } = fullCapStateWithRing2Held();
    expect(isWithinSlotPool(ring2OnlyHeldId, state)).toBe(true);
    expect(RING_1_ELIGIBLE.has(ring2OnlyHeldId)).toBe(false);
    expect(
      RING_GATE_DROP_POOL.some(
        (id) => RING_1_ELIGIBLE.has(id) && !isWithinSlotPool(id, state),
      ),
    ).toBe(true);
  });

  it('AC1 — without a ring set the below-cap draw is unchanged (spawner.next)', () => {
    const state = belowCapState();
    const gated = makeSpawner(20261225);
    const baseline = makeSpawner(20261225);
    const drawn = Array.from({ length: 120 }, () =>
      drawNextDrop(gated, state),
    );
    const expected = Array.from({ length: 120 }, () => baseline.next());
    expect(drawn).toEqual(expected);
  });

  it(
    'AC1 — below the cap, a supplied ring-1 set restricts every seeded draw to ring 1',
    () => {
      const spawner = makeSpawner(20261225);
      const state = belowCapState();
      const drawn = Array.from({ length: 800 }, () =>
        ringAwareDrawNextDrop(spawner, state, undefined, RING_1_ELIGIBLE),
      );
      const outOfRing = drawn.filter(
        (id) => !RING_1_ELIGIBLE.has(id as DropId),
      );
      expect(
        outOfRing,
        `out-of-ring draws: ${[...new Set(outOfRing)].join(', ')}`,
      ).toEqual([]);
    },
  );

  it(
    'AC1 — at the six-slot cap the draw is restricted to ring 1 ∩ slot-eligible',
    () => {
      const { state } = fullCapStateWithRing2Held();
      const spawner = makeSpawner(20261225);
      const allowedRing1Slot = new Set(
        RING_GATE_DROP_POOL.filter(
          (id) => RING_1_ELIGIBLE.has(id) && isWithinSlotPool(id, state),
        ),
      );
      const drawn = Array.from({ length: 800 }, () =>
        ringAwareDrawNextDrop(spawner, state, undefined, RING_1_ELIGIBLE),
      );
      const invalid = drawn.filter((id) => !allowedRing1Slot.has(id as DropId));
      expect(
        invalid,
        `non-(ring ∩ slot) draws: ${[...new Set(invalid)].join(', ')}`,
      ).toEqual([]);
    },
  );

  it(
    'AC1 — a cycle source with a ring-1 set skips ineligible ids below the cap',
    () => {
      const state = belowCapState();
      const spawner = makeCycleSpawner(RING_GATE_DROP_POOL);
      const drawn = Array.from({ length: RING_GATE_DROP_POOL.length }, () =>
        ringAwareDrawNextDrop(spawner, state, undefined, RING_1_ELIGIBLE),
      );
      for (const id of drawn) {
        expect(
          RING_1_ELIGIBLE.has(id as DropId),
          `${id} is not ring-1 eligible`,
        ).toBe(true);
      }
    },
  );

  it('AC2 — below the cap the effective filter is the ring set, never null', () => {
    const spawner = makeSpawner(20261225);
    ringAwareDrawNextDrop(spawner, belowCapState(), undefined, RING_1_ELIGIBLE);
    const filter = eligibleFilterOf(spawner);
    expect(filter).not.toBeNull();
    expect([...(filter ?? [])].sort()).toEqual([...RING_1_ELIGIBLE].sort());
  });

  it('AC2/AC6 — at the six-slot cap the effective filter is ring 1 ∩ slot-eligible', () => {
    const { state } = fullCapStateWithRing2Held();
    const expected = new Set(
      RING_GATE_DROP_POOL.filter(
        (id) => RING_1_ELIGIBLE.has(id) && isWithinSlotPool(id, state),
      ),
    );
    expect(expected.size).toBeGreaterThan(0);
    const spawner = makeSpawner(20261225);
    ringAwareDrawNextDrop(spawner, state, undefined, RING_1_ELIGIBLE);
    const filter = eligibleFilterOf(spawner);
    expect(filter).not.toBeNull();
    expect([...(filter ?? [])].sort()).toEqual([...expected].sort());
    for (const id of filter ?? []) {
      expect(RING_1_ELIGIBLE.has(id)).toBe(true);
      expect(isWithinSlotPool(id, state)).toBe(true);
    }
  });

  it('AC2 — without a ring set the below-cap filter is cleared to null', () => {
    const spawner = makeSpawner(20261225);
    ringAwareDrawNextDrop(spawner, belowCapState());
    expect(eligibleFilterOf(spawner)).toBeNull();
  });

  it('AC2 — a cycle source carrying only ring-2-only ids degrades to a ring-1 id', () => {
    const state = belowCapState();
    const spawner = makeCycleSpawner(RING_2_ONLY_IDS);
    const drawn = ringAwareDrawNextDrop(
      spawner,
      state,
      undefined,
      RING_1_ELIGIBLE,
    );
    expect(RING_1_ELIGIBLE.has(drawn as DropId)).toBe(true);
    expect(RING_2_ONLY_IDS).not.toContain(drawn);
  });

  it('AC2 — a weighted source with no ring overlap degrades to a ring-1 id', () => {
    const state = belowCapState();
    const spawner = new WeightedRandomSpawner<DropId>(
      [...RING_2_ONLY_IDS],
      seededRng(20261225),
    );
    const drawn = ringAwareDrawNextDrop(
      spawner,
      state,
      undefined,
      RING_1_ELIGIBLE,
    );
    expect(RING_1_ELIGIBLE.has(drawn)).toBe(true);
    expect(RING_2_ONLY_IDS).not.toContain(drawn);
  });

  it('AC5 — an empty ring set never empties the pool (ignored as no filter)', () => {
    const state = belowCapState();
    const gated = makeSpawner(20261225);
    const baseline = makeSpawner(20261225);
    const drawn = Array.from({ length: 60 }, () =>
      ringAwareDrawNextDrop(gated, state, undefined, new Set<DropId>()),
    );
    const expected = Array.from({ length: 60 }, () => baseline.next());
    expect(drawn).toEqual(expected);
  });
});
