/**
 * Hangar catalogue — the special-mission reward hulls
 * (AH-0MWF0CUS3009M5SY, AH-0MWJ51KUS005WQK6).
 *
 * The post-MVP special-mission rewards are hulls with **extra hit points**
 * expressed through the shipped `HullDefinition` / `HullRunStats` model and
 * granted through `resolveHexGrant` rather than bought as currency (parent:
 * AH-0MVWZYIWX0008C55, Q2 = a). These tests pin the data that makes each
 * reward real, and the budgets that keep them from trivialising their ring:
 *
 * - **`hull-3` (ring 2)** — strictly more starting lives than the Bulwark
 *   Hull, still inside the run's own `MAX_LIVES` cap, and inside the ring-2
 *   aggression-band budget.
 * - **`hull-4` (ring 1)** — 4 starting lives and `baseDefence` 3: a real step
 *   over the starter Scrap Hull that stays clearly below the Bulwark, inside
 *   the ring-1 aggression band. It is **grant-only**: no reachable purchase
 *   path, so the special mission is its only source.
 * - **Grantable** — `resolveHexGrant` resolves each to the catalogue hull and
 *   `withGrantedEntry` lands it in `unlockedHulls`.
 * - **Not outclassing the purchase economy** — `hull-3` is a ring-2 purchase
 *   priced above the Bulwark Hull; `hull-4` is never purchasable at all.
 */

import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { MAX_LIVES } from '../core/GameState';
import { resolveHexGrant, withGrantedEntry } from '../core/hangarWar/captureCycle';
import { createRingState } from '../core/hangarWar/hexRing';
import { DEFAULT_FRONTIER_TUNING, ringAggressionBudget } from '../core/hangarWar/hexDefence';
import {
  buy,
  canBuy,
  cheapestUsefulUnlock,
  findHangarEntry,
  purchaseWeight,
  resolvePlayerStrength,
  STARTING_WEAPON_STRENGTH_WEIGHT,
  type HangarPurchaseContext,
} from '../core/hangarWar/hangarEconomy';
import { createDefaultPayload } from '../core/hangarWar/hangarWarStore';
import type { HangarState } from '../core/hangarWar/types';
import { GENERATED_RING_DEFINITIONS } from '../core/hangarWar/__fixtures__/generatedRings';
import { POWER_UP_CATALOGUE, type PowerUpId } from '../powerups/types';
import { WEAPON_CATALOGUE, type WeaponId } from '../utils/weapons';
import * as hangarCatalogueModule from './hangarCatalogue';
import {
  EVOLVED_WEAPON_IDS,
  WEAPON_PAIRINGS,
  getEvolvedWeaponDefinition,
} from '../utils/weaponEvolutions';
import {
  EVOLUTION_UNLOCK_ECONOMY,
  GRANT_ONLY_MIN_RING,
  HANGAR_CATALOGUE,
  HEX_GRANT_EFFECT_FREE_ALLOWLIST,
  STARTER_HULL_ID,
  STARTER_WEAPON_ID,
  isBotPurchaseCandidate,
  isPurchasableEntry,
  type HangarEntry,
  type HullDefinition,
  type ModifierDefinition,
  type StartingWeaponDefinition,
} from './hangarCatalogue';

/**
 * The hangar's authored **power-up** unlock entries (parent AH-0MWKT12BT001106T).
 *
 * A power-up is the tree's fourth purchasable kind: buying one spends the
 * two-currency price, records ownership in `hangar.unlockedPowerUps` and seeds
 * its permanent level row, so the buy-to-upgrade rule finally works for a
 * power-up in normal play. Read through a structural view because `kind`
 * narrows to `'hull' | 'weapon' | 'modifier'` on `dev` until the feature
 * lands — these specs run **red**, not crash (red-first contract tests).
 */
interface PowerUpUnlockView {
  readonly id: string;
  readonly kind: string;
  readonly name: string;
  readonly description: string;
  readonly price: { readonly minerals: number; readonly cores: number };
  readonly minRing: number;
  readonly starter: boolean;
  readonly powerUpId?: string;
}

/** Every authored power-up unlock, in catalogue order. */
function powerUpUnlocks(
  catalogue: readonly HangarEntry[] = HANGAR_CATALOGUE,
): PowerUpUnlockView[] {
  return (catalogue as unknown as readonly PowerUpUnlockView[]).filter(
    (entry) => entry.kind === 'power-up',
  );
}

/** The extra-hit-points hull under test (ring 2's special reward). */
const SPECIAL_HULL_ID = 'hull-3';

/** The ring-1 grant-only special reward under test. */
const RING_ONE_SPECIAL_HULL_ID = 'hull-4';

/** The shipped starter hull the ring-1 reward is measured against. */
const SCRAP_HULL_ID = 'hull-1';

/** The shipped purchasable hull the budget and price are measured against. */
const BULWARK_HULL_ID = 'hull-2';

/** The grant-only upgrade-bay hull under test (AH-0MY7ZCJ2Z003F8WT). */
const BAY_HULL_ID = 'hull-5';

/** A catalogue entry that must be a hull (fails loudly if the data drifts). */
function hullById(id: string): HullDefinition {
  const entry = findHangarEntry(id, HANGAR_CATALOGUE);
  expect(entry, `catalogue entry ${id}`).not.toBeNull();
  expect(entry!.kind).toBe('hull');
  return entry as HullDefinition;
}

/** A fresh hangar with `hullId` owned and equipped. */
function hangarFlying(hullId: string) {
  const base = createDefaultPayload(7).hangar;
  return {
    ...base,
    unlockedHulls: [...base.unlockedHulls, hullId],
    activeHull: hullId,
  };
}

describe('hangar catalogue — the ring-2 extra-hit-points hull', () => {
  it('itemises hull-3 as a hull with a name and a displayable description', () => {
    const hull = hullById(SPECIAL_HULL_ID);

    expect(hull.id).toBe(SPECIAL_HULL_ID);
    expect(hull.kind).toBe('hull');
    expect(hull.starter).toBe(false);
    expect(hull.name.trim().length).toBeGreaterThan(0);
    // The intel panel / hangar row needs a real sentence, not a placeholder.
    expect(hull.description.trim().length).toBeGreaterThan(20);
  });

  it('carries strictly more hit points than the Bulwark Hull, inside the run cap', () => {
    const special = hullById(SPECIAL_HULL_ID);
    const bulwark = hullById(BULWARK_HULL_ID);

    expect(special.runStats.startingLives).toBeGreaterThan(
      bulwark.runStats.startingLives,
    );
    expect(special.baseDefence).toBeGreaterThanOrEqual(bulwark.baseDefence);
    // A hull can never grant lives the run itself refuses to hold.
    expect(special.runStats.startingLives).toBeLessThanOrEqual(MAX_LIVES);
    // Extra hit points are paid for with manoeuvrability: the hull is slower
    // than the Bulwark, so it is a trade-off rather than a free upgrade.
    expect(special.runStats.speedMultiplier).toBeLessThan(
      bulwark.runStats.speedMultiplier,
    );
  });

  it('does not outclass the Bulwark Hull purchase economy', () => {
    const special = hullById(SPECIAL_HULL_ID);
    const bulwark = hullById(BULWARK_HULL_ID);

    // Ring 2 at the earliest: it can never undercut the ring-1 Bulwark buy.
    expect(special.minRing).toBeGreaterThanOrEqual(2);
    expect(purchaseWeight(special.price)).toBeGreaterThan(
      purchaseWeight(bulwark.price),
    );
  });

  it('stays inside the ring-2 aggression-band budget', () => {
    const ringTwo = createRingState(2, GENERATED_RING_DEFINITIONS);
    const bulwarkStrength = resolvePlayerStrength(hangarFlying(BULWARK_HULL_ID));
    const specialStrength = resolvePlayerStrength(hangarFlying(SPECIAL_HULL_ID));

    const baseMass = ringTwo.hexes.reduce(
      (sum, hex) => sum + hex.aggression,
      0,
    );
    const budgetFor = (strength: number): number =>
      baseMass +
      Math.round(
        (strength - 2) *
          (DEFAULT_FRONTIER_TUNING.gainPerStrengthPoint ?? 0),
      );
    const bulwarkBudget = ringAggressionBudget(
      bulwarkStrength,
      ringTwo,
      DEFAULT_FRONTIER_TUNING,
    );
    expect(bulwarkBudget).toBe(budgetFor(bulwarkStrength));

    // The special hull may add at most ONE strength point of ring-2 aggression
    // mass: extra survivability without turning the ring into a checklist.
    expect(specialStrength - bulwarkStrength).toBe(1);
    expect(
      ringAggressionBudget(specialStrength, ringTwo, DEFAULT_FRONTIER_TUNING),
    ).toBeLessThanOrEqual(bulwarkBudget + 1);
  });

  it('is granted through resolveHexGrant into the unlocked hulls', () => {
    const grant = resolveHexGrant(SPECIAL_HULL_ID);

    expect(grant).not.toBeNull();
    expect(grant).toMatchObject({
      grantId: SPECIAL_HULL_ID,
      entryId: SPECIAL_HULL_ID,
      kind: 'hull',
      weaponId: null,
    });

    const hangar = { ...createDefaultPayload(7).hangar };
    expect(hangar.unlockedHulls).toEqual([STARTER_HULL_ID]);

    const granted = withGrantedEntry(hangar, grant!);
    expect(granted.unlockedHulls).toContain(SPECIAL_HULL_ID);
    // The grant path is idempotent, exactly as every other catalogue grant.
    expect(withGrantedEntry(granted, grant!).unlockedHulls).toEqual(
      granted.unlockedHulls,
    );
    // The caller's hangar is never mutated.
    expect(hangar.unlockedHulls).toEqual([STARTER_HULL_ID]);
  });
});

/**
 * The ring-1 special reward (AH-0MWJ51KUS005WQK6, parent
 * AH-0MVWZYIWX0008C55 Q2 = a / Q3 = b).
 *
 * Ring 1's special pays a **ring-1-tier** hull: a survivability step over the
 * starter Scrap Hull that stays clearly below the Bulwark, so the Bulwark keeps
 * its value as both the `hex-r1-1` free grant and the ring-1 purchase. It is
 * **grant-only** — a catalogue entry so the grant resolves, but with no
 * reachable purchase path — so the special mission is the only way to own it.
 */
describe('hangar catalogue — the ring-1 grant-only reward hull', () => {
  it('itemises hull-4 as a named hull with a displayable description', () => {
    const hull = hullById(RING_ONE_SPECIAL_HULL_ID);

    expect(hull.id).toBe(RING_ONE_SPECIAL_HULL_ID);
    expect(hull.kind).toBe('hull');
    expect(hull.starter).toBe(false);
    expect(hull.name.trim().length).toBeGreaterThan(0);
    expect(hull.description.trim().length).toBeGreaterThan(20);
  });

  it('carries 4 starting lives and DEF 3: above the Scrap, below the Bulwark', () => {
    const reward = hullById(RING_ONE_SPECIAL_HULL_ID);
    const scrap = hullById(SCRAP_HULL_ID);
    const bulwark = hullById(BULWARK_HULL_ID);

    // AC3, fixed by the producer answer (Q2 = a).
    expect(reward.runStats.startingLives).toBe(4);
    expect(reward.baseDefence).toBe(3);

    // A real survivability step over the starter kit ...
    expect(reward.runStats.startingLives).toBeGreaterThan(
      scrap.runStats.startingLives,
    );
    expect(reward.baseDefence).toBeGreaterThan(scrap.baseDefence);
    // ... that can never undercut the Bulwark's free grant or purchase.
    expect(reward.runStats.startingLives).toBeLessThanOrEqual(
      bulwark.runStats.startingLives,
    );
    expect(reward.baseDefence).toBeLessThan(bulwark.baseDefence);
    // A hull can never grant lives the run itself refuses to hold.
    expect(reward.runStats.startingLives).toBeLessThanOrEqual(MAX_LIVES);
  });

  it('is grant-only: no reachable purchase path at any authored ring', () => {
    const reward = hullById(RING_ONE_SPECIAL_HULL_ID);

    // The sentinel gate is beyond every authored ring, so the entry is a
    // resolution target, never a purchase.
    expect(reward.minRing).toBe(GRANT_ONLY_MIN_RING);
    expect(reward.minRing).toBeGreaterThan(2);

    // Even a fleet with unlimited salvage cannot buy it, at any ring the game
    // can actually reach.
    const rich = {
      ...createDefaultPayload(7).hangar,
      bankedMinerals: 1_000_000,
      bankedCores: 100_000,
    };
    for (const ringIndex of [1, 2]) {
      const check = canBuy(rich, reward, { ringIndex });
      expect(check.ok, `hull-4 buyable at ring ${ringIndex}`).toBe(false);
      expect(check.reason).toBe('gated');
    }
  });

  it('stays inside the ring-1 aggression-band budget', () => {
    const ringOne = createRingState(1, GENERATED_RING_DEFINITIONS);
    const scrapStrength = resolvePlayerStrength(hangarFlying(SCRAP_HULL_ID));
    const rewardStrength = resolvePlayerStrength(
      hangarFlying(RING_ONE_SPECIAL_HULL_ID),
    );

    // One more rating point than the fresh starter fleet (DEF 3 vs DEF 2) ...
    expect(rewardStrength - scrapStrength).toBe(1);
    // ... and therefore at most one strength point of ring-1 aggression mass.
    const baseMass = ringOne.hexes.reduce(
      (sum, hex) => sum + hex.aggression,
      0,
    );
    const budgetFor = (strength: number): number =>
      baseMass +
      Math.round(
        (strength - 2) *
          (DEFAULT_FRONTIER_TUNING.gainPerStrengthPoint ?? 0),
      );
    const scrapBudget = ringAggressionBudget(
      scrapStrength,
      ringOne,
      DEFAULT_FRONTIER_TUNING,
    );
    expect(scrapBudget).toBe(budgetFor(scrapStrength));
    expect(
      ringAggressionBudget(rewardStrength, ringOne, DEFAULT_FRONTIER_TUNING),
    ).toBe(budgetFor(rewardStrength));
    expect(
      ringAggressionBudget(rewardStrength, ringOne, DEFAULT_FRONTIER_TUNING),
    ).toBeLessThanOrEqual(scrapBudget + 1);
  });

  it('is granted through resolveHexGrant into the unlocked hulls', () => {
    const grant = resolveHexGrant(RING_ONE_SPECIAL_HULL_ID);

    expect(grant).not.toBeNull();
    expect(grant).toMatchObject({
      grantId: RING_ONE_SPECIAL_HULL_ID,
      entryId: RING_ONE_SPECIAL_HULL_ID,
      kind: 'hull',
      weaponId: null,
    });

    const hangar = { ...createDefaultPayload(7).hangar };
    const granted = withGrantedEntry(hangar, grant!);
    expect(granted.unlockedHulls).toContain(RING_ONE_SPECIAL_HULL_ID);
    // Idempotent, exactly as every other catalogue grant.
    expect(withGrantedEntry(granted, grant!).unlockedHulls).toEqual(
      granted.unlockedHulls,
    );
    // The caller's hangar is never mutated.
    expect(hangar.unlockedHulls).toEqual([STARTER_HULL_ID]);
  });
});

/**
 * The upgrade-bay reward hull (parent AH-0MWEUSVJ1007EXJY, slice
 * AH-0MY7ZCJ2Z003F8WT).
 *
 * The bay hull is a **different** reward, not another life: it authors
 * `runStats.upgradeBays`, the one authored field that raises the run's
 * equipment cap above the shared `POWER_UP_SLOT_CAP` base. Everything else it
 * carries stays at the starter baseline, so the bay is the entire reward and
 * the choice reads differently from the extra-life hulls above.
 *
 * It is **grant-only** exactly like `hull-4`: a catalogue entry so the grant
 * resolves, with no reachable purchase path.
 */
describe('hangar catalogue — the grant-only upgrade-bay hull (AH-0MY7ZCJ2Z003F8WT)', () => {
  it('itemises hull-5 as a named hull with a displayable description', () => {
    const hull = hullById(BAY_HULL_ID);

    expect(hull.id).toBe(BAY_HULL_ID);
    expect(hull.kind).toBe('hull');
    expect(hull.starter).toBe(false);
    expect(hull.name.trim().length).toBeGreaterThan(0);
    expect(hull.description.trim().length).toBeGreaterThan(20);
  });

  it('authors one upgrade bay and no extra hit points', () => {
    const bay = hullById(BAY_HULL_ID);
    const scrap = hullById(SCRAP_HULL_ID);
    const bulwark = hullById(BULWARK_HULL_ID);

    // The authored reward: one bay, i.e. one slot above the base cap.
    expect(bay.runStats.upgradeBays).toBe(1);

    // The bay is the whole reward — lives stay at the starter baseline and the
    // hull never out-armours the Bulwark, so it cannot read as an extra-life
    // hull that also happens to carry slots.
    expect(bay.runStats.startingLives).toBe(scrap.runStats.startingLives);
    expect(bay.baseDefence).toBeLessThanOrEqual(bulwark.baseDefence);
  });

  it('is grant-only: no purchase path and never a bot purchase candidate', () => {
    const hull = hullById(BAY_HULL_ID);

    expect(isPurchasableEntry(hull)).toBe(false);
    expect(hull.minRing).toBe(GRANT_ONLY_MIN_RING);

    const rich = {
      ...createDefaultPayload(7).hangar,
      bankedMinerals: 1_000_000,
      bankedCores: 100_000,
    };
    for (const ringIndex of [1, 2]) {
      const check = canBuy(rich, hull, { ringIndex });
      expect(check.ok, `hull-5 buyable at ring ${ringIndex}`).toBe(false);
      expect(check.reason).toBe('gated');
    }

    // A zero-priced grant-only entry is never the attract bot's purchase.
    expect(isBotPurchaseCandidate(hull)).toBe(false);
  });

  it('leaves every other hull without an authored bay count', () => {
    const hulls = HANGAR_CATALOGUE.filter((entry) => entry.kind === 'hull');
    expect(hulls.length).toBeGreaterThan(1);

    for (const hull of hulls) {
      if (hull.id === BAY_HULL_ID) continue;
      // Absent = zero bays, so those hulls resolve to the base cap.
      expect(hull.runStats.upgradeBays, hull.id).toBeUndefined();
    }
  });

  it('is granted through resolveHexGrant into the unlocked hulls', () => {
    const grant = resolveHexGrant(BAY_HULL_ID);

    expect(grant).not.toBeNull();
    expect(grant).toMatchObject({
      grantId: BAY_HULL_ID,
      entryId: BAY_HULL_ID,
      kind: 'hull',
      weaponId: null,
    });

    const hangar = { ...createDefaultPayload(7).hangar };
    const granted = withGrantedEntry(hangar, grant!);
    expect(granted.unlockedHulls).toContain(BAY_HULL_ID);
    // Idempotent, exactly as every other catalogue grant.
    expect(withGrantedEntry(granted, grant!).unlockedHulls).toEqual(
      granted.unlockedHulls,
    );
    // The caller's hangar is never mutated.
    expect(hangar.unlockedHulls).toEqual([STARTER_HULL_ID]);
  });
});

/**
 * The power-up unlock kind (parent AH-0MWKT12BT001106T, red-first).
 *
 * Power-ups become the tree's fourth purchasable kind, so a fresh save can own
 * one in normal play (producer Q1 = (b), Q2 = (ii), Q3 = (1)). These specs pin
 * the **data**: the entry exists, it points at a real level-bearing shipped
 * power-up, it is priced and ring-gated, and it is never a consumable or the
 * field-pickup-only kind (which carry no permanent level to raise).
 *
 * RED until the authored entry and the `'power-up'` kind land.
 */
describe('hangar catalogue — the authored power-up unlock (AH-0MWKT12BT001106T)', () => {
  it('authors at least one buyable power-up entry', () => {
    const unlocks = powerUpUnlocks();

    // Producer Q3 = (1): author the shipped content here, not a seam nobody
    // calls. At least one entry, and every one of them is a real sale.
    expect(unlocks.length).toBeGreaterThanOrEqual(1);
    for (const entry of unlocks) {
      expect(entry.starter).toBe(false);
      // A reachable ring gate (not the grant-only sentinel).
      expect(entry.minRing).toBeGreaterThanOrEqual(1);
      expect(entry.minRing).toBeLessThan(GRANT_ONLY_MIN_RING);
    }
  });

  it('points every power-up entry at a level-bearing shipped power-up id', () => {
    const unlocks = powerUpUnlocks();
    expect(unlocks.length).toBeGreaterThan(0);

    for (const entry of unlocks) {
      const powerUpId = (entry.powerUpId ?? entry.id) as PowerUpId;
      const shipped = POWER_UP_CATALOGUE[powerUpId];
      // A real shipped power-up id, not a made-up string.
      expect(shipped, `shipped power-up ${powerUpId}`).toBeDefined();
      // A level-bearing permanent kind: never a consumable (charge pool) nor
      // the field-pickup-only kind, which have no permanent level to raise
      // (producer Q2 = (a), AC2).
      expect(shipped.consumable, `${powerUpId} consumable`).not.toBe(true);
      expect(
        shipped.fieldPickupOnly,
        `${powerUpId} field-pickup-only`,
      ).not.toBe(true);
    }
  });

  it('carries a name, a displayable description and a two-currency price', () => {
    const unlocks = powerUpUnlocks();
    expect(unlocks.length).toBeGreaterThan(0);

    for (const entry of unlocks) {
      expect(entry.name.trim().length).toBeGreaterThan(0);
      // The hangar row needs a real sentence, not a placeholder.
      expect(entry.description.trim().length).toBeGreaterThan(20);
      // The existing two-currency convention: non-negative integer minerals + cores.
      expect(Number.isInteger(entry.price.minerals)).toBe(true);
      expect(Number.isInteger(entry.price.cores)).toBe(true);
      expect(entry.price.minerals).toBeGreaterThanOrEqual(0);
      expect(entry.price.cores).toBeGreaterThanOrEqual(0);
      // A real purchase costs something (no free power-up, A2).
      expect(purchaseWeight(entry.price)).toBeGreaterThan(0);
    }
  });
});

/**
 * The catalogue-build API the derivation, economy and grant slices add
 * (AH-0MWWI3KIO001DY5C, AH-0MWWI3L3Z006LX3Z, AH-0MWWI3O2S0015GHM).
 *
 * These specs are deliberately **red-first**: they are written against the
 * intended post-change exports and must fail on today's tree for the
 * documented reason (no exclusion list, no `WEAPON_UNLOCK_ECONOMY`, no build
 * guards). They read the module through a structural view so a not-yet-landed
 * export fails as a clear per-spec assertion instead of aborting the module
 * load for every other spec in this file — the same red-first contract the
 * power-up specs above use.
 *
 * Committed as Vitest `it.fails(...)` — the repo's red-before/green-after
 * convention (see `src/powerups/powerUpIdNaming.test.ts`) — so `dev` stays
 * green while every body is a genuine red witness: each body fails today for
 * the documented reason. The dependent slice **flips the wrapper to a plain
 * `it(...)`** once the behaviour lands: the derivation item for coverage,
 * guards (a)/(b)/(d) and the capture resolver; the economy item for the
 * economy/retune specs and guard (c); the grant item for guard (e).
 *
 * Guard (e) landed with AH-0MWWI3O2S0015GHM, which flipped its
 * `it.fails(...)` wrapper to a plain `it(...)`.
 *
 * Pinned contract (turning these green means implementing exactly this
 * surface):
 *
 * - `HANGAR_EXCLUDED_WEAPON_IDS: readonly WeaponId[]` — the documented
 *   exclusion list (`['cannon']`).
 * - `WEAPON_UNLOCK_ECONOMY: Record<weapon id, { price, minRing, starter? }>`
 *   — authored, never derived; absence means grant-only.
 * - `deriveWeaponEntry(weapon)` — one hangar entry from a runtime weapon
 *   definition; `name`/`description`/`weaponId` from the weapon, economy from
 *   the side table.
 * - `validateHangarCatalogue(input?)` — the five fail-closed build guards,
 *   mirroring `validateWeaponCatalogue` / `applyWeaponCatalogueGuards`.
 */
interface WeaponUnlockEconomyRowView {
  readonly price: { readonly minerals: number; readonly cores: number };
  readonly minRing: number;
  readonly starter?: boolean;
}

interface HangarCatalogueDiagnosticView {
  readonly severity: 'error' | 'warning';
  /** Every id the finding is about (the actionable offender(s)). */
  readonly ids: readonly string[];
  /** The field/rule at fault. */
  readonly field: string;
  /** One human-readable line naming the ids and the reason. */
  readonly message: string;
}

interface HangarCatalogueValidationView {
  readonly ok: boolean;
  readonly diagnostics: readonly HangarCatalogueDiagnosticView[];
}

interface HangarCatalogueGuardInputView {
  /** The runtime weapon catalogue (id → definition); defaults to shipped. */
  readonly weapons?: Readonly<Record<string, { readonly id: string }>>;
  /** The catalogue entries to check; defaults to `HANGAR_CATALOGUE`. */
  readonly entries?: readonly HangarEntry[];
  /** The authored economy table; defaults to `WEAPON_UNLOCK_ECONOMY`. */
  readonly economy?: Readonly<
    Partial<Record<string, WeaponUnlockEconomyRowView>>
  >;
  /** Weapon ids deliberately not itemised; defaults to the shipped list. */
  readonly exclusions?: readonly string[];
  /**
   * Authored hex grant ids to check, **replacing** the shipped list. Defaults
   * to every `GENERATED_RING_DEFINITIONS` `grants` value.
   */
  readonly hexGrants?: readonly string[];
}

interface DerivedCatalogueApi {
  readonly HANGAR_EXCLUDED_WEAPON_IDS?: readonly string[];
  readonly WEAPON_UNLOCK_ECONOMY?: Readonly<
    Partial<Record<string, WeaponUnlockEconomyRowView>>
  >;
  readonly deriveWeaponEntry?: (weapon: unknown) => HangarEntry;
  readonly buildHangarCatalogue?: (
    weapons?: Readonly<Record<string, unknown>>,
  ) => readonly HangarEntry[];
  readonly validateHangarCatalogue?: (
    input?: HangarCatalogueGuardInputView,
  ) => HangarCatalogueValidationView;
}

const catalogueApi = hangarCatalogueModule as unknown as DerivedCatalogueApi;

/** Fails the calling spec clearly when a not-yet-landed export is missing. */
function excludedWeaponIds(): readonly string[] {
  const value = catalogueApi.HANGAR_EXCLUDED_WEAPON_IDS;
  expect(
    value,
    'hangarCatalogue must export HANGAR_EXCLUDED_WEAPON_IDS',
  ).toBeDefined();
  return value ?? [];
}

function weaponUnlockEconomy(): Readonly<
  Partial<Record<string, WeaponUnlockEconomyRowView>>
> {
  const value = catalogueApi.WEAPON_UNLOCK_ECONOMY;
  expect(
    value,
    'hangarCatalogue must export WEAPON_UNLOCK_ECONOMY',
  ).toBeDefined();
  return value ?? {};
}

function deriveWeaponEntry(weapon: unknown): HangarEntry {
  const derive = catalogueApi.deriveWeaponEntry;
  expect(
    derive,
    'hangarCatalogue must export deriveWeaponEntry',
  ).toBeTypeOf('function');
  if (derive === undefined) {
    throw new Error('deriveWeaponEntry is not exported yet (red-first spec)');
  }
  return derive(weapon);
}

function buildHangarCatalogue(
  weapons?: Readonly<Record<string, unknown>>,
): readonly HangarEntry[] {
  const build = catalogueApi.buildHangarCatalogue;
  expect(
    build,
    'hangarCatalogue must export buildHangarCatalogue',
  ).toBeTypeOf('function');
  if (build === undefined) {
    throw new Error('buildHangarCatalogue is not exported yet');
  }
  return build(weapons);
}

function validateHangarCatalogue(
  input?: HangarCatalogueGuardInputView,
): HangarCatalogueValidationView {
  const validate = catalogueApi.validateHangarCatalogue;
  expect(
    validate,
    'hangarCatalogue must export validateHangarCatalogue',
  ).toBeTypeOf('function');
  if (validate === undefined) {
    throw new Error('validateHangarCatalogue is not exported yet (red-first spec)');
  }
  return validate(input);
}

/** The `error` diagnostics mentioning `id`, for an actionable assertion. */
function errorsMentioning(
  result: HangarCatalogueValidationView,
  id: string,
): HangarCatalogueDiagnosticView[] {
  return result.diagnostics.filter(
    (entry) => entry.severity === 'error' && entry.message.includes(id),
  );
}

/**
 * Derived weapon coverage (AH-0MWWI3KIO001DY5C, parent AC2).
 *
 * The hand-authored weapon rows are replaced by entries derived from the
 * guarded runtime `WEAPON_CATALOGUE`, so every shipped weapon the player can
 * own has exactly one hangar entry and the only omissions are the documented
 * exclusion list. RED today: eleven shipped weapons (`rapid`, `arc`, …) have
 * no entry at all and `HANGAR_EXCLUDED_WEAPON_IDS` does not exist.
 */
describe('hangar catalogue — derived weapon coverage (parent AC2)', () => {
  /**
   * The shipped roster read from the CSV itself — the same 16 rows a designer
   * edits — rather than trusted from the in-code id union.
   */
  function csvWeaponIds(): string[] {
    const csv = readFileSync(new URL('./weapons.csv', import.meta.url), 'utf8');
    return csv
      .split(/\r?\n/)
      .filter((line) => line.trim() !== '' && !line.trimStart().startsWith('#'))
      .slice(1) // drop the header row
      .map((line) => line.slice(0, line.indexOf(',')));
  }

  it('documents `cannon` as the one weapon exclusion', () => {
    const excluded = excludedWeaponIds();
    expect(excluded).toEqual(['cannon']);
    // The exclusion is a real shipped weapon: the always-mounted permanent
    // default must never be sold in the unlock tree.
    expect(Object.keys(WEAPON_CATALOGUE)).toContain('cannon');
  });

  it('itemises every shipped weapon except the documented exclusions exactly once', () => {
    const excluded = excludedWeaponIds();
    const itemised = HANGAR_CATALOGUE.filter(
      (entry): entry is StartingWeaponDefinition => entry.kind === 'weapon',
    );

    for (const id of Object.keys(WEAPON_CATALOGUE)) {
      const matches = itemised.filter((entry) => entry.weaponId === id);
      if (excluded.includes(id)) {
        expect(matches, `excluded weapon ${id} must not be itemised`).toHaveLength(0);
      } else {
        expect(
          matches,
          `weapon ${id} must have exactly one hangar entry`,
        ).toHaveLength(1);
      }
    }
  });

  it('honours the 18-CSV-weapon minus exclusion count rule', () => {
    const csvIds = csvWeaponIds();
    expect(csvIds, 'src/data/weapons.csv rows').toHaveLength(18);

    const excluded = excludedWeaponIds();
    const itemised = HANGAR_CATALOGUE.filter((entry) => entry.kind === 'weapon');
    expect(itemised, 'weapon entries in HANGAR_CATALOGUE').toHaveLength(
      csvIds.length - excluded.length,
    );
  });

  it('derives from the guarded runtime catalogue, never the raw CSV parse', () => {
    // The derivation iterates the **guarded** runtime catalogue, which holds
    // one id per weapon: a row the weapon guard rejected runs its code-default
    // id, so it can never appear as a second id the derivation would itemise
    // twice (parent AC2). Ids line up exactly, and stay unique.
    const excluded = excludedWeaponIds();
    const expected = Object.keys(WEAPON_CATALOGUE).filter(
      (id) => !excluded.includes(id),
    );
    const itemised = HANGAR_CATALOGUE.filter(
      (entry): entry is StartingWeaponDefinition => entry.kind === 'weapon',
    ).map((entry) => entry.weaponId);

    expect([...itemised].sort()).toEqual([...expected].sort());
    expect(new Set(itemised).size).toBe(itemised.length);

    // A shipped entry's display copy comes straight from the runtime weapon
    // definition (the CSV row), so the hangar and the game cannot drift.
    const spread = HANGAR_CATALOGUE.find(
      (entry): entry is StartingWeaponDefinition =>
        entry.kind === 'weapon' && entry.weaponId === 'spread',
    );
    expect(spread).toMatchObject({
      name: WEAPON_CATALOGUE.spread.name,
      description: WEAPON_CATALOGUE.spread.description,
    });
  });

  it('passes its build-time guards on the shipped tree', () => {
    // The guard runs at catalogue build time (the module throws otherwise);
    // this proves the shipped tree is clean.
    const result = validateHangarCatalogue();
    expect(result.ok, JSON.stringify(result.diagnostics)).toBe(true);
  });

  it('derives a matching entry for an injected catalogue with an extra id (AC1)', () => {
    // No code change is needed for a new weapon row: the derivation reads the
    // injected catalogue, not a hand-authored list.
    const ghostId = 'ghost_weapon' as WeaponId;
    const ghost = {
      ...WEAPON_CATALOGUE.rapid,
      id: ghostId,
      name: 'Ghost Weapon',
      description: 'A ghost weapon that exists only in this fixture.',
    };
    const entries = buildHangarCatalogue({
      ...WEAPON_CATALOGUE,
      ghost_weapon: ghost,
    });
    const derived = entries.find(
      (entry): entry is StartingWeaponDefinition =>
        entry.kind === 'weapon' && entry.weaponId === ghostId,
    );

    expect(derived, 'derived entry for the injected weapon').toBeDefined();
    expect(derived).toMatchObject({
      id: 'ghost_weapon',
      kind: 'weapon',
      weaponId: 'ghost_weapon',
      name: 'Ghost Weapon',
      description: 'A ghost weapon that exists only in this fixture.',
    });
    // A weapon with no authored economy row is grant-only (the `hull-4` posture).
    expect(isPurchasableEntry(derived!)).toBe(false);
  });
});

/**
 * The authored `WEAPON_UNLOCK_ECONOMY` side table (AH-0MWWI3L3Z006LX3Z).
 *
 * Promotion to a purchasable unlock is an explicit authored decision, never a
 * derivation: the shipped anchors survive byte-for-byte (except `spread`, which
 * moved from the zero-price starter row to the entry tier, AH-0MXBCFMZE008TDVZ)
 * and the eleven formerly grant-only weapons joined them through the
 * producer-approved price ladder (AH-0MWWMIKCA0068VOT), so every non-excluded
 * weapon now has a purchase path. Landed: the table is exported and every key
 * is validated by guard (c) at catalogue build time.
 */
describe('hangar catalogue — WEAPON_UNLOCK_ECONOMY (parent AC3)', () => {
  it('is authored data carrying every sellable weapon — the four anchors plus the eleven-row ladder', () => {
    const economy = weaponUnlockEconomy();
    // Sorted so the pin is order-insensitive but exhaustive: 18 `weapons.csv`
    // rows − the `cannon` exclusion = 17 sellable weapons
    // (AH-0MWWMIKCA0068VOT).
    expect(Object.keys(economy).sort()).toEqual([
      'arc',
      'broadside',
      'cluster',
      'depth_charge',
      'dual',
      'heavy_slug',
      'mortar',
      'nova',
      'options',
      'quake',
      'railgun',
      'rapid',
      'rear_guard',
      'ricochet',
      'shard_swarm',
      'spread',
      'wave_laser',
    ]);
  });

  it('pins the authored prices, including spread’s entry-tier row', () => {
    const economy = weaponUnlockEconomy();

    // `spread` was the zero-price starter and is now a normal entry-tier weapon
    // (AH-0MXBCFMZE008TDVZ): 100/1, matching `dual`, and never a `starter` row
    // (no weapon is granted free any more).
    expect(economy.spread, 'WEAPON_UNLOCK_ECONOMY.spread').toBeDefined();
    expect(economy.spread!.price).toEqual({ minerals: 100, cores: 1 });
    expect(economy.spread!.minRing).toBe(1);
    expect(economy.spread!.starter).toBeUndefined();

    expect(economy.wave_laser, 'WEAPON_UNLOCK_ECONOMY.wave_laser').toBeDefined();
    expect(economy.wave_laser!.price).toEqual({ minerals: 120, cores: 1 });
    expect(economy.wave_laser!.minRing).toBe(1);

    expect(economy.ricochet, 'WEAPON_UNLOCK_ECONOMY.ricochet').toBeDefined();
    expect(economy.ricochet!.price).toEqual({ minerals: 90, cores: 2 });
    expect(economy.ricochet!.minRing).toBe(1);

    expect(economy.cluster, 'WEAPON_UNLOCK_ECONOMY.cluster').toBeDefined();
    expect(economy.cluster!.price).toEqual({ minerals: 160, cores: 1 });
    expect(economy.cluster!.minRing).toBe(1);
  });

  it('leaves no derived weapon grant-only — every non-excluded weapon is for sale', () => {
    const economy = weaponUnlockEconomy();
    const promoted = [
      'dual',
      'rapid',
      'options',
      'nova',
      'mortar',
      'arc',
      'quake',
      'depth_charge',
      'rear_guard',
      'broadside',
      'railgun',
      'shard_swarm',
      'heavy_slug',
    ];
    const itemised = HANGAR_CATALOGUE.filter(
      (entry): entry is StartingWeaponDefinition => entry.kind === 'weapon',
    );
    for (const id of promoted) {
      // The authored row promotes the derived entry: a real price and a real
      // ring gate, never the grant-only sentinel (AH-0MWWMIKCA0068VOT).
      expect(economy[id], `${id} must have an authored economy row`).toBeDefined();
      const entry = itemised.find((candidate) => candidate.weaponId === id);
      expect(entry, `${id} must have a derived hangar entry`).toBeDefined();
      expect(entry!.price, `${id} price`).toEqual(economy[id]!.price);
      expect(entry!.minRing, `${id} minRing`).toBe(economy[id]!.minRing);
      expect(purchaseWeight(entry!.price), `${id} price`).toBeGreaterThan(0);
      expect(isPurchasableEntry(entry!), `${id} purchasable`).toBe(true);
      expect(entry!.starter, `${id} starter`).toBe(false);
    }

    // No weapon entry is left grant-only: the whole non-excluded roster has a
    // purchase path, so a visible tree row can always be bought eventually.
    const grantOnlyWeapons = itemised.filter(
      (entry) => !isPurchasableEntry(entry),
    );
    expect(grantOnlyWeapons.map((entry) => entry.id)).toEqual([]);
  });
});

/**
 * Fail-closed catalogue-build guards (parent AC5).
 *
 * Mirroring `applyWeaponCatalogueGuards`, each guard drives a deliberately
 * broken fixture and must report a **non-empty, actionable** diagnostic naming
 * the offending id instead of silently skipping it. Guard (e) is the one that
 * was missing: before AH-0MWWI3O2S0015GHM an authored grant such as `rapid`
 * resolved to no catalogue entry and left the player owning an invisible
 * weapon.
 */
describe('hangar catalogue — fail-closed build guards', () => {
  it('(a) full coverage: a weapon with no entry fails loudly', () => {
    const ghostId = 'ghost_weapon';
    const weapons = {
      ...WEAPON_CATALOGUE,
      [ghostId]: { ...WEAPON_CATALOGUE.rapid, id: ghostId },
    };
    const result = validateHangarCatalogue({ weapons });

    expect(result.ok).toBe(false);
    expect(
      errorsMentioning(result, ghostId).length,
      `guard (a) must name ${ghostId}`,
    ).toBeGreaterThan(0);
  });

  it('(b) no duplicate entry ids across authored + derived', () => {
    const base = HANGAR_CATALOGUE.find(
      (entry): entry is StartingWeaponDefinition => entry.kind === 'weapon',
    );
    expect(base, 'a shipped weapon entry to duplicate').toBeDefined();
    const duplicate = { ...base!, name: `${base!.name} (duplicate)` };
    const result = validateHangarCatalogue({
      entries: [...HANGAR_CATALOGUE, duplicate],
    });

    expect(result.ok).toBe(false);
    expect(
      errorsMentioning(result, duplicate.id).length,
      `guard (b) must name ${duplicate.id}`,
    ).toBeGreaterThan(0);
  });

  it('(c) every economy key is a shipped, non-excluded weapon id', () => {
    const stale = validateHangarCatalogue({
      economy: {
        ...weaponUnlockEconomy(),
        ghost_weapon: { price: { minerals: 5, cores: 0 }, minRing: 1 },
      },
    });
    expect(stale.ok).toBe(false);
    expect(
      errorsMentioning(stale, 'ghost_weapon').length,
      'guard (c) must name a typo/stale key',
    ).toBeGreaterThan(0);

    // An excluded weapon is not a legal economy key either.
    const excluded = validateHangarCatalogue({
      economy: {
        ...weaponUnlockEconomy(),
        cannon: { price: { minerals: 5, cores: 0 }, minRing: 1 },
      },
    });
    expect(excluded.ok).toBe(false);
    expect(
      errorsMentioning(excluded, 'cannon').length,
      'guard (c) must reject an excluded weapon key',
    ).toBeGreaterThan(0);
  });

  it('(d) every entry weaponId resolves in the runtime weapon catalogue', () => {
    const base = HANGAR_CATALOGUE.find(
      (entry): entry is StartingWeaponDefinition => entry.kind === 'weapon',
    );
    expect(base, 'a shipped weapon entry to break').toBeDefined();
    const drift: HangarEntry = {
      ...base!,
      id: 'derived_ghost',
      weaponId: 'ghost_weapon' as WeaponId,
    };
    const result = validateHangarCatalogue({
      entries: [...HANGAR_CATALOGUE, drift],
    });

    expect(result.ok).toBe(false);
    expect(
      errorsMentioning(result, 'derived_ghost').length +
        errorsMentioning(result, 'ghost_weapon').length,
      'guard (d) must name the offending entry or weapon id',
    ).toBeGreaterThan(0);
  });

  it('(e) every authored hex grant resolves to an entry or the allowlist', () => {
    // The shipped authored grants all resolve now (this is the spec that `rapid`
    // failed before the derivation landed): the shipped tree carries no
    // guard-(e) diagnostic.
    const shipped = validateHangarCatalogue();
    expect(
      shipped.diagnostics.filter((entry) => entry.field === 'hexGrant'),
      'the shipped authored grants must all resolve',
    ).toEqual([]);

    // A drifting grant id fails closed, naming the offender.
    const drifted = validateHangarCatalogue({ hexGrants: ['ghost_grant'] });
    expect(drifted.ok).toBe(false);
    expect(
      errorsMentioning(drifted, 'ghost_grant').length,
      'guard (e) must name a drifting grant',
    ).toBeGreaterThan(0);

    // The former effect-free allowlist is now empty (AH-0MWWARIW6003F7OV):
    // the three ring-2 grants resolve to authored hull-upgrade modifier
    // entries, and `extra-life` resolves through its alias, so none raises.
    expect(HEX_GRANT_EFFECT_FREE_ALLOWLIST).toEqual([]);
    const formerlyAllowlisted = validateHangarCatalogue({
      hexGrants: [
        'extra-life',
        'armour-plating',
        'systems-upgrade',
        'firepower-up',
      ],
    });
    expect(
      formerlyAllowlisted.diagnostics.filter((entry) => entry.severity === 'error'),
      'formerly allowlisted grants must now resolve as catalogue entries',
    ).toEqual([]);
  });
});

/**
 * Ring-2 hull-training modifier grants (AH-0MWWARIW6003F7OV).
 *
 * The three ids `armour-plating`, `systems-upgrade` and `firepower-up` used to
 * fall through `resolveHexGrant`'s `kind: 'modifier'` default and land in
 * `ownedModifiers` with no catalogue entry. They are now named, grant-only
 * modifiers whose single `hull-upgrade` effect adds one level to a
 * `HullUpgrades` bucket, read from ownership and folded through the one rating
 * formula.
 */
describe('hangar catalogue — ring-2 hull-training modifier grants', () => {
  const HULL_UPGRADE_GRANTS = [
    { id: 'armour-plating', bucket: 'armour' },
    { id: 'systems-upgrade', bucket: 'systems' },
    { id: 'firepower-up', bucket: 'firepower' },
  ] as const;

  function modifierById(id: string): ModifierDefinition {
    const entry = findHangarEntry(id, HANGAR_CATALOGUE);
    expect(entry, `catalogue entry ${id}`).not.toBeNull();
    expect(entry!.kind).toBe('modifier');
    return entry as ModifierDefinition;
  }

  it('itemises each ring-2 grant as a named hull-upgrade modifier', () => {
    for (const { id, bucket } of HULL_UPGRADE_GRANTS) {
      const entry = modifierById(id);
      expect(entry.name.trim().length).toBeGreaterThan(0);
      expect(entry.description.trim().length).toBeGreaterThan(20);
      expect(entry.effect).toEqual({ kind: 'hull-upgrade', bucket, level: 1 });
    }
  });

  it('ships each as grant-only — no price and no purchase path', () => {
    for (const { id } of HULL_UPGRADE_GRANTS) {
      const entry = modifierById(id);
      expect(entry.price).toEqual({ minerals: 0, cores: 0 });
      expect(entry.minRing).toBe(GRANT_ONLY_MIN_RING);
      expect(isPurchasableEntry(entry)).toBe(false);
    }
  });

  it('resolves each through the catalogue, never the unknown fallback', () => {
    for (const { id } of HULL_UPGRADE_GRANTS) {
      expect(resolveHexGrant(id)).toEqual({
        grantId: id,
        entryId: id,
        kind: 'modifier',
        weaponId: null,
      });
    }
  });

  it('empties the effect-free allowlist so the guard still fails closed', () => {
    expect(HEX_GRANT_EFFECT_FREE_ALLOWLIST).toEqual([]);

    // A genuinely uncatalogued grant still fails closed, naming the offender.
    const drifted = validateHangarCatalogue({ hexGrants: ['ghost_grant'] });
    expect(drifted.ok).toBe(false);
    expect(
      errorsMentioning(drifted, 'ghost_grant').length,
      'guard (e) must name a drifting grant',
    ).toBeGreaterThan(0);
  });
});

/**
 * Retuning never reprices (parent AC6).
 *
 * The economy is authored, never derived from shipped tuning: `weapons.ts`
 * rules this out explicitly ("Baselines are frozen history — they are never
 * re-derived from the shipped data"). A designer editing a CSV row's
 * `subdivisions`/`bulletLifetime` must not silently change a price or ring
 * gate. The retune spec is green now that `WEAPON_UNLOCK_ECONOMY` and
 * `deriveWeaponEntry` exist and the economy is never read from tuning.
 */
describe('hangar catalogue — retuning never reprices', () => {
  it('a CSV tuning edit changes no price, minRing or starter value', () => {
    const economy = weaponUnlockEconomy();
    const shipped = WEAPON_CATALOGUE.wave_laser;
    const authored = economy.wave_laser;
    expect(authored, 'WEAPON_UNLOCK_ECONOMY.wave_laser').toBeDefined();

    const retuned = {
      ...shipped,
      // The designer's edit: a faster cadence and a longer effective range.
      fireRateMs: shipped.fireRateMs * 0.5,
      bulletLifetime: shipped.bulletLifetime * 2,
    };

    const before = deriveWeaponEntry(shipped) as StartingWeaponDefinition;
    const after = deriveWeaponEntry(retuned) as StartingWeaponDefinition;

    // The economy values are the authored ones, identical across tunings.
    expect(after.price).toEqual(authored!.price);
    expect(after.minRing).toBe(authored!.minRing);
    expect(after.starter).toBe(authored!.starter ?? false);
    expect(after.price).toEqual(before.price);
    expect(after.minRing).toBe(before.minRing);
    expect(after.starter).toBe(before.starter);

    // The entry points at the shipped weapon; tuning never leaks into it.
    expect(after.weaponId).toBe('wave_laser');
    expect(after).not.toHaveProperty('fireRateMs');
    expect(after).not.toHaveProperty('bulletLifetime');
  });
});

/**
 * The producer-approved price/ring ladder for the eleven derived weapons that
 * are promoted from grant-only to sellable (parent AH-0MWWGFDE1001FW4J, intake
 * brief 2026-11-25 Q1 = a / Q2 amended / Q3 = a).
 *
 * The table is the shipped data contract: {@link WEAPON_UNLOCK_ECONOMY} carries
 * every row and a repricing or ring move can never land silently. `weight` is
 * deliberately not a fourth authored column: it is `purchaseWeight(price) =
 * minerals + cores × CORE_MINERAL_EQUIVALENT` (`100`, `hangarEconomy.ts`), and
 * the ring-band invariants below derive it from the authored price.
 *
 * GREEN since AH-0MWWMIKCA0068VOT added the eleven rows: these specs were the
 * red-first witness on `dev` and now assert the shipped ladder.
 */
interface PromotedRow {
  readonly id: WeaponId;
  readonly minRing: 1 | 2;
  readonly price: { readonly minerals: number; readonly cores: number };
}

const PRICE_LADDER: readonly PromotedRow[] = [
  // ring 1 — entry tier, each at or above `hardened_plating` (180).
  { id: 'dual', minRing: 1, price: { minerals: 100, cores: 1 } },
  { id: 'rear_guard', minRing: 1, price: { minerals: 130, cores: 1 } },
  { id: 'shard_swarm', minRing: 1, price: { minerals: 140, cores: 1 } },
  { id: 'rapid', minRing: 1, price: { minerals: 110, cores: 2 } },
  { id: 'heavy_slug', minRing: 1, price: { minerals: 150, cores: 2 } },
  // ring 2 — each at or above the `magnet` ring-2 anchor (400).
  { id: 'options', minRing: 2, price: { minerals: 200, cores: 2 } },
  { id: 'broadside', minRing: 2, price: { minerals: 210, cores: 2 } },
  { id: 'mortar', minRing: 2, price: { minerals: 220, cores: 2 } },
  { id: 'railgun', minRing: 2, price: { minerals: 230, cores: 2 } },
  { id: 'nova', minRing: 2, price: { minerals: 240, cores: 2 } },
  { id: 'arc', minRing: 2, price: { minerals: 250, cores: 3 } },
];

/**
 * The authored economy row and the derived catalogue entry for one promoted
 * weapon. Fails clearly (never returns a partial) when the ladder row has not
 * landed yet, so each red-first spec reads as one actionable assertion.
 */
function promotedWeapon(
  id: WeaponId,
): [WeaponUnlockEconomyRowView, StartingWeaponDefinition] {
  const economy = weaponUnlockEconomy();
  const authored = economy[id];
  expect(authored, `WEAPON_UNLOCK_ECONOMY.${id} must be authored`).toBeDefined();

  const entry = findHangarEntry(id, HANGAR_CATALOGUE);
  expect(entry, `catalogue entry ${id}`).not.toBeNull();
  expect(entry!.kind).toBe('weapon');
  return [authored!, entry as StartingWeaponDefinition];
}

describe('hangar catalogue — the promoted weapon price ladder (parent AH-0MWWGFDE1001FW4J)', () => {
  it('re-asserts the producer-approved price/ring table row for row', () => {
    // All eleven promoted: five ring-1 entry-tier rows and six ring-2 rows.
    expect(PRICE_LADDER).toHaveLength(11);
    expect(PRICE_LADDER.filter((row) => row.minRing === 1)).toHaveLength(5);
    expect(PRICE_LADDER.filter((row) => row.minRing === 2)).toHaveLength(6);

    for (const row of PRICE_LADDER) {
      const [authored, entry] = promotedWeapon(row.id);
      // The authored row is exactly the approved table ...
      expect(authored.price, `${row.id} price`).toEqual(row.price);
      expect(authored.minRing, `${row.id} minRing`).toBe(row.minRing);
      // ... never a starter row (every promoted weapon is bought).
      expect(authored.starter ?? false, `${row.id} starter`).toBe(false);
      // The derived entry carries the authored economy verbatim and is a real
      // sale, not the grant-only posture.
      expect(entry.price, `${row.id} entry price`).toEqual(row.price);
      expect(entry.minRing, `${row.id} entry minRing`).toBe(row.minRing);
      expect(isPurchasableEntry(entry), `${row.id} purchasable`).toBe(true);
    }
  });

  it('never lets a CSV tuning field reprice a promoted row', () => {
    for (const { id } of PRICE_LADDER) {
      const [authored] = promotedWeapon(id);
      const shipped = WEAPON_CATALOGUE[id];

      // Retune every CSV-derived tuning field the runtime definition carries:
      // `fireRateMs` is the derived `subdivisions` cadence, plus the range and
      // pass-through hit-point budget cells.
      const retuned = {
        ...shipped,
        fireRateMs: shipped.fireRateMs * 3,
        bulletLifetime: shipped.bulletLifetime * 3,
        maxHitPoints: (shipped.maxHitPoints ?? 0) + 5,
      };
      const before = deriveWeaponEntry(shipped) as StartingWeaponDefinition;
      const after = deriveWeaponEntry(retuned) as StartingWeaponDefinition;

      // The authored economy is the answer before and after tuning ...
      expect(after.price, `${id} price after retune`).toEqual(authored.price);
      expect(after.minRing, `${id} minRing after retune`).toBe(authored.minRing);
      // ... and a designer's retune moves neither price nor ring gate.
      expect(after.price).toEqual(before.price);
      expect(after.minRing).toBe(before.minRing);

      // No CSV tuning field is ever copied onto the hangar entry.
      expect(after).not.toHaveProperty('fireRateMs');
      expect(after).not.toHaveProperty('subdivisions');
      expect(after).not.toHaveProperty('bulletLifetime');
      expect(after).not.toHaveProperty('maxHitPoints');
    }
  });

  it('keeps ring-1 rows at or above hardened_plating and ring-2 rows at or above the magnet anchor', () => {
    const hardened = findHangarEntry('hardened_plating', HANGAR_CATALOGUE);
    const magnet = findHangarEntry('magnet', HANGAR_CATALOGUE);
    expect(hardened, 'hardened_plating anchor').not.toBeNull();
    expect(magnet, 'magnet anchor').not.toBeNull();
    const ringOneAnchor = purchaseWeight(hardened!.price);
    const ringTwoAnchor = purchaseWeight(magnet!.price);
    // The documented anchors: hardened_plating 80/1 (180) and magnet 200/2 (400).
    expect(ringOneAnchor, 'hardened_plating weight').toBe(180);
    expect(ringTwoAnchor, 'magnet weight').toBe(400);

    for (const { id, minRing } of PRICE_LADDER) {
      const [, entry] = promotedWeapon(id);
      const weight = purchaseWeight(entry.price);
      if (minRing === 1) {
        expect(
          weight,
          `${id} ring-1 weight ${weight} must be >= hardened_plating ${ringOneAnchor}`,
        ).toBeGreaterThanOrEqual(ringOneAnchor);
      } else {
        expect(
          weight,
          `${id} ring-2 weight ${weight} must be >= magnet ${ringTwoAnchor}`,
        ).toBeGreaterThanOrEqual(ringTwoAnchor);
      }
    }
  });

  it('keeps every promoted row a derived entry, never a hand-authored weapon', () => {
    for (const { id } of PRICE_LADDER) {
      const [, entry] = promotedWeapon(id);
      const shipped = WEAPON_CATALOGUE[id];

      // The entry IS the derivation: same id, same weapon pointer and the
      // shipped row's own display copy — no hand-authored weapon entry.
      expect(entry.id, `${id} entry id`).toBe(id);
      expect(entry.kind).toBe('weapon');
      expect(entry.weaponId).toBe(id);
      expect(entry.name, `${id} name from the derivation`).toBe(shipped.name);
      expect(entry.description, `${id} description from the derivation`).toBe(
        shipped.description,
      );

      // Exactly one entry for the weapon: a duplicate hand-authored row would
      // fail the coverage guard and is never the promotion path.
      const matches = HANGAR_CATALOGUE.filter(
        (candidate): candidate is StartingWeaponDefinition =>
          candidate.kind === 'weapon' && candidate.weaponId === id,
      );
      expect(matches, `${id} entry count`).toHaveLength(1);

      // Tuning is never copied onto the entry.
      expect(entry).not.toHaveProperty('fireRateMs');
      expect(entry).not.toHaveProperty('bulletLifetime');
      expect(entry).not.toHaveProperty('maxHitPoints');
    }
  });
});

/**
 * A fresh fleet with exactly `price` banked, and the legacy starter pinned.
 *
 * The default payload's starter is drawn from **every purchasable ring-1
 * weapon**, so once the ladder lands the draw could be a promoted id — which
 * would make `owned` mask the gate/affordability check under test. The legacy
 * `spread` starter is never one of the eleven promoted ids, so pinning it keeps
 * ownership orthogonal to price and ring.
 */
function hangarBanking(price: {
  readonly minerals: number;
  readonly cores: number;
}): HangarState {
  const base = createDefaultPayload(11).hangar;
  return {
    ...base,
    bankedMinerals: price.minerals,
    bankedCores: price.cores,
    starterWeaponId: STARTER_WEAPON_ID,
    unlockedWeapons: [STARTER_WEAPON_ID],
    activeLoadout: {
      ...base.activeLoadout,
      startingWeapons: [STARTER_WEAPON_ID],
    },
  };
}

/**
 * The purchase context for a ring, read through the shipped ring-state fixture
 * (`createRingState`) rather than a hand-built `{ ringIndex }`, so ring gating
 * is exercised at the same seam the game reaches a ring through. Ring `0` is
 * the pre-first-ring state — there is no ring to generate, only its index.
 */
function contextAtRing(ringIndex: number): HangarPurchaseContext {
  if (ringIndex < 1) return { ringIndex };
  return { ringIndex: createRingState(ringIndex, GENERATED_RING_DEFINITIONS).ringIndex };
}

/**
 * The real purchase path for every promoted weapon (child AH-0MWWMIJNC004X8HK).
 *
 * `canBuy` is the one gate the hangar uses, so promoting a row is only
 * meaningful if each is actually **buyable** once its ring gate is met and the
 * fleet can afford it — and *only* once the gate is met, and *only* while it is
 * unowned. The specs are keyed by {@link PRICE_LADDER}, so a future row
 * addition inherits the gate check instead of needing a new hand-written case.
 *
 * GREEN since the sibling "Add sellable weapon ladder rows"
 * (AH-0MWWMIKCA0068VOT) landed the eleven rows; each spec was the red-first
 * witness before that and now exercises the real purchase path.
 */
describe('hangar catalogue — the promoted weapons are purchasable (child AH-0MWWMIJNC004X8HK)', () => {
  it('gates every promoted weapon below its minRing (and from ring 0), never offering it as a purchase', () => {
    for (const { id, minRing, price } of PRICE_LADDER) {
      const [, entry] = promotedWeapon(id);
      // A fleet that could afford the row many times over: money can never
      // mask the ring gate.
      const rich = hangarBanking({
        minerals: price.minerals * 10,
        cores: price.cores * 10,
      });

      // A ring-1 row has `minRing - 1 === 0`, so the two probes coincide there.
      for (const ringIndex of [0, minRing - 1]) {
        const check = canBuy(rich, entry, contextAtRing(ringIndex));
        expect(check.ok, `${id} must not be buyable at ring ${ringIndex}`).toBe(
          false,
        );
        expect(check.reason, `${id} at ring ${ringIndex}`).toBe('gated');
        expect(check.shortfall, `${id} at ring ${ringIndex} shortfall`).toEqual({
          minerals: 0,
          cores: 0,
        });
      }
    }
  });

  it('is affordable at minRing with exactly the row price banked, and one mineral short is refused', () => {
    for (const { id, minRing, price } of PRICE_LADDER) {
      const [, entry] = promotedWeapon(id);

      const exact = canBuy(hangarBanking(price), entry, contextAtRing(minRing));
      expect(exact.ok, `${id} at ring ${minRing} with exactly its price`).toBe(
        true,
      );
      expect(exact.reason, `${id} affordable reason`).toBeNull();
      expect(exact.shortfall, `${id} affordable shortfall`).toEqual({
        minerals: 0,
        cores: 0,
      });

      const oneMineralShort = canBuy(
        hangarBanking({ minerals: price.minerals - 1, cores: price.cores }),
        entry,
        contextAtRing(minRing),
      );
      expect(oneMineralShort.ok, `${id} one mineral short`).toBe(false);
      expect(oneMineralShort.reason, `${id} one mineral short reason`).toBe(
        'unaffordable',
      );
      expect(
        oneMineralShort.shortfall,
        `${id} one mineral short shortfall`,
      ).toEqual({ minerals: 1, cores: 0 });
    }
  });

  it('debits exactly the row price and records the weapon id in hangar.unlockedWeapons', () => {
    for (const { id, minRing, price } of PRICE_LADDER) {
      const [, entry] = promotedWeapon(id);
      const before = hangarBanking(price);

      const result = buy(before, entry, contextAtRing(minRing));
      expect(result.ok, `${id} purchase at ring ${minRing}`).toBe(true);
      expect(result.reason, `${id} purchase reason`).toBeNull();
      expect(result.spent, `${id} spent`).toEqual(price);
      expect(result.hangar.unlockedWeapons, `${id} ownership`).toContain(id);
      expect(result.hangar.bankedMinerals, `${id} minerals after`).toBe(0);
      expect(result.hangar.bankedCores, `${id} cores after`).toBe(0);

      // The rule is pure: the input hangar keeps its balances and ownership.
      expect(before.unlockedWeapons, `${id} input ownership`).not.toContain(id);
      expect(before.bankedMinerals, `${id} input minerals`).toBe(price.minerals);
      expect(before.bankedCores, `${id} input cores`).toBe(price.cores);
    }
  });

  it('never re-offers an owned promoted weapon as a purchase', () => {
    for (const { id, minRing, price } of PRICE_LADDER) {
      const [, entry] = promotedWeapon(id);
      const context = contextAtRing(minRing);

      // Ownership through the real purchase path, then a second attempt with a
      // full wallet: the owned state (not affordability) must refuse it.
      const first = buy(hangarBanking(price), entry, context);
      expect(first.ok, `${id} first purchase`).toBe(true);
      const bought = first.hangar;
      const refilled: HangarState = {
        ...bought,
        bankedMinerals: price.minerals,
        bankedCores: price.cores,
      };

      const check = canBuy(refilled, entry, context);
      expect(check.ok, `${id} re-offered`).toBe(false);
      expect(check.reason, `${id} re-offered reason`).toBe('owned');

      const again = buy(refilled, entry, context);
      expect(again.ok, `${id} second purchase`).toBe(false);
      expect(again.reason, `${id} second purchase reason`).toBe('owned');
      expect(again.spent, `${id} second purchase spent`).toEqual({
        minerals: 0,
        cores: 0,
      });
      expect(
        again.hangar.unlockedWeapons.filter((owned) => owned === id),
        `${id} ownership count`,
      ).toHaveLength(1);
      expect(again.hangar.bankedMinerals, `${id} wallet untouched`).toBe(
        price.minerals,
      );
      expect(again.hangar.bankedCores, `${id} cores untouched`).toBe(
        price.cores,
      );

      // An id the save already owns (a hex grant, or a re-loaded save) is
      // refused as owned too, without needing a purchase first.
      const seeded: HangarState = {
        ...hangarBanking(price),
        unlockedWeapons: [STARTER_WEAPON_ID, id],
      };
      expect(canBuy(seeded, entry, context).reason, `${id} seeded owned`).toBe(
        'owned',
      );
    }
  });
});

/**
 * Economy guards as the sellable fleet grows (child AH-0MWWMILTO0088JLD,
 * parent AH-0MWWGFDE1001FW4J).
 *
 * The ladder adds eleven sellable rows, five of them at ring 1 with weights
 * 200–350. `cheapestUsefulUnlock` minimises `purchaseWeight` among affordable
 * `isBotPurchaseCandidate` entries, so a 200-weight `dual` now pre-empts
 * `wave_laser` (220) as the fleet's second buy. These specs demonstrate — from
 * shipped helpers, never hand-computed numbers — that the larger set cannot
 * distort the salvage economy or the ring-aggression budget, and pin the bot's
 * purchase order so a future price edit fails loudly.
 */
describe('hangar catalogue — economy guards with the expanded fleet (child AH-0MWWMILTO0088JLD)', () => {
  /** Every purchasable weapon entry in the shipped tree (derived rows included). */
  const purchasableWeaponIds: readonly string[] = HANGAR_CATALOGUE.filter(
    (entry): entry is StartingWeaponDefinition =>
      entry.kind === 'weapon' && isPurchasableEntry(entry),
  ).map((entry) => entry.id);

  /**
   * A seeded ring-1 fleet that can afford the whole ring-1 ladder: a fresh war
   * with the legacy starter pinned (so no seeded draw can mask the ranking) and
   * a deliberately fat bank.
   */
  function seededRingOneFleet(): HangarState {
    const base = createDefaultPayload(11).hangar;
    return {
      ...base,
      bankedMinerals: 5000,
      bankedCores: 50,
      starterWeaponId: STARTER_WEAPON_ID,
      unlockedWeapons: [STARTER_WEAPON_ID],
      ownedModifiers: [],
      activeLoadout: { startingWeapons: [], modifiers: [] },
    };
  }

  it('owns every purchasable weapon yet resolves the same strength and ring budget as the baseline fleet', () => {
    // The ladder promotes rows but adds no defence term: a fleet owning (and
    // equipping) every sellable weapon must resolve exactly the baseline
    // strength, and therefore exactly the baseline ring-aggression budget.
    expect(purchasableWeaponIds.length).toBeGreaterThan(PRICE_LADDER.length);
    expect(STARTING_WEAPON_STRENGTH_WEIGHT).toBe(0);

    const baseline: HangarState = {
      ...createDefaultPayload(7).hangar,
      activeLoadout: { startingWeapons: [], modifiers: [] },
    };
    const maxWeaponFleet: HangarState = {
      ...createDefaultPayload(7).hangar,
      unlockedWeapons: [...purchasableWeaponIds],
      activeLoadout: {
        startingWeapons: [...purchasableWeaponIds],
        modifiers: [],
      },
    };

    const baselineStrength = resolvePlayerStrength(baseline);
    const maxStrength = resolvePlayerStrength(maxWeaponFleet);
    expect(maxStrength).toBe(baselineStrength);

    // The budget is read through the shipped helpers only: for every ring, the
    // max-ownership fleet carries exactly the baseline fleet's budget.
    for (const ringIndex of [1, 2]) {
      const ring = createRingState(ringIndex, GENERATED_RING_DEFINITIONS);
      expect(
        ringAggressionBudget(maxStrength, ring, DEFAULT_FRONTIER_TUNING),
        `ring ${ringIndex} budget for a max-weapon-ownership fleet`,
      ).toBe(
        ringAggressionBudget(
          baselineStrength,
          ring,
          DEFAULT_FRONTIER_TUNING,
        ),
      );
    }
  });

  it("pins the attract bot's ring-1 purchase order over the whole ladder", () => {
    // The pinned sequence, in salvage weight (minerals + cores × 100):
    //   hardened_plating 180 → dual 200 → wave_laser 220 → rear_guard 230 →
    //   shard_swarm 240 → cluster 260 → ricochet 290 → anti_maw_plating 310 →
    //   rapid 310 (tie broken by catalogue order) → heavy_slug 350 → hull-2 520.
    // `dual` (the ladder's ring-1 entry tier) really does pre-empt `wave_laser`.
    const expectedOrder = [
      'hardened_plating',
      'dual',
      'wave_laser',
      'rear_guard',
      'shard_swarm',
      'cluster',
      'ricochet',
      'anti_maw_plating',
      'rapid',
      'heavy_slug',
      'hull-2',
    ];

    let hangar = seededRingOneFleet();
    const picks: string[] = [];
    for (let i = 0; i < expectedOrder.length; i += 1) {
      const next = cheapestUsefulUnlock(hangar, { ringIndex: 1 });
      expect(next, `pick ${i + 1} of the ring-1 ladder`).not.toBeNull();
      picks.push(next!.id);

      // Buy through the real path, so the pinned order is the bot's actual
      // sequence and the wallet is spent as it would be in a demo.
      const bought = buy(hangar, next!, { ringIndex: 1 });
      expect(bought.ok, `${next!.id} must be buyable at ring 1`).toBe(true);
      hangar = bought.hangar;
    }

    expect(picks).toEqual(expectedOrder);

    // The ring-1 ladder is exhausted: only power-ups (player choices), free
    // entries and ring-2 rows remain, so the bot has nothing left to buy here.
    expect(cheapestUsefulUnlock(hangar, { ringIndex: 1 })).toBeNull();
  });

  it('makes every promoted ladder row a bot purchase candidate', () => {
    // The one documented gate (`isBotPurchaseCandidate`) excludes power-ups and
    // free entries. No ladder row is either, so none is silently dropped from
    // the bot's choice — the enlarged set really is all shoppable.
    for (const { id } of PRICE_LADDER) {
      const [, entry] = promotedWeapon(id);
      expect(isBotPurchaseCandidate(entry), `${id} must be a bot candidate`).toBe(
        true,
      );
    }
  });
});

/**
 * Weapon evolutions as a fifth, purchasable unlock kind
 * (AH-0MX4WTJVP009TPT5 AC6/AC7).
 *
 * The rows are **generated** from `WEAPON_PAIRINGS`, so these tests pin the
 * generation, the authored economy and the load-time guard rather than a
 * hand-written table.
 */
describe('evolution unlock rows are generated from the pairing table (AH-0MX4WTJVP009TPT5)', () => {
  const evolutionEntries = (): readonly HangarEntry[] =>
    HANGAR_CATALOGUE.filter((candidate) => candidate.kind === 'evolution');

  it('carries exactly one evolution row per authored pairing', () => {
    expect(evolutionEntries().map((row) => row.id).sort()).toEqual(
      [...EVOLVED_WEAPON_IDS].sort(),
    );
  });

  it('names the evolved weapon and both halves of its pairing', () => {
    for (const pairing of WEAPON_PAIRINGS) {
      const row = evolutionEntries().find(
        (candidate) => candidate.id === pairing.evolvedId,
      );
      expect(row, pairing.evolvedId).toBeDefined();
      const evolution = row as Extract<HangarEntry, { kind: 'evolution' }>;
      expect(evolution.evolvedId).toBe(pairing.evolvedId);
      expect([...evolution.baseIds]).toEqual([...pairing.baseIds]);
      const definition = getEvolvedWeaponDefinition(pairing.evolvedId);
      expect(evolution.name).toBe(definition.name);
      expect(evolution.description).toBe(definition.description);
    }
  });

  it('is purchasable with an authored price and ring, never grant-only', () => {
    for (const row of evolutionEntries()) {
      expect(isPurchasableEntry(row), row.id).toBe(true);
      const authored =
        EVOLUTION_UNLOCK_ECONOMY[row.id as keyof typeof EVOLUTION_UNLOCK_ECONOMY];
      expect(authored, `EVOLUTION_UNLOCK_ECONOMY.${row.id}`).toBeDefined();
      expect(row.price, row.id).toEqual(authored!.price);
      expect(row.minRing, row.id).toBe(authored!.minRing);
      expect(row.price.minerals, row.id).toBeGreaterThan(0);
    }
  });

  it('is a bot purchase candidate so the traversal can reach one (AC10)', () => {
    for (const row of evolutionEntries()) {
      expect(isBotPurchaseCandidate(row), row.id).toBe(true);
    }
  });

  it('fails the catalogue guard when a pairing loses its purchasable row (AC7)', () => {
    const entries = HANGAR_CATALOGUE.filter((row) => row.id !== 'fan_escort');
    const validation = hangarCatalogueModule.validateHangarCatalogue({ entries });
    expect(validation.ok).toBe(false);
    expect(
      validation.diagnostics.some((diagnostic) =>
        diagnostic.message.includes('fan_escort')),
    ).toBe(true);
  });

  it('fails the catalogue guard when an evolution row drifts from its pairing (AC7)', () => {
    const entries = HANGAR_CATALOGUE.map((row) =>
      row.id === 'chain_ricochet' && row.kind === 'evolution'
        ? { ...row, baseIds: ['cluster', 'mortar'] as const }
        : row,
    );
    const validation = hangarCatalogueModule.validateHangarCatalogue({ entries });
    expect(validation.ok).toBe(false);
    expect(
      validation.diagnostics.some((diagnostic) =>
        diagnostic.message.includes('does not agree with its pairing')),
    ).toBe(true);
  });

  it('fails the catalogue guard when an evolution row is grant-only (AC7)', () => {
    const entries = HANGAR_CATALOGUE.map((row) =>
      row.id === 'cluster_barrage' && row.kind === 'evolution'
        ? { ...row, minRing: GRANT_ONLY_MIN_RING }
        : row,
    );
    const validation = hangarCatalogueModule.validateHangarCatalogue({ entries });
    expect(validation.ok).toBe(false);
    expect(
      validation.diagnostics.some((diagnostic) =>
        diagnostic.message.includes('not purchasable')),
    ).toBe(true);
  });

  it('fails the catalogue guard on a stale evolution economy key (AC6)', () => {
    const validation = hangarCatalogueModule.validateHangarCatalogue({
      evolutions: {
        ...EVOLUTION_UNLOCK_ECONOMY,
        not_a_fusion: { price: { minerals: 1, cores: 0 }, minRing: 2 },
      },
    });
    expect(validation.ok).toBe(false);
    expect(
      validation.diagnostics.some((diagnostic) =>
        diagnostic.message.includes('not_a_fusion')),
    ).toBe(true);
  });
});

/**
 * Spread is a normal purchasable weapon, not a free starter
 * (AH-0MXBCENKY0086ZDE, TEST-FIRST — parent AH-0MXB0RDN4003B82B AC2).
 *
 * The request supersedes the free-slot-weapon rule: `spread` carries a real
 * ring-1 authored price (the entry-tier **100 minerals / 1 core** balance
 * decision recorded on AH-0MXBCFMZE008TDVZ) and is not a `starter` entry, so
 * plan purchase, per-sortie equip and upgrades all follow the ordinary weapon
 * rules. The economy behaviour is pinned in `hangarEconomy.test.ts` and the
 * screen rows in `hangarScreen.test.ts`; this block pins the authored data.
 *
 * Flipped green by AH-0MXBCFMZE008TDVZ: on pre-change HEAD `spread` was
 * `{ minerals: 0, cores: 0 }` and these pins were committed as `it.fails` (the
 * repo's red-before/green-after convention); they are plain `it`s now that the
 * authored row carries the entry-tier price.
 */
describe('hangar catalogue — spread is priced like its siblings (AH-0MXBCENKY0086ZDE)', () => {
  it('authors the ring-1 entry-tier price for spread (AC2)', () => {
    const economy = weaponUnlockEconomy();
    const row = economy.spread;
    expect(row, 'WEAPON_UNLOCK_ECONOMY.spread').toBeDefined();
    expect(row!.price).toEqual({ minerals: 100, cores: 1 });
    expect(row!.minRing).toBe(1);
    // Non-zero in **both** currencies, so a free price cannot creep back in.
    expect(row!.price.minerals).toBeGreaterThan(0);
    expect(row!.price.cores).toBeGreaterThan(0);

    // The derived catalogue row reads the authored economy row — never a
    // second, hand-authored price.
    const spread = findHangarEntry('spread');
    expect(spread).not.toBeNull();
    expect(spread!.kind).toBe('weapon');
    expect(spread!.price).toEqual(row!.price);
    expect(spread!.minRing).toBe(1);
  });

  it('leaves no purchasable ring-1 weapon free (AC2)', () => {
    // Every ring-1 weapon the shop can sell must cost something; a zero-price
    // ring-1 weapon is exactly the free starter this item retires.
    const freeRingOneWeapons = HANGAR_CATALOGUE.filter(
      (item) =>
        item.kind === 'weapon' &&
        isPurchasableEntry(item) &&
        item.price.minerals <= 0 &&
        item.price.cores <= 0,
    );
    expect(freeRingOneWeapons.map((item) => item.id)).toEqual([]);
  });

  it('is not a starter entry — the basic hull is the only free kit (AC2)', () => {
    // The catalogue's only `starter` entry stays the basic hull; the always-
    // mounted `cannon` is excluded from the tree entirely, and spread is a
    // normal slot weapon that must be bought.
    const spread = findHangarEntry('spread');
    expect(spread).not.toBeNull();
    expect(spread!.starter).toBe(false);
    expect(
      HANGAR_CATALOGUE.filter((item) => item.starter).map((item) => item.id),
    ).toEqual([STARTER_HULL_ID]);
  });
});

/**
 * The legacy starter constant stays `spread` (AH-0MXBCFW80003T5IQ AC3).
 *
 * Retiring the fresh-war free grant must not repoint the legacy fallback: a save
 * written before `hangar.starterWeaponId` landed still resolves to the `spread`
 * it already owns. Repointing the constant is a save-compatibility change, not a
 * rename, so it is pinned directly — a hull or `cannon` value would silently
 * break every legacy resolve while the looser `=== DEFAULT_STARTING_WEAPON_ID`
 * pin could move with it.
 */
describe('hangar catalogue — STARTER_WEAPON_ID is the legacy spread fallback (AH-0MXBCFW80003T5IQ)', () => {
  it('keeps the legacy constant at `spread` (AC3)', () => {
    expect(STARTER_WEAPON_ID).toBe('spread');
    // It is a real catalogue weapon an old save can field, not a bare string.
    const spread = findHangarEntry(STARTER_WEAPON_ID);
    expect(spread).not.toBeNull();
    expect(spread!.kind).toBe('weapon');
  });
});
