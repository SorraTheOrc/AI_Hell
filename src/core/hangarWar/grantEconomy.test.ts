/**
 * Grant economy with level-scaling repeats (AH-0MWLE73WV000Y7RR).
 *
 * The seeded ring generator draws from a finite hangar catalogue, while ring
 * `n` needs `6 × n` grants — so a deep ring must repeat. This suite is the
 * acceptance witness for the grant-economy rule (parent AH-0MWL4SNKR001CDAA,
 * producer Q3 = A):
 *
 * - AC1 — the generator prefers unowned catalogue entries; when a ring
 *   exhausts them it cycles level-capable entries (weapons / level-bearing
 *   power-ups); unlevellable repeats (hull / modifier) bank a mineral payout;
 *   every granted hex resolves to a real effect.
 * - AC2 — grant selection is deterministic for `(seed, ringIndex, hex)` and
 *   reads the fleet's owned sets (`weaponLevels` / `powerUpLevels` / unlocked
 *   hulls, weapons and modifiers) as an input; nothing owned leaves the golden
 *   assignment (and its draw count) untouched.
 * - AC3 — `withGrantedEntry` applies the level-scaling repeat rule: a repeat of
 *   a level-capable entry writes an effective level row above the base (`2`
 *   first), capped at `MAX_LEVEL`.
 * - AC4 — an unlevellable repeat banks its payout through the shipped banking
 *   rule (`bankSalvage`), and a replay of an already-held hex cannot
 *   double-count it (the stored `held` / `grantedWeapon` marker guards it).
 * - AC5 — a property test over many seeds and ring indices asserts every
 *   generated hex's `grants` id resolves to its catalogue entry with the
 *   matching `kind` — no unknown id, no silent no-op.
 * - AC6 — unit tests cover each rule above plus determinism.
 *
 * @module src/core/hangarWar/grantEconomy.test
 */

import { describe, expect, it } from 'vitest';

import {
  GRANT_REPEAT_MINERALS,
  resolveHexCapture,
  resolveHexGrant,
  withGrantedEntry,
} from './captureCycle';
import { createDefaultPayload, parseHangarWarPayload } from './hangarWarStore';
import { createRingState, generateSeededRing } from './hexRing';
import { findHangarEntry, MAX_PERMANENT_LEVEL } from './hangarEconomy';
import { MAX_LEVEL } from '../GameState';
import {
  HANGAR_CATALOGUE,
  STARTER_HULL_ID,
  type HangarEntry,
} from '../../data/hangarCatalogue';
import { GENERATED_RING_DEFINITIONS } from './__fixtures__/generatedRings';
import type { HangarState } from './types';
import type { GrantOwnership } from './hexRing';

/** Every catalogue id a hex may grant (hull / weapon / modifier / power-up). */
const GRANTABLE_IDS: readonly string[] = Object.freeze(
  HANGAR_CATALOGUE.filter(
    (entry) =>
      entry.id !== STARTER_HULL_ID &&
      (entry.kind === 'hull' ||
        entry.kind === 'weapon' ||
        entry.kind === 'modifier' ||
        entry.kind === 'power-up'),
  ).map((entry) => entry.id),
);

/** Every level-capable grant id (a shipped weapon or level-bearing power-up). */
const LEVEL_CAPABLE_IDS: readonly string[] = Object.freeze(
  HANGAR_CATALOGUE.filter(
    (entry) => entry.kind === 'weapon' || entry.kind === 'power-up',
  ).map((entry) => entry.id),
);

/** The catalogue entry behind a grant id, or `undefined`. */
function catalogueEntry(id: string): HangarEntry | undefined {
  return HANGAR_CATALOGUE.find((entry) => entry.id === id);
}

/** Whether `id` is a level-capable (weapon / level-bearing power-up) grant. */
function isLevelCapable(id: string): boolean {
  const kind = catalogueEntry(id)?.kind;
  return kind === 'weapon' || kind === 'power-up';
}

/** An ownership snapshot where the fleet owns every grantable id. */
function ownsEverything(extra: Partial<GrantOwnership> = {}): GrantOwnership {
  const weapons = GRANTABLE_IDS.filter(
    (id) => catalogueEntry(id)?.kind === 'weapon',
  );
  const hulls = GRANTABLE_IDS.filter((id) => catalogueEntry(id)?.kind === 'hull');
  const modifiers = GRANTABLE_IDS.filter(
    (id) => catalogueEntry(id)?.kind === 'modifier',
  );
  const powerUps = GRANTABLE_IDS.filter(
    (id) => catalogueEntry(id)?.kind === 'power-up',
  );
  return {
    unlockedHulls: [STARTER_HULL_ID, ...hulls],
    unlockedWeapons: weapons,
    ownedModifiers: modifiers,
    unlockedPowerUps: powerUps,
    ...extra,
  };
}

/** An ownership snapshot that owns every grantable id except `unowned`. */
function ownsAllExcept(unowned: readonly string[]): GrantOwnership {
  const excluded = new Set(unowned);
  const kept = (kind: HangarEntry['kind']): string[] =>
    GRANTABLE_IDS.filter((id) => catalogueEntry(id)?.kind === kind && !excluded.has(id));
  return {
    unlockedHulls: [STARTER_HULL_ID, ...kept('hull')],
    unlockedWeapons: kept('weapon'),
    ownedModifiers: kept('modifier'),
    unlockedPowerUps: kept('power-up'),
  };
}

describe('generator grant economy — preference for unowned entries (AC1/AC2/AC6)', () => {
  it('grants the unowned weapon to the weapon hex and the unowned hull to the special hex', () => {
    // Own everything except `spread` (the only unowned weapon) and `hull-3`
    // (the only unowned hull), plus one unowned modifier.
    const owned = ownsAllExcept(['spread', 'hull-3', 'hardened_plating']);
    const ring = generateSeededRing(1, 1, owned);

    const weaponHex = ring.hexes.find((hex) => hex.weaponHex);
    const specialHex = ring.hexes.find((hex) => hex.isSpecialMission === true);
    expect(weaponHex, 'ring 1 has a weapon hex').toBeDefined();
    expect(specialHex, 'ring 1 has a special-mission hex').toBeDefined();

    // The only unowned weapon in the ring-1 weapon pool is `spread`.
    expect(weaponHex!.grants).toBe('spread');
    // The only unowned hull is `hull-3`.
    expect(specialHex!.grants).toBe('hull-3');

    // The unowned modifier is preferred for an ordinary hex as well; the rest
    // of the ring has exhausted the unowned catalogue entries, so the remaining
    // ordinary hexes cycle level-capable entries instead of repeating hulls or
    // modifiers.
    const ordinaryGrants = ring.hexes
      .filter((hex) => !hex.weaponHex && hex.isSpecialMission !== true)
      .map((hex) => hex.grants);
    expect(ordinaryGrants).toContain('hardened_plating');
    for (const id of ordinaryGrants) {
      if (id === 'hardened_plating') continue;
      expect(
        isLevelCapable(id),
        `exhausted ordinary grant ${id} must be level-capable`,
      ).toBe(true);
    }
  });

  it('treats a level row as ownership even when the build set omits the id', () => {
    // Two unowned weapons (`cluster`, `spread`) with no level rows: some seed
    // will pick `cluster` for the weapon hex, so it is genuinely in contention.
    const withoutRow = ownsAllExcept(['cluster', 'spread']);
    const weaponGrantsWithoutRow = Array.from({ length: 20 }, (_, i) =>
      generateSeededRing(i + 1, 1, withoutRow).hexes.find(
        (hex) => hex.weaponHex,
      )!.grants,
    );
    expect(weaponGrantsWithoutRow).toContain('cluster');

    // A stored `weaponLevels` row implies ownership even though the build set
    // omits `cluster`, so `spread` is now the sole unowned weapon for every
    // seed.
    const withRow: GrantOwnership = {
      ...withoutRow,
      weaponLevels: [{ id: 'cluster', level: 2 }],
    };
    for (let seed = 1; seed <= 20; seed += 1) {
      const ring = generateSeededRing(seed, 1, withRow);
      expect(
        ring.hexes.find((hex) => hex.weaponHex)!.grants,
        `seed ${seed} prefers the sole unowned weapon`,
      ).toBe('spread');
    }
  });

  it('prefers an unowned power-up over repeating owned entries', () => {
    // Everything is owned except the `magnet` power-up: the ring must spend it
    // as a real unowned grant before cycling repeats.
    const owned = ownsAllExcept(['magnet']);
    const ring = generateSeededRing(5, 2, owned);
    const ordinaryGrants = ring.hexes
      .filter((hex) => !hex.weaponHex && hex.isSpecialMission !== true)
      .map((hex) => hex.grants);
    expect(ordinaryGrants).toContain('magnet');
  });
});

describe('generator grant economy — exhaustion then level-capable cycling (AC1/AC6)', () => {
  it('cycles level-capable entries when the fleet already owns every catalogue entry', () => {
    const owned = ownsEverything();
    const ring = generateSeededRing(7, 4, owned);

    for (const hex of ring.hexes) {
      const grant = resolveHexGrant(hex.grants);
      expect(grant, `grant ${hex.grants} resolves`).not.toBeNull();
      if (hex.isSpecialMission === true) {
        // A special-mission repeat must still be a hull (loudly validated),
        // whose unlevellable repeat pays the mineral payout at capture.
        expect(grant!.kind).toBe('hull');
      } else {
        // Every weapon/ordinary hex that has exhausted the unowned entries
        // repeats a level-capable entry so the capture raises a level.
        expect(
          isLevelCapable(hex.grants),
          `exhausted hex ${hex.id} grant ${hex.grants} is level-capable`,
        ).toBe(true);
      }
    }
  });

  it('still cycles level-capable entries when every level-capable entry is at the cap', () => {
    const cappedRows = LEVEL_CAPABLE_IDS.map((id) => ({ id, level: MAX_LEVEL }));
    const owned = ownsEverything({
      weaponLevels: cappedRows.filter((row) => catalogueEntry(row.id)?.kind === 'weapon'),
      powerUpLevels: cappedRows.filter(
        (row) => catalogueEntry(row.id)?.kind === 'power-up',
      ),
    });
    const ring = generateSeededRing(11, 3, owned);

    for (const hex of ring.hexes) {
      const grant = resolveHexGrant(hex.grants);
      expect(grant, `grant ${hex.grants} resolves`).not.toBeNull();
      if (hex.isSpecialMission !== true) {
        expect(isLevelCapable(hex.grants)).toBe(true);
      }
    }
  });

  it('cycles level-capable entries once a deep ring exhausts the catalogue pool', () => {
    // Ring 6 needs 36 hexes while the grant pool holds fewer than 25
    // hull/weapon/modifier entries: the ring must wrap onto level-capable
    // entries rather than repeating hulls/modifiers as tier-1 grants.
    const ring = generateSeededRing(1, 6);
    const ordinary = ring.hexes.filter(
      (hex) => !hex.weaponHex && hex.isSpecialMission !== true,
    );
    expect(ordinary.length).toBeGreaterThan(GRANTABLE_IDS.length);

    const unlevellable = ordinary.filter(
      (hex) => catalogueEntry(hex.grants)?.kind === 'hull' ||
        catalogueEntry(hex.grants)?.kind === 'modifier',
    );
    const seenUnlevellable = new Set<string>();
    for (const hex of unlevellable) {
      // Unlevellable entries are used at most once before the pool is
      // exhausted; overflow revolves through level-capable entries.
      expect(
        seenUnlevellable.has(hex.grants),
        `unlevellable ordinary grant ${hex.grants} repeated before exhaustion`,
      ).toBe(false);
      seenUnlevellable.add(hex.grants);
    }

    const levelCapable = ordinary.filter((hex) => isLevelCapable(hex.grants));
    // 34 ordinary hexes in ring 6 outnumber the catalogue pool, so the ring
    // must have repeated: every repeated grant is a level-capable entry (the
    // repeats that raise a weapon/power-up level at capture).
    expect(levelCapable.length).toBeGreaterThanOrEqual(9);
    const counts = new Map<string, number>();
    for (const hex of ordinary) {
      counts.set(hex.grants, (counts.get(hex.grants) ?? 0) + 1);
    }
    const repeated = [...counts.entries()].filter(([, count]) => count > 1);
    expect(repeated.length, 'the deep ring repeated some grants').toBeGreaterThan(0);
    for (const [id] of repeated) {
      expect(
        isLevelCapable(id),
        `repeated overflow grant ${id} cycles a level-capable entry`,
      ).toBe(true);
    }
  });
});

describe('generator grant selection — determinism and owned-set inputs (AC2/AC6)', () => {
  it('is deterministic for the same seed, ring and owned sets', () => {
    const owned = ownsAllExcept(['spread', 'hull-3', 'magnet']);
    for (const [seed, ringIndex] of [
      [1, 1],
      [42, 3],
      [777, 6],
    ] as const) {
      expect(generateSeededRing(seed, ringIndex, owned)).toEqual(
        generateSeededRing(seed, ringIndex, owned),
      );
    }
  });

  it('produces the golden assignment (no extra draw) when nothing is owned', () => {
    // A fresh fleet owns only the starter hull, which is not a grant candidate;
    // passing it must be byte-identical to calling the generator with no
    // ownership input at all (the pinned golden sequence).
    const fresh = createDefaultPayload(1).hangar;
    for (let ringIndex = 1; ringIndex <= 3; ringIndex += 1) {
      expect(generateSeededRing(1, ringIndex, fresh)).toEqual(
        generateSeededRing(1, ringIndex),
      );
    }
  });

  it('a different fleet ownership changes the deterministic choice', () => {
    const none = generateSeededRing(1, 1);
    const some = generateSeededRing(1, 1, ownsEverything());
    expect(some.hexes.map((hex) => hex.grants)).not.toEqual(
      none.hexes.map((hex) => hex.grants),
    );
  });
});

describe('withGrantedEntry — level-scaling repeat rule (AC3/AC6)', () => {
  it('records ownership and no level row on a first grant', () => {
    const hangar = createDefaultPayload(7).hangar;
    const grant = resolveHexGrant('rapid')!;
    const granted = withGrantedEntry(hangar, grant);

    expect(granted.unlockedWeapons).toContain('rapid');
    expect(granted.weaponLevels ?? []).toEqual([]);
    expect(granted.ownedPlans?.weapons).toContain('rapid');
  });

  it('raises a level-capable repeat above the base (first repeat records 2) and keeps climbing', () => {
    let hangar = createDefaultPayload(7).hangar;
    const grant = resolveHexGrant('rapid')!;

    hangar = withGrantedEntry(hangar, grant);
    hangar = withGrantedEntry(hangar, grant);
    expect(hangar.weaponLevels).toEqual([{ id: 'rapid', level: 2 }]);

    hangar = withGrantedEntry(hangar, grant);
    expect(hangar.weaponLevels).toEqual([{ id: 'rapid', level: 3 }]);
    // The owned set and plan are never duplicated by a repeat.
    expect(hangar.unlockedWeapons.filter((id) => id === 'rapid')).toHaveLength(1);
    expect(
      (hangar.ownedPlans?.weapons ?? []).filter((id) => id === 'rapid'),
    ).toHaveLength(1);
  });

  it('caps a repeated level-capable entry at MAX_LEVEL and banks a payout after the cap', () => {
    let hangar = createDefaultPayload(7).hangar;
    const grant = resolveHexGrant('spread')!;
    for (let repeat = 0; repeat < MAX_LEVEL + 4; repeat += 1) {
      hangar = withGrantedEntry(hangar, grant);
    }

    expect(hangar.weaponLevels).toEqual([{ id: 'spread', level: MAX_LEVEL }]);
    // Every repeat past the cap is a real effect through the shipped banking
    // rule, never a silent no-op.
    expect(hangar.bankedMinerals).toBe(GRANT_REPEAT_MINERALS * 4);
  });

  it('keeps a grant-raised level above the purchase ceiling through a save/load round trip (AH-0MXWT7FDM000Q2DH)', () => {
    // One grant records ownership; every repeat after it raises the level, so
    // seven grants leave a level-7 row (six repeats, base 1 → 7) — above the
    // purchase ladder (MAX_PERMANENT_LEVEL) and inside the storage bound
    // (MAX_LEVEL).
    let hangar = createDefaultPayload(7).hangar;
    const grant = resolveHexGrant('spread')!;
    for (let repeat = 0; repeat < 7; repeat += 1) {
      hangar = withGrantedEntry(hangar, grant);
    }
    const raised = MAX_PERMANENT_LEVEL + 2;
    expect(hangar.weaponLevels).toEqual([{ id: 'spread', level: raised }]);

    const payload = createDefaultPayload(7);
    payload.hangar.weaponLevels = hangar.weaponLevels;
    const loaded = parseHangarWarPayload(payload);
    expect(loaded).not.toBeNull();
    // The store's storage ceiling is the campaign MAX_LEVEL, so the
    // grant-raised row round-trips unchanged instead of clamping back to 5.
    expect(loaded!.hangar.weaponLevels).toEqual([
      { id: 'spread', level: raised },
    ]);
  });

  it('raises a power-up repeat through powerUpLevels', () => {
    let hangar = createDefaultPayload(7).hangar;
    const grant = resolveHexGrant('bomb')!;
    expect(grant.kind).toBe('power-up');

    hangar = withGrantedEntry(hangar, grant);
    expect(hangar.unlockedPowerUps).toContain('bomb');
    expect(hangar.powerUpLevels ?? []).toEqual([]);
    expect(hangar.ownedPlans?.powerUps).toContain('bomb');

    hangar = withGrantedEntry(hangar, grant);
    expect(hangar.powerUpLevels).toEqual([{ id: 'bomb', level: 2 }]);
  });

  it('never mutates the caller’s hangar (including nested level and plan rows)', () => {
    const base = createDefaultPayload(7).hangar;
    const once = withGrantedEntry(base, resolveHexGrant('hardened_plating')!);
    const withLevels: HangarState = {
      ...once,
      weaponLevels: [{ id: 'spread', level: 2 }],
      ownedPlans: { weapons: ['spread'], powerUps: [] },
    };
    const snapshot = JSON.parse(JSON.stringify(withLevels)) as HangarState;

    withGrantedEntry(withLevels, resolveHexGrant('spread')!);
    withGrantedEntry(withLevels, resolveHexGrant('hardened_plating')!);

    expect(withLevels).toEqual(snapshot);
  });
});

describe('unlevellable repeats — mineral payout through the banking rule (AC4/AC6)', () => {
  it('banks a mineral payout for a repeated hull instead of granting nothing', () => {
    const hangar = createDefaultPayload(7).hangar;
    const grant = resolveHexGrant('hull-2')!;
    expect(grant.kind).toBe('hull');

    const once = withGrantedEntry(hangar, grant);
    expect(once.bankedMinerals).toBe(0);
    const twice = withGrantedEntry(once, grant);

    expect(twice.bankedMinerals).toBe(GRANT_REPEAT_MINERALS);
    expect(twice.bankedCores).toBe(0);
    expect(twice.unlockedHulls.filter((id) => id === 'hull-2')).toHaveLength(1);
  });

  it('banks the same payout for a repeated modifier', () => {
    const hangar = createDefaultPayload(7).hangar;
    const grant = resolveHexGrant('hardened_plating')!;
    expect(grant.kind).toBe('modifier');

    const once = withGrantedEntry(hangar, grant);
    const twice = withGrantedEntry(once, grant);
    expect(twice.bankedMinerals).toBe(GRANT_REPEAT_MINERALS);
  });

  it('adds the payout on top of an existing balance', () => {
    const hangar = createDefaultPayload(7).hangar;
    hangar.bankedMinerals = 250;
    const grant = resolveHexGrant('hull-2')!;
    const once = withGrantedEntry(hangar, grant);
    const twice = withGrantedEntry(once, grant);
    expect(twice.bankedMinerals).toBe(250 + GRANT_REPEAT_MINERALS);
  });
});

describe('capture seam — repeat rule and replay guard (AC4)', () => {
  /** A fresh payload backed by the generated ring definitions. */
  function ringPayload(
    ringIndex = 1,
  ): ReturnType<typeof createDefaultPayload> {
    const payload = createDefaultPayload(7);
    payload.ring = createRingState(ringIndex, GENERATED_RING_DEFINITIONS);
    return payload;
  }

  it('banks a payout for a captured hex whose hull grant is already owned, and a replay cannot double-count it', () => {
    const payload = ringPayload(2);
    payload.hangar.unlockedHulls.push('hull-4');

    const first = resolveHexCapture(payload, {
      hexId: 'hex-r2-1',
      defenderHullId: 'hull-1',
      salvage: { runId: 'run-1', checkpointId: 'cp-1', minerals: 0, cores: 0 },
      definitions: GENERATED_RING_DEFINITIONS,
    });
    expect(first.ok).toBe(true);
    expect(first.payload.hangar.bankedMinerals).toBe(GRANT_REPEAT_MINERALS);
    expect(
      first.payload.hangar.unlockedHulls.filter((id) => id === 'hull-4'),
    ).toHaveLength(1);

    // Replaying from the already-held payload adds nothing: the stored held /
    // granted marker guards the repeat rule.
    const replay = resolveHexCapture(first.payload, {
      hexId: 'hex-r2-1',
      defenderHullId: 'hull-1',
      salvage: { runId: 'run-1', checkpointId: 'cp-1', minerals: 0, cores: 0 },
      definitions: GENERATED_RING_DEFINITIONS,
    });
    expect(replay.ok).toBe(true);
    expect(replay.payload.hangar.bankedMinerals).toBe(GRANT_REPEAT_MINERALS);
    expect(replay.payload.hangar.unlockedHulls).toEqual(
      first.payload.hangar.unlockedHulls,
    );
  });

  it('raises the level for a captured hex whose weapon grant is already owned, and a replay cannot re-level it', () => {
    const payload = ringPayload();
    payload.hangar.unlockedWeapons.push('wave_laser');

    const first = resolveHexCapture(payload, {
      hexId: 'hex-r1-6',
      defenderHullId: 'hull-1',
      salvage: { runId: 'run-1', checkpointId: 'cp-1', minerals: 0, cores: 0 },
      definitions: GENERATED_RING_DEFINITIONS,
    });
    expect(first.ok).toBe(true);
    expect(first.payload.hangar.weaponLevels).toEqual([
      { id: 'wave_laser', level: 2 },
    ]);

    const replay = resolveHexCapture(first.payload, {
      hexId: 'hex-r1-6',
      defenderHullId: 'hull-1',
      salvage: { runId: 'run-1', checkpointId: 'cp-1', minerals: 0, cores: 0 },
      definitions: GENERATED_RING_DEFINITIONS,
    });
    expect(replay.ok).toBe(true);
    expect(replay.payload.hangar.weaponLevels).toEqual([
      { id: 'wave_laser', level: 2 },
    ]);
  });
});

describe('property — every generated grant resolves to its catalogue entry (AC1/AC5)', () => {
  // This property test sweeps 25 seeds x 8 ring indices x 3 ownership states
  // (16,200 hex grants) plus the no-op loop — ~210 ms on an idle host, but the
  // shared host's load has been observed to slow it past Vitest's 5 s default
  // (AH-0MY89IZRA0061VEU), failing on the timeout rather than an assertion.
  // 60 s keeps >10x headroom over the observed contended worst case while
  // still failing a genuine hang, matching the load-robust reasoning of
  // AH-0MXHLKWLI007VJ9G and the heavy eval suites.
  it('over many seeds, ring indices and ownership states, no grant is unknown or a silent no-op', { timeout: 60_000 }, () => {
    const partialOwnership: GrantOwnership = {
      unlockedHulls: [STARTER_HULL_ID, 'hull-2'],
      unlockedWeapons: GRANTABLE_IDS.filter(
        (id, index) => catalogueEntry(id)?.kind === 'weapon' && index % 2 === 0,
      ),
      ownedModifiers: ['hardened_plating'],
      unlockedPowerUps: [],
      weaponLevels: [{ id: 'spread', level: 2 }],
    };
    const ownershipStates: ReadonlyArray<GrantOwnership | undefined> = [
      undefined,
      partialOwnership,
      ownsEverything(),
    ];

    for (let seed = 1; seed <= 25; seed += 1) {
      for (let ringIndex = 1; ringIndex <= 8; ringIndex += 1) {
        for (const owned of ownershipStates) {
          const ring = generateSeededRing(seed, ringIndex, owned);
          for (const hex of ring.hexes) {
            const grant = resolveHexGrant(hex.grants);
            expect(
              grant,
              `seed ${seed} ring ${ringIndex} hex ${hex.id} grant ${hex.grants}`,
            ).not.toBeNull();
            const entry = findHangarEntry(grant!.entryId);
            expect(
              entry,
              `seed ${seed} ring ${ringIndex} hex ${hex.id} grant ${hex.grants} is a catalogue entry`,
            ).not.toBeNull();
            expect(
              grant!.kind,
              `seed ${seed} ring ${ringIndex} hex ${hex.id} grant kind`,
            ).toBe(entry!.kind);
            if (hex.weaponHex) {
              expect(grant!.kind, `${hex.id} weapon hex grants a weapon`).toBe(
                'weapon',
              );
            }
            if (hex.isSpecialMission === true) {
              expect(grant!.kind, `${hex.id} special hex grants a hull`).toBe(
                'hull',
              );
            }
          }
        }
      }
    }

    // "Never a silent no-op": applying any generated grant to a fleet that
    // already owns everything either raises a level or banks a payout.
    const ownedHangar: HangarState = {
      ...createDefaultPayload(7).hangar,
      unlockedHulls: [STARTER_HULL_ID, ...GRANTABLE_IDS.filter((id) => catalogueEntry(id)?.kind === 'hull')],
      unlockedWeapons: GRANTABLE_IDS.filter((id) => catalogueEntry(id)?.kind === 'weapon'),
      ownedModifiers: GRANTABLE_IDS.filter((id) => catalogueEntry(id)?.kind === 'modifier'),
      unlockedPowerUps: GRANTABLE_IDS.filter((id) => catalogueEntry(id)?.kind === 'power-up'),
    };
    for (let seed = 1; seed <= 3; seed += 1) {
      for (let ringIndex = 1; ringIndex <= 6; ringIndex += 1) {
        for (const hex of generateSeededRing(seed, ringIndex, ownsEverything()).hexes) {
          const grant = resolveHexGrant(hex.grants);
          expect(grant).not.toBeNull();
          const before = JSON.stringify(ownedHangar);
          const after = withGrantedEntry(ownedHangar, grant!);
          expect(
            JSON.stringify(after),
            `seed ${seed} ring ${ringIndex} hex ${hex.id} grant ${hex.grants} must not be a no-op`,
          ).not.toBe(before);
        }
      }
    }
  });

  // The level-cap repeat in this suite must stay within the shipped campaign
  // cap the AC names, and the purchase ladder must still expose its own
  // ceiling (the two are distinct authored constants).
  it('uses the campaign MAX_LEVEL as the repeat cap', () => {
    expect(MAX_LEVEL).toBeGreaterThan(MAX_PERMANENT_LEVEL);
  });

  it('generates seeded rings through the same single catalogue seam', () => {
    // Sanity: every grantable id in the pool resolves through `resolveHexGrant`.
    for (const id of GRANTABLE_IDS) {
      expect(resolveHexGrant(id), `grant ${id}`).not.toBeNull();
    }
  });
});
