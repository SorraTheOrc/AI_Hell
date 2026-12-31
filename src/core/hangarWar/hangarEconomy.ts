/**
 * Hangar economy and unlock tree — the pure purchase and loadout rules
 * (AH-0MVUXC1GQ00366Z6, part of **Build Candidate D — Hangar War**).
 *
 * Design of record: `docs/OUTER_LOOP_CANDIDATES.md` Candidate D, *New systems
 * required* (hulls, starting weapons, permanent modifiers), *States* ("the
 * hangar never falls: a lost run forfeits only its unbanked salvage") and
 * *Gym testability and the bot* ("auto-buy the cheapest useful unlock
 * (seeded)"). The catalogue itself lives in `src/data/hangarCatalogue.ts`;
 * this module owns **every decision** taken about it, so the hangar scene
 * (A5), the deployment path (A6) and the ring's defence resolver (B3) share one
 * implementation instead of three copies.
 *
 * ## Rules (all pure, total, and never mutating their inputs)
 *
 * - **Cost.** An entry has a two-currency price (banked minerals + mini-boss
 *   cores). A **first-acquisition purchase** needs both currencies at once;
 *   a **permanent level upgrade** is minerals-only (cores stay the price of
 *   buying or unlocking a kind at its first level).
 * - **Already owned.** Ownership is per kind: hulls live in
 *   `hangar.unlockedHulls`, starting weapons in `hangar.unlockedWeapons`,
 *   modifiers in `hangar.ownedModifiers`, and power-ups in
 *   `hangar.unlockedPowerUps`. The basic hull is owned **by definition**
 *   (`entry.starter`). No weapon is free any more (AH-0MXBCFMZE008TDVZ):
 *   `spread` is bought like its siblings, so a weapon is owned only when its id
 *   is in the owned set (or implied by a permanent level row / bought plan).
 * - **Plans.** A weapon or level-bearing power-up is bought **once** as a
 *   **plan** — the permanent ability to build the kind — for the catalogue's
 *   authored two-currency price, which includes its first unupgraded build. A
 *   plan-eligible kind is refused `owned` while its plan is owned (even after
 *   a sortie spent the build), so a plan is never bought twice; re-fitting a
 *   spent build is the separate per-sortie equip action. Hulls, modifiers and
 *   consumable power-ups are not plan kinds and keep built-kind ownership
 *   (parent AH-0MX6S3ZQ1009CRMS AC2, {@link ownsPlan}).
 * - **Ring gating.** An entry is buyable only once the fleet has reached its
 *   `minRing`; the ring index is supplied by the caller (the payload's
 *   `ring.ringIndex`), never guessed here.
 * - **Evolutions are bought, not switched on.** An `'evolution'` entry is
 *   refused `prerequisite` until **both** of its halves are owned at level ≥
 *   `EVOLUTION_MIN_HALF_LEVEL` — one pure predicate
 *   ({@link evolutionEligibility}) read by the hangar row model and the bot
 *   decision alike, with the unmet halves published on the refusal so a
 *   disabled row can name them (AH-0MX4WTJVP009TPT5). A purchase records the
 *   evolved id in `hangar.unlockedEvolutions`: the fusion itself is still
 *   resolved output (never a catalogue weapon), so buying it arms nothing.
 * - **Precedence.** `owned` → `gated` → `unaffordable`, so the UI can show the
 *   most fundamental reason first.
 * - **Loadout.** The active hull and loadout resolve only from entries the
 *   fleet owns *and* the catalogue knows; an unknown id can never be equipped.
 *   An **empty** starting-weapon selection is a legal loadout: owning a
 *   catalogue weapon never auto-equips it, so a deployment with no selection
 *   carries no extra weapon and the run starts with only the ship's permanent
 *   cannon (AH-0MVZJ6V1J001DA9D). A **fresh war** starts empty (no free slot
 *   weapon, AH-0MXBCFE36007SV9C), so its first deployment is cannon-only; a
 *   legacy save keeps the starter it already owns.
 * - **Cheapest useful unlock.** The attract-bot answer: the lowest
 *   `purchaseWeight` among entries that are not owned, are ungated and are
 *   affordable, with catalogue order as the deterministic tie-break. `null`
 *   when nothing is buyable, so the bot moves on instead of stalling.
 * - **Permanent upgrade.** {@link costToUpgrade} / {@link buyUpgrade} extend
 *   the purchase branch for an **owned level-bearing** kind: a deterministic
 *   next-level price that rises toward the shared {@link MAX_PERMANENT_LEVEL}
 *   ceiling, spent to raise the permanent level by exactly one **above the
 *   base the run already flies** (`{@link BASE_PERMANENT_LEVEL}`, so the first
 *   purchase is `1 → 2` and never buys an inert step)
 *   (fresh hangar and level snapshot on success *and* refusal). Upgrades are
 *   player-action only — the attract booth still buys the cheapest useful
 *   unlock (parent AH-0MWHW4ALS0039JFU, pure rule AH-0MWI5AAVO009UROY,
 *   off-by-one fix AH-0MWKV6F26008X1T3).
 * - **Shared upgrade rule.** The fit verdict, next-level price derivation and
 *   purchase application are the one shared parameterised flow in
 *   `./upgradeShared` (parent AH-0MXNRPS0Y0062M4X) — the same flow the bot
 *   upgrade path consumes. This module supplies only the hangar's parameters:
 *   the `shared-curve` price source, its ownership/slot eligibility rules, the
 *   `PermanentUpgradeLevels` snapshot adapter and its row presentation
 *   vocabulary, so hangar and bot walk one decision flow with named
 *   divergences and no duplicated rule bodies.
 * - **Upgrade sources.** A permanent level has **two** sources, never one:
 *   the run's own hold-full rewards **and** the hangar's buy-to-upgrade
 *   purchase, which a deployment grants through the shared permanent-grant
 *   seam (weapons **and** power-ups; a hangar power-up purchase seeds its
 *   first permanent level row — AH-0MWKT12BT001106T). No code path may
 *   describe permanent levels as run-only.
 * - **Defender rating.** One pure formula over a hull's hangar upgrades
 *   ({@link defenderRatingFromUpgrades}), so the ring resolver (B3) has no
 *   second source of truth for "how strong is the bot left in this hex". A
 *   run's permanent-upgrade snapshot feeds the same formula through
 *   {@link defenderStatBuckets} + {@link defenderRatingFromSnapshot} (parent
 *   AH-0MWH42DWQ004SAOJ), so a left-behind bot keeps what the run earned
 *   under the hull's own vocabulary.
 * - **Upgrade buckets.** {@link UPGRADE_STAT_BUCKETS} is the one documented
 *   table that classifies every `WeaponId` and `PowerUpId` into a hull stat
 *   bucket (firepower/armour/systems); a kind's bucket is authored there and
 *   nowhere else.
 * - **Player strength.** {@link resolvePlayerStrength} reuses the same
 *   defender-rating formula over the **active** hull's hangar progression,
 *   plus equipped defence modifiers and a documented per-weapon term, so the
 *   frontier clock sizes the ring's aggression budget from the fleet the
 *   player actually flies (producer decision Q1 = a in
 *   AH-0MWB9V9Q3004HD2P). It is derived at tick time from the already-persisted
 *   hangar, so no new saved field exists.
 * - **Equipment cap.** {@link hangarEquipmentCap} is the one rule that turns a
 *   hull's authored `runStats.upgradeBays` into the run's permanent loadout cap:
 *   the shared `POWER_UP_SLOT_CAP` base plus the bays, clamped to the
 *   `MAX_EQUIPMENT_SLOTS` ceiling (parent AH-0MWEUSVJ1007EXJY, slice
 *   AH-0MY7ZCJ2Z003F8WT). Bays are catalogue data, never a stored field.
 *
 * @module src/core/hangarWar/hangarEconomy
 */

import {
  HANGAR_CATALOGUE,
  STARTER_HULL_ID,
  isBotPurchaseCandidate,
  type EvolutionUnlockDefinition,
  type HangarEntry,
  type HangarPrice,
  type HullUpgrades,
} from '../../data/hangarCatalogue';
import type {
  DeployedShip,
  HangarLoadout,
  HangarPaidBuildRow,
  HangarState,
  DefenderUpgradeSnapshot,
  SavedShipBuild,
} from './types';
// Catalogue imports stay pure data (no Phaser, no storage): the two catalogues
// are runtime-imported because the upgrade rule must classify a requested id
// (unknown vs non-upgradeable) from the one authored catalogue — the previous
// type-only seam held only while the tables below needed just the id unions.
import { POWER_UP_CATALOGUE, type PowerUpId } from '../../powerups/types';
import { capDropIdsToSlotPool } from '../../powerups/slots';
import { WEAPON_CATALOGUE, type WeaponId } from '../../utils/weapons';
import {
  EVOLUTION_MIN_HALF_LEVEL,
  WEAPON_PAIRINGS,
  type EvolvedWeaponId,
} from '../../utils/weaponEvolutions';
import { resolveStarterWeaponId } from './starterWeapon';
// The campaign level cap is the **storage** bound for permanent-level rows
// (AH-0MXWT7FDM000Q2DH): the hex-grant repeat rule is the only writer above
// the purchase ladder and it caps here. No import cycle: `GameState` imports
// no `hangarWar` module (the same reuse `captureCycle.ts` makes).
import { MAX_LEVEL } from '../GameState';
// The loadout slot base and its ceiling (AH-0MY7ZCJ2Z003F8WT): the resolved
// equipment cap is the one place the two are combined, so the deployment
// builder, the hangar detail line and the tests all read one rule.
import { MAX_EQUIPMENT_SLOTS, POWER_UP_SLOT_CAP } from '../constants';
import {
  applyUpgrade,
  evaluateUpgrade,
  upgradePrice,
  type UpgradeEligibility,
  type UpgradeRefusalReason,
  type UpgradeSnapshotAdapter,
  type UpgradeVerdict,
  type UpgradeWallet,
} from './upgradeShared';

// Exposed on the hangar's public upgrade surface from the one shared curve in
// `upgradeShared`, with the same signature and behaviour (parent
// AH-0MXNRPS0Y0062M4X, F3).
export { upgradePrice };

/**
 * Minerals one banked mini-boss core is worth when comparing two prices.
 *
 * Cores are the rarer currency (one per defeated mini-boss), so every cost
 * comparison — the attract bot's "cheapest useful unlock" in particular — ranks
 * a core as this many minerals. Documented here because it is a balance knob,
 * not an implementation detail.
 */
export const CORE_MINERAL_EQUIVALENT = 100;

/**
 * The fixed **win-path bonus**, in minerals
 * (parent AH-0MWEVNBMM000QFO2, producer Q1 = (c) / Q2 = (a) recorded
 * 2026-11-13).
 *
 * A winning hex deployment no longer presents the mini-boss wheel: its
 * run-scoped permanent upgrades were spent on an already-finished run. The win
 * instead banks this fixed bonus into the persistent hangar war, and the
 * rolled-in defence report announces it before the map (`Q3 = (b)`).
 *
 * **Paid on every winning deployment, including a hexless one.** The capture
 * cycle banks it for a win with a target hex; a winning deployment with no
 * target hex banks the same bonus through the hexless fallback in
 * `PlayScene._resolveHangarWarCapture()` (AH-0MWNGYDIZ0037HGW, producer
 * Q1 = (a)), so a won battle never announces a reward it did not pay. The two
 * paths are mutually exclusive — the bonus is paid exactly once.
 *
 * **Minerals only.** A capture already banks its one core through the capture
 * cycle, so granting a bonus core here would double-count cores.
 *
 * **PROVISIONAL VALUE.** The recorded decision (`Q1 = (b)`) is that the amount
 * is *baselined from the measured per-deployment income* of
 * AH-0MWCOWTOR00994NA (Re-baseline salvage, cores and the mini-boss reward
 * value per hex deployment) once that measurement lands. Until it lands this
 * constant is provisionally one banked core's mineral worth
 * (`CORE_MINERAL_EQUIVALENT`), the repo's only existing mineral-scale
 * reference — deliberately **not** a freshly invented balance number. When
 * AH-0MWCOWTOR00994NA lands, this value is re-derived from its measured income
 * and this note is replaced by the measurement it cites; every test reads the
 * constant rather than a literal, so the re-baseline is a one-line change.
 *
 * A change to this value's *balance* (as opposed to recording the measured
 * baseline) is a further linked item, never folded into the win-path change.
 */
export const WIN_BONUS_MINERALS = CORE_MINERAL_EQUIVALENT;

/**
 * Defender-rating weight of one level of each hull upgrade.
 *
 * Armour is worth the most because a defender is never flown: the hex holds on
 * stored durability and return fire, not on piloting (design of record, no
 * simulated battle).
 */
export const DEFENDER_UPGRADE_WEIGHTS: Readonly<HullUpgrades> = Object.freeze({
  armour: 3,
  firepower: 2,
  systems: 2,
});

// ── Upgrade → stat-bucket mapping (parent AH-0MWH42DWQ004SAOJ) ────────────
//
// The pure-core conversion behind "the bot keeps what the run earned": one
// documented table classifies every shipped id into a hull stat bucket, a
// reducer turns a victory snapshot into `{ armour, firepower, systems }`, and
// the snapshot-aware derivation adds the weighted total to the hull rating.
// Bucket arithmetic and the table live here and nowhere else, so retuning
// defence strength never needs a code search or a save migration.

/**
 * A permanent-upgrade contribution bucket — the three sides of the defender
 * rating a run's snapshot can feed.
 */
export type UpgradeStatBucket = 'armour' | 'firepower' | 'systems';

/** The reducer's output: one point-weighted total per stat bucket. */
export interface UpgradeStatTotals {
  /** Total armour contribution (defensive levels and charges). */
  armour: number;
  /** Total firepower contribution (permanent weapon levels). */
  firepower: number;
  /** Total systems contribution (utility levels and charges). */
  systems: number;
}

/**
 * The run's permanent-upgrade snapshot the capture chain stores.
 *
 * The shape is a persisted-payload **contract** (a `HexDefender` field), so
 * it lives in `./types`; this module re-exports it for its consumers and
 * enforces its meaning: rows are the raw run state, {@link snapshotDefenderUpgrades}
 * is the one cleaner stored rows pass through, and bucket arithmetic stays in
 * {@link defenderStatBuckets} — a stored number can never disagree with the
 * formula.
 */
export type { DefenderUpgradeSnapshot };

/**
 * The upgrade → stat-bucket mapping table — the **only** place a kind's
 * bucket is authored (parent AH-0MWH42DWQ004SAOJ).
 *
 * One frozen row per shipped id: every `WeaponId` and every `PowerUpId`. A
 * test fails if a catalogue id is ever added without a row, and the reducer
 * treats an unclassified id as contributing nothing, so a new kind can never
 * silently feed the rating.
 *
 * The buckets (design of record, parent AH-0MWH42DWQ004SAOJ):
 *
 * - every permanent **weapon** level → `'firepower'` — the hex shoots back
 *   with the guns the run collected;
 * - a permanent level of a **defensive** power-up kind (Shield, Force Field,
 *   Thorn Field, Bomb, Smart Bomb, Phase Shift) → `'armour'` — the hex holds
 *   on stored durability and return fire;
 * - a permanent level of **every other** power-up kind (including
 *   `extra_life`) → `'systems'` — support and utility feed the hex
 *   indirectly.
 *
 * The same table classifies **consumable charges** (Shield / Force Field /
 * Thorn Field charges → armour, Mystery UFO charges → systems), so a charge
 * pool never needs its own second table.
 */
export const UPGRADE_STAT_BUCKETS: Readonly<Record<string, UpgradeStatBucket>> =
  Object.freeze({
    // ── Weapons — every permanent weapon level feeds firepower ──
    // The defender never flies; its offence is the return fire of the guns
    // the run collected, whatever their pattern.
    cannon: 'firepower',
    spread: 'firepower',
    dual: 'firepower',
    rapid: 'firepower',
    wave_laser: 'firepower',
    ricochet: 'firepower',
    cluster: 'firepower',
    options: 'firepower',
    nova: 'firepower',
    mortar: 'firepower',
    arc: 'firepower',
    quake: 'firepower',
    depth_charge: 'firepower',
    rear_guard: 'firepower',
    broadside: 'firepower',
    railgun: 'firepower',
    shard_swarm: 'firepower',
    heavy_slug: 'firepower',
    // ── Defensive power-up kinds — the hex holds on durability ──
    // Shield / Force Field / Thorn Field are stored defence; Bomb and Smart
    // Bomb clear what threatens a held hex; Phase Shift dodges the danger
    // feed. All read as survivability, so the rating buys armour.
    shield: 'armour',
    force_field: 'armour',
    thorns: 'armour',
    bomb: 'armour',
    smart_bomb: 'armour',
    phase_shift: 'armour',
    // ── Every other power-up kind — support feeds systems ──
    // Speed, economy, utility and damage buffs never decide a held hex's
    // fate directly; they feed its support layer (systems).
    speed_boost: 'systems',
    teleport: 'systems',
    extra_life: 'systems',
    magnet: 'systems',
    mineral_scoop: 'systems',
    mystery_ufo: 'systems',
    frenzy: 'systems',
    chrono: 'systems',
    salvage: 'systems',
    strike: 'systems',
    mining_laser: 'systems',
  });

/**
 * The (id-carrying) row shape the snapshot's three lists share, and the
 * bound {@link snapshotDefenderUpgrades} hands to its dedupe helper.
 */
type UpgradeCountRow = { readonly id: string };

/**
 * Collapses a row list to clean rows: unknown ids dropped, counts normalised
 * to non-negative integers, zero-contribution rows removed and duplicate ids
 * collapsed to their **last** value, keeping first-seen order.
 *
 * A row that normalises to `0` (level/charge ≤ 0 or unusable) is dropped as
 * well, so an upgrade-free run normalises to empty lists and the persisted
 * snapshot field can be omitted whenever the normalised snapshot is empty.
 *
 * @param rows — the raw rows (possibly corrupt).
 * @param table — the id → bucket mapping; an id the table does not classify
 *   is unknown and dropped.
 * @param countOf — the count (level/charges) of a row.
 * @param withCount — rebuilds a row from an id and its clean count.
 */
function normaliseUpgradeRows<T extends UpgradeCountRow>(
  rows: ReadonlyArray<T>,
  table: Readonly<Record<string, UpgradeStatBucket>>,
  countOf: (row: T) => number,
  withCount: (id: string, count: number) => T,
): T[] {
  const seen = new Map<string, number>();
  const order: string[] = [];
  for (const row of rows) {
    if (table[row.id] === undefined) continue;
    const count = toCount(countOf(row));
    if (count <= 0) continue;
    if (!seen.has(row.id)) order.push(row.id);
    seen.set(row.id, count);
  }
  return order.map((id) => withCount(id, seen.get(id) ?? 0));
}

/**
 * Reduces a run's permanent-upgrade snapshot into one point total per stat
 * bucket (parent AH-0MWH42DWQ004SAOJ).
 *
 * `1` point per weapon level, power-up level or consumable charge, routed by
 * {@link UPGRADE_STAT_BUCKETS}. Unknown ids are ignored (an unclassified row
 * contributes nothing — the injectable `table` is the negative-coverage test
 * seam), and unusable counts collapse to `0` through the same {@link toCount}
 * normalisation as the purchase rules, so a corrupt save can never produce a
 * negative or fractional contribution.
 *
 * @param snapshot — the victory-moment permanent upgrades (raw rows).
 * @param table — the id → bucket mapping (injectable for tests); defaults to
 *   the shipped {@link UPGRADE_STAT_BUCKETS}.
 * @returns one non-negative total per bucket.
 */
export function defenderStatBuckets(
  snapshot: DefenderUpgradeSnapshot,
  table: Readonly<Record<string, UpgradeStatBucket>> = UPGRADE_STAT_BUCKETS,
): UpgradeStatTotals {
  const totals: UpgradeStatTotals = { armour: 0, firepower: 0, systems: 0 };

  for (const { id, level } of snapshot.weaponLevels) {
    const bucket = table[id];
    if (bucket !== undefined) totals[bucket] += toCount(level);
  }
  for (const { id, level } of snapshot.powerUpLevels) {
    const bucket = table[id];
    if (bucket !== undefined) totals[bucket] += toCount(level);
  }
  for (const { id, charges } of snapshot.consumablePools) {
    const bucket = table[id];
    if (bucket !== undefined) totals[bucket] += toCount(charges);
  }

  return totals;
}

/**
 * Normalises a raw victory snapshot for storage: unknown ids dropped, unusable
 * counts collapsed to `0`, zero-contribution rows removed and duplicate id
 * rows collapsed to their last value.
 *
 * The persisted snapshot is normalised **before** it is stored (parent
 * AH-0MWH42DWQ004SAOJ, C3/C4), so the hex defender carries clean rows and the
 * reducer never sees a duplicate id. Only rows with a positive normalised
 * count survive, so an upgrade-free run normalises to all-empty lists and the
 * stored field is omitted whenever this normalised snapshot is empty. Bucket
 * arithmetic stays in {@link defenderStatBuckets} — this normaliser only
 * guarantees shape and validity, never derives a rating.
 *
 * @param snapshot — the raw rows the run produced (possibly corrupt).
 * @param table — the id → bucket mapping; unknown ids are dropped against it
 *   (injectable for tests); defaults to {@link UPGRADE_STAT_BUCKETS}.
 * @returns a clean snapshot with only classified ids, positive integer counts
 *   and unique rows (first-seen order, last value wins).
 */
export function snapshotDefenderUpgrades(
  snapshot: DefenderUpgradeSnapshot,
  table: Readonly<Record<string, UpgradeStatBucket>> = UPGRADE_STAT_BUCKETS,
): DefenderUpgradeSnapshot {
  return {
    weaponLevels: normaliseUpgradeRows(
      snapshot.weaponLevels,
      table,
      (row) => row.level,
      (id, count) => ({ id: id as WeaponId, level: count }),
    ),
    powerUpLevels: normaliseUpgradeRows(
      snapshot.powerUpLevels,
      table,
      (row) => row.level,
      (id, count) => ({ id: id as PowerUpId, level: count }),
    ),
    consumablePools: normaliseUpgradeRows(
      snapshot.consumablePools,
      table,
      (row) => row.charges,
      (id, count) => ({ id: id as PowerUpId, charges: count }),
    ),
  };
}

/** The context a purchase is evaluated in (only the ring gate today). */
export interface HangarPurchaseContext {
  /** The ring the fleet has reached; entries with a higher `minRing` are gated. */
  readonly ringIndex: number;
}

/** Why a purchase was refused, or `null` when it is allowed. */
export type PurchaseRefusal = 'owned' | 'gated' | 'prerequisite' | 'unaffordable';

/**
 * One unmet evolution prerequisite: a half the fleet does not own, or owns
 * below the required permanent level.
 *
 * The hangar row renders these as `NEED <id> LV <level>` so a disabled
 * evolution row names **what** is missing instead of saying "locked"
 * (AH-0MX4WTJVP009TPT5 AC2).
 */
export interface EvolutionPrerequisite {
  /** The catalogue half id (a shipped weapon id). */
  readonly id: WeaponId;
  /** The permanent level this half must reach. */
  readonly requiredLevel: number;
  /** Whether the fleet already owns the half (false = buy it first). */
  readonly owned: boolean;
}

/** The result of {@link canBuy}: allowed, or the first blocking reason. */
export interface PurchaseCheck {
  /** Whether the fleet can buy the entry right now. */
  readonly ok: boolean;
  /** The first blocking reason (`null` when `ok`). */
  readonly reason: PurchaseRefusal | null;
  /** What the fleet is missing when `reason` is `'unaffordable'`. */
  readonly shortfall: HangarPrice;
  /**
   * The unmet prerequisites when `reason` is `'prerequisite'` (an evolution
   * whose halves are unowned or below the level gate); empty otherwise.
   */
  readonly prerequisites: readonly EvolutionPrerequisite[];
}

/** The result of {@link buy}: the freshly owned hangar, or the refusal. */
export interface PurchaseResult {
  /** Whether the purchase happened. */
  readonly ok: boolean;
  /** The first blocking reason (`null` when `ok`). */
  readonly reason: PurchaseRefusal | null;
  /** What was spent (zero on refusal). */
  readonly spent: HangarPrice;
  /** The hangar after the purchase (a fresh object; the input is untouched). */
  readonly hangar: HangarState;
}

/** The zero price (also the refusal's spent/shortfall value). */
const ZERO_PRICE: HangarPrice = Object.freeze({ minerals: 0, cores: 0 });

/** `value` as a non-negative integer; anything unusable collapses to `0`. */
function toCount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  const integer = Math.trunc(value);
  return integer < 0 ? 0 : integer;
}

/** Normalises a price so a corrupt catalogue entry cannot spend negative salvage. */
function normalisePrice(price: HangarPrice): HangarPrice {
  return { minerals: toCount(price.minerals), cores: toCount(price.cores) };
}

/** A detached copy of a hangar, so no rule can mutate its caller's state. */
function cloneHangar(hangar: HangarState): HangarState {
  const next: HangarState = {
    ...hangar,
    bankedMinerals: toCount(hangar.bankedMinerals),
    bankedCores: toCount(hangar.bankedCores),
    unlockedHulls: [...hangar.unlockedHulls],
    unlockedWeapons: [...hangar.unlockedWeapons],
    ownedModifiers: [...hangar.ownedModifiers],
    activeLoadout: {
      startingWeapons: [...hangar.activeLoadout.startingWeapons],
      modifiers: [...hangar.activeLoadout.modifiers],
      // Preserve the tri-state: an absent selection stays absent (never
      // defaulted to `[]`) so a pre-feature save keeps "install every owned".
      ...(hangar.activeLoadout.powerUps !== undefined
        ? { powerUps: [...hangar.activeLoadout.powerUps] }
        : {}),
    },
  };
  // Clone the power-up owned set only when it is present, so a pre-change
  // hangar keeps its field-presence shape (absent stays absent).
  if (hangar.unlockedPowerUps !== undefined) {
    next.unlockedPowerUps = [...hangar.unlockedPowerUps];
  }
  // The bought evolutions follow the same presence-preserving rule: an absent
  // set stays absent (a pre-purchase save round-trips byte-for-byte).
  if (hangar.unlockedEvolutions !== undefined) {
    next.unlockedEvolutions = [...hangar.unlockedEvolutions];
  }
  // Clone the owned plans only when present, for the same field-presence
  // reason; an absent record stays absent.
  if (hangar.ownedPlans !== undefined) {
    next.ownedPlans = {
      weapons: [...hangar.ownedPlans.weapons],
      powerUps: [...hangar.ownedPlans.powerUps],
    };
  }
  // The paid per-build prices follow the same presence-preserving rule.
  if (hangar.paidBuilds !== undefined) {
    next.paidBuilds = hangar.paidBuilds.map((row) => ({ ...row }));
  }
  return next;
}

/**
 * The minerals actually paid for a live weapon **build**, or `0` when the build
 * was free (a plan-included first build, a hex grant or a legacy starter).
 *
 * The one read of the paid-build record (parent AH-0MXB0G6V4002V0Z4 AC4), so a
 * scene presenting the refund and the economy crediting it share one source.
 *
 * @param hangar — the persistent hangar (read only).
 * @param id — a fitted weapon id.
 * @returns the minerals paid for its current build; `0` when it was free.
 */
export function paidBuildMinerals(hangar: HangarState, id: string): number {
  const weaponId = typeof id === 'string' ? id.trim() : '';
  if (weaponId.length === 0) return 0;
  const row = (hangar.paidBuilds ?? []).find((entry) => entry.id === weaponId);
  return row === undefined ? 0 : toCount(row.minerals);
}

/**
 * Records (or clears, with `minerals <= 0`) what a live build cost
 * (mutates `hangar`).
 *
 * Field-presence safe: clearing the last row removes the field entirely, so a
 * hangar with nothing paid round-trips without the empty list.
 */
function setPaidBuild(hangar: HangarState, id: string, minerals: number): void {
  const weaponId = id.trim();
  const rows = (hangar.paidBuilds ?? []).filter((row) => row.id !== weaponId);
  if (minerals > 0) {
    rows.push({ id: weaponId as HangarPaidBuildRow['id'], minerals });
  }
  if (rows.length > 0) {
    hangar.paidBuilds = rows;
  } else {
    delete hangar.paidBuilds;
  }
}

/** The owned-set field an entry of `kind` lives in. */
function ownedIds(hangar: HangarState, kind: HangarEntry['kind']): string[] {
  switch (kind) {
    case 'hull':
      return hangar.unlockedHulls;
    case 'weapon':
      return hangar.unlockedWeapons;
    case 'modifier':
      return hangar.ownedModifiers;
    case 'power-up':
      // The canonical ownership record (parent AH-0MWKT12BT001106T, Q2 =
      // (ii)). An absent set reads as "owns none".
      return hangar.unlockedPowerUps ?? [];
    case 'evolution':
      // The evolution purchase record (AH-0MX4WTJVP009TPT5 AC5). An absent
      // set reads as "nothing evolved".
      return hangar.unlockedEvolutions ?? [];
  }
}

/**
 * Looks an entry up in the catalogue (or an injected one).
 *
 * @param id — the entry id (also the shipped weapon id for a starting weapon).
 * @param catalogue — the tree to search; defaults to the shipped catalogue.
 * @returns the entry, or `null` when the tree has no such id.
 */
export function findHangarEntry(
  id: string,
  catalogue: readonly HangarEntry[] = HANGAR_CATALOGUE,
): HangarEntry | null {
  return catalogue.find((entry) => entry.id === id) ?? null;
}

/**
 * Whether the fleet owns an entry.
 *
 * Starter entries count as owned even when a corrupt save dropped them from the
 * owned set: the basic kit is part of the fleet by definition. Ownership is the
 * owner set only — there is **no** free weapon special case any more
 * (AH-0MXBCFMZE008TDVZ): `spread` was the legacy free starter and is now priced
 * like every other catalogue weapon, so a legacy war keeps it through
 * `unlockedWeapons` (where an old fresh-war grant recorded it), never by id.
 */
export function ownsEntry(hangar: HangarState, entry: HangarEntry): boolean {
  if (entry.starter) return true;
  return ownedIds(hangar, entry.kind).includes(entry.id);
}

/**
 * The owned **plan** ids of one kind (weapons or level-bearing power-ups).
 *
 * A save written before plans landed has no `ownedPlans` record, so this reads
 * an absent record as an empty list — and {@link ownsPlan} then grandfathers any
 * kind the save already owns. Exposed so a presentation surface can render the
 * plan shop without re-deriving the record's shape.
 *
 * @param hangar — the persistent hangar (read only).
 * @param kind — which plan list to read.
 * @returns the plan ids (a detached copy; callers never alias the record).
 */
export function ownedPlanIds(
  hangar: HangarState,
  kind: 'weapon' | 'power-up',
): string[] {
  const plans = hangar.ownedPlans;
  if (plans === undefined) return [];
  return kind === 'weapon' ? [...plans.weapons] : [...plans.powerUps];
}

/**
 * The one pure **plan-ownership** predicate (parent AH-0MX6S3ZQ1009CRMS AC1).
 *
 * A plan is the permanent ability to build a kind, separate from the built kind
 * a sortie spends. This is the single source every other rule reads — the
 * purchase rule (child AC2), the equip/build rule (AC3) and the upgrade rule
 * (AC4) — so a scene or gym can never re-derive plan ownership and drift.
 *
 * Ownership is true when **any** of these hold:
 *
 * - the explicit `ownedPlans` record lists the id;
 * - the kind is already owned in its owned set (`unlockedWeapons` /
 *   `unlockedPowerUps`) — a pre-plan save, a hex grant, or a build fitted under
 *   a plan all imply the ability to build it, so no existing unlock is lost;
 * - a permanent level row exists for it — a stored row implies the kind was
 *   bought, mirroring the upgrade rule's own row-implies-ownership reading.
 *
 * There is **no** free-starter special case (AH-0MXBCFMZE008TDVZ): `spread` is
 * a normal priced weapon, so a legacy save keeps its plan through the owned set
 * or a level row rather than by id.
 *
 * The union is deliberately one-way (owning plan ⊇ owning build): spending the
 * build in a sortie removes it from the owned set but never from `ownedPlans`,
 * so an owned plan whose build was consumed still reads as owned and can be
 * re-fitted or upgraded (AC3/AC4).
 *
 * @param hangar — the persistent hangar (read only).
 * @param id — a shipped weapon or level-bearing power-up id.
 * @returns true when the fleet owns the kind's plan.
 */
export function ownsPlan(hangar: HangarState, id: string): boolean {
  const kind = upgradeKind(id);
  if (kind === null) return false;
  if (kind === 'power-up' && isNonUpgradeablePowerUp(id)) return false;
  if (ownedPlanIds(hangar, kind).includes(id)) return true;
  if (kind === 'weapon') {
    if (hangar.unlockedWeapons.includes(id)) return true;
    return (hangar.weaponLevels ?? []).some((row) => row.id === id);
  }
  if ((hangar.unlockedPowerUps ?? []).includes(id)) return true;
  return (hangar.powerUpLevels ?? []).some((row) => row.id === id);
}

/**
 * Whether an id is a **plan-eligible** kind: any shipped weapon, or a shipped
 * **level-bearing** power-up (never a consumable or the field-pickup-only kind).
 *
 * The migration uses this to grandfather only real plans, so a corrupt/hand-
 * built owned set can never write a non-plan id into the record.
 *
 * @param id — any candidate id.
 * @returns true when a plan can exist for the id.
 */
export function isPlanEligibleKind(id: string): boolean {
  const kind = upgradeKind(id);
  if (kind === 'weapon') return true;
  return kind === 'power-up' && !isNonUpgradeablePowerUp(id);
}

/**
 * Records permanent plan ownership of `id` on a fresh hangar (mutates it).
 *
 * The write path behind a plan purchase (parent AH-0MX6S3ZQ1009CRMS AC2): it
 * adds the id to its kind's plan list, preserving the other kind and any
 * existing plans, and deduplicates so a second write can never duplicate an
 * entry. The caller has already established the id is plan-eligible; the
 * guards here make a corrupt/hand-built id a no-op rather than inventing a
 * plan for a non-plan kind.
 *
 * An absent record is materialised here (a plan cannot be owned without one),
 * while a hangar that never buys a plan keeps the field absent and round-trips
 * byte-for-byte.
 */
function recordPlanOwnership(hangar: HangarState, id: string): void {
  const kind = upgradeKind(id);
  if (kind === null) return;
  if (kind === 'power-up' && isNonUpgradeablePowerUp(id)) return;
  const current = hangar.ownedPlans;
  const weapons = current === undefined ? [] : [...current.weapons];
  const powerUps = current === undefined ? [] : [...current.powerUps];
  const list = kind === 'weapon' ? weapons : powerUps;
  if (!list.includes(id)) list.push(id);
  hangar.ownedPlans = { weapons, powerUps };
}

/**
 * The salvage weight of a price in minerals, used to rank two unlocks.
 *
 * @param price — the entry's price.
 * @returns `minerals + cores × CORE_MINERAL_EQUIVALENT`.
 */
export function purchaseWeight(price: HangarPrice): number {
  const normalised = normalisePrice(price);
  return normalised.minerals + normalised.cores * CORE_MINERAL_EQUIVALENT;
}

/** The shortfall of `price` against the fleet's banked salvage (zeros when covered). */
function shortfallFor(hangar: HangarState, price: HangarPrice): HangarPrice {
  const normalised = normalisePrice(price);
  return {
    minerals: Math.max(0, normalised.minerals - toCount(hangar.bankedMinerals)),
    cores: Math.max(0, normalised.cores - toCount(hangar.bankedCores)),
  };
}

/**
 * Whether the fleet can buy `entry` right now, and why not when it cannot.
 *
 * Precedence is `owned` → `gated` → `prerequisite` → `unaffordable`: the most
 * fundamental reason wins, so the hangar can render one clear state per row.
 *
 * **An evolution is gated on its halves** (AH-0MX4WTJVP009TPT5 AC2/AC4): a
 * `'evolution'` entry is refused `prerequisite` until both of its halves are
 * owned at level ≥ {@link EVOLUTION_MIN_HALF_LEVEL}. That rule lives in exactly
 * one pure function, {@link evolutionEligibility}, which the hangar row model
 * and the bot decision both read — no scene derives a second copy. The gate is
 * checked **before** affordability so a player who is also short of salvage is
 * told what actually unlocks the row.
 *
 * **Plan-eligible kinds are bought as plans** (parent AH-0MX6S3ZQ1009CRMS
 * AC2). A weapon or level-bearing power-up is refused `owned` when its
 * **plan** is owned — not merely when its built kind is in the owned set — so
 * a second plan purchase is refused even when the first plan's build was
 * spent in a sortie. Re-fitting a spent build is the separate per-sortie equip
 * action, never a second plan purchase (child AH-0MX7OU0OA002NAGQ). Hulls,
 * modifiers and consumable power-ups keep the built-kind ownership rule (A6).
 *
 * @param hangar — the persistent hangar (read only).
 * @param entry — the catalogue entry to buy.
 * @param context — the ring the fleet has reached (ring gating).
 * @param minHalfLevel — the evolution gate override (tests); defaults to
 *   {@link EVOLUTION_MIN_HALF_LEVEL}.
 * @returns the check, including the exact shortfall when unaffordable and the
 *   unmet prerequisites when a gated evolution is refused.
 */
export function canBuy(
  hangar: HangarState,
  entry: HangarEntry,
  context: HangarPurchaseContext,
  minHalfLevel: number = EVOLUTION_MIN_HALF_LEVEL,
): PurchaseCheck {
  const owned = isPlanEligibleKind(entry.id)
    ? ownsPlan(hangar, entry.id)
    : ownsEntry(hangar, entry);
  if (owned) {
    return {
      ok: false,
      reason: 'owned',
      shortfall: ZERO_PRICE,
      prerequisites: [],
    };
  }
  if (toCount(context.ringIndex) < toCount(entry.minRing)) {
    return {
      ok: false,
      reason: 'gated',
      shortfall: ZERO_PRICE,
      prerequisites: [],
    };
  }
  if (entry.kind === 'evolution') {
    const unmet = evolutionPrerequisites(hangar, entry, minHalfLevel);
    if (unmet.length > 0) {
      return {
        ok: false,
        reason: 'prerequisite',
        shortfall: ZERO_PRICE,
        prerequisites: unmet,
      };
    }
  }
  const shortfall = shortfallFor(hangar, entry.price);
  if (shortfall.minerals > 0 || shortfall.cores > 0) {
    return {
      ok: false,
      reason: 'unaffordable',
      shortfall,
      prerequisites: [],
    };
  }
  return {
    ok: true,
    reason: null,
    shortfall: ZERO_PRICE,
    prerequisites: [],
  };
}

/**
 * The **one** pure evolution-eligibility predicate (AH-0MX4WTJVP009TPT5 AC4).
 *
 * An evolution may be bought only when **both** of its halves are owned and
 * each half's permanent level is at least `minHalfLevel`. Ownership is the
 * economy's own plan-ownership rule ({@link ownsPlan}), which unions the built
 * kind, the bought plan and a persisted level row — the same
 * "can the fleet field this half?" question the loadout asks, so a half spent
 * by a sortie still counts (its plan outlives the build).
 *
 * The pairing is read from {@link WEAPON_PAIRINGS} — the **one** pairing table
 * (AC7) — never from a second copy in the screen or a fixture.
 *
 * @param hangar — the persistent hangar (read only).
 * @param evolvedId — the evolution to test.
 * @param minHalfLevel — the required permanent level (defaults to
 *   {@link EVOLUTION_MIN_HALF_LEVEL}).
 * @returns the unmet prerequisites, in pairing order; empty when eligible.
 */
export function evolutionEligibility(
  hangar: HangarState,
  evolvedId: EvolvedWeaponId,
  minHalfLevel: number = EVOLUTION_MIN_HALF_LEVEL,
): EvolutionPrerequisite[] {
  const pairing = WEAPON_PAIRINGS.find(
    (candidate) => candidate.evolvedId === evolvedId,
  );
  // An unknown evolved id is a programming error; it is simply ineligible
  // rather than throwing into a rendering path.
  if (pairing === undefined) return [];
  return evolutionPrerequisitesForHalves(
    hangar,
    pairing.baseIds,
    minHalfLevel,
  );
}

/** The unmet prerequisites for each half of a pairing, in pairing order. */
function evolutionPrerequisitesForHalves(
  hangar: HangarState,
  baseIds: readonly [WeaponId, WeaponId],
  minHalfLevel: number,
): EvolutionPrerequisite[] {
  const required = Math.max(1, toCount(minHalfLevel));
  const levels = hangarPermanentLevels(hangar);
  const unmet: EvolutionPrerequisite[] = [];
  for (const id of baseIds) {
    const owned = ownsPlan(hangar, id);
    const level = currentUpgradeLevel(levels, id);
    if (!owned || level < required) {
      unmet.push({ id, requiredLevel: required, owned });
    }
  }
  return unmet;
}

/** The unmet prerequisites of one evolution catalogue row (see above). */
function evolutionPrerequisites(
  hangar: HangarState,
  entry: EvolutionUnlockDefinition,
  minHalfLevel: number,
): EvolutionPrerequisite[] {
  return evolutionPrerequisitesForHalves(hangar, entry.baseIds, minHalfLevel);
}

/**
 * Options for {@link buy}.
 *
 * The default behaviour is the documented A5/A6 rule: **buying only grants
 * ownership** — equipping the hull/loadout stays the deployment selector's job
 * — so a purchase can never silently change what another caller deploys with.
 * The hangar screen opts in (parent AH-0MWL5PAP2001XYYF, producer Q1 = C
 * refined: "when an upgrade is purchased it is automatically enabled"), which
 * supersedes A5/A6 **for that screen only**.
 */
export interface BuyOptions {
  /**
   * Equip a successful purchase as part of buying.
   *
   * A hull sets `activeHull`, a starting weapon joins
   * `activeLoadout.startingWeapons` and a modifier joins
   * `activeLoadout.modifiers`, each deduplicated. A refused purchase changes
   * nothing, so an opt-in caller can never equip an entry it did not buy.
   * Default `false` — every caller that does not opt in keeps A5/A6.
   */
  readonly equipOnPurchase?: boolean;
}

/**
 * Buys one catalogue entry, spending both currencies.
 *
 * Pure: the input hangar is never mutated, and a refused purchase returns a
 * copy with the balance and ownership unchanged. By default buying only grants
 * ownership — equipping stays the deployment selector's job (A5/A6), so a
 * purchase can never silently change what the player deploys with. A caller
 * that passes `{ equipOnPurchase: true }` (the hangar screen) instead arms the
 * purchase immediately (parent AH-0MWL5PAP2001XYYF): a hull becomes the active
 * hull, a weapon joins the starting weapons, a modifier joins the active
 * modifiers. Refusals change neither ownership nor the loadout either way.
 *
 * **A plan-eligible purchase is a plan purchase** (parent
 * AH-0MX6S3ZQ1009CRMS AC2): buying a weapon or level-bearing power-up spends
 * the catalogue's authored plan price (both currencies) and records permanent
 * **plan** ownership in the same hangar write as the first build, so the
 * ability and the included first unupgraded build can never land separately.
 * The first build is armed only when `equipOnPurchase` is set — the hangar
 * screen's plan purchase does exactly that, with no separate 50 % equip charge.
 *
 * @param hangar — the persistent hangar (read only).
 * @param entry — the catalogue entry to buy.
 * @param context — the ring the fleet has reached (ring gating).
 * @param options — `equipOnPurchase` to arm a successful purchase (default off).
 * @returns the purchase result, including the freshly owned hangar.
 */
export function buy(
  hangar: HangarState,
  entry: HangarEntry,
  context: HangarPurchaseContext,
  options: BuyOptions = {},
): PurchaseResult {
  const check = canBuy(hangar, entry, context);
  const next = cloneHangar(hangar);
  if (!check.ok) {
    return { ok: false, reason: check.reason, spent: ZERO_PRICE, hangar: next };
  }

  const price = normalisePrice(entry.price);
  next.bankedMinerals -= price.minerals;
  next.bankedCores -= price.cores;

  const owned = ownedIds(next, entry.kind);
  if (!owned.includes(entry.id)) {
    if (entry.kind === 'power-up') {
      // The set is the canonical ownership record; assign it back so a hangar
      // that had no field gains exactly the bought id.
      next.unlockedPowerUps = [...owned, entry.id];
      // Seed the first permanent level row (level 1) in the **same** hangar
      // write, so ownership and level can never land separately and the
      // upgrade rule / deploy grant see it on the very next sortie
      // (parent AH-0MWKT12BT001106T AC4).
      const rows = next.powerUpLevels ?? [];
      if (!rows.some((row) => row.id === entry.powerUpId)) {
        next.powerUpLevels = [
          ...rows.map((row) => ({ ...row })),
          { id: entry.powerUpId, level: BASE_PERMANENT_LEVEL },
        ];
      }
    } else if (entry.kind === 'evolution') {
      // A bought evolution gets its own persisted record (an evolved id is not
      // a catalogue weapon, so it cannot ride on `unlockedWeapons`); the spend
      // and the unlock land in the same fresh hangar (AC5).
      next.unlockedEvolutions = [...owned, entry.id];
    } else {
      owned.push(entry.id);
    }
  }

  // A plan-eligible purchase is a **plan purchase**: record permanent plan
  // ownership beside the first build, in the same fresh hangar, so a sortie
  // that spends the build can never spend the plan that can rebuild it
  // (parent AH-0MX6S3ZQ1009CRMS AC2).
  if (isPlanEligibleKind(entry.id)) {
    recordPlanOwnership(next, entry.id);
  }

  if (options.equipOnPurchase === true) {
    equipPurchasedEntry(next, entry);
  }

  return { ok: true, reason: null, spent: price, hangar: next };
}

/**
 * Arms a just-purchased entry on the fresh hangar `buy` owns (mutates it).
 *
 * Deduplicates the loadout entries: a corrupt save that already lists the id
 * cannot gain a duplicate slot. The starter kit is unaffected — a fresh save
 * owns `hull-1` and no catalogue weapon, so nothing is auto-equipped and
 * equipping stays a deliberate player choice (AH-0MVZJ6V1J001DA9D).
 */
function equipPurchasedEntry(hangar: HangarState, entry: HangarEntry): void {
  switch (entry.kind) {
    case 'hull':
      hangar.activeHull = entry.id;
      return;
    case 'weapon':
      if (!hangar.activeLoadout.startingWeapons.includes(entry.id)) {
        hangar.activeLoadout.startingWeapons.push(entry.id);
      }
      return;
    case 'modifier':
      if (!hangar.activeLoadout.modifiers.includes(entry.id)) {
        hangar.activeLoadout.modifiers.push(entry.id);
      }
      return;
    case 'power-up':
      // A power-up is a permanent passive upgrade, not a flown loadout slot:
      // buying it arms nothing, it just applies on every deployment.
      return;
    case 'evolution':
      // A bought evolution arms nothing on its own: the fused weapon is
      // resolved output, live only while both halves are live in the run
      // (AH-0MX4WTJVP009TPT5). Equipping is therefore a documented no-op.
      return;
  }
}

// ── Per-sortie weapon equip rule (parent AH-0MX6S3ZQ1009CRMS AC3) ─────────
//
// Buying a **plan** is permanent; building/fitting a weapon for one sortie is
// the separate, repeatable **equip** action. It spends minerals only, at 50%
// (floored) of the plan's mineral price, because the plan already paid the
// cores and the design cost. The fitted build is a sortie cost: a win leaves
// the ship defending and a loss destroys it, so the same plan is re-fitted at
// the same price every sortie (A2/A4).

/**
 * Why an equip was refused, or `null` when it is allowed.
 *
 * `slots-full` is the paid-shop cap refusal (producer decision C,
 * AH-0MXB390SP003VGMN): a build the shared six-slot trim would discard is
 * refused rather than charged, because the plan already owns the weapon but
 * the run cannot fly it. The free `LOADOUT` toggle keeps over-selecting and
 * marks the excess `BLOCKED` instead.
 */
export type EquipRefusal =
  | 'unowned'
  | 'unaffordable'
  | 'already-fitted'
  | 'slots-full';

/** The pure equip check: the per-sortie price of fitting a weapon. */
export interface EquipCheck {
  /** Whether the weapon can be fitted right now. */
  readonly ok: boolean;
  /** The first blocking reason (`null` when `ok`). */
  readonly reason: EquipRefusal | null;
  /** The per-sortie (minerals-only) price of fitting the weapon. */
  readonly price: HangarPrice;
  /** What the fleet is missing when `reason` is `'unaffordable'`. */
  readonly shortfall: HangarPrice;
}

/** The pure equip result: the freshly fitted hangar, or the refusal. */
export interface EquipResult {
  /** Whether the weapon was fitted. */
  readonly ok: boolean;
  /** The first blocking reason (`null` when `ok`). */
  readonly reason: EquipRefusal | null;
  /** What was spent (zero on refusal). */
  readonly spent: HangarPrice;
  /** The hangar after the equip (a fresh object; the input is untouched). */
  readonly hangar: HangarState;
}

/**
 * The per-sortie price of building/fitting a weapon: **50% (floored)** of the
 * plan's mineral price, with **no** core component (parent
 * AH-0MX6S3ZQ1009CRMS A2). The cores were spent once, on the plan.
 *
 * The price is derived from the same authored catalogue plan price the plan
 * purchase charges — never from the shipped weapon's tuning (authoring stays
 * separate from tuning). A non-weapon entry has no equip price. There is no
 * free-weapon special case (AH-0MXBCFMZE008TDVZ): `spread` now costs its 50 %
 * share like every other weapon.
 *
 * @param entry — the catalogue entry being fitted.
 * @returns `floor(planMinerals / 2)` minerals and `0` cores.
 */
export function equipPrice(entry: HangarEntry): HangarPrice {
  if (entry.kind !== 'weapon') return ZERO_PRICE;
  const plan = normalisePrice(entry.price);
  return { minerals: Math.floor(plan.minerals / 2), cores: 0 };
}

/**
 * Whether the fleet can fit a weapon for the next sortie, and why not.
 *
 * A weapon can be fitted only when its **plan is owned** (the permanent
 * ability to build it, AC1/AC3), it is not already fitted, and the shared
 * six-slot trim would still admit it. Precedence is `unowned` →
 * `already-fitted` → `slots-full` → `unaffordable`, the most fundamental first.
 * Hulls, modifiers and power-ups are not per-sortie weapon builds, so they are
 * refused `unowned` here (A3: power-ups install free and are never charged).
 *
 * **Cap refusal (producer decision C, AH-0MXB390SP003VGMN).** A paid build
 * whose resulting weapon the shared six-slot trim would discard is refused
 * `slots-full` and spends nothing: the plan already paid for the weapon, so
 * charging 50 % minerals for a build the run immediately trims would waste
 * them. The predicate is "would **this** build weapon be admitted", not a
 * blanket "six weapons fitted": a build that displaces a power-up while still
 * being admitted is allowed. Free `LOADOUT` toggles are deliberately not
 * capped — they may over-select and render the excess `BLOCKED`.
 *
 * @param hangar — the persistent hangar (read only).
 * @param entry — the catalogue entry to fit.
 * @param _context — the purchase context (parity with `buy`; ring gating
 *   already applied at plan purchase).
 * @returns the check, including the exact shortfall when unaffordable.
 */
export function canEquipWeapon(
  hangar: HangarState,
  entry: HangarEntry,
  _context: HangarPurchaseContext,
): EquipCheck {
  if (entry.kind !== 'weapon' || !ownsPlan(hangar, entry.id)) {
    return {
      ok: false,
      reason: 'unowned',
      price: ZERO_PRICE,
      shortfall: ZERO_PRICE,
    };
  }
  if (hangar.activeLoadout.startingWeapons.includes(entry.id)) {
    return {
      ok: false,
      reason: 'already-fitted',
      price: ZERO_PRICE,
      shortfall: ZERO_PRICE,
    };
  }
  if (!wouldAdmitEquippedWeapon(hangar, entry)) {
    return {
      ok: false,
      reason: 'slots-full',
      price: ZERO_PRICE,
      shortfall: ZERO_PRICE,
    };
  }
  const price = equipPrice(entry);
  const shortfall = shortfallFor(hangar, price);
  if (shortfall.minerals > 0 || shortfall.cores > 0) {
    return { ok: false, reason: 'unaffordable', price, shortfall };
  }
  return { ok: true, reason: null, price, shortfall: ZERO_PRICE };
}

/**
 * Whether fitting `entry` would still be admitted by the shared six-slot trim
 * (producer decision C, AH-0MXB390SP003VGMN).
 *
 * The proposed list mirrors the deployment's grant order — the resolved
 * starting weapons, then the new weapon, then the selected power-ups — and is
 * trimmed by the **one** shared predicate (`capDropIdsToSlotPool`, which
 * `admittedDeploymentDropIds` wraps). So a build that merely displaces a
 * power-up while still being admitted succeeds, while a build appended past
 * the cap is refused. No scene-local cap arithmetic and no second constant.
 *
 * @param hangar — the persistent hangar (read only).
 * @param entry — the weapon entry being fitted.
 * @returns true when the trimmed list still contains the fitted weapon id.
 */
function wouldAdmitEquippedWeapon(hangar: HangarState, entry: HangarEntry): boolean {
  const loadout = resolveActiveLoadout(hangar);
  const admitted = capDropIdsToSlotPool([
    ...loadout.startingWeapons,
    entry.id,
    ...(loadout.powerUps ?? []),
  ]);
  return admitted.includes(entry.id);
}

/**
 * Builds and fits a weapon for the next sortie, spending its per-sortie price.
 *
 * Pure and total: the input hangar is never mutated, a refused equip spends
 * nothing and changes no loadout, and the plan (and its level) is never
 * touched — only the built weapon joins the owned set and the sortie loadout.
 * A win or loss later spends the build through {@link consumeDeployedShip},
 * after which the surviving plan can be fitted again at the same price.
 *
 * @param hangar — the persistent hangar (read only).
 * @param entry — the weapon entry to fit.
 * @param context — the purchase context (parity with {@link buy}).
 * @returns the equip result, including the freshly fitted hangar.
 */
export function equipWeapon(
  hangar: HangarState,
  entry: HangarEntry,
  context: HangarPurchaseContext,
): EquipResult {
  const check = canEquipWeapon(hangar, entry, context);
  const next = cloneHangar(hangar);
  if (!check.ok) {
    return { ok: false, reason: check.reason, spent: ZERO_PRICE, hangar: next };
  }
  const price = normalisePrice(check.price);
  next.bankedMinerals -= price.minerals;
  next.bankedCores -= price.cores;
  // Remember what this build cost so unequipping can refund exactly that and
  // never more (parent AH-0MXB0G6V4002V0Z4 AC4). A free build records nothing.
  setPaidBuild(next, entry.id, price.minerals);
  if (!next.unlockedWeapons.includes(entry.id)) {
    next.unlockedWeapons.push(entry.id);
  }
  if (!next.activeLoadout.startingWeapons.includes(entry.id)) {
    next.activeLoadout.startingWeapons.push(entry.id);
  }
  return { ok: true, reason: null, spent: price, hangar: next };
}

/**
 * Scraps a fitted weapon's build, crediting exactly the price paid for it.
 *
 * Unequipping is a **scrap**: the build is removed from both the sortie
 * loadout and `unlockedWeapons`, and the minerals the player actually paid for
 * that build are returned (parent AH-0MXB0G6V4002V0Z4 AC4). The refund is the
 * recorded `equipPrice`-derived build cost — **50 % (`equipPrice`) for an
 * explicitly built weapon and `0` for a starter, plan-included or hex-granted
 * build** — so an equip→unequip round trip never returns more than it cost (no
 * money printing). The permanent plan and every bought level row are never
 * touched; only the build is scrapped, so the weapon reappears in `BUILD` at
 * its rebuild price. A legacy war's resolved starter weapon is never scrapped:
 * only its loadout slot is removed and it refunds `0`.
 *
 * Pure and total: the input hangar is never mutated, only the matching kind is
 * touched, an unknown/blank id is a no-op, and the paid-build row is dropped
 * with the build so a later free re-acquire can never refund it again.
 *
 * @param hangar — the persistent hangar (read only).
 * @param id — the fitted weapon id.
 * @returns a fresh hangar with the weapon scrapped and its paid price refunded.
 */
export function unequipWeapon(hangar: HangarState, id: string): HangarState {
  const next = cloneHangar(hangar);
  const weaponId = typeof id === 'string' ? id.trim() : '';
  if (weaponId.length === 0) return next;
  next.activeLoadout.startingWeapons = next.activeLoadout.startingWeapons.filter(
    (weapon) => weapon !== weaponId,
  );
  // A legacy war's resolved starter is always owned by definition, so only its
  // loadout slot is removed; every other fitted build is scrapped with the
  // fitting.
  if (weaponId !== resolveStarterWeaponId(hangar)) {
    next.unlockedWeapons = next.unlockedWeapons.filter(
      (weapon) => weapon !== weaponId,
    );
    // Credit exactly what this build cost (0 when it was free) and drop the
    // paid-build row so the same price can never be refunded twice.
    next.bankedMinerals += paidBuildMinerals(hangar, weaponId);
    setPaidBuild(next, weaponId, 0);
  }
  return next;
}

// ── Permanent upgrade rule (parent AH-0MWHW4ALS0039JFU) ──────────────────
//
// Beside `canBuy`/`buy` (binary ownership), this branch spends the same two
// currencies to raise the **permanent** level of an owned level-bearing weapon
// or power-up by exactly one. It is pure and total like the purchase rules: it
// never mutates its inputs, returns a fresh hangar and a fresh level snapshot
// on success *and* refusal, and refuses each failure class with a distinct
// reason (`unknown` → `non-upgradeable` → `unowned` → `capped` →
// `unaffordable`, the most fundamental first, mirroring `canBuy`).

/**
 * The one shared maximum permanent level for every owned level-bearing kind —
 * the ceiling `costToUpgrade`/`buyUpgrade` refuse at, and the number the
 * run-path upgrade offer also reads (producer Q1 = (a): ONE authored number,
 * no parallel copy, parent AH-0MWHW4ALS0039JFU).
 *
 * A kind at this level is `'capped'`: there is no further level to raise, so
 * no price is offered even when the fleet could pay one. The value is a
 * balance choice (at least one purchasable step must exist, so a ceiling of
 * one would make buy-to-upgrade impossible): 5 matches the run path's own
 * per-kind caps (magnet/mineral-scoop stacks, lives).
 *
 * The ladder starts at {@link BASE_PERMANENT_LEVEL} (the run's own base level
 * `1`), so every priced step raises the deployed level by exactly one and
 * `MAX_PERMANENT_LEVEL - BASE_PERMANENT_LEVEL` purchases reach the cap
 * (AH-0MWKV6F26008X1T3: before, the first purchase recorded the inert base).
 *
 * The ceiling applies to **level-bearing kinds only** (producer Q2 = (a)): a
 * consumable (a charge pool) and the field-pickup-only kind have no permanent
 * level to raise, so {@link costToUpgrade} refuses them as `non-upgradeable`
 * and no level row is ever stored for them.
 *
 * This is the **purchase** ceiling only (AH-0MXWT7FDM000Q2DH, two-ceiling
 * model): pricing, the `capped` refusal and the hangar ladder all read it, and
 * it stays the single authored purchase number. The **storage** ceiling for a
 * level row is the campaign {@link MAX_LEVEL} — the hex-grant repeat rule is
 * the one writer that may raise a level above this ladder, and
 * {@link normalisePermanentLevels} persists those rows up to `MAX_LEVEL`.
 */
export const MAX_PERMANENT_LEVEL = 5;

/**
 * The level every owned kind is at **before** any purchase — the run path's
 * own base level of a first collection. A kind with no persisted row deploys
 * and captures at this level, so the price curve and the row display both
 * floor their basis here: a priced step must move the level *above* the base
 * or the player would pay for a step that changes nothing in the run
 * (AH-0MWKV6F26008X1T3).
 */
const BASE_PERMANENT_LEVEL = 1;

/** Why an upgrade was refused, or `null` when it is allowed. */
export type UpgradeRefusal =
  | 'unknown'
  | 'non-upgradeable'
  | 'unowned'
  | 'capped'
  | 'unaffordable';

/**
 * The fleet's current permanent levels — the run path's own row vocabulary
 * (`Player.getWeaponLevels()` / `Player.getPowerUpLevels()`), passed in as an
 * input: the pure economy never reads the run-path stores (type-only seam,
 * same as the `DefenderUpgradeSnapshot`).
 */
export interface PermanentUpgradeLevels {
  /** Permanent weapon levels (rows of `{ id, level }`). */
  readonly weapons: ReadonlyArray<{
    readonly id: WeaponId;
    readonly level: number;
  }>;
  /** Permanent power-up levels (rows of `{ id, level }`). */
  readonly powerUps: ReadonlyArray<{
    readonly id: PowerUpId;
    readonly level: number;
  }>;
}

/** The pure upgrade check: the deterministic price of the next level. */
export interface UpgradeCheck {
  /** Whether the fleet can buy the next level right now. */
  readonly ok: boolean;
  /** The first blocking reason (`null` when `ok`). */
  readonly reason: UpgradeRefusal | null;
  /** The deterministic minerals-only price of the next level. */
  readonly price: HangarPrice;
  /** What the fleet is missing when `reason` is `'unaffordable'`. */
  readonly shortfall: HangarPrice;
}

/** The pure upgrade result: the raised level on a fresh hangar, or the refusal. */
export interface UpgradeResult {
  /** Whether the upgrade happened. */
  readonly ok: boolean;
  /** The first blocking reason (`null` when `ok`). */
  readonly reason: UpgradeRefusal | null;
  /** What was spent (zero on refusal). */
  readonly spent: HangarPrice;
  /** The hangar after the upgrade (a fresh object; the input is untouched). */
  readonly hangar: HangarState;
  /** The level snapshot after the upgrade (a fresh object; the input is untouched). */
  readonly levels: PermanentUpgradeLevels;
}

/** `'weapon'`, `'power-up'`, or `null` when `id` is neither shipped kind. */
function upgradeKind(id: string): 'weapon' | 'power-up' | null {
  if (Object.prototype.hasOwnProperty.call(WEAPON_CATALOGUE, id)) return 'weapon';
  if (Object.prototype.hasOwnProperty.call(POWER_UP_CATALOGUE, id)) return 'power-up';
  return null;
}

/**
 * Whether a power-up kind carries **no permanent level to raise** (producer
 * Q2 = (a): level-bearing permanent kinds only): a consumable (charge pool,
 * never a persisted upgradeable level) or the field-pickup-only kind.
 */
function isNonUpgradeablePowerUp(id: string): boolean {
  const entry = POWER_UP_CATALOGUE[id as PowerUpId];
  // Total: an id the shipped catalogue does not know is not a *non*-upgradeable
  // power-up; the `upgradeKind` guard is what refuses it elsewhere.
  if (entry === undefined) return false;
  return entry.consumable === true || entry.fieldPickupOnly === true;
}

/**
 * Whether the fleet owns a level-bearing kind's **plan** — the permanent ability
 * to build it (parent AH-0MX6S3ZQ1009CRMS AC4).
 *
 * Upgrades are admitted from plan ownership, not from a currently-built weapon:
 * a build is spent by every sortie, but the plan (and its bought level) is
 * permanent, so an owned plan whose build was consumed is still upgradable and
 * can be re-fitted later. {@link ownsPlan} is the one predicate that encodes
 * this (explicit plan record ∪ owned set ∪ level row).
 */
function ownsUpgradeableKind(
  hangar: HangarState,
  levels: PermanentUpgradeLevels,
  kind: 'weapon' | 'power-up',
  id: string,
): boolean {
  if (ownsPlan(hangar, id)) return true;
  // A level snapshot row also implies the plan was bought, even when it has not
  // been written back onto the hangar yet — the same row-implies-ownership rule
  // the store's migration applies, so no stored row is orphaned.
  const rows = kind === 'weapon' ? levels.weapons : levels.powerUps;
  return rows.some((row) => row.id === id);
}

/** The current permanent level of a kind from its own row vocabulary (0 when absent/corrupt). */
function currentPermanentLevel(
  levels: PermanentUpgradeLevels,
  kind: 'weapon' | 'power-up',
  id: string,
): number {
  const rows = kind === 'weapon' ? levels.weapons : levels.powerUps;
  const row = rows.find((candidate) => candidate.id === id);
  return row === undefined ? 0 : toCount(row.level);
}

/**
 * The pricing/raising basis of a stored level: the persisted row floored at
 * {@link BASE_PERMANENT_LEVEL}, so a kind with no row (or a legacy `1` row
 * written before this fix) is priced and raised from the base rather than
 * from an inert level.
 *
 * One helper serves both the price rule ({@link costToUpgrade}) and the
 * display reader ({@link currentUpgradeLevel}) — there is no second copy of
 * the basis.
 */
function upgradeLevelBasis(storedLevel: number): number {
  return Math.max(toCount(storedLevel), BASE_PERMANENT_LEVEL);
}

/**
 * The fleet's current permanent level of a kind, in the price curve's own
 * basis — the number {@link costToUpgrade} prices the next level from.
 *
 * A kind the fleet has not bought a level for reads as the **base level
 * {@link BASE_PERMANENT_LEVEL}** (the level the deployment already grants an
 * unupgraded kind), never `0`: the first purchase therefore prices and
 * records the first *effective* step (`1 → 2`), not an inert one
 * (AH-0MWKV6F26008X1T3). Exposed so a presentation surface (the hangar
 * screen's owned row) can show the level the rule prices from without
 * re-deriving it — there is no second copy of the lookup.
 *
 * @param levels — the fleet's permanent levels (read only).
 * @param id — the kind to read (a shipped weapon or power-up id).
 * @returns the current permanent level in the pricing basis (`0` only when the
 * id is neither shipped kind).
 */
export function currentUpgradeLevel(
  levels: PermanentUpgradeLevels,
  id: string,
): number {
  const kind = upgradeKind(id);
  if (kind === null) return 0;
  return upgradeLevelBasis(currentPermanentLevel(levels, kind, id));
}

/** A detached copy of a level snapshot, so no rule can mutate its caller's rows. */
function cloneLevels(levels: PermanentUpgradeLevels): PermanentUpgradeLevels {
  return {
    weapons: levels.weapons.map((row) => ({ ...row })),
    powerUps: levels.powerUps.map((row) => ({ ...row })),
  };
}

/**
 * The hangar's level-snapshot-shape parameter for the shared upgrade module:
 * `PermanentUpgradeLevels` rows are cloned and a purchase writes the verdict's
 * raised level (`max(stored, base) + 1`, so the first purchase records the base
 * plus one and every bought row is a level the run actually flies —
 * AH-0MWKV6F26008X1T3).
 */
const HANGAR_LEVELS_ADAPTER: UpgradeSnapshotAdapter<PermanentUpgradeLevels> = {
  clone: cloneLevels,
  setLevel(levels, kind, id, level) {
    if (kind === 'weapon') {
      const rows = levels.weapons.some((row) => row.id === id)
        ? levels.weapons.map((row) => (row.id === id ? { ...row, level } : row))
        : [...levels.weapons, { id: id as WeaponId, level }];
      return { ...levels, weapons: rows };
    }
    const rows = levels.powerUps.some((row) => row.id === id)
      ? levels.powerUps.map((row) => (row.id === id ? { ...row, level } : row))
      : [...levels.powerUps, { id: id as PowerUpId, level }];
    return { ...levels, powerUps: rows };
  },
};

/**
 * The hangar's stack-specific upgrade eligibility parameter for the shared
 * upgrade module: the kind/ownership rules (`unknown` → `non-upgradeable` →
 * `unowned`) with the effective current level for an upgradeable kind.
 */
function hangarUpgradeEligibility(
  hangar: HangarState,
  id: string,
  levels: PermanentUpgradeLevels,
): { eligibility: UpgradeEligibility; kind: 'weapon' | 'power-up' | null } {
  const kind = upgradeKind(id);
  if (kind === null) {
    return { eligibility: { kind: 'refuse', reason: 'unknown' }, kind: null };
  }
  if (kind === 'power-up' && isNonUpgradeablePowerUp(id)) {
    return {
      eligibility: { kind: 'refuse', reason: 'non-upgradeable' },
      kind,
    };
  }
  if (!ownsUpgradeableKind(hangar, levels, kind, id)) {
    return { eligibility: { kind: 'refuse', reason: 'unowned' }, kind };
  }
  return {
    eligibility: {
      kind: 'upgrade',
      // The one pricing-basis reader the hangar screen also displays: a kind
      // with no bought row is priced from the base the run already flies.
      currentLevel: currentUpgradeLevel(levels, id),
    },
    kind,
  };
}

/** The shared wallet view over the hangar's two banked currencies. */
function hangarWallet(hangar: HangarState): UpgradeWallet {
  return {
    bankedMinerals: hangar.bankedMinerals,
    bankedCores: hangar.bankedCores,
  };
}

/**
 * Evaluates the shared upgrade rule with the hangar parameters: the stack's
 * eligibility (ownership/kind rules), the shared price curve, the shared
 * permanent-level ceiling and the fleet's banked salvage.
 */
function evaluateHangarUpgrade(
  hangar: HangarState,
  id: string,
  levels: PermanentUpgradeLevels,
): { verdict: UpgradeVerdict; kind: 'weapon' | 'power-up' | null } {
  const { eligibility, kind } = hangarUpgradeEligibility(hangar, id, levels);
  const verdict = evaluateUpgrade({
    eligibility,
    priceSource: { kind: 'shared-curve' },
    maxLevel: MAX_PERMANENT_LEVEL,
    wallet: hangarWallet(hangar),
  });
  return { verdict, kind };
}

/**
 * Narrows a shared refusal reason to the hangar's refusal vocabulary. The
 * hangar eligibility and shared rule only produce the hangar subset
 * (`not-sendable`, `gated`, `slot-full` and `already-equipped` are bot-only).
 */
function hangarRefusalReason(
  reason: UpgradeRefusalReason | null,
): UpgradeRefusal | null {
  return reason as UpgradeRefusal | null;
}

/**
 * The deterministic price of the **next** permanent level of an owned
 * level-bearing kind, and why the fleet cannot buy it when it cannot.
 *
 * The decision delegates to the one shared parameterised rule
 * (`evaluateUpgrade` in `./upgradeShared`): this function supplies only the
 * hangar's eligibility parameter (kind/ownership rules) and projects the shared
 * verdict. It shares the purchase branch's two-currency `HangarPrice` and
 * `HangarPurchaseContext` conventions (the price type carries both fields, but
 * an upgrade's core component is always `0`): ownership is per kind
 * (`unlockedWeapons` for a weapon; `unlockedPowerUps` — with a persisted level
 * row also implying ownership — for a power-up) and the refusal vocabulary
 * reflects the level model —
 * `unknown` → `non-upgradeable` → `unowned` → `capped` → `unaffordable`. Ring
 * gating already applied at purchase, so the ring context is carried for
 * signature parity and future growth, never read here.
 *
 * @param hangar — the persistent hangar (read only).
 * @param id — the owned kind to upgrade (a shipped weapon or power-up id).
 * @param levels — the fleet's current permanent levels (read only).
 * @param context — the purchase context (parity with {@link canBuy}).
 * @returns the check, including the exact shortfall when unaffordable.
 */
export function costToUpgrade(
  hangar: HangarState,
  id: string,
  levels: PermanentUpgradeLevels,
  _context: HangarPurchaseContext,
): UpgradeCheck {
  const { verdict } = evaluateHangarUpgrade(hangar, id, levels);
  return {
    ok: verdict.ok,
    reason: hangarRefusalReason(verdict.reason),
    price: verdict.price,
    shortfall: verdict.shortfall,
  };
}

/**
 * Options for {@link buyUpgrade}.
 *
 * The default keeps the A5/A6 rule: a permanent upgrade only raises the level
 * (and spends the price), so equipping stays the deployment selector's job.
 * The hangar screen opts in (`{ equipOnUpgrade: true }`) to mirror the
 * `equipOnPurchase` auto-fit on plan purchase (AH-0MXTN19QE0043XF4).
 */
export interface UpgradeOptions {
  /**
   * Auto-fit an upgraded **weapon** into the active starting-weapon loadout.
   *
   * When the weapon is not already fitted and the shared six-slot trim would
   * admit it, it joins `activeLoadout.startingWeapons` and `unlockedWeapons`
   * as a free plan-included build (no 50 % equip charge). When the trim would
   * discard it, the auto-fit is skipped and the upgrade still succeeds; the
   * loadout is left untouched. Power-up upgrades arm nothing, mirroring
   * `equipPurchasedEntry`. Default `false` — callers that do not opt in keep
   * the level-only rule.
   */
  readonly equipOnUpgrade?: boolean;
}

/**
 * Buys the next permanent level of an owned level-bearing kind, spending the
 * reported **minerals-only** price (cores are untouched) and raising the
 * level by **exactly one**.
 *
 * Pure: the input hangar and level snapshot are never mutated — success and
 * refusal both return a fresh hangar and a fresh level snapshot — and a
 * refused upgrade spends nothing. By default the rule only raises a level;
 * persisting and granting it onto a run stay the store/deploy path's job, so
 * an upgrade can never silently change what the player deploys with. A caller
 * that passes `{ equipOnUpgrade: true }` (the hangar screen) also auto-fits an
 * upgraded weapon exactly as a plan purchase auto-fits it
 * (AH-0MXTN19QE0043XF4), subject to the shared six-slot trim.
 *
 * The purchase application delegates to the shared upgrade module's
 * {@link applyUpgrade} through the hangar's snapshot adapter; only the
 * hangar-shaped result projection happens here.
 *
 * @param hangar — the persistent hangar (read only).
 * @param id — the owned kind to upgrade.
 * @param levels — the fleet's current permanent levels (read only).
 * @param context — the purchase context (parity with {@link buy}).
 * @param options — `equipOnUpgrade` to auto-fit an upgraded weapon (default off).
 * @returns the upgrade result, including the raised level snapshot.
 */
export function buyUpgrade(
  hangar: HangarState,
  id: string,
  levels: PermanentUpgradeLevels,
  _context: HangarPurchaseContext,
  options: UpgradeOptions = {},
): UpgradeResult {
  const { verdict, kind } = evaluateHangarUpgrade(hangar, id, levels);
  const nextHangar = cloneHangar(hangar);
  const applied = applyUpgrade({
    verdict,
    id,
    // A refused verdict never reaches `setLevel`, so an unknown kind can pass
    // any vocabulary value; every `ok` verdict has a concrete hangar kind.
    kind: kind ?? 'weapon',
    wallet: hangarWallet(hangar),
    snapshot: levels,
    adapter: HANGAR_LEVELS_ADAPTER,
  });
  nextHangar.bankedMinerals = applied.wallet.bankedMinerals;
  nextHangar.bankedCores = applied.wallet.bankedCores;
  if (applied.ok && options.equipOnUpgrade === true && kind === 'weapon') {
    equipUpgradedWeapon(nextHangar, id);
  }
  return {
    ok: applied.ok,
    reason: hangarRefusalReason(applied.reason),
    spent: applied.spent,
    hangar: nextHangar,
    levels: applied.snapshot,
  };
}

/**
 * Auto-fits an upgraded weapon on the fresh hangar `buyUpgrade` owns (mutates
 * it), mirroring {@link equipPurchasedEntry} for plan purchases
 * (AH-0MXTN19QE0043XF4).
 *
 * A weapon already listed in `activeLoadout.startingWeapons` is left alone (no
 * duplicate slot). Otherwise the shared six-slot trim decides admission
 * through {@link wouldAdmitEquippedWeapon} — the same predicate a paid equip
 * uses — and a trimmed weapon is simply not fitted: the upgrade itself already
 * succeeded. A fitted weapon joins `unlockedWeapons` as a free plan-included
 * build (nothing recorded in `paidBuilds`, so scrapping it refunds 0).
 */
function equipUpgradedWeapon(hangar: HangarState, id: string): void {
  if (hangar.activeLoadout.startingWeapons.includes(id)) return;
  const entry = findHangarEntry(id);
  if (entry === null || entry.kind !== 'weapon') return;
  if (!wouldAdmitEquippedWeapon(hangar, entry)) return;
  hangar.activeLoadout.startingWeapons.push(id);
  if (!hangar.unlockedWeapons.includes(id)) {
    hangar.unlockedWeapons.push(id);
  }
}

/**
 * A level snapshot whose ids and levels may still be **raw** (unvalidated)
 * input — the persisted/replay boundary (the store's parser and the
 * deployment's launch-data reader) normalises through
 * {@link normalisePermanentLevels} rather than trusting stored bytes.
 *
 * Typed {@link PermanentUpgradeLevels} is structurally assignable, so an
 * already-clean snapshot passes straight through.
 */
export interface RawPermanentLevels {
  /** Permanent weapon level rows (`{ id, level }`), possibly unvalidated. */
  readonly weapons?: ReadonlyArray<{
    readonly id: unknown;
    readonly level: unknown;
  }>;
  /** Permanent power-up level rows (`{ id, level }`), possibly unvalidated. */
  readonly powerUps?: ReadonlyArray<{
    readonly id: unknown;
    readonly level: unknown;
  }>;
}

/** Whether `id` is a level-bearing **weapon** (every shipped weapon is). */
function isUpgradeableWeaponId(id: string): boolean {
  return upgradeKind(id) === 'weapon';
}

/**
 * Whether `id` is a level-bearing **power-up**: a shipped power-up that is
 * neither a consumable (a charge pool, never a level) nor the
 * field-pickup-only kind (producer Q2 = (a), AC5).
 */
function isUpgradeablePowerUpId(id: string): boolean {
  return upgradeKind(id) === 'power-up' && !isNonUpgradeablePowerUp(id);
}

/**
 * The clean rows for one kind: usable, level-bearing ids only, each level
 * clamped to the **storage** bound `[1, MAX_LEVEL]` (the campaign cap — the
 * hex-grant repeat rule may raise a level above the purchase ladder
 * `MAX_PERMANENT_LEVEL`, AH-0MXWT7FDM000Q2DH), duplicates collapsed to the
 * **highest** stored level (a corrupt duplicate never loses bought progress).
 * Order is the first-seen order, so a save round-trips its row order unchanged.
 */
function normaliseLevelRows<TId extends string>(
  rows: RawPermanentLevels['weapons'],
  accepts: (id: string) => boolean,
): Array<{ id: TId; level: number }> {
  const levels = new Map<string, number>();
  for (const row of rows ?? []) {
    if (typeof row?.id !== 'string') continue;
    const id = row.id.trim();
    if (id === '' || !accepts(id)) continue;
    const level = Math.min(toCount(row.level), MAX_LEVEL);
    if (level < 1) continue;
    levels.set(id, Math.max(levels.get(id) ?? 0, level));
  }
  return [...levels].map(([id, level]) => ({ id: id as TId, level }));
}

/**
 * The clean permanent-level snapshot of raw input: level-bearing kinds only,
 * levels clamped to the **storage** bound {@link MAX_LEVEL} (the campaign cap;
 * the purchase ladder {@link MAX_PERMANENT_LEVEL} stays below it — a
 * grant-raised row persists, AH-0MXWT7FDM000Q2DH), every unusable /
 * consumable / field-pickup row dropped.
 *
 * This is the **one** normaliser both persistence boundaries use (the versioned
 * store's parser and the deployment's launch-data reader), so a stored,
 * injected or hand-built hangar can never expose a level the economy would
 * refuse to raise (AC5: consumables and the field-pickup-only kind are never
 * persisted as upgradeable levels). The bound is the corruption guard: a
 * stored or hand-built row above `MAX_LEVEL` — a value no legitimate writer
 * can produce, since the grant repeat rule caps there — clamps down to it.
 *
 * @param levels — raw (or already clean) weapon/power-up level rows.
 * @returns fresh, typed rows; the input is never mutated.
 */
export function normalisePermanentLevels(
  levels: RawPermanentLevels,
): PermanentUpgradeLevels {
  return {
    weapons: normaliseLevelRows<WeaponId>(levels.weapons, isUpgradeableWeaponId),
    powerUps: normaliseLevelRows<PowerUpId>(
      levels.powerUps,
      isUpgradeablePowerUpId,
    ),
  };
}

/**
 * The fleet's persisted permanent levels, in the run path's own row vocabulary
 * (parent AH-0MWHW4ALS0039JFU AC2).
 *
 * This is the bridge the upgrade rule, the deploy-time grant and the hangar
 * screen share: they read the hangar's bought levels through it instead of
 * reaching into the payload shape, and it normalises on read so a corrupt or
 * hand-built hangar can never surface a non-upgradeable or out-of-range row.
 *
 * @param hangar — the persistent hangar (read only).
 * @returns the clean permanent levels (empty snapshots when none were bought).
 */
export function hangarPermanentLevels(hangar: HangarState): PermanentUpgradeLevels {
  return normalisePermanentLevels({
    weapons: hangar.weaponLevels ?? [],
    powerUps: hangar.powerUpLevels ?? [],
  });
}

/**
 * The fleet's **installable** power-ups: every owned, level-bearing power-up
 * (shipped catalogue) with its permanent level (base `1` when no row was
 * bought).
 *
 * This is the one source the deployment (`buildHangarDeployment`), the hangar
 * screen's selector and the boss-aware auto-loadout selector read, so "which
 * power-ups can a deployment install, and at what level" is answered once:
 *
 * - a persisted `powerUpLevels` row is included (a row implies ownership, so
 *   no stored row is orphaned) in its own row order;
 * - an id in `unlockedPowerUps` with no row is appended at the base level;
 * - consumables (charge pools) and the field-pickup-only kind are excluded —
 *   they carry no permanent level to install (producer Q2 = (a), AC5).
 *
 * The **shipped** `POWER_UP_CATALOGUE` is the level-bearing authority, exactly
 * as it was for the pre-selection deployment (which granted every
 * `hangar.powerUpLevels` row). A power-up the fleet owns through a hex grant
 * (not sold in the hangar catalogue) is therefore still installable; the hangar
 * catalogue only supplies the row's display name.
 *
 * @param hangar — the persistent hangar (read only).
 * @returns fresh `{ id, level }` rows in the install order.
 */
export function ownedLevelBearingPowerUpLevels(
  hangar: HangarState,
): Array<{ id: PowerUpId; level: number }> {
  const rows: Array<{ id: PowerUpId; level: number }> = [];
  const seen = new Set<string>();
  const add = (rawId: string, rawLevel: number): void => {
    const id = rawId.trim();
    if (id === '' || seen.has(id) || !isUpgradeablePowerUpId(id)) return;
    seen.add(id);
    rows.push({
      id: id as PowerUpId,
      level: Math.max(BASE_PERMANENT_LEVEL, toCount(rawLevel)),
    });
  };
  // Normalised level rows first (the purchase order, clamped by the shared
  // ceiling), then any owned-set id with no row at the base level.
  for (const row of normalisePermanentLevels({ powerUps: hangar.powerUpLevels ?? [] }).powerUps) {
    add(row.id, row.level);
  }
  for (const id of hangar.unlockedPowerUps ?? []) {
    add(id, BASE_PERMANENT_LEVEL);
  }
  return rows;
}

/**
 * Writes a permanent-level snapshot into a fresh hangar (the persistence write
 * path after {@link buyUpgrade}).
 *
 * The snapshot **replaces** the hangar's level state (it is the authority), so
 * rows of kinds no longer present in it are dropped, non-upgradeable and
 * out-of-range rows are filtered/clamped by {@link normalisePermanentLevels},
 * and the level fields are **omitted when empty** — the field-presence rule the
 * versioned store's migration relies on, so an upgrade-free hangar round-trips
 * byte-for-byte.
 *
 * @param hangar — the hangar to write into (never mutated).
 * @param levels — the level snapshot to persist.
 * @returns a fresh hangar carrying `levels`.
 */
export function withPermanentLevels(
  hangar: HangarState,
  levels: RawPermanentLevels,
): HangarState {
  const next = cloneHangar(hangar);
  const clean = normalisePermanentLevels(levels);
  delete next.weaponLevels;
  delete next.powerUpLevels;
  if (clean.weapons.length > 0) {
    next.weaponLevels = clean.weapons.map((row) => ({ ...row }));
  }
  if (clean.powerUps.length > 0) {
    next.powerUpLevels = clean.powerUps.map((row) => ({ ...row }));
  }
  return next;
}

/**
 * The hull the fleet deploys with, resolved from what it owns.
 *
 * A saved `activeHull` that is no longer owned (or unknown to the catalogue)
 * falls back to the first owned catalogue hull, and ultimately to the starter
 * hull, so a corrupt save can never deploy an unowned ship.
 */
export function resolveActiveHull(
  hangar: HangarState,
  catalogue: readonly HangarEntry[] = HANGAR_CATALOGUE,
): string {
  const ownedHulls = hangar.unlockedHulls.filter(
    (id) => findHangarEntry(id, catalogue)?.kind === 'hull',
  );
  if (ownedHulls.includes(hangar.activeHull)) return hangar.activeHull;
  return ownedHulls[0] ?? STARTER_HULL_ID;
}

/**
 * Anything {@link hangarEquipmentCap} can read a bay count from.
 *
 * Structural on purpose: a `HullDefinition`, any other catalogue entry, a
 * hand-built fixture and `null` are all valid inputs, so the resolver stays
 * total without a kind switch. The function takes the entry as `unknown` and
 * reads it through this shape, because a `HangarEntry` union carries kinds
 * with no `runStats` field at all.
 */
export interface EquipmentCapSource {
  /** The authored bay count; absent everywhere but on a hull. */
  readonly runStats?: { readonly upgradeBays?: number };
}

/**
 * The run equipment cap a hull resolves to (parent AH-0MWEUSVJ1007EXJY, slice
 * AH-0MY7ZCJ2Z003F8WT).
 *
 * One pure rule, no scene import and no storage read:
 *
 * ```
 * clamp(POWER_UP_SLOT_CAP + upgradeBays, POWER_UP_SLOT_CAP, MAX_EQUIPMENT_SLOTS)
 * ```
 *
 * `POWER_UP_SLOT_CAP` is the **base** every deployment flies and
 * `MAX_EQUIPMENT_SLOTS` the **ceiling** (base + at most two bays). An absent,
 * non-integer, negative or non-finite authored count reads as **zero** bays, so
 * a catalogue typo can never hand a run fewer slots than the base and never
 * more than the ceiling.
 *
 * @param entry — a catalogue entry (or any structural source of `runStats`).
 * @returns the resolved total slot count in `[POWER_UP_SLOT_CAP, MAX_EQUIPMENT_SLOTS]`.
 */
export function hangarEquipmentCap(entry: unknown): number {
  const source = entry as EquipmentCapSource | null | undefined;
  const authored = source?.runStats?.upgradeBays;
  // Only a positive integer authors a bay: fractional, negative and non-finite
  // values collapse to zero rather than truncating into a free slot.
  const bays =
    typeof authored === 'number'
    && Number.isSafeInteger(authored)
    && authored > 0
      ? authored
      : 0;
  return Math.min(
    Math.max(POWER_UP_SLOT_CAP + bays, POWER_UP_SLOT_CAP),
    MAX_EQUIPMENT_SLOTS,
  );
}

/** Deduplicated `ids` that are owned entries of `kind` known to the catalogue. */
function ownedEntriesOf(
  hangar: HangarState,
  ids: readonly string[],
  kind: HangarEntry['kind'],
  catalogue: readonly HangarEntry[] = HANGAR_CATALOGUE,
): string[] {
  const resolved: string[] = [];
  for (const id of ids) {
    const entry = findHangarEntry(id, catalogue);
    if (entry === null || entry.kind !== kind) continue;
    if (!ownsEntry(hangar, entry)) continue;
    if (!resolved.includes(id)) resolved.push(id);
  }
  return resolved;
}

/**
 * The loadout the fleet deploys with, resolved from what it owns.
 *
 * Only unlocked, catalogue-known entries survive. An empty starting-weapon
 * selection stays empty — owning a catalogue weapon never auto-equips it, so a
 * deployment without a selection starts with only the ship's permanent cannon
 * (AH-0MVZJ6V1J001DA9D).
 *
 * **Power-ups (tri-state).** The resolved `powerUps` is the selection the
 * deployment installs:
 *
 * - an **absent** persisted field (a pre-feature save) resolves to **every**
 *   owned level-bearing power-up, preserving today's all-owned behaviour;
 * - an explicit list resolves to exactly its owned, level-bearing ids, in the
 *   requested order (unowned, unknown and non-level-bearing ids dropped).
 *
 * @returns a fresh loadout; the input hangar is never mutated.
 */
export function resolveActiveLoadout(
  hangar: HangarState,
  catalogue: readonly HangarEntry[] = HANGAR_CATALOGUE,
): HangarLoadout {
  const ownedPowerUps = ownedLevelBearingPowerUpLevels(hangar).map(
    (row) => row.id as string,
  );
  const requested = hangar.activeLoadout.powerUps;
  const powerUps = requested === undefined
    ? ownedPowerUps
    : requested.filter(
        (id, index) =>
          ownedPowerUps.includes(id) && requested.indexOf(id) === index,
      );
  return {
    startingWeapons: ownedEntriesOf(
      hangar,
      hangar.activeLoadout.startingWeapons,
      'weapon',
      catalogue,
    ),
    modifiers: ownedEntriesOf(
      hangar,
      hangar.activeLoadout.modifiers,
      'modifier',
      catalogue,
    ),
    powerUps,
  };
}

/**
 * Equips a hull (a no-op when the fleet does not own it).
 *
 * @returns a fresh hangar; the input is never mutated.
 */
export function equipHull(hangar: HangarState, hullId: string): HangarState {
  const next = cloneHangar(hangar);
  const entry = findHangarEntry(hullId);
  if (entry !== null && entry.kind === 'hull' && ownsEntry(hangar, entry)) {
    next.activeHull = hullId;
  }
  return next;
}

/**
 * Equips a loadout, filtering it to entries the fleet owns.
 *
 * Locked or unknown ids are dropped rather than refusing the whole selection,
 * and an empty weapon selection stays empty: the player may deploy with no
 * extra weapon at all (AH-0MVZJ6V1J001DA9D).
 *
 * **Power-ups** follow the same ownership filter but keep their tri-state:
 *
 * - `loadout.powerUps === undefined` **preserves** the hangar's own raw
 *   selection (absent stays absent, a list stays that list) — so toggling a
 *   weapon or modifier can never silently materialise or discard the player's
 *   power-up choice;
 * - a provided list (including `[]`) is filtered to owned, level-bearing ids
 *   and written explicitly, so a deliberate empty selection is persisted.
 *
 * @returns a fresh hangar; the input is never mutated.
 */
export function equipLoadout(
  hangar: HangarState,
  loadout: HangarLoadout,
  catalogue: readonly HangarEntry[] = HANGAR_CATALOGUE,
): HangarState {
  const next = cloneHangar(hangar);
  const ownedPowerUpIds = ownedLevelBearingPowerUpLevels(hangar).map(
    (row) => row.id as string,
  );
  const nextLoadout: HangarLoadout = {
    startingWeapons: ownedEntriesOf(
      hangar,
      loadout.startingWeapons,
      'weapon',
      catalogue,
    ),
    modifiers: ownedEntriesOf(
      hangar,
      loadout.modifiers,
      'modifier',
      catalogue,
    ),
  };
  if (loadout.powerUps !== undefined) {
    nextLoadout.powerUps = loadout.powerUps.filter(
      (id, index) =>
        ownedPowerUpIds.includes(id) && loadout.powerUps!.indexOf(id) === index,
    );
  } else if (hangar.activeLoadout.powerUps !== undefined) {
    nextLoadout.powerUps = [...hangar.activeLoadout.powerUps];
  }
  next.activeLoadout = nextLoadout;
  return next;
}

/**
 * Spends the exact ship a deployment flew (parent AH-0MWL5PAP2001XYYF).
 *
 * A hex battle is a one-battle consumable sortie: on **win or loss** the flown
 * hull, every starting weapon and every modifier on the active loadout are
 * removed from the owned sets. A battle spends **ownership only** — the
 * consumed ids' bought permanent level rows (`weaponLevels` / `powerUpLevels`)
 * are retained, so a re-buy comes back at the level the player paid for.
 * Everything the player did **not** fly survives, and the starter kit —
 * `hull-1`, plus a legacy war's resolved starter weapon
 * (`resolveStarterWeaponId`) — is never removed, so a battle can never
 * soft-lock the fleet (AH-0MVZJ6V1J001DA9D: an empty loadout is a legal
 * deployment).
 *
 * The hangar is then reset to the starter kit — `activeHull` is the starter
 * hull and `activeLoadout` is empty — so the next deployment uses only the
 * ship's permanent cannon until the player re-purchases. Balances are
 * deliberately untouched: spending the ship is not a salvage rule, so the
 * caller's banking/win-bonus write stays the only thing that moves money.
 *
 * Pure and total: the input hangar is never mutated, unknown or already-stale
 * ids are simply absent from the owned sets and therefore ignored, a repeated
 * call on an already-consumed hangar returns the same hangar (idempotent), and
 * a corrupt save can never make it throw.
 *
 * @param hangar — the persistent hangar (read only).
 * @param ship — the resolved hull + active loadout the deployment flew.
 * @param _catalogue — the unlock tree (parity with the other economy rules;
 *   consumption is role-based, so the shipped tree is not read here).
 * @returns a fresh hangar with the flown ship spent and the starter kit active.
 */
export function consumeDeployedShip(
  hangar: HangarState,
  ship: DeployedShip,
  _catalogue: readonly HangarEntry[] = HANGAR_CATALOGUE,
): HangarState {
  const next = cloneHangar(hangar);

  // The flown hull is spent unless it is the always-owned starter hull. The
  // per-kind id sets keep a corrupt/unknown id from removing another kind's row.
  const hullIds = new Set<string>();
  const hullId = typeof ship?.hullId === 'string' ? ship.hullId.trim() : '';
  if (hullId.length > 0 && hullId !== STARTER_HULL_ID) hullIds.add(hullId);

  const weaponIds = new Set<string>();
  // A legacy war's recorded starter (resolved through `resolveStarterWeaponId`)
  // is the zero-cost floor of the fleet: it survives even when the player flew
  // it. A fresh war owns no catalogue weapon, so this is inert for one.
  const protectedStarter = resolveStarterWeaponId(hangar);
  for (const id of ship?.startingWeapons ?? []) {
    if (typeof id !== 'string') continue;
    const weaponId = id.trim();
    if (weaponId.length > 0 && weaponId !== protectedStarter) {
      weaponIds.add(weaponId);
    }
  }

  const modifierIds = new Set<string>();
  for (const id of ship?.modifiers ?? []) {
    if (typeof id !== 'string') continue;
    const modifierId = id.trim();
    if (modifierId.length > 0) modifierIds.add(modifierId);
  }

  next.unlockedHulls = next.unlockedHulls.filter((id) => !hullIds.has(id));
  next.unlockedWeapons = next.unlockedWeapons.filter((id) => !weaponIds.has(id));
  next.ownedModifiers = next.ownedModifiers.filter((id) => !modifierIds.has(id));
  // A spent build is gone, so its paid price must not linger and be refunded
  // by a later free re-acquire (a hex grant or a plan re-buy).
  for (const weaponId of weaponIds) setPaidBuild(next, weaponId, 0);

  // The bought permanent level rows are deliberately untouched: a battle spends
  // ownership, never the mineral investment, so a re-buy restores the level.

  // The next sortie starts from the starter kit (basic hull, empty loadout)
  // until the player refits.
  next.activeHull = STARTER_HULL_ID;
  next.activeLoadout = { startingWeapons: [], modifiers: [] };
  return next;
}

/**
 * The strength of the minimal fleet — the starter hull with no upgrades and no
 * equipment. {@link resolvePlayerStrength} returns this for a fresh save.
 *
 * The value is the starter hull's base defence (`2`), pinned by a test so a
 * catalogue change cannot silently rebase the frontier budget.
 */
export const MINIMUM_PLAYER_STRENGTH = 2;

/**
 * Defence contribution of one equipped starting weapon.
 *
 * The shipped weapon entries carry no defence rating, so this is `0` today;
 * it is a single documented knob so a future weapon stat can feed the player
 * strength without inventing a second vocabulary. Kept deliberately neutral so
 * the metric is honest against the current catalogue.
 */
export const STARTING_WEAPON_STRENGTH_WEIGHT = 0;

/**
 * Resolves the player's current strength from the active loadout's hangar
 * progression — the input the frontier aggression budget is sized from
 * (producer decision Q1 = a).
 *
 * The metric reuses the defence resolver's vocabulary: the active hull's
 * {@link defenderRatingFromUpgrades} rating, plus the rating of every equipped
 * `defence` modifier, plus the documented per-weapon term. Only entries the
 * fleet actually owns and the catalogue knows contribute, so a corrupt save
 * can never inflate the frontier.
 *
 * **Owned hull training** (`hull-upgrade` modifiers, AH-0MWWARIW6003F7OV) is
 * folded into the hull's authored `upgrades` **before** the one rating call:
 * the effect is permanent and read from **ownership** (`ownedModifiers`), not
 * from the equipped loadout, so a save that already holds a granted id gains
 * the training on load with no migration and it still contributes while
 * unequipped.
 *
 * @param hangar — the persistent hangar (read only).
 * @param catalogue — the unlock tree (injectable for tests); defaults to the
 *   shipped catalogue.
 * @returns a deterministic non-negative strength, at least
 *   {@link MINIMUM_PLAYER_STRENGTH}.
 */
export function resolvePlayerStrength(
  hangar: HangarState,
  catalogue: readonly HangarEntry[] = HANGAR_CATALOGUE,
): number {
  const hull = findHangarEntry(resolveActiveHull(hangar, catalogue), catalogue);
  const training = ownedHullUpgradeLevels(hangar, catalogue);
  const hullRating =
    hull !== null && hull.kind === 'hull'
      ? defenderRatingFromUpgrades(hull.baseDefence, {
          armour: hull.upgrades.armour + training.armour,
          firepower: hull.upgrades.firepower + training.firepower,
          systems: hull.upgrades.systems + training.systems,
        })
      : 0;

  const loadout = resolveActiveLoadout(hangar, catalogue);
  let modifierRating = 0;
  for (const id of loadout.modifiers) {
    const entry = findHangarEntry(id, catalogue);
    if (entry !== null && entry.kind === 'modifier' && entry.effect.kind === 'defence') {
      modifierRating += toCount(entry.effect.rating);
    }
  }

  const weaponRating =
    loadout.startingWeapons.length * toCount(STARTING_WEAPON_STRENGTH_WEIGHT);

  return Math.max(
    MINIMUM_PLAYER_STRENGTH,
    hullRating + modifierRating + weaponRating,
  );
}

/**
 * The permanent hull training the fleet **owns**, summed per stat bucket.
 *
 * Reads `hangar.ownedModifiers` rather than the equipped loadout: hull training
 * is permanent and un-equipped (AH-0MWWARIW6003F7OV), so the effect applies even
 * with an empty `activeLoadout.modifiers` and an existing save needs no
 * auto-equip write. Only catalogue-known `hull-upgrade` modifiers contribute;
 * an unknown or malformed id adds nothing.
 *
 * @param hangar — the persistent hangar (read only).
 * @param catalogue — the unlock tree (injectable for tests).
 * @returns the additional levels per {@link HullUpgrades} bucket.
 */
function ownedHullUpgradeLevels(
  hangar: HangarState,
  catalogue: readonly HangarEntry[] = HANGAR_CATALOGUE,
): HullUpgrades {
  const totals = { armour: 0, firepower: 0, systems: 0 };
  for (const id of hangar.ownedModifiers) {
    const entry = findHangarEntry(id, catalogue);
    if (
      entry !== null &&
      entry.kind === 'modifier' &&
      entry.effect.kind === 'hull-upgrade'
    ) {
      totals[entry.effect.bucket] += toCount(entry.effect.level);
    }
  }
  return totals;
}

/**
 * The cheapest unlock the fleet can buy right now — the attract bot's answer.
 *
 * "Useful" means **buyable**: not owned, past its ring gate, and affordable in
 * both currencies. Candidates are ranked by {@link purchaseWeight}; the first
 * cheapest in catalogue order wins, so the same payload always produces the
 * same suggestion and a scripted demo is reproducible.
 *
 * @param hangar — the persistent hangar (read only).
 * @param context — the ring the fleet has reached (ring gating).
 * @param catalogue — the tree to shop in (injectable for tests and fixtures).
 * @returns the cheapest buyable entry, or `null` when nothing is buyable.
 */
export function cheapestUsefulUnlock(
  hangar: HangarState,
  context: HangarPurchaseContext,
  catalogue: readonly HangarEntry[] = HANGAR_CATALOGUE,
): HangarEntry | null {
  let cheapest: HangarEntry | null = null;
  let cheapestWeight = Number.POSITIVE_INFINITY;

  for (const entry of catalogue) {
    // The attract/traversal bot keeps its pre-power-up purchase kinds (A1), so
    // its demo decisions, seeded replays and pinned unlock pace never drift.
    if (!isBotPurchaseCandidate(entry)) continue;
    if (!canBuy(hangar, entry, context).ok) continue;
    const weight = purchaseWeight(entry.price);
    if (weight < cheapestWeight) {
      cheapest = entry;
      cheapestWeight = weight;
    }
  }

  return cheapest;
}

/**
 * Derives a defender's rating from a hull's hangar upgrades.
 *
 * The single formula the ring resolver (B3) consumes: base defence plus
 * {@link DEFENDER_UPGRADE_WEIGHTS} × each upgrade level. Inputs are normalised
 * to non-negative integers, so a corrupt upgrade level cannot produce a
 * negative (unbeatable-by-nothing) rating.
 *
 * @param baseDefence — the hull's base defence rating.
 * @param upgrades — the hull's hangar upgrade levels.
 * @returns the defender rating.
 */
export function defenderRatingFromUpgrades(
  baseDefence: number,
  upgrades: HullUpgrades,
): number {
  return (
    toCount(baseDefence) +
    toCount(upgrades.armour) * DEFENDER_UPGRADE_WEIGHTS.armour +
    toCount(upgrades.firepower) * DEFENDER_UPGRADE_WEIGHTS.firepower +
    toCount(upgrades.systems) * DEFENDER_UPGRADE_WEIGHTS.systems
  );
}

/**
 * The defender rating of a hull **plus** its run's permanent-upgrade
 * contribution (parent AH-0MWH42DWQ004SAOJ).
 *
 * Delegates to {@link defenderRatingFromUpgrades} with the snapshot's summed
 * {@link defenderStatBuckets} as the upgrade levels, so there is exactly one
 * arithmetic expression and one weight source: `hullRating + 3×armour +
 * 2×firepower + 2×systems`, with the weights read from
 * {@link DEFENDER_UPGRADE_WEIGHTS} rather than restated. The total is 0-safe:
 * the reducer already collapses unusable counts, so an empty snapshot returns
 * the bare `hullRating`.
 *
 * @param hullRating — the defender's base rating from the hull's catalogue
 *   upgrades (`defenderRatingFromUpgrades` / `deriveDefenderRating`).
 * @param snapshot — the victory-moment permanent-upgrade rows.
 * @returns the combined defender rating.
 */
export function defenderRatingFromSnapshot(
  hullRating: number,
  snapshot: DefenderUpgradeSnapshot,
): number {
  return defenderRatingFromUpgrades(hullRating, defenderStatBuckets(snapshot));
}

/**
 * The map/report publishable breakdown of a defending bot's run upgrades
 * (parent AH-0MWH42DWQ004SAOJ, C6 AH-0MWH730I0011PY9).
 *
 * One exported shape for both the held-hex detail panel and the
 * between-sortie defence report, so the two surfaces can never show different
 * numbers: the buckets are the C2 reducer's output and the contribution is the
 * one rating formula evaluated at base 0 (`3×armour + 2×firepower +
 * 2×systems`), with the weights read from {@link DEFENDER_UPGRADE_WEIGHTS}
 * rather than restated. The individual totals are-normalised (corrupt rows
 * collapse to `0`), so this never throws.
 */
export interface DefenderUpgradeBreakdown {
  /** Derived armour contribution (defensive levels and charges). */
  readonly armour: number;
  /** Derived firepower contribution (permanent weapon levels). */
  readonly firepower: number;
  /** Derived systems contribution (utility levels and charges). */
  readonly systems: number;
  /** The upgrade-only rating contribution (`3×armour + 2×firepower + 2×systems`). */
  readonly ratingContribution: number;
}

/**
 * Reduces a victor-moment snapshot to the numbers both surfaces display, or
 * `null` when there is no snapshot (an un-upgraded defender renders exactly
 * today's lines, byte-identical).
 *
 * @param snapshot — the defender's stored upgrade snapshot, or `null`/absent.
 * @returns the published breakdown, or `null` when no upgrades are stored.
 */
export function defenderUpgradeBreakdown(
  snapshot: DefenderUpgradeSnapshot | null | undefined,
): DefenderUpgradeBreakdown | null {
  if (snapshot === null || snapshot === undefined) return null;
  const buckets = defenderStatBuckets(snapshot);
  return {
    armour: buckets.armour,
    firepower: buckets.firepower,
    systems: buckets.systems,
    ratingContribution: defenderRatingFromUpgrades(0, buckets),
  };
}

/**
 * The defender rating of a hull from the catalogue (0 for an unknown hull).
 *
 * @param hullId — the hull the defending bot flies.
 * @returns the rating the ring resolver compares against an attacking force.
 */
export function deriveDefenderRating(hullId: string): number {
  const hull = findHangarEntry(hullId);
  if (hull === null || hull.kind !== 'hull') return 0;
  return defenderRatingFromUpgrades(hull.baseDefence, hull.upgrades);
}

// ── Saved ship configurations (AH-0MWL8C6FE008G1E7) ───────────────────────
//
// A saved build captures the currently equipped hull/starting-weapons/
// modifiers plus the permanent levels that configuration relies on. Re-applying
// it validates every part through the existing purchase rule
// (`owned → gated → unaffordable`) and then either purchases + equips the whole
// build atomically or refuses with a structured shortfall and applies nothing.

/** The longest display name a saved build may carry (bounded, trimmed). */
export const MAX_SAVED_BUILD_NAME_LENGTH = 20;

/** The options a caller supplies when capturing the current ship as a build. */
export interface CaptureShipBuildOptions {
  /** Stable build id (scene-supplied, so the pure core stays deterministic). */
  readonly id: string;
  /** Display name the player chose (trimmed and length-bounded). */
  readonly name: string;
}

/** Deduplicates a list of ids, keeping first-seen order. */
function uniqueIds(ids: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of ids) {
    if (id === '' || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/** Why a saved build could not be applied (mirrors the purchase precedence). */
export type SavedBuildRefusalReason = 'unknown' | 'gated' | 'unaffordable';

/** One part of a saved build that cannot currently be applied. */
export interface SavedBuildMissingEntry {
  /** The catalogue/kind id the build references. */
  readonly id: string;
  /** The kind of part (`hull`, `weapon`, `modifier` or `power-up`). */
  readonly kind: HangarEntry['kind'];
  /** Why it cannot be applied. */
  readonly reason: SavedBuildRefusalReason;
}

/** The structured shortfall a refused saved build reports. */
export interface SavedBuildShortfall {
  /** Every part the build needs but cannot currently apply (empty when ok). */
  readonly entries: readonly SavedBuildMissingEntry[];
  /** Minerals the fleet is missing to buy the whole build (0 when covered). */
  readonly minerals: number;
  /** Mini-boss cores the fleet is missing to buy the whole build (0 when covered). */
  readonly cores: number;
}

/** The result of {@link applySavedBuild}: the fresh hangar, or the shortfall. */
export interface SavedBuildApplyResult {
  /** Whether the whole build was purchased and equipped. */
  readonly ok: boolean;
  /** The first blocking reason (`null` when {@link ok}). */
  readonly reason: SavedBuildRefusalReason | null;
  /** The exact shortfall (zeroes when {@link ok}). */
  readonly shortfall: SavedBuildShortfall;
  /** What was spent (the zero price on refusal). */
  readonly spent: HangarPrice;
  /** The hangar after the apply (a fresh object; the input is untouched). */
  readonly hangar: HangarState;
}

/** The empty shortfall (also the result on success). */
const EMPTY_SHORTFALL: SavedBuildShortfall = Object.freeze({
  entries: [],
  minerals: 0,
  cores: 0,
});

/**
 * Captures the currently equipped ship as a named saved build (AC1).
 *
 * The captured set is exactly what a deployment would fly — the resolved
 * active hull, the resolved starting weapons and modifiers — plus the permanent
 * level rows that configuration **relies on**:
 *
 * - **weapon levels** for the build's starting weapons that carry a bought
 *   level above the base, and
 * - **power-up levels** for every owned power-up that carries a bought level,
 *   because a permanent power-up has no loadout slot and applies to every
 *   deployment, so every build relies on it.
 *
 * Pure and total: the input hangar is never mutated, an unknown active hull
 * falls back exactly as `resolveActiveHull` does, and the name is trimmed and
 * bounded (an empty name falls back to the hull's display name). The id is the
 * caller's (the pure core never invents one), so capture is deterministic.
 *
 * @param hangar — the persistent hangar (read only).
 * @param options — the caller-supplied build id and display name.
 * @returns the captured build (a fresh object).
 */
export function captureShipBuild(
  hangar: HangarState,
  options: CaptureShipBuildOptions,
): SavedShipBuild {
  const loadout = resolveActiveLoadout(hangar);
  const hullId = resolveActiveHull(hangar);

  const levels = hangarPermanentLevels(hangar);
  // Purchase-side clamp: a captured build records the **purchasable** ladder
  // (≤ MAX_PERMANENT_LEVEL), not the storage bound — a build never asks for
  // more than the purchase ladder prices (AH-0MXWT7FDM000Q2DH).
  const weaponLevels = levels.weapons
    .filter(
      (row) =>
        loadout.startingWeapons.includes(row.id) &&
        row.level > BASE_PERMANENT_LEVEL &&
        row.level <= MAX_PERMANENT_LEVEL,
    )
    .map((row) => ({ id: row.id, level: row.level }));
  const powerUpLevels = levels.powerUps
    .filter((row) => row.level > BASE_PERMANENT_LEVEL && row.level <= MAX_PERMANENT_LEVEL)
    .map((row) => ({ id: row.id, level: row.level }));

  const hullEntry = findHangarEntry(hullId);
  const fallbackName = hullEntry?.name ?? 'SAVED BUILD';
  const name =
    options.name.trim().slice(0, MAX_SAVED_BUILD_NAME_LENGTH) || fallbackName;

  return {
    id: options.id,
    name,
    hullId,
    startingWeapons: [...loadout.startingWeapons],
    modifiers: [...loadout.modifiers],
    ...(weaponLevels.length > 0 ? { weaponLevels } : {}),
    ...(powerUpLevels.length > 0 ? { powerUpLevels } : {}),
  };
}

/** One planned purchase of a not-yet-owned part of a build. */
interface PlannedPurchase {
  readonly entry: HangarEntry;
  readonly price: HangarPrice;
}

/**
 * Collects the not-yet-owned parts a build needs, in a deterministic order
 * (hull → weapons → modifiers → power-ups), and the total cost of buying them.
 *
 * Only catalogue-known, ungated, not-owned entries become purchases; an
 * unknown or gated part is recorded in `missing` and the caller refuses. An
 * already-owned part is skipped (it only needs equipping).
 */
function planSavedBuildPurchases(
  hangar: HangarState,
  build: SavedShipBuild,
  context: HangarPurchaseContext,
  missing: SavedBuildMissingEntry[],
): { purchases: PlannedPurchase[]; cost: HangarPrice } {
  let minerals = 0;
  let cores = 0;
  const purchases: PlannedPurchase[] = [];

  // Parts in acquisition order: the hull first (it sets security), then the
  // flown weapons/modifiers, then any power-up a level row depends on.
  const weaponIds = uniqueIds([
    ...build.startingWeapons,
    ...(build.weaponLevels ?? []).map((row) => row.id),
  ]);
  const powerUpIds = uniqueIds((build.powerUpLevels ?? []).map((row) => row.id));

  const parts: Array<{ id: string; kind: HangarEntry['kind'] }> = [
    { id: build.hullId, kind: 'hull' },
    ...weaponIds.map((id) => ({ id, kind: 'weapon' as const })),
    ...uniqueIds(build.modifiers).map((id) => ({ id, kind: 'modifier' as const })),
    ...powerUpIds.map((id) => ({ id, kind: 'power-up' as const })),
  ];

  for (const part of parts) {
    const entry = findHangarEntry(part.id);
    if (entry === null || entry.kind !== part.kind) {
      missing.push({ id: part.id, kind: part.kind, reason: 'unknown' });
      continue;
    }
    if (ownsEntry(hangar, entry)) continue;
    if (toCount(context.ringIndex) < toCount(entry.minRing)) {
      missing.push({ id: part.id, kind: part.kind, reason: 'gated' });
      continue;
    }
    const price = normalisePrice(entry.price);
    minerals += price.minerals;
    cores += price.cores;
    purchases.push({ entry, price });
  }

  return { purchases, cost: { minerals, cores } };
}

/**
 * The level-upgrade steps a build needs for one kind, each priced from its
 * effective current level up to the build's captured level (capped at the
 * **purchase** ceiling {@link MAX_PERMANENT_LEVEL} — a build never asks for
 * more than the purchase ladder prices, even when a grant raised the held
 * level above it; AH-0MXWT7FDM000Q2DH).
 */
function plannedUpgradeCosts(
  levels: PermanentUpgradeLevels,
  id: string,
  target: number,
): HangarPrice[] {
  const steps: HangarPrice[] = [];
  let current = currentUpgradeLevel(levels, id);
  const cappedTarget = Math.min(toCount(target), MAX_PERMANENT_LEVEL);
  while (current < cappedTarget) {
    steps.push(upgradePrice(current));
    current += 1;
  }
  return steps;
}

/**
 * Applies a saved build atomically — purchases and equips every part, then
 * tops every relied-on permanent level up to the captured level — or refuses
 * with a structured shortfall and changes nothing (AC2/AC3).
 *
 * Validation runs against the real purchase/upgrade rules
 * (`owned → gated → unaffordable` precedence, the per-kind upgrade rules) and
 * sums the whole build's cost **before** spending a coin, so an unaffordable
 * build spends nothing and applies nothing. On success every purchase and
 * level-up lands in one fresh hangar, which the caller persists through the
 * single `saveHangarWarPayload` write.
 *
 * The loadout **joins** the build's starting weapons and modifiers (deduplicated
 * against what is already equipped), while the hull becomes the build's hull —
 * matching the parent AC, and meaning a re-fit after a battle (empty loadout)
 * yields exactly the saved build.
 *
 * @param hangar — the persistent hangar (read only).
 * @param build — the saved build to apply.
 * @param context — the purchase context (ring gating).
 * @returns the fresh hangar on success, or the exact shortfall on refusal.
 */
export function applySavedBuild(
  hangar: HangarState,
  build: SavedShipBuild,
  context: HangarPurchaseContext,
): SavedBuildApplyResult {
  const missing: SavedBuildMissingEntry[] = [];
  const { purchases, cost } = planSavedBuildPurchases(hangar, build, context, missing);

  // Structural refusals (unknown/gated parts) win over affordability: the build
  // can never apply a stale part no matter how much salvage the fleet holds.
  if (missing.length > 0) {
    return {
      ok: false,
      reason: missing[0].reason,
      shortfall: { entries: missing, minerals: 0, cores: 0 },
      spent: ZERO_PRICE,
      hangar: cloneHangar(hangar),
    };
  }

  // Sum the level top-ups on top of the purchases. A referenced kind that is
  // neither shipped nor level-bearing can never be topped up, so it refuses.
  const levels = hangarPermanentLevels(hangar);
  let totalMinerals = cost.minerals;
  let totalCores = cost.cores;
  const upgrades: Array<{ id: string; steps: HangarPrice[] }> = [];
  const levelRefusals: SavedBuildMissingEntry[] = [];

  const levelRows: Array<{ id: string; level: number; kind: HangarEntry['kind'] }> = [
    ...(build.weaponLevels ?? []).map((row) => ({
      id: row.id,
      level: row.level,
      kind: 'weapon' as const,
    })),
    ...(build.powerUpLevels ?? []).map((row) => ({
      id: row.id,
      level: row.level,
      kind: 'power-up' as const,
    })),
  ];
  for (const row of levelRows) {
    const kind = upgradeKind(row.id);
    if (kind === null || (kind === 'power-up' && isNonUpgradeablePowerUp(row.id))) {
      levelRefusals.push({ id: row.id, kind: row.kind, reason: 'unknown' });
      continue;
    }
    const steps = plannedUpgradeCosts(levels, row.id, row.level);
    for (const step of steps) {
      totalMinerals += step.minerals;
      totalCores += step.cores;
    }
    upgrades.push({ id: row.id, steps });
  }

  if (levelRefusals.length > 0) {
    return {
      ok: false,
      reason: levelRefusals[0].reason,
      shortfall: { entries: levelRefusals, minerals: 0, cores: 0 },
      spent: ZERO_PRICE,
      hangar: cloneHangar(hangar),
    };
  }

  const missingMinerals = Math.max(0, totalMinerals - toCount(hangar.bankedMinerals));
  const missingCores = Math.max(0, totalCores - toCount(hangar.bankedCores));
  if (missingMinerals > 0 || missingCores > 0) {
    // Every part that would have been bought is unaffordable as a whole; name
    // them so the player knows exactly what to earn toward.
    const entries = purchases.map((purchase) => ({
      id: purchase.entry.id,
      kind: purchase.entry.kind,
      reason: 'unaffordable' as const,
    }));
    return {
      ok: false,
      reason: 'unaffordable',
      shortfall: { entries, minerals: missingMinerals, cores: missingCores },
      spent: ZERO_PRICE,
      hangar: cloneHangar(hangar),
    };
  }

  // ── Apply: everything is validated and affordable, so buy + equip + top up.
  let next = cloneHangar(hangar);
  let spentMinerals = 0;
  let spentCores = 0;

  for (const purchase of purchases) {
    // Ownership only here; the build's exact loadout is equipped below so a
    // weapon referenced solely by a level row is not silently slotted in.
    const result = buy(next, purchase.entry, context);
    next = result.hangar;
    spentMinerals += result.spent.minerals;
    spentCores += result.spent.cores;
  }

  // Equip the build's hull, then join its starting weapons and modifiers into
  // the active loadout (only owned entries survive; all are owned by now).
  next = equipHull(next, build.hullId);
  next = equipLoadout(next, {
    startingWeapons: uniqueIds([
      ...next.activeLoadout.startingWeapons,
      ...build.startingWeapons,
    ]),
    modifiers: uniqueIds([...next.activeLoadout.modifiers, ...build.modifiers]),
  });

  for (const upgrade of upgrades) {
    for (let step = 0; step < upgrade.steps.length; step += 1) {
      const current = hangarPermanentLevels(next);
      const result = buyUpgrade(next, upgrade.id, current, context);
      if (!result.ok) break; // Unreachable: validated above; defensive.
      next = withPermanentLevels(result.hangar, result.levels);
      spentMinerals += result.spent.minerals;
      spentCores += result.spent.cores;
    }
  }

  return {
    ok: true,
    reason: null,
    shortfall: EMPTY_SHORTFALL,
    spent: { minerals: spentMinerals, cores: spentCores },
    hangar: next,
  };
}
