/**
 * Randomised starter weapon — red-first contract tests (AH-0MWWM4YSH00078CI).
 *
 * **TEST-FIRST.** This suite was authored before
 * `src/core/hangarWar/starterWeapon.ts` existed, wrapped in Vitest's
 * `it.fails` (the repo's red-before/green-after convention — see
 * `src/core/levelScaling.test.ts` and `src/core/enemyForceField.test.ts`), so
 * the suite stays green on pre-change HEAD while pinning the agreed contract.
 * The sibling implementation item (**AH-0MWWM4ZQE0069NB5**) creates the module
 * and **flips every `it.fails` below back to a plain `it`**; a leftover
 * `it.fails` then fails the suite, so this is a real target rather than a
 * permanent exemption.
 *
 * The module is loaded through a **non-literal** dynamic import on purpose: a
 * static `import './starterWeapon'` would fail `tsc --noEmit` (and therefore
 * the build) while the module is still absent, and would break again if it were
 * ever removed.
 *
 * ## Pinned contract (AH-0MWWM4ZQE0069NB5 must match exactly)
 *
 * `src/core/hangarWar/starterWeapon.ts` — pure, deterministic, no I/O:
 *
 * - `starterWeaponPool(catalogue?)` — every `kind === 'weapon'` entry with
 *   `minRing <= 1` and `isPurchasableEntry(entry)`, in catalogue order. It
 *   iterates the data, never a hard-coded four, so a weapon injected through a
 *   test catalogue joins the pool with no code change (AH-0MWW6PNA5008NC91
 *   grows the shipped pool the same way). `spread` itself is in the pool;
 *   grant-only entries (`GRANT_ONLY_MIN_RING`) and every non-weapon kind are
 *   excluded.
 * - `drawStarterWeaponId(seed, catalogue?)` — the seeded draw over that pool
 *   through the existing `createHangarWarRng(seed)` stream. The same seed
 *   always yields the same id; a 512-seed sweep reaches every eligible id; a
 *   single-entry pool always yields that entry; and the draw **never touches
 *   `Math.random`**.
 * - `resolveStarterWeaponId(hangar, catalogue?)` — the war's recorded
 *   `hangar.starterWeaponId` when present and usable, else the legacy
 *   `STARTER_WEAPON_ID` (`spread`). A corrupt/unknown id falls back to the
 *   legacy constant and never throws.
 *
 * The fresh-payload half of the contract (draw → record → own → auto-equip,
 * at no cost) is pinned beside `createDefaultPayload` in
 * `hangarWarStore.test.ts`.
 *
 * @module src/core/hangarWar/starterWeapon.test
 */

import { describe, expect, it, vi } from 'vitest';

import {
  GRANT_ONLY_MIN_RING,
  HANGAR_CATALOGUE,
  STARTER_WEAPON_ID,
  isPurchasableEntry,
  type HangarEntry,
  type StartingWeaponDefinition,
} from '../../data/hangarCatalogue';
import type { HangarState } from './types';

/**
 * The `src/core/hangarWar/starterWeapon.ts` surface this suite pins.
 *
 * Declared test-locally because the module does not exist yet; the dynamic
 * import below is cast to it.
 */
interface StarterWeaponContract {
  /** The ring-1 draw pool, in catalogue order. */
  starterWeaponPool(
    catalogue?: readonly HangarEntry[],
  ): readonly StartingWeaponDefinition[];
  /** The seeded draw over that pool (same seed ⇒ same id). */
  drawStarterWeaponId(
    seed: number,
    catalogue?: readonly HangarEntry[],
  ): string;
  /** The war's starter, or the legacy `spread` when the hangar predates it. */
  resolveStarterWeaponId(
    hangar: HangarState,
    catalogue?: readonly HangarEntry[],
  ): string;
}

/**
 * Non-literal specifier so TypeScript does not resolve the (not yet existing)
 * module at type-check time. Vitest still resolves it at runtime; a missing
 * module rejects the dynamic import, which is the expected red on pre-change
 * HEAD.
 */
const STARTER_WEAPON_MODULE = './starterWeapon';

/** Loads the module under test; throws (⇒ expected red) on pre-change HEAD. */
async function starterWeapon(): Promise<StarterWeaponContract> {
  return (await import(STARTER_WEAPON_MODULE)) as StarterWeaponContract;
}

/** The additive per-war record the hangar gains (pinned test-first). */
type HangarWithStarter = HangarState & { readonly starterWeaponId?: string };

/**
 * Builds a catalogue weapon entry for the data-driven pool tests.
 *
 * The defaults are a ring-1, purchasable, non-starter weapon so it is eligible
 * out of the box; each test overrides only the field it is exercising.
 */
function weaponEntry(
  overrides: Partial<StartingWeaponDefinition> = {},
): StartingWeaponDefinition {
  return {
    id: 'injected_laser',
    kind: 'weapon',
    weaponId: 'wave_laser',
    name: 'Injected Laser',
    description: 'Test-only starting weapon entry.',
    price: { minerals: 250, cores: 3 },
    minRing: 1,
    starter: false,
    ...overrides,
  };
}

/** A minimal hangar shaped for {@link resolveStarterWeaponId}. */
function hangar(overrides: Partial<HangarWithStarter> = {}): HangarWithStarter {
  return {
    bankedMinerals: 0,
    bankedCores: 0,
    unlockedHulls: ['hull-1'],
    unlockedWeapons: [],
    ownedModifiers: [],
    activeHull: 'hull-1',
    activeLoadout: { startingWeapons: [], modifiers: [] },
    ...overrides,
  };
}

describe('starterWeaponPool — the ring-1 draw pool (AH-0MWWM4YSH00078CI)', () => {
  it('returns only purchasable ring-1 weapon entries', async () => {
    const { starterWeaponPool } = await starterWeapon();
    const pool = starterWeaponPool(HANGAR_CATALOGUE);

    expect(pool.length).toBeGreaterThan(0);
    for (const entry of pool) {
      expect(entry.kind, entry.id).toBe('weapon');
      expect(entry.minRing, entry.id).toBeLessThanOrEqual(1);
      expect(isPurchasableEntry(entry), entry.id).toBe(true);
    }
  });

  it('includes spread itself (a purchasable ring-1 weapon)', async () => {
    const { starterWeaponPool } = await starterWeapon();
    const ids = starterWeaponPool(HANGAR_CATALOGUE).map((entry) => entry.id);
    expect(ids).toContain(STARTER_WEAPON_ID);
  });

  it('excludes every grant-only entry', async () => {
    const { starterWeaponPool } = await starterWeapon();
    const ids = new Set(
      starterWeaponPool(HANGAR_CATALOGUE).map((entry) => entry.id),
    );

    const grantOnly = HANGAR_CATALOGUE.filter(
      (entry) => entry.minRing === GRANT_ONLY_MIN_RING,
    );
    // The shipped catalogue authors grant-only entries, so this is a real
    // exclusion rather than a vacuous loop.
    expect(grantOnly.length).toBeGreaterThan(0);
    for (const entry of grantOnly) {
      expect(ids.has(entry.id), entry.id).toBe(false);
    }

    const injectedGrantOnly = weaponEntry({
      id: 'injected_grant_only',
      minRing: GRANT_ONLY_MIN_RING,
    });
    const injectedIds = new Set(
      starterWeaponPool([...HANGAR_CATALOGUE, injectedGrantOnly]).map(
        (entry) => entry.id,
      ),
    );
    expect(injectedIds.has('injected_grant_only')).toBe(false);
  });

  it('excludes hulls, modifiers and power-ups', async () => {
    const { starterWeaponPool } = await starterWeapon();
    const poolIds = new Set(
      starterWeaponPool(HANGAR_CATALOGUE).map((entry) => entry.id),
    );

    const nonWeaponIds = HANGAR_CATALOGUE.filter(
      (entry) => entry.kind !== 'weapon',
    ).map((entry) => entry.id);
    expect(nonWeaponIds.length).toBeGreaterThan(0);
    for (const id of nonWeaponIds) {
      expect(poolIds.has(id), id).toBe(false);
    }
  });

  it('picks up a weapon injected through a test catalogue', async () => {
    const { starterWeaponPool } = await starterWeapon();
    const injected = weaponEntry({ id: 'injected_laser' });
    const ids = starterWeaponPool([...HANGAR_CATALOGUE, injected]).map(
      (entry) => entry.id,
    );
    // The pool iterates the data, never a hard-coded four.
    expect(ids).toContain('injected_laser');
  });

  it('excludes an injected ring-2 weapon', async () => {
    const { starterWeaponPool } = await starterWeapon();
    const gated = weaponEntry({ id: 'injected_ring2', minRing: 2 });
    const ids = starterWeaponPool([...HANGAR_CATALOGUE, gated]).map(
      (entry) => entry.id,
    );
    expect(ids).not.toContain('injected_ring2');
  });
});

describe('drawStarterWeaponId — seeded determinism (AH-0MWWM4YSH00078CI)', () => {
  it('returns the same id for the same seed on repeated calls', async () => {
    const { drawStarterWeaponId } = await starterWeapon();
    const seed = 1234;
    const first = drawStarterWeaponId(seed, HANGAR_CATALOGUE);
    const second = drawStarterWeaponId(seed, HANGAR_CATALOGUE);
    expect(second).toBe(first);
  });

  it('returns the same id from independent calls (fresh catalogue copy)', async () => {
    const { drawStarterWeaponId } = await starterWeapon();
    const seed = 0x5eed;
    const first = drawStarterWeaponId(seed, HANGAR_CATALOGUE);
    // A detached copy proves the draw depends on the seeded stream and the
    // catalogue's data/order, never on a mutable module-level cursor.
    const second = drawStarterWeaponId(seed, [...HANGAR_CATALOGUE]);
    expect(second).toBe(first);
  });

  it('reaches every eligible id across a 512-seed sweep', async () => {
    const { drawStarterWeaponId, starterWeaponPool } = await starterWeapon();
    const expected = starterWeaponPool(HANGAR_CATALOGUE)
      .map((entry) => entry.id)
      .sort();
    // Reachability is only meaningful over a pool with several members.
    expect(expected.length).toBeGreaterThan(1);

    const seen = new Set<string>();
    for (let seed = 0; seed < 512; seed += 1) {
      seen.add(drawStarterWeaponId(seed, HANGAR_CATALOGUE));
    }
    expect([...seen].sort()).toEqual(expected);
  });

  it('always returns the only eligible entry of a single-entry catalogue', async () => {
    const { drawStarterWeaponId } = await starterWeapon();
    const only = weaponEntry({ id: 'only_allowed' });

    for (let seed = 0; seed < 32; seed += 1) {
      expect(drawStarterWeaponId(seed, [only]), `seed ${seed}`).toBe(
        'only_allowed',
      );
    }
  });

  it('draws without touching Math.random', async () => {
    const { drawStarterWeaponId } = await starterWeapon();
    const randomSpy = vi.spyOn(Math, 'random');
    try {
      drawStarterWeaponId(7, HANGAR_CATALOGUE);
      expect(randomSpy).not.toHaveBeenCalled();
    } finally {
      randomSpy.mockRestore();
    }
  });
});

describe('resolveStarterWeaponId — per-war record with legacy fallback (AH-0MWWM4YSH00078CI)', () => {
  it('returns the recorded per-war starter when present', async () => {
    const { resolveStarterWeaponId } = await starterWeapon();
    expect(
      resolveStarterWeaponId(
        hangar({ starterWeaponId: 'wave_laser' }),
        HANGAR_CATALOGUE,
      ),
    ).toBe('wave_laser');
  });

  it('falls back to the legacy spread when the field is absent', async () => {
    const { resolveStarterWeaponId } = await starterWeapon();
    // A save written before the field landed carries no `starterWeaponId`.
    expect(resolveStarterWeaponId(hangar(), HANGAR_CATALOGUE)).toBe(
      STARTER_WEAPON_ID,
    );
    expect(resolveStarterWeaponId(hangar(), HANGAR_CATALOGUE)).toBe('spread');
  });

  it('falls back to the legacy spread for an unknown id, never throwing', async () => {
    const { resolveStarterWeaponId } = await starterWeapon();
    expect(
      resolveStarterWeaponId(
        hangar({ starterWeaponId: 'not_a_catalogue_weapon' }),
        HANGAR_CATALOGUE,
      ),
    ).toBe(STARTER_WEAPON_ID);
  });
});

/**
 * Legacy-save resolve — a usable, owned id for old saves
 * (AH-0MXBCEW870030EKT, parent AH-0MXB0RDN4003B82B AC4 — unchanged-behaviour
 * guards).
 *
 * Removing the fresh-war free starter keeps `resolveStarterWeaponId` as the
 * legacy read: an old save must still resolve to a weapon it actually owns, so
 * the fleet is never left without a fieldable starter. These are plain `it`s
 * because the promise holds before *and* after the change; a resolve that
 * re-rolled the seed or named an unowned id fails them.
 *
 * The existing `resolveStarterWeaponId` block above pins the *return value* for
 * a bare hangar; these pin the preservation property for a genuine old save —
 * the resolved id is a real catalogue weapon the save owns.
 */
describe('resolveStarterWeaponId — old saves resolve to an owned, usable id (AH-0MXBCEW870030EKT)', () => {
  /** Every catalogue weapon id, to assert a resolved id is fieldable. */
  const weaponIds = new Set(
    HANGAR_CATALOGUE.filter((item) => item.kind === 'weapon').map(
      (item) => item.id,
    ),
  );

  it('resolves a pre-field save to the spread it already owns (AC1/AC2)', async () => {
    const { resolveStarterWeaponId } = await starterWeapon();
    const legacy = hangar({
      unlockedWeapons: ['spread', 'wave_laser'],
      activeLoadout: { startingWeapons: ['spread'], modifiers: [] },
    });

    const resolved = resolveStarterWeaponId(legacy, HANGAR_CATALOGUE);

    expect(resolved).toBe(STARTER_WEAPON_ID);
    // Usable and owned: the resolved id is a real catalogue weapon the save
    // can field, so an old war is never left starter-less.
    expect(weaponIds.has(resolved)).toBe(true);
    expect(legacy.unlockedWeapons).toContain(resolved);
  });

  it('resolves a recorded spread starter to that same owned id (AC3)', async () => {
    const { resolveStarterWeaponId } = await starterWeapon();
    const legacy = hangar({
      starterWeaponId: 'spread',
      unlockedWeapons: ['spread'],
    });

    const resolved = resolveStarterWeaponId(legacy, HANGAR_CATALOGUE);

    expect(resolved).toBe('spread');
    expect(weaponIds.has(resolved)).toBe(true);
    expect(legacy.unlockedWeapons).toContain(resolved);
  });

  it('resolves a recorded different ring-1 starter and keeps it owned (AC4)', async () => {
    const { resolveStarterWeaponId } = await starterWeapon();
    const legacy = hangar({
      starterWeaponId: 'wave_laser',
      unlockedWeapons: ['wave_laser'],
    });

    const resolved = resolveStarterWeaponId(legacy, HANGAR_CATALOGUE);

    expect(resolved).toBe('wave_laser');
    expect(weaponIds.has(resolved)).toBe(true);
    expect(legacy.unlockedWeapons).toContain(resolved);
  });
});
