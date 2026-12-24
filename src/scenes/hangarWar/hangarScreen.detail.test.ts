/**
 * Centre detail panel model — executable specification
 * (AH-0MWW5JJLV000SK95).
 *
 * The centre panel's content is **model data**, not renderer logic: the pure
 * `buildHangarDetailMap` / `buildHangarDetail` pair produces, for every row
 * key, a heading plus body lines built from the shipped catalogue and the
 * economy verdicts already on the row. This suite pins:
 *
 * - a **table** over every row kind (unlock, hull, weapon, modifier, power-up,
 *   saved build, buildout, deploy, map, restart) and every unlock state
 *   (`owned`, `gated`, `unaffordable`, `buyable`, `upgradable`,
 *   `upgrade-unaffordable`, `capped`, plus a `blocked` power-up);
 * - the **no-focus fallback** is the deployment summary the ▶ DEPLOY row
 *   launches, built by the same pure deployment builder;
 * - every line is sourced from the shipped catalogue / economy verdicts (the
 *   catalogue `description` — never rendered before this item — is present),
 *   so no gameplay number is authored in the screen.
 *
 * @module src/scenes/hangarWar/hangarScreen.detail.test
 */

import { describe, expect, it } from 'vitest';

import { VALID_HANGAR_WAR_PAYLOAD } from '../../core/hangarWar/fixtures';
import { createRingState } from '../../core/hangarWar/hexRing';
import type { HangarWarPayload } from '../../core/hangarWar/types';
import { GENERATED_RING_DEFINITIONS,
  GENERATED_RINGS_SEED,
} from '../../core/hangarWar/__fixtures__/generatedRings';
import {
  HANGAR_CATALOGUE,
  type HangarEntry,
  type StartingWeaponDefinition,
} from '../../data/hangarCatalogue';
import type { WeaponId } from '../../utils/weapons';
import { createDefaultPayload } from '../../core/hangarWar/hangarWarStore';
import { MAX_PERMANENT_LEVEL } from '../../core/hangarWar/hangarEconomy';
import { HANGAR_DEPLOYMENT_DETAIL_HEADING } from './hangarScreen';
import {
  HANGAR_NEUTRAL_MARKER,
  HANGAR_STRONG_MARKER,
  HANGAR_WEAK_MARKER,
  buildHangarDetail,
  buildHangarScreenModel,
  savedBuildRowKey,
} from './hangarScreen';
import { buildHangarDeployment } from './hangarDeployment';

/** Deep, detached copy of a payload. */
function clonePayload(payload: HangarWarPayload): HangarWarPayload {
  return JSON.parse(JSON.stringify(payload)) as HangarWarPayload;
}

/** A payload on the authored ring 1, with `targetHexId`-free defaults. */
function basePayload(): HangarWarPayload {
  const payload = clonePayload(VALID_HANGAR_WAR_PAYLOAD);
  payload.ring = createRingState(1, GENERATED_RING_DEFINITIONS);
  payload.seed = GENERATED_RINGS_SEED;
  payload.hangar.unlockedHulls = ['hull-1'];
  payload.hangar.unlockedWeapons = ['spread'];
  payload.hangar.ownedModifiers = [];
  payload.hangar.activeHull = 'hull-1';
  payload.hangar.activeLoadout = { startingWeapons: ['spread'], modifiers: [] };
  payload.hangar.bankedMinerals = 0;
  payload.hangar.bankedCores = 0;
  payload.hangar.savedBuilds = undefined;
  return payload;
}

/** The catalogue entry for `id` (the facts a detail line must mirror). */
function entryFor(
  id: string,
  catalogue: readonly HangarEntry[] = HANGAR_CATALOGUE,
): HangarEntry {
  const entry = catalogue.find((candidate) => candidate.id === id);
  if (entry === undefined) throw new Error(`catalogue entry ${id} missing`);
  return entry;
}

/** A catalogue with a fifth weapon, so weapons + power-ups can exceed the cap. */
function wideCatalogue(): HangarEntry[] {
  const cluster = HANGAR_CATALOGUE.find(
    (entry): entry is StartingWeaponDefinition => entry.id === 'cluster',
  );
  if (cluster === undefined) throw new Error('cluster weapon entry missing');
  return [
    ...HANGAR_CATALOGUE,
    {
      ...cluster,
      id: 'cluster-2',
      name: 'Cluster II',
      weaponId: 'mortar' as WeaponId,
    },
  ];
}

/** The `blocked` power-up fixture: 5 weapons fill the cap, so `magnet` is cut. */
function blockedPowerUpPayload(): HangarWarPayload {
  const payload = createDefaultPayload(GENERATED_RINGS_SEED);
  payload.ring = createRingState(1, GENERATED_RING_DEFINITIONS);
  payload.seed = GENERATED_RINGS_SEED;
  payload.hangar.unlockedPowerUps = ['bomb', 'magnet'];
  payload.hangar.powerUpLevels = [
    { id: 'bomb', level: 2 },
    { id: 'magnet', level: 1 },
  ];
  payload.hangar.unlockedWeapons = ['spread', 'wave_laser', 'ricochet', 'cluster', 'cluster-2'];
  payload.hangar.activeLoadout = {
    startingWeapons: ['spread', 'wave_laser', 'ricochet', 'cluster', 'cluster-2'],
    modifiers: [],
    powerUps: ['bomb', 'magnet'],
  };
  payload.hangar.bankedMinerals = 5000;
  payload.hangar.bankedCores = 50;
  return payload;
}

describe('centre detail model (pure, AH-0MWW5JJLV000SK95)', () => {
  it('covers every unlock state with a heading, description and the row verdict', () => {
    const catalogue = wideCatalogue();
    const models = [
      // Owned + gated + unaffordable + upgradable/capped at various balances.
      buildHangarScreenModel(
        (() => {
          const p = basePayload();
          return p;
        })(),
        catalogue,
      ),
      buildHangarScreenModel(
        (() => {
          const p = basePayload();
          p.hangar.bankedMinerals = 5000;
          p.hangar.bankedCores = 50;
          p.hangar.unlockedWeapons = ['spread', 'ricochet'];
          p.hangar.ownedModifiers = ['hardened_plating'];
          p.hangar.weaponLevels = [{ id: 'spread', level: MAX_PERMANENT_LEVEL }];
          return p;
        })(),
        catalogue,
      ),
      buildHangarScreenModel(
        (() => {
          const p = blockedPowerUpPayload();
          return p;
        })(),
        catalogue,
      ),
    ];

    const states = new Set<string>();
    for (const model of models) {
      for (const row of model.unlockRows) {
        states.add(row.state);
        const detail = buildHangarDetail(model, row.key);
        expect(detail.heading, `${row.key} heading`).toBe(row.name);
        const text = detail.lines.join('\n');
        const entry = entryFor(row.id, catalogue);
        // The authored description is only rendered here (before this item it
        // was never read by the screen).
        expect(text, `${row.key} description`).toContain(entry.description);
        expect(text, `${row.key} state`).toContain(`State: ${row.actionLabel}`);
      }
    }

    // The table really covers every unlock state (not trivially a subset).
    expect(states).toEqual(
      new Set([
        'owned',
        'gated',
        'unaffordable',
        'buyable',
        'upgradable',
        'upgrade-unaffordable',
        'capped',
      ]),
    );
  });

  it('describes a hull with its defence, lives, speed, upgrades and granted skill', () => {
    const payload = basePayload();
    payload.hangar.unlockedHulls = ['hull-1', 'hull-2'];
    payload.hangar.activeHull = 'hull-2';
    const model = buildHangarScreenModel(payload);

    const detail = buildHangarDetail(model, 'hull:hull-2');
    const text = detail.lines.join('\n');
    const bulwark = entryFor('hull-2');
    expect(detail.heading).toBe(bulwark.name);
    expect(text).toContain(bulwark.description);
    expect(text).toContain('Defence 4');
    expect(text).toContain('Lives 4');
    expect(text).toContain('Speed');
    expect(text).toContain('Upgrades: armour 2');
    expect(text).toContain('Bot skill: Line-breaker +4 vs the-dawnbreaker');
    expect(text).toContain('State: EQUIPPED');
  });

  it('describes a weapon with its description, matchup, permanent level and equipped facts', () => {
    const payload = basePayload();
    payload.hangar.unlockedWeapons = [
      'spread',
      'wave_laser',
      'ricochet',
      'rear_guard',
    ];
    // Equip the whole owned set: unequipped weapons are priced `BUILD` rows,
    // while the equipped-side armoury facts belong to `LOADOUT` rows.
    payload.hangar.activeLoadout = {
      startingWeapons: ['spread', 'wave_laser', 'ricochet', 'rear_guard'],
      modifiers: [],
    };
    const model = buildHangarScreenModel(payload, HANGAR_CATALOGUE, {
      targetHexId: 'hex-r1-2',
    });

    const weak = buildHangarDetail(model, 'weapon:rear_guard');
    expect(weak.heading).toBe('Rear Guard');
    expect(weak.lines.join('\n')).toContain(entryFor('rear_guard').description);
    expect(weak.lines.join('\n')).toContain(`Matchup: ${HANGAR_WEAK_MARKER} RESISTED`);
    expect(weak.lines.join('\n')).toContain('Permanent level 1/');
    expect(weak.lines.join('\n')).toContain('State: EQUIPPED');
    // Equipped side: the weapon's current-level facts, with no next-level
    // delta and no price (parent AC3, asserted here rather than by convention).
    const equippedText = weak.lines.join('\n');
    expect(equippedText).toContain('Cadence:');
    expect(equippedText).not.toContain('→');
    expect(equippedText).not.toMatch(/price/i);

    const strong = buildHangarDetail(model, 'weapon:ricochet');
    expect(strong.lines.join('\n')).toContain(
      `Matchup: ${HANGAR_STRONG_MARKER} EFFECTIVE`,
    );
    expect(strong.lines.join('\n')).toContain('State: EQUIPPED');

    const neutral = buildHangarDetail(model, 'weapon:wave_laser');
    expect(neutral.lines.join('\n')).toContain(
      `Matchup: ${HANGAR_NEUTRAL_MARKER} NEUTRAL`,
    );
  });

  it('describes a BUILD equip row with its bought level, price and state (AH-0MXB1JDJH006S9YM)', () => {
    const payload = basePayload();
    // Plan-owned but not fitted: the row lives in the right-hand BUILD list.
    payload.hangar.unlockedWeapons = ['spread'];
    payload.hangar.ownedPlans = { weapons: ['wave_laser'], powerUps: [] };
    payload.hangar.weaponLevels = [{ id: 'wave_laser', level: 4 }];
    payload.hangar.bankedMinerals = 1_000;
    payload.hangar.bankedCores = 0;
    const model = buildHangarScreenModel(payload);

    const row = model.equipOptions.find((option) => option.id === 'wave_laser');
    expect(row, 'the plan-owned unbuilt weapon is a BUILD row').toBeDefined();

    const detail = buildHangarDetail(model, row!.key);
    const text = detail.lines.join('\n');
    expect(detail.heading).toBe('Wave Laser');
    expect(text).toContain(entryFor('wave_laser').description);
    // The same model field the row label uses, in the LOADOUT wording, so the
    // panel can never disagree with the row it describes (AC2).
    expect(detail.lines).toContain(`Permanent level 4/${MAX_PERMANENT_LEVEL}`);
    expect(text).toContain(`Per-sortie price: ${row!.priceLabel}`);
    expect(text).toContain('State: EQUIPPABLE');
  });

  it('adds the purchase-side next-level delta to a weapon unlock row', () => {
    const payload = basePayload();
    payload.hangar.unlockedWeapons = ['spread'];
    payload.hangar.activeLoadout = { startingWeapons: ['spread'], modifiers: [] };
    payload.hangar.weaponLevels = [{ id: 'spread', level: 2 }];
    payload.hangar.bankedMinerals = 5000;
    payload.hangar.bankedCores = 50;
    const model = buildHangarScreenModel(payload);

    const buy = buildHangarDetail(model, 'buy:spread');
    const text = buy.lines.join('\n');
    expect(text).toContain(entryFor('spread').description);
    // The purchase side lists exactly what the next level changes (from → to).
    const delta = buy.lines.find((line) => line.includes('→'));
    expect(delta, 'a real next-level delta on the purchase row').toBeDefined();
    expect(buy.lines).not.toContain('No further level');
  });

  it('states there is no further level on a capped weapon unlock row', () => {
    const payload = basePayload();
    payload.hangar.unlockedWeapons = ['spread'];
    payload.hangar.activeLoadout = { startingWeapons: ['spread'], modifiers: [] };
    payload.hangar.weaponLevels = [
      { id: 'spread', level: MAX_PERMANENT_LEVEL },
    ];
    payload.hangar.bankedMinerals = 5000;
    payload.hangar.bankedCores = 50;
    const model = buildHangarScreenModel(payload);

    const buy = buildHangarDetail(model, 'buy:spread');
    expect(buy.lines).toContain('No further level');
    // A capped row never invents an n → n+1 delta.
    expect(buy.lines.some((line) => line.includes('→'))).toBe(false);
  });

  it('spells a modifier effect in words, never a raw kind token', () => {
    const payload = basePayload();
    payload.hangar.ownedModifiers = ['hardened_plating'];
    const model = buildHangarScreenModel(payload);

    const detail = buildHangarDetail(model, 'build:modifier:hardened_plating');
    const text = detail.lines.join('\n');
    expect(text).toContain(entryFor('hardened_plating').description);
    expect(text).toContain('Effect: +1 starting life');
    expect(text).toContain('State: OFF');
  });

  it('describes a power-up with its description, level/cap and installed state', () => {
    const payload = basePayload();
    payload.hangar.unlockedPowerUps = ['bomb'];
    payload.hangar.powerUpLevels = [{ id: 'bomb', level: 2 }];
    payload.hangar.activeLoadout = {
      startingWeapons: ['spread'],
      modifiers: [],
      powerUps: ['bomb'],
    };
    payload.hangar.bankedMinerals = 5000;
    payload.hangar.bankedCores = 50;
    const model = buildHangarScreenModel(payload);

    const detail = buildHangarDetail(model, 'power-up:bomb');
    const text = detail.lines.join('\n');
    expect(text).toContain(entryFor('bomb').description);
    expect(text).toContain(`Permanent level 2/${MAX_PERMANENT_LEVEL}`);
    expect(text).toContain('State: INSTALLED');
  });

  it('marks a selected-but-trimmed power-up as BLOCKED', () => {
    const payload = blockedPowerUpPayload();
    const model = buildHangarScreenModel(payload, wideCatalogue());

    const blocked = model.buildOptions.find(
      (option) => option.kind === 'power-up' && option.option.blocked,
    );
    expect(blocked, 'a blocked power-up row').toBeDefined();
    const detail = buildHangarDetail(model, blocked!.key);
    expect(detail.lines.join('\n')).toContain('State: BLOCKED (slots full)');
    // It is a real power-up, so the catalogue description is present too.
    expect(detail.lines.join('\n')).toContain(
      entryFor(blocked!.id).description,
    );
  });

  it('describes a saved build and every saved-build verb', () => {
    const payload = basePayload();
    payload.hangar.savedBuilds = [
      {
        id: 'saved-1',
        name: 'Bruiser',
        hullId: 'hull-2',
        startingWeapons: ['spread', 'ricochet'],
        modifiers: ['hardened_plating'],
      },
    ];
    payload.hangar.unlockedHulls = ['hull-1', 'hull-2'];
    payload.hangar.unlockedWeapons = ['spread', 'ricochet'];
    payload.hangar.ownedModifiers = ['hardened_plating'];
    const model = buildHangarScreenModel(payload);

    const apply = buildHangarDetail(model, savedBuildRowKey('apply'));
    const text = apply.lines.join('\n');
    expect(text).toContain('Hull: Bulwark Hull');
    expect(text).toContain('Starting weapons: Spread, Ricochet');
    expect(text).toContain('Modifiers: Hardened Plating');

    const cycle = buildHangarDetail(model, 'build:cycle');
    expect(cycle.lines.join('\n')).toContain('Selected build: Bruiser');
    const rename = buildHangarDetail(model, savedBuildRowKey('rename'));
    expect(rename.lines.join('\n')).toContain('Rename “Bruiser”');
    const remove = buildHangarDetail(model, savedBuildRowKey('delete'));
    expect(remove.lines.join('\n')).toContain('Delete “Bruiser”');
    const save = buildHangarDetail(model, 'save-build');
    expect(save.lines.join('\n')).toContain('Capture the currently equipped ship');
  });

  it('describes the buildout, deploy, map and restart rows', () => {
    const payload = basePayload();
    payload.hangar.unlockedWeapons = ['spread', 'ricochet'];
    const model = buildHangarScreenModel(payload);

    expect(buildHangarDetail(model, 'buildout').heading).toContain('BUILDOUT');
    expect(buildHangarDetail(model, 'buildout').lines.join('\n')).toContain(
      'Equips:',
    );
    expect(buildHangarDetail(model, 'deploy').heading).toBe('DEPLOY');
    expect(buildHangarDetail(model, 'map').heading).toBe('HEX MAP');
    expect(buildHangarDetail(model, 'restart').heading).toBe('RESTART WAR');
    expect(buildHangarDetail(model, 'restart').lines.join('\n')).toContain(
      'Two-step confirm',
    );
  });

  it('falls back to the deployment summary the ▶ DEPLOY row launches', () => {
    const payload = basePayload();
    payload.hangar.unlockedWeapons = ['spread', 'ricochet'];
    const model = buildHangarScreenModel(payload);
    const deployment = buildHangarDeployment(payload);

    for (const key of [null, 'not-a-row'] as const) {
      const detail = buildHangarDetail(model, key);
      expect(detail.heading).toBe(HANGAR_DEPLOYMENT_DETAIL_HEADING);
      const text = detail.lines.join('\n');
      expect(text).toContain('Hull: Scrap Hull');
      expect(text).toContain(
        `Target: hex ${deployment.hexId} · aggression ${deployment.aggression}`,
      );
      expect(text).toContain(`level ${deployment.startLevel}`);
      // Built by the same pure deployment builder the launch uses.
      expect(deployment.startingWeapons).toContain('spread');
    }
  });

  it('invents no gameplay number: fact lines mirror the catalogue values', () => {
    const payload = basePayload();
    payload.hangar.unlockedHulls = ['hull-1', 'hull-2'];
    const model = buildHangarScreenModel(payload);
    const bulwark = entryFor('hull-2');
    if (bulwark.kind !== 'hull') throw new Error('hull-2 is not a hull');

    const text = buildHangarDetail(model, 'build:hull:hull-2').lines.join('\n');
    expect(text).toContain(`Defence ${bulwark.baseDefence}`);
    expect(text).toContain(`Lives ${bulwark.runStats.startingLives}`);
    expect(text).toContain(
      `Upgrades: armour ${bulwark.upgrades.armour}`
        + ` · firepower ${bulwark.upgrades.firepower}`
        + ` · systems ${bulwark.upgrades.systems}`,
    );
  });
});
