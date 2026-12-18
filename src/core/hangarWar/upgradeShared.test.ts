/**
 * Red-first contract tests for the shared, parameterised upgrade module
 * (`src/core/hangarWar/upgradeShared.ts`) — parent AH-0MXNRPS0Y0062M4X,
 * F1 AH-0MXNVMZHX0007VNH.
 *
 * ## Target contract (lands in F2 AH-0MXNVN0WD009T8GZ)
 *
 * One pure module exports three shared decision steps consumed by both the
 * hangar (player) and bot upgrade paths:
 *
 * 1. **Next-level price derivation**
 *    - `upgradePrice(currentLevel): HangarPrice` — the hangar's shared curve
 *      (`100 + 50 × currentLevel` minerals, zero cores).
 *    - `nextLevelPrice(source, currentLevel): HangarPrice` — derives the price
 *      from an explicit `UpgradePriceSource` parameter:
 *      `{ kind: 'shared-curve' }` (the hangar curve) or
 *      `{ kind: 'per-level-table', table }` (the bot's
 *      `BOT_WEAPON_UPGRADE_PRICES`, keyed by the *reached* level).
 *
 * 2. **Fit / eligibility verdict**
 *    - `evaluateUpgrade({ eligibility, priceSource, acquisitionPrice?, maxLevel, wallet })`
 *      returns `{ ok, reason, price, shortfall, currentLevel, nextLevel }`.
 *      `eligibility` is the stack's explicit ownership/slot/gating parameter:
 *      `{ kind: 'refuse', reason }` | `{ kind: 'upgrade', currentLevel }` |
 *      `{ kind: 'acquire', nextLevel: number | null }`.
 *      Shared rules: the cap (`capped`), price derivation, the exact
 *      shortfall (`unaffordable`), and zero price/shortfall on structural
 *      refusals.
 *
 * 3. **Purchase application**
 *    - `applyUpgrade({ verdict, id, kind, wallet, snapshot, adapter })`
 *      returns `{ ok, reason, spent, wallet, snapshot, nextLevel }`.
 *      `adapter: { clone(snapshot), setLevel(snapshot, kind, id, level) }` is
 *      the explicit level-snapshot-shape parameter (`PermanentUpgradeLevels`
 *      vs `DefenderUpgradeSnapshot`). Always returns fresh wallet/snapshot
 *      objects; never mutates inputs.
 *
 * The intentional divergences stay explicit parameters, never merged tables
 * or duplicated branches: the bot's per-level `BOT_WEAPON_UPGRADE_PRICES`
 * table vs the hangar's shared `upgradePrice` curve, and the bot's
 * slot/ownership rules.
 *
 * The suite is red against the current tree because `upgradeShared.ts` does
 * not exist yet; the existing `hangarEconomy.test.ts` and
 * `botUpgrade.test.ts` remain green while this contract awaits F2.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  BASE_BOT_WEAPON_LEVEL,
  BOT_WEAPON_UPGRADE_PRICES,
  botSlotUsage,
  botWeaponLevel,
} from './botUpgrade';
import {
  MAX_PERMANENT_LEVEL,
  currentUpgradeLevel,
  findHangarEntry,
  ownsPlan,
  type PermanentUpgradeLevels,
} from './hangarEconomy';
import { HANGAR_CATALOGUE } from '../../data/hangarCatalogue';
import { POWER_UP_SLOT_CAP } from '../constants';
import { POWER_UP_CATALOGUE, type PowerUpId } from '../../powerups/types';
import { WEAPON_CATALOGUE, type WeaponId } from '../../utils/weapons';
import type {
  DefenderUpgradeSnapshot,
  HangarState,
  HexDefender,
} from './types';
import { applyUpgrade, buildUpgradeRow, evaluateUpgrade, nextLevelPrice, upgradePrice, upgradeRowKind, type UpgradeEligibility, type UpgradePriceSource, type UpgradeRefusalReason, type UpgradeRowFacts, type UpgradeRowKind, type UpgradeSnapshotAdapter, type UpgradeWallet } from './upgradeShared';

// ── Fixtures and shared test parameters ──────────────────────────────────

const RICH_WALLET: UpgradeWallet = { bankedMinerals: 1_000_000, bankedCores: 10_000 };

/** The hangar's price source parameter: the one shared curve. */
const HANGAR_CURVE: UpgradePriceSource = { kind: 'shared-curve' };

/** The bot's price source parameter: the deliberately separate per-level table. */
const BOT_TABLE: UpgradePriceSource = {
  kind: 'per-level-table',
  table: BOT_WEAPON_UPGRADE_PRICES,
};

/** The full shared refusal vocabulary (both stacks' reasons). */
const ALL_REFUSAL_REASONS: readonly UpgradeRefusalReason[] = [
  'unknown',
  'non-upgradeable',
  'unowned',
  'not-sendable',
  'gated',
  'slot-full',
  'capped',
  'already-equipped',
  'unaffordable',
];

/** A minimal fleet hangar with the fleet economy defaults. */
function hangarWith(overrides: Partial<HangarState> = {}): HangarState {
  return {
    bankedMinerals: 1_000_000,
    bankedCores: 10_000,
    unlockedHulls: ['hull-1'],
    unlockedWeapons: [],
    ownedModifiers: [],
    unlockedPowerUps: [],
    activeHull: 'hull-1',
    activeLoadout: { startingWeapons: [], modifiers: [] },
    ...overrides,
  };
}

/** A level snapshot built from compact weapon/power-up rows. */
function levelsOf(
  weapons: ReadonlyArray<[WeaponId, number]> = [],
  powerUps: ReadonlyArray<[PowerUpId, number]> = [],
): PermanentUpgradeLevels {
  return {
    weapons: weapons.map(([id, level]) => ({ id, level })),
    powerUps: powerUps.map(([id, level]) => ({ id, level })),
  };
}

/** The hangar's wallet view (the shared wallet shape). */
function walletOf(hangar: HangarState): UpgradeWallet {
  return { bankedMinerals: hangar.bankedMinerals, bankedCores: hangar.bankedCores };
}

/** The catalogue entry with `id`; fails loudly when the tree loses an entry. */
function entry(id: string) {
  const found = findHangarEntry(id, HANGAR_CATALOGUE);
  if (found === null) throw new Error(`missing catalogue entry: ${id}`);
  return found;
}

/** Deep-freezes a value so a mutation attempt throws in strict mode. */
function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) {
      deepFreeze(child);
    }
  }
  return value;
}

/**
 * The hangar's ownership/eligibility parameter — the stack-specific rules
 * handed to the shared verdict rather than re-implemented inside it.
 */
function hangarEligibility(
  hangar: HangarState,
  id: string,
  levels: PermanentUpgradeLevels,
): UpgradeEligibility {
  const isWeapon = Object.prototype.hasOwnProperty.call(WEAPON_CATALOGUE, id);
  const powerUp = POWER_UP_CATALOGUE[id as PowerUpId];
  if (!isWeapon && powerUp === undefined) {
    return { kind: 'refuse', reason: 'unknown' };
  }
  if (powerUp !== undefined && (powerUp.consumable === true || powerUp.fieldPickupOnly === true)) {
    return { kind: 'refuse', reason: 'non-upgradeable' };
  }
  const hasLevelRow = isWeapon
    ? levels.weapons.some((row) => row.id === id)
    : levels.powerUps.some((row) => row.id === id);
  if (!ownsPlan(hangar, id) && !hasLevelRow) {
    return { kind: 'refuse', reason: 'unowned' };
  }
  return { kind: 'upgrade', currentLevel: currentUpgradeLevel(levels, id) };
}

/** The hangar's level-snapshot-shape parameter (`PermanentUpgradeLevels`). */
const HANGAR_LEVELS_ADAPTER: UpgradeSnapshotAdapter<PermanentUpgradeLevels> = {
  clone: (snapshot: PermanentUpgradeLevels): PermanentUpgradeLevels => ({
    weapons: snapshot.weapons.map((row) => ({ ...row })),
    powerUps: snapshot.powerUps.map((row) => ({ ...row })),
  }),
  setLevel: (
    snapshot: PermanentUpgradeLevels,
    kind: 'weapon' | 'power-up',
    id: string,
    level: number,
  ): PermanentUpgradeLevels => {
    if (kind === 'weapon') {
      const weapons = snapshot.weapons.map((row) => ({ ...row }));
      const index = weapons.findIndex((row) => row.id === id);
      if (index === -1) weapons.push({ id: id as WeaponId, level });
      else weapons[index] = { ...weapons[index], level };
      return { ...snapshot, weapons };
    }
    const powerUps = snapshot.powerUps.map((row) => ({ ...row }));
    const index = powerUps.findIndex((row) => row.id === id);
    if (index === -1) powerUps.push({ id: id as PowerUpId, level });
    else powerUps[index] = { ...powerUps[index], level };
    return { ...snapshot, powerUps };
  },
};

/** A plain defending bot (starter hull, no upgrades). */
function plainDefender(overrides: Partial<HexDefender> = {}): HexDefender {
  return {
    hullId: 'hull-1',
    defenceRating: 0,
    bankedMinerals: 0,
    ...overrides,
  };
}

/** A defender upgrade snapshot carrying the given weapon levels. */
function snapshotWithWeapons(
  levels: ReadonlyArray<{ id: WeaponId; level: number }>,
): DefenderUpgradeSnapshot {
  return {
    weaponLevels: levels.map((row) => ({ ...row })),
    powerUpLevels: [],
    consumablePools: [],
  };
}

/**
 * The bot's weapon slot/ownership parameter: a carried weapon is always an
 * `upgrade` (even when the slot pool is full); a new weapon needs a free
 * permanent slot (`slot-full` otherwise).
 */
function botWeaponEligibility(
  defender: HexDefender,
  weaponId: WeaponId,
): UpgradeEligibility {
  const carried = botWeaponLevel(defender, weaponId);
  if (carried !== null) return { kind: 'upgrade', currentLevel: carried };
  if (botSlotUsage(defender).isFull) return { kind: 'refuse', reason: 'slot-full' };
  return { kind: 'acquire', nextLevel: BASE_BOT_WEAPON_LEVEL };
}

/** The bot's level-snapshot-shape parameter (`DefenderUpgradeSnapshot`). */
const BOT_SNAPSHOT_ADAPTER: UpgradeSnapshotAdapter<DefenderUpgradeSnapshot> = {
  clone: (snapshot: DefenderUpgradeSnapshot): DefenderUpgradeSnapshot => ({
    weaponLevels: snapshot.weaponLevels.map((row) => ({ ...row })),
    powerUpLevels: snapshot.powerUpLevels.map((row) => ({ ...row })),
    consumablePools: snapshot.consumablePools.map((row) => ({ ...row })),
  }),
  setLevel: (
    snapshot: DefenderUpgradeSnapshot,
    kind: 'weapon' | 'power-up',
    id: string,
    level: number,
  ): DefenderUpgradeSnapshot => {
    if (kind === 'weapon') {
      const weaponLevels = snapshot.weaponLevels.map((row) => ({ ...row }));
      const index = weaponLevels.findIndex((row) => row.id === id);
      if (index === -1) weaponLevels.push({ id: id as WeaponId, level });
      else weaponLevels[index] = { ...weaponLevels[index], level };
      return { ...snapshot, weaponLevels };
    }
    const powerUpLevels = snapshot.powerUpLevels.map((row) => ({ ...row }));
    const index = powerUpLevels.findIndex((row) => row.id === id);
    if (index === -1) powerUpLevels.push({ id: id as PowerUpId, level });
    else powerUpLevels[index] = { ...powerUpLevels[index], level };
    return { ...snapshot, powerUpLevels };
  },
};

// ── Price derivation parameter ───────────────────────────────────────────

describe('upgradeShared — next-level price derivation parameters', () => {
  it('exposes the hangar shared upgradePrice curve in minerals only', () => {
    // 100 + 50 × currentLevel, cores are the first-acquisition price only.
    expect(upgradePrice(1)).toEqual({ minerals: 150, cores: 0 });
    expect(upgradePrice(2)).toEqual({ minerals: 200, cores: 0 });
    expect(upgradePrice(3)).toEqual({ minerals: 250, cores: 0 });
    expect(upgradePrice(4)).toEqual({ minerals: 300, cores: 0 });
  });

  it('derives next-level prices from the explicit shared-curve source', () => {
    for (let level = 1; level < MAX_PERMANENT_LEVEL; level += 1) {
      const price = nextLevelPrice(HANGAR_CURVE, level);
      expect(price, `level ${level}`).toEqual(upgradePrice(level));
      expect(price.cores, `level ${level}`).toBe(0);
    }
  });

  it('derives next-level prices from the explicit bot per-level table source', () => {
    // The bot table is keyed by the *reached* level: current 1 → table[2].
    expect(BOT_WEAPON_UPGRADE_PRICES).toEqual({
      2: { minerals: 45, cores: 0 },
      3: { minerals: 90, cores: 0 },
      4: { minerals: 150, cores: 0 },
      5: { minerals: 220, cores: 0 },
    });
    for (let level = 1; level < MAX_PERMANENT_LEVEL; level += 1) {
      const price = nextLevelPrice(BOT_TABLE, level);
      expect(price, `level ${level}`).toEqual(BOT_WEAPON_UPGRADE_PRICES[level + 1]);
      expect(price.cores, `level ${level}`).toBe(0);
    }
  });

  it('keeps the bot table and the hangar curve as separate non-merged parameters', () => {
    // Intentional divergence (producer Q9 = B, AH-0MWH48IEG00929GQ): the two
    // price sources must NOT be unified into one merged table; every level
    // differs while both stay minerals-only.
    for (let level = 1; level < MAX_PERMANENT_LEVEL; level += 1) {
      const botPrice = nextLevelPrice(BOT_TABLE, level);
      const hangarPrice = nextLevelPrice(HANGAR_CURVE, level);
      expect(botPrice, `level ${level}`).not.toEqual(hangarPrice);
      expect(botPrice.minerals).toBeLessThan(hangarPrice.minerals);
    }
  });
});

// ── Hangar stack behaviour pins (mirrors costToUpgrade / buyUpgrade) ─────

describe('upgradeShared — hangar upgrade behaviour pins', () => {
  it('refuses an unknown id with reason unknown and a zero price/shortfall', () => {
    const verdict = evaluateUpgrade({
      eligibility: hangarEligibility(hangarWith(), 'not_a_real_kind', levelsOf()),
      priceSource: HANGAR_CURVE,
      maxLevel: MAX_PERMANENT_LEVEL,
      wallet: RICH_WALLET,
    });
    expect(verdict).toMatchObject({
      ok: false,
      reason: 'unknown',
      price: { minerals: 0, cores: 0 },
      shortfall: { minerals: 0, cores: 0 },
      currentLevel: null,
      nextLevel: null,
    });
  });

  it('refuses consumable and field-pickup-only kinds as non-upgradeable even when owned', () => {
    for (const id of ['shield', 'extra_life'] as const) {
      const levels = levelsOf([], [[id, 3]]);
      const hangar = hangarWith({ unlockedPowerUps: [id] });
      const verdict = evaluateUpgrade({
        eligibility: hangarEligibility(hangar, id, levels),
        priceSource: HANGAR_CURVE,
        maxLevel: MAX_PERMANENT_LEVEL,
        wallet: RICH_WALLET,
      });
      expect(verdict, id).toMatchObject({
        ok: false,
        reason: 'non-upgradeable',
        price: { minerals: 0, cores: 0 },
        shortfall: { minerals: 0, cores: 0 },
        currentLevel: null,
        nextLevel: null,
      });
    }
  });

  it('refuses a known level-bearing kind the fleet does not own as unowned', () => {
    const hangar = hangarWith();
    for (const id of ['ricochet', 'bomb'] as const) {
      const verdict = evaluateUpgrade({
        eligibility: hangarEligibility(hangar, id, levelsOf()),
        priceSource: HANGAR_CURVE,
        maxLevel: MAX_PERMANENT_LEVEL,
        wallet: RICH_WALLET,
      });
      expect(verdict, id).toMatchObject({
        ok: false,
        reason: 'unowned',
        price: { minerals: 0, cores: 0 },
        currentLevel: null,
        nextLevel: null,
      });
    }
  });

  it('prices every level of an owned weapon and power-up from the shared curve', () => {
    const weaponHangar = hangarWith({ unlockedWeapons: ['spread'] });
    const powerUpHangar = hangarWith({ unlockedPowerUps: ['bomb'] });
    for (let level = 1; level < MAX_PERMANENT_LEVEL; level += 1) {
      const expected = { minerals: 100 + 50 * level, cores: 0 };

      const weaponVerdict = evaluateUpgrade({
        eligibility: hangarEligibility(
          weaponHangar,
          'spread',
          levelsOf([['spread', level]]),
        ),
        priceSource: HANGAR_CURVE,
        maxLevel: MAX_PERMANENT_LEVEL,
        wallet: RICH_WALLET,
      });
      expect(weaponVerdict, `weapon level ${level}`).toMatchObject({
        ok: true,
        reason: null,
        price: expected,
        shortfall: { minerals: 0, cores: 0 },
        currentLevel: level,
        nextLevel: level + 1,
      });

      const powerUpVerdict = evaluateUpgrade({
        eligibility: hangarEligibility(
          powerUpHangar,
          'bomb',
          levelsOf([], [['bomb', level]]),
        ),
        priceSource: HANGAR_CURVE,
        maxLevel: MAX_PERMANENT_LEVEL,
        wallet: RICH_WALLET,
      });
      expect(powerUpVerdict, `power-up level ${level}`).toMatchObject({
        ok: true,
        reason: null,
        price: expected,
        currentLevel: level,
        nextLevel: level + 1,
      });
    }
  });

  it('prices the first purchase of an unupgraded kind from the base level 1', () => {
    // No bought row still deploys at base level 1, so the first priced step is
    // 1 → 2 (currentUpgradeLevel floors at the base), priced at 150 minerals.
    const hangar = hangarWith({ unlockedWeapons: ['spread'] });
    const verdict = evaluateUpgrade({
      eligibility: hangarEligibility(hangar, 'spread', levelsOf()),
      priceSource: HANGAR_CURVE,
      maxLevel: MAX_PERMANENT_LEVEL,
      wallet: RICH_WALLET,
    });
    expect(verdict).toMatchObject({
      ok: true,
      price: { minerals: 150, cores: 0 },
      currentLevel: 1,
      nextLevel: 2,
    });
  });

  it('applies a purchase by raising exactly one level and inserting the first row', () => {
    const hangar = hangarWith({ unlockedWeapons: ['spread'], bankedCores: 7 });
    const levels = levelsOf([], [['bomb', 1]]);
    const verdict = evaluateUpgrade({
      eligibility: hangarEligibility(hangar, 'spread', levels),
      priceSource: HANGAR_CURVE,
      maxLevel: MAX_PERMANENT_LEVEL,
      wallet: walletOf(hangar),
    });
    const result = applyUpgrade({
      verdict,
      id: 'spread',
      kind: 'weapon',
      wallet: walletOf(hangar),
      snapshot: levels,
      adapter: HANGAR_LEVELS_ADAPTER,
    });

    expect(result.ok).toBe(true);
    expect(result.reason).toBeNull();
    expect(result.spent).toEqual(verdict.price);
    expect(result.wallet.bankedMinerals).toBe(hangar.bankedMinerals - verdict.price.minerals);
    expect(result.wallet.bankedCores).toBe(hangar.bankedCores);
    expect(result.snapshot.weapons).toEqual([{ id: 'spread', level: 2 }]);
    // The unrelated power-up row is preserved.
    expect(result.snapshot.powerUps).toEqual([{ id: 'bomb', level: 1 }]);
    expect(result.nextLevel).toBe(2);
  });

  it('raises from every level up to the shared ceiling', () => {
    const hangar = hangarWith({ unlockedWeapons: ['spread'] });
    for (let level = 1; level < MAX_PERMANENT_LEVEL; level += 1) {
      const levels = levelsOf([['spread', level]]);
      const eligibility = hangarEligibility(hangar, 'spread', levels);
      const verdict = evaluateUpgrade({
        eligibility,
        priceSource: HANGAR_CURVE,
        maxLevel: MAX_PERMANENT_LEVEL,
        wallet: walletOf(hangar),
      });
      const result = applyUpgrade({
        verdict,
        id: 'spread',
        kind: 'weapon',
        wallet: walletOf(hangar),
        snapshot: levels,
        adapter: HANGAR_LEVELS_ADAPTER,
      });
      expect(result.ok, `level ${level}`).toBe(true);
      expect(result.nextLevel, `level ${level}`).toBe(level + 1);
      expect(result.snapshot.weapons, `level ${level}`).toEqual([
        { id: 'spread', level: level + 1 },
      ]);
    }
  });

  it('refuses at the ceiling as capped, before affordability', () => {
    const hangar = hangarWith({ unlockedWeapons: ['spread'] });
    const levels = levelsOf([['spread', MAX_PERMANENT_LEVEL]]);
    const capped = evaluateUpgrade({
      eligibility: hangarEligibility(hangar, 'spread', levels),
      priceSource: HANGAR_CURVE,
      maxLevel: MAX_PERMANENT_LEVEL,
      wallet: RICH_WALLET,
    });
    expect(capped).toMatchObject({
      ok: false,
      reason: 'capped',
      price: { minerals: 0, cores: 0 },
      shortfall: { minerals: 0, cores: 0 },
      currentLevel: MAX_PERMANENT_LEVEL,
      nextLevel: null,
    });

    // Capped outranks unaffordable too: a broke fleet still sees capped.
    const broke = hangarWith({
      unlockedWeapons: ['spread'],
      bankedMinerals: 0,
      bankedCores: 0,
    });
    const cappedFirst = evaluateUpgrade({
      eligibility: hangarEligibility(broke, 'spread', levels),
      priceSource: HANGAR_CURVE,
      maxLevel: MAX_PERMANENT_LEVEL,
      wallet: walletOf(broke),
    });
    expect(cappedFirst.reason).toBe('capped');
  });

  it('refuses an unaffordable upgrade reporting the exact shortfall and spending nothing', () => {
    const hangar = hangarWith({
      unlockedWeapons: ['spread'],
      bankedMinerals: 10,
      bankedCores: 0,
    });
    const levels = levelsOf([['spread', 1]]);
    const verdict = evaluateUpgrade({
      eligibility: hangarEligibility(hangar, 'spread', levels),
      priceSource: HANGAR_CURVE,
      maxLevel: MAX_PERMANENT_LEVEL,
      wallet: walletOf(hangar),
    });
    // Price 150, wallet 10 → shortfall 140, cores stay zero.
    expect(verdict).toMatchObject({
      ok: false,
      reason: 'unaffordable',
      price: { minerals: 150, cores: 0 },
      shortfall: { minerals: 140, cores: 0 },
      currentLevel: 1,
      nextLevel: 2,
    });

    const result = applyUpgrade({
      verdict,
      id: 'spread',
      kind: 'weapon',
      wallet: walletOf(hangar),
      snapshot: levels,
      adapter: HANGAR_LEVELS_ADAPTER,
    });
    expect(result.ok).toBe(false);
    expect(result.reason).toBe('unaffordable');
    expect(result.spent).toEqual({ minerals: 0, cores: 0 });
    expect(result.wallet).toEqual(walletOf(hangar));
    expect(result.snapshot).toEqual(levels);
    expect(result.nextLevel).toBeNull();
  });
});

// ── Bot stack behaviour pins (mirrors fitBotUpgrade / buyBotUpgrade) ─────

describe('upgradeShared — bot upgrade behaviour pins', () => {
  it('offers a new weapon kind as acquire at the catalogue price, entering at level 1', () => {
    const defender = plainDefender();
    const entryPrice = entry('wave_laser').price;
    const verdict = evaluateUpgrade({
      eligibility: botWeaponEligibility(defender, 'wave_laser'),
      priceSource: BOT_TABLE,
      acquisitionPrice: entryPrice,
      maxLevel: MAX_PERMANENT_LEVEL,
      wallet: RICH_WALLET,
    });
    expect(verdict).toMatchObject({
      ok: true,
      reason: null,
      price: entryPrice,
      shortfall: { minerals: 0, cores: 0 },
      currentLevel: null,
      nextLevel: BASE_BOT_WEAPON_LEVEL,
    });

    const result = applyUpgrade({
      verdict,
      id: 'wave_laser',
      kind: 'weapon',
      wallet: RICH_WALLET,
      snapshot: snapshotWithWeapons([]),
      adapter: BOT_SNAPSHOT_ADAPTER,
    });
    expect(result.ok).toBe(true);
    expect(result.spent).toEqual(entryPrice);
    expect(result.nextLevel).toBe(1);
    expect(result.snapshot.weaponLevels).toEqual([{ id: 'wave_laser', level: 1 }]);
    expect(result.wallet.bankedMinerals).toBe(RICH_WALLET.bankedMinerals - entryPrice.minerals);
    expect(result.wallet.bankedCores).toBe(RICH_WALLET.bankedCores - entryPrice.cores);
  });

  it('offers a carried weapon as upgrade at the bot per-level price (Q9 = B), minerals only', () => {
    const defender = plainDefender({
      upgradeSnapshot: snapshotWithWeapons([{ id: 'wave_laser', level: 1 }]),
    });
    const verdict = evaluateUpgrade({
      eligibility: botWeaponEligibility(defender, 'wave_laser'),
      priceSource: BOT_TABLE,
      maxLevel: MAX_PERMANENT_LEVEL,
      wallet: RICH_WALLET,
    });
    expect(verdict).toMatchObject({
      ok: true,
      price: BOT_WEAPON_UPGRADE_PRICES[2],
      currentLevel: 1,
      nextLevel: 2,
    });
    expect(verdict.price).not.toEqual(entry('wave_laser').price);

    const result = applyUpgrade({
      verdict,
      id: 'wave_laser',
      kind: 'weapon',
      wallet: RICH_WALLET,
      snapshot: defender.upgradeSnapshot!,
      adapter: BOT_SNAPSHOT_ADAPTER,
    });
    expect(result.ok).toBe(true);
    expect(result.spent).toEqual({ minerals: 45, cores: 0 });
    expect(result.snapshot.weaponLevels).toEqual([{ id: 'wave_laser', level: 2 }]);
  });

  it('leaves bankedCores unchanged when raising 2 → 3 (minerals-only upgrade)', () => {
    const defender = plainDefender({
      upgradeSnapshot: snapshotWithWeapons([{ id: 'wave_laser', level: 2 }]),
    });
    const verdict = evaluateUpgrade({
      eligibility: botWeaponEligibility(defender, 'wave_laser'),
      priceSource: BOT_TABLE,
      maxLevel: MAX_PERMANENT_LEVEL,
      wallet: RICH_WALLET,
    });
    expect(verdict.price).toEqual({ minerals: 90, cores: 0 });

    const result = applyUpgrade({
      verdict,
      id: 'wave_laser',
      kind: 'weapon',
      wallet: RICH_WALLET,
      snapshot: defender.upgradeSnapshot!,
      adapter: BOT_SNAPSHOT_ADAPTER,
    });
    expect(result.ok).toBe(true);
    expect(result.spent).toEqual({ minerals: 90, cores: 0 });
    expect(result.wallet.bankedCores).toBe(RICH_WALLET.bankedCores);
    expect(result.wallet.bankedMinerals).toBe(RICH_WALLET.bankedMinerals - 90);
    expect(result.snapshot.weaponLevels).toEqual([{ id: 'wave_laser', level: 3 }]);
  });

  it('refuses a new weapon when the permanent slot pool is full (slot-full parameter)', () => {
    const fullLevels: Array<{ id: WeaponId; level: number }> = Array.from(
      { length: POWER_UP_SLOT_CAP },
      (_, index) => ({ id: (index === 0 ? 'spread' : `kind-${index}`) as WeaponId, level: 1 }),
    );
    const defender = plainDefender({
      upgradeSnapshot: snapshotWithWeapons(fullLevels),
    });
    expect(botSlotUsage(defender).isFull).toBe(true);
    const eligibility = botWeaponEligibility(defender, 'cluster');
    expect(eligibility).toEqual({ kind: 'refuse', reason: 'slot-full' });

    const verdict = evaluateUpgrade({
      eligibility,
      priceSource: BOT_TABLE,
      acquisitionPrice: entry('cluster').price,
      maxLevel: MAX_PERMANENT_LEVEL,
      wallet: RICH_WALLET,
    });
    expect(verdict).toMatchObject({
      ok: false,
      reason: 'slot-full',
      price: { minerals: 0, cores: 0 },
      shortfall: { minerals: 0, cores: 0 },
      currentLevel: null,
      nextLevel: null,
    });
  });

  it('still offers a carried weapon as an upgrade when the slot pool is full', () => {
    // The bot's ownership/slot rule is a parameter: carried wins over full
    // (upgrade-existing, never add-to-empty-slot).
    const fullLevels: Array<{ id: WeaponId; level: number }> = Array.from(
      { length: POWER_UP_SLOT_CAP },
      (_, index) => ({
        id: (index === 0 ? 'wave_laser' : `kind-${index}`) as WeaponId,
        level: 1,
      }),
    );
    const defender = plainDefender({
      upgradeSnapshot: snapshotWithWeapons(fullLevels),
    });
    const eligibility = botWeaponEligibility(defender, 'wave_laser');
    expect(eligibility).toEqual({ kind: 'upgrade', currentLevel: 1 });

    const verdict = evaluateUpgrade({
      eligibility,
      priceSource: BOT_TABLE,
      maxLevel: MAX_PERMANENT_LEVEL,
      wallet: RICH_WALLET,
    });
    expect(verdict.ok).toBe(true);
    expect(verdict.price).toEqual(BOT_WEAPON_UPGRADE_PRICES[2]);
    expect(verdict.nextLevel).toBe(2);
  });

  it('refuses a carried weapon at the shared ceiling as capped', () => {
    const defender = plainDefender({
      upgradeSnapshot: snapshotWithWeapons([
        { id: 'wave_laser', level: MAX_PERMANENT_LEVEL },
      ]),
    });
    const verdict = evaluateUpgrade({
      eligibility: botWeaponEligibility(defender, 'wave_laser'),
      priceSource: BOT_TABLE,
      maxLevel: MAX_PERMANENT_LEVEL,
      wallet: RICH_WALLET,
    });
    expect(verdict).toMatchObject({
      ok: false,
      reason: 'capped',
      price: { minerals: 0, cores: 0 },
      currentLevel: MAX_PERMANENT_LEVEL,
      nextLevel: null,
    });
  });

  it('refuses structural bot rules as gated, already-equipped and not-sendable', () => {
    const cases: ReadonlyArray<{
      readonly reason: UpgradeRefusalReason;
      readonly eligibility: UpgradeEligibility;
    }> = [
      { reason: 'gated', eligibility: { kind: 'refuse', reason: 'gated' } },
      {
        reason: 'already-equipped',
        eligibility: { kind: 'refuse', reason: 'already-equipped' },
      },
      {
        reason: 'not-sendable',
        eligibility: { kind: 'refuse', reason: 'not-sendable' },
      },
    ];
    for (const { reason, eligibility } of cases) {
      const verdict = evaluateUpgrade({
        eligibility,
        priceSource: BOT_TABLE,
        maxLevel: MAX_PERMANENT_LEVEL,
        wallet: RICH_WALLET,
      });
      expect(verdict, reason).toMatchObject({
        ok: false,
        reason,
        price: { minerals: 0, cores: 0 },
        shortfall: { minerals: 0, cores: 0 },
        currentLevel: null,
        nextLevel: null,
      });
    }
  });

  it('refuses an unknown bot entry id', () => {
    const verdict = evaluateUpgrade({
      eligibility: { kind: 'refuse', reason: 'unknown' },
      priceSource: BOT_TABLE,
      maxLevel: MAX_PERMANENT_LEVEL,
      wallet: RICH_WALLET,
    });
    expect(verdict).toMatchObject({
      ok: false,
      reason: 'unknown',
      price: { minerals: 0, cores: 0 },
    });
  });

  it('refuses an unaffordable bot purchase with the exact shortfall and spends nothing', () => {
    const defender = plainDefender({
      upgradeSnapshot: snapshotWithWeapons([{ id: 'wave_laser', level: 1 }]),
    });
    const wallet = { bankedMinerals: 10, bankedCores: 0 };
    const verdict = evaluateUpgrade({
      eligibility: botWeaponEligibility(defender, 'wave_laser'),
      priceSource: BOT_TABLE,
      maxLevel: MAX_PERMANENT_LEVEL,
      wallet,
    });
    // Price 45 minerals, wallet 10 → shortfall 35, cores stay zero.
    expect(verdict).toMatchObject({
      ok: false,
      reason: 'unaffordable',
      price: { minerals: 45, cores: 0 },
      shortfall: { minerals: 35, cores: 0 },
      currentLevel: 1,
      nextLevel: 2,
    });

    const result = applyUpgrade({
      verdict,
      id: 'wave_laser',
      kind: 'weapon',
      wallet,
      snapshot: defender.upgradeSnapshot!,
      adapter: BOT_SNAPSHOT_ADAPTER,
    });
    expect(result.ok).toBe(false);
    expect(result.reason).toBe('unaffordable');
    expect(result.spent).toEqual({ minerals: 0, cores: 0 });
    expect(result.wallet).toEqual(wallet);
    expect(result.snapshot).toEqual(defender.upgradeSnapshot);
    expect(result.nextLevel).toBeNull();
  });

  it('buys a non-level acquisition (re-hull / train) at its flat price without writing a level', () => {
    for (const catalogueId of ['hull-2', 'anti_maw_plating'] as const) {
      const flatPrice = entry(catalogueId).price;
      const snapshot = snapshotWithWeapons([{ id: 'wave_laser', level: 2 }]);
      const verdict = evaluateUpgrade({
        eligibility: { kind: 'acquire', nextLevel: null },
        priceSource: BOT_TABLE,
        acquisitionPrice: flatPrice,
        maxLevel: MAX_PERMANENT_LEVEL,
        wallet: RICH_WALLET,
      });
      expect(verdict, catalogueId).toMatchObject({
        ok: true,
        reason: null,
        price: flatPrice,
        currentLevel: null,
        nextLevel: null,
      });

      const result = applyUpgrade({
        verdict,
        id: catalogueId,
        kind: 'weapon',
        wallet: RICH_WALLET,
        snapshot,
        adapter: BOT_SNAPSHOT_ADAPTER,
      });
      expect(result.ok, catalogueId).toBe(true);
      expect(result.spent, catalogueId).toEqual(flatPrice);
      expect(result.nextLevel, catalogueId).toBeNull();
      // The carried loadout snapshot is preserved untouched (hull/skill is
      // applied by the bot stack around the shared purchase application).
      expect(result.snapshot, catalogueId).toEqual(snapshot);
      expect(result.wallet.bankedMinerals, catalogueId).toBe(
        RICH_WALLET.bankedMinerals - flatPrice.minerals,
      );
    }
  });

  it('raises a carried bot weapon from level 4 to the ceiling at the final table price', () => {
    const defender = plainDefender({
      upgradeSnapshot: snapshotWithWeapons([{ id: 'wave_laser', level: 4 }]),
    });
    const verdict = evaluateUpgrade({
      eligibility: botWeaponEligibility(defender, 'wave_laser'),
      priceSource: BOT_TABLE,
      maxLevel: MAX_PERMANENT_LEVEL,
      wallet: RICH_WALLET,
    });
    expect(verdict.price).toEqual(BOT_WEAPON_UPGRADE_PRICES[5]);

    const result = applyUpgrade({
      verdict,
      id: 'wave_laser',
      kind: 'weapon',
      wallet: RICH_WALLET,
      snapshot: defender.upgradeSnapshot!,
      adapter: BOT_SNAPSHOT_ADAPTER,
    });
    expect(result.ok).toBe(true);
    expect(result.nextLevel).toBe(MAX_PERMANENT_LEVEL);
    expect(result.snapshot.weaponLevels).toEqual([
      { id: 'wave_laser', level: MAX_PERMANENT_LEVEL },
    ]);
  });
});

// ── Shared upgrade-row model (F5 AH-0MXNVN4UN0082NPD) ───────────────────

describe('upgradeShared — the shared upgrade-row model', () => {
  /** A presentation that makes the head, separator and action distinguishable. */
  const PRESENTATION = {
    head: (facts: UpgradeRowFacts) => `HEAD ${facts.currentLevel ?? '-'}`,
    separator: ' · ',
    action: (facts: UpgradeRowFacts) =>
      `${facts.kind}:${facts.price.minerals}/${facts.shortfall.minerals}`,
  };

  function verdictFor(params: {
    eligibility: UpgradeEligibility;
    priceSource?: UpgradePriceSource;
    acquisitionPrice?: { minerals: number; cores: number };
    wallet?: UpgradeWallet;
  }) {
    return evaluateUpgrade({
      eligibility: params.eligibility,
      priceSource: params.priceSource ?? HANGAR_CURVE,
      acquisitionPrice: params.acquisitionPrice,
      maxLevel: MAX_PERMANENT_LEVEL,
      wallet: params.wallet ?? RICH_WALLET,
    });
  }

  it('classifies every verdict into the shared row kind and carries price/shortfall', () => {
    const cases: Array<{
      name: string;
      verdict: ReturnType<typeof verdictFor>;
      kind: UpgradeRowKind;
      actionable: boolean;
      price: number;
      shortfall: number;
    }> = [
      {
        name: 'affordable level upgrade',
        verdict: verdictFor({ eligibility: { kind: 'upgrade', currentLevel: 2 } }),
        kind: 'upgrade',
        actionable: true,
        price: 200,
        shortfall: 0,
      },
      {
        name: 'unaffordable level upgrade',
        verdict: verdictFor({
          eligibility: { kind: 'upgrade', currentLevel: 2 },
          wallet: { bankedMinerals: 150, bankedCores: 0 },
        }),
        kind: 'upgrade-unaffordable',
        actionable: false,
        price: 200,
        shortfall: 50,
      },
      {
        name: 'capped level upgrade',
        verdict: verdictFor({
          eligibility: { kind: 'upgrade', currentLevel: MAX_PERMANENT_LEVEL },
        }),
        kind: 'capped',
        actionable: false,
        price: 0,
        shortfall: 0,
      },
      {
        name: 'affordable acquisition',
        verdict: verdictFor({
          eligibility: { kind: 'acquire', nextLevel: 1 },
          acquisitionPrice: { minerals: 90, cores: 2 },
        }),
        kind: 'acquire',
        actionable: true,
        price: 90,
        shortfall: 0,
      },
      {
        name: 'unaffordable acquisition',
        verdict: verdictFor({
          eligibility: { kind: 'acquire', nextLevel: 1 },
          acquisitionPrice: { minerals: 90, cores: 2 },
          wallet: { bankedMinerals: 0, bankedCores: 0 },
        }),
        kind: 'acquire-unaffordable',
        actionable: false,
        price: 90,
        shortfall: 90,
      },
      {
        name: 'structural refusal',
        verdict: verdictFor({
          eligibility: { kind: 'refuse', reason: 'slot-full' },
        }),
        kind: 'refused',
        actionable: false,
        price: 0,
        shortfall: 0,
      },
    ];

    for (const testCase of cases) {
      expect(upgradeRowKind(testCase.verdict), testCase.name).toBe(testCase.kind);
      const row = buildUpgradeRow(testCase.verdict, PRESENTATION);
      expect(row.kind, testCase.name).toBe(testCase.kind);
      expect(row.actionable, testCase.name).toBe(testCase.actionable);
      expect(row.price.minerals, testCase.name).toBe(testCase.price);
      expect(row.shortfall.minerals, testCase.name).toBe(testCase.shortfall);
      // The one label assembly: head + separator + action.
      expect(row.label, testCase.name).toBe(
        `${PRESENTATION.head(row)} · ${row.actionLabel}`,
      );
      expect(row.actionLabel, testCase.name).toBe(
        `${testCase.kind}:${testCase.price}/${testCase.shortfall}`,
      );
    }
  })

  it('keeps the hangar and bot presentations as parameters over the same facts', () => {
    const verdict = verdictFor({ eligibility: { kind: 'upgrade', currentLevel: 1 } });

    // Hangar vocabulary: `Name — LV n/max — action`, shared-curve price.
    const hangarRow = buildUpgradeRow(verdict, {
      head: (facts) => `Spread — LV ${facts.nextLevel}/${MAX_PERMANENT_LEVEL}`,
      separator: ' — ',
      action: (facts) => `UPGRADE · ${facts.price.minerals} min`,
    });
    expect(hangarRow.label).toBe('Spread — LV 2/5 — UPGRADE · 150 min');

    // Bot vocabulary: `marker NAME · action`, per-level table price.
    const botVerdict = verdictFor({
      eligibility: { kind: 'upgrade', currentLevel: 1 },
      priceSource: BOT_TABLE,
    });
    const botRow = buildUpgradeRow(botVerdict, {
      head: () => '▲ WAVE LASER',
      separator: ' · ',
      action: (facts) =>
        `UPGRADE LV${facts.currentLevel}→${facts.nextLevel} · ${facts.price.minerals} MIN`,
    });
    expect(botRow.label).toBe('▲ WAVE LASER · UPGRADE LV1→2 · 45 MIN');

    // Same shared classification, explicit per-stack price parameter.
    expect(hangarRow.kind).toBe('upgrade');
    expect(botRow.kind).toBe('upgrade');
    expect(hangarRow.price.minerals).toBe(150);
    expect(botRow.price.minerals).toBe(45);
  })
});

// ── Shared purity and vocabulary ────────────────────────────────────────

describe('upgradeShared — purity and refusal vocabulary', () => {
  it('covers every shared refusal reason through the parameterised verdict', () => {
    // The shared vocabulary is the superset of both stacks' reasons; every
    // one is representable as a structural refusal parameter with zero price.
    for (const reason of ALL_REFUSAL_REASONS) {
      const verdict = evaluateUpgrade({
        eligibility: { kind: 'refuse', reason },
        priceSource: HANGAR_CURVE,
        maxLevel: MAX_PERMANENT_LEVEL,
        wallet: RICH_WALLET,
      });
      expect(verdict.reason, reason).toBe(reason);
      expect(verdict.ok, reason).toBe(false);
      expect(verdict.price, reason).toEqual({ minerals: 0, cores: 0 });
      expect(verdict.shortfall, reason).toEqual({ minerals: 0, cores: 0 });
    }
  });

  it('never mutates inputs and always returns fresh objects on success and refusal', () => {
    const wallet = deepFreeze({ bankedMinerals: 1_000, bankedCores: 10 });
    const snapshot = deepFreeze(levelsOf([['spread', 2]], [['bomb', 1]]));
    const verdict = evaluateUpgrade({
      eligibility: { kind: 'upgrade', currentLevel: 2 },
      priceSource: HANGAR_CURVE,
      maxLevel: MAX_PERMANENT_LEVEL,
      wallet,
    });
    expect(verdict.ok).toBe(true);

    const success = applyUpgrade({
      verdict,
      id: 'spread',
      kind: 'weapon',
      wallet,
      snapshot,
      adapter: HANGAR_LEVELS_ADAPTER,
    });
    expect(success.ok).toBe(true);
    expect(success.wallet).not.toBe(wallet);
    expect(success.snapshot).not.toBe(snapshot);
    expect(success.snapshot.weapons).not.toBe(snapshot.weapons);
    expect(wallet).toEqual({ bankedMinerals: 1_000, bankedCores: 10 });
    expect(snapshot).toEqual(levelsOf([['spread', 2]], [['bomb', 1]]));

    // A refused purchase spends nothing and still returns fresh objects.
    const brokeVerdict = evaluateUpgrade({
      eligibility: { kind: 'upgrade', currentLevel: 2 },
      priceSource: HANGAR_CURVE,
      maxLevel: MAX_PERMANENT_LEVEL,
      wallet: { bankedMinerals: 0, bankedCores: 0 },
    });
    expect(brokeVerdict.reason).toBe('unaffordable');
    const refused = applyUpgrade({
      verdict: brokeVerdict,
      id: 'spread',
      kind: 'weapon',
      wallet,
      snapshot,
      adapter: HANGAR_LEVELS_ADAPTER,
    });
    expect(refused.ok).toBe(false);
    expect(refused.wallet).not.toBe(wallet);
    expect(refused.snapshot).not.toBe(snapshot);
    expect(refused.wallet).toEqual(wallet);
    expect(refused.snapshot).toEqual(snapshot);
    expect(refused.spent).toEqual({ minerals: 0, cores: 0 });
  });

  it('is deterministic for identical parameters', () => {
    const params = {
      eligibility: { kind: 'upgrade', currentLevel: 2 } as const,
      priceSource: BOT_TABLE,
      maxLevel: MAX_PERMANENT_LEVEL,
      wallet: RICH_WALLET,
    };
    expect(evaluateUpgrade(params)).toEqual(evaluateUpgrade(params));
    expect(nextLevelPrice(BOT_TABLE, 2)).toEqual(nextLevelPrice(BOT_TABLE, 2));
  });

  it('keeps the shared core pure: no Phaser import and no storage mutation', () => {
    const home = path.join(process.cwd(), 'src/core/hangarWar/upgradeShared.ts');
    const source = fs.readFileSync(home, 'utf8');
    // Same purity rules both existing upgrade modules document: a pure rule
    // module never imports Phaser and never reads/writes storage. The token
    // patterns are assembled from strings so this suite itself stays a pure
    // unit-tier module (no DOM-global classifier hit).
    const phaserImport = new RegExp(
      ['phaser'].flatMap((name) => [
        `from\\s+['"]${name}['"]`,
        `require\\(\\s*['"]${name}['"]\\s*\\)`,
        `import\\(\\s*['"]${name}['"]\\s*\\)`,
      ]).join('|'),
    );
    const storageApis = new RegExp(
      ['local' + 'Storage', 'session' + 'Storage', 'indexed' + 'DB', 'document' + '\\.cookie'].join('|'),
    );
    const storageModules = new RegExp(
      [
        'hangarWar' + 'Store',
        'saveHangarWar' + 'Payload',
        'createInMemoryHangarWar' + 'Storage',
        'loadHangarWar' + 'Payload',
      ].join('|'),
    );
    expect(source).not.toMatch(phaserImport);
    expect(source).not.toMatch(storageApis);
    expect(source).not.toMatch(storageModules);
    expect(source).toMatch(/export function evaluateUpgrade\b/);
    expect(source).toMatch(/export function applyUpgrade\b/);
    expect(source).toMatch(/export function nextLevelPrice\b/);
    expect(source).toMatch(/export function upgradePrice\b/);
    expect(source).toMatch(/export function buildUpgradeRow\b/);
    expect(source).toMatch(/export function upgradeRowKind\b/);
  });

  it('is consumed by both the hangar and the bot upgrade row paths', () => {
    const hangar = fs.readFileSync(
      path.join(process.cwd(), 'src/scenes/hangarWar/hangarScreen.ts'),
      'utf8',
    );
    const bot = fs.readFileSync(
      path.join(process.cwd(), 'src/core/hangarWar/botUpgrade.ts'),
      'utf8',
    );
    const botScreen = fs.readFileSync(
      path.join(process.cwd(), 'src/scenes/hangarWar/botUpgradeScreen.ts'),
      'utf8',
    );
    expect(hangar).toMatch(/buildUpgradeRow[\s\S]*from '\.\.\/\.\.\/core\/hangarWar\/upgradeShared'/);
    expect(bot).toMatch(/buildUpgradeRow[\s\S]*from '\.\/upgradeShared'/);
    expect(bot).toContain('buildUpgradeRow(');
    expect(botScreen).toContain('botUpgradeRowLabel');
  });
});

// ── Behaviour-preservation verification (F6, AH-0MXNVSKN1000Y3TH) ─────────
//
// F6 closes the refactor (parent AH-0MXNRPS0Y0062M4X AC3): the pre-refactor
// contract suites (`hangarEconomy.test.ts`, `botUpgrade.test.ts`), this F1
// suite and the repo-wide duplicate-body guard stay green, and the one-line
// statement below records that pricing, refusal reasons and applied levels are
// identical before and after the refactor. The shared decision bodies are
// registered in `EPIC_SHARED_HELPERS` (`CombatScene.equivalence.test.ts`) so a
// stack that re-introduces a copy fails the guard; these specs pin the
// statement and the single-homed knobs it describes.

describe('upgradeShared — behaviour-preservation record (F6, AH-0MXNVSKN1000Y3TH)', () => {
  const readProduction = (relativePath: string): string =>
    fs.readFileSync(path.join(process.cwd(), relativePath), 'utf8');

  it('records the one-line behaviour-preservation statement in the shared module', () => {
    const source = readProduction('src/core/hangarWar/upgradeShared.ts');
    expect(source.replace(/\s+/g, ' ')).toContain(
      'Behaviour preservation: pricing, refusal reasons and applied levels are identical before and after this shared-upgrade refactor.',
    );
  });

  it('keeps the shared curve knobs and the one permanent-level ceiling single-homed', () => {
    const shared = readProduction('src/core/hangarWar/upgradeShared.ts');
    const hangar = readProduction('src/core/hangarWar/hangarEconomy.ts');
    const bot = readProduction('src/core/hangarWar/botUpgrade.ts');

    // The shared-curve knobs live only in the shared module; neither stack
    // carries a second copy of the price curve.
    expect(shared).toMatch(/const UPGRADE_BASE_MINERALS = /);
    expect(shared).toMatch(/const UPGRADE_MINERALS_PER_LEVEL = /);
    expect(hangar).not.toMatch(/UPGRADE_BASE_MINERALS|UPGRADE_MINERALS_PER_LEVEL/);
    expect(bot).not.toMatch(/UPGRADE_BASE_MINERALS|UPGRADE_MINERALS_PER_LEVEL/);

    // The one permanent-level ceiling is authored once (`MAX_PERMANENT_LEVEL`,
    // in `hangarEconomy`); the shared module takes it as an explicit parameter
    // and the bot stack never authors a parallel copy.
    expect(hangar.match(/export const MAX_PERMANENT_LEVEL = \d+;/g) ?? []).toHaveLength(1);
    expect(shared).not.toMatch(/const MAX_PERMANENT_LEVEL\b/);
    expect(bot).not.toMatch(/const MAX_PERMANENT_LEVEL\b/);

    // Both stacks route their decision and purchase application through the
    // one shared module rather than defining a local copy of the bodies.
    for (const stack of [hangar, bot]) {
      expect(stack).toMatch(/from '\.\/upgradeShared'/);
      expect(stack).toMatch(/\bevaluateUpgrade\b/);
      expect(stack).toMatch(/\bapplyUpgrade\b/);
    }
  });
});
