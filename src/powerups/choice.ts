/**
 * Pluggable power-up choice strategy (GDD §4.5, AH-0MUBVGI62004ED9Q).
 *
 * When the ship's hold fills, the game pauses and offers a small set of
 * power-ups to choose from. This module owns the *selection policy* — which
 * options are offered — behind a small `ChoiceStrategy` interface, so the
 * policy can be swapped (random, weighted, scripted, …) without changing the
 * choice scene or the PlayScene wiring.
 *
 * **Ring-availability input (parent AH-0MXCGXMUC009G97Q):** in a Hex War
 * deployment the base pool is narrowed by `ChoiceContext.ringEligibleIds`,
 * resolved once from the one rule in `src/core/hangarWar/availability.ts`
 * (`availableDropIdsAtRing` / `isDropAvailableAtRing`): at ring `N` only
 * `cannon` plus purchasable catalogue entries with `minRing <= N`,
 * catalogue-less power-ups and the slot-exempt `extra_life`/`mystery_ufo`/
 * `reset` kinds are offered (owned level-up/charge offers stay because an
 * owned kind is ring-available by construction). A Skirmish and every gym pass
 * no set, so their candidate list, weights and draw sequence are unchanged
 * (gym↔game parity).
 *
 * The default strategy draws `count` **distinct** entries at weighted random
 * from the candidate list — the base drop pool (every power-up and every
 * collectable weapon drop, i.e. the drop catalogue minus the `reset` utility
 * and minus the catalogue entries flagged
 * {@link PowerUpEntry.fieldPickupOnly field-pickup-only})
 * with each owned item's base entry replaced by its level-up offer (see
 * {@link buildChoiceCandidates}) — degrading gracefully (returning fewer
 * options) when the list cannot supply the requested count. Owned level-up
 * offers (`weapon-level`/`power-up-level`/`power-up-charge`) carry a 1.35×
 * weight
 * ({@link OWNED_UPGRADE_BONUS_WEIGHT}) while unowned base entries keep 1.0×,
 * so an owned upgrade appears 35% more often than it would under a uniform
 * draw (AH-0MUY47W62005FF74; retuned 1.1×→1.25× then 1.25×→1.35× by
 * AH-0MVCFB00Y004AQ2Z).
 *
 * @module src/powerups/choice
 */

import {
  POWER_UP_CATALOGUE,
  WEAPON_DROP_IDS,
  isFieldPickupOnly,
  isRewardableWhenOwned,
  isWeaponDrop as isWeaponDropId,
  type DropId,
  type PowerUpId,
  type WeaponDropId,
} from './types';
import type { WeaponId } from '../utils/weapons';
import { weaponLevelChangeCopy } from '../utils/weaponLevels';
import { summarisePowerUpLevelChange, isConsumablePowerUpId, resolveConsumableRechargeTime } from './powerUpLevels';
import { getDropDescription } from './dropDescriptions';
import { isWithinSlotPool, resolveSlotState } from './slots';
import { POWER_UP_SLOT_CAP } from '../core/constants';
import { drawWithCategoryGuarantee } from './categoryDraw';

// ── Pool ────────────────────────────────────────────────────────────

/**
 * Every drop the hold-full choice can offer: the **whole** drop catalogue —
 * all seventeen power-ups plus every collectable weapon drop — minus the two
 * deliberate, documented exclusions:
 *
 * - the `reset` utility drop, which removes weapons rather than granting one;
 * - every kind flagged
 *   {@link PowerUpEntry.fieldPickupOnly field-pickup-only} (`extra_life`
 *   today): Extra Life leaves **every** reward surface but stays a working
 *   field pickup (parent AH-0MW10ZVLH005IJRM AC4, AH-0MW3MLV2V001NWBR).
 *
 * Both exclusions are **data**: this list is derived from the catalogue and
 * {@link WEAPON_DROP_IDS} at module load, so a newly shipped power-up or
 * weapon can never silently go missing from the choice again
 * (AH-0MVI4KTD8000FBJ7) while a field-pickup-only kind can never be re-listed
 * here by hand. The field-pickup-only half is the single documented exclusion
 * for Extra Life: the regression test in `__tests__/choice.test.ts` and the
 * game↔gym parity guard in `../scenes/core/choicePool.parity.test.ts` both
 * spell the two exclusions out, so a genuinely missing entry still fails.
 * There is deliberately **no** unlock-state gating: every drop is a candidate
 * in the game and in every gym, because both consume this one pool (gym↔game
 * parity, AH-0MUGZDTFX004RBD1).
 */
export const CHOICE_POOL: readonly DropId[] = [
  // Every power-up except the field-pickup-only kinds (Extra Life today),
  // in catalogue order — shield → strike.
  ...(Object.keys(POWER_UP_CATALOGUE) as PowerUpId[]).filter(
    (id) => !isFieldPickupOnly(id),
  ),
  // Collectable weapon drops: every weapon except the Reset utility, in
  // catalogue order — spread → heavy_slug.
  ...WEAPON_DROP_IDS.filter((id) => id !== 'reset'),
];

// ── Option model ────────────────────────────────────────────────────

/**
 * The kind of option offered:
 * - `'powerup'` — a power-up grant (any catalogue power-up),
 * - `'weapon'` — a collectable weapon drop (grant \*or\* re-activate),
 * - `'weapon-level'` — a permanent level-up of a weapon the player already
 *   owns (parent AH-0MUPMPCB2009J54J),
 * - `'power-up-level'` — a permanent level-up of a power-up the player
 *   already owns (parent AH-0MUU2QJE2007JNR6),
 * - `'power-up-charge'` — **one charge** of a permanently-owned **consumable**
 *   (Shield, Thorn Field, Phase Shift, Teleport, Force Field, Mystery UFO).
 *   A consumable never levels up: its charge pool regenerates on a
 *   level-derived interval, so the hold-full pool offers a charge instead of
 *   a `'power-up-level'` option for that kind (parent AH-0MVTQMREN009DSFW AC5,
 *   child AH-0MVUXH35J002WSAB AC1).
 */
export type ChoiceOptionKind =
  | 'powerup'
  | 'weapon'
  | 'weapon-level'
  | 'power-up-level'
  | 'power-up-charge';

/** One option offered by the hold-full choice. */
export interface ChoiceOption {
  /** The drop id presented (power-up or weapon). */
  id: DropId;
  /** Human-readable display name. */
  name: string;
  /** Whether the option is a power-up, a weapon drop or a level-up. */
  kind: ChoiceOptionKind;
  /**
   * For `'weapon-level'`/`'power-up-level'` options: the level this option
   * grants (the current level + 1). Absent for power-up/weapon options, and
   * deliberately absent for `'power-up-charge'`: a charge grants no level
   * (AH-0MVUXH35J002WSAB AC3).
   */
  level?: number;
  /**
   * Optional change summary describing what improves at this level
   * (e.g. `"+1 Projectiles, +15% Bullet size"`), followed by the changed
   * upgrade variables' spec descriptions for weapon-level offers
   * (AH-0MXHFLEH6000X3G3). Populated for
   * weapon-level, power-up-level and owned base-pool offers, and for the
   * consumable charge offer, where it states the granted charge and its
   * level-derived regeneration interval (AH-0MVUXH35J002WSAB AC2).
   */
  changeSummary?: string;
  /**
   * Optional one-line player-facing description of what the item does
   * (e.g. `"Adds a 3-bullet fan (−30°/0°/+30°)."`). Populated for **every**
   * option kind from the shared catalogue via {@link getDropDescription}, so
   * an unfamiliar offer is self-explanatory and the overlay copy can never
   * drift from the gym help (AH-0MV2N2591007UGPD · AC1/AC4).
   */
  description?: string;
  /**
   * Whether this option represents a brand-new item the player does
   * not yet own. Set for base-pool weapons and power-ups the player
   * has never collected.
   */
  isNew?: boolean;
}

/**
 * Player context for the choice pool. Used to offer weapon **and power-up**
 * level-ups that reflect the run's current levels (AC1/AC2/AC6).
 */
export interface ChoiceContext {
  /**
   * Weapons the player has collected this run (id → current level ≥ 1). Only
   * genuine weapon drops are considered; the cannon and the Reset utility are
   * ignored.
   */
  weaponLevels?: ReadonlyArray<{ id: WeaponId; level: number }>;
  /**
   * Power-ups the player has collected this run (id → current level ≥ 1).
   * Optional and backward compatible: when omitted, base-pool power-ups
   * carry no `isNew` badge and no level-up offers are emitted. Supplied by
   * the hold-full choice once the power-up level store is wired
   * (AH-0MUU2QJE2007JNR6 AC6).
   */
  powerUpLevels?: ReadonlyArray<{ id: PowerUpId; level: number }>;
  /**
   * Power-up kinds with an **active temporary (field-pickup) stack** this run.
   * A temporary stack occupies a six-slot slot while it lasts (parent
   * AH-0MVLIJT3M005HPHF, producer Q4a), so it is part of the pool occupancy
   * the gate reads. Optional and backward compatible: when omitted the gate
   * sees permanent holdings only.
   */
  tempPowerUpIds?: readonly PowerUpId[];
  /**
   * Weapon-drop kinds with an **active temporary (field-pickup) stack** this
   * run. The weapon half of {@link ChoiceContext.tempPowerUpIds}.
   */
  tempWeaponIds?: readonly WeaponId[];
  /**
   * The ring-eligible drop ids of a Hangar War deployment (parent
   * AH-0MXCGXMUC009G97Q, resolved through `availableDropIdsAtRing`). When
   * supplied, a **base-pool** entry outside the set is skipped, so a reward
   * surface can only offer what the deployment's ring can field. Owned offers
   * (`weapon-level`/`power-up-level`/`power-up-charge`) are unaffected — they
   * are ring-available by construction. Absent for a Skirmish (no deployment)
   * and for every gym, so the no-ring candidate list, weights and draw
   * sequence are byte-identical to today.
   */
  ringEligibleIds?: ReadonlySet<DropId>;
  /**
   * The run's resolved equipment capacity (AH-0MY7ZD3S5007H4HE): a bay hull's
   * deployment carries the cap above the documented base. Supplied through
   * the same slot-snapshot shape the draw/collection gates feed; when
   * omitted the six-slot gate resolves at the base cap, so a Skirmish and
   * every gym are byte-identical to today.
   */
  cap?: number;
}

/** Weapon drops that can be levelled up (everything except the Reset utility). */
const LEVELABLE_WEAPON_IDS: readonly WeaponDropId[] = [
  'spread',
  'dual',
  'rapid',
  'wave_laser',
  'ricochet',
  'cluster',
  'options',
  'nova',
  'mortar',
  'arc',
  'quake',
  'depth_charge',
  // Net-new weapons are upgradable like every other weapon.
  'rear_guard',
  'broadside',
  'railgun',
  'shard_swarm',
  'heavy_slug',
];

/** Display names for the collectable weapon drops. */
const WEAPON_NAMES: Record<WeaponDropId, string> = {
  spread: 'Spread Shot',
  dual: 'Dual Shot',
  rapid: 'Rapid Fire',
  wave_laser: 'Wave Laser',
  ricochet: 'Ricochet',
  cluster: 'Cluster Missile',
  options: 'Options',
  nova: 'Nova',
  mortar: 'Mortar',
  arc: 'Arc',
  quake: 'Quake',
  depth_charge: 'Depth Charge',
  reset: 'Reset',
  rear_guard: 'Rear Guard',
  broadside: 'Broadside',
  railgun: 'Railgun',
  shard_swarm: 'Shard Swarm',
  heavy_slug: 'Heavy Slug',
};

/**
 * Whether a drop id is a weapon drop — delegates to the canonical guard in
 * `powerups/types` so a newly added weapon can never be mistaken for a
 * power-up here (AH-0MVCRBNO6003E1CH).
 */
export function isWeaponDrop(id: DropId): id is WeaponDropId {
  return isWeaponDropId(id);
}

/**
 * Whether an option is a weapon option (a weapon drop or a weapon level-up).
 * Power-up and power-up-level options are not weapon options.
 */
export function isWeaponOption(option: ChoiceOption): boolean {
  return option.kind === 'weapon' || option.kind === 'weapon-level';
}

/** Builds the display descriptor for a drop id. */
export function toChoiceOption(id: DropId): ChoiceOption {
  // Item copy is resolved from the shared catalogues so the overlay and the
  // gym help can never diverge (AC4).
  const description = getDropDescription(id);
  if (isWeaponDrop(id)) {
    return { id, name: WEAPON_NAMES[id], kind: 'weapon', description };
  }
  return {
    id,
    name: POWER_UP_CATALOGUE[id as PowerUpId].name,
    kind: 'powerup',
    description,
  };
}

// ── Level-up option builder ─────────────────────────────────────────

/**
 * Formats a regeneration interval for offer copy (`45 s`, `12.5 s`).
 *
 * @param seconds - The level-derived interval in seconds.
 */
function formatIntervalSeconds(seconds: number): string {
  const rounded = Math.round(seconds * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)} s`;
}

/**
 * Builds the charge-grant offer for a **permanently-owned consumable**
 * (AH-0MVUXH35J002WSAB AC1/AC2).
 *
 * A consumable never levels up — a hold-full reward adds one charge to a pool
 * that regenerates on a level-derived interval — so the offer is a
 * `'power-up-charge'`, not a `'power-up-level'`. The copy states both facts:
 * the shared catalogue description names the one-event effect ("one charge
 * absorbs one hit", …) and the detail line states the granted charge and the
 * interval the store will actually use, resolved through the store-free
 * `resolveConsumableRechargeTime` at the same resolver level
 * (`getUpgradeLevel`, i.e. reported level − 1) so copy and mechanics cannot
 * drift.
 *
 * @param id - The consumable power-up id.
 * @param level - The item's reported (effective) level, ≥ 1.
 * @returns The `'power-up-charge'` option.
 */
export function buildChargeOption(
  id: PowerUpId,
  level: number,
): ChoiceOption {
  const resolverLevel = Math.max(0, Math.floor(level) - 1);
  const interval = resolveConsumableRechargeTime(id, resolverLevel);
  const name = `${POWER_UP_CATALOGUE[id].name} Charge`;
  return {
    id,
    name,
    kind: 'power-up-charge',
    description: getDropDescription(id),
    changeSummary:
      interval > 0
        ? `+1 charge, regenerates every ${formatIntervalSeconds(interval)}`
        : '+1 charge',
  };
}

/**
 * Builds the option offered for an already-owned **power-up** (AH-0MVUXH35J002WSAB).
 *
 * Dispatches on the catalogue's `consumable` flag: a consumable is offered as
 * one **charge** ({@link buildChargeOption}), every other power-up as a
 * `'power-up-level'` (via {@link buildLevelUpOption}). The dispatch lives here
 * so no caller (hold-full pool, mini-boss reward) can re-derive it.
 *
 * A kind that opts out of owned rewards (`rewardableWhenOwned: false`,
 * parent AH-0MVY096RT006QMF4 AC5) yields **no** offer: its one event is
 * always available once permanently owned, so a charge (or level) would grant
 * nothing. The opt-out is catalogue data read through
 * {@link isRewardableWhenOwned}, never an id comparison, and the kind's
 * unowned base `★ New` entry is unaffected.
 *
 * A **field-pickup-only** kind (`fieldPickupOnly: true`, parent
 * AH-0MW10ZVLH005IJRM AC4) yields **no** offer either — this is the owned half
 * of the same exclusion that keeps it out of {@link CHOICE_POOL}: even if a
 * caller passes an owned Extra Life from the run's stores, it produces no
 * `power-up-level`/`power-up-charge`. The flag is read through
 * {@link isFieldPickupOnly}, so no reward builder branches on an id.
 */
function buildOwnedPowerUpOffer(
  id: PowerUpId,
  level: number,
): ChoiceOption | undefined {
  if (!Number.isFinite(level) || level < 1) return undefined;
  if (!POWER_UP_CATALOGUE[id]) return undefined;
  if (isFieldPickupOnly(id)) return undefined;
  if (!isRewardableWhenOwned(id)) return undefined;
  return isConsumablePowerUpId(id)
    ? buildChargeOption(id, level)
    : buildLevelUpOption(id, level);
}

/**
 * Builds the single level-up option for an owned item, offering
 * `level + 1`.
 *
 * This is the **one** code path that turns an owned permanent level into a
 * player-facing offer: the hold-full choice ({@link buildChoiceCandidates}),
 * the mini-boss reward ({@link buildOwnedLevelUpOptions}) and the mini-boss
 * wheel all use it, so the offered level, item description and change summary
 * can never drift between the surfaces (gym↔game parity — AH-0MVL9P2SF009QFON
 * AC3).
 *
 * A **consumable** has no endless level to offer: its own-offer dispatch
 * ({@link buildOwnedPowerUpOffer}) returns a `'power-up-charge'` instead, while
 * this builder keeps describing the level curve the consumable's
 * level-derived axes (cap, regeneration interval) descend with.
 *
 * Returns `undefined` when the id cannot be levelled as a drop: the permanent
 * cannon, the Reset utility, unknown power-ups, or a level below 1.
 *
 * @param id - The weapon drop or power-up id being upgraded.
 * @param level - The item's current permanent level (≥ 1).
 * @returns The `weapon-level`/`power-up-level` option, or `undefined`.
 */
export function buildLevelUpOption(
  id: DropId,
  level: number,
): ChoiceOption | undefined {
  if (!Number.isFinite(level) || level < 1) return undefined;

  if (isWeaponDrop(id)) {
    if (!LEVELABLE_WEAPON_IDS.includes(id)) return undefined;
    return {
      id,
      name: `${WEAPON_NAMES[id]} Lv.${level + 1}`,
      kind: 'weapon-level',
      level: level + 1,
      description: getDropDescription(id),
      changeSummary: weaponLevelChangeCopy(
        id as WeaponId,
        level,
        level + 1,
      ),
    };
  }

  if (!POWER_UP_CATALOGUE[id as PowerUpId]) return undefined;
  const powerUpId = id as PowerUpId;
  return {
    id: powerUpId,
    name: `${POWER_UP_CATALOGUE[powerUpId].name} Lv.${level + 1}`,
    kind: 'power-up-level',
    level: level + 1,
    description: getDropDescription(powerUpId),
    changeSummary: summarisePowerUpLevelChange(powerUpId, level, level + 1),
  };
}

/**
 * Builds the level-up offers for every owned permanent weapon and power-up
 * in `context` — weapons first, then power-ups, matching the order both
 * callers present.
 *
 * A permanently-owned **consumable** is offered as a **charge** grant
 * (`'power-up-charge'`) instead of a level-up, because a consumable never
 * levels up (AH-0MVUXH35J002WSAB AC1). Every other owned kind is unchanged —
 * except a kind whose catalogue entry opts out of owned rewards
 * (`rewardableWhenOwned: false`), which yields no offer at all
 * (parent AH-0MVY096RT006QMF4 AC5).
 *
 * Shared by the hold-full choice, the mini-boss reward and the checkpoint
 * reward path so every surface offers exactly the same options
 * (AH-0MVL9P2SF009QFON AC1/AC3).
 *
 * @param context - The run's owned weapon/power-up levels.
 * @returns One option per owned item.
 */
export function buildOwnedLevelUpOptions(
  context?: ChoiceContext,
): ChoiceOption[] {
  const options: ChoiceOption[] = [];

  for (const { id, level } of context?.weaponLevels ?? []) {
    const option = buildLevelUpOption(id as DropId, level);
    // A weapon-level store must never produce a power-up option (or vice
    // versa) — keeps the two stores' entries independent.
    if (option?.kind === 'weapon-level') options.push(option);
  }

  for (const { id, level } of context?.powerUpLevels ?? []) {
    const option = buildOwnedPowerUpOffer(id, level);
    // Exactly one powered offer per owned power-up: a levellable kind yields
    // `power-up-level`, a consumable yields `power-up-charge`
    // (AH-0MVUXH35J002WSAB AC1).
    if (
      option?.kind === 'power-up-level' ||
      option?.kind === 'power-up-charge'
    ) {
      options.push(option);
    }
  }

  return options;
}

// ── Weighting ───────────────────────────────────────────────────────

/**
 * Weight multiplier applied to an owned offer (`weapon-level`,
 * `power-up-level` or `power-up-charge`) during candidate selection. Unowned
 * base-pool entries keep a weight of 1.0, so an owned upgrade is 1.35× as
 * likely to be drawn as an unowned item — a 35% bias toward continuing an
 * existing build (retuned from 1.1×/10% to 1.25×/25%, then to 1.35×/35% by
 * AH-0MVCFB00Y004AQ2Z after a producer audit asked for "another 10 points").
 * A consumable's charge grant replaces its owned level-up offer, so it keeps
 * the same owned bias rather than silently dropping to 1.0×
 * (AH-0MVUXH35J002WSAB AC4).
 *
 * Named and exported so the bias can be tuned without hunting for a magic
 * number (AH-0MUY47W62005FF74 AC4).
 */
export const OWNED_UPGRADE_BONUS_WEIGHT = 1.35;

/**
 * Selection weight for a candidate option (AH-0MUY47W62005FF74 AC1). Owned
 * offers (`weapon-level`, `power-up-level`, `power-up-charge`) receive
 * {@link OWNED_UPGRADE_BONUS_WEIGHT}; every other (unowned base-pool) option
 * retains a weight of 1.0.
 */
export function choiceCandidateWeight(option: ChoiceOption): number {
  return option.kind === 'weapon-level' ||
    option.kind === 'power-up-level' ||
    option.kind === 'power-up-charge'
    ? OWNED_UPGRADE_BONUS_WEIGHT
    : 1;
}

// ── Strategy ────────────────────────────────────────────────────────

/**
 * Pluggable selection policy for the hold-full choice. Implementations must
 * return at most `count` distinct options; the default random strategy is
 * {@link randomChoiceStrategy}.
 */
export interface ChoiceStrategy {
  /**
   * Chooses the options to offer.
   *
   * @param count — maximum number of options to offer.
   * @param rng — random-number generator (defaults to `Math.random`);
   *   injected by tests for determinism.
   * @param context — optional player context (owned weapon levels) so the
   *   pool can include weapon level-up offers.
   */
  choose(
    count: number,
    rng?: () => number,
    context?: ChoiceContext,
  ): ChoiceOption[];
}

/**
 * Builds the candidate option list: the base pool (with owned items
 * suppressed) plus a **level-up** offer for every weapon/power-up the player
 * owns (AC1/AC2/AC4). An owned item is therefore offered **once**, as its
 * correctly-labelled levelled offer; an unowned item is offered once, as a
 * **New** base entry. When the player owns nothing the list is exactly the
 * base pool (AC5).
 *
 * De-duplication lives here and only here, so the game (`PlayScene`) and every
 * gym that opens the hold-full choice share one implementation and can never
 * offer a base entry alongside its level-up counterpart for the same id
 * (AH-0MUVRACE9001WVT2 AC3).
 *
 * ## Ring gate (parent AH-0MXCGXMUC009G97Q)
 *
 * When the context supplies `ringEligibleIds` (a Hangar War deployment), a
 * base-pool entry outside that set is skipped — so the hold-full choice, the
 * mini-boss fallback and any other consumer of this one builder can never hand
 * the player a kind the deployment's ring withholds. An empty set therefore
 * leaves only the owned offers (graceful degradation, never an out-of-ring
 * option); a Skirmish passes no set and keeps today's pool.
 *
 * ## Six-slot gate (parent AH-0MVLIJT3M005HPHF AC4)
 *
 * Once the run's shared pool is full — counted over permanent grants **and**
 * active temporary stacks ({@link resolveSlotState} over the same context) —
 * base entries that would add a kind **not currently in the slots** are gated
 * out via {@link isWithinSlotPool}. The producer's answer (2026-10-27, Q6a
 * with the Q4 note) is explicit: *"if a hold-full is offered while all slots
 * are full then only offer items that are currently in the slots"*, so a
 * surviving base entry is either a kind held only temporarily (taking it makes
 * it permanent — it already owns its slot) or one flagged
 * `availableWhenSlotsFull` (which never occupies a slot, Q7a). Permanently
 * owned kinds are suppressed above and return as level-up offers, so the
 * candidate list degrades gracefully instead of emptying. The gate lives
 * **only** here: the mini-boss reward inherits it through
 * `buildOwnedLevelUpOptions`, and no scene or `unlocks.ts` re-derives it. Below
 * the cap `isWithinSlotPool` is unconditionally true, so the candidate list
 * (eligible set and weights) is unchanged.
 *
 * Populates optional display metadata (AH-0MUU1GOAU007RFVR):
 * - `changeSummary` for owned/levelled items, derived from the shared
 *   level maths.
 * - `isNew` for surviving base-pool items the player does not yet own.
 */
export function buildChoiceCandidates(
  pool: readonly DropId[],
  context?: ChoiceContext,
): ChoiceOption[] {
  // Ownership lookups (run-scoped level ≥ 1) drive both the New badge and the
  // suppression of the base-pool entry for an owned id. `getWeaponLevels()` /
  // `getPowerUpLevels()` only ever return level ≥ 1 entries, but filtering
  // here keeps the semantics explicit and robust to hand-built contexts.
  const ownedWeapons = new Set(
    (context?.weaponLevels ?? [])
      .filter((wl) => wl.level >= 1)
      .map((wl) => wl.id),
  );
  const ownedPowerUps = new Set(
    (context?.powerUpLevels ?? [])
      .filter((pl) => pl.level >= 1)
      .map((pl) => pl.id),
  );
  // Ownership is only known when the context supplies it; when omitted we
  // must not badge a power-up as New (backward compatible).
  const powerUpOwnershipKnown = context?.powerUpLevels !== undefined;

  // Shared-pool occupancy, derived from the same context through the single
  // slot helper (no second counter, no scene-local re-derivation). Temporary
  // stacks count while they last (producer Q4a).
  const slotState = resolveSlotState(
    context?.powerUpLevels ?? [],
    context?.weaponLevels ?? [],
    context?.tempPowerUpIds ?? [],
    context?.tempWeaponIds ?? [],
    context?.cap ?? POWER_UP_SLOT_CAP,
  );

  const candidates: ChoiceOption[] = [];
  for (const dropId of new Set(pool)) {
    // Reward-surface exclusion, applied to **every** pool a caller passes
    // (including an experiment's restricted set): a field-pickup-only kind is
    // never offered as a base entry. The rule is catalogue data read through
    // `isFieldPickupOnly`, so no caller re-lists an id to filter it (parent
    // AH-0MW10ZVLH005IJRM AC4).
    if (!isWeaponDrop(dropId) && isFieldPickupOnly(dropId)) continue;
    // Ring gate (parent AH-0MXCGXMUC009G97Q): a reward surface in a Hex War
    // deployment may only offer base-pool kinds its ring can field. Applied to
    // the **base** entry only — owned kinds return as level-up/charge offers
    // below, and they are ring-available by construction. Absent in a Skirmish
    // and in every gym, so the no-ring pool is unchanged.
    const ringEligible = context?.ringEligibleIds;
    if (ringEligible !== undefined && !ringEligible.has(dropId)) continue;
    const option = toChoiceOption(dropId);
    // Suppress the base-pool entry for an owned item: it is offered once, as
    // its level-up offer (appended below), never twice (AC1/AC2).
    if (option.kind === 'weapon' && ownedWeapons.has(dropId as WeaponId)) {
      continue;
    }
    if (
      option.kind === 'powerup' &&
      powerUpOwnershipKnown &&
      ownedPowerUps.has(dropId as PowerUpId)
    ) {
      continue;
    }
    // Six-slot gate (parent AC4): once the shared pool is full, a base entry
    // that is neither held (permanently or temporarily) nor
    // `availableWhenSlotsFull` would add a kind outside the slots, so it is not
    // offered — the producer's instruction is to offer only items currently in
    // the slots. Owned kinds already dropped out above and return as level-up
    // offers below; temporarily held kinds survive as a permanent pick (they
    // already occupy their slot) and the flagged entries survive here. Below
    // the cap this predicate is inert.
    if (slotState.isFull && !isWithinSlotPool(dropId, slotState)) {
      continue;
    }
    // Every surviving base entry is unowned, so it carries the New badge
    // whenever ownership is known (weapons always; power-ups only when the
    // context supplies `powerUpLevels`).
    if (option.kind === 'weapon') option.isNew = true;
    if (option.kind === 'powerup' && powerUpOwnershipKnown) option.isNew = true;
    candidates.push(option);
  }

  // Owned permanent levels become level-up offers through the single shared
  // builder, so the hold-full choice and the mini-boss reward cannot drift
  // (AH-0MVL9P2SF009QFON AC3).
  candidates.push(...buildOwnedLevelUpOptions(context));
  return candidates;
}

/**
 * Draws `count` **distinct** candidates by weighted sampling without
 * replacement: each draw picks an option with probability proportional to its
 * {@link choiceCandidateWeight}, then removes it so no option can be offered
 * twice. Living here (and only here) keeps the 1.35× owned-upgrade bias in the
 * strategy layer rather than in {@link buildChoiceCandidates} (AC2).
 *
 * The draw first consults the shared category policy (F6,
 * AH-0MXF0K6XG008WR7Z): on 75 % of three-slot hold-full selections it
 * pre-fills one weapon from each of `rapid` / `long` / `area`, then applies the
 * same weighting to any remaining slots; the other 25 % (and any draw that
 * cannot satisfy the guarantee) uses the existing weighted selection
 * unchanged.
 */
function drawWeightedWithoutReplacement(
  candidates: readonly ChoiceOption[],
  count: number,
  rng: () => number,
): ChoiceOption[] {
  return drawWithCategoryGuarantee(
    candidates,
    count,
    rng,
    choiceCandidateWeight,
  );
}

/**
 * Creates a strategy that draws `count` distinct options at **weighted**
 * random from `pool` — owned `weapon-level`/`power-up-level`/`power-up-charge`
 * offers carry a
 * {@link OWNED_UPGRADE_BONUS_WEIGHT} (1.35×) bias, unowned base entries 1.0× —
 * with each owned item's base-pool entry suppressed and its level-up offer
 * appended (see {@link buildChoiceCandidates}). When the candidate list holds
 * fewer than `count` entries, all of them are returned (graceful
 * degradation).
 */
export function createRandomChoiceStrategy(
  pool: readonly DropId[] = CHOICE_POOL,
): ChoiceStrategy {
  return {
    choose(
      count: number,
      rng: () => number = Math.random,
      context?: ChoiceContext,
    ): ChoiceOption[] {
      const candidates = buildChoiceCandidates(pool, context);
      return drawWeightedWithoutReplacement(candidates, count, rng);
    },
  };
}

/** Default strategy: three distinct options across the full drop pool. */
export const randomChoiceStrategy: ChoiceStrategy = createRandomChoiceStrategy();

/**
 * Convenience helper: choose options using a strategy. Defaults to three
 * options from {@link randomChoiceStrategy}.
 */
export function chooseOptions(
  count = 3,
  strategy: ChoiceStrategy = randomChoiceStrategy,
  rng: () => number = Math.random,
  context?: ChoiceContext,
): ChoiceOption[] {
  return strategy.choose(count, rng, context);
}
