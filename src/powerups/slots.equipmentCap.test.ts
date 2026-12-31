/**
 * The bay equipment cap threaded through the shared slot model
 * (AH-0MY7ZD3S5007H4HE, parent AH-0MWEUSVJ1007EXJY).
 *
 * ## The rule under test
 *
 * A hull's authored upgrade bays raise the run's equipment capacity above the
 * documented base ({@link POWER_UP_SLOT_CAP} = 6) up to the ceiling
 * ({@link MAX_EQUIPMENT_SLOTS} = 8). The cap is a **parameter** of the one
 * shared slot model — `resolveSlotState`, `resolvePlayerSlotState`,
 * `slotSnapshotForPlayer` and `capDropIdsToSlotPool` all take it with the base
 * as the default, and every gate predicate reads `state.cap` instead of the
 * constant, so the rule exists exactly once (risk R1 mitigation) and the game
 * and every gym agree (gym↔game parity, AH-0MUGZDTFX004RBD1).
 *
 * The suite pins, for the base cap **and** the raised caps (7 and the ceiling
 * 8, including the ceiling case):
 *
 * - the state carries the cap and `free`/`isFull` agree with it;
 * - the four entry points thread the cap, defaulting to the base;
 * - the drop draw (`drawNextDrop`) and the collection gate
 *   (`isWithinSlotPool`/`eligibleDropIds`) admit the extra kind at a raised
 *   cap and gate it at the base;
 * - the hold-full choice (`buildChoiceCandidates`) offers the extra kind at a
 *   raised cap and gates it at the base.
 *
 * @module powerups/slots.equipmentCap.test
 */

import { describe, expect, it } from 'vitest';

import { MAX_EQUIPMENT_SLOTS, POWER_UP_SLOT_CAP } from '../core/constants';
import type { PowerUpId } from './types';
import type { WeaponId } from '../utils/weapons';
import {
  capDropIdsToSlotPool,
  eligibleDropIds,
  eligibleForSlotPool,
  filterOptionsWithinSlotPool,
  isWithinSlotPool,
  resolvePlayerSlotState,
  resolveSlotState,
  slotSnapshotForPlayer,
} from './slots';
import { buildChoiceCandidates, CHOICE_POOL } from './choice';
import { drawNextDrop } from '../scenes/core/dropLayer';
import { buildDefaultDropSpawner } from '../scenes/core/dropLayer';
import { DEFAULT_RULES } from '../core/rules';
import { WeightedRandomSpawner } from './spawner';
import type { DropId } from './types';

type PowerUpLevels = Array<{ id: PowerUpId; level: number }>;
type WeaponLevels = Array<{ id: WeaponId; level: number }>;

const ownedPowerUps = (...ids: PowerUpId[]): PowerUpLevels =>
  ids.map((id) => ({ id, level: 1 }));
const ownedWeapons = (...ids: WeaponId[]): WeaponLevels =>
  ids.map((id) => ({ id, level: 1 }));

/**
 * Six permanently held counted kinds at the base cap — a full pool. The
 * seventh kind (`nova`) is the one a bay hull may still take; the eighth
 * (`mortar`) is the kind even a maxed hull (ceiling 8) still has to choose.
 */
const BASE_FULL_POWER_UPS = ownedPowerUps(
  'shield',
  'bomb',
  'speed_boost',
  'phase_shift',
);
const BASE_FULL_WEAPONS = ownedWeapons('spread', 'dual');

/**
 * Seven permanently held counted kinds — a full pool at the raised cap of 7.
 * The seventh kind (`nova`) is held, so the gate predicates see a pool that is
 * full **at the raised cap** while still holding a kind the base cap would
 * have trimmed.
 */
const RAISED_FULL_POWER_UPS: PowerUpLevels = [
  ...BASE_FULL_POWER_UPS,
  { id: 'nova' as PowerUpId, level: 1 },
];

// ── The state carries the cap ───────────────────────────────────────

describe('PowerUpSlotState carries the deployed cap (AH-0MY7ZD3S5007H4HE)', () => {
  it('defaults to the base cap and reports free/isFull against it', () => {
    const state = resolveSlotState(BASE_FULL_POWER_UPS, BASE_FULL_WEAPONS);

    expect(state.cap).toBe(POWER_UP_SLOT_CAP);
    expect(state.used).toBe(6);
    expect(state.free).toBe(0);
    expect(state.isFull).toBe(true);
  });

  it('reports free and isFull against a raised cap', () => {
    const state = resolveSlotState(BASE_FULL_POWER_UPS, BASE_FULL_WEAPONS, [], [], 7);

    expect(state.cap).toBe(7);
    expect(state.used).toBe(6);
    expect(state.free).toBe(1);
    expect(state.isFull).toBe(false);

    // One more held kind fills the raised pool.
    const full = resolveSlotState(
      [...BASE_FULL_POWER_UPS, { id: 'nova' as PowerUpId, level: 1 }],
      BASE_FULL_WEAPONS,
      [],
      [],
      7,
    );
    expect(full.used).toBe(7);
    expect(full.free).toBe(0);
    expect(full.isFull).toBe(true);
  });

  it('reports the ceiling cap (8) without ever going negative', () => {
    const state = resolveSlotState([], [], [], [], MAX_EQUIPMENT_SLOTS);

    expect(state.cap).toBe(MAX_EQUIPMENT_SLOTS);
    expect(state.used).toBe(0);
    expect(state.free).toBe(MAX_EQUIPMENT_SLOTS);
    expect(state.isFull).toBe(false);
  });

  it('clamps a below-base cap up to the base (the cap can never shrink a run)', () => {
    const state = resolveSlotState(BASE_FULL_POWER_UPS, BASE_FULL_WEAPONS, [], [], 3);

    expect(state.cap).toBe(POWER_UP_SLOT_CAP);
    expect(state.isFull).toBe(true);
  });
});

// ── The entry points thread the cap ─────────────────────────────────

describe('the slot entry points take the cap with the base default', () => {
  it('resolvePlayerSlotState threads the cap through the player view', () => {
    const player = {
      getPowerUpLevels: () => BASE_FULL_POWER_UPS,
      getWeaponLevels: () => BASE_FULL_WEAPONS,
      getTempPowerUpIds: () => [],
      getTempWeaponIds: () => [],
    };

    expect(resolvePlayerSlotState(player).cap).toBe(POWER_UP_SLOT_CAP);
    expect(resolvePlayerSlotState(player, 7).cap).toBe(7);
    expect(resolvePlayerSlotState(player, MAX_EQUIPMENT_SLOTS).cap).toBe(
      MAX_EQUIPMENT_SLOTS,
    );
  });

  it('slotSnapshotForPlayer carries the cap on the snapshot', () => {
    const player = {
      getPowerUpLevels: () => BASE_FULL_POWER_UPS,
      getWeaponLevels: () => BASE_FULL_WEAPONS,
    };

    expect(slotSnapshotForPlayer(player).cap).toBe(POWER_UP_SLOT_CAP);
    expect(slotSnapshotForPlayer(player, 8).cap).toBe(MAX_EQUIPMENT_SLOTS);
    expect(slotSnapshotForPlayer(null).cap).toBe(POWER_UP_SLOT_CAP);
  });

  it('capDropIdsToSlotPool trims to the supplied cap', () => {
    const ids = [
      'shield',
      'bomb',
      'speed_boost',
      'phase_shift',
      'spread',
      'dual',
      'nova',
      'mortar',
    ] as const;

    // Base: the seventh and eighth kinds are trimmed.
    expect(capDropIdsToSlotPool(ids)).toHaveLength(POWER_UP_SLOT_CAP);
    expect(capDropIdsToSlotPool(ids, POWER_UP_SLOT_CAP)).toHaveLength(6);
    // Raised: the seventh kind is admitted, the eighth still trimmed.
    const at7 = capDropIdsToSlotPool(ids, 7);
    expect(at7).toHaveLength(7);
    expect(at7).toContain('nova');
    expect(at7).not.toContain('mortar');
    // Ceiling: every kind fits.
    expect(capDropIdsToSlotPool(ids, MAX_EQUIPMENT_SLOTS)).toHaveLength(8);
  });
});

// ── The gate predicates read state.cap ──────────────────────────────

describe('the gate predicates read the state cap, not the constant', () => {
  /** Six held kinds (full at the base) and seven (full at the raised cap). */
  const baseFull = resolveSlotState(BASE_FULL_POWER_UPS, BASE_FULL_WEAPONS);
  const raised = resolveSlotState(
    RAISED_FULL_POWER_UPS,
    BASE_FULL_WEAPONS,
    [],
    [],
    7,
  );

  it('isWithinSlotPool gates the seventh kind at the base and admits it raised', () => {
    // Collection gate (Q5b): at the base a non-held kind is not collectable.
    expect(isWithinSlotPool('nova' as DropId, baseFull)).toBe(false);
    expect(isWithinSlotPool('spread' as DropId, baseFull)).toBe(true);
    // A raised cap keeps the seventh kind collectable.
    expect(isWithinSlotPool('nova' as DropId, raised)).toBe(true);
    // …and the eighth kind stays gated even at the raised cap.
    expect(isWithinSlotPool('mortar' as DropId, raised)).toBe(false);
  });

  it('eligibleDropIds admits the extra kind only at a raised cap', () => {
    expect(eligibleDropIds(baseFull).has('nova' as DropId)).toBe(false);
    expect(eligibleDropIds(raised).has('nova' as DropId)).toBe(true);
    expect(eligibleDropIds(raised).has('mortar' as DropId)).toBe(false);
  });

  it('at the ceiling cap (8) the eighth kind is collectable', () => {
    // Ceiling case: seven held kinds at the ceiling leave the eighth slot
    // open, so the kind cap 7 gates (`mortar`) is collectable.
    const ceiling = resolveSlotState(
      RAISED_FULL_POWER_UPS,
      BASE_FULL_WEAPONS,
      [],
      [],
      MAX_EQUIPMENT_SLOTS,
    );
    expect(ceiling.cap).toBe(MAX_EQUIPMENT_SLOTS);
    expect(ceiling.used).toBe(7);
    expect(ceiling.isFull).toBe(false);
    expect(isWithinSlotPool('mortar' as DropId, ceiling)).toBe(true);
    expect(eligibleForSlotPool(['mortar'] as DropId[], ceiling)).toEqual([
      'mortar',
    ]);

    // Filled to the ceiling (eight held kinds), an unheld kind is gated again.
    const ceilingFull = resolveSlotState(
      [...RAISED_FULL_POWER_UPS, { id: 'mortar' as PowerUpId, level: 1 }],
      BASE_FULL_WEAPONS,
      [],
      [],
      MAX_EQUIPMENT_SLOTS,
    );
    expect(ceilingFull.used).toBe(MAX_EQUIPMENT_SLOTS);
    expect(ceilingFull.isFull).toBe(true);
    expect(isWithinSlotPool('mortar' as DropId, ceilingFull)).toBe(true);
    expect(isWithinSlotPool('magnet' as DropId, ceilingFull)).toBe(false);
  });

  it('eligibleForSlotPool and filterOptionsWithinSlotPool follow state.cap', () => {
    const ids = ['nova', 'spread'] as DropId[];
    expect(eligibleForSlotPool(ids, baseFull)).toEqual(['spread']);
    expect(eligibleForSlotPool(ids, raised)).toEqual(['nova', 'spread']);

    const options = [{ id: 'nova' as DropId }, { id: 'spread' as DropId }];
    expect(filterOptionsWithinSlotPool(options, baseFull)).toEqual([
      { id: 'spread' },
    ]);
    expect(filterOptionsWithinSlotPool(options, raised)).toEqual(options);
  });
});

// ── The drop draw honours the raised cap ────────────────────────────

/** Deterministic LCG (Numerical Recipes constants) returning values in [0, 1). */
function makeSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function buildWeightedSpawner(seed: number): WeightedRandomSpawner<DropId> {
  return buildDefaultDropSpawner(
    DEFAULT_RULES.powerUpWeights,
    DEFAULT_RULES.weaponWeights,
    makeSeededRng(seed),
  ) as WeightedRandomSpawner<DropId>;
}

describe('the shared drop draw honours the deployed cap', () => {
  const baseFull = resolveSlotState(BASE_FULL_POWER_UPS, BASE_FULL_WEAPONS);
  const raised = resolveSlotState(
    RAISED_FULL_POWER_UPS,
    BASE_FULL_WEAPONS,
    [],
    [],
    7,
  );
  const ceiling = resolveSlotState(
    BASE_FULL_POWER_UPS,
    BASE_FULL_WEAPONS,
    [],
    [],
    MAX_EQUIPMENT_SLOTS,
  );

  it('at the base cap a full pool never draws a new kind', () => {
    const spawner = buildWeightedSpawner(4242);
    const drawn = new Set<DropId>();
    for (let i = 0; i < 200; i += 1) drawn.add(drawNextDrop(spawner, baseFull));

    expect(drawn.has('nova' as DropId)).toBe(false);
    expect(drawn.size).toBeGreaterThan(0);
  });

  it('at a raised cap the held seventh kind stays drawable and the eighth is gated', () => {
    const spawner = buildWeightedSpawner(4242);
    const drawn = new Set<DropId>();
    for (let i = 0; i < 200; i += 1) drawn.add(drawNextDrop(spawner, raised));

    expect(drawn.has('nova' as DropId), 'cap 7 admits the seventh kind').toBe(
      true,
    );
    expect(drawn.has('mortar' as DropId), 'cap 7 still gates the eighth').toBe(
      false,
    );
  });

  it('at the ceiling cap both extra kinds are drawable', () => {
    const spawner = buildWeightedSpawner(4242);
    const drawn = new Set<DropId>();
    for (let i = 0; i < 400; i += 1)
      drawn.add(drawNextDrop(spawner, ceiling));

    expect(drawn.has('nova' as DropId)).toBe(true);
    expect(drawn.has('mortar' as DropId)).toBe(true);
  });
});

// ── The hold-full choice honours the raised cap ─────────────────────

describe('the hold-full choice honours the deployed cap', () => {
  /** The held kinds plus the temporary stack the gate reads as occupancy. */
  const context = (
    cap?: number,
    powerUps: PowerUpLevels = BASE_FULL_POWER_UPS,
  ) => ({
    powerUpLevels: powerUps,
    weaponLevels: BASE_FULL_WEAPONS,
    tempPowerUpIds: [] as PowerUpId[],
    tempWeaponIds: [] as WeaponId[],
    ...(cap === undefined ? {} : { cap }),
  });

  const baseIds = (
    cap?: number,
    powerUps?: PowerUpLevels,
  ): DropId[] =>
    buildChoiceCandidates(CHOICE_POOL, context(cap, powerUps)).map(
      (option) => option.id,
    );

  it('at the base cap the seventh kind is not offered when full', () => {
    const ids = baseIds();
    expect(ids).not.toContain('nova');
    expect(ids).not.toContain('mortar');
  });

  it('at a raised cap the seventh kind is offered and the eighth is not', () => {
    // Seven held kinds at cap 7: the pool is full at the raised cap, so the
    // held seventh kind stays offered and the eighth stays gated.
    const raisedIds = baseIds(7, RAISED_FULL_POWER_UPS);
    expect(raisedIds).toContain('nova');
    expect(raisedIds).not.toContain('mortar');
  });

  it('at the ceiling cap both extra kinds are offered', () => {
    const ceilingIds = baseIds(MAX_EQUIPMENT_SLOTS);
    expect(ceilingIds).toContain('nova');
    expect(ceilingIds).toContain('mortar');
  });
});