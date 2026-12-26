/**
 * Versioned hangar-war store tests (AH-0MVUXC0M5007LCGV).
 *
 * The store is the persistence foundation every other hangar/ring item reads
 * and writes through (GDD §6.6, `docs/OUTER_LOOP_CANDIDATES.md` Candidate D
 * *Persistence and save model*), so this suite pins the three promises that
 * make it safe:
 *
 * 1. **One versioned key** holding the hangar **and** the ring, written and
 *    read through an injected store (no unit test here touches the browser).
 * 2. **Defensive parse** — corrupt JSON, wrong shapes, unknown versions and
 *    out-of-range values never throw, and never silently wipe a valid hangar.
 * 3. **Migration** — a hangar-only (pre-ring) save loads as "hangar at its
 *    last valid state, empty ring", stamped with the current version, and a
 *    partial ring is never discarded.
 * 4. **Special-mission state** — the ring-2 special mission's captured
 *    `hull-3` grant round-trips without loss, a legacy save written before it
 *    landed migrates by field presence (no version bump) and a structurally
 *    broken save is still rejected whole (AH-0MWF0CRGE000T6HJ).
 *
 * The corrupt/hangar-only/partial-ring samples come from the shared fixtures
 * (`./fixtures`), so the store is tested against exactly the payload contract
 * the fixtures (and later the gym and the game) are written against.
 */

import { describe, expect, it, vi } from 'vitest';

import { normaliseSeed } from '../rng';
import {
  CORRUPT_PAYLOAD_SAMPLES,
  HANGAR_ONLY_PAYLOAD,
  PARTIAL_RING_PAYLOAD,
  VALID_HANGAR_WAR_PAYLOAD,
  serialisePayload,
} from './fixtures';
import {
  DEFAULT_HULL_ID,
  DEFAULT_RING_INDEX,
  DEFAULT_STARTING_WEAPON_ID,
  HANGAR_WAR_STORAGE_KEY,
  HANGAR_WAR_VERSION,
  buyHangarUpgrade,
  clearHangarWarPayload,
  createDefaultPayload,
  hasHangarWarPayload,
  loadHangarWarPayload,
  parseHangarWarPayload,
  saveHangarWarPayload,
} from './hangarWarStore';
import {
  DEFENDER_UPGRADE_WEIGHTS,
  MAX_PERMANENT_LEVEL,
  buy,
  findHangarEntry,
  hangarPermanentLevels,
  resolveActiveLoadout,
  resolvePlayerStrength,
} from './hangarEconomy';
import { MAX_LEVEL } from '../GameState';
import {
  defenderHasPersistedUpgrades,
  frontierClockFor,
  hexAggressionEligibleToReceive,
  runFrontierTick,
} from './hexDefence';
import { EVOLUTION_MIN_HALF_LEVEL } from '../../utils/weaponEvolutions';
import { drawStarterWeaponId, resolveStarterWeaponId } from './starterWeapon';
import * as starterWeaponModule from './starterWeapon';
import { materialiseRing, openNextRing } from './captureCycle';
import { ringDefinitionsFor } from './hexRing';
import { createInMemoryHangarWarStorage } from './storage';
import type { HangarWarPayload, HangarWarStorage } from './types';

/** Storage pre-seeded with raw text exactly as a browser would hand it back. */
function storageWithRaw(raw: string) {
  return createInMemoryHangarWarStorage({ [HANGAR_WAR_STORAGE_KEY]: raw });
}

/** Loads raw stored text through the store (the corrupt-save entry point). */
function loadRaw(raw: string): HangarWarPayload | null {
  return loadHangarWarPayload(storageWithRaw(raw));
}

/** Deep copy of the valid fixture as the loose record a corrupt save is. */
function validRecord(): Record<string, unknown> {
  return JSON.parse(serialisePayload(VALID_HANGAR_WAR_PAYLOAD)) as Record<string, unknown>;
}

function recordOf(value: unknown): Record<string, unknown> {
  return value as Record<string, unknown>;
}

function hangarRecord(payload: Record<string, unknown>): Record<string, unknown> {
  return recordOf(payload.hangar);
}

function hexRecords(payload: Record<string, unknown>): Array<Record<string, unknown>> {
  return recordOf(payload.ring).hexes as Array<Record<string, unknown>>;
}

describe('hangar-war store surface (AH-0MVUXC0M5007LCGV)', () => {
  it('uses its own versioned key alongside the four shipped saves', () => {
    // GDD §6.6 — the fifth key, next to the leaderboard/settings/checkpoint/
    // last-session saves, so the hangar war can never share a payload.
    expect(HANGAR_WAR_STORAGE_KEY).toBe('ai_hell_hangar_war');
    expect(HANGAR_WAR_VERSION).toBe(1);
  });

  it('starts the fleet minimal with no free slot weapon (cannon only)', () => {
    const payload = createDefaultPayload(7);

    // No starter is recorded: a fresh war is granted no free slot weapon
    // (AH-0MXBCFE36007SV9C).
    expect(payload.hangar.starterWeaponId).toBeUndefined();
    expect(payload).toEqual({
      version: HANGAR_WAR_VERSION,
      seed: 7,
      hangar: {
        bankedMinerals: 0,
        bankedCores: 0,
        unlockedHulls: [DEFAULT_HULL_ID],
        // The only free weapon is the always-mounted `cannon`, which takes no
        // hangar slot, so no catalogue weapon is owned on a fresh war.
        unlockedWeapons: [],
        ownedModifiers: [],
        // The canonical power-up owned set is empty on a fresh war.
        unlockedPowerUps: [],
        // Nothing is evolved until an evolution is bought (AH-0MX4WTJVP009TPT5).
        unlockedEvolutions: [],
        activeHull: DEFAULT_HULL_ID,
        // Nothing is auto-equipped, so the first deployment is cannon-only.
        activeLoadout: { startingWeapons: [], modifiers: [] },
      },
      ring: { ringIndex: DEFAULT_RING_INDEX, hexes: [] },
      pendingAttacks: [],
      bestScore: 0,
      frontierTick: 0,
    });
  });

  it('normalises the seed like every other seeded stream', () => {
    expect(createDefaultPayload().seed).toBe(0);
    expect(createDefaultPayload(-1).seed).toBe(normaliseSeed(-1));
    expect(createDefaultPayload(1.9).seed).toBe(normaliseSeed(1.9));
    expect(createDefaultPayload(Number.POSITIVE_INFINITY).seed).toBe(0);
  });

  it('returns a fresh, independently mutable payload every call', () => {
    const first = createDefaultPayload(3);
    first.hangar.unlockedHulls.push('hull-2');
    first.hangar.activeLoadout.startingWeapons.push(DEFAULT_STARTING_WEAPON_ID);
    first.ring.hexes.push({
      id: 'hex-1',
      q: 1,
      r: 0,
      held: false,
      aggression: 0,
      defender: null,
      bossDefeated: false,
      grantedWeapon: null,
    });

    const second = createDefaultPayload(3);
    expect(second.hangar.unlockedHulls).toEqual([DEFAULT_HULL_ID]);
    // A fresh payload auto-equips nothing; the mutation above must not leak
    // into a second, independent payload from the same seed.
    expect(second.hangar.activeLoadout.startingWeapons).toEqual([]);
    expect(second.ring.hexes).toEqual([]);
  });
});

describe('hangar-war store round-trip', () => {
  it('saves and loads the full payload unchanged under one key', () => {
    const storage = createInMemoryHangarWarStorage();

    expect(saveHangarWarPayload(VALID_HANGAR_WAR_PAYLOAD, storage)).toBe(true);
    expect(storage.keys()).toEqual([HANGAR_WAR_STORAGE_KEY]);
    expect(loadHangarWarPayload(storage)).toEqual(VALID_HANGAR_WAR_PAYLOAD);
    expect(hasHangarWarPayload(storage)).toBe(true);
  });

  it('keeps a persisted loadout that names owned weapons (no migration reset)', () => {
    // AH-0MVZJ6V1J001DA9D: the empty default must not migrate an existing save
    // back to empty — a loadout the player already set is kept as written.
    const storage = createInMemoryHangarWarStorage();
    const saved: HangarWarPayload = {
      ...VALID_HANGAR_WAR_PAYLOAD,
      hangar: {
        ...VALID_HANGAR_WAR_PAYLOAD.hangar,
        activeLoadout: {
          startingWeapons: [
            DEFAULT_STARTING_WEAPON_ID,
            'wave_laser',
            'not_a_weapon',
          ],
          modifiers: [],
        },
      },
    };

    saveHangarWarPayload(saved, storage);
    const loaded = loadHangarWarPayload(storage);

    // The store keeps the ids it was given (unknown-id resolution belongs to
    // the economy), so an owned selection is never silently emptied.
    expect(loaded?.hangar.activeLoadout.startingWeapons).toEqual([
      DEFAULT_STARTING_WEAPON_ID,
      'wave_laser',
      'not_a_weapon',
    ]);
  });

  it('round-trips a partial ring without padding or discarding hexes', () => {    const storage = createInMemoryHangarWarStorage();
    const hexIds = PARTIAL_RING_PAYLOAD.ring.hexes.map((hex) => hex.id);

    saveHangarWarPayload(PARTIAL_RING_PAYLOAD, storage);
    const loaded = loadHangarWarPayload(storage);

    expect(loaded).toEqual(PARTIAL_RING_PAYLOAD);
    expect(loaded?.ring.hexes.map((hex) => hex.id)).toEqual(hexIds);
    expect(loaded?.ring.ringIndex).toBe(PARTIAL_RING_PAYLOAD.ring.ringIndex);
  });

  it('writes one JSON blob stamped with the current version', () => {
    const storage = createInMemoryHangarWarStorage();

    saveHangarWarPayload({ ...VALID_HANGAR_WAR_PAYLOAD, version: 0 }, storage);

    const raw = storage.getItem(HANGAR_WAR_STORAGE_KEY) as string;
    expect(raw).toBeTypeOf('string');
    expect(JSON.parse(raw)).toEqual(VALID_HANGAR_WAR_PAYLOAD);
    expect(JSON.parse(raw)).toMatchObject({ version: HANGAR_WAR_VERSION });
  });

  it('replaces the previous save on overwrite', () => {
    const storage = createInMemoryHangarWarStorage();

    saveHangarWarPayload(VALID_HANGAR_WAR_PAYLOAD, storage);
    saveHangarWarPayload(PARTIAL_RING_PAYLOAD, storage);

    expect(loadHangarWarPayload(storage)).toEqual(PARTIAL_RING_PAYLOAD);
    expect(storage.size).toBe(1);
  });

  it('round-trips the default payload a new game starts from', () => {
    const storage = createInMemoryHangarWarStorage();
    const defaults = createDefaultPayload(42);

    saveHangarWarPayload(defaults, storage);

    expect(loadHangarWarPayload(storage)).toEqual(defaults);
  });

  it('grants ring-2 hull training to a save that already holds the ids (no migration)', () => {
    // AC6 (AH-0MWWARIW6003F7OV): a save written before the fix already carries
    // the three ids in `ownedModifiers`. On load the modelled effect is present
    // through the shipped pure rule, with no migration and no new field, and
    // the payload is written back byte-identical.
    const hullTrainingIds = [
      'armour-plating',
      'systems-upgrade',
      'firepower-up',
    ];
    const withTraining: HangarWarPayload = {
      ...VALID_HANGAR_WAR_PAYLOAD,
      hangar: {
        ...VALID_HANGAR_WAR_PAYLOAD.hangar,
        ownedModifiers: hullTrainingIds,
      },
    };
    const withoutTraining: HangarWarPayload = {
      ...VALID_HANGAR_WAR_PAYLOAD,
      hangar: {
        ...VALID_HANGAR_WAR_PAYLOAD.hangar,
        ownedModifiers: [],
      },
    };

    const storage = createInMemoryHangarWarStorage();
    saveHangarWarPayload(withTraining, storage);
    const loaded = loadHangarWarPayload(storage);

    expect(loaded).toEqual(withTraining);
    // Measurable on load: exactly the three bucket weights, read from the
    // shared weight table rather than restated.
    const totalWeight =
      DEFENDER_UPGRADE_WEIGHTS.armour +
      DEFENDER_UPGRADE_WEIGHTS.firepower +
      DEFENDER_UPGRADE_WEIGHTS.systems;
    expect(resolvePlayerStrength(loaded!.hangar)).toBe(
      resolvePlayerStrength(withoutTraining.hangar) + totalWeight,
    );

    // Written back byte-identical: no migration, no schema change, no field.
    const firstRaw = storage.getItem(HANGAR_WAR_STORAGE_KEY);
    saveHangarWarPayload(loaded!, storage);
    expect(storage.getItem(HANGAR_WAR_STORAGE_KEY)).toBe(firstRaw);
  });

  it('leaves a save holding no hull-training ids unchanged', () => {
    const storage = createInMemoryHangarWarStorage();
    saveHangarWarPayload(VALID_HANGAR_WAR_PAYLOAD, storage);
    const loaded = loadHangarWarPayload(storage);

    expect(loaded).toEqual(VALID_HANGAR_WAR_PAYLOAD);
    expect(resolvePlayerStrength(loaded!.hangar)).toBe(
      resolvePlayerStrength(VALID_HANGAR_WAR_PAYLOAD.hangar),
    );
  });
});

describe('hangar-war store injection', () => {
  it('reads and writes only through the injected storage', () => {
    const seeded = storageWithRaw(serialisePayload(VALID_HANGAR_WAR_PAYLOAD));
    const untouched = createInMemoryHangarWarStorage();

    expect(loadHangarWarPayload(seeded)).toEqual(VALID_HANGAR_WAR_PAYLOAD);
    expect(saveHangarWarPayload(VALID_HANGAR_WAR_PAYLOAD, untouched)).toBe(true);
    expect(seeded.size).toBe(1);
    expect(untouched.size).toBe(1);
  });

  it('treats an absent save as no payload and clears only its own key', () => {
    const storage = createInMemoryHangarWarStorage({ other: 'kept' });

    expect(loadHangarWarPayload(storage)).toBeNull();
    expect(hasHangarWarPayload(storage)).toBe(false);

    saveHangarWarPayload(VALID_HANGAR_WAR_PAYLOAD, storage);
    expect(hasHangarWarPayload(storage)).toBe(true);

    clearHangarWarPayload(storage);
    expect(hasHangarWarPayload(storage)).toBe(false);
    expect(loadHangarWarPayload(storage)).toBeNull();
    expect(storage.snapshot()).toEqual({ other: 'kept' });
  });

  it('degrades gracefully when no storage is available at all', () => {
    expect(loadHangarWarPayload(null)).toBeNull();
    expect(hasHangarWarPayload(null)).toBe(false);
    expect(saveHangarWarPayload(VALID_HANGAR_WAR_PAYLOAD, null)).toBe(false);
    expect(() => clearHangarWarPayload(null)).not.toThrow();
  });

  it('never throws when the storage itself does', () => {
    const broken: HangarWarStorage = {
      getItem() {
        throw new Error('storage denied');
      },
      setItem() {
        throw new Error('storage denied');
      },
      removeItem() {
        throw new Error('storage denied');
      },
    };

    expect(loadHangarWarPayload(broken)).toBeNull();
    expect(hasHangarWarPayload(broken)).toBe(false);
    expect(saveHangarWarPayload(VALID_HANGAR_WAR_PAYLOAD, broken)).toBe(false);
    expect(() => clearHangarWarPayload(broken)).not.toThrow();
  });
});

/** The documented outcome of one corrupt fixture sample. */
interface CorruptOutcome {
  /** `true` when the whole payload is unusable and loads as `null`. */
  readonly rejected: boolean;
  /** Extra assertions for a payload the parser salvages. */
  readonly assertSalvaged?: (payload: HangarWarPayload) => void;
}

/**
 * One documented outcome per {@link CORRUPT_PAYLOAD_SAMPLES} row.
 *
 * The split is deliberate and is the store's contract: a payload that cannot
 * be *identified* (unparseable JSON, not an object, unknown version, no
 * hangar) loads as `null` and the stored bytes are left untouched; a payload
 * whose shape is usable but whose values are not is salvaged field by field,
 * so a valid hangar is never wiped and a valid hex is never dropped.
 */
const CORRUPT_OUTCOMES: Readonly<Record<string, CorruptOutcome>> = {
  'invalid-json': { rejected: true },
  'json-null': { rejected: true },
  'json-array': { rejected: true },
  'json-scalar': { rejected: true },
  // A save from an incompatible build is not guessed at — it is rejected
  // whole, and never rewritten, so a newer build can still read it.
  'unknown-version': { rejected: true },
  'negative-banked-minerals': {
    rejected: false,
    assertSalvaged: (payload) => {
      expect(payload.hangar.bankedMinerals).toBe(0);
      expect(payload.hangar.unlockedHulls).toEqual(
        VALID_HANGAR_WAR_PAYLOAD.hangar.unlockedHulls,
      );
      expect(payload.ring.hexes).toHaveLength(2);
    },
  },
  'non-numeric-aggression': {
    rejected: false,
    assertSalvaged: (payload) => {
      expect(payload.ring.hexes).toHaveLength(2);
      expect(payload.ring.hexes[0].aggression).toBe(0);
      // The rest of the hex survives: only the corrupt value is defaulted.
      expect(payload.ring.hexes[0].held).toBe(true);
      expect(payload.ring.hexes[0].defender?.defenceRating).toBe(7);
    },
  },
  'hex-missing-axial-coordinates': {
    rejected: false,
    assertSalvaged: (payload) => {
      // The unusable hex is dropped; the rest of the partial ring is kept.
      expect(payload.ring.hexes.map((hex) => hex.id)).toEqual(['hex-2']);
    },
  },
  'ring-not-an-object': {
    rejected: false,
    assertSalvaged: (payload) => {
      expect(payload.hangar).toEqual(VALID_HANGAR_WAR_PAYLOAD.hangar);
      expect(payload.ring).toEqual({ ringIndex: DEFAULT_RING_INDEX, hexes: [] });
    },
  },
  'pending-attacks-not-a-list': {
    rejected: false,
    assertSalvaged: (payload) => {
      expect(payload.pendingAttacks).toEqual([]);
      expect(payload.ring.hexes).toHaveLength(2);
      expect(payload.hangar).toEqual(VALID_HANGAR_WAR_PAYLOAD.hangar);
    },
  },
};

describe('hangar-war store defensive parse (corrupt saves)', () => {
  it('documents an outcome for every corrupt fixture sample', () => {
    expect(Object.keys(CORRUPT_OUTCOMES).sort()).toEqual(
      CORRUPT_PAYLOAD_SAMPLES.map((sample) => sample.label).sort(),
    );
  });

  it.each(CORRUPT_PAYLOAD_SAMPLES.map((sample) => [sample.label, sample] as const))(
    'corrupt sample "%s" never throws and loads defensively',
    (_label, sample) => {
      const outcome = CORRUPT_OUTCOMES[sample.label];
      expect(outcome, `no outcome documented for ${sample.label}`).toBeDefined();

      const storage = storageWithRaw(sample.raw);
      expect(() => loadHangarWarPayload(storage)).not.toThrow();
      const loaded = loadHangarWarPayload(storage);

      if (outcome.rejected) {
        expect(loaded).toBeNull();
        // Nothing is deleted or rewritten: the rejected bytes stay readable
        // for the build that wrote them.
        expect(storage.getItem(HANGAR_WAR_STORAGE_KEY)).toBe(sample.raw);
        return;
      }

      expect(loaded).not.toBeNull();
      expect(loaded?.version).toBe(HANGAR_WAR_VERSION);
      outcome.assertSalvaged?.(loaded as HangarWarPayload);
    },
  );
});

/** One salvage row: a stored payload carrying one out-of-range value. */
interface SalvageRow {
  readonly label: string;
  readonly raw: string;
  readonly assert: (payload: HangarWarPayload) => void;
}

/** Builds a salvage row by corrupting one field of the valid fixture. */
function salvageRow(
  label: string,
  corrupt: (payload: Record<string, unknown>) => void,
  assert: (payload: HangarWarPayload) => void,
): SalvageRow {
  const payload = validRecord();
  corrupt(payload);
  return { label, raw: serialisePayload(payload), assert };
}

const SALVAGE_ROWS: readonly SalvageRow[] = [
  salvageRow(
    'floors fractional numbers',
    (payload) => {
      hangarRecord(payload).bankedMinerals = 12.7;
      hexRecords(payload)[0].aggression = 2.5;
      hexRecords(payload)[0].q = 1.5;
      payload.bestScore = 99.9;
    },
    (loaded) => {
      expect(loaded.hangar.bankedMinerals).toBe(12);
      expect(loaded.ring.hexes[0].aggression).toBe(2);
      expect(loaded.ring.hexes[0].q).toBe(1);
      expect(loaded.bestScore).toBe(99);
    },
  ),
  salvageRow(
    'collapses negative money, aggression and scores to zero',
    (payload) => {
      hangarRecord(payload).bankedMinerals = -5;
      hangarRecord(payload).bankedCores = -1;
      hexRecords(payload)[0].aggression = -2;
      payload.bestScore = -3;
    },
    (loaded) => {
      expect(loaded.hangar.bankedMinerals).toBe(0);
      expect(loaded.hangar.bankedCores).toBe(0);
      expect(loaded.ring.hexes[0].aggression).toBe(0);
      expect(loaded.bestScore).toBe(0);
      // The hex itself is still a hex: only the value is defaulted.
      expect(loaded.ring.hexes).toHaveLength(2);
      expect(loaded.ring.hexes[0].held).toBe(true);
    },
  ),
  salvageRow(
    'treats a non-boolean held flag as unheld and drops its defender',
    (payload) => {
      hexRecords(payload)[0].held = 'yes';
    },
    (loaded) => {
      expect(loaded.ring.hexes[0].held).toBe(false);
      expect(loaded.ring.hexes[0].defender).toBeNull();
      expect(loaded.ring.hexes[0].id).toBe('hex-1');
    },
  ),
  salvageRow(
    'drops a defender left on an unheld hex',
    (payload) => {
      hexRecords(payload)[1].defender = {
        hullId: 'hull-2',
        defenceRating: 4,
        bankedMinerals: 1,
      };
    },
    (loaded) => {
      expect(loaded.ring.hexes[1].held).toBe(false);
      expect(loaded.ring.hexes[1].defender).toBeNull();
    },
  ),
  salvageRow(
    'drops an unusable defender from a held hex',
    (payload) => {
      hexRecords(payload)[0].defender = 'bot-1';
    },
    (loaded) => {
      expect(loaded.ring.hexes[0].held).toBe(true);
      expect(loaded.ring.hexes[0].defender).toBeNull();
    },
  ),
  salvageRow(
    'clears a granted weapon that is not an id',
    (payload) => {
      hexRecords(payload)[0].grantedWeapon = 42;
    },
    (loaded) => {
      expect(loaded.ring.hexes[0].grantedWeapon).toBeNull();
      expect(loaded.ring.hexes[0].bossDefeated).toBe(true);
    },
  ),
  salvageRow(
    'defaults a ring index outside ring numbering',
    (payload) => {
      recordOf(payload.ring).ringIndex = 0;
    },
    (loaded) => {
      expect(loaded.ring.ringIndex).toBe(DEFAULT_RING_INDEX);
      expect(loaded.ring.hexes).toHaveLength(2);
    },
  ),
  salvageRow(
    'defaults a ring index that is not a number',
    (payload) => {
      recordOf(payload.ring).ringIndex = 'ring-1';
    },
    (loaded) => {
      expect(loaded.ring.ringIndex).toBe(DEFAULT_RING_INDEX);
    },
  ),
  salvageRow(
    'filters unlocked ids to non-empty strings and removes duplicates',
    (payload) => {
      hangarRecord(payload).unlockedHulls = ['hull-1', '', 7, 'hull-1', ' hull-2 '];
      hangarRecord(payload).ownedModifiers = ['extra-life', null, 'extra-life'];
    },
    (loaded) => {
      expect(loaded.hangar.unlockedHulls).toEqual(['hull-1', 'hull-2']);
      expect(loaded.hangar.ownedModifiers).toEqual(['extra-life']);
    },
  ),
  salvageRow(
    'falls back to an owned hull when the active hull is not owned',
    (payload) => {
      hangarRecord(payload).activeHull = 'hull-9';
    },
    (loaded) => {
      expect(loaded.hangar.activeHull).toBe('hull-1');
      expect(loaded.hangar.unlockedHulls).toContain(loaded.hangar.activeHull);
    },
  ),
  salvageRow(
    'falls back to an owned hull when the active hull is missing',
    (payload) => {
      delete hangarRecord(payload).activeHull;
    },
    (loaded) => {
      expect(loaded.hangar.activeHull).toBe('hull-1');
    },
  ),
  salvageRow(
    'gives a fleet with no usable hulls the default hull',
    (payload) => {
      hangarRecord(payload).unlockedHulls = [];
      hangarRecord(payload).activeHull = 'hull-2';
    },
    (loaded) => {
      expect(loaded.hangar.unlockedHulls).toEqual([DEFAULT_HULL_ID]);
      expect(loaded.hangar.activeHull).toBe(DEFAULT_HULL_ID);
    },
  ),
  salvageRow(
    'defaults a missing loadout to an empty one',
    (payload) => {
      delete hangarRecord(payload).activeLoadout;
    },
    (loaded) => {
      expect(loaded.hangar.activeLoadout).toEqual({ startingWeapons: [], modifiers: [] });
      // Everything else in the hangar is untouched by the missing field.
      expect(loaded.hangar.bankedMinerals).toBe(240);
    },
  ),
  salvageRow(
    'defaults a non-object loadout to an empty one',
    (payload) => {
      hangarRecord(payload).activeLoadout = ['spread'];
    },
    (loaded) => {
      expect(loaded.hangar.activeLoadout).toEqual({ startingWeapons: [], modifiers: [] });
    },
  ),
  salvageRow(
    'drops unusable queued attacks but keeps valid ones',
    (payload) => {
      payload.pendingAttacks = [
        { hexId: 'hex-1', force: 9 },
        { hexId: '', force: 3 },
        { hexId: 'hex-2', force: -4 },
        { hexId: 'hex-3' },
        'nope',
        { hexId: 'hex-4', force: 5 },
      ];
    },
    (loaded) => {
      expect(loaded.pendingAttacks).toEqual([
        { hexId: 'hex-1', force: 9 },
        { hexId: 'hex-4', force: 5 },
      ]);
    },
  ),
  salvageRow(
    'keeps the first of two hexes sharing an id',
    (payload) => {
      hexRecords(payload)[1].id = 'hex-1';
    },
    (loaded) => {
      expect(loaded.ring.hexes).toHaveLength(1);
      expect(loaded.ring.hexes[0].id).toBe('hex-1');
      expect(loaded.ring.hexes[0].held).toBe(true);
    },
  ),
  salvageRow(
    'replaces a non-numeric seed with zero',
    (payload) => {
      payload.seed = 'abc';
    },
    (loaded) => {
      expect(loaded.seed).toBe(0);
    },
  ),
  salvageRow(
    'normalises a fractional or negative seed',
    (payload) => {
      payload.seed = -1.9;
    },
    (loaded) => {
      expect(loaded.seed).toBe(normaliseSeed(-1.9));
    },
  ),
];

describe('hangar-war store out-of-range values', () => {
  it.each(SALVAGE_ROWS.map((row) => [row.label, row] as const))(
    'salvages "%s"',
    (_label, row) => {
      const loaded = loadRaw(row.raw);

      expect(loaded).not.toBeNull();
      expect(loaded?.version).toBe(HANGAR_WAR_VERSION);
      row.assert(loaded as HangarWarPayload);
    },
  );

  it('collapses non-finite values that JSON cannot carry', () => {
    const parsed = parseHangarWarPayload({
      ...VALID_HANGAR_WAR_PAYLOAD,
      seed: Number.POSITIVE_INFINITY,
      hangar: {
        ...VALID_HANGAR_WAR_PAYLOAD.hangar,
        bankedMinerals: Number.NaN,
        bankedCores: Number.POSITIVE_INFINITY,
      },
      bestScore: Number.NEGATIVE_INFINITY,
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.seed).toBe(0);
    expect(parsed?.hangar.bankedMinerals).toBe(0);
    expect(parsed?.hangar.bankedCores).toBe(0);
    expect(parsed?.bestScore).toBe(0);
    expect(parsed?.hangar.unlockedHulls).toEqual(
      VALID_HANGAR_WAR_PAYLOAD.hangar.unlockedHulls,
    );
  });
});

describe('hangar-war store shape gate (loads as null)', () => {
  const REJECTED_SHAPES: ReadonlyArray<readonly [string, unknown]> = [
    [
      'a payload with no hangar',
      { version: HANGAR_WAR_VERSION, seed: 1, ring: { ringIndex: 1, hexes: [] } },
    ],
    [
      'a hangar that is not an object',
      { ...VALID_HANGAR_WAR_PAYLOAD, hangar: 'hangar-1' },
    ],
    [
      'an unknown version',
      { ...VALID_HANGAR_WAR_PAYLOAD, version: HANGAR_WAR_VERSION + 1 },
    ],
    [
      'a version that is not a number',
      { ...VALID_HANGAR_WAR_PAYLOAD, version: String(HANGAR_WAR_VERSION) },
    ],
  ];

  it.each(REJECTED_SHAPES)('rejects %s', (_label, raw) => {
    expect(() => parseHangarWarPayload(raw)).not.toThrow();
    expect(parseHangarWarPayload(raw)).toBeNull();
  });

  it('accepts a payload written before the version field existed, stamping it', () => {
    const legacy = { ...HANGAR_ONLY_PAYLOAD } as Record<string, unknown>;
    delete legacy.version;

    const parsed = parseHangarWarPayload(legacy);

    expect(parsed?.version).toBe(HANGAR_WAR_VERSION);
    expect(parsed?.hangar).toEqual(HANGAR_ONLY_PAYLOAD.hangar);
    expect(parsed?.ring).toEqual({ ringIndex: DEFAULT_RING_INDEX, hexes: [] });
  });
});

describe('hangar-war store frontier clock field (AH-0MVUXCBBK004EJIP)', () => {
  it('round-trips the frontier tick the between-sortie tick advanced', () => {
    const storage = storageWithRaw(
      serialisePayload({ ...VALID_HANGAR_WAR_PAYLOAD, frontierTick: 7 }),
    );
    const loaded = loadHangarWarPayload(storage);
    expect(loaded?.frontierTick).toBe(7);

    saveHangarWarPayload(loaded!, storage);
    expect(loadHangarWarPayload(storage)?.frontierTick).toBe(7);
  });

  it('omits the field for a save written before the tick existed (field presence)', () => {
    // The additive field must not appear out of nowhere: an old save loads
    // exactly as it was written, and absence reads as tick 0 in the resolver.
    const loaded = parseHangarWarPayload({
      ...VALID_HANGAR_WAR_PAYLOAD,
    });
    expect(loaded).not.toBeNull();
    expect('frontierTick' in loaded!).toBe(false);
  });

  it('salvages an unusable frontier tick instead of rejecting the save', () => {
    const negative = parseHangarWarPayload({
      ...VALID_HANGAR_WAR_PAYLOAD,
      frontierTick: -4,
    });
    expect(negative).not.toBeNull();
    expect('frontierTick' in negative!).toBe(false);

    const fractional = parseHangarWarPayload({
      ...VALID_HANGAR_WAR_PAYLOAD,
      frontierTick: 3.9,
    });
    expect(fractional?.frontierTick).toBe(3);

    const wrongType = parseHangarWarPayload({
      ...VALID_HANGAR_WAR_PAYLOAD,
      frontierTick: 'many',
    });
    expect(wrongType).not.toBeNull();
    expect('frontierTick' in wrongType!).toBe(false);
  });
});

describe('hangar-war store — defending-bot skills are additive (AH-0MVWZYJ740037EZ1)', () => {
  /** The valid fixture with hex-1's defender carrying `skills`. */
  function withDefenderSkills(
    skills: unknown,
  ): Record<string, unknown> {
    const payload = validRecord();
    const [first] = hexRecords(payload);
    recordOf(first.defender).skills = skills;
    return payload;
  }

  it('round-trips a defender’s skills through the store', () => {
    const skills = [
      { id: 'bulwark-line-breaker', name: 'Line-breaker', bossType: 'the-dawnbreaker', bonus: 4 },
      { id: 'maw-warded', name: 'Maw-warded', bossType: 'maw-of-ashes', bonus: 5 },
    ];
    const storage = storageWithRaw(
      serialisePayload(withDefenderSkills(skills) as unknown as HangarWarPayload),
    );

    const loaded = loadHangarWarPayload(storage);

    expect(loaded?.ring.hexes[0].defender?.skills).toEqual(skills);
    // The stored rating is untouched by the skill data.
    expect(loaded?.ring.hexes[0].defender?.defenceRating).toBe(7);

    saveHangarWarPayload(loaded!, storage);
    expect(
      loadHangarWarPayload(storage)?.ring.hexes[0].defender?.skills,
    ).toEqual(skills);
  });

  it('omits the field for a save written before skills existed (field presence)', () => {
    // No version bump: an old save loads exactly as it was written, and absence
    // reads as "no skills" in the resolver.
    const loaded = parseHangarWarPayload(validRecord());

    expect(loaded).not.toBeNull();
    expect('skills' in loaded!.ring.hexes[0].defender!).toBe(false);
    expect(loaded?.version).toBe(HANGAR_WAR_VERSION);
  });

  it('salvages an unusable skill list instead of rejecting the save', () => {
    const payload = parseHangarWarPayload(
      withDefenderSkills([
        'not-a-skill',
        null,
        { id: '', name: 'Blank', bossType: 'maw-of-ashes', bonus: 4 },
        { id: 'no-boss', name: 'No boss', bonus: 4 },
        { id: 'ok', name: 'Usable', bossType: 'maw-of-ashes', bonus: 3 },
      ]),
    );

    expect(payload).not.toBeNull();
    // Only the entry with a usable id and boss type survives; the hex and the
    // rest of the payload are kept (a valid hangar is never wiped).
    expect(payload?.ring.hexes[0].defender?.skills).toEqual([
      { id: 'ok', name: 'Usable', bossType: 'maw-of-ashes', bonus: 3 },
    ]);
    expect(payload?.hangar.bankedMinerals).toBe(240);
  });

  it('omits the field when every stored skill is unusable', () => {
    const payload = parseHangarWarPayload(withDefenderSkills(['junk', 7]));

    expect(payload).not.toBeNull();
    expect('skills' in payload!.ring.hexes[0].defender!).toBe(false);
  });

  it('is total on a non-list skill field', () => {
    for (const value of ['many', 42, {}, null]) {
      const payload = parseHangarWarPayload(withDefenderSkills(value));
      expect(payload).not.toBeNull();
      expect('skills' in payload!.ring.hexes[0].defender!).toBe(false);
    }
  });
});

describe('hangar-war store migration (hangar-only save)', () => {
  it('loads the hangar intact with an empty ring', () => {
    const loaded = loadRaw(serialisePayload(HANGAR_ONLY_PAYLOAD));

    expect(loaded).not.toBeNull();
    expect(loaded?.hangar).toEqual(HANGAR_ONLY_PAYLOAD.hangar);
    expect(loaded?.ring).toEqual({ ringIndex: DEFAULT_RING_INDEX, hexes: [] });
    expect(loaded?.pendingAttacks).toEqual([]);
    expect(loaded?.bestScore).toBe(HANGAR_ONLY_PAYLOAD.bestScore);
    expect(loaded?.seed).toBe(HANGAR_ONLY_PAYLOAD.seed);
    expect(loaded?.version).toBe(HANGAR_WAR_VERSION);
  });

  it('is idempotent: re-parsing a migrated payload changes nothing', () => {
    const once = loadRaw(serialisePayload(HANGAR_ONLY_PAYLOAD)) as HangarWarPayload;

    expect(parseHangarWarPayload(once)).toEqual(once);
  });

  it('keeps the migrated save readable after it is written back', () => {
    const storage = storageWithRaw(serialisePayload(HANGAR_ONLY_PAYLOAD));
    const migrated = loadHangarWarPayload(storage) as HangarWarPayload;

    saveHangarWarPayload(migrated, storage);

    expect(loadHangarWarPayload(storage)).toEqual(migrated);
    expect(loadHangarWarPayload(storage)?.hangar).toEqual(HANGAR_ONLY_PAYLOAD.hangar);
  });
});

/**
 * A ring-2 payload whose special mission has been captured.
 *
 * Post-MVP Hangar War (`AH-0MVWZYIWX0008C55`, Q1 = a/Q2 = a): `hex-r2-3`
 * (*the-void-marshall*) is the authored special-mission hex and its reward is
 * the extra-hit-points Juggernaut Hull (`hull-3`). The deployment is an
 * ordinary one-level capture, so the saved evidence is exactly what
 * `resolveHexCapture` writes: the hex's `grantedWeapon` and the hangar's
 * `unlockedHulls`. The `isSpecialMission` marker itself is generated ring data
 * (`src/core/hangarWar/hexRing.ts`; the authored ring table was retired by
 * AH-0MWLE773R001WCC2), never saved per hex.
 */
function capturedSpecialMissionPayload(): HangarWarPayload {
  return {
    version: HANGAR_WAR_VERSION,
    seed: 424242,
    hangar: {
      bankedMinerals: 310,
      bankedCores: 4,
      unlockedHulls: ['hull-1', 'hull-3'],
      unlockedWeapons: [DEFAULT_STARTING_WEAPON_ID],
      ownedModifiers: [],
      activeHull: 'hull-3',
      activeLoadout: { startingWeapons: [], modifiers: [] },
    },
    ring: {
      ringIndex: 2,
      hexes: [
        {
          id: 'hex-r2-3',
          q: -2,
          r: 2,
          held: true,
          aggression: 5,
          defender: { hullId: 'hull-3', defenceRating: 9, bankedMinerals: 40 },
          bossDefeated: true,
          grantedWeapon: 'hull-3',
        },
        {
          id: 'hex-r2-4',
          q: -1,
          r: -1,
          held: false,
          aggression: 2,
          defender: null,
          bossDefeated: false,
          grantedWeapon: null,
        },
      ],
    },
    pendingAttacks: [],
    bestScore: 51_000,
  };
}

/** The payload above as the loose record a stored/legacy save is. */
function specialMissionRecord(): Record<string, unknown> {
  return JSON.parse(serialisePayload(capturedSpecialMissionPayload())) as Record<
    string,
    unknown
  >;
}

describe('hangar-war store special-mission persistence (AH-0MWF0CRGE000T6HJ)', () => {
  it('round-trips the captured special-mission hex and its granted hull without loss', () => {
    const storage = createInMemoryHangarWarStorage();
    const saved = capturedSpecialMissionPayload();

    expect(saveHangarWarPayload(saved, storage)).toBe(true);
    const loaded = loadHangarWarPayload(storage);

    // Nothing is dropped or defaulted on the way through the one payload.
    expect(loaded).toEqual(saved);
    // TC3: the hex keeps its identity and axial coordinates.
    expect(loaded?.ring).toMatchObject({ ringIndex: 2 });
    expect(loaded?.ring.hexes[0]).toMatchObject({
      id: 'hex-r2-3',
      q: -2,
      r: 2,
    });
    // TC1: the special grant is recorded on the hex ...
    expect(loaded?.ring.hexes[0].grantedWeapon).toBe('hull-3');
    // ... and the granted hull is owned in the persistent hangar.
    expect(loaded?.hangar.unlockedHulls).toEqual(['hull-1', 'hull-3']);
    // Additive special-mission content needs no schema version bump.
    expect(loaded?.version).toBe(HANGAR_WAR_VERSION);
    expect(HANGAR_WAR_VERSION).toBe(1);
  });

  it('survives a second write-back unchanged (the round-trip is idempotent)', () => {
    const storage = createInMemoryHangarWarStorage();
    saveHangarWarPayload(capturedSpecialMissionPayload(), storage);

    const first = loadHangarWarPayload(storage) as HangarWarPayload;
    expect(saveHangarWarPayload(first, storage)).toBe(true);
    const second = loadHangarWarPayload(storage);

    expect(second).toEqual(first);
    expect(serialisePayload(second)).toBe(serialisePayload(first));
  });

  it('loads a legacy save written before the special mission landed (field presence)', () => {
    // A save from before the feature: the hex at the special mission's
    // coordinates was an ordinary, uncaptured hex, and no new field existed —
    // not even the frontier tick. It must load cleanly, with the hangar and
    // the ring untouched, the absent optional fields left absent (safe
    // defaults), and the version still 1.
    const legacy = specialMissionRecord();
    delete legacy.frontierTick;
    const legacyHexes = hexRecords(legacy);
    legacyHexes[0] = {
      id: 'hex-r2-3',
      q: -2,
      r: 2,
      held: false,
      aggression: 5,
      defender: null,
      bossDefeated: false,
      grantedWeapon: null,
    };
    legacy.hangar = {
      bankedMinerals: 120,
      bankedCores: 2,
      unlockedHulls: ['hull-1', 'hull-2'],
      unlockedWeapons: [DEFAULT_STARTING_WEAPON_ID],
      ownedModifiers: [],
      activeHull: 'hull-2',
      activeLoadout: { startingWeapons: [], modifiers: [] },
    };

    const loaded = parseHangarWarPayload(legacy);

    // No crash, no reset: the hangar and the ring survive as written.
    expect(loaded).not.toBeNull();
    expect(loaded?.hangar).toMatchObject({
      bankedMinerals: 120,
      bankedCores: 2,
      activeHull: 'hull-2',
    });
    expect(loaded?.hangar.unlockedHulls).toEqual(['hull-1', 'hull-2']);
    // The hex reads as an ordinary, not-yet-captured hex: the safe defaults
    // for *not offered / not completed* are absence, not invented data.
    expect(loaded?.ring.hexes[0]).toMatchObject({
      id: 'hex-r2-3',
      q: -2,
      r: 2,
      held: false,
      bossDefeated: false,
      grantedWeapon: null,
    });
    // An additive field that was never written stays absent (field presence,
    // exactly like `frontierTick`), and the schema version is unchanged.
    expect('frontierTick' in (loaded as object)).toBe(false);
    expect(loaded?.version).toBe(HANGAR_WAR_VERSION);
  });

  it('keeps per-hex special-mission identity out of the saved payload', () => {
    // The special-mission marker is authored ring data, so the saved hex has
    // only the shipped fields. If a per-hex special-mission field is ever
    // added it must be optional and follow the `frontierTick` pattern
    // (absence reads as *not offered / not completed*), never a version bump.
    const loaded = parseHangarWarPayload(
      JSON.parse(
        serialisePayload({
          ...capturedSpecialMissionPayload(),
          ring: {
            ringIndex: 2,
            hexes: [{ id: 'hex-r2-3', q: -2, r: 2 }],
          },
        }),
      ),
    );

    expect(loaded).not.toBeNull();
    expect(Object.keys(loaded?.ring.hexes[0] ?? {}).sort()).toEqual([
      'aggression',
      'bossDefeated',
      'defender',
      'grantedWeapon',
      'held',
      'id',
      'q',
      'r',
    ]);
  });

  it('drops a structurally broken hex but never wipes the granted hull', () => {
    // A malformed hex is salvaged away; the hangar that owns the special hull
    // is untouched, so a corrupt ring can never lose the reward.
    const record = specialMissionRecord();
    delete hexRecords(record)[0].q;

    const loaded = parseHangarWarPayload(record);

    expect(loaded).not.toBeNull();
    expect(loaded?.ring.hexes.map((hexState) => hexState.id)).toEqual(['hex-r2-4']);
    expect(loaded?.hangar.unlockedHulls).toContain('hull-3');
    expect(loaded?.version).toBe(HANGAR_WAR_VERSION);
  });

  it('still rejects a structurally broken special-mission save whole (unchanged)', () => {
    // The existing parse contract is unchanged by the special mission: an
    // unidentifiable payload loads as `null`, never throws, and is never
    // rewritten, so the build that wrote it can still read it.
    const broken = serialisePayload({
      ...capturedSpecialMissionPayload(),
      version: HANGAR_WAR_VERSION + 1,
    });
    const storage = storageWithRaw(broken);

    expect(() => loadHangarWarPayload(storage)).not.toThrow();
    expect(loadHangarWarPayload(storage)).toBeNull();
    expect(storage.getItem(HANGAR_WAR_STORAGE_KEY)).toBe(broken);

    const noHangar = parseHangarWarPayload({
      ...capturedSpecialMissionPayload(),
      hangar: undefined,
    });
    expect(noHangar).toBeNull();
  });
});

// ── Defender upgrade snapshot — red-first guard tests (AH-0MWHF6X9N0082BRO) ─
//
// C3 (AH-0MWHF6ZHW0058SMX) persists the run's permanent-upgrade snapshot on
// the `HexDefender` as an **additive optional field** (`upgradeSnapshot`),
// parsed defensively and omitted when empty — the exact `skills` pattern
// (AH-0MVWZYJ740037EZ1). These specs are part of the test-first slice: the
// round-trip below is red until C3 preserves the field; the presence/salvage
// pins go green once C3 lands and stay green as the no-schema-bump guard.
//
describe('hangar-war store — defender upgrade snapshot is additive (AH-0MWHF6X9N0082BRO, red-first guard)', () => {
  /** A valid snapshot round-tripping exactly as the run recorded it. */
  const upgradeSnapshot = {
    weaponLevels: [
      { id: 'cannon', level: 2 },
      { id: 'spread', level: 3 },
    ],
    powerUpLevels: [
      { id: 'shield', level: 1 },
      { id: 'extra_life', level: 1 },
    ],
    consumablePools: [{ id: 'mystery_ufo', charges: 1 }],
  };

  interface StoredDefender {
    upgradeSnapshot?: unknown;
    defenceRating?: number;
  }

  /** The hex-1 defender of a loaded payload, structurally accessed. */
  function storedDefender(payload: HangarWarPayload | null): StoredDefender {
    return payload!.ring.hexes[0].defender! as unknown as StoredDefender;
  }

  /** The valid fixture with the hex-1 defender carrying `upgradeSnapshot`. */
  function withUpgradeSnapshot(value: unknown): Record<string, unknown> {
    const payload = validRecord();
    const [first] = hexRecords(payload);
    recordOf(first.defender).upgradeSnapshot = value;
    return payload;
  }

  it('round-trips a defender′s upgrade snapshot through the store (RED until C3)', () => {
    const raw = serialisePayload(
      withUpgradeSnapshot(upgradeSnapshot) as unknown as HangarWarPayload,
    );
    const storage = storageWithRaw(raw);

    const loaded = loadHangarWarPayload(storage);
    expect(loaded).not.toBeNull();
    // Red until C3's defensive parse preserves the additive field; today the
    // parser drops the unknown field and the assertion fails.
    expect(storedDefender(loaded).upgradeSnapshot).toEqual(upgradeSnapshot);
    // The stored rating is untouched by the snapshot data.
    expect(storedDefender(loaded).defenceRating).toBe(7);

    saveHangarWarPayload(loaded!, storage);
    expect(storedDefender(loadHangarWarPayload(storage)).upgradeSnapshot).toEqual(
      upgradeSnapshot,
    );
  });

  it('omits the field for a save written before the snapshot existed (field presence)', () => {
    // No version bump: an old save loads exactly as it was written, and
    // absence reads as "no upgrades" in the resolver.
    const loaded = parseHangarWarPayload(validRecord());

    expect(loaded).not.toBeNull();
    expect('upgradeSnapshot' in loaded!.ring.hexes[0].defender!).toBe(false);
    expect(loaded?.version).toBe(HANGAR_WAR_VERSION);
  });

  it('salvages an unusable upgrade snapshot instead of rejecting the save', () => {
    const payload = parseHangarWarPayload(withUpgradeSnapshot(['junk', 7]));

    expect(payload).not.toBeNull();
    // A structurally unusable snapshot is dropped; the hex, its defender and
    // the rest of the payload survive (a valid hangar is never wiped).
    expect('upgradeSnapshot' in payload!.ring.hexes[0].defender!).toBe(false);
    expect(payload?.hangar.bankedMinerals).toBe(240);
  });

  it('is total on a non-object upgrade-snapshot field', () => {
    for (const value of ['many', 42, {}, null]) {
      const payload = parseHangarWarPayload(withUpgradeSnapshot(value));
      expect(payload).not.toBeNull();
      expect('upgradeSnapshot' in payload!.ring.hexes[0].defender!).toBe(false);
    }
  });

  it('reads an old save as un-upgraded and round-trips it byte-for-byte (AH-0MXDWODBK009GAV3 AC5)', () => {
    // The pay-to-grow rule adds **no** persisted field: a save written before
    // it existed loads exactly as it was written, reads as "no upgrades" in
    // the shared eligibility predicate, and is stored back unchanged.
    const raw = serialisePayload(VALID_HANGAR_WAR_PAYLOAD);
    const storage = storageWithRaw(raw);

    const loaded = loadHangarWarPayload(storage);
    expect(loaded).not.toBeNull();
    expect('upgradeSnapshot' in loaded!.ring.hexes[0].defender!).toBe(false);
    expect(defenderHasPersistedUpgrades(loaded!.ring.hexes[0].defender?.upgradeSnapshot)).toBe(false);
    expect(hexAggressionEligibleToReceive(loaded!.ring.hexes[0])).toBe(false);

    saveHangarWarPayload(loaded!, storage);
    expect(storage.snapshot()[HANGAR_WAR_STORAGE_KEY]).toBe(raw);
  });

  /** The hex-1 defender of a loaded payload as a plain record. */
  function loadedDefender(payload: HangarWarPayload): Record<string, unknown> {
    return payload.ring.hexes[0].defender! as unknown as Record<string, unknown>;
  }

  it('drops unknown ids, normalises unusable counts and collapses duplicates (AC defensive parse)', () => {
    // One corrupt-at-the-edges snapshot: unknown ids, negative and fractional
    // counts, duplicate rows, unusable entries and rows missing a count or id
    // all in one list per bucket. The stored snapshot must come back clean —
    // unknowns dropped, negative/fractional counts normalised (negative → 0 →
    // removed, `1.9` → `1`), duplicates collapsed (last value wins, first-seen
    // order) — exactly the `snapshotDefenderUpgrades` contract.
    const raw = serialisePayload(
      withUpgradeSnapshot({
        weaponLevels: [
          { id: 'cannon', level: 2 },
          { id: 'not_a_weapon', level: 3 },
          { id: 'spread', level: -4 },
          { id: 'railgun', level: 1.9 },
          { id: 'cannon', level: 5 },
          'junk',
          null,
          { id: 'cannon' },
          { level: 3 },
        ],
        powerUpLevels: [
          { id: 'shield', level: 2 },
          { id: 'bogus_kind', level: 4 },
          { id: 'phase_shift', level: -1 },
        ],
        consumablePools: [
          { id: 'mystery_ufo', charges: 0 },
          { id: 'force_field', charges: 2 },
        ],
      }) as unknown as HangarWarPayload,
    );

    const loaded = loadRaw(raw) as HangarWarPayload;

    expect(loadedDefender(loaded).upgradeSnapshot).toEqual({
      weaponLevels: [
        { id: 'cannon', level: 5 },
        { id: 'railgun', level: 1 },
      ],
      powerUpLevels: [{ id: 'shield', level: 2 }],
      consumablePools: [{ id: 'force_field', charges: 2 }],
    });
    // The defender and the rest of the payload survive untouched.
    expect(loadedDefender(loaded).defenceRating).toBe(7);
    expect(loaded.hangar.bankedMinerals).toBe(240);
  });

  it('collapses non-finite stored counts that JSON cannot carry (AC non-finite)', () => {
    // NaN/±Infinity cannot survive JSON, but a caller can hand the parser an
    // in-memory payload carrying them (exactly as the seed/money tests do);
    // each non-finite count normalises to 0 and its row is removed, so the
    // whole snapshot disappears and the field is omitted.
    const parsed = parseHangarWarPayload(
      withUpgradeSnapshot({
        weaponLevels: [{ id: 'cannon', level: Number.POSITIVE_INFINITY }],
        powerUpLevels: [{ id: 'shield', level: Number.NaN }],
        consumablePools: [
          { id: 'force_field', charges: Number.NEGATIVE_INFINITY },
        ],
      }),
    );

    expect(parsed).not.toBeNull();
    expect('upgradeSnapshot' in parsed!.ring.hexes[0].defender!).toBe(false);
    expect(parsed?.hangar.bankedMinerals).toBe(240);
  });

  it('round-trips a pre-change defender (no upgrades) through a save/load cycle unchanged', () => {
    // The pre-change fixture carries a defender with no new field at all
    // (not even `skills`). Through save → load → save the payload must come
    // back exactly as written — no `upgradeSnapshot` appears out of nowhere,
    // the write is byte-stable across cycles and the fixture still reads
    // back identically.
    const storage = createInMemoryHangarWarStorage();

    saveHangarWarPayload(VALID_HANGAR_WAR_PAYLOAD, storage);
    const firstBytes = storage.getItem(HANGAR_WAR_STORAGE_KEY) as string;

    const loaded = loadHangarWarPayload(storage);
    expect(loadedDefender(loaded as HangarWarPayload)).not.toHaveProperty('upgradeSnapshot');
    expect(loadedDefender(loaded as HangarWarPayload)).not.toHaveProperty('skills');

    saveHangarWarPayload(loaded as HangarWarPayload, storage);
    const secondBytes = storage.getItem(HANGAR_WAR_STORAGE_KEY) as string;

    expect(JSON.parse(firstBytes)).toEqual(VALID_HANGAR_WAR_PAYLOAD);
    expect(secondBytes).toBe(firstBytes);
    expect(loadHangarWarPayload(storage)).toEqual(VALID_HANGAR_WAR_PAYLOAD);
  });
});

// ── Bought permanent levels (AH-0MWI5AG1X0007XZH) ────────────────────────
//
// The hangar's bought permanent levels live in the **same** versioned payload,
// so a purchase and the currency it spent are one write. The fields are
// additive: a save written before buy-to-upgrade existed has none, absence
// reads as "no upgrade" (every owned kind deploys at base level 1) and the
// fields stay absent on write when empty — the store's field-presence migration,
// no schema version bump.
//
// A written row is the **absolute** permanent level and always exceeds the
// base: the first purchase records `2` (AH-0MWKV6F26008X1T3), so every stored
// step is a level the deployed run actually flies.

describe('hangar permanent levels through the store (AH-0MWI5AG1X0007XZH)', () => {
  /** A fresh, funded war whose fleet owns the starting weapon. */
  function fundedPayload(): HangarWarPayload {
    const payload = createDefaultPayload(11);
    payload.hangar.bankedMinerals = 1000;
    payload.hangar.bankedCores = 10;
    // This suite exercises the upgrade path against the legacy `spread`
    // starter, so model that save: `spread` is owned and is the war's starter
    // (parent AH-0MWW69GDL002OQV6), hence upgradeable.
    payload.hangar.unlockedWeapons = ['spread'];
    payload.hangar.starterWeaponId = 'spread';
    return payload;
  }

  it('buys a level and round-trips it through the versioned store (AC1)', () => {
    const storage = createInMemoryHangarWarStorage();
    saveHangarWarPayload(fundedPayload(), storage);
    const loaded = loadHangarWarPayload(storage)!;

    const outcome = buyHangarUpgrade(loaded, 'spread', { ringIndex: 1 });

    expect(outcome.ok).toBe(true);
    expect(outcome.reason).toBeNull();
    // The first purchase is the first *effective* step: base level 1 → 2, so
    // the deployed run's level rises (AH-0MWKV6F26008X1T3).
    expect(outcome.payload.hangar.weaponLevels).toEqual([
      { id: 'spread', level: 2 },
    ]);
    // Nothing is persisted until the caller saves the returned payload.
    expect(loadHangarWarPayload(storage)!.hangar.weaponLevels).toBeUndefined();

    saveHangarWarPayload(outcome.payload, storage);
    const reloaded = loadHangarWarPayload(storage)!;
    expect(hangarPermanentLevels(reloaded.hangar)).toEqual({
      weapons: [{ id: 'spread', level: 2 }],
      powerUps: [],
    });
  });

  it('replays a reloaded save into the next level without losing progress (AC2)', () => {
    const storage = createInMemoryHangarWarStorage();
    saveHangarWarPayload(fundedPayload(), storage);

    // Two purchases across two save/load cycles — the "replay" of a persisted
    // war: each one builds on the loaded level, never on a stale snapshot.
    const first = buyHangarUpgrade(loadHangarWarPayload(storage)!, 'spread', {
      ringIndex: 1,
    });
    saveHangarWarPayload(first.payload, storage);
    const second = buyHangarUpgrade(loadHangarWarPayload(storage)!, 'spread', {
      ringIndex: 1,
    });

    expect(second.ok).toBe(true);
    // Two purchases from the unupgraded base: 1 → 2 → 3 (AH-0MWKV6F26008X1T3).
    expect(second.payload.hangar.weaponLevels).toEqual([
      { id: 'spread', level: 3 },
    ]);
    // The second level cost more than the first (the rising per-level curve),
    // and both were actually spent.
    expect(second.spent.minerals).toBeGreaterThan(first.spent.minerals);
    expect(second.payload.hangar.bankedMinerals).toBe(
      1000 - first.spent.minerals - second.spent.minerals,
    );
  });

  it('omits the level fields for a save written before buy-to-upgrade existed (field presence)', () => {
    const loaded = parseHangarWarPayload(validRecord());

    expect(loaded).not.toBeNull();
    expect('weaponLevels' in loaded!.hangar).toBe(false);
    expect('powerUpLevels' in loaded!.hangar).toBe(false);
    expect(loaded!.version).toBe(HANGAR_WAR_VERSION);

    // An upgrade-free payload round-trips byte-for-byte: writing the parsed
    // save back never gains the empty fields.
    const storage = createInMemoryHangarWarStorage();
    saveHangarWarPayload(loaded!, storage);
    expect('weaponLevels' in loadHangarWarPayload(storage)!.hangar).toBe(false);
  });

  it('salvages a corrupt level list instead of rejecting the save (defensive parse)', () => {
    const payload = validRecord();
    hangarRecord(payload).weaponLevels = [
      { id: 'spread', level: 99 },
      { id: 'spread', level: 2 },
      { id: 'not-a-weapon', level: 2 },
      { id: 'shield', level: 3 },
      { level: 2 },
      'junk',
      null,
    ];
    hangarRecord(payload).powerUpLevels = [
      { id: 'shield', level: 3 },
      { id: 'extra_life', level: 2 },
      { id: 'bomb', level: 0 },
      { id: 'magnet', level: 2.9 },
    ];

    const loaded = parseHangarWarPayload(payload);

    expect(loaded).not.toBeNull();
    // Levels are clamped to the storage ceiling (the campaign `MAX_LEVEL`,
    // AH-0MXWT7FDM000Q2DH), duplicates collapse to the highest, junk rows are
    // dropped and a power-up id in the weapon bucket (or a consumable
    // anywhere) is never kept as an upgradeable level.
    expect(loaded!.hangar.weaponLevels).toEqual([
      { id: 'spread', level: MAX_LEVEL },
    ]);
    expect(loaded!.hangar.powerUpLevels).toEqual([{ id: 'magnet', level: 2 }]);
    // The rest of the hangar is salvaged untouched.
    expect(loaded!.hangar.bankedMinerals).toBe(240);
  });

  it('round-trips a grant-raised level above the purchase ceiling unchanged (AH-0MXWT7FDM000Q2DH)', () => {
    // A hex-grant repeat may raise a level to the campaign MAX_LEVEL; the
    // store must persist it, never clamping it back to the purchase ladder.
    const grantRaised = MAX_PERMANENT_LEVEL + 2;
    const payload = validRecord();
    hangarRecord(payload).weaponLevels = [{ id: 'spread', level: grantRaised }];

    const loaded = parseHangarWarPayload(payload);
    expect(loaded).not.toBeNull();
    expect(loaded!.hangar.weaponLevels).toEqual([
      { id: 'spread', level: grantRaised },
    ]);

    // ... and through the full save/load path, byte-for-byte.
    const storage = createInMemoryHangarWarStorage();
    saveHangarWarPayload(loaded!, storage);
    expect(loadHangarWarPayload(storage)!.hangar.weaponLevels).toEqual([
      { id: 'spread', level: grantRaised },
    ]);
  });

  it('never writes a consumable or field-pickup-only kind as an upgradeable level (AC5)', () => {
    const payload = fundedPayload();
    // A hand-edited save can name a consumable row; the purchase path behind
    // the store's currency rules must still refuse it and drop the row.
    payload.hangar.powerUpLevels = [{ id: 'shield', level: 2 }];

    const outcome = buyHangarUpgrade(payload, 'shield', { ringIndex: 1 });

    expect(outcome.ok).toBe(false);
    expect(outcome.reason).toBe('non-upgradeable');
    expect(outcome.spent).toEqual({ minerals: 0, cores: 0 });
    expect(outcome.payload.hangar.powerUpLevels).toBeUndefined();
    expect(outcome.payload.hangar.bankedMinerals).toBe(1000);
  });

  it('refuses an unknown or unowned id without spending or writing a level', () => {
    const payload = fundedPayload();
    payload.hangar.unlockedWeapons = [];

    const unknown = buyHangarUpgrade(payload, 'not-a-kind', { ringIndex: 1 });
    const unowned = buyHangarUpgrade(payload, 'cluster', { ringIndex: 1 });

    expect(unknown.reason).toBe('unknown');
    expect(unowned.reason).toBe('unowned');
    expect(unowned.spent).toEqual({ minerals: 0, cores: 0 });
    expect(unowned.payload.hangar.bankedMinerals).toBe(1000);
    expect(unowned.payload.hangar.weaponLevels).toBeUndefined();
  });

  it('never mutates the payload it is given (purity)', () => {
    const payload = fundedPayload();
    payload.ring.hexes.push({
      id: 'hex-1',
      q: 1,
      r: 0,
      held: false,
      aggression: 2,
      defender: null,
      bossDefeated: false,
      grantedWeapon: null,
    });
    const before = JSON.stringify(payload);

    const outcome = buyHangarUpgrade(payload, 'spread', { ringIndex: 1 });

    expect(JSON.stringify(payload)).toBe(before);
    expect(outcome.payload).not.toBe(payload);
    expect(outcome.payload.hangar).not.toBe(payload.hangar);
  });
});

// ── Power-up ownership through the store (AH-0MWKT12BT001106T) ────────────
//
// Parent AH-0MWKT12BT001106T (child AH-0MWKXPIWL007VB8E, red-first). The
// hangar gains `unlockedPowerUps` as the **canonical** ownership record for the
// new power-up unlock kind (producer Q2 = (ii)), persisted additively with no
// schema bump. A purchase writes the owned id *and* seeds its level-1
// `powerUpLevels` row in one payload write, so ownership and level can never
// disagree.
//
// RED assertions: the default payload carries the owned set, a saved owned set
// (+ its level row) round-trips, and a raw field collapses like
// `unlockedWeapons`. "Pins unchanged" assertion: a pre-change save with no
// owned-set field reads as "owns none" with no schema-version bump.

/** The hangar's stored power-up owned set (raw, possibly absent). */
function unlockedPowerUpsOf(
  payload: HangarWarPayload,
): string[] | undefined {
  return (payload.hangar as unknown as { unlockedPowerUps?: string[] })
    .unlockedPowerUps;
}

/** The hangar's stored power-up level rows (raw, possibly absent). */
function storedPowerUpRows(
  payload: HangarWarPayload,
): ReadonlyArray<{ id: string; level: number }> | undefined {
  return (
    payload.hangar as unknown as {
      powerUpLevels?: ReadonlyArray<{ id: string; level: number }>;
    }
  ).powerUpLevels;
}

describe('hangar power-up ownership through the store (AH-0MWKT12BT001106T)', () => {
  it('starts a fresh war owning no power-ups', () => {
    const payload = createDefaultPayload(7);

    // AC3: empty in createDefaultPayload. RED today — the field does not exist.
    expect(unlockedPowerUpsOf(payload)).toEqual([]);
    expect(storedPowerUpRows(payload)).toBeUndefined();
  });

  it('round-trips the owned set together with its level row (AC3/AC4)', () => {
    const storage = createInMemoryHangarWarStorage();
    const payload: HangarWarPayload = {
      ...createDefaultPayload(11),
      hangar: {
        ...createDefaultPayload(11).hangar,
        unlockedPowerUps: ['bomb', 'magnet'],
        powerUpLevels: [
          { id: 'bomb', level: 1 },
          { id: 'magnet', level: 3 },
        ],
      } as unknown as HangarWarPayload['hangar'],
    };

    saveHangarWarPayload(payload, storage);
    const loaded = loadHangarWarPayload(storage)!;

    expect(unlockedPowerUpsOf(loaded)).toEqual(['bomb', 'magnet']);
    expect(storedPowerUpRows(loaded)).toEqual([
      { id: 'bomb', level: 1 },
      { id: 'magnet', level: 3 },
    ]);
  });

  it('loads a pre-change save as owning no power-ups, with no version bump (AC3)', () => {
    const loaded = parseHangarWarPayload(validRecord());

    expect(loaded).not.toBeNull();
    // A save written before the owned set landed has no field; absence reads as
    // "owns none" and the schema version is unchanged (field-presence migration).
    expect('unlockedPowerUps' in loaded!.hangar).toBe(false);
    expect(unlockedPowerUpsOf(loaded!) ?? []).toEqual([]);
    expect(storedPowerUpRows(loaded!)).toBeUndefined();
    expect(loaded!.version).toBe(HANGAR_WAR_VERSION);
  });

  it('collapses a corrupt owned set exactly like unlockedWeapons (AC3)', () => {
    const payload = validRecord();
    // The same defects `toIdList` salvages for every owned set: non-list junk,
    // duplicates, blanks, non-strings and a non-list whole value.
    hangarRecord(payload).unlockedWeapons = [
      'spread',
      'spread',
      '',
      42,
      null,
      '  wave_laser  ',
    ];
    hangarRecord(payload).unlockedPowerUps = [
      'bomb',
      'bomb',
      '',
      42,
      null,
      '  magnet  ',
    ];

    const loaded = parseHangarWarPayload(payload);

    expect(loaded).not.toBeNull();
    expect(loaded!.hangar.unlockedWeapons).toEqual(['spread', 'wave_laser']);
    expect(unlockedPowerUpsOf(loaded!)).toEqual(['bomb', 'magnet']);

    // A non-list whole value collapses to an empty set, never throwing.
    const nonList = validRecord();
    hangarRecord(nonList).unlockedPowerUps = 'bomb';
    expect(unlockedPowerUpsOf(parseHangarWarPayload(nonList)!)).toEqual([]);
  });
});

/**
 * Fresh war grants no free starter weapon (AH-0MXBC3GKK007EBWE, implemented by
 * AH-0MXBCFE36007SV9C).
 *
 * A fresh Hangar War no longer draws, owns or auto-equips any catalogue slot
 * weapon. The only free weapon is the ship's always-mounted `cannon`, so the
 * first deployment resolves an **empty** starting-weapon list and flies
 * cannon-only.
 *
 * These were `it.fails` red-first pins before AH-0MXBCFE36007SV9C; the
 * implementation flipped them to plain `it` cases that must now pass. A
 * regression that re-grants a free starter fails them loudly, and the "legacy
 * surface remains exported" pin keeps the draw and pool available for legacy
 * resolution.
 */
describe('createDefaultPayload — no free starter weapon (AH-0MXBC3GKK007EBWE)', () => {
  /** Seeds spanning the normalisation edges and ordinary values. */
  const SEEDS = [0, 1, 7, 42, 1234];

  it('grants no free catalogue weapon (AC2)', () => {
    for (const seed of SEEDS) {
      const payload = createDefaultPayload(seed);
      expect(payload.hangar.unlockedWeapons, `seed ${seed}`).toEqual([]);
    }
  });

  it('records no starter weapon (AC3)', () => {
    for (const seed of SEEDS) {
      const payload = createDefaultPayload(seed);
      // `undefined` or `null` — never a recorded catalogue id.
      expect(payload.hangar.starterWeaponId ?? null, `seed ${seed}`).toBeNull();
    }
  });

  it('auto-equips no starting weapon, so the first sortie is cannon-only (AC1, AC4)', () => {
    for (const seed of SEEDS) {
      const payload = createDefaultPayload(seed);
      expect(
        payload.hangar.activeLoadout.startingWeapons,
        `seed ${seed}`,
      ).toEqual([]);
      // The deployment resolves the empty selection as-is; the run itself
      // mounts the permanent `cannon`, so an empty selection is cannon-only
      // (AH-0MVZJ6V1J001DA9D).
      expect(
        resolveActiveLoadout(payload.hangar).startingWeapons,
        `seed ${seed}`,
      ).toEqual([]);
    }
  });

  it('no longer invokes the randomised starter draw (AC5)', () => {
    const drawSpy = vi.spyOn(starterWeaponModule, 'drawStarterWeaponId');
    try {
      for (const seed of SEEDS) {
        createDefaultPayload(seed);
      }
      expect(drawSpy).not.toHaveBeenCalled();
    } finally {
      drawSpy.mockRestore();
    }
  });

  it('keeps the draw and pool exported for the legacy resolve path (AC5)', () => {
    // The randomised draw and its pool stay in the module (legacy saves and
    // `resolveStarterWeaponId` still rely on the resolve path); only
    // `createDefaultPayload` stops calling the draw.
    expect(typeof starterWeaponModule.drawStarterWeaponId).toBe('function');
    expect(typeof starterWeaponModule.starterWeaponPool).toBe('function');
    expect(starterWeaponModule.starterWeaponPool().length).toBeGreaterThan(0);
  });
});

/**
 * Legacy-save preservation for the randomised starter
 * (parent AH-0MWW69GDL002OQV6, child AH-0MWWM51N6002BWL0).
 *
 * Field-presence migration: a save written before `hangar.starterWeaponId`
 * landed keeps no such field, is **never re-rolled or back-filled**, and
 * resolves to the legacy `spread`. A save that does carry the field round-trips
 * it unchanged, with no schema version bump.
 */
describe('legacy starter preservation (AH-0MWWM51N6002BWL0)', () => {
  it('loads a pre-field save without synthesising the starter field', () => {
    const legacy = validRecord();
    // Sanity: this fixture predates the field.
    expect('starterWeaponId' in hangarRecord(legacy)).toBe(false);

    const loaded = parseHangarWarPayload(legacy)!;
    expect('starterWeaponId' in loaded.hangar).toBe(false);
    // Legacy resolution is the fixed `spread`, exactly as before this change.
    expect(resolveStarterWeaponId(loaded.hangar)).toBe('spread');
    // No re-roll and no loadout back-fill: the stored shape is untouched.
    expect(loaded.hangar.unlockedWeapons).toEqual(
      (VALID_HANGAR_WAR_PAYLOAD.hangar.unlockedWeapons ?? []) as string[],
    );
    expect(loaded.hangar.activeLoadout).toEqual(
      VALID_HANGAR_WAR_PAYLOAD.hangar.activeLoadout,
    );
  });

  it('round-trips a recorded starter with no schema bump', () => {
    const storage = createInMemoryHangarWarStorage();
    // A save written before the free grant was removed (AH-0MXBCFE36007SV9C)
    // recorded a per-war starter; it must round-trip untouched rather than be
    // synthesised by a fresh payload.
    const drawn = drawStarterWeaponId(1234);
    const base = createDefaultPayload(1234);
    const payload: HangarWarPayload = {
      ...base,
      hangar: {
        ...base.hangar,
        starterWeaponId: drawn,
        unlockedWeapons: [drawn],
        activeLoadout: { startingWeapons: [drawn], modifiers: [] },
      },
    };
    expect(drawn.length).toBeGreaterThan(0);

    saveHangarWarPayload(payload, storage);
    const reloaded = loadHangarWarPayload(storage)!;

    expect(reloaded.version).toBe(HANGAR_WAR_VERSION);
    expect(reloaded.hangar.starterWeaponId).toBe(drawn);
    expect(resolveStarterWeaponId(reloaded.hangar)).toBe(drawn);
    expect(reloaded.hangar.unlockedWeapons).toContain(drawn);
  });
});

/**
 * Old-save compatibility for the pre-emptive counter-push
 * (AH-0MWR34LQH007M5HR, parent AH-0MWL7P5T50030229).
 *
 * The counter-push adds **no persisted field**: its decision inputs are the
 * existing `HangarWarDeployment.hexId`, the existing `pendingAttacks` and a
 * transient win/loss outcome. A save written before the change therefore loads
 * and resolves exactly as it did — the store adds nothing, the schema version
 * is unchanged, and the frontier tick resolves the queued attack from its
 * stored natural origin while publishing no defusal field for an ordinary
 * record.
 *
 * These are **unchanged-behaviour guards** (plain `it`), not red-first
 * assertions: they must pass before *and* after the change, and a new persisted
 * field, a dropped queue or a schema bump fails them loudly.
 */
describe('old-save compatibility for the counter-push (AH-0MWR34LQH007M5HR)', () => {
  /**
   * A save captured before the counter-push: a ring with a queued attack, the
   * shipped fields only and no new persisted field.
   *
   * The three-hex geometry is deliberate: `hex-held`'s only neighbour is
   * `hex-origin`, so the queued attack's stored natural origin is unambiguous
   * (the same derivation the panel and the defusal rule use).
   */
  function preChangeSave(): HangarWarPayload {
    const base = JSON.parse(
      serialisePayload(VALID_HANGAR_WAR_PAYLOAD),
    ) as HangarWarPayload;
    return {
      ...base,
      seed: 424242,
      ring: {
        ringIndex: 1,
        hexes: [
          {
            id: 'hex-held',
            q: 1,
            r: 0,
            held: true,
            aggression: 0,
            defender: {
              hullId: 'hull-1',
              defenceRating: 0,
              bankedMinerals: 0,
            },
            bossDefeated: true,
            grantedWeapon: null,
          },
          {
            id: 'hex-origin',
            q: 0,
            r: 1,
            held: false,
            aggression: 0,
            defender: null,
            bossDefeated: false,
            grantedWeapon: null,
          },
          {
            id: 'hex-far',
            q: -1,
            r: 1,
            held: false,
            aggression: 0,
            defender: null,
            bossDefeated: false,
            grantedWeapon: null,
          },
        ],
      },
      pendingAttacks: [{ hexId: 'hex-held', force: 400 }],
      bestScore: 0,
      frontierTick: 0,
    };
  }

  it('loads, re-saves and resolves a pre-change payload with no new field or schema bump', () => {
    const payload = preChangeSave();
    // The captured bytes: what a pre-change build wrote is what loads back.
    const storage = storageWithRaw(serialisePayload(payload));

    const loaded = loadHangarWarPayload(storage)!;
    // Byte-identical structure: nothing dropped, nothing synthesised.
    expect(loaded).toEqual(payload);
    expect(Object.keys(loaded)).toEqual(Object.keys(payload));
    expect('deploymentWon' in loaded).toBe(false);
    expect('defusals' in loaded).toBe(false);
    // No schema bump: this change is field-free by design.
    expect(HANGAR_WAR_VERSION).toBe(1);
    expect(loaded.version).toBe(payload.version);

    // Writing the loaded save back reproduces the same structure.
    saveHangarWarPayload(loaded, storage);
    const rewritten = JSON.parse(
      storage.getItem(HANGAR_WAR_STORAGE_KEY)!,
    ) as HangarWarPayload;
    expect(rewritten).toEqual(payload);
    expect(rewritten.version).toBe(payload.version);

    // The loaded queue still resolves from its stored natural origin …
    const resolved = runFrontierTick(loaded, { clock: frontierClockFor(loaded) });
    expect(resolved.record.attacks).toHaveLength(1);
    expect(resolved.record.attacks[0].source).toBe('pending');
    expect(resolved.record.attacks[0].hexId).toBe('hex-held');
    expect(resolved.record.attacks[0].attackerOriginId).toBe('hex-origin');
    expect(resolved.payload.pendingAttacks).toEqual([]);

    // … and an ordinary record publishes no defusal field (absent when empty,
    // the `weakenedHex` precedent), so an old save's tick keeps its exact
    // shape — on the payload and on the record.
    expect('defusals' in resolved.record).toBe(false);
    expect(Object.keys(resolved.payload).sort()).toEqual(
      Object.keys(payload).sort(),
    );
    expect(Object.keys(resolved.record).sort()).toEqual(
      [
        'aggressionBudget',
        'attacks',
        'beatableCeiling',
        'deltas',
        'fell',
        'hexIncome',
        'playerStrength',
        'rose',
        'tick',
      ].sort(),
    );
  });
});

/**
 * Bought weapon evolutions through the store (AH-0MX4WTJVP009TPT5 AC5).
 *
 * `unlockedEvolutions` is the third field-presence-migrated owned set: a fresh
 * payload carries it empty, a purchase round-trips, and a pre-purchase save
 * loads as "nothing evolved" with no schema bump.
 */
function unlockedEvolutionsOf(
  payload: HangarWarPayload,
): string[] | undefined {
  return (payload.hangar as unknown as { unlockedEvolutions?: string[] })
    .unlockedEvolutions;
}

describe('hangar evolution purchases through the store (AH-0MX4WTJVP009TPT5)', () => {
  it('starts a fresh war with nothing evolved', () => {
    expect(unlockedEvolutionsOf(createDefaultPayload(7))).toEqual([]);
  });

  it('round-trips a bought evolution', () => {
    const storage = createInMemoryHangarWarStorage();
    const payload: HangarWarPayload = {
      ...createDefaultPayload(11),
      hangar: {
        ...createDefaultPayload(11).hangar,
        unlockedEvolutions: ['chain_ricochet', 'fan_escort'],
      },
    };

    saveHangarWarPayload(payload, storage);
    const loaded = loadHangarWarPayload(storage)!;

    expect(unlockedEvolutionsOf(loaded)).toEqual([
      'chain_ricochet',
      'fan_escort',
    ]);
  });

  it('loads a pre-purchase save as nothing evolved, with no version bump (AC5)', () => {
    const loaded = parseHangarWarPayload(validRecord());

    expect(loaded).not.toBeNull();
    expect('unlockedEvolutions' in loaded!.hangar).toBe(false);
    expect(unlockedEvolutionsOf(loaded!) ?? []).toEqual([]);
    expect(loaded!.version).toBe(HANGAR_WAR_VERSION);
  });

  it('collapses a corrupt evolution set exactly like the other owned sets (AC5)', () => {
    const payload = validRecord();
    hangarRecord(payload).unlockedEvolutions = [
      'chain_ricochet',
      'chain_ricochet',
      '',
      42,
      null,
      '  fan_escort  ',
    ];
    expect(unlockedEvolutionsOf(parseHangarWarPayload(payload)!)).toEqual([
      'chain_ricochet',
      'fan_escort',
    ]);

    const nonList = validRecord();
    hangarRecord(nonList).unlockedEvolutions = 'chain_ricochet';
    expect(unlockedEvolutionsOf(parseHangarWarPayload(nonList)!)).toEqual([]);
  });

  it('records a purchase in the same write as the spend (AC5)', () => {
    const payload = createDefaultPayload(3);
    payload.hangar.bankedMinerals = 10_000;
    payload.hangar.bankedCores = 100;
    payload.hangar.unlockedWeapons = ['ricochet', 'arc'];
    payload.hangar.weaponLevels = [
      { id: 'ricochet', level: EVOLUTION_MIN_HALF_LEVEL },
      { id: 'arc', level: EVOLUTION_MIN_HALF_LEVEL },
    ];
    const evolution = findHangarEntry('chain_ricochet')!;
    const result = buy(payload.hangar, evolution, { ringIndex: 2 });

    expect(result.ok).toBe(true);
    expect(result.hangar.unlockedEvolutions).toEqual(['chain_ricochet']);
    expect(result.hangar.bankedMinerals).toBe(10_000 - evolution.price.minerals);
  });
});

/**
 * Legacy starter saves survive the free-starter removal
 * (AH-0MXBCEW870030EKT, parent AH-0MXB0RDN4003B82B AC4 — unchanged-behaviour
 * guards).
 *
 * Removing the fresh-war free starter must not touch a save that already had
 * one. Migration is **field presence only**: a pre-field save keeps the
 * `spread` it already owned, an old save that recorded a starter keeps that id,
 * and neither is re-rolled, stripped or back-filled. These are plain `it`s
 * (the repo's unchanged-behaviour guard) so the preservation promise must hold
 * before *and* after the change; an implementation that re-rolled or stripped a
 * legacy save fails them loudly.
 */
describe('legacy starter saves are preserved (AH-0MXBCEW870030EKT)', () => {
  /** Storage pre-seeded with a full-payload record, exactly as a browser holds it. */
  function storageFor(record: Record<string, unknown>) {
    return storageWithRaw(serialisePayload(record));
  }

  it('keeps a pre-field save’s spread ownership and loadout, re-rolling nothing (AC1/AC2)', () => {
    // A genuine pre-field save: spread owned and fitted, no `starterWeaponId`.
    const record = validRecord();
    const hangar = hangarRecord(record);
    delete hangar.starterWeaponId;
    hangar.unlockedWeapons = ['spread', 'wave_laser'];
    hangar.activeLoadout = {
      startingWeapons: ['spread', 'wave_laser'],
      modifiers: [],
    };
    const storage = storageFor(record);

    const loaded = loadHangarWarPayload(storage)!;

    // Ownership and loadout are kept exactly as written …
    expect(loaded.hangar.unlockedWeapons).toEqual(['spread', 'wave_laser']);
    expect(loaded.hangar.activeLoadout).toEqual({
      startingWeapons: ['spread', 'wave_laser'],
      modifiers: [],
    });
    // … no starter field is synthesised (field-presence migration) and the
    // legacy resolve still names a weapon the save already owns (no re-roll).
    expect('starterWeaponId' in loaded.hangar).toBe(false);
    expect(loaded.hangar.unlockedWeapons).toContain(
      resolveStarterWeaponId(loaded.hangar),
    );
    expect(loaded.hangar.unlockedWeapons).toContain('spread');

    // Writing the migrated save back strips nothing: the owned set, the
    // loadout and the field-presence (no invented starter) all survive, and the
    // schema version is unchanged. (The store may grandfather a derived
    // `ownedPlans` record — an additive plan migration — but it never removes
    // or re-rolls what the save already held.)
    saveHangarWarPayload(loaded, storage);
    const rewritten = JSON.parse(
      storage.getItem(HANGAR_WAR_STORAGE_KEY)!,
    ) as Record<string, unknown>;
    const rewrittenHangar = hangarRecord(rewritten);
    expect(rewrittenHangar.unlockedWeapons).toEqual(['spread', 'wave_laser']);
    expect(rewrittenHangar.activeLoadout).toEqual({
      startingWeapons: ['spread', 'wave_laser'],
      modifiers: [],
    });
    expect('starterWeaponId' in rewrittenHangar).toBe(false);
    expect(rewritten.version).toBe(HANGAR_WAR_VERSION);
  });

  it('keeps a recorded starter id and the ownership it implies (AC3)', () => {
    const record = validRecord();
    const hangar = hangarRecord(record);
    hangar.starterWeaponId = 'spread';
    hangar.unlockedWeapons = ['spread'];
    hangar.activeLoadout = { startingWeapons: ['spread'], modifiers: [] };

    const loaded = loadHangarWarPayload(storageFor(record))!;

    expect(loaded.hangar.starterWeaponId).toBe('spread');
    expect(resolveStarterWeaponId(loaded.hangar)).toBe('spread');
    expect(loaded.hangar.unlockedWeapons).toContain('spread');
    expect(loaded.hangar.activeLoadout.startingWeapons).toEqual(['spread']);
  });

  it('keeps a recorded non-spread ring-1 starter and never re-rolls it from the seed (AC4)', () => {
    // Pick a recorded starter the seed’s fresh draw would *not* produce, so a
    // migrating re-roll would be visible as a changed id.
    const drawn = drawStarterWeaponId(VALID_HANGAR_WAR_PAYLOAD.seed);
    const recorded = drawn === 'wave_laser' ? 'ricochet' : 'wave_laser';
    const record = validRecord();
    const hangar = hangarRecord(record);
    hangar.starterWeaponId = recorded;
    hangar.unlockedWeapons = [recorded];
    hangar.activeLoadout = { startingWeapons: [recorded], modifiers: [] };

    const loaded = loadHangarWarPayload(storageFor(record))!;

    expect(loaded.hangar.starterWeaponId).toBe(recorded);
    expect(resolveStarterWeaponId(loaded.hangar)).toBe(recorded);
    // The seed’s fresh draw is not what a loaded old save resolves to.
    expect(resolveStarterWeaponId(loaded.hangar)).not.toBe(drawn);
    // That weapon’s ownership and its place in the loadout survive.
    expect(loaded.hangar.unlockedWeapons).toContain(recorded);
    expect(loaded.hangar.activeLoadout.startingWeapons).toEqual([recorded]);
  });
});

describe('save compatibility for generated rings (AH-0MWLE7863000CFEO)', () => {
  /**
   * A payload written before the generated-ring change: authored ring hexes
   * with `hex-r1-*` / `hex-r2-*` ids, a stored `frontierTick`, and no
   * `weaponLevels` / `powerUpLevels` fields. The key order matches the parser's
   * so a save/load cycle can be compared byte-for-byte.
   */
  function legacyAuthoredPayload(): HangarWarPayload {
    return {
      version: HANGAR_WAR_VERSION,
      seed: 987_654,
      hangar: {
        bankedMinerals: 120,
        bankedCores: 2,
        unlockedHulls: ['hull-1', 'hull-2'],
        unlockedWeapons: ['spread'],
        ownedModifiers: ['extra-life'],
        activeHull: 'hull-2',
        activeLoadout: { startingWeapons: ['spread'], modifiers: [] },
      },
      ring: {
        ringIndex: 2,
        hexes: [
          {
            id: 'hex-r1-1',
            q: 1,
            r: 0,
            held: true,
            aggression: 3,
            defender: {
              hullId: 'hull-1',
              defenceRating: 9,
              bankedMinerals: 14,
            },
            bossDefeated: true,
            grantedWeapon: 'waveLaser',
          },
          {
            id: 'hex-r1-2',
            q: 1,
            r: -1,
            held: false,
            aggression: 2,
            defender: null,
            bossDefeated: false,
            grantedWeapon: null,
          },
          {
            id: 'hex-r2-1',
            q: 2,
            r: 0,
            held: true,
            aggression: 4,
            defender: {
              hullId: 'hull-2',
              defenceRating: 11,
              bankedMinerals: 20,
            },
            bossDefeated: false,
            grantedWeapon: null,
          },
        ],
      },
      pendingAttacks: [{ hexId: 'hex-r1-1', force: 6 }],
      bestScore: 9100,
      frontierTick: 5,
    };
  }

  it('loads and round-trips a legacy authored payload byte-for-byte with no version bump (AC1/AC2)', () => {
    const legacy = legacyAuthoredPayload();
    const rawBefore = serialisePayload(legacy);
    const storage = storageWithRaw(rawBefore);

    const loaded = loadHangarWarPayload(storage);

    expect(loaded).not.toBeNull();
    expect(loaded).toEqual(legacy);
    // No schema version bump: this change adds no persisted field.
    expect(HANGAR_WAR_VERSION).toBe(1);
    expect(loaded!.version).toBe(1);
    // The fields an old payload legitimately lacks stay absent.
    expect('weaponLevels' in loaded!.hangar).toBe(false);
    expect('powerUpLevels' in loaded!.hangar).toBe(false);
    expect(loaded!.frontierTick).toBe(5);
    // Every hex survives with its id, coordinate, held state, aggression and
    // defender exactly as authored.
    expect(loaded!.ring).toEqual(legacy.ring);
    expect(loaded!.ring.hexes.map((hex) => hex.id)).toEqual([
      'hex-r1-1',
      'hex-r1-2',
      'hex-r2-1',
    ]);

    // Save the loaded payload back: the stored bytes are byte-for-byte the
    // legacy save, with no version bump and no field added.
    expect(saveHangarWarPayload(loaded!, storage)).toBe(true);
    expect(storage.getItem(HANGAR_WAR_STORAGE_KEY)).toBe(rawBefore);
    expect(loadHangarWarPayload(storage)).toEqual(legacy);
  });

  it('never regenerates or discards a stored ring, even with a different seed (AC1)', () => {
    const legacy = legacyAuthoredPayload();
    const storage = storageWithRaw(serialisePayload(legacy));
    const loaded = loadHangarWarPayload(storage)!;

    const rematerialised = materialiseRing(loaded);
    // A different seed's definitions must not rewrite the stored ring either.
    const withOtherSeed = materialiseRing(
      { ...loaded, seed: 1 },
      ringDefinitionsFor(1, loaded.ring.ringIndex),
    );

    expect(rematerialised.ring).toEqual(legacy.ring);
    expect(withOtherSeed.ring).toEqual(legacy.ring);
  });

  it('preserves a partial ring exactly and generates the next ring from the seed (AC3)', () => {
    const seed = 4242;
    const generated = materialiseRing(createDefaultPayload(seed));
    // Only two of ring 1's six hexes are stored, both held so the ring can be
    // opened (the rush/secure line); one carries a defender.
    const partialHexes = generated.ring.hexes.slice(0, 2).map((hex, index) => ({
      ...hex,
      held: true,
      defender:
        index === 0
          ? { hullId: 'hull-1', defenceRating: 8, bankedMinerals: 12 }
          : null,
    }));
    const partial: HangarWarPayload = {
      ...createDefaultPayload(seed),
      ring: { ringIndex: 1, hexes: partialHexes },
    };
    const storage = createInMemoryHangarWarStorage();

    saveHangarWarPayload(partial, storage);
    const loaded = loadHangarWarPayload(storage)!;

    // Stored exactly: not padded up to the generated ring's six hexes.
    expect(loaded.ring.hexes).toHaveLength(2);
    expect(loaded.ring).toEqual(partial.ring);
    expect(materialiseRing(loaded).ring).toEqual(partial.ring);

    // The next ring opened is generated from the persisted seed.
    const advanced = openNextRing(loaded);
    expect(advanced.opened).toBe(true);
    expect(advanced.ringIndex).toBe(2);
    expect(advanced.payload.ring.hexes).toHaveLength(2 + 12);
    expect(advanced.payload.ring.hexes.slice(0, 2)).toEqual(partialHexes);
    expect(
      advanced.payload.ring.hexes.slice(2).map((hex) => hex.id),
    ).toEqual(ringDefinitionsFor(seed, 2).map((definition) => definition.id));
  });

  it('generates a fresh empty ring from the seed and reloads without re-rolling (AC4)', () => {
    const seed = 1337;
    const fresh = createDefaultPayload(seed);
    expect(fresh.ring.hexes).toHaveLength(0);

    const materialised = materialiseRing(fresh);
    const expectedIds = ringDefinitionsFor(seed, 1).map(
      (definition) => definition.id,
    );
    expect(materialised.ring.hexes.map((hex) => hex.id)).toEqual(expectedIds);

    // Saving the empty ring and materialising after reload produces the same
    // hexes: generation is a pure function of the persisted seed and index.
    const storage = createInMemoryHangarWarStorage();
    saveHangarWarPayload(fresh, storage);
    const reloadedEmpty = loadHangarWarPayload(storage)!;
    expect(materialiseRing(reloadedEmpty)).toEqual(materialised);

    // Saving the generated ring and reloading keeps exactly those hexes: no
    // re-roll on reload, and re-materialising is a no-op.
    saveHangarWarPayload(materialised, storage);
    const reloaded = loadHangarWarPayload(storage)!;
    expect(reloaded).toEqual(materialised);
    expect(materialiseRing(reloaded)).toEqual(materialised);
  });

  it('round-trips a large ring index (ring 7) generated from the seed (AC6)', () => {
    const seed = 202_611;
    const emptyRingSeven: HangarWarPayload = {
      ...createDefaultPayload(seed),
      ring: { ringIndex: 7, hexes: [] },
    };
    const materialised = materialiseRing(emptyRingSeven);
    const expectedIds = ringDefinitionsFor(seed, 7).map(
      (definition) => definition.id,
    );

    expect(materialised.ring.ringIndex).toBe(7);
    expect(materialised.ring.hexes).toHaveLength(42);
    expect(materialised.ring.hexes.map((hex) => hex.id)).toEqual(expectedIds);

    const storage = createInMemoryHangarWarStorage();
    saveHangarWarPayload(materialised, storage);
    const reloaded = loadHangarWarPayload(storage)!;

    expect(reloaded).toEqual(materialised);
    expect(materialiseRing(reloaded)).toEqual(materialised);
  });

  it('degrades a corrupt or absent seed to a playable payload (AC5)', () => {
    const badSeeds: unknown[] = [
      undefined,
      null,
      'not-a-seed',
      Number.NaN,
      Number.POSITIVE_INFINITY,
      { seed: 1 },
    ];

    for (const seed of badSeeds) {
      const record = JSON.parse(
        serialisePayload({ ...legacyAuthoredPayload(), ring: undefined }),
      ) as Record<string, unknown>;
      delete record.ring;
      if (seed === undefined) delete record.seed;
      else record.seed = seed;

      expect(() => parseHangarWarPayload(record)).not.toThrow();
      const parsed = parseHangarWarPayload(record);
      expect(parsed, `seed ${String(seed)}`).not.toBeNull();
      expect(parsed!.seed, `seed ${String(seed)}`).toBe(0);
      expect(parsed!.hangar.unlockedHulls).toEqual(['hull-1', 'hull-2']);
      // The default empty ring is still playable: it generates from seed 0.
      const materialised = materialiseRing(parsed!);
      expect(materialised.ring.hexes).toHaveLength(6);
    }

    // The same degradation holds through the storage seam (raw JSON seed).
    const storage = storageWithRaw(
      serialisePayload({ ...legacyAuthoredPayload(), seed: 'corrupt' }),
    );
    const loaded = loadHangarWarPayload(storage);
    expect(loaded?.seed).toBe(0);
    expect(loaded?.ring).toEqual(legacyAuthoredPayload().ring);
  });

  it('degrades a non-object ring to an empty default ring (AC5)', () => {
    for (const ring of ['ring-1', 42, null, [], true]) {
      const record = { ...legacyAuthoredPayload(), ring };
      expect(() => parseHangarWarPayload(record)).not.toThrow();
      const parsed = parseHangarWarPayload(record);
      expect(parsed, `ring ${JSON.stringify(ring)}`).not.toBeNull();
      expect(parsed!.ring).toEqual({
        ringIndex: DEFAULT_RING_INDEX,
        hexes: [],
      });
      expect(parsed!.hangar).toEqual(legacyAuthoredPayload().hangar);
      expect(materialiseRing(parsed!).ring.hexes).toHaveLength(6);
    }
  });

  it('drops a malformed hex row and keeps the rest of the ring playable (AC5)', () => {
    const legacy = legacyAuthoredPayload();
    const record = {
      ...legacy,
      ring: {
        ringIndex: 2,
        hexes: [
          legacy.ring.hexes[0],
          { id: 'hex-broken-q', q: 'one', r: 0, held: true },
          { q: 1, r: 2, held: false },
          null,
          'hex-row',
          legacy.ring.hexes[1],
        ],
      },
    };

    expect(() => parseHangarWarPayload(record)).not.toThrow();
    const parsed = parseHangarWarPayload(record)!;
    expect(parsed.ring.hexes.map((hex) => hex.id)).toEqual([
      'hex-r1-1',
      'hex-r1-2',
    ]);
    expect(parsed.ring.hexes[0]).toEqual(legacy.ring.hexes[0]);

    // The salvaged payload still round-trips through storage.
    const storage = createInMemoryHangarWarStorage();
    saveHangarWarPayload(parsed, storage);
    expect(loadHangarWarPayload(storage)?.ring).toEqual(parsed.ring);
  });

  it('ignores unknown extra fields without throwing and keeps the payload playable (AC5)', () => {
    const legacy = legacyAuthoredPayload();
    const record = {
      ...legacy,
      futureTopLevel: { anything: true },
      hangar: { ...legacy.hangar, futureHangarField: 'ignored' },
      ring: {
        ...legacy.ring,
        futureRingField: [1, 2, 3],
        hexes: legacy.ring.hexes.map((hex, index) =>
          index === 0 ? { ...hex, futureHexField: 'ignored' } : hex,
        ),
      },
    };

    expect(() => parseHangarWarPayload(record)).not.toThrow();
    const parsed = parseHangarWarPayload(record);
    expect(parsed).not.toBeNull();
    // Unknown fields are dropped, never propagated or thrown on.
    expect('futureTopLevel' in parsed!).toBe(false);
    expect('futureHangarField' in parsed!.hangar).toBe(false);
    expect('futureRingField' in parsed!.ring).toBe(false);
    expect('futureHexField' in parsed!.ring.hexes[0]).toBe(false);
    // Every known field still survives and the payload is playable.
    expect(parsed!.ring).toEqual(legacy.ring);
    expect(parsed!.hangar).toEqual(legacy.hangar);
    expect(materialiseRing(parsed!).ring).toEqual(legacy.ring);
  });
});
