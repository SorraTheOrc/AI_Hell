/**
 * Equip/unequip handler wiring (parent AH-0MXB0G6V4002V0Z4 AC2/AC4/AC5, this
 * item AH-0MXB2CBIM006ZS1S).
 *
 * The two-list model proves *what* the `LOADOUT` / `BUILD` rows are; this suite
 * pins the **scene routes** that move a row between them, end to end through
 * the real `HangarScene`:
 *
 * - a `BUILD` weapon row is an explicit, priced build (`BUILD` → `LOADOUT`);
 * - a `LOADOUT` weapon row is a **scrap** (`LOADOUT` → `BUILD`) that credits
 *   exactly the price paid for that build, so an equip→unequip round trip never
 *   prints money;
 * - the free starter build is never scrapped and refunds `0`;
 * - a hull is a single-slot kind: equipping one de-selects the previous hull,
 *   whose row moves to `BUILD`, for free;
 * - power-up and modifier rows toggle between the lists for free;
 * - every route persists through the one store write and never spends minerals
 *   on a list move.
 *
 * Written against the shipped scene and the shipped economy helpers, so the
 * screen can never re-price a move or invent a second ownership rule.
 */

import { afterEach, describe, expect, it } from 'vitest';

import { advanceGame, bootScene, type BootedGame } from '../../test/gameHarness';
import { equipPrice, findHangarEntry } from '../../core/hangarWar/hangarEconomy';
import { createRingState } from '../../core/hangarWar/hexRing';
import {
  HANGAR_WAR_STORAGE_KEY,
  createDefaultPayload,
  parseHangarWarPayload,
} from '../../core/hangarWar/hangarWarStore';
import type {
  HangarWarPayload,
  HangarWarStorage,
} from '../../core/hangarWar/types';
import { GENERATED_RING_DEFINITIONS,
  GENERATED_RINGS_SEED,
} from '../../core/hangarWar/__fixtures__/generatedRings';
import { HANGAR_SCENE_KEY, HangarScene } from '../HangarScene';

/** Deep, detached copy of a payload. */
function clonePayload(payload: HangarWarPayload): HangarWarPayload {
  return JSON.parse(JSON.stringify(payload)) as HangarWarPayload;
}

/** A deterministic in-memory storage adapter that counts writes. */
interface CountingStorage extends HangarWarStorage {
  entries: Map<string, string>;
  writes: number;
}

function memoryStorage(initial?: HangarWarPayload): CountingStorage {
  const entries = new Map<string, string>();
  if (initial) entries.set(HANGAR_WAR_STORAGE_KEY, JSON.stringify(initial));
  const storage: CountingStorage = {
    entries,
    writes: 0,
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => {
      storage.writes += 1;
      entries.set(key, value);
    },
    removeItem: (key) => {
      entries.delete(key);
    },
  };
  return storage;
}

/** The persisted payload read back through the versioned parser. */
function persisted(storage: CountingStorage): HangarWarPayload {
  const raw = storage.entries.get(HANGAR_WAR_STORAGE_KEY);
  expect(raw, 'nothing was persisted').toBeDefined();
  const parsed = parseHangarWarPayload(JSON.parse(raw!));
  expect(parsed).not.toBeNull();
  return parsed!;
}

/** The shipped per-sortie build price of a catalogue weapon. */
function buildPrice(id: string): number {
  const entry = findHangarEntry(id);
  expect(entry, `no catalogue entry ${id}`).not.toBeNull();
  return equipPrice(entry!).minerals;
}

/**
 * A fully-materialised ring with one equipped and one spare item of every kind
 * so each route has a row to activate. `wave_laser` is a **plan-owned, unbuilt**
 * weapon (a priced `BUILD` row); `spread` is the equipped starter; the hull,
 * power-up and modifier each own a spare.
 */
function equipPayload(): HangarWarPayload {
  const payload = createDefaultPayload(GENERATED_RINGS_SEED);
  // A full ring: boot must not materialise (and so must not write) before the
  // first player action.
  payload.ring = createRingState(1, GENERATED_RING_DEFINITIONS);
  const hangar = payload.hangar;
  hangar.bankedMinerals = 1_000;
  hangar.bankedCores = 10;
  hangar.starterWeaponId = 'spread';
  hangar.unlockedWeapons = ['spread'];
  hangar.unlockedHulls = ['hull-1', 'hull-2'];
  hangar.activeHull = 'hull-1';
  hangar.ownedModifiers = ['hardened_plating', 'anti_maw_plating'];
  hangar.unlockedPowerUps = ['bomb', 'magnet'];
  hangar.powerUpLevels = [
    { id: 'bomb', level: 1 },
    { id: 'magnet', level: 1 },
  ];
  hangar.ownedPlans = {
    weapons: ['wave_laser', 'ricochet'],
    powerUps: ['bomb', 'magnet'],
  };
  hangar.activeLoadout = {
    startingWeapons: ['spread'],
    modifiers: ['hardened_plating'],
    powerUps: ['bomb'],
  };
  return payload;
}

describe('equip/unequip handler wiring (AH-0MXB2CBIM006ZS1S)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    window.localStorage.clear();
  });

  /** Boots the hangar with the given launch data and returns the live scene. */
  async function bootHangar(data?: {
    payload?: HangarWarPayload;
    storage?: HangarWarStorage | null;
  }): Promise<HangarScene> {
    booted = await bootScene([HangarScene]);
    booted.game.scene.start(HANGAR_SCENE_KEY, data);
    await advanceGame(booted.game, 200);
    return booted.game.scene.getScene(HANGAR_SCENE_KEY) as HangarScene;
  }

  /** Dispatches a keydown through the scene keyboard plugin (as a user would). */
  function pressKey(scene: HangarScene, event: Partial<KeyboardEvent>): void {
    scene.input.keyboard!.emit('keydown', {
      repeat: false,
      preventDefault: () => {},
      ...event,
    } as KeyboardEvent);
  }

  /** The rendered row for a key. */
  function rowFor(scene: HangarScene, key: string) {
    const row = scene.getRows().find((entry) => entry.key === key);
    expect(row, `row "${key}" not rendered`).toBeDefined();
    return row!;
  }

  it('builds and fits a plan-owned weapon for one sortie at the shipped 50% price (BUILD → LOADOUT)', async () => {
    const initial = equipPayload();
    const storage = memoryStorage(initial);
    const scene = await bootHangar({ storage });

    // The plan-owned, unbuilt weapon is a priced `BUILD` row, never a `LOADOUT`
    // one (it has not been built).
    expect(rowFor(scene, 'equip:wave_laser').label).toContain('BUILD');
    expect(rowFor(scene, 'equip:wave_laser').label).toContain(
      `${buildPrice('wave_laser')} min`,
    );
    expect(scene.getRows().some((row) => row.key === 'weapon:wave_laser')).toBe(
      false,
    );

    expect(scene.focusRow('equip:wave_laser')).toBe(true);
    pressKey(scene, { key: 'Enter' });

    const price = buildPrice('wave_laser');
    // The explicit build is the one action that spends: exactly the 50 % price.
    expect(scene.getPayload().hangar.bankedMinerals).toBe(1_000 - price);
    expect(scene.getPayload().hangar.activeLoadout.startingWeapons).toEqual([
      'spread',
      'wave_laser',
    ]);
    // The paid price is remembered so a later scrap refunds exactly it.
    expect(scene.getPayload().hangar.paidBuilds).toEqual([
      { id: 'wave_laser', minerals: price },
    ]);
    // The build lands in the owned set as well as the loadout.
    expect(scene.getPayload().hangar.unlockedWeapons).toContain('wave_laser');

    // The row moved `BUILD` → `LOADOUT` in one action.
    expect(rowFor(scene, 'weapon:wave_laser').label).toContain('EQUIPPED');
    expect(scene.getRows().some((row) => row.key === 'equip:wave_laser')).toBe(
      false,
    );

    // Persisted through the one store write; the spend and the fit cannot land
    // separately.
    expect(storage.writes).toBe(1);
    const stored = persisted(storage);
    expect(stored.hangar.bankedMinerals).toBe(1_000 - price);
    expect(stored.hangar.activeLoadout.startingWeapons).toEqual([
      'spread',
      'wave_laser',
    ]);
    expect(stored.hangar.paidBuilds).toEqual([
      { id: 'wave_laser', minerals: price },
    ]);
  });

  it('scraps a fitted weapon, credits exactly the paid build price and keeps the plan (LOADOUT → BUILD)', async () => {
    const initial = equipPayload();
    const price = buildPrice('wave_laser');
    // Pretend the player already built `wave_laser` this sortie.
    initial.hangar.unlockedWeapons = ['spread', 'wave_laser'];
    initial.hangar.activeLoadout.startingWeapons = ['spread', 'wave_laser'];
    initial.hangar.paidBuilds = [{ id: 'wave_laser', minerals: price }];
    initial.hangar.weaponLevels = [{ id: 'wave_laser', level: 3 }];
    const storage = memoryStorage(initial);
    const scene = await bootHangar({ storage });

    expect(rowFor(scene, 'weapon:wave_laser').label).toContain('EQUIPPED');
    expect(scene.focusRow('weapon:wave_laser')).toBe(true);
    pressKey(scene, { key: 'Enter' });

    // The build is scrapped (left the loadout and the owned set) ...
    expect(scene.getPayload().hangar.activeLoadout.startingWeapons).toEqual([
      'spread',
    ]);
    expect(scene.getPayload().hangar.unlockedWeapons).not.toContain(
      'wave_laser',
    );
    // ... the minerals actually paid for it are credited back ...
    expect(scene.getPayload().hangar.bankedMinerals).toBe(1_000 + price);
    expect(scene.getPayload().hangar.paidBuilds ?? []).toEqual([]);
    // ... and the permanent plan and its level survive untouched.
    expect(scene.getPayload().hangar.ownedPlans?.weapons).toContain(
      'wave_laser',
    );
    expect(scene.getPayload().hangar.weaponLevels).toEqual([
      { id: 'wave_laser', level: 3 },
    ]);

    // The scrapped weapon reappears in `BUILD` at its rebuild price.
    expect(rowFor(scene, 'equip:wave_laser').actionable).toBe(true);
    expect(rowFor(scene, 'equip:wave_laser').label).toContain(
      `${price} min`,
    );
    expect(scene.getRows().some((row) => row.key === 'weapon:wave_laser')).toBe(
      false,
    );
    // Focus follows the row into `BUILD`, so the player can re-fit in one key.
    expect(scene.getFocusedKey()).toBe('equip:wave_laser');

    expect(storage.writes).toBe(1);
    const stored = persisted(storage);
    expect(stored.hangar.bankedMinerals).toBe(1_000 + price);
    expect(stored.hangar.activeLoadout.startingWeapons).toEqual(['spread']);
    expect(stored.hangar.ownedPlans?.weapons).toContain('wave_laser');
    expect(stored.hangar.weaponLevels).toEqual([
      { id: 'wave_laser', level: 3 },
    ]);
  });

  it('never prints money on an equip → unequip round trip', async () => {
    const storage = memoryStorage(equipPayload());
    const scene = await bootHangar({ storage });
    const before = scene.getPayload().hangar.bankedMinerals;

    expect(scene.focusRow('equip:wave_laser')).toBe(true);
    pressKey(scene, { key: 'Enter' });
    expect(scene.getPayload().hangar.bankedMinerals).toBe(
      before - buildPrice('wave_laser'),
    );

    expect(scene.focusRow('weapon:wave_laser')).toBe(true);
    pressKey(scene, { key: 'Enter' });

    // Exactly what was paid comes back: no profit, no loss.
    expect(scene.getPayload().hangar.bankedMinerals).toBe(before);
    expect(scene.getPayload().hangar.paidBuilds ?? []).toEqual([]);
    expect(persisted(storage).hangar.bankedMinerals).toBe(before);
  });

  it('unequips the free starter without scrapping ownership and refunds nothing', async () => {
    const storage = memoryStorage(equipPayload());
    const scene = await bootHangar({ storage });
    const before = scene.getPayload().hangar.bankedMinerals;

    expect(scene.focusRow('weapon:spread')).toBe(true);
    pressKey(scene, { key: 'Enter' });

    // The starter's loadout slot is removed and it moves to `BUILD` ...
    expect(scene.getPayload().hangar.activeLoadout.startingWeapons).toEqual([]);
    expect(rowFor(scene, 'equip:spread').actionable).toBe(true);
    // ... but it is never scrapped (still owned) and there is nothing to refund.
    expect(scene.getPayload().hangar.unlockedWeapons).toContain('spread');
    expect(scene.getPayload().hangar.bankedMinerals).toBe(before);
    expect(persisted(storage).hangar.unlockedWeapons).toContain('spread');
  });

  it('moves a single-slot hull for free, de-selecting the previously equipped hull', async () => {
    const storage = memoryStorage(equipPayload());
    const scene = await bootHangar({ storage });
    const before = scene.getPayload().hangar.bankedMinerals;

    expect(rowFor(scene, 'hull:hull-1').label).toContain('EQUIPPED');
    expect(scene.focusRow('build:hull:hull-2')).toBe(true);
    pressKey(scene, { key: 'Enter' });

    // The new hull is the only equipped hull; the old one moved to `BUILD` and
    // no salvage changed hands.
    expect(scene.getPayload().hangar.activeHull).toBe('hull-2');
    expect(rowFor(scene, 'hull:hull-2').label).toContain('EQUIPPED');
    expect(rowFor(scene, 'build:hull:hull-1').actionable).toBe(true);
    expect(scene.getPayload().hangar.bankedMinerals).toBe(before);

    expect(storage.writes).toBe(1);
    const stored = persisted(storage);
    expect(stored.hangar.activeHull).toBe('hull-2');
    expect(stored.hangar.bankedMinerals).toBe(before);
  });

  it('toggles a power-up between the lists for free and persists it', async () => {
    const storage = memoryStorage(equipPayload());
    const scene = await bootHangar({ storage });
    const before = scene.getPayload().hangar.bankedMinerals;

    // Move the spare `magnet` from BUILD → LOADOUT.
    expect(scene.focusRow('build:power-up:magnet')).toBe(true);
    pressKey(scene, { key: 'Enter' });
    expect(scene.getPayload().hangar.activeLoadout.powerUps).toEqual([
      'bomb',
      'magnet',
    ]);
    expect(rowFor(scene, 'power-up:magnet').label).toContain('EQUIPPED');
    // A list move never spends.
    expect(scene.getPayload().hangar.bankedMinerals).toBe(before);

    // ... and back again, LOADOUT → BUILD.
    expect(scene.focusRow('power-up:magnet')).toBe(true);
    pressKey(scene, { key: 'Enter' });
    expect(scene.getPayload().hangar.activeLoadout.powerUps).toEqual(['bomb']);
    expect(rowFor(scene, 'build:power-up:magnet').label).toContain('OFF');
    expect(scene.getPayload().hangar.bankedMinerals).toBe(before);

    expect(storage.writes).toBe(2);
    expect(persisted(storage).hangar.activeLoadout.powerUps).toEqual(['bomb']);
    // Power-up ownership is permanent: it never leaves the owned set.
    expect(persisted(storage).hangar.unlockedPowerUps).toEqual([
      'bomb',
      'magnet',
    ]);
  });

  it('toggles a modifier between the lists for free and persists it', async () => {
    const storage = memoryStorage(equipPayload());
    const scene = await bootHangar({ storage });
    const before = scene.getPayload().hangar.bankedMinerals;

    expect(scene.focusRow('build:modifier:anti_maw_plating')).toBe(true);
    pressKey(scene, { key: 'Enter' });
    expect(scene.getPayload().hangar.activeLoadout.modifiers).toEqual([
      'hardened_plating',
      'anti_maw_plating',
    ]);
    expect(scene.getPayload().hangar.bankedMinerals).toBe(before);

    expect(scene.focusRow('modifier:hardened_plating')).toBe(true);
    pressKey(scene, { key: 'Enter' });
    expect(scene.getPayload().hangar.activeLoadout.modifiers).toEqual([
      'anti_maw_plating',
    ]);
    expect(scene.getPayload().hangar.bankedMinerals).toBe(before);

    expect(storage.writes).toBe(2);
    expect(persisted(storage).hangar.activeLoadout.modifiers).toEqual([
      'anti_maw_plating',
    ]);
    // Modifier ownership is unchanged by the move.
    expect(persisted(storage).hangar.ownedModifiers).toEqual([
      'hardened_plating',
      'anti_maw_plating',
    ]);
  });

  it('never offers a BUILD weapon whose plan is unowned, and offers no route to spend on it', async () => {
    // `ricochet` has a plan here; strip it so only the build id could ever
    // imply ownership — and make sure it is not in the owned set either.
    const initial = clonePayload(equipPayload());
    initial.hangar.ownedPlans = {
      weapons: ['wave_laser'],
      powerUps: ['bomb', 'magnet'],
    };
    initial.hangar.unlockedWeapons = ['spread'];
    const scene = await bootHangar({ payload: initial, storage: null });

    expect(
      scene.getRows().some((row) => row.key === 'equip:ricochet'),
    ).toBe(false);
    expect(scene.focusRow('equip:ricochet')).toBe(false);
  });
});
