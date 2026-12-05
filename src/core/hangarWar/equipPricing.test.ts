/**
 * Per-sortie weapon equip pricing contract
 * (parent AH-0MX6S3ZQ1009CRMS, child AH-0MX7OU0OA002NAGQ).
 *
 * A weapon **plan** is bought once and kept forever; building/fitting the
 * weapon for a sortie is the separate, repeatable **equip** action. These tests
 * pin the rule the hangar screen and the gym consume:
 *
 * 1. equipping charges **50% (floored)** of the plan's mineral price, never
 *    cores;
 * 2. it is refused when the plan is unowned or the fleet is short of minerals,
 *    with the exact shortfall;
 * 3. a win or loss spends the build but never the plan or its level, so the
 *    same plan re-fits at the same price every sortie;
 * 4. a free plan equips for free and unequipping refunds nothing.
 */

import { describe, expect, it } from 'vitest';

import {
  canEquipWeapon,
  consumeDeployedShip,
  equipPrice,
  equipWeapon,
  findHangarEntry,
  ownsPlan,
  unequipWeapon,
} from './hangarEconomy';
import { createDefaultPayload } from './hangarWarStore';
import type { HangarEntry } from '../../data/hangarCatalogue';
import type { HangarState } from './types';

const CONTEXT = { ringIndex: 1 };

/**
 * A deterministic base hangar: the legacy `spread` starter is owned and
 * recorded, and the sortie loadout starts empty so each test controls what is
 * fitted (independent of the per-war randomised-starter draw).
 */
function baseHangar(): HangarState {
  const hangar = createDefaultPayload(0).hangar;
  hangar.unlockedWeapons = ['spread'];
  hangar.starterWeaponId = 'spread';
  hangar.activeLoadout = { startingWeapons: [], modifiers: [] };
  hangar.ownedPlans = undefined;
  return hangar;
}

/** A hangar that owns the `wave_laser` plan and has plenty of minerals. */
function planHangar(minerals = 1_000, cores = 0): HangarState {
  const hangar = baseHangar();
  hangar.bankedMinerals = minerals;
  hangar.bankedCores = cores;
  hangar.ownedPlans = { weapons: ['wave_laser'], powerUps: [] };
  return hangar;
}

function weapon(id: string): HangarEntry {
  const entry = findHangarEntry(id);
  if (entry === null) throw new Error(`no catalogue entry for ${id}`);
  return entry;
}

describe('equipPrice — 50% floored, minerals only (AC3)', () => {
  it('prices a weapon at half its plan mineral price with no cores', () => {
    // wave_laser's authored plan price is 120 minerals + 1 core.
    expect(weapon('wave_laser').price).toEqual({ minerals: 120, cores: 1 });
    expect(equipPrice(weapon('wave_laser'))).toEqual({ minerals: 60, cores: 0 });
  });

  it('floors an odd plan price', () => {
    const odd: HangarEntry = {
      ...(weapon('wave_laser') as Extract<HangarEntry, { kind: 'weapon' }>),
      price: { minerals: 121, cores: 9 },
    };
    expect(equipPrice(odd)).toEqual({ minerals: 60, cores: 0 });
  });

  it('prices the free starter plan at zero', () => {
    expect(equipPrice(weapon('spread'))).toEqual({ minerals: 0, cores: 0 });
  });

  it('has no price for a non-weapon entry', () => {
    const hull = findHangarEntry('hull-1')!;
    expect(equipPrice(hull)).toEqual({ minerals: 0, cores: 0 });
  });
});

describe('equipWeapon — build and fit for one sortie (AC3)', () => {
  it('spends half the plan price and fits the weapon, keeping the plan', () => {
    const before = planHangar(1_000);
    const result = equipWeapon(before, weapon('wave_laser'), CONTEXT);

    expect(result.ok).toBe(true);
    expect(result.reason).toBeNull();
    expect(result.spent).toEqual({ minerals: 60, cores: 0 });
    expect(result.hangar.bankedMinerals).toBe(940);
    expect(result.hangar.unlockedWeapons).toContain('wave_laser');
    expect(result.hangar.activeLoadout.startingWeapons).toContain('wave_laser');
    // The plan is untouched and the input is never mutated.
    expect(ownsPlan(result.hangar, 'wave_laser')).toBe(true);
    expect(before.activeLoadout.startingWeapons).not.toContain('wave_laser');
  });

  it('refuses a weapon whose plan is unowned', () => {
    const hangar = baseHangar();
    hangar.bankedMinerals = 1_000;

    expect(canEquipWeapon(hangar, weapon('wave_laser'), CONTEXT)).toMatchObject({
      ok: false,
      reason: 'unowned',
    });
    const result = equipWeapon(hangar, weapon('wave_laser'), CONTEXT);
    expect(result.ok).toBe(false);
    expect(result.spent).toEqual({ minerals: 0, cores: 0 });
  });

  it('refuses an unaffordable equip and reports the exact shortfall', () => {
    const hangar = planHangar(10);

    expect(canEquipWeapon(hangar, weapon('wave_laser'), CONTEXT)).toMatchObject({
      ok: false,
      reason: 'unaffordable',
      price: { minerals: 60, cores: 0 },
      shortfall: { minerals: 50, cores: 0 },
    });
    const result = equipWeapon(hangar, weapon('wave_laser'), CONTEXT);
    expect(result.ok).toBe(false);
    expect(result.hangar.bankedMinerals).toBe(10);
    expect(result.hangar.activeLoadout.startingWeapons).not.toContain('wave_laser');
  });

  it('refuses to fit an already-fitted weapon again', () => {
    const first = equipWeapon(planHangar(1_000), weapon('wave_laser'), CONTEXT);
    const second = equipWeapon(first.hangar, weapon('wave_laser'), CONTEXT);
    expect(second.ok).toBe(false);
    expect(second.reason).toBe('already-fitted');
    expect(second.hangar.bankedMinerals).toBe(first.hangar.bankedMinerals);
  });

  it('fits the free starter weapon for free', () => {
    const hangar = baseHangar();
    hangar.bankedMinerals = 0;
    const result = equipWeapon(hangar, weapon('spread'), CONTEXT);
    expect(result.ok).toBe(true);
    expect(result.spent).toEqual({ minerals: 0, cores: 0 });
    expect(result.hangar.activeLoadout.startingWeapons).toContain('spread');
  });
});

describe('equip survives a sortie and re-fits at the same price (AC3)', () => {
  function fitted(): HangarState {
    const result = equipWeapon(planHangar(1_000), weapon('wave_laser'), CONTEXT);
    expect(result.ok).toBe(true);
    return result.hangar;
  }

  it('a win spends the build but keeps the plan, allowing a same-price re-fit', () => {
    const fittedHangar = fitted();
    const afterWin = consumeDeployedShip(fittedHangar, {
      hullId: 'hull-1',
      startingWeapons: ['wave_laser'],
      modifiers: [],
    });

    expect(afterWin.unlockedWeapons).not.toContain('wave_laser');
    expect(ownsPlan(afterWin, 'wave_laser')).toBe(true);

    const refit = equipWeapon(afterWin, weapon('wave_laser'), CONTEXT);
    expect(refit.ok).toBe(true);
    expect(refit.spent).toEqual({ minerals: 60, cores: 0 });
  });

  it('a loss spends the build but keeps the plan, allowing a same-price re-fit', () => {
    const fittedHangar = fitted();
    const afterLoss = consumeDeployedShip(fittedHangar, {
      hullId: 'hull-1',
      startingWeapons: ['wave_laser'],
      modifiers: [],
    });

    expect(afterLoss.unlockedWeapons).not.toContain('wave_laser');
    // The retained plan (and any level row) survives the loss.
    expect(ownsPlan(afterLoss, 'wave_laser')).toBe(true);
    const refit = equipWeapon(afterLoss, weapon('wave_laser'), CONTEXT);
    expect(refit.ok).toBe(true);
    expect(refit.spent).toEqual({ minerals: 60, cores: 0 });
  });
});

describe('unequipWeapon refunds nothing (AC3)', () => {
  it('removes the fitted build without returning minerals or the plan', () => {
    const fittedHangar = equipWeapon(
      planHangar(1_000),
      weapon('wave_laser'),
      CONTEXT,
    ).hangar;
    const unequipped = unequipWeapon(fittedHangar, 'wave_laser');

    expect(unequipped.activeLoadout.startingWeapons).not.toContain('wave_laser');
    expect(unequipped.unlockedWeapons).not.toContain('wave_laser');
    expect(unequipped.bankedMinerals).toBe(fittedHangar.bankedMinerals);
    expect(ownsPlan(unequipped, 'wave_laser')).toBe(true);
  });
});
