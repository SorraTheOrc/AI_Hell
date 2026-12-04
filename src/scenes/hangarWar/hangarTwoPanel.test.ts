/**
 * Two-panel hangar model and handlers contract
 * (parent AH-0MX6S3ZQ1009CRMS, child AH-0MX7OU253009XT71).
 *
 * The left-hand **plans shop** sells a permanent plan and upgrades it; the
 * right-hand **equip shop** builds/fits a plan-owned weapon for one sortie at
 * 50 % of its plan price. Both are derived from the one shared pure model, and
 * every mineral spend is an explicit, priced player action.
 */

import { describe, expect, it } from 'vitest';

import {
  applyAutoLoadout,
  buildHangarScreenModel,
  equipHangarWeapon,
} from './hangarScreen';
import { createDefaultPayload } from '../../core/hangarWar/hangarWarStore';
import type { HangarWarPayload } from '../../core/hangarWar/types';

/** A deterministic payload with a known starter and a spendable balance. */
function payloadWith(minerals = 1_000, planOwned = true): HangarWarPayload {
  const payload = createDefaultPayload(0);
  payload.hangar.unlockedWeapons = ['spread'];
  payload.hangar.starterWeaponId = 'spread';
  payload.hangar.activeLoadout = { startingWeapons: [], modifiers: [] };
  payload.hangar.bankedMinerals = minerals;
  payload.hangar.bankedCores = 5;
  payload.hangar.ownedPlans = planOwned
    ? { weapons: ['wave_laser'], powerUps: [] }
    : undefined;
  return payload;
}

describe('two-panel model (AC5)', () => {
  it('puts plan purchase and plan upgrade rows on the left', () => {
    const model = buildHangarScreenModel(payloadWith());

    // A weapon whose plan is not owned is a plan **purchase** row.
    const purchase = model.unlockRows.find((row) => row.id === 'ricochet');
    expect(purchase?.state).toBe('buyable');
    expect(purchase?.actionLabel).toMatch(/^BUY/);

    // A plan-owned weapon with no current build is a plan **upgrade** row.
    const upgrade = model.unlockRows.find((row) => row.id === 'wave_laser');
    expect(upgrade?.state).toBe('upgradable');
    expect(upgrade?.actionLabel).toMatch(/^UPGRADE/);
  });

  it('puts priced equip/build rows on the right at 50% of the plan price', () => {
    const model = buildHangarScreenModel(payloadWith());

    const equip = model.equipOptions.find((row) => row.id === 'wave_laser');
    expect(equip).toBeDefined();
    // wave_laser's plan price is 120 minerals → 60 to fit for one sortie.
    expect(equip?.state).toBe('equippable');
    expect(equip?.priceLabel).toBe('60 min');
    expect(equip?.shortfallLabel).toBeNull();
    expect(equip?.actionable).toBe(true);
    expect(equip?.label).toContain('60 min');
  });

  it('shows the exact shortfall on an unaffordable equip row', () => {
    const model = buildHangarScreenModel(payloadWith(10));

    const equip = model.equipOptions.find((row) => row.id === 'wave_laser');
    expect(equip?.state).toBe('unaffordable');
    expect(equip?.priceLabel).toBe('60 min');
    expect(equip?.shortfallLabel).toBe('50 min');
    expect(equip?.actionable).toBe(false);
    expect(equip?.label).toContain('NEED 50 min');
  });

  it('never lists a weapon whose plan is not owned in the equip shop', () => {
    const model = buildHangarScreenModel(payloadWith(1_000, false));
    expect(model.equipOptions.some((row) => row.id === 'wave_laser')).toBe(false);
  });
});

describe('explicit equip handler (AC5)', () => {
  it('charges the 50% price and fits the weapon', () => {
    const payload = payloadWith();
    const result = equipHangarWeapon(payload, 'wave_laser');

    expect(result.ok).toBe(true);
    expect(result.spent).toEqual({ minerals: 60, cores: 0 });
    expect(result.payload.hangar.bankedMinerals).toBe(940);
    expect(result.payload.hangar.activeLoadout.startingWeapons).toContain(
      'wave_laser',
    );
    // Pure: the input is never mutated.
    expect(payload.hangar.bankedMinerals).toBe(1_000);
  });

  it('refuses an unowned plan and spends nothing', () => {
    const payload = payloadWith(1_000, false);
    const result = equipHangarWeapon(payload, 'wave_laser');
    expect(result.ok).toBe(false);
    expect(result.reason).toBe('unowned');
    expect(result.spent).toEqual({ minerals: 0, cores: 0 });
    expect(result.payload.hangar.bankedMinerals).toBe(1_000);
  });
});

describe('no implicit mineral spend (AC5)', () => {
  it('applying the suggested buildout never spends minerals', () => {
    const payload = payloadWith();
    const before = payload.hangar.bankedMinerals;
    const applied = applyAutoLoadout(payload);
    expect(applied.payload.hangar.bankedMinerals).toBe(before);
    // It only ever equips already-owned weapons.
    for (const id of applied.payload.hangar.activeLoadout.startingWeapons) {
      expect(payload.hangar.unlockedWeapons).toContain(id);
    }
  });
});
