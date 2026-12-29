/**
 * Six-slot loadout accounting (parent AH-0MVLIJT3M005HPHF).
 *
 * The run's loadout is capped at {@link POWER_UP_SLOT_CAP} distinct kinds, and
 * that pool is **shared** between power-up and weapon kinds: a kind occupies a
 * slot while it is held **either permanently** (a hold-full or mini-boss
 * reward) **or temporarily** (an active field pickup). Once the pool is full,
 * only the held kinds plus catalogue entries flagged
 * {@link PowerUpEntry.availableWhenSlotsFull} (and the slot-exempt `reset`
 * utility) may be drawn as a drop, offered by the choice, or collected from
 * the field — every other kind is gated out until a slot frees.
 *
 * ## Producer decisions this module encodes (2026-10-27)
 *
 * - **Q4(a):** a temporary pickup occupies a slot while it is held; the slot is
 *   released when its timed window expires (`PowerUpLevelStore.clearTemporary`
 *   / `Player.tickWeaponTimers`), so occupancy can churn during a run.
 * - **Q5(b):** at the cap a non-held, non-exempt drop is **not collectable**
 *   (the caller's collection gate asks {@link isWithinSlotPool}).
 * - **Q6(a):** the hold-full choice offers only items currently in the slots
 *   (plus the available-when-full entries).
 * - **Q7(a):** `availableWhenSlotsFull` entries never occupy a slot — the flag
 *   exempts them from the count as well as from the gates.
 *
 * ## One rule, one implementation
 *
 * Every decision point — the shared drop draw (`src/scenes/core/dropLayer.ts`),
 * the drop collection gate (`CombatCoreScene`), and the hold-full choice pool
 * (`src/powerups/choice.ts`) — consumes this module, so the rule exists exactly
 * once and the game and every gym behave identically (gym↔game parity,
 * AH-0MUGZDTFX004RBD1).
 *
 * ## Derived, not counted
 *
 * Occupancy is **derived** from the existing run-scoped stores, never tracked
 * by a second counter:
 *
 * - `PowerUpLevelStore.getLevels()` — permanent power-up grants;
 * - `PowerUpLevelStore.getTempPowerUpIds()` — active field-pickup stacks;
 * - `Player.getWeaponLevels()` — permanent weapon grants, `WeaponId`-keyed;
 * - `Player.getTempWeaponIds()` — active temporary weapon stacks.
 *
 * The weapon snapshots also contain the permanent `cannon`, which can never be
 * granted as a timed weapon; only ids that are real weapon **drops** occupy a
 * slot, so the cannon is excluded by construction. The `reset` utility cannot
 * be permanently granted either, so it is slot-exempt (never counted, never
 * gated) rather than merely untracked.
 *
 * ## Purity
 *
 * No Phaser import, no `Math.random()`, no wall-clock read, no input mutation:
 * the module is a pure function of the four snapshots. Selection stays
 * injectable-rng deterministic in its callers.
 *
 * @module powerups/slots
 */

import { MAX_EQUIPMENT_SLOTS, POWER_UP_SLOT_CAP } from '../core/constants';
import type { WeaponId } from '../utils/weapons';
import {
  POWER_UP_CATALOGUE,
  WEAPON_DROP_IDS,
  type DropId,
  type PowerUpId,
} from './types';

/** The weapon-drop kinds that can hold a permanent/temporary level. */
const WEAPON_DROP_ID_SET: ReadonlySet<string> = new Set(WEAPON_DROP_IDS);

/**
 * Drop ids that can never occupy a slot and are therefore never gated by the
 * cap: the `reset` utility. It is a `WeaponDropId` but **not** a `WeaponId`,
 * so it can never hold a permanent level; gating it would be an unintended
 * side effect of the cap (it is neither a power-up kind nor a weapon kind the
 * pool exists to bound).
 */
const SLOT_EXEMPT_UTILITY_DROP_IDS: ReadonlySet<DropId> = new Set<DropId>([
  'reset',
]);

/**
 * Normalises a requested equipment cap into the run's admissible range.
 *
 * The cap can never drop below the documented base ({@link POWER_UP_SLOT_CAP})
 * or above the ceiling ({@link MAX_EQUIPMENT_SLOTS}); a wrong-typed or
 * non-finite value degrades to the base rather than poisoning the accounting.
 * The deployment's launch-data guard clamps identically, so this is the
 * model-side half of the same rule.
 */
function normaliseCap(cap: number): number {
  if (typeof cap !== 'number' || !Number.isFinite(cap)) {
    return POWER_UP_SLOT_CAP;
  }
  return Math.min(
    Math.max(Math.trunc(cap), POWER_UP_SLOT_CAP),
    MAX_EQUIPMENT_SLOTS,
  );
}

/** A permanent power-up level snapshot (`PowerUpLevelStore.getLevels()`). */
export type PowerUpSlotLevels = ReadonlyArray<{ id: PowerUpId; level: number }>;

/**
 * A permanent weapon level snapshot (`Player.getWeaponLevels()`).
 *
 * `WeaponId`-keyed, so it may contain the never-grantable `cannon`; the
 * accounting filters it out through {@link WEAPON_DROP_ID_SET}.
 */
export type WeaponSlotLevels = ReadonlyArray<{ id: WeaponId; level: number }>;

/** Slot occupancy plus the held-kind view the eligibility predicates need. */
export interface PowerUpSlotState {
  /**
   * The run's resolved equipment capacity (AH-0MY7ZD3S5007H4HE): the
   * deployment's authored hull cap (base {@link POWER_UP_SLOT_CAP} plus its
   * upgrade bays, clamped to {@link MAX_EQUIPMENT_SLOTS}), normalised into
   * the admissible range. Every gate predicate reads this field, so the cap
   * rule lives once in this module.
   */
  readonly cap: number;
  /**
   * Number of distinct **counted** held kinds (permanent or temporary).
   *
   * Exempt entries (`availableWhenSlotsFull`) and slot-exempt utilities never
   * count, so this can never exceed {@link cap} through them.
   */
  readonly used: number;
  /** Remaining slots, clamped at 0. */
  readonly free: number;
  /** Whether the shared pool is full. */
  readonly isFull: boolean;
  /**
   * The distinct kinds held **permanently** (power-ups and weapon drops).
   *
   * The hold-full choice uses this view for its level-up offers.
   */
  readonly ownedIds: ReadonlySet<DropId>;
  /**
   * The distinct kinds **currently held**, permanently or temporarily — the
   * set the spawn draw, the collection gate and the choice gate admit at the
   * cap (plus the exempt entries and slot-exempt utilities).
   */
  readonly heldIds: ReadonlySet<DropId>;
}

/**
 * Whether a catalogue entry remains available once the slots are full.
 *
 * Reads the data flag with its documented `false` default (`=== true`, so a
 * stray truthy value cannot silently exempt an entry). Weapon drop ids have no
 * catalogue entry and are therefore never exempt — the flag is power-up-only
 * until a weapon needs one (parent AC5).
 */
function isExemptWhenSlotsFull(dropId: DropId): boolean {
  const entry = POWER_UP_CATALOGUE[dropId as PowerUpId];
  return entry?.availableWhenSlotsFull === true;
}

/**
 * Whether `dropId` counts towards the six slots.
 *
 * Exempt entries (`availableWhenSlotsFull` → Extra Life, Mystery UFO) never
 * consume a slot (producer Q7a), and neither do slot-exempt utilities such as
 * `reset` — they can never occupy a slot, so they never push `used` up.
 *
 * Extra Life's exemption now only speaks for the **field-pickup** side of the
 * kind: it is a field-pickup-only power-up, so no reward surface offers it any
 * more (parent AH-0MW10ZVLH005IJRM AC4). The flag itself is unchanged, so a
 * picked-up extra life still never occupies a slot.
 */
function countsTowardsSlotCap(dropId: DropId): boolean {
  return !isExemptWhenSlotsFull(dropId) && !SLOT_EXEMPT_UTILITY_DROP_IDS.has(dropId);
}

/**
 * Whether a rendered display row's kind is one of the slot-counted kinds the
 * player currently holds.
 *
 * A row can be rendered **without** holding a slot — an exempt entry
 * (`availableWhenSlotsFull` → Extra Life, Mystery UFO) or the residue of a
 * spent charge pool that outlives its temporary window (producer Resolved
 * decision 1b) — so "rendered" is not "counted". The HUD classifies every row
 * through this predicate, so the display can never claim a slot the model did
 * not give it (AH-0MVVJRRN10038VFR).
 *
 * @param dropId — The row's kind id (power-up or weapon drop).
 * @param state — The live slot state from {@link resolvePlayerSlotState}.
 */
export function isSlotCountedHeldKind(
  dropId: string,
  state: PowerUpSlotState,
): boolean {
  const id = dropId as DropId;
  return state.heldIds.has(id) && countsTowardsSlotCap(id);
}

/**
 * The slot-counted held kinds of `state`, sorted for deterministic display
 * and test assertions.
 */
export function slotCountedHeldIds(state: PowerUpSlotState): DropId[] {
  return [...state.heldIds]
    .filter((id) => countsTowardsSlotCap(id))
    .sort();
}

/**
 * The catalogue entries exempt from the cap, in catalogue order.
 *
 * Derived from the {@link PowerUpEntry.availableWhenSlotsFull} flag only — there
 * are no `id === '…'` special cases, so a future exempt entry needs no code
 * change and a newly added entry is non-exempt by default. Catalogue order is
 * deterministic, which makes it usable as a degradation fallback.
 */
export const SLOTS_FULL_EXEMPT_IDS: readonly PowerUpId[] = (
  Object.keys(POWER_UP_CATALOGUE) as PowerUpId[]
).filter((id) => isExemptWhenSlotsFull(id));

/**
 * The ids a full pool still allows: every held kind, every
 * available-when-full catalogue entry, and the slot-exempt utilities.
 *
 * The shared drop draw uses this as the spawner's eligibility filter and the
 * collection gate admits the same set, so no scene ever re-derives it.
 */
export function eligibleDropIds(state: PowerUpSlotState): Set<DropId> {
  return new Set<DropId>([
    ...state.heldIds,
    ...SLOTS_FULL_EXEMPT_IDS,
    ...SLOT_EXEMPT_UTILITY_DROP_IDS,
  ]);
}

/**
 * The deterministic id a gated draw degrades to when its source offers nothing
 * eligible: the first available-when-full catalogue entry, else the first
 * catalogue id (so a catalogue change can never crash a draw).
 */
export function firstExemptDropId(): DropId {
  return SLOTS_FULL_EXEMPT_IDS[0] ?? (Object.keys(POWER_UP_CATALOGUE)[0] as PowerUpId);
}

/** Structural player view needed to derive the slot state. */
export interface SlotPlayerView {
  getPowerUpLevels(): PowerUpSlotLevels;
  getWeaponLevels(): WeaponSlotLevels;
  /** Active temporary (field-pickup) power-up kinds; optional for doubles. */
  getTempPowerUpIds?(): readonly PowerUpId[];
  /** Active temporary (field-pickup) weapon kinds; optional for doubles. */
  getTempWeaponIds?(): readonly WeaponId[];
}

/**
 * The four snapshots that define the slot state, shaped for a
 * `ChoiceContext` spread so every launcher (game and gyms) feeds the choice
 * exactly what the draw/collection gates use.
 */
export interface SlotSnapshot {
  powerUpLevels: PowerUpSlotLevels;
  weaponLevels: WeaponSlotLevels;
  tempPowerUpIds: readonly PowerUpId[];
  tempWeaponIds: readonly WeaponId[];
  /** The run's resolved equipment capacity (default: the base cap). */
  cap: number;
}

/**
 * Builds the slot snapshot from a player (empty snapshots when no player
 * exists, e.g. a scene before the ship spawns). The `cap` is the run's
 * resolved equipment capacity; it defaults to the documented base.
 */
export function slotSnapshotForPlayer(
  player: SlotPlayerView | null,
  cap: number = POWER_UP_SLOT_CAP,
): SlotSnapshot {
  return {
    powerUpLevels: player?.getPowerUpLevels() ?? [],
    weaponLevels: player?.getWeaponLevels() ?? [],
    tempPowerUpIds: player?.getTempPowerUpIds?.() ?? [],
    tempWeaponIds: player?.getTempWeaponIds?.() ?? [],
    cap: normaliseCap(cap),
  };
}

/**
 * Resolves the live run's slot state from a player (null when no player exists,
 * e.g. a scene before the ship spawns).
 *
 * A single structural seam so `PlayScene` and every gym derive occupancy the
 * same way (gym↔game parity, AH-0MUGZDTFX004RBD1).
 */
export function resolvePlayerSlotState(
  player: SlotPlayerView | null,
  cap: number = POWER_UP_SLOT_CAP,
): PowerUpSlotState {
  const snapshot = slotSnapshotForPlayer(player, cap);
  return resolveSlotState(
    snapshot.powerUpLevels,
    snapshot.weaponLevels,
    snapshot.tempPowerUpIds,
    snapshot.tempWeaponIds,
    snapshot.cap,
  );
}

/**
 * Resolves the run's slot occupancy from permanent grants plus active
 * temporary stacks.
 *
 * - Power-up ids with a permanent level ≥ 1, or with at least one active
 *   temporary stack, are held.
 * - Weapon **drop** ids with a permanent level ≥ 1, or with an active
 *   temporary stack, are held in the same pool. The permanent `cannon` is
 *   ignored: it is not a permanent reward and can never time out.
 * - Exempt entries (Extra Life, Mystery UFO) and the `reset` utility are held
 *   but never **count** towards the cap (Q7a), so `used` cannot be inflated by
 *   taking an always-available reward.
 * - A repeat pickup or grant of a held kind levels it, it never opens a second
 *   slot (both stores report one entry per kind).
 *
 * `free` is clamped at 0 so a state can never report a negative remainder.
 */
export function resolveSlotState(
  powerUpLevels: PowerUpSlotLevels,
  weaponLevels: WeaponSlotLevels,
  tempPowerUpIds: readonly PowerUpId[] = [],
  tempWeaponIds: readonly WeaponId[] = [],
  cap: number = POWER_UP_SLOT_CAP,
): PowerUpSlotState {
  const runCap = normaliseCap(cap);
  const ownedIds = new Set<DropId>();
  const heldIds = new Set<DropId>();

  for (const { id, level } of powerUpLevels) {
    if (level >= 1) {
      ownedIds.add(id);
      heldIds.add(id);
    }
  }

  for (const { id, level } of weaponLevels) {
    // Drop kinds only: excludes the permanent cannon (and any future
    // non-drop weapon), which can never occupy one of the six slots.
    if (level >= 1 && WEAPON_DROP_ID_SET.has(id)) {
      ownedIds.add(id as DropId);
      heldIds.add(id as DropId);
    }
  }

  // Active temporary (field-pickup) stacks occupy a slot while they last
  // (producer Q4a). The weapon half is restricted to real weapon drops so a
  // temporary cannon can never appear.
  for (const id of tempPowerUpIds) {
    heldIds.add(id);
  }
  for (const id of tempWeaponIds) {
    if (WEAPON_DROP_ID_SET.has(id)) {
      heldIds.add(id as DropId);
    }
  }

  const used = [...heldIds].filter(countsTowardsSlotCap).length;

  return {
    cap: runCap,
    used,
    free: Math.max(0, runCap - used),
    isFull: used >= runCap,
    ownedIds,
    heldIds,
  };
}

/**
 * May `dropId` be drawn as a drop, offered as a permanent pick, or collected
 * from the field?
 *
 * Below the cap every id is eligible, so the pre-cap distribution is unchanged
 * (same eligible set, same weights). At or above the cap only the kinds
 * currently held, catalogue entries flagged `availableWhenSlotsFull`, and the
 * slot-exempt `reset` utility remain eligible — everything else is gated until
 * a slot frees (a temporary window expiring or a run restart).
 *
 * The threshold is the state's own {@link PowerUpSlotState.cap} (the deployed
 * equipment capacity), never the base constant, so a bay hull's run gates at
 * the capacity its hull authorises (AH-0MY7ZD3S5007H4HE).
 */
export function isWithinSlotPool(
  dropId: DropId,
  state: PowerUpSlotState,
): boolean {
  if (state.used < state.cap) return true;
  return (
    state.heldIds.has(dropId) ||
    isExemptWhenSlotsFull(dropId) ||
    SLOT_EXEMPT_UTILITY_DROP_IDS.has(dropId)
  );
}

/**
 * Whether `dropId` is a kind the six-slot pool can actually hold.
 *
 * Only catalogue power-ups and real weapon **drop** ids can occupy a slot, so a
 * non-drop id — the permanent `cannon` is the only one today — is admitted by
 * {@link capDropIdsToSlotPool} without consuming capacity, mirroring
 * {@link resolveSlotState}, which filters the weapon snapshot to real drops.
 */
function isSlotPoolKind(dropId: string): boolean {
  return WEAPON_DROP_ID_SET.has(dropId) || dropId in POWER_UP_CATALOGUE;
}

/**
 * Trims an ordered list of **pre-granted** drop ids to those the six-slot pool
 * can hold, admitting entries in source order (AH-0MVVF0POV001JNKX).
 *
 * A pre-grant surface can name more distinct counted kinds than a run is
 * allowed to hold — a Hangar War deployment's starting-weapon selection, for
 * example, lets a player equip every weapon they own. The cap promises a run
 * "can never hold more than six distinct kinds at once, however they were
 * acquired" (parent AH-0MVLIJT3M005HPHF), so the applier trims the list through
 * the same single rule the drop draw and collection gates use:
 *
 * - a counted kind is admitted only while fewer than the run's resolved cap
 *   (`cap`, default {@link POWER_UP_SLOT_CAP}) distinct counted kinds have
 *   already been admitted;
 * - exempt entries (`availableWhenSlotsFull`) and the slot-exempt `reset`
 *   utility are always admitted and never consume capacity (producer Q7a);
 * - a repeated id never opens a second slot (every level of it still applies),
 *   so only its first occurrence consumes capacity; and
 * - a non-drop id (the permanent `cannon`) is admitted without consuming
 *   capacity.
 *
 * Never mutates the input; returns a new array in the original order.
 */
export function capDropIdsToSlotPool<T extends string>(
  dropIds: readonly T[],
  cap: number = POWER_UP_SLOT_CAP,
): T[] {
  const runCap = normaliseCap(cap);
  const admitted: T[] = [];
  const countedKinds = new Set<string>();
  for (const dropId of dropIds) {
    if (!isSlotPoolKind(dropId) || !countsTowardsSlotCap(dropId as DropId)) {
      admitted.push(dropId);
      continue;
    }
    const isNewKind = !countedKinds.has(dropId);
    if (isNewKind && countedKinds.size >= runCap) continue;
    if (isNewKind) countedKinds.add(dropId);
    admitted.push(dropId);
  }
  return admitted;
}

/**
 * Filters `dropIds` to those still eligible, preserving their order and
 * without mutating the input.
 *
 * Held kinds always survive, so the eligible set is never empty for a full
 * pool: the six held kinds are by definition eligible, and the flagged
 * entries (Extra Life, Mystery UFO) plus `reset` stay available too. A
 * weapon-only build therefore degrades to its held weapons plus the flagged
 * entries rather than to nothing (documented design consequence of the shared
 * pool).
 */
export function eligibleForSlotPool(
  dropIds: readonly DropId[],
  state: PowerUpSlotState,
): DropId[] {
  return dropIds.filter((dropId) => isWithinSlotPool(dropId, state));
}

/**
 * Filters offer objects that carry a drop `id` (choice/reward options) to
 * those admissible on the shared pool.
 *
 * Offer surfaces that do **not** build their list through
 * `buildChoiceCandidates` must consult this: the mini-boss reward builds its
 * level-up offers directly, so without the gate a future reward variant could
 * grant a kind outside the pool and defeat the cap (parent AH-0MVLIJT3M005HPHF
 * AC4 — the reward must offer only items currently in the slots). A level-up
 * offer names a kind the player already holds, so it is always admissible and
 * always survives; below the cap the filter keeps every offer, so below-cap
 * behaviour is unchanged.
 *
 * Never mutates the input list.
 */
export function filterOptionsWithinSlotPool<T extends { id: DropId }>(
  options: readonly T[],
  state: PowerUpSlotState,
): T[] {
  return options.filter((option) => isWithinSlotPool(option.id, state));
}
