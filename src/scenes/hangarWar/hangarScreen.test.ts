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
  buildHangarDetail,
  buildHangarEquipOptions,
  buildHangarPowerUpOptions,
  buildHangarScreenModel,
  buildHangarWeaponOptions,
} from './hangarScreen';
import {
  MAX_PERMANENT_LEVEL,
  currentUpgradeLevel,
  hangarPermanentLevels,
} from '../../core/hangarWar/hangarEconomy';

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
 * Flipped green by AH-0MXBCFMZE008TDVZ: pre-change HEAD resolved `spread` as
 * the legacy free starter, so the row read `FREE`, the BUILD row appeared
 * without a plan purchase and its price was zero. The pins were committed as
 * `it.fails` red-first cases and are plain `it`s now.
 */
describe('hangar screen — spread is priced like its siblings (AH-0MXBCENKY0086ZDE)', () => {
  /** A fresh, funded war with an empty selection, so BUILD rows can appear. */
  function fundedPayload(): HangarWarPayload {
    const payload = createDefaultPayload(7);
    payload.hangar.bankedMinerals = 1_000;
    payload.hangar.bankedCores = 100;
    payload.hangar.activeLoadout = { startingWeapons: [], modifiers: [] };
    return payload;
  }

  it('prices the spread plan in the unlock shop instead of FREE (AC2)', () => {
    const model = buildHangarScreenModel(fundedPayload());
    const row = model.unlockRows.find((candidate) => candidate.id === 'spread');

    expect(row).toBeDefined();
    expect(row!.priceLabel).not.toBe('FREE');
    expect(row!.priceLabel).toBe('100 min · 1 cores');
    expect(row!.state).toBe('buyable');
    expect(row!.actionable).toBe(true);
  });

  it('hides the per-sortie spread build until its plan is bought (AC3/AC4)', () => {
    const model = buildHangarScreenModel(fundedPayload());
    // The BUILD list is plan-owned only: an unbought plan never offers a build.
    expect(model.equipOptions.some((row) => row.id === 'spread')).toBe(false);
  });

  it('prices the per-sortie spread build at 50 % of its plan (AC5)', () => {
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

// ── The BUILD row carries the plan's bought level (AH-0MXB1JDJH006S9YM) ──────
//
// The right-hand `BUILD` list is where a player re-fits a plan-owned weapon for
// the next sortie. Before this item a row carried only its per-sortie price, so
// a level-5 plan and a level-1 one looked identical before the minerals were
// spent. The level is one model field read from the economy lookup
// (`currentUpgradeLevel(hangarPermanentLevels(...), id)` — never a second copy),
// rendered inline in the `LOADOUT` `LV <n>` vocabulary and mirrored by the
// centre panel's `Permanent level <n>/<max>` line.
describe('hangar BUILD rows show the bought plan level (AH-0MXB1JDJH006S9YM)', () => {
  /** A funded war that owns `weapons`' plans and fits none of them. */
  function planOwnedPayload(
    weapons: readonly string[] = ['wave_laser'],
    minerals = 1_000,
  ): HangarWarPayload {
    const payload = createDefaultPayload(7);
    payload.hangar.unlockedWeapons = [];
    payload.hangar.ownedPlans = { weapons: [...weapons], powerUps: [] };
    payload.hangar.activeLoadout = { startingWeapons: [], modifiers: [] };
    payload.hangar.bankedMinerals = minerals;
    payload.hangar.bankedCores = 100;
    return payload;
  }

  it('reads the level from the one economy lookup and shows LV 1 by default (AC1)', () => {
    const payload = planOwnedPayload();
    const row = buildHangarEquipOptions(payload).find(
      (candidate) => candidate.id === 'wave_laser',
    );
    expect(row).toBeDefined();

    // The model field is the economy's verdict, never a screen-side copy, and a
    // never-upgraded plan reads the base level 1 (never `LV 0`).
    const levels = hangarPermanentLevels(payload.hangar);
    expect(row!.level).toBe(currentUpgradeLevel(levels, 'wave_laser'));
    expect(row!.level).toBe(1);
    expect(row!.label).toBe('BUILD Wave Laser LV 1 — 60 min');
  });

  it('shows a raised bought level in the label and the detail panel (AC1/AC2)', () => {
    const payload = planOwnedPayload();
    payload.hangar.weaponLevels = [{ id: 'wave_laser', level: 3 }];
    const model = buildHangarScreenModel(payload);
    const row = model.equipOptions.find((candidate) => candidate.id === 'wave_laser')!;

    expect(row.state).toBe('equippable');
    expect(row.level).toBe(3);
    expect(row.label).toBe('BUILD Wave Laser LV 3 — 60 min');

    // The centre panel mirrors the row's own variable in the `LOADOUT` wording.
    const lines = buildHangarDetail(model, row.key).lines;
    expect(lines).toContain(`Permanent level 3/${MAX_PERMANENT_LEVEL}`);
  });

  it('keeps the level on an unaffordable row beside the exact shortfall (AC1)', () => {
    const payload = planOwnedPayload(['wave_laser'], 10);
    payload.hangar.weaponLevels = [{ id: 'wave_laser', level: 2 }];
    const row = buildHangarEquipOptions(payload).find(
      (candidate) => candidate.id === 'wave_laser',
    )!;

    expect(row.state).toBe('unaffordable');
    expect(row.actionable).toBe(false);
    expect(row.level).toBe(2);
    expect(row.label).toBe('BUILD Wave Laser LV 2 — 60 min — NEED 50 min');
  });

  it('keeps the level on a slots-full row (AC1)', () => {
    // The seventh selected weapon is trimmed by the shared six-slot cap, so it
    // is a non-actionable `BUILD` row; it still reports the plan's bought level.
    const payload = fleet(SEVEN_WEAPONS);
    payload.hangar.weaponLevels = [{ id: 'shard_swarm', level: 4 }];
    const row = buildHangarEquipOptions(payload).find(
      (candidate) => candidate.id === 'shard_swarm',
    )!;

    expect(row.state).toBe('slots-full');
    expect(row.actionable).toBe(false);
    expect(row.level).toBe(4);
    expect(row.label).toBe('BUILD Shard Swarm LV 4 — BLOCKED (SLOTS FULL)');
  });
});
