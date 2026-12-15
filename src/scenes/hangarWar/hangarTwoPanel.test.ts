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
  HANGAR_BUILD_EMPTY_HINT,
  applyAutoLoadout,
  buildHangarBuildOptions,
  buildHangarHullOptions,
  buildHangarModifierOptions,
  buildHangarPowerUpOptions,
  buildHangarRightColumnEntries,
  buildHangarScreenModel,
  buildHangarWeaponOptions,
  equipHangarHull,
  equipHangarWeapon,
  toggleHangarModifier,
  toggleHangarPowerUp,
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

  it('shows the bought plan level on the equip row (AH-0MXB1JDJH006S9YM AC1)', () => {
    // A plan raised to level 2 must read its current level inline, beside the
    // price, so it is distinguishable from a never-upgraded plan before the
    // player pays to fit it.
    const payload = payloadWith();
    payload.hangar.weaponLevels = [{ id: 'wave_laser', level: 2 }];
    const model = buildHangarScreenModel(payload);

    const equip = model.equipOptions.find((row) => row.id === 'wave_laser')!;
    expect(equip.level).toBe(2);
    expect(equip.state).toBe('equippable');
    expect(equip.label).toBe('BUILD Wave Laser LV 2 — 60 min');
    // The price/verdict fields are unchanged by the level display.
    expect(equip.priceLabel).toBe('60 min');
    expect(equip.shortfallLabel).toBeNull();
    expect(equip.actionable).toBe(true);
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

// ── Two complementary lists: LOADOUT (equipped) / BUILD (unequipped) ──
//
// Parent AH-0MXB0G6V4002V0Z4 AC1/AC2/AC3, child AH-0MXB2BX8G005MFCC. The
// right-hand selector renders exactly what will fly under `LOADOUT` and
// everything else the player owns under `BUILD`; the two lists partition every
// owned item, across all four equipment kinds.

/** A fleet owning exactly one equipped and one unequipped item of every kind. */
function twoOfEachPayload(): HangarWarPayload {
  const payload = createDefaultPayload(7);
  payload.hangar.unlockedHulls = ['hull-1', 'hull-2'];
  payload.hangar.activeHull = 'hull-1';
  payload.hangar.unlockedWeapons = ['spread', 'wave_laser'];
  payload.hangar.unlockedPowerUps = ['bomb', 'magnet'];
  payload.hangar.powerUpLevels = [
    { id: 'bomb', level: 1 },
    { id: 'magnet', level: 1 },
  ];
  payload.hangar.ownedModifiers = ['hardened_plating', 'anti_maw_plating'];
  payload.hangar.activeLoadout = {
    startingWeapons: ['spread'],
    modifiers: ['hardened_plating'],
    powerUps: ['bomb'],
  };
  payload.hangar.bankedMinerals = 1_000;
  payload.hangar.bankedCores = 10;
  return payload;
}

describe('two-list model (AH-0MXB2BX8G005MFCC AC1/AC2/AC3)', () => {
  it('puts only equipped items in LOADOUT and only owned unequipped items in BUILD', () => {
    const payload = twoOfEachPayload();
    const model = buildHangarScreenModel(payload);

    expect(model.hullOptions.map((row) => row.id)).toEqual(['hull-1']);
    expect(model.weaponOptions.map((row) => row.id)).toEqual(['spread']);
    expect(model.powerUpOptions.map((row) => row.id)).toEqual(['bomb']);
    expect(model.modifierOptions.map((row) => row.id)).toEqual([
      'hardened_plating',
    ]);

    const build = Object.fromEntries(
      model.buildOptions.map((row) => [`${row.kind}:${row.id}`, row]),
    );
    expect(Object.keys(build).sort()).toEqual(
      [
        'hull:hull-2',
        'modifier:anti_maw_plating',
        'power-up:magnet',
        'weapon:wave_laser',
      ].sort(),
    );
    // Every BUILD row is a complement of LOADOUT: never a duplicate.
    for (const row of model.buildOptions) {
      expect(row.actionable).toBe(true);
      if (row.kind !== 'weapon') expect(row.option.equipped).toBe(false);
    }
  });

  it('every owned item appears in exactly one list (no overlap, no drop)', () => {
    const payload = twoOfEachPayload();
    const model = buildHangarScreenModel(payload);
    const loadoutKeys = new Set([
      ...model.hullOptions.map((row) => row.id),
      ...model.weaponOptions.map((row) => row.id),
      ...model.powerUpOptions.map((row) => row.id),
      ...model.modifierOptions.map((row) => row.id),
    ]);
    const buildKeys = new Set(model.buildOptions.map((row) => row.id));

    // No id is in both lists.
    for (const id of buildKeys) expect(loadoutKeys.has(id)).toBe(false);
    // Every owned id (hulls, weapons, power-ups, modifiers) appears once.
    const owned = new Set([
      ...payload.hangar.unlockedHulls,
      ...payload.hangar.unlockedWeapons,
      ...(payload.hangar.unlockedPowerUps ?? []),
      ...payload.hangar.ownedModifiers,
    ]);
    expect(new Set([...loadoutKeys, ...buildKeys])).toEqual(owned);
  });

  it('never shows a weapon whose plan is unowned in BUILD', () => {
    // Only the starter is owned; `ricochet`'s plan is not, so it must not be a
    // BUILD row even though it is in the catalogue (AC3).
    const payload = createDefaultPayload(0);
    payload.hangar.unlockedWeapons = ['spread'];
    payload.hangar.starterWeaponId = 'spread';
    payload.hangar.activeLoadout = { startingWeapons: ['spread'], modifiers: [] };
    payload.hangar.ownedPlans = undefined;

    const build = buildHangarBuildOptions(payload);
    expect(build.some((row) => row.kind === 'weapon' && row.id === 'ricochet'))
      .toBe(false);
    expect(build.some((row) => row.kind === 'weapon')).toBe(false);
  });

  it('renders the BUILD heading and rewording hint in the shared entry list', () => {
    const emptyPayload = createDefaultPayload(0);
    emptyPayload.hangar.unlockedHulls = ['hull-1'];
    emptyPayload.hangar.activeHull = 'hull-1';
    emptyPayload.hangar.unlockedWeapons = ['spread'];
    emptyPayload.hangar.starterWeaponId = 'spread';
    emptyPayload.hangar.ownedModifiers = [];
    emptyPayload.hangar.unlockedPowerUps = [];
    emptyPayload.hangar.powerUpLevels = [];
    emptyPayload.hangar.activeLoadout = {
      startingWeapons: ['spread'],
      modifiers: [],
    };
    const model = buildHangarScreenModel(emptyPayload);
    expect(model.buildOptions).toHaveLength(0);

    const entries = buildHangarRightColumnEntries(model);
    const heading = entries.find((entry) => entry.key === 'heading:build');
    expect(heading?.label).toBe('BUILD');
    expect(heading?.label).toBe(heading?.label.toUpperCase());
    expect(entries.some((entry) => entry.key === 'heading:equip')).toBe(false);

    const hint = entries.find((entry) => entry.key === 'hint:build');
    expect(hint?.label).toBe(HANGAR_BUILD_EMPTY_HINT);
    expect(hint?.label).toMatch(/^Nothing to build — /);
    expect(hint?.actionable).toBe(false);
  });

  it('moves a hull from LOADOUT to BUILD when a second hull is equipped', () => {
    const before = twoOfEachPayload();
    const beforeModel = buildHangarScreenModel(before);
    expect(beforeModel.hullOptions.map((row) => row.id)).toEqual(['hull-1']);
    expect(
      beforeModel.buildOptions
        .filter((row) => row.kind === 'hull')
        .map((row) => row.id),
    ).toEqual(['hull-2']);

    const equipped = equipHangarHull(before, 'hull-2').payload;
    const after = buildHangarScreenModel(equipped);

    // The newly equipped hull is the only LOADOUT hull ...
    expect(after.hullOptions.map((row) => row.id)).toEqual(['hull-2']);
    // ... and the previously equipped one has moved to BUILD.
    expect(
      after.buildOptions
        .filter((row) => row.kind === 'hull')
        .map((row) => row.id),
    ).toEqual(['hull-1']);
    // No hull is duplicated across the lists.
    expect(after.hullOptions.some((row) => row.id === 'hull-1')).toBe(false);
  });

  it('moves a power-up and a modifier between the lists on their free toggle', () => {
    const payload = twoOfEachPayload();

    // Power-up: uninstall the installed `bomb` and install the `magnet` instead.
    const bombOff = toggleHangarPowerUp(payload, 'bomb').payload;
    const afterBomb = buildHangarScreenModel(bombOff);
    expect(afterBomb.powerUpOptions.map((row) => row.id)).toEqual([]);
    expect(
      afterBomb.buildOptions
        .filter((row) => row.kind === 'power-up')
        .map((row) => row.id),
    ).toEqual(['bomb', 'magnet']);

    const magnetOn = toggleHangarPowerUp(
      toggleHangarPowerUp(payload, 'bomb').payload,
      'magnet',
    ).payload;
    const afterMagnet = buildHangarScreenModel(magnetOn);
    expect(afterMagnet.powerUpOptions.map((row) => row.id)).toEqual(['magnet']);
    expect(
      afterMagnet.buildOptions
        .filter((row) => row.kind === 'power-up')
        .map((row) => row.id),
    ).toEqual(['bomb']);

    // Modifier: switch `hardened_plating` off; it joins BUILD.
    const modOff = toggleHangarModifier(payload, 'hardened_plating').payload;
    const afterMod = buildHangarScreenModel(modOff);
    expect(afterMod.modifierOptions.map((row) => row.id)).toEqual([]);
    expect(
      afterMod.buildOptions
        .filter((row) => row.kind === 'modifier')
        .map((row) => row.id)
        .sort(),
    ).toEqual(['anti_maw_plating', 'hardened_plating']);
  });

  it('keeps the per-kind builders LOADOUT-only', () => {
    const payload = twoOfEachPayload();
    expect(buildHangarHullOptions(payload).every((row) => row.equipped)).toBe(
      true,
    );
    expect(
      buildHangarWeaponOptions(payload).every((row) => row.equipped),
    ).toBe(true);
    expect(
      buildHangarPowerUpOptions(payload).every((row) => row.equipped),
    ).toBe(true);
    expect(
      buildHangarModifierOptions(payload).every((row) => row.equipped),
    ).toBe(true);
    // ... and the BUILD path is the disjoint complement of each.
    const build = buildHangarBuildOptions(payload);
    expect(build.filter((row) => row.kind === 'hull').map((row) => row.id))
      .toEqual(['hull-2']);
    expect(build.filter((row) => row.kind === 'weapon').map((row) => row.id))
      .toEqual(['wave_laser']);
    expect(build.filter((row) => row.kind === 'power-up').map((row) => row.id))
      .toEqual(['magnet']);
    expect(build.filter((row) => row.kind === 'modifier').map((row) => row.id))
      .toEqual(['anti_maw_plating']);
  });
});
