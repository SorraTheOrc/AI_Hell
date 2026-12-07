/**
 * Hangar paid `BUILD` shop: a would-be-trimmed build is refused
 * (AH-0MXB390SP003VGMN, child AH-0MXC2Q3W2005YK3Q).
 *
 * Producer decision C (recorded on the parent): the free `LOADOUT` toggle keeps
 * over-selecting beyond the six shared slots and renders the excess `BLOCKED`,
 * but the **paid** `BUILD` shop must refuse a build the shared six-slot trim
 * would discard — charging 50 % minerals for a weapon the run immediately
 * trims would waste the player's minerals.
 *
 * The refusal keys off "would **this** build weapon survive
 * `admittedDeploymentDropIds`", never a blanket "six weapons fitted" test: a
 * build that displaces a power-up while still being admitted must succeed.
 * The refusal is pure and total — no minerals spent, loadout untouched, and
 * freeing a slot makes the same build succeed.
 *
 * @module src/scenes/hangarWar/hangarEquipCap.test
 */

import { describe, expect, it } from 'vitest';

import { createDefaultPayload } from '../../core/hangarWar/hangarWarStore';
import type { HangarState, HangarWarPayload } from '../../core/hangarWar/types';
import {
  canEquipWeapon,
  equipPrice,
  equipWeapon,
  findHangarEntry,
  type EquipCheck,
} from '../../core/hangarWar/hangarEconomy';
import { HANGAR_CATALOGUE, type HangarEntry } from '../../data/hangarCatalogue';
import {
  buildHangarEquipOptions,
  equipHangarWeapon,
  toggleHangarWeapon,
} from './hangarScreen';

/** Six fitted weapons (all built) and a seventh plan-owned but not built. */
const SIX_FITTED = [
  'spread',
  'wave_laser',
  'ricochet',
  'cluster',
  'dual',
  'rear_guard',
] as const;
const SEVENTH = 'shard_swarm';

const CONTEXT = { ringIndex: 1 };

/** The catalogue weapon entry for `id` (fails loudly if the tree drifted). */
function entry(id: string): HangarEntry {
  const found = findHangarEntry(id, HANGAR_CATALOGUE);
  if (found === null || found.kind !== 'weapon') {
    throw new Error(`no weapon catalogue entry ${id}`);
  }
  return found;
}

/** A rich fleet with a full six-weapon loadout and a seventh owned plan. */
function fullLoadoutFleet(overrides: Partial<HangarState> = {}): HangarWarPayload {
  const payload = createDefaultPayload(7);
  payload.hangar.starterWeaponId = 'spread';
  payload.hangar.unlockedWeapons = [...SIX_FITTED];
  payload.hangar.ownedPlans = {
    // The six are built (and so plan-owned by the legacy rule); the seventh is
    // plan-owned but not built, so it is only reachable through the paid shop.
    weapons: [...SIX_FITTED, SEVENTH],
    powerUps: [],
  };
  payload.hangar.activeLoadout = {
    startingWeapons: [...SIX_FITTED],
    modifiers: [],
  };
  payload.hangar.bankedMinerals = 1000;
  payload.hangar.bankedCores = 50;
  Object.assign(payload.hangar, overrides);
  return payload;
}

describe('canEquipWeapon refuses a build the shared trim would discard (AC2/AC5)', () => {
  it('returns slots-full for a seventh weapon when six are fitted', () => {
    const payload = fullLoadoutFleet();
    const check: EquipCheck = canEquipWeapon(
      payload.hangar,
      entry(SEVENTH),
      CONTEXT,
    );

    expect(check.ok).toBe(false);
    expect(check.reason).toBe('slots-full');
    expect(check.price).toEqual({ minerals: 0, cores: 0 });
  });

  it('does not refuse a build that displaces a power-up while still being admitted', () => {
    // Five weapons + one power-up = six counted kinds. Adding a sixth weapon
    // moves the total to seven, but weapons are granted first, so the new
    // weapon is admitted and the power-up is the one trimmed.
    const fiveFitted = SIX_FITTED.slice(0, 5);
    const payload = fullLoadoutFleet({
      unlockedWeapons: [...fiveFitted],
      activeLoadout: {
        startingWeapons: [...fiveFitted],
        modifiers: [],
        powerUps: ['bomb'],
      },
      unlockedPowerUps: ['bomb'],
      powerUpLevels: [{ id: 'bomb', level: 1 }],
    });
    // Keep the seventh plan owned alongside the five fitted weapons.
    payload.hangar.ownedPlans = {
      weapons: [...fiveFitted, SEVENTH],
      powerUps: ['bomb'],
    };

    const check = canEquipWeapon(payload.hangar, entry(SEVENTH), CONTEXT);
    expect(check.ok).toBe(true);
    expect(check.reason).toBeNull();

    const result = equipWeapon(payload.hangar, entry(SEVENTH), CONTEXT);
    expect(result.ok).toBe(true);
    expect(result.hangar.activeLoadout.startingWeapons).toContain(SEVENTH);
  });
});

describe('equipWeapon spends nothing on a slots-full refusal (AC4/AC6)', () => {
  it('leaves minerals and the loadout untouched', () => {
    const payload = fullLoadoutFleet();
    const before = JSON.parse(JSON.stringify(payload.hangar)) as HangarState;

    const result = equipWeapon(payload.hangar, entry(SEVENTH), CONTEXT);

    expect(result.ok).toBe(false);
    expect(result.reason).toBe('slots-full');
    expect(result.spent).toEqual({ minerals: 0, cores: 0 });
    expect(result.hangar.bankedMinerals).toBe(before.bankedMinerals);
    expect(result.hangar.bankedCores).toBe(before.bankedCores);
    expect(result.hangar.activeLoadout.startingWeapons).toEqual(
      before.activeLoadout.startingWeapons,
    );
    expect(result.hangar.unlockedWeapons).toEqual(before.unlockedWeapons);
  });
});

describe('the equip shop row surfaces the slots-full refusal (AC3)', () => {
  it('marks the seventh plan-owned weapon slots-full and non-actionable', () => {
    const payload = fullLoadoutFleet();
    const options = buildHangarEquipOptions(payload);
    const seventh = options.find((option) => option.id === SEVENTH);

    expect(seventh).toBeDefined();
    expect(seventh!.state).toBe('slots-full');
    expect(seventh!.actionable).toBe(false);
    expect(seventh!.label).toContain('SLOTS FULL');
  });

  it('propagates the refusal reason through equipHangarWeapon', () => {
    const payload = fullLoadoutFleet();
    const result = equipHangarWeapon(payload, SEVENTH);

    expect(result.ok).toBe(false);
    expect(result.reason).toBe('slots-full');
    expect(result.spent).toEqual({ minerals: 0, cores: 0 });
    expect(result.payload.hangar.bankedMinerals).toBe(
      payload.hangar.bankedMinerals,
    );
    expect(result.payload.hangar.activeLoadout.startingWeapons).toEqual(
      payload.hangar.activeLoadout.startingWeapons,
    );
  });
});

describe('freeing a slot makes the same build succeed (AC4, not a lockout)', () => {
  it('succeeds after a LOADOUT toggle removes one fitted weapon', () => {
    const payload = fullLoadoutFleet();
    const seventh = entry(SEVENTH);
    const price = equipPrice(seventh);

    // The build is refused at the cap ...
    expect(canEquipWeapon(payload.hangar, seventh, CONTEXT).reason).toBe(
      'slots-full',
    );

    // ... the player frees a slot with a free LOADOUT toggle ...
    const freed = toggleHangarWeapon(payload, 'rear_guard').payload;

    // ... and the same paid build now succeeds, spending its price.
    const check = canEquipWeapon(freed.hangar, seventh, CONTEXT);
    expect(check.ok).toBe(true);

    const result = equipWeapon(freed.hangar, seventh, CONTEXT);
    expect(result.ok).toBe(true);
    expect(result.hangar.unlockedWeapons).toContain(SEVENTH);
    expect(result.hangar.activeLoadout.startingWeapons).toContain(SEVENTH);
    expect(result.hangar.bankedMinerals).toBe(
      freed.hangar.bankedMinerals - price.minerals,
    );
  });
});
