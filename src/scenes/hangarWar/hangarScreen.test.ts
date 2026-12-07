/**
 * Hangar: the deployment selector's weapon rows obey the shared six-slot trim
 * (regression for AH-0MXB390SP003VGMN, parent AC5 — this item
 * AH-0MXC2PMPG006K4B5).
 *
 * The defect this suite pins: a fleet owning more than six weapons saw **every**
 * selected weapon labelled `EQUIPPED`, even though the launch trims the grant
 * to the first `POWER_UP_SLOT_CAP` counted kinds (`applyHangarWarDeployment`
 * via `admittedDeploymentDropIds`). A weapon the run will trim must therefore
 * render `BLOCKED (SLOTS FULL)` and be non-actionable, exactly like a trimmed
 * power-up, so the displayed loadout can never silently disagree with the flown
 * one (assumption A3, display equals grant).
 *
 * `RED` by design: this is the test-first slice of the fix. The production
 * change lands in AH-0MXC2QOK800079QB, so these specs fail against the pre-fix
 * `buildHangarWeaponOptions` and go green with that fix. The new row facts are
 * read through a widened local shape so `tsc --noEmit` stays clean while the
 * assertions fail for exactly the intended reason (`blocked` is `undefined` and
 * all seven rows report `equipped: true`).
 *
 * @module src/scenes/hangarWar/hangarScreen.test
 */

import { describe, expect, it } from 'vitest';

import { HANGAR_CATALOGUE } from '../../data/hangarCatalogue';
import { POWER_UP_SLOT_CAP } from '../../core/constants';
import { createDefaultPayload } from '../../core/hangarWar/hangarWarStore';
import type { PowerUpId } from '../../powerups/types';
import type { HangarWarPayload } from '../../core/hangarWar/types';
import {
  admittedDeploymentDropIds,
  buildHangarDeployment,
} from './hangarDeployment';
import {
  buildHangarPowerUpOptions,
  buildHangarScreenModel,
  buildHangarWeaponOptions,
} from './hangarScreen';

/** Seven owned weapons, in the order the fixture selects them. */
const SEVEN_WEAPONS = [
  'spread',
  'wave_laser',
  'ricochet',
  'cluster',
  'dual',
  'rear_guard',
  'shard_swarm',
] as const;

/** Five owned weapons — below the six-slot cap once selected. */
const FIVE_WEAPONS = SEVEN_WEAPONS.slice(0, 5);

/** Three owned weapons — the weapon half of the cross-type fixture. */
const THREE_WEAPONS = SEVEN_WEAPONS.slice(0, 3);

/** Four level-bearing power-ups (counted kinds) — the power-up half. */
const FOUR_POWER_UPS = ['bomb', 'magnet', 'speed_boost', 'mineral_scoop'] as const;

/**
 * The weapon-row facts this regression pins.
 *
 * The shipped `HangarWeaponOption` gains `selected` / `blocked` in the fix
 * slice (AH-0MXC2QOK800079QB). Until then this widened local shape reads them
 * without a type error, so the suite is red for the *behavioural* reason the
 * item describes rather than a compile failure.
 */
interface WeaponRow {
  id: string;
  equipped: boolean;
  selected?: boolean;
  blocked?: boolean;
  actionable: boolean;
  label: string;
}

/** The weapon selector rows, viewed through the widened regression shape. */
function weaponRows(payload: HangarWarPayload): WeaponRow[] {
  return buildHangarWeaponOptions(payload) as unknown as WeaponRow[];
}

/**
 * A fleet owning and selecting exactly `weapons`, optionally with a curated
 * power-up selection. Both the owned set and the `LOADOUT` selection carry every
 * id, so the fixture reproduces the reported "I own and selected all seven"
 * scenario (AC2).
 */
function fleet(
  weapons: readonly string[],
  powerUps: readonly string[] = [],
): HangarWarPayload {
  const payload = createDefaultPayload(7);
  payload.hangar.unlockedWeapons = [...weapons];
  payload.hangar.activeLoadout = {
    startingWeapons: [...weapons],
    modifiers: [],
    ...(powerUps.length > 0 ? { powerUps: [...powerUps] } : {}),
  };
  if (powerUps.length > 0) {
    payload.hangar.unlockedPowerUps = [...powerUps];
    payload.hangar.powerUpLevels = powerUps.map((id) => ({
      id: id as PowerUpId,
      level: 1,
    }));
  }
  return payload;
}

describe('weapon LOADOUT rows obey the shared six-slot trim (AC1/AC2/AC3)', () => {
  it('owns and selects all seven weapons, so the fixture is over the cap', () => {
    const payload = fleet(SEVEN_WEAPONS);

    // AC2: the fixture really does hold seven owned *and* selected weapons.
    expect(payload.hangar.unlockedWeapons).toEqual([...SEVEN_WEAPONS]);
    expect(payload.hangar.activeLoadout.startingWeapons).toEqual([...SEVEN_WEAPONS]);

    // The launch hands every selected weapon to the shared trim, which admits
    // only the first six counted kinds — the defect the screen must mirror.
    const deployment = buildHangarDeployment(payload);
    expect(deployment.startingWeapons).toEqual([...SEVEN_WEAPONS]);
    expect(admittedDeploymentDropIds(deployment)).toEqual(
      SEVEN_WEAPONS.slice(0, POWER_UP_SLOT_CAP),
    );
  });

  it('keeps six equipped weapons in LOADOUT and moves the trimmed excess to BUILD (AC3)', () => {
    const payload = fleet(SEVEN_WEAPONS);
    const rows = weaponRows(payload);

    // `LOADOUT` carries only the equipped (flying) weapons, so the trimmed
    // seventh no longer renders an unmarked `LOADOUT` row (AH-0MXB2BX8G005MFCC).
    expect(rows).toHaveLength(POWER_UP_SLOT_CAP);
    expect(rows.map((row) => row.id)).toEqual(
      SEVEN_WEAPONS.slice(0, POWER_UP_SLOT_CAP),
    );

    // AC3: every `LOADOUT` row reports `equipped: true`, actionable and
    // blocked-free (it is exactly what the run flies).
    for (const row of rows) {
      expect(row.equipped).toBe(true);
      expect(row.blocked).toBe(false);
      expect(row.actionable).toBe(true);
      expect(row.label).toContain('EQUIPPED');
      expect(row.label).not.toContain('BLOCKED');
    }

    // The seventh trimmed weapon moves to `BUILD`, where it says why it cannot
    // be fitted — the same marker the power-up rows already carry.
    const model = buildHangarScreenModel(payload);
    const trimmed = model.equipOptions.find(
      (row) => row.id === SEVEN_WEAPONS[POWER_UP_SLOT_CAP],
    );
    expect(trimmed).toBeDefined();
    expect(trimmed!.state).toBe('slots-full');
    expect(trimmed!.actionable).toBe(false);
    expect(trimmed!.label).toContain('BLOCKED (SLOTS FULL)');
  });

  it('agrees with the grant: equipped weapon ids are the admitted weapon half', () => {
    const payload = fleet(SEVEN_WEAPONS);
    const admitted = new Set(
      admittedDeploymentDropIds(buildHangarDeployment(payload)),
    );

    const rows = weaponRows(payload);
    const equippedIds = rows.filter((row) => row.equipped).map((row) => row.id);
    const admittedWeaponIds = SEVEN_WEAPONS.filter((id) => admitted.has(id));

    // Display equals grant: the `LOADOUT` rows are exactly the weapons the run
    // flies, so the trimmed weapon is absent here and present in `BUILD`.
    expect(equippedIds).toEqual([...admittedWeaponIds]);
    expect(rows.map((row) => row.id)).toEqual([...admittedWeaponIds]);
    expect(equippedIds.length).toBeLessThanOrEqual(POWER_UP_SLOT_CAP);
    expect(HANGAR_CATALOGUE.some((entry) => entry.id === 'spread')).toBe(true);
  });
});

describe('below the cap every weapon row stays EQUIPPED (AC4)', () => {
  it('leaves five selected weapons unaffected and blocked-free', () => {
    const payload = fleet(FIVE_WEAPONS);
    const rows = weaponRows(payload);

    expect(rows).toHaveLength(FIVE_WEAPONS.length);
    expect(rows.every((row) => row.equipped)).toBe(true);
    expect(rows.every((row) => row.blocked !== true)).toBe(true);
    expect(rows.every((row) => row.actionable)).toBe(true);
    for (const row of rows) {
      expect(row.label).toContain('EQUIPPED');
      expect(row.label).not.toContain('BLOCKED');
    }
  });

  it('leaves exactly six selected weapons fully equipped, with no blocked row', () => {
    const payload = fleet(SEVEN_WEAPONS.slice(0, POWER_UP_SLOT_CAP));
    const rows = weaponRows(payload);

    expect(rows).toHaveLength(POWER_UP_SLOT_CAP);
    expect(rows.every((row) => row.equipped)).toBe(true);
    expect(rows.filter((row) => row.blocked === true)).toEqual([]);
  });
});

describe('weapons and power-ups share one trim, weapons first (AC5)', () => {
  it('admits three weapons and three power-ups, blocking the seventh kind', () => {
    const payload = fleet(THREE_WEAPONS, FOUR_POWER_UPS);

    // Seven counted kinds in the pre-grant list: three weapons, then four
    // power-ups. The shared trim keeps the first six, so the last power-up is
    // the trimmed seventh kind.
    const deployment = buildHangarDeployment(payload);
    const preGrant = [
      ...deployment.startingWeapons,
      ...deployment.powerUpLevels.map((row) => row.id),
    ];
    expect(preGrant).toHaveLength(THREE_WEAPONS.length + FOUR_POWER_UPS.length);
    expect(admittedDeploymentDropIds(deployment)).toEqual([
      ...THREE_WEAPONS,
      ...FOUR_POWER_UPS.slice(0, POWER_UP_SLOT_CAP - THREE_WEAPONS.length),
    ]);

    // Every weapon is inside the six admitted slots, so no weapon is blocked.
    const weapons = weaponRows(payload);
    expect(weapons).toHaveLength(THREE_WEAPONS.length);
    expect(weapons.every((row) => row.equipped)).toBe(true);
    expect(weapons.filter((row) => row.blocked === true)).toEqual([]);

    // The fourth power-up is the trimmed kind: the first three are installed in
    // `LOADOUT`, the last one moves to `BUILD` as a non-actionable blocked row.
    const powerUps = buildHangarPowerUpOptions(payload);
    expect(powerUps.map((row) => row.id)).toEqual(
      FOUR_POWER_UPS.slice(0, POWER_UP_SLOT_CAP - THREE_WEAPONS.length),
    );
    expect(powerUps.every((row) => row.equipped)).toBe(true);
    const buildPowerUps = buildHangarScreenModel(payload).buildOptions.filter(
      (row) => row.kind === 'power-up',
    );
    expect(buildPowerUps.map((row) => row.id)).toEqual([
      FOUR_POWER_UPS[FOUR_POWER_UPS.length - 1],
    ]);
    for (const row of buildPowerUps) {
      expect(row.actionable).toBe(false);
      expect(row.label).toContain('BLOCKED (SLOTS FULL)');
    }
  });
});

/**
 * Spread is priced on the hangar screen like its siblings
 * (AH-0MXBCENKY0086ZDE, TEST-FIRST — parent AH-0MXB0RDN4003B82B AC2).
 *
 * Every hangar surface reads the one economy rule, so the screen must show a
 * real Spread plan price, hide the per-sortie BUILD row until the plan is
 * owned, and price that build at 50 % of the plan once it is. The assertions
 * read the model, never the renderer, so the game and the gym cannot drift.
 *
 * Red-first: pre-change HEAD resolves `spread` as the legacy free starter, so
 * the row reads `FREE`, the BUILD row appears without a plan purchase, and its
 * price is zero. Each behavioural pin is an `it.fails` red-first case (the
 * repo's red-before/green-after convention); the implementation item
 * AH-0MXBCFMZE008TDVZ flips them back to plain `it`s, and a leftover `it.fails`
 * then fails the suite.
 */
describe('hangar screen — spread is priced like its siblings (AH-0MXBCENKY0086ZDE, red-first)', () => {
  /** A fresh, funded war with an empty selection, so BUILD rows can appear. */
  function fundedPayload(): HangarWarPayload {
    const payload = createDefaultPayload(7);
    payload.hangar.bankedMinerals = 1_000;
    payload.hangar.bankedCores = 100;
    payload.hangar.activeLoadout = { startingWeapons: [], modifiers: [] };
    return payload;
  }

  it.fails('prices the spread plan in the unlock shop instead of FREE (AC2)', () => {
    const model = buildHangarScreenModel(fundedPayload());
    const row = model.unlockRows.find((candidate) => candidate.id === 'spread');

    expect(row).toBeDefined();
    expect(row!.priceLabel).not.toBe('FREE');
    expect(row!.priceLabel).toBe('100 min · 1 cores');
    expect(row!.state).toBe('buyable');
    expect(row!.actionable).toBe(true);
  });

  it.fails('hides the per-sortie spread build until its plan is bought (AC3/AC4)', () => {
    const model = buildHangarScreenModel(fundedPayload());
    // The BUILD list is plan-owned only: an unbought plan never offers a build.
    expect(model.equipOptions.some((row) => row.id === 'spread')).toBe(false);
  });

  it.fails('prices the per-sortie spread build at 50 % of its plan (AC5)', () => {
    const payload = fundedPayload();
    payload.hangar.ownedPlans = { weapons: ['spread'], powerUps: [] };
    payload.hangar.unlockedWeapons = ['spread'];

    const model = buildHangarScreenModel(payload);
    const row = model.equipOptions.find((candidate) => candidate.id === 'spread');

    expect(row).toBeDefined();
    expect(row!.priceLabel).toBe('50 min');
    expect(row!.state).toBe('equippable');
    expect(row!.actionable).toBe(true);
    expect(row!.label).toContain('50 min');
  });
});
