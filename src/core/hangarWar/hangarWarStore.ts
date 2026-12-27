/**
 * Hangar-war persistence — **one** versioned, corrupt-safe `localStorage` key
 * for the hangar **and** the hex ring (AH-0MVUXC0M5007LCGV, part of
 * **Build Candidate D — Hangar War**).
 *
 * GDD §6.6 save-data rules apply unchanged: `localStorage` only (no backend),
 * defensive parsing that never throws, and an injectable storage so a future
 * backend can replace the browser store behind the same interface. This is the
 * fifth shipped key (`ai_hell_hangar_war`) alongside `ai_hell_leaderboard`,
 * `ai_hell_settings`, `ai_hell_checkpoint` and `ai_hell_lastSession`.
 *
 * Both outer-loop axes live in **one** payload on purpose: a defence result can
 * never be written without the hangar state it depends on, and a partial ring
 * can never be split across keys. The shape itself is defined once, in
 * `./types` (design of record: `docs/OUTER_LOOP_CANDIDATES.md` Candidate D —
 * *Persistence and save model*).
 *
 * ## Parse policy (what a broken save does)
 *
 * Defensive parsing splits into two, deliberately different, outcomes:
 *
 * - **Unidentifiable → `null`.** Unparseable JSON, a value that is not an
 *   object, a payload with no usable `hangar`, or an explicit **unknown
 *   `version`** loads as `null`. An incompatible build's save is never guessed
 *   at, and loading never deletes or rewrites the stored bytes, so the build
 *   that wrote it can still read it.
 * - **Usable shape → salvaged field by field.** A wrong-typed or out-of-range
 *   value is replaced by its safe default (non-negative integers floor at `0`,
 *   ids must be non-empty strings, hexes need an id plus axial `q`/`r`) while
 *   everything valid is kept. A valid hangar is therefore never wiped, a valid
 *   hex is never dropped, and a **partial ring is never discarded or padded**.
 *
 * The one invariant the parser repairs rather than drops: the deployed
 * `hangar.activeHull` is always one of the `hangar.unlockedHulls` (a hangar
 * with no usable hull gains {@link DEFAULT_HULL_ID}).
 *
 * ## Migration note
 *
 * `version` is the schema marker (currently {@link HANGAR_WAR_VERSION}, `1`).
 * Migration is decided by **field presence**, exactly as `checkpointStore`
 * does, not by the number: an older hangar-only save (written before the hex
 * ring existed) has no `ring`/`pendingAttacks`, so it loads as *"hangar at its
 * last valid state, empty ring"* — the hangar, seed, score and ownership are
 * kept, the ring starts empty at {@link DEFAULT_RING_INDEX} and the payload is
 * stamped with the current version on parse. A missing `version` is treated the
 * same way (a pre-versioning save). An explicit *different* version is the
 * `null` case above; bump it only for an incompatible shape change and add the
 * old → new mapping here.
 *
 * Two fields migrate by presence **without** a version bump because they are
 * purely additive: `frontierTick` on the payload (absent reads as tick `0`) and
 * `skills` on a defending bot (absent reads as "no skills", so the resolver
 * applies no bonus) — AH-0MVUXCBBK004EJIP and AH-0MVWZYJ740037EZ1 respectively.
 * The run's **upgrade snapshot** on a defending bot is the third such field
 * (absent reads as "no upgrades", so the resolver adds nothing) —
 * AH-0MWHF6ZHW0058SMX. The hangar's bought **permanent levels**
 * (`hangar.weaponLevels` / `hangar.powerUpLevels`) are the fourth
 * (AH-0MWI5AG1X0007XZH): absence reads as "no upgrade", so every owned kind
 * deploys at its base level `1`. The hangar's **saved ship configurations**
 * (`hangar.savedBuilds`) are the fifth (AH-0MWL8C6FE008G1E7): absent reads as
 * no saved builds, omitted on write when empty. The deployment loadout's
 * **power-up install selection** (`hangar.activeLoadout.powerUps`) is the sixth
 * (AH-0MWOV8SMI006W52Z): absent reads as *"install every owned level-bearing
 * power-up"* (today's pre-feature behaviour), `[]` is a deliberate empty
 * selection, and a present list is filtered to owned level-bearing ids on
 * resolve — so an old save round-trips byte-for-byte (absent stays absent) and
 * no schema version bump is needed. All six are omitted on write when they carry nothing, so a save round-trips byte-for-byte rather than
 * gaining empty
 * fields. The hangar's **legacy starter weapon**
 * (`hangar.starterWeaponId`, parent AH-0MWW69GDL002OQV6) is the seventh such
 * field: absent reads as the legacy `spread`, a legacy save is never re-rolled
 * or back-filled, and a fresh payload records no starter at all
 * (AH-0MXBCFE36007SV9C: a fresh war is granted no free slot weapon). The
 * hangar's **paid weapon-build prices** (`hangar.paidBuilds`, parent
 * AH-0MXB0G6V4002V0Z4) are the eighth: absence reads as "no paid builds", an
 * empty result is omitted on write, and a paid row is dropped when its build is
 * scrapped or spent, so an old save round-trips byte-for-byte.
 *
 * @module src/core/hangarWar/hangarWarStore
 */

import { normaliseSeed } from '../rng';
import { resolveStarterWeaponId } from './starterWeapon';
import {
  buyUpgrade,
  hangarPermanentLevels,
  isPlanEligibleKind,
  normalisePermanentLevels,
  snapshotDefenderUpgrades,
  withPermanentLevels,
} from './hangarEconomy';
import type { HangarPrice } from '../../data/hangarCatalogue';
import type {
  HangarPurchaseContext,
  UpgradeOptions,
  UpgradeRefusal,
} from './hangarEconomy';
import type {
  DefenceSkill,
  DefenderUpgradeSnapshot,
  HangarLoadout,
  HangarOwnedPlans,
  HangarPaidBuildRow,
  HangarState,
  HangarWarPayload,
  HangarWarStorage,
  HexDefender,
  HexRingState,
  HexState,
  PendingAttack,
} from './types';

/** localStorage key for the hangar-war payload (GDD §6.6). */
export const HANGAR_WAR_STORAGE_KEY = 'ai_hell_hangar_war';

/**
 * Schema version. Bump when the payload shape changes incompatibly.
 *
 * - **v1** — the design-of-record payload: hangar + one ring of hexes, queued
 *   attacks and the best score (AH-0MVUXC0M5007LCGV).
 */
export const HANGAR_WAR_VERSION = 1;

/** The basic hull every fleet owns (and a hull-less save falls back to). */
export const DEFAULT_HULL_ID = 'hull-1';

/**
 * The **legacy** starting weapon id (`spread`).
 *
 * A fresh war is granted **no** free slot weapon (AH-0MXBCFE36007SV9C): the only
 * free weapon is the ship's always-mounted `cannon`, so
 * {@link createDefaultPayload} neither draws, owns nor equips a catalogue
 * weapon. This constant survives purely as the read-time fallback for a save
 * written before per-war starters (or one that recorded no starter), so an old
 * war keeps a usable owned starter; it is never seeded into a fresh payload.
 */
export const DEFAULT_STARTING_WEAPON_ID = 'spread';

/** The ring a new hangar war starts on (the first ring of six hexes). */
export const DEFAULT_RING_INDEX = 1;

/** localStorage-backed storage, resolved lazily and guarded (SSR-safe). */
function defaultStorage(): HangarWarStorage | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  return {
    getItem: (key) => window.localStorage.getItem(key),
    setItem: (key, value) => window.localStorage.setItem(key, value),
    removeItem: (key) => window.localStorage.removeItem(key),
  };
}

/**
 * True for a parsed JSON object (not `null`, not an array, not a scalar).
 *
 * Arrays are rejected because every level of this payload is keyed: a
 * top-level array is a wrong shape, not a list of saves.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** `value` as an integer, or `null` when it is not a finite number. */
function toInteger(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.trunc(value);
}

/** `value` as a non-negative integer; anything unusable collapses to `0`. */
function toNonNegativeInteger(value: unknown): number {
  const integer = toInteger(value);
  return integer === null || integer < 0 ? 0 : integer;
}

/** `value` as a trimmed, non-empty id, or `null` when it is not usable. */
function toId(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const id = value.trim();
  return id === '' ? null : id;
}

/**
 * `value` as a list of unique, trimmed, non-empty ids.
 *
 * Non-string and empty entries are dropped and duplicates removed (first wins),
 * so a corrupt id list degrades to the ids that are genuinely usable instead of
 * discarding the whole list.
 */
function toIdList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const entry of value) {
    const id = toId(entry);
    if (id === null || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

/** Parses the active loadout; a missing/wrong-shaped one is simply empty. */
function parseLoadout(raw: unknown): HangarLoadout {
  const value = isRecord(raw) ? raw : {};
  const loadout: HangarLoadout = {
    startingWeapons: toIdList(value.startingWeapons),
    modifiers: toIdList(value.modifiers),
  };
  // The power-up selection is the **fourth** additive, presence-migrated field
  // family: a save written before it landed has no field, so it stays absent
  // (never defaulted to `[]`) and absence reads as "install every owned". A
  // present value — including a corrupt one, which `toIdList` collapses to
  // `[]` — is an explicit selection, so a player can deliberately install none.
  // No schema version bump is needed (the payload migrates by field presence).
  if (
    Object.prototype.hasOwnProperty.call(value, 'powerUps') &&
    value.powerUps !== undefined
  ) {
    loadout.powerUps = toIdList(value.powerUps);
  }
  return loadout;
}

/**
 * Parses the paid-build record (parent AH-0MXB0G6V4002V0Z4 AC4), or an empty
 * list when absent/corrupt.
 *
 * Another additive, presence-migrated field family: absence reads as "no paid
 * builds" and an empty result is omitted on write, so a legacy save
 * round-trips byte-for-byte with no schema-version bump. A row is only useful
 * when it names a usable weapon id and a positive whole mineral amount (a
 * free build never gets a row), so unusable rows are dropped and duplicates
 * collapse to the first mention — the same salvage-not-drop policy as every
 * other list in this parser.
 */
function parsePaidBuilds(raw: unknown): HangarPaidBuildRow[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const rows: HangarPaidBuildRow[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) continue;
    const id = toId(entry.id);
    if (id === null || seen.has(id)) continue;
    const minerals = toNonNegativeInteger(entry.minerals);
    if (minerals <= 0) continue;
    seen.add(id);
    rows.push({ id: id as HangarPaidBuildRow['id'], minerals });
  }
  return rows;
}

/**
 * Parses the owned-plans record, or an empty record when absent/corrupt.
 *
 * The record is the sixth additive, presence-migrated field family: a save
 * written before plans landed has no field and stays field-less (absent reads as
 * "owns no plan"), so the payload round-trips byte-for-byte. A present but
 * corrupt value collapses to empty through {@link toIdList}. Only
 * plan-eligible ids (weapons and level-bearing power-ups) survive, so a corrupt
 * record can never invent a plan for a consumable kind.
 */
function parseOwnedPlans(raw: unknown): HangarOwnedPlans {
  const value = isRecord(raw) ? raw : {};
  return {
    weapons: toIdList(value.weapons).filter(isPlanEligibleKind),
    powerUps: toIdList(value.powerUps).filter(isPlanEligibleKind),
  };
}

/**
 * The hangar's owned plans after **grandfathering**: the explicit record plus
 * every kind the save already owns (or holds a level row for).
 *
 * This is the migration's expression of the one plan-ownership rule: a save
 * written before plans landed bought its weapons/power-ups outright, so each
 * already-owned kind reads as owning its plan and no unlock is lost. The free
 * starter weapon is omitted on purpose — it is owned by definition through
 * `ownsPlan`, so a minimal save keeps the field absent and round-trips
 * byte-for-byte.
 */
function grandfatheredPlans(
  explicit: HangarOwnedPlans,
  hangar: Pick<
    HangarState,
    | 'unlockedWeapons'
    | 'unlockedPowerUps'
    | 'weaponLevels'
    | 'powerUpLevels'
    | 'starterWeaponId'
  >,
): HangarOwnedPlans {
  const weapons = [...explicit.weapons];
  const powerUps = [...explicit.powerUps];
  // A deliberately minimal save keeps `ownedPlans` absent: an owned kind is
  // grandfathered, but the legacy starter weapon is **not** written into the
  // record. Its ownership is already the owned set (or the battle-end resolve
  // path that protects it), so recording it would make every legacy save grow
  // the field and lose its byte-for-byte round-trip. Since
  // AH-0MXBCFMZE008TDVZ no weapon is free by definition — the predicate reads
  // the owned set like any other weapon — but that needs no extra row here.
  const starterId = resolveStarterWeaponId(hangar);
  const add = (list: string[], id: string): void => {
    if (
      id === DEFAULT_STARTING_WEAPON_ID ||
      id === starterId ||
      !isPlanEligibleKind(id)
    ) {
      return;
    }
    if (!list.includes(id)) list.push(id);
  };
  for (const id of hangar.unlockedWeapons) add(weapons, id);
  for (const id of hangar.unlockedPowerUps ?? []) add(powerUps, id);
  for (const row of hangar.weaponLevels ?? []) add(weapons, row.id);
  for (const row of hangar.powerUpLevels ?? []) add(powerUps, row.id);
  return { weapons, powerUps };
}

/** One stored saved-build row, structurally validated but with raw level values. */
interface StoredSavedBuild {
  readonly id: string;
  readonly name: string;
  readonly hullId: string;
  readonly startingWeapons: string[];
  readonly modifiers: string[];
  readonly weaponLevels?: readonly { readonly id: string; readonly level: unknown }[];
  readonly powerUpLevels?: readonly { readonly id: string; readonly level: unknown }[];
}

/**
 * Parses one saved-build entry, or `null` when it is not usable.
 *
 * A build needs a stable id, a display name, a hull, starting weapons and
 * modifiers. Level rows are optional and structurally validated; numeric
 * levels that are not finite or negative collapse to `1` (the base level).
 */
function parseSavedBuild(raw: unknown): StoredSavedBuild | null {
  if (!isRecord(raw)) return null;
  const id = toId(raw.id);
  if (id === null) return null;
  const name = toId(raw.name);
  if (name === null) return null;
  const hullId = toId(raw.hullId);
  if (hullId === null) return null;
  const startingWeapons = toIdList(raw.startingWeapons);
  const modifiers = toIdList(raw.modifiers);

  const weaponLevels = parseSavedBuildLevelRows(raw.weaponLevels);
  const powerUpLevels = parseSavedBuildLevelRows(raw.powerUpLevels);

  return { id, name, hullId, startingWeapons, modifiers, weaponLevels, powerUpLevels };
}

/** Parse one saved-build level row list, normalising levels to `[1, MAX_PERMANENT_LEVEL]`. */
function parseSavedBuildLevelRows(
  raw: unknown,
): StoredSavedBuild['weaponLevels'] {
  if (!Array.isArray(raw)) return undefined;
  const rows: { id: string; level: number }[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) continue;
    const id = toId(entry.id);
    if (id === null) continue;
    const level = toNonNegativeInteger(entry.level);
    if (level < 1) continue;
    rows.push({ id, level: Math.min(level, 5) });
  }
  return rows.length > 0 ? rows : undefined;
}

/**
 * Parses the hangar's saved builds, or `undefined` when absent/corrupt.
 *
 * Duplicate ids collapse to the first mention, unusable entries are dropped,
 * and the field stays absent (never defaulted to `[]`) so a legacy save
 * round-trips byte-for-byte.
 */
function parseSavedBuilds(raw: unknown): StoredSavedBuild[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const builds: StoredSavedBuild[] = [];
  for (const entry of raw) {
    const build = parseSavedBuild(entry);
    if (build === null || seen.has(build.id)) continue;
    seen.add(build.id);
    builds.push(build);
  }
  return builds;
}

/**
 * Parses the hangar, or `null` when there is no usable hangar at all (the
 * payload cannot be a hangar-war save without one).
 */
function parseHangar(raw: unknown): HangarState | null {
  if (!isRecord(raw)) return null;

  const unlockedHulls = toIdList(raw.unlockedHulls);
  // A fleet always owns at least the basic hull: an empty/corrupt hull list
  // must not leave the player with nothing to deploy.
  if (unlockedHulls.length === 0) unlockedHulls.push(DEFAULT_HULL_ID);

  const requestedHull = toId(raw.activeHull);
  const activeHull =
    requestedHull !== null && unlockedHulls.includes(requestedHull)
      ? requestedHull
      : unlockedHulls[0];

  const hangar: HangarState = {
    bankedMinerals: toNonNegativeInteger(raw.bankedMinerals),
    bankedCores: toNonNegativeInteger(raw.bankedCores),
    unlockedHulls,
    unlockedWeapons: toIdList(raw.unlockedWeapons),
    ownedModifiers: toIdList(raw.ownedModifiers),
    activeHull,
    activeLoadout: parseLoadout(raw.activeLoadout),
  };

  // The war's randomised starter (parent AH-0MWW69GDL002OQV6) is the seventh
  // additive, presence-migrated field: a save written before it landed has no
  // value and stays **absent** (never synthesised), so it resolves to the
  // legacy `spread` and the save round-trips byte-for-byte. A present but
  // unusable value is dropped here; `resolveStarterWeaponId` also degrades an
  // unknown id at read time, so a corrupt field can never leave the fleet
  // without a free weapon.
  const starterWeaponId = toId(raw.starterWeaponId);
  if (starterWeaponId !== null) {
    hangar.starterWeaponId = starterWeaponId;
    // A recorded starter is **legacy ownership** (the fresh-war grant was
    // superseded by AH-0MXBCFE36007SV9C). Now that the economy no longer
    // special-cases the starter id (AH-0MXBCFMZE008TDVZ), migration
    // materialises the recorded weapon into the owned set so the save keeps it
    // without a free-ownership predicate. Only a **valid recorded** id is
    // added: an absent field (a minimal save) falls back to the legacy
    // `spread` at read time and is never back-filled, and a corrupt id degrades
    // to that fallback instead of granting anything.
    const resolved = resolveStarterWeaponId({ starterWeaponId });
    if (
      resolved === starterWeaponId &&
      !hangar.unlockedWeapons.includes(resolved)
    ) {
      hangar.unlockedWeapons.push(resolved);
    }
  }

  // The canonical power-up owned set (parent AH-0MWKT12BT001106T, Q2 = (ii))
  // is the fifth additive field family. It is migrated **by presence**: a save
  // written before the power-up kind landed has no field and stays field-less
  // (absent reads as "owns none"), so the payload round-trips byte-for-byte and
  // no schema version bump is needed. A present but corrupt value collapses to
  // `[]` through the same `toIdList` — duplicates, blanks and non-strings drop,
  // exactly like `unlockedWeapons`.
  if (
    Object.prototype.hasOwnProperty.call(raw, 'unlockedPowerUps') &&
    raw.unlockedPowerUps !== undefined
  ) {
    hangar.unlockedPowerUps = toIdList(raw.unlockedPowerUps);
  }

  // The bought evolutions (AH-0MX4WTJVP009TPT5 AC5) are another additive field
  // family, migrated **by presence** exactly like `unlockedPowerUps`: a save
  // written before evolutions were purchasable has no field and stays
  // field-less (absence reads as "nothing evolved"), so the payload round-trips
  // byte-for-byte and no schema version bump is needed. A present but corrupt
  // value collapses to `[]` through the same `toIdList`. No structural break
  // is possible: a save with no field costs nothing and fuses nothing.
  if (
    Object.prototype.hasOwnProperty.call(raw, 'unlockedEvolutions') &&
    raw.unlockedEvolutions !== undefined
  ) {
    hangar.unlockedEvolutions = toIdList(raw.unlockedEvolutions);
  }

  // The bought permanent levels (AH-0MWI5AG1X0007XZH) are the fourth additive
  // field family: a save written before buy-to-upgrade existed has none, so the
  // fields stay **absent** (never defaulted to `[]`) and absence reads as "no
  // upgrade". The shared economy normaliser owns count semantics and the
  // level-bearing-only rule, so the store can never persist a consumable or
  // field-pickup-only row as an upgradeable level (AC5). The shared
  // normaliser owns the **storage** bound too: stored levels range over
  // `1..MAX_LEVEL` (the campaign cap — a hex-grant repeat may raise a row
  // above the purchase ladder `MAX_PERMANENT_LEVEL`, AH-0MXWT7FDM000Q2DH),
  // so a grant-raised row round-trips unchanged instead of clamping back.
  const levels = normalisePermanentLevels({
    weapons: parseUpgradeRows(raw.weaponLevels, 'level').map((row) => ({
      id: row.id,
      level: row.count,
    })),
    powerUps: parseUpgradeRows(raw.powerUpLevels, 'level').map((row) => ({
      id: row.id,
      level: row.count,
    })),
  });
  if (levels.weapons.length > 0) {
    hangar.weaponLevels = levels.weapons.map((row) => ({ ...row }));
  }
  if (levels.powerUps.length > 0) {
    hangar.powerUpLevels = levels.powerUps.map((row) => ({ ...row }));
  }

  // The owned **plans** (parent AH-0MX6S3ZQ1009CRMS) are the sixth additive,
  // presence-migrated field family. The explicit record is unioned with every
  // kind the save already owns (or holds a level row for), so a save written
  // before plans landed keeps every unlock as a plan. An empty result stays
  // absent (never defaulted), so a minimal/legacy save round-trips
  // byte-for-byte and the migration needs no schema-version bump.
  const plans = grandfatheredPlans(parseOwnedPlans(raw.ownedPlans), hangar);
  if (plans.weapons.length > 0 || plans.powerUps.length > 0) {
    hangar.ownedPlans = plans;
  }

  // The mineral price paid for each live weapon build (parent
  // AH-0MXB0G6V4002V0Z4 AC4) is another additive, presence-migrated field
  // family: absence reads as "no paid builds" and an empty result stays absent
  // on write, so an old save round-trips byte-for-byte with no schema bump.
  const paidBuilds = parsePaidBuilds(raw.paidBuilds);
  if (paidBuilds.length > 0) {
    hangar.paidBuilds = paidBuilds;
  }

  // The saved-build list (AH-0MWL8C6FE008G1E7) is the fifth additive field
  // family: a save written before it landed has none, so the field stays
  // absent (never defaulted to `[]`) and absence reads as no saved builds.
  // Duplicate ids collapse to the first mention; unusable entries drop.
  const savedBuilds = parseSavedBuilds(raw.savedBuilds);
  if (savedBuilds.length > 0) {
    hangar.savedBuilds = savedBuilds.map((b) => {
      const weaponLevels = b.weaponLevels?.map((l) => ({
        id: l.id,
        level: l.level as number,
      }));
      const powerUpLevels = b.powerUpLevels?.map((l) => ({
        id: l.id,
        level: l.level as number,
      }));
      return {
        id: b.id,
        name: b.name,
        hullId: b.hullId,
        startingWeapons: [...b.startingWeapons],
        modifiers: [...b.modifiers],
        ...(weaponLevels && weaponLevels.length > 0
          ? { weaponLevels: Object.freeze(weaponLevels) }
          : {}),
        ...(powerUpLevels && powerUpLevels.length > 0
          ? { powerUpLevels: Object.freeze(powerUpLevels) }
          : {}),
      };
    });
  }

  return hangar;
}

/**
 * Parses one defending-bot skill, or `null` when it is not usable.
 *
 * A skill needs a stable `id` and a `bossType` to match against (without either
 * it can never apply), so those two are the admission test. The `name` falls
 * back to the id and the `bonus` is normalised to a non-negative integer, so a
 * corrupt value degrades to a legible skill rather than discarding it — the
 * same salvage-not-drop policy the rest of the parser follows.
 */
function parseDefenceSkill(raw: unknown): DefenceSkill | null {
  if (!isRecord(raw)) return null;
  const id = toId(raw.id);
  const bossType = toId(raw.bossType);
  if (id === null || bossType === null) return null;
  const name = toId(raw.name);
  return {
    id,
    name: name ?? id,
    bossType,
    bonus: toNonNegativeInteger(raw.bonus),
  };
}

/**
 * Parses a defender's skill list. Duplicates collapse to the first mention by
 * id (a hull and a modifier granting the same training must not double-stack),
 * and unusable entries are dropped rather than failing the defender.
 */
function parseDefenceSkills(raw: unknown): DefenceSkill[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const skills: DefenceSkill[] = [];
  for (const entry of raw) {
    const skill = parseDefenceSkill(entry);
    if (skill === null || seen.has(skill.id)) continue;
    seen.add(skill.id);
    skills.push(skill);
  }
  return skills;
}

/** One stored upgrade row: a usable id and the raw count value read from it. */
interface StoredUpgradeRow {
  readonly id: string;
  /** The count's stored value (`level` for levels, `charges` for pools). */
  readonly count: unknown;
}

/**
 * Extracts structurally usable rows from one stored upgrade list.
 *
 * Non-list values, non-record entries and unusable ids are dropped — the same
 * salvage-not-drop policy as every other list in this parser. Count semantics
 * (negative/fractional/non-finite collapse, zero rows removed) and id
 * classification are deliberately left to the economy normaliser the snapshot
 * passes through, so this helper only guarantees the rows are shape-safe for
 * it (a `null` entry must never reach `row.level`).
 */
function parseUpgradeRows(raw: unknown, countKey: 'level' | 'charges'): StoredUpgradeRow[] {
  if (!Array.isArray(raw)) return [];
  const rows: StoredUpgradeRow[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) continue;
    const id = toId(entry.id);
    if (id === null) continue;
    rows.push({ id, count: entry[countKey] });
  }
  return rows;
}

/** An empty snapshot: nothing to persist, so the field stays omitted. */
const EMPTY_DEFENDER_UPGRADE_SNAPSHOT: DefenderUpgradeSnapshot = Object.freeze({
  weaponLevels: [],
  powerUpLevels: [],
  consumablePools: [],
});

/**
 * Parses the run's permanent-upgrade snapshot stored on a defender
 * (AH-0MWHF6ZHW0058SMX) — the additive companion of `skills`.
 *
 * Structure is validated here (a non-object snapshot, or a list full of
 * unusable rows, degrades to the empty snapshot rather than failing the
 * defender); the economy normaliser `snapshotDefenderUpgrades` then owns
 * count semantics, unknown-id classification and duplicate collapse, so the
 * stored field can never disagree with the one reducer (parent
 * AH-0MWH42DWQ004SAOJ). A normalised-empty snapshot is omitted by
 * `parseDefender`, keeping field-presence migration exact.
 */
function parseDefenderUpgrades(raw: unknown): DefenderUpgradeSnapshot {
  if (!isRecord(raw)) return EMPTY_DEFENDER_UPGRADE_SNAPSHOT;
  // Stored rows are `unknown` at this boundary; after the structural
  // extraction above the normaliser is the last authority on what survives.
  return snapshotDefenderUpgrades({
    weaponLevels: parseUpgradeRows(raw.weaponLevels, 'level').map((row) => ({
      id: row.id,
      level: row.count,
    })),
    powerUpLevels: parseUpgradeRows(raw.powerUpLevels, 'level').map((row) => ({
      id: row.id,
      level: row.count,
    })),
    consumablePools: parseUpgradeRows(raw.consumablePools, 'charges').map((row) => ({
      id: row.id,
      charges: row.count,
    })),
  } as unknown as DefenderUpgradeSnapshot);
}

/** Parses a defending bot; an unusable one becomes `null` (undefended). */
function parseDefender(raw: unknown): HexDefender | null {
  if (!isRecord(raw)) return null;
  const hullId = toId(raw.hullId);
  if (hullId === null) return null;
  const defender: HexDefender = {
    hullId,
    defenceRating: toNonNegativeInteger(raw.defenceRating),
    bankedMinerals: toNonNegativeInteger(raw.bankedMinerals),
  };
  // The skills are an **additive** field (AH-0MVWZYJ740037EZ1): a save written
  // before defending-bot skills landed has none, so the field is omitted here
  // (rather than defaulted to `[]`) and absence reads as "no skills". That keeps
  // field-presence migration exact and needs no schema version bump.
  const skills = parseDefenceSkills(raw.skills);
  if (skills.length > 0) defender.skills = skills;
  // The run's upgrade snapshot is the second **additive** defender field
  // (AH-0MWHF6ZHW0058SMX): a save written before the capture cycle recorded
  // run upgrades has none, so the field is omitted here (rather than defaulted
  // to an empty snapshot) and absence reads as "no upgrades". The normaliser
  // removes every zero/unknown row, so an upgrade-free defender normalises to
  // the empty snapshot and the field is omitted — the same field-presence
  // migration as `skills`, no schema version bump.
  const upgrades = parseDefenderUpgrades(raw.upgradeSnapshot);
  if (
    upgrades.weaponLevels.length > 0 ||
    upgrades.powerUpLevels.length > 0 ||
    upgrades.consumablePools.length > 0
  ) {
    defender.upgradeSnapshot = upgrades;
  }
  return defender;
}

/**
 * Parses one hex, or `null` when it cannot be placed on the grid.
 *
 * A hex needs a stable id and both axial coordinates; without them it is not a
 * hex at all and is dropped (the rest of the ring is kept). Everything else is
 * salvageable: an unusable aggression defaults to `0`, a non-boolean `held`
 * reads as unheld, and a defender only exists on a held hex.
 */
function parseHex(raw: unknown): HexState | null {
  if (!isRecord(raw)) return null;

  const id = toId(raw.id);
  const q = toInteger(raw.q);
  const r = toInteger(raw.r);
  if (id === null || q === null || r === null) return null;

  const held = raw.held === true;
  return {
    id,
    q,
    r,
    held,
    aggression: toNonNegativeInteger(raw.aggression),
    defender: held ? parseDefender(raw.defender) : null,
    bossDefeated: raw.bossDefeated === true,
    grantedWeapon: toId(raw.grantedWeapon),
    // Field-presence migration (AH-0MWEW58WD003NFXS): a save written before
    // contracts landed has no marker, and a malformed one is dropped rather
    // than guessed — never `false`, so an absent field stays absent.
    ...(raw.contractFulfilled === true ? { contractFulfilled: true } : {}),
    // A legacy `capturePasses` count (the retired two-pass `fortress` landmark,
    // AH-0MY058T11009BCYE) is deliberately ignored here: the parse projects
    // only the known fields, so an old save still loads unchanged and the hex
    // is held on its next successful capture.
  };
}

/**
 * Parses the ring's hexes: unusable entries dropped, duplicate ids collapsed
 * to the first mention. A partial ring stays partial — nothing is invented.
 */
function parseHexes(raw: unknown): HexState[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const hexes: HexState[] = [];
  for (const entry of raw) {
    const hex = parseHex(entry);
    if (hex === null || seen.has(hex.id)) continue;
    seen.add(hex.id);
    hexes.push(hex);
  }
  return hexes;
}

/**
 * Parses the ring state. A missing or wrong-shaped ring is the hangar-only
 * (pre-ring) migration case: an empty ring at {@link DEFAULT_RING_INDEX}.
 */
function parseRing(raw: unknown): HexRingState {
  if (!isRecord(raw)) return { ringIndex: DEFAULT_RING_INDEX, hexes: [] };
  const ringIndex = toInteger(raw.ringIndex);
  return {
    ringIndex:
      ringIndex !== null && ringIndex >= 1 ? ringIndex : DEFAULT_RING_INDEX,
    hexes: parseHexes(raw.hexes),
  };
}

/** Parses one queued attack; unusable ones are dropped, never guessed at. */
function parsePendingAttack(raw: unknown): PendingAttack | null {
  if (!isRecord(raw)) return null;
  const hexId = toId(raw.hexId);
  const force = toInteger(raw.force);
  if (hexId === null || force === null || force < 0) return null;
  return { hexId, force };
}

/** Parses the queued attacks; a wrong-shaped list is simply empty. */
function parsePendingAttacks(raw: unknown): PendingAttack[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map(parsePendingAttack)
    .filter((attack): attack is PendingAttack => attack !== null);
}

/**
 * Parses an arbitrary value into a {@link HangarWarPayload}, or `null` when the
 * save is unidentifiable/unusable. Never throws.
 *
 * See the module docblock for the parse policy: an unknown explicit version or
 * no usable hangar rejects the payload whole; every other defect is salvaged.
 *
 * @param raw — a parsed JSON value (or anything at all).
 * @returns the migrated payload stamped with {@link HANGAR_WAR_VERSION}, or `null`.
 */
export function parseHangarWarPayload(raw: unknown): HangarWarPayload | null {
  if (!isRecord(raw)) return null;

  // An explicit version that is not ours is a save from an incompatible
  // build: reject it whole rather than reinterpret another schema. A missing
  // version is a pre-versioning save and migrates by field presence.
  const version = raw.version;
  if (version !== undefined && version !== null) {
    if (toInteger(version) !== HANGAR_WAR_VERSION) return null;
  }

  const hangar = parseHangar(raw.hangar);
  if (hangar === null) return null;

  const payload: HangarWarPayload = {
    version: HANGAR_WAR_VERSION,
    seed:
      typeof raw.seed === 'number' && Number.isFinite(raw.seed)
        ? normaliseSeed(raw.seed)
        : 0,
    hangar,
    ring: parseRing(raw.ring),
    pendingAttacks: parsePendingAttacks(raw.pendingAttacks),
    bestScore: toNonNegativeInteger(raw.bestScore),
  };

  // The frontier clock's position (AH-0MVUXCBBK004EJIP) is an **additive**
  // field: a save written before the between-sortie tick landed simply has no
  // `frontierTick`, so it is omitted here (rather than defaulted) and absence
  // reads as tick `0`. That keeps field-presence migration exact and needs no
  // schema version bump.
  const frontierTick = toInteger(raw.frontierTick);
  if (frontierTick !== null && frontierTick >= 0) {
    payload.frontierTick = frontierTick;
  }

  return payload;
}

/**
 * Builds the payload a brand-new hangar war starts from.
 *
 * The fleet starts minimal — **one basic hull and no slot weapon**
 * (AH-0MXBCFE36007SV9C, superseding the randomised-starter grant of parent
 * AH-0MWW69GDL002OQV6). A fresh war owns no catalogue weapon, records no
 * starter and auto-equips nothing: the very first deployment flies only the
 * ship's always-mounted `cannon`, and `spread` (like every other catalogue
 * weapon) must be bought and equipped like any other. The seed still normalises
 * like every seeded stream so replays stay deterministic, but no starter is
 * drawn from it. The ring is empty at {@link DEFAULT_RING_INDEX} (its hexes are
 * generated by the ring model, AH-0MVUXC9KG008G80Y, not invented here).
 *
 * @param seed — any finite number; normalised like every seeded stream.
 * @returns a fresh payload (safe for the caller to mutate).
 */
export function createDefaultPayload(seed: number = 0): HangarWarPayload {
  const normalised = normaliseSeed(seed);
  return {
    version: HANGAR_WAR_VERSION,
    seed: normalised,
    hangar: {
      bankedMinerals: 0,
      bankedCores: 0,
      unlockedHulls: [DEFAULT_HULL_ID],
      // No free slot weapon: a fresh war owns no catalogue weapon
      // (AH-0MXBCFE36007SV9C); the only free weapon is the always-mounted
      // `cannon`, which consumes no hangar slot.
      unlockedWeapons: [],
      ownedModifiers: [],
      // A fresh fleet owns no power-ups (parent AH-0MWKT12BT001106T): the
      // canonical set is empty, so the first power-up comes from a purchase.
      unlockedPowerUps: [],
      // A fresh fleet has bought no weapon evolutions (AH-0MX4WTJVP009TPT5):
      // nothing fuses until an evolution is bought in the hangar.
      unlockedEvolutions: [],
      // No starter weapon is recorded: a fresh war is granted no free slot
      // weapon (AH-0MXBCFE36007SV9C), so `starterWeaponId` stays absent.
      activeHull: DEFAULT_HULL_ID,
      activeLoadout: {
        // Nothing is auto-equipped, so the first sortie is cannon-only.
        startingWeapons: [],
        modifiers: [],
      },
    },
    ring: { ringIndex: DEFAULT_RING_INDEX, hexes: [] },
    pendingAttacks: [],
    bestScore: 0,
    // A fresh war has not been ticked yet (AH-0MVUXCBBK004EJIP).
    frontierTick: 0,
  };
}

/**
 * The outcome of buying one permanent level through the versioned store's
 * write path (AH-0MWI5AG1X0007XZH).
 *
 * Deliberately payload-shaped rather than hangar-shaped: the raised level and
 * the spent currency land in **one** payload, so a screen persists the upgrade
 * with the store's existing `saveHangarWarPayload` and can never save the
 * levels without the purchase (or the reverse).
 */
export interface HangarUpgradeOutcome {
  /** Whether the upgrade happened. */
  readonly ok: boolean;
  /** The first blocking reason (`null` when {@link ok}). */
  readonly reason: UpgradeRefusal | null;
  /** What was spent (the zero price on refusal). */
  readonly spent: HangarPrice;
  /**
   * The war after the upgrade — a fresh object; the input payload is never
   * mutated. On refusal the hangar is still a fresh, normalised copy carrying
   * the same state, so a caller can always render {@link reason}.
   */
  readonly payload: HangarWarPayload;
}

/**
 * Buys the next permanent level of an owned level-bearing weapon or power-up
 * and returns the war carrying it (parent AH-0MWHW4ALS0039JFU AC2).
 *
 * The purchase rule itself stays the **one** pure economy rule
 * (`buyUpgrade` in `./hangarEconomy`): this function only feeds it the fleet's
 * persisted levels ({@link hangarPermanentLevels}) and writes the raised
 * snapshot back through {@link withPermanentLevels}, so the hangar's saved
 * state is exactly what the run path's `getWeaponLevels()`/`getPowerUpLevels()`
 * read at deploy time. Buying never touches temporary/timed stacks — those are
 * run-scoped field-pickup state and no hangar rule can reach them (AC2).
 *
 * Pure and total: the input payload is never mutated, a refusal spends nothing,
 * and a refused/unknown id changes no level. Persisting the result is the
 * caller's one `saveHangarWarPayload` call.
 *
 * @param payload — the persistent war payload (read only).
 * @param id — the owned weapon/power-up id to upgrade.
 * @param context — the purchase context (ring parity with `buy`).
 * @param options — forwarded to `buyUpgrade` (`equipOnUpgrade` auto-fits an
 *   upgraded weapon; default off keeps the level-only rule).
 * @returns the purchase outcome and the payload to persist.
 */
export function buyHangarUpgrade(
  payload: HangarWarPayload,
  id: string,
  context: HangarPurchaseContext,
  options: UpgradeOptions = {},
): HangarUpgradeOutcome {
  const result = buyUpgrade(
    payload.hangar,
    id,
    hangarPermanentLevels(payload.hangar),
    context,
    options,
  );
  return {
    ok: result.ok,
    reason: result.reason,
    spent: result.spent,
    payload: {
      ...payload,
      hangar: withPermanentLevels(result.hangar, result.levels),
    },
  };
}

/**
 * Loads the persisted hangar-war payload (hangar + ring, one key).
 *
 * @param storage - Storage adapter (defaults to localStorage).
 * @returns The migrated payload, or `null` when absent/corrupt/unusable.
 */
export function loadHangarWarPayload(
  storage: HangarWarStorage | null = defaultStorage(),
): HangarWarPayload | null {
  if (!storage) return null;
  let raw: string | null;
  try {
    raw = storage.getItem(HANGAR_WAR_STORAGE_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    return parseHangarWarPayload(JSON.parse(raw));
  } catch {
    // Corrupt JSON (or a read that returned junk) degrades to "no save"
    // rather than crashing the hangar/ring screens.
    return null;
  }
}

/**
 * Persists the hangar-war payload (overwriting any previous save).
 *
 * The write is stamped with {@link HANGAR_WAR_VERSION}, so a caller can never
 * persist an older schema marker.
 *
 * @param payload - The payload to store.
 * @param storage - Storage adapter (defaults to localStorage).
 * @returns True when it was written.
 */
export function saveHangarWarPayload(
  payload: HangarWarPayload,
  storage: HangarWarStorage | null = defaultStorage(),
): boolean {
  if (!storage) return false;
  // Omit an empty saved-build list on write (AH-0MWL8C6FE008G1E7): the field
  // is additive and its absence reads as "no saved builds", so a save with
  // nothing saved round-trips byte-for-byte rather than gaining an empty array.
  // Omit an empty owned-plans record for the same reason (parent
  // AH-0MX6S3ZQ1009CRMS): absence reads as "owns no plan".
  const { savedBuilds, ownedPlans, paidBuilds, ...hangarWithoutEmptyFields } =
    payload.hangar;
  const hangar = {
    ...hangarWithoutEmptyFields,
    ...(savedBuilds !== undefined && savedBuilds.length > 0
      ? { savedBuilds }
      : {}),
    ...(ownedPlans !== undefined &&
    (ownedPlans.weapons.length > 0 || ownedPlans.powerUps.length > 0)
      ? { ownedPlans }
      : {}),
    // The paid-build prices are omitted when nothing was paid, so a save with
    // no explicit build round-trips byte-for-byte (parent AH-0MXB0G6V4002V0Z4).
    ...(paidBuilds !== undefined && paidBuilds.length > 0
      ? { paidBuilds }
      : {}),
  };
  try {
    storage.setItem(
      HANGAR_WAR_STORAGE_KEY,
      JSON.stringify({ ...payload, hangar, version: HANGAR_WAR_VERSION }),
    );
    return true;
  } catch {
    return false;
  }
}

/**
 * Clears the persisted hangar war (a fresh campaign). Safe when absent.
 *
 * @param storage - Storage adapter (defaults to localStorage).
 */
export function clearHangarWarPayload(
  storage: HangarWarStorage | null = defaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.removeItem(HANGAR_WAR_STORAGE_KEY);
  } catch {
    // Nothing to do — an unavailable storage has no save to clear.
  }
}

/** Whether a usable hangar-war save exists (drives "continue the war" UI). */
export function hasHangarWarPayload(
  storage: HangarWarStorage | null = defaultStorage(),
): boolean {
  return loadHangarWarPayload(storage) !== null;
}
