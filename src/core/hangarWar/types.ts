/**
 * Hangar-war persisted-payload and storage contracts
 * (AH-0MVUXC074005IGXZ, part of **Build Candidate D — Hangar War**).
 *
 * Design of record: `docs/OUTER_LOOP_CANDIDATES.md` — Candidate D,
 * *Persistence and save model*. Both outer-loop axes (the hangar and the hex
 * ring) live in **one** versioned `localStorage` payload so a defence result
 * can never be written without the hangar state it depends on.
 *
 * These are **contract types only** — no parsing, no defaults and no storage
 * access live here. The versioned store, its defensive parser and its
 * migration (AH-0MVUXC0M5007LCGV) implement against these types, and the
 * shared fixtures/tests in this folder (`fixtures.ts`, `storage.ts`) are built
 * from them, so the payload shape is defined exactly once.
 *
 * @module src/core/hangarWar/types
 */

import type { PowerUpId } from '../../powerups/types';
import type { WeaponId } from '../../utils/weapons';

/**
 * Minimal key/value storage the hangar-war payload reads and writes through.
 *
 * Deliberately structural (identical in shape to `CheckpointStorage`) so a
 * future backend — or an in-memory fake in a test — can be injected without
 * the store knowing which it is (GDD §6.6: `localStorage` only today, no
 * backend call from the game).
 */
export interface HangarWarStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/**
 * One purchased permanent level of a level-bearing weapon or power-up
 * (parent AH-0MWHW4ALS0039JFU, AC2).
 *
 * The row vocabulary is the run path's own (`Player.getWeaponLevels()` /
 * `getPowerUpLevels()`), so the hangar's persisted state and the run's
 * permanent-level model can never drift apart. Only level-bearing permanent
 * kinds appear here: a consumable (a charge pool) and the field-pickup-only
 * kind have no permanent level to raise and are never stored as one
 * (producer Q2 = (a), AC5).
 */
export interface HangarWeaponLevelRow {
  /** The shipped weapon whose permanent level was bought. */
  readonly id: WeaponId;
  /**
   * The bought permanent level, in the run path's absolute vocabulary:
   * `2`..`MAX_PERMANENT_LEVEL` for a row this build wrote (the first purchase
   * raises the base `1` → `2`). A legacy `1` row is still accepted, but it is
   * the unupgraded base and grants nothing extra (AH-0MWKV6F26008X1T3).
   */
  readonly level: number;
}

/** One purchased permanent power-up level ({@link HangarWeaponLevelRow} twin). */
export interface HangarPowerUpLevelRow {
  /** The shipped power-up whose permanent level was bought. */
  readonly id: PowerUpId;
  /**
   * The bought permanent level, in the run path's absolute vocabulary:
   * `2`..`MAX_PERMANENT_LEVEL` for a row this build wrote; `1` is the
   * unupgraded base (accepted from an older save).
   */
  readonly level: number;
}

/**
 * The mineral price actually paid for one **currently built** weapon
 * (parent AH-0MXB0G6V4002V0Z4 AC4).
 *
 * A weapon build is the repeatable per-sortie `equipWeapon` purchase — 50 %
 * (floored) of the plan's mineral price, with no core component. A row
 * records what that live build cost so `unequipWeapon` can credit exactly the
 * same amount and an equip→unequip round trip is price-neutral (no money
 * printing).
 *
 * Only **explicitly paid** builds appear here. A plan-included first build and
 * a hex-granted build cost nothing, so they get no row and unequipping them
 * refunds `0` (a legacy starter likewise refunds `0`). A paid row is dropped when its
 * build is scrapped (`unequipWeapon`) or spent (`consumeDeployedShip`), so the
 * list only ever describes builds the fleet still owns.
 */
export interface HangarPaidBuildRow {
  /** The shipped weapon whose build was paid for. */
  readonly id: WeaponId;
  /** The minerals actually paid for this build (`equipPrice`, never cores). */
  readonly minerals: number;
}

/**
 * The weapon and level-bearing power-up **plans** the fleet has bought
 * (parent AH-0MX6S3ZQ1009CRMS).
 *
 * A plan is the permanent, one-off purchase of the *ability* to build a kind;
 * building/equipping that kind for a sortie is a separate, repeatable, cheaper
 * action (the hangar economy owns both prices). The record is keyed by kind
 * because a weapon id and a power-up id are separate vocabularies and must never
 * be confused.
 *
 * **Additive and optional on purpose:** a save written before plans landed has
 * no such field, and absence reads as "owns no plan". The store migrates it by
 * field presence without a schema-version bump and grandfathers any kind the
 * save already owns (or holds a permanent level row for) into plan ownership, so
 * no existing unlock is lost. The field is omitted on write when it carries
 * nothing, so an old save round-trips byte-for-byte.
 */
export interface HangarOwnedPlans {
  /** Owned weapon plans (shipped weapon ids). */
  weapons: string[];
  /** Owned level-bearing power-up plans (shipped power-up ids). */
  powerUps: string[];
}

/** The starting loadout the fleet deploys with (resolved from unlocks). */
export interface HangarLoadout {
  /** Starting weapon ids carried into a deployment. */
  startingWeapons: string[];
  /** Permanent modifier ids applied to the hull. */
  modifiers: string[];
  /**
   * Installed **level-bearing** power-up ids (optional, tri-state).
   *
   * A power-up is a permanent passive upgrade rather than a flown slot, so the
   * selection decides **which** owned kinds a deployment installs:
   *
   * - `undefined` — a save written before this field landed (or a fleet that
   *   never curated it): install **every** owned level-bearing power-up, which
   *   is the behaviour before the selection existed. Absence is legal and is
   *   never defaulted to `[]`, so an old save round-trips byte-for-byte and is
   *   migrated by field presence with no schema version bump.
   * - `[]` — a deliberate empty selection: install none.
   * - a populated list — install exactly these ids. `resolveActiveLoadout`
   *   filters it to owned, catalogue-known, level-bearing kinds, so a corrupt
   *   save can never install an unowned or non-level-bearing power-up.
   *
   * The combined selected weapons + power-ups still respect the shared
   * six-slot cap at grant time; the screen model applies the same cap so the
   * displayed loadout equals the granted one (assumption A3).
   */
  powerUps?: string[];
}

/**
 * A saved ship configuration — a named snapshot of the fleet's equipped hull,
 * starting weapons, modifiers, and the permanent levels that build relies on
 * (AH-0MWL8C6FE008G1E7).
 *
 * Saving captures the **currently equipped** set so re-applying it purchases
 * and equips every missing part in one action. The build is immutable once
 * saved: to change it the player deletes and re-saves with a new name.
 *
 * Level rows record the permanent levels this build **relies on** at save time;
 * re-applying tops those levels up (never down) so the fleet deploys identically.
 */
export interface SavedShipBuild {
  /** Stable build id (scene-supplied, survives rename, stable across saves). */
  readonly id: string;
  /** Display name the player chose (trimmed, non-empty, bounded length). */
  readonly name: string;
  /** The hull the build deploys with (the hangar's `activeHull` at save time). */
  readonly hullId: string;
  /** The starting weapons the build carries (at save time). */
  readonly startingWeapons: readonly string[];
  /** The permanent modifiers the build flies (at save time). */
  readonly modifiers: readonly string[];
  /**
   * The permanent weapon levels the build relies on, captured at save time.
   *
   * Only the kinds this build uses appear here; re-applying tops those levels
   * up (never down) so the fleet deploys identically. Absence means no weapon
   * levels were bought — the build deploys at base.
   */
  readonly weaponLevels?: readonly { readonly id: string; readonly level: number }[];
  /**
   * The permanent power-up levels the build relies on, captured at save time.
   *
   * Same semantics as {@link weaponLevels}: only the kinds this build uses,
   * topped up on apply, absent when none were bought.
   */
  readonly powerUpLevels?: readonly { readonly id: string; readonly level: number }[];
}

/**
 * The exact ship a deployment flew — the identity a battle's outcome spends
 * (parent AH-0MWL5PAP2001XYYF).
 *
 * The hull plus the **resolved** active loadout is what a deployment launches
 * with, so it is also what consumption removes on win or loss. It is a
 * structural record (not a class) because it crosses the pure core/scene seam:
 * `PlayScene`, the gym's `captureHex` and the capture cycle all pass the same
 * shape. The starter hull is always owned, and a legacy war's resolved starter
 * weapon is protected, so neither is ever removed however it appears here.
 */
export interface DeployedShip {
  /** The hull that flew (the hangar's resolved `activeHull`). */
  readonly hullId: string;
  /** The resolved starting weapons the ship deployed with. */
  readonly startingWeapons: readonly string[];
  /** The resolved permanent modifiers the ship deployed with. */
  readonly modifiers: readonly string[];
  /**
   * The resolved level-bearing power-ups the ship deployed with.
   *
   * Mirrors {@link HangarLoadout.powerUps}. Power-ups are **not** spent by
   * `consumeDeployedShip` (they are permanent level purchases), so this field
   * records what flew without feeding the consumption rule.
   */
  readonly powerUps?: readonly string[];
}

/** The persistent hangar: banked salvage and everything the player owns. */
export interface HangarState {
  /** Banked minerals (the primary salvage currency). */
  bankedMinerals: number;
  /** Banked mini-boss cores (the second salvage currency). */
  bankedCores: number;
  /** Owned hull ids (the first is always the basic hull). */
  unlockedHulls: string[];
  /** Starting weapons unlocked in the hangar. */
  unlockedWeapons: string[];
  /**
   * **Legacy** field, kept for migration only: the war's starter weapon id
   * (parent AH-0MWW69GDL002OQV6).
   *
   * Superseded by AH-0MXBCFE36007SV9C / AH-0MXBCFMZE008TDVZ: a fresh war is
   * granted no free slot weapon, so `createDefaultPayload` never writes this
   * field. It is read only by the legacy migration/resolve path
   * (`resolveStarterWeaponId`) so an old save that recorded a starter still
   * resolves it; ownership after migration comes from the ordinary
   * `unlockedWeapons` / `ownedPlans` record, never from this field.
   *
   * **Additive and optional on purpose:** a save written before the field
   * landed has no such field, and absence reads as the legacy starter `spread`
   * (the starter it already owns), so the store migrates it by field presence
   * without a schema version bump — the same pattern as `weaponLevels` /
   * `powerUpLevels` / `savedBuilds`. A legacy save is never re-rolled or
   * back-filled, so an old war keeps its starter and loadout untouched.
   */
  starterWeaponId?: string;
  /** Permanent modifiers owned. */
  ownedModifiers: string[];
  /**
   * Owned **power-up** ids — the canonical ownership record for the power-up
   * unlock kind (parent AH-0MWKT12BT001106T, producer Q2 = (ii)).
   *
   * Mirrors {@link unlockedWeapons}: the pure economy's `ownedIds`/
   * `ownsEntry` read it, and buying a power-up adds its id here. A persisted
   * `powerUpLevels` row still implies ownership (so no stored row is orphaned),
   * but this set is the authority. It is the hangar's own id vocabulary — the
   * same shipped `PowerUpId` the run path's `getPowerUpLevels()` rows use.
   *
   * **Additive and optional on purpose:** a save written before the power-up
   * kind landed has no such field, and absence reads as "owns none" (every
   * ownership read treats an absent set as empty), so the store migrates it by
   * field presence without a schema version bump — the same pattern as
   * `weaponLevels` / `powerUpLevels`. A fresh payload carries an explicit
   * empty array.
   */
  unlockedPowerUps?: string[];
  /**
   * Bought **weapon evolutions** — the canonical ownership record for the
   * evolution unlock kind (AH-0MX4WTJVP009TPT5 AC5).
   *
   * The ids are the authored `EvolvedWeaponId`s (`chain_ricochet`,
   * `cluster_barrage`, `fan_escort`) — deliberately **not** catalogue weapon
   * ids: an evolved weapon is resolved output, never a droppable or
   * level-upgradable catalogue row (`src/utils/weaponEvolutions.ts`), so the
   * purchase needs its own set rather than a row in `unlockedWeapons`.
   *
   * A bought evolution is a **prerequisite** for the fusion, not the fusion
   * itself: the resolver fuses it only while both halves are live, and the
   * owned tier still decides how long that survives.
   *
   * **Additive and optional on purpose:** a save written before evolutions were
   * purchasable has no such field, and absence reads as "nothing evolved" (every
   * ownership read treats an absent set as empty), so the store migrates it by
   * field presence without a schema version bump — the same pattern as
   * `unlockedPowerUps`. A fresh payload carries an explicit empty array.
   */
  unlockedEvolutions?: string[];
  /** The hull currently equipped for deployments. */
  activeHull: string;
  /** The resolved loadout the active hull deploys with. */
  activeLoadout: HangarLoadout;
  /**
   * Purchased permanent **weapon** levels, the hangar's own copy of the run
   * path's `Player.getWeaponLevels()` rows (parent AH-0MWHW4ALS0039JFU AC2).
   *
   * **Additive and optional on purpose:** a save written before buy-to-upgrade
   * landed has no such field, and absence reads as "no upgrade" (every owned
   * weapon deploys at its base level `1`), so the store migrates it by field
   * presence without a schema version bump — the same pattern as
   * `HexDefender.skills` and `HangarWarPayload.frontierTick`. The rows are
   * omitted on write when they carry nothing, so a save round-trips
   * byte-for-byte rather than gaining empty fields. A written row is always an
   * **effective** level above the base (the first purchase records `2`,
   * AH-0MWKV6F26008X1T3).
   */
  weaponLevels?: HangarWeaponLevelRow[];
  /**
   * Purchased permanent **power-up** levels, the `getPowerUpLevels()` twin of
   * {@link weaponLevels}.
   *
   * Additive and optional on purpose, exactly like `weaponLevels`: absence
   * means "no upgrade", the field is migrated by presence and it is omitted on
   * write when empty. **Ownership lives in `unlockedPowerUps`** (the canonical
   * set); a level row records the bought level only. A persisted row still
   * implies ownership (the economy's `costToUpgrade` reads the set ∪ a row), so
   * no stored row is orphaned, but the set is the authority — never the row.
   */
  powerUpLevels?: HangarPowerUpLevelRow[];
  /**
   * The mineral price actually paid for each live weapon **build**, keyed by
   * weapon id (parent AH-0MXB0G6V4002V0Z4 AC4).
   *
   * A weapon build is a repeatable per-sortie purchase, so the fleet must
   * remember what each one cost to refund it exactly on unequip. Only
   * explicitly paid builds appear: the starter, plan-included and hex-granted
   * builds are free and refund `0`.
   *
   * **Additive and optional on purpose:** absence reads as "no paid builds",
   * the field is migrated by presence and it is omitted on write when empty,
   * so a pre-feature save round-trips byte-for-byte with no schema-version
   * bump — the same pattern as `weaponLevels` / `ownedPlans`.
   */
  paidBuilds?: HangarPaidBuildRow[];
  /**
   * The weapon and level-bearing power-up **plans** the fleet has bought
   * (parent AH-0MX6S3ZQ1009CRMS).
   *
   * The plan is the permanent ability to build a kind; the built kind itself
   * lives in {@link unlockedWeapons} / {@link unlockedPowerUps} and is what a
   * sortie spends. Ownership of the plan therefore survives a sortie while the
   * build does not.
   *
   * **Additive and optional on purpose:** absence reads as "owns no plan" and a
   * save that already owns a kind is grandfathered into plan ownership by the
   * store, so the field migrates by presence with no schema-version bump and no
   * existing unlock is lost. It is omitted on write when empty so a save
   * round-trips byte-for-byte. Read it through `ownsPlan` in
   * `hangarEconomy.ts` — never re-derive it in a scene or gym.
   */
  ownedPlans?: HangarOwnedPlans;
  /**
   * Named saved ship configurations the player can re-apply to purchase and
   * equip every part in one action (AH-0MWL8C6FE008G1E7).
   *
   * **Additive and optional on purpose:** a save written before saved builds
   * landed has no such field, and absence reads as an empty list, so the store
   * migrates it by field presence without a schema version bump — the same
   * pattern as `weaponLevels` / `powerUpLevels` / `frontierTick`. It is
   * omitted on write when empty so a save round-trips byte-for-byte.
   *
   * **Survives a war reset** (producer decision): `restartHangarWar` threads
   * `savedBuilds` through beside `bestScore`, because saved configurations are
   * a "what you own" meta-layer rather than war progress.
   *
   * Unbounded in number — no cap, only a delete affordance to keep the list
   * manageable.
   */
  savedBuilds?: SavedShipBuild[];
}

/**
 * A defending bot's special skill: a flat rating bonus against **one boss
 * type** (AH-0MVWZYJ740037EZ1).
 *
 * Design of record: `docs/OUTER_LOOP_CANDIDATES.md` Candidate D — *Known-ahead
 * intel and anti-checklist mitigations*, "upgraded bots with special skills …
 * more effective against certain enemy or boss types, so what the player
 * leaves behind is a composition decision, not a number".
 *
 * A skill is **stored data**, never a rule: it is persisted on the defending
 * bot (`HexDefender.skills`) and enters the pure resolver as one more number
 * (a flat bonus) keyed by an attacker type. `bossType` is the generated boss
 * identity of the attacking neighbour hex
 * (the seed-aware `ringDefinitionsFor` generator), so no new enemy taxonomy is authored.
 */
export interface DefenceSkill {
  /** Stable skill id (also the dedupe key when hull and modifier agree). */
  id: string;
  /** Display name shown in the report and the map intel. */
  name: string;
  /** The boss identity this skill is trained against. */
  bossType: string;
  /** Flat rating bonus added to the defender when the boss type matches. */
  bonus: number;
}

/**
 * The run's permanent-upgrade snapshot at the boss-victory moment — the raw
 * rows `Player.getWeaponLevels()`, `Player.getPowerUpLevels()` and
 * `PowerUpLevelStore.snapshotConsumablePools()` produce
 * (parent AH-0MWH42DWQ004SAOJ).
 *
 * The rows are the **raw** run state (levels/charges), never pre-computed
 * buckets: bucket arithmetic stays in the one reducer (defenderStatBuckets
 * in `./hangarEconomy`), and the normaliser `snapshotDefenderUpgrades` in the
 * same module cleans the rows for storage, so a stored number can never
 * disagree with the formula. The consumable-pool rows are structurally
 * compatible with `ConsumablePoolSnapshot` (the extra recharge fields are
 * ignored here).
 */
export interface DefenderUpgradeSnapshot {
  /** Permanent weapon levels (any shipped weapon → firepower). */
  readonly weaponLevels: ReadonlyArray<{
    readonly id: WeaponId;
    readonly level: number;
  }>;
  /** Permanent power-up levels (defensive kinds → armour, others → systems). */
  readonly powerUpLevels: ReadonlyArray<{
    readonly id: PowerUpId;
    readonly level: number;
  }>;
  /** Owned consumable charges (defensive charges → armour, others → systems). */
  readonly consumablePools: ReadonlyArray<{
    readonly id: PowerUpId;
    readonly charges: number;
  }>;
}

/** The bot left defending a held hex (derived rating, never a live battle). */
export interface HexDefender {
  /** Hull the defending bot flies. */
  hullId: string;
  /**
   * Defence strength: the hull's rating from its hangar upgrades **plus** the
   * run's permanent-upgrade contribution snapshot at capture time
   * (AH-0MWH42DWQ004SAOJ); a defender with no snapshot rates at the hull.
   */
  defenceRating: number;
  /** Salvage banked at the hex. */
  bankedMinerals: number;
  /**
   * The bot's special skills, granted by the hull flown and/or a purchased
   * modifier (AH-0MVWZYJ740037EZ1).
   *
   * **Additive and optional on purpose:** a save written before defending-bot
   * skills landed has no such field, and absence reads as "no skills" (the
   * resolver applies no bonus), so the store migrates it by field presence
   * without a schema version bump — the same pattern as
   * `HangarWarPayload.frontierTick`.
   */
  skills?: readonly DefenceSkill[];
  /**
   * The run's permanent-upgrade snapshot the bot was left with when its hex
   * was captured — raw weapon levels, permanent power-up levels and owned
   * consumable charges (parent AH-0MWH42DWQ004SAOJ).
   *
   * **Additive and optional on purpose:** a save written before the
   * capture-cycle snapshot landed has no such field, and absence reads as
   * "no upgrades" (the resolver adds nothing), so the store migrates it by
   * field presence without a schema version bump — the same pattern as
   * `skills`. The rows are the raw run state; the economy normaliser
   * `snapshotDefenderUpgrades` cleans them for storage.
   */
  upgradeSnapshot?: DefenderUpgradeSnapshot;
}

/** One hex of the ring, with its known-ahead intel and current state. */
export interface HexState {
  /** Stable hex id (also the boss/grant reference for the hex). */
  id: string;
  /** Axial hex coordinate `q`. */
  q: number;
  /** Axial hex coordinate `r`. */
  r: number;
  /** Whether the player currently holds this hex. */
  held: boolean;
  /** Frontier aggression at this hex (rises between runs). */
  aggression: number;
  /** The bot defending the hex, or `null` when it is unheld. */
  defender: HexDefender | null;
  /** Whether this hex's boss has been defeated. */
  bossDefeated: boolean;
  /** The weapon/upgrade this hex grants once its boss is beaten. */
  grantedWeapon: string | null;
  /**
   * True once an authored **contract** on this hex has been fulfilled
   * (post-MVP Hangar War, AH-0MWEW58WD003NFXS, producer answer Q2 = a).
   *
   * Additive and optional on purpose: a save written before contracts landed
   * has no such field, and absence reads as "not fulfilled", so the store
   * migrates it by **field presence** without a schema-version bump. It is also
   * the replay guard: the bonus is banked only while this is not `true`, so a
   * replay can never double-count it.
   */
  contractFulfilled?: boolean;
  /**
   * Fortress progress: the capture passes recorded against this hex so far
   * (post-MVP Hangar War, AH-0MWEW5I1F006CLCH, producer answer Q3 = a).
   *
   * A `fortress` landmark needs **two** capture passes before the hex is held;
   * an ordinary hex needs one and never carries the field. Additive and
   * optional on purpose: a save written before landmarks landed has no such
   * field, and absence reads as `0` passes, so the store migrates it by **field
   * presence** without a schema-version bump. Ring geometry and the `6 × n`
   * generator are untouched by it.
   */
  capturePasses?: number;
}

/** The current hex ring around the hangar. */
export interface HexRingState {
  /** Ring index (1 = the first ring of six hexes). */
  ringIndex: number;
  /** The ring's hexes; a partial ring is a subset, never discarded. */
  hexes: HexState[];
}

/** An attack the AI has queued against a held hex (resolved next sortie). */
export interface PendingAttack {
  /** The attacked hex's id. */
  hexId: string;
  /** Attacking force (compared against the defender rating). */
  force: number;
}

/**
 * The complete persisted hangar-war payload — one versioned key for the
 * hangar **and** the ring.
 */
export interface HangarWarPayload {
  /** Schema version (bumped on an incompatible shape change). */
  version: number;
  /** Deterministic resolution seed for the hangar war. */
  seed: number;
  /** The persistent hangar. */
  hangar: HangarState;
  /** The hex ring around the hangar. */
  ring: HexRingState;
  /** AI attacks queued for the next sortie. */
  pendingAttacks: PendingAttack[];
  /** Best score recorded across deployments. */
  bestScore: number;
  /**
   * Frontier ticks elapsed — the aggression clock's position, advanced by one
   * on every between-sortie tick (AH-0MVUXCBBK004EJIP).
   *
   * **Additive and optional on purpose:** a save written before the
   * between-sortie tick landed has no such field, and absence reads as `0`
   * (`frontierClockFor` in `./hexDefence`), so the parser migrates it by field
   * presence without a schema version bump.
   */
  frontierTick?: number;
}
