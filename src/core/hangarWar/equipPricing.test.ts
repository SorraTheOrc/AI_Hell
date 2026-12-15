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
 * 4. unequipping **scraps** the build and credits exactly the price actually
 *    paid for it — the 50 % equip price for an explicitly built weapon, `0`
 *    for a plan-included/hex-granted build — so an equip→unequip round trip
 *    never returns more than it cost (AH-0MXB2CA2A000E82Q, parent
 *    AH-0MXB0G6V4002V0Z4 AC4). No weapon is free by price any more: `spread`
 *    is a normal plan since AH-0MXBCFMZE008TDVZ.
 */

import { describe, expect, it } from 'vitest';

import {
  buy,
  canEquipWeapon,
  consumeDeployedShip,
  equipPrice,
  equipWeapon,
  findHangarEntry,
  ownsPlan,
  paidBuildMinerals,
  unequipWeapon,
} from './hangarEconomy';
import {
  createDefaultPayload,
  loadHangarWarPayload,
  saveHangarWarPayload,
} from './hangarWarStore';
import { createInMemoryHangarWarStorage } from './storage';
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

  it('prices the legacy spread weapon at 50 % of its plan price', () => {
    // The former free starter is an ordinary 100/1 plan (AH-0MXBCFMZE008TDVZ).
    expect(weapon('spread').price).toEqual({ minerals: 100, cores: 1 });
    expect(equipPrice(weapon('spread'))).toEqual({ minerals: 50, cores: 0 });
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

  it('fits a legacy-owned spread build at the shared 50 % price', () => {
    // `baseHangar` owns spread through its owned set (a migrated legacy save),
    // so the fit is a normal per-sortie build at half the plan price.
    const hangar = baseHangar();
    hangar.bankedMinerals = 50;
    const result = equipWeapon(hangar, weapon('spread'), CONTEXT);
    expect(result.ok).toBe(true);
    expect(result.spent).toEqual({ minerals: 50, cores: 0 });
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

describe('unequipWeapon scraps the build and refunds the price paid (AC4)', () => {
  function fitted(): HangarState {
    const result = equipWeapon(planHangar(1_000), weapon('wave_laser'), CONTEXT);
    expect(result.ok).toBe(true);
    return result.hangar;
  }

  it('refunds the 50 % equip price of an explicitly built weapon', () => {
    const fittedHangar = fitted();
    expect(fittedHangar.bankedMinerals).toBe(940);
    expect(paidBuildMinerals(fittedHangar, 'wave_laser')).toBe(60);

    const unequipped = unequipWeapon(fittedHangar, 'wave_laser');

    // The build is scrapped from both lists...
    expect(unequipped.activeLoadout.startingWeapons).not.toContain('wave_laser');
    expect(unequipped.unlockedWeapons).not.toContain('wave_laser');
    // ...exactly the 60 minerals paid come back, never more...
    expect(unequipped.bankedMinerals).toBe(1_000);
    // ...and the paid record is gone with the build.
    expect(paidBuildMinerals(unequipped, 'wave_laser')).toBe(0);
    expect(unequipped.paidBuilds ?? []).toHaveLength(0);
    // The plan (and its level) survives, so the weapon is rebuildable.
    expect(ownsPlan(unequipped, 'wave_laser')).toBe(true);
  });

  it('never returns more than the build cost (no money printing)', () => {
    const before = planHangar(1_000);
    const built = equipWeapon(before, weapon('wave_laser'), CONTEXT).hangar;
    const scrapped = unequipWeapon(built, 'wave_laser');

    expect(scrapped.bankedMinerals).toBeLessThanOrEqual(before.bankedMinerals);
    expect(scrapped.bankedMinerals).toBe(before.bankedMinerals);
    // A repeated unequip cannot refund the already-scrapped build again.
    const twice = unequipWeapon(scrapped, 'wave_laser');
    expect(twice.bankedMinerals).toBe(before.bankedMinerals);
  });

  it('refunds 0 for a plan-included first build', () => {
    const hangar = baseHangar();
    hangar.bankedMinerals = 1_000;
    hangar.bankedCores = 10;
    // The plan purchase (the screen opts into equipping) includes and fits the
    // first build, so it never charges the separate 50 % equip price.
    const bought = buy(hangar, weapon('wave_laser'), CONTEXT, {
      equipOnPurchase: true,
    });
    expect(bought.ok).toBe(true);
    expect(bought.hangar.activeLoadout.startingWeapons).toContain('wave_laser');
    expect(bought.spent).toEqual({ minerals: 120, cores: 1 });
    expect(paidBuildMinerals(bought.hangar, 'wave_laser')).toBe(0);

    const unequipped = unequipWeapon(bought.hangar, 'wave_laser');
    expect(unequipped.bankedMinerals).toBe(bought.hangar.bankedMinerals);
    expect(unequipped.unlockedWeapons).not.toContain('wave_laser');
    // The permanent plan survives, so it is rebuildable at the 50 % price.
    expect(ownsPlan(unequipped, 'wave_laser')).toBe(true);
  });

  it('refunds 0 for a hex-granted build', () => {
    const granted = baseHangar();
    granted.bankedMinerals = 500;
    // A grant owns and fits the build without any plan purchase or paid row.
    granted.unlockedWeapons = ['spread', 'wave_laser'];
    granted.activeLoadout = { startingWeapons: ['wave_laser'], modifiers: [] };

    const unequipped = unequipWeapon(granted, 'wave_laser');
    expect(unequipped.bankedMinerals).toBe(500);
    expect(unequipped.unlockedWeapons).not.toContain('wave_laser');
  });

  it('removes only the starter weapon’s loadout slot and refunds 0', () => {
    const hangar = baseHangar();
    hangar.bankedMinerals = 500;
    hangar.activeLoadout = { startingWeapons: ['spread'], modifiers: [] };

    const unequipped = unequipWeapon(hangar, 'spread');
    expect(unequipped.activeLoadout.startingWeapons).not.toContain('spread');
    // The starter is never scrapped and never refunded.
    expect(unequipped.unlockedWeapons).toContain('spread');
    expect(unequipped.bankedMinerals).toBe(500);
  });

  it('keeps the bought permanent level when the build is scrapped', () => {
    const hangar = planHangar(1_000);
    hangar.weaponLevels = [{ id: 'wave_laser', level: 3 }];
    const built = equipWeapon(hangar, weapon('wave_laser'), CONTEXT).hangar;

    const unequipped = unequipWeapon(built, 'wave_laser');
    expect(unequipped.weaponLevels).toEqual([{ id: 'wave_laser', level: 3 }]);
  });

  it('records a fresh paid price when a scrapped build is rebuilt', () => {
    const built = fitted();
    const scrapped = unequipWeapon(built, 'wave_laser');
    const rebuilt = equipWeapon(scrapped, weapon('wave_laser'), CONTEXT).hangar;

    expect(rebuilt.bankedMinerals).toBe(940);
    expect(rebuilt.paidBuilds).toEqual([{ id: 'wave_laser', minerals: 60 }]);
  });

  it('does not refund a paid build a sortie already spent', () => {
    const built = fitted();
    const afterWin = consumeDeployedShip(built, {
      hullId: 'hull-1',
      startingWeapons: ['wave_laser'],
      modifiers: [],
    });

    // A spent build credits nothing and leaves no stale paid row...
    expect(afterWin.bankedMinerals).toBe(built.bankedMinerals);
    expect(paidBuildMinerals(afterWin, 'wave_laser')).toBe(0);

    // ...so a later free re-acquire (e.g. a hex grant) cannot refund the old
    // price when it is scrapped.
    const regranted: HangarState = {
      ...afterWin,
      unlockedWeapons: [...afterWin.unlockedWeapons, 'wave_laser'],
      activeLoadout: {
        ...afterWin.activeLoadout,
        startingWeapons: ['wave_laser'],
      },
    };
    const unequipped = unequipWeapon(regranted, 'wave_laser');
    expect(unequipped.bankedMinerals).toBe(regranted.bankedMinerals);
  });
});

describe('paid build prices persist by field presence (AC4)', () => {
  it('round-trips a paid build price through the store', () => {
    const storage = createInMemoryHangarWarStorage();
    const payload = createDefaultPayload(0);
    payload.hangar = planHangar(1_000);
    payload.hangar = equipWeapon(payload.hangar, weapon('wave_laser'), CONTEXT)
      .hangar;

    saveHangarWarPayload(payload, storage);

    const loaded = loadHangarWarPayload(storage)!;
    expect(loaded.hangar.paidBuilds).toEqual([
      { id: 'wave_laser', minerals: 60 },
    ]);
    // The loaded save still refunds exactly the recorded price.
    expect(unequipWeapon(loaded.hangar, 'wave_laser').bankedMinerals).toBe(1_000);
  });

  it('omits the paid-build field when nothing was paid (byte-for-byte)', () => {
    const storage = createInMemoryHangarWarStorage();
    saveHangarWarPayload(createDefaultPayload(0), storage);

    const loaded = loadHangarWarPayload(storage)!;
    expect('paidBuilds' in loaded.hangar).toBe(false);
  });
});
