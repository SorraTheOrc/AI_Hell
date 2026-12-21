/**
 * Acceptance contract — upgrading a weapon in the hangar auto-fits it
 * (AH-0MXTN19QE0043XF4).
 *
 * Intake answers were not recorded, so the recommended options are pinned:
 * - Q1 (a): an upgraded weapon that is not fitted joins the active starting
 *   loadout at no extra charge (no 50 % equip price), mirroring the plan-
 *   purchase auto-equip;
 * - Q2 (a): when the shared six-slot trim would discard the upgraded weapon,
 *   the auto-fit is skipped and the upgrade itself still succeeds;
 * - Q3: weapons only — power-up upgrades change no loadout state.
 *
 * The pure `buyUpgrade` default stays ownership/level-only (A5/A6), while the
 * hangar-screen seam (`upgradeHangarKind`) opts in, exactly as
 * `purchaseHangarEntry` opts in to `equipOnPurchase`.
 */

import { describe, expect, it } from 'vitest';

import { GENERATED_RING_DEFINITIONS,
  GENERATED_RINGS_SEED,
} from '../../core/hangarWar/__fixtures__/generatedRings';
import { createRingState } from '../../core/hangarWar/hexRing';
import {
  MAX_PERMANENT_LEVEL,
  buyUpgrade,
  costToUpgrade,
  hangarPermanentLevels,
  resolveActiveLoadout,
} from '../../core/hangarWar/hangarEconomy';
import { createDefaultPayload } from '../../core/hangarWar/hangarWarStore';
import type { HangarWarPayload } from '../../core/hangarWar/types';
import { buildHangarScreenModel, upgradeHangarKind } from './hangarScreen';

/** A funded ring-1 war with `planId`'s weapon plan owned but not fitted. */
function unfittedWeaponWar(planId: string): HangarWarPayload {
  const payload: HangarWarPayload = {
    ...createDefaultPayload(GENERATED_RINGS_SEED),
    ring: createRingState(1, GENERATED_RING_DEFINITIONS),
  };
  payload.hangar.bankedMinerals = 1_000;
  payload.hangar.bankedCores = 10;
  payload.hangar.unlockedWeapons = [];
  payload.hangar.ownedPlans = { weapons: [planId], powerUps: [] };
  payload.hangar.activeLoadout = { startingWeapons: [], modifiers: [] };
  return payload;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

describe('hangar weapon upgrade auto-equips the weapon (AH-0MXTN19QE0043XF4)', () => {
  it('fits an upgraded unfitted weapon for free and raises its level', () => {
    const payload = unfittedWeaponWar('wave_laser');
    const beforeMinerals = payload.hangar.bankedMinerals;
    const beforeCores = payload.hangar.bankedCores;
    const expectedPrice = costToUpgrade(
      payload.hangar,
      'wave_laser',
      hangarPermanentLevels(payload.hangar),
      { ringIndex: 1 },
    ).price;

    const result = upgradeHangarKind(payload, 'wave_laser');

    expect(result.ok).toBe(true);
    expect(result.reason).toBeNull();
    // Only the upgrade price is spent — no extra 50 % equip charge, no cores.
    expect(result.spent).toEqual(expectedPrice);
    expect(result.spent.cores).toBe(0);
    expect(result.payload.hangar.bankedMinerals).toBe(
      beforeMinerals - expectedPrice.minerals,
    );
    expect(result.payload.hangar.bankedCores).toBe(beforeCores);
    // The level rose by exactly one step.
    expect(result.payload.hangar.weaponLevels).toEqual([
      { id: 'wave_laser', level: 2 },
    ]);
    // The weapon is fitted and owned as a free build, so the deployment flies it.
    expect(result.payload.hangar.activeLoadout.startingWeapons).toEqual([
      'wave_laser',
    ]);
    expect(result.payload.hangar.unlockedWeapons).toContain('wave_laser');
    expect(resolveActiveLoadout(result.payload.hangar).startingWeapons).toEqual([
      'wave_laser',
    ]);
    const model = buildHangarScreenModel(result.payload);
    expect(
      model.weaponOptions.find((row) => row.id === 'wave_laser')?.equipped,
    ).toBe(true);
  });

  it('leaves an already-fitted weapon in place without duplicating it', () => {
    const payload = unfittedWeaponWar('spread');
    payload.hangar.unlockedWeapons = ['spread'];
    payload.hangar.activeLoadout.startingWeapons = ['spread'];

    const result = upgradeHangarKind(payload, 'spread');

    expect(result.ok).toBe(true);
    expect(result.payload.hangar.activeLoadout.startingWeapons).toEqual([
      'spread',
    ]);
    expect(result.payload.hangar.weaponLevels).toEqual([
      { id: 'spread', level: 2 },
    ]);
  });

  it('skips the auto-fit at the six-slot cap while the upgrade still succeeds', () => {
    const fitted = [
      'spread',
      'wave_laser',
      'ricochet',
      'cluster',
      'dual',
      'rear_guard',
    ];
    const payload = unfittedWeaponWar('rapid');
    payload.hangar.unlockedWeapons = [...fitted];
    payload.hangar.activeLoadout.startingWeapons = [...fitted];

    const result = upgradeHangarKind(payload, 'rapid');

    expect(result.ok).toBe(true);
    expect(result.payload.hangar.weaponLevels).toEqual([
      { id: 'rapid', level: 2 },
    ]);
    // The trim would discard `rapid`, so the loadout is untouched.
    expect(result.payload.hangar.activeLoadout.startingWeapons).toEqual(fitted);
    expect(result.payload.hangar.unlockedWeapons).not.toContain('rapid');
  });

  it('leaves weapon loadout state unchanged when a power-up is upgraded', () => {
    const payload = unfittedWeaponWar('wave_laser');
    payload.hangar.unlockedPowerUps = ['bomb'];
    payload.hangar.powerUpLevels = [{ id: 'bomb', level: 1 }];
    const before = clone(payload.hangar);

    const result = upgradeHangarKind(payload, 'bomb');

    expect(result.ok).toBe(true);
    expect(result.payload.hangar.powerUpLevels).toEqual([
      { id: 'bomb', level: 2 },
    ]);
    expect(result.payload.hangar.activeLoadout).toEqual(before.activeLoadout);
    expect(result.payload.hangar.unlockedWeapons).toEqual(
      before.unlockedWeapons,
    );
    expect(result.payload.hangar.unlockedPowerUps).toEqual(
      before.unlockedPowerUps,
    );
  });

  it('keeps the pure buyUpgrade default ownership/level-only (A5/A6)', () => {
    const payload = unfittedWeaponWar('wave_laser');
    const before = clone(payload.hangar);

    const result = buyUpgrade(
      payload.hangar,
      'wave_laser',
      hangarPermanentLevels(payload.hangar),
      { ringIndex: 1 },
    );

    expect(result.ok).toBe(true);
    expect(result.levels.weapons).toEqual([{ id: 'wave_laser', level: 2 }]);
    expect(result.hangar.activeLoadout).toEqual(before.activeLoadout);
    expect(result.hangar.unlockedWeapons).toEqual(before.unlockedWeapons);
  });

  it('changes neither level nor loadout on a refused upgrade', () => {
    const unaffordable = unfittedWeaponWar('wave_laser');
    unaffordable.hangar.bankedMinerals = 0;
    unaffordable.hangar.bankedCores = 0;
    const beforeUnaffordable = clone(unaffordable);
    const broke = upgradeHangarKind(unaffordable, 'wave_laser');
    expect(broke.ok).toBe(false);
    expect(broke.reason).toBe('unaffordable');
    expect(broke.payload).toEqual(beforeUnaffordable);

    const capped = unfittedWeaponWar('wave_laser');
    capped.hangar.weaponLevels = [
      { id: 'wave_laser', level: MAX_PERMANENT_LEVEL },
    ];
    const beforeCapped = clone(capped);
    const atCap = upgradeHangarKind(capped, 'wave_laser');
    expect(atCap.ok).toBe(false);
    expect(atCap.reason).toBe('capped');
    expect(atCap.payload).toEqual(beforeCapped);

    const unowned = unfittedWeaponWar('wave_laser');
    unowned.hangar.ownedPlans = { weapons: [], powerUps: [] };
    const beforeUnowned = clone(unowned);
    const refused = upgradeHangarKind(unowned, 'wave_laser');
    expect(refused.ok).toBe(false);
    expect(refused.reason).toBe('unowned');
    expect(refused.payload).toEqual(beforeUnowned);
  });
});
