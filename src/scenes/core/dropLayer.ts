/**
 * Shared power-up drop layer (parent AH-0MUII2FJ5007MDDA, register gap 4;
 * child AH-0MUII3CXX0023H24).
 *
 * The power-up drop behaviour — the default weighted spawner, the
 * grow → hold → shrink → despawn lifecycle, the overlap collection gate
 * (≥ 3 % scale + hull radius), the Magnet magnet pull and the per-type pickup
 * cues — was copy-pasted across five scenes with three behavioural drifts
 * (the Magnet magnet ran only in `PlayScene`/`GymPowerUpsUtility`, the per-type
 * cues only in `PlayScene`/`GymWeapons`/`GymPowerUpsUtility`). The pure
 * helpers below own each behaviour exactly once; the shared
 * `CombatCoreScene` wraps them as template methods so every scene consumes
 * the same code and enabled drops behave identically everywhere.
 *
 * The module is deliberately Phaser-scene-agnostic: it operates on the
 * structural drop shape (position + graphics + `PowerUp` lifecycle + the
 * unified drop id) that `PlayDrop`, `FormationSceneDrop`, `ActiveDrop`
 * (utility/weapons) and `CombatActiveDrop` all satisfy. Scene-specific
 * concerns — spawn *sources* (kill chance vs timer vs round-robin), placement
 * and cadence — stay in each scene (OQ6: keep distinct sources, share the
 * lifecycle/collection/magnet/notice/cues).
 *
 * **Ring-availability input (parent AH-0MXCGXMUC009G97Q):** `drawNextDrop`
 * accepts an optional `ringEligibleIds` set, which a Hex War deployment
 * resolves through the one ring-availability rule
 * (`availableDropIdsAtRing` / `isDropAvailableAtRing` in
 * `src/core/hangarWar/availability.ts`): at ring `N` only `cannon` plus
 * purchasable catalogue entries with `minRing <= N`, catalogue-less power-ups
 * and the slot-exempt `extra_life`/`mystery_ufo`/`reset` kinds are available
 * (`cannon` is never itself a drop). The input is a Hex-War-only context: a
 * Skirmish and every drop-bearing gym pass none, so they run this same seam
 * unfiltered (gym↔game parity).
 *
 * @module scenes/core/dropLayer
 */

import {
  POWER_UP_DROP_SIZE,
  SHIP_SIZE,
} from '../../core/constants';
import {
  POWER_UP_WEIGHT_IDS,
  WEAPON_WEIGHT_IDS,
  type PowerUpWeights,
  type WeaponWeights,
} from '../../core/rules';
import {
  playDualPickupSound,
  playExtraLifeCollectSound,
  playMagnetCollectSound,
  playPowerUpCollectPopSound,
  playPowerUpCollectSound,
  playRapidPickupSound,
  playResetPickupSound,
  playWaveLaserPickupSound,
  playSpeedBoostCollectSound,
  playSpreadPickupSound,
} from '../../audio/effects';
import { dropCollectRadius } from '../../powerups/icons';
import { applyMagnetAttraction } from '../../powerups/magnet';
import {
  cancelBlockedDiscard,
  isDiscarding,
  startBlockedStick,
  type BlockedDiscardState,
} from './blockedDropDiscard';
import { PowerUpState } from '../../powerups/PowerUp';
import {
  WeightedRandomSpawner,
  type PowerUpSpawner,
} from '../../powerups/spawner';
import {
  SLOTS_FULL_EXEMPT_IDS,
  eligibleDropIds,
  firstExemptDropId,
  isWithinSlotPool,
  type PowerUpSlotState,
} from '../../powerups/slots';
import type { DropId } from '../../powerups/types';

/**
 * A drop source the shared six-slot gate can consult.
 *
 * Weighted spawners expose an eligibility filter (`setEligibleIds`) so the
 * gate filters **during sampling**; round-robin sources expose their cycle
 * (`getOrder`) so an ineligible candidate is skipped without ever looping
 * forever. A source may expose neither; the draw then bounds its skips.
 */
export interface SlotGatedDropSpawner<T extends string> extends PowerUpSpawner<T> {
  /** Weighted sources: restricts sampling to `ids` without touching weights. */
  setEligibleIds?(ids: Iterable<T> | null): void;
  /** Cycle sources: the ids one full pass visits (for bounded skipping). */
  getOrder?(): T[];
  /** Weighted sources: set one id's relative weight (the adaptive seam). */
  setWeight?(id: T, weight: number): void;
  /** Weighted sources: read one id's exact weight (canonical base capture). */
  getWeight?(id: T): number;
  /** Weighted sources: the tracked weight table (id-presence check). */
  getWeights?(): Partial<Record<T, number>>;
}

/**
 * The life-adaptive Extra Life weight for one draw (AH-0MW8178ZR0090CNY).
 *
 * `baseWeight` is the canonical Extra Life weight at full lives
 * (`rules.powerUpWeights.extra_life`) and `multiplier` is the value from
 * {@link extraLifeAdaptiveMultiplier}; the shared draw sets the weight to the
 * product before sampling, then leaves that product in place so repeated
 * draws are idempotent (never compounding off a previous draw's weight).
 */
export interface AdaptiveExtraLifeWeight {
  /** Extra Life weight at full lives (rules `powerUpWeights.extra_life`). */
  baseWeight: number;
  /** Life-adaptive multiplier (1 at or above the run's starting lives). */
  multiplier: number;
}

/**
 * Sets the Extra Life weight on a weighted drop source to
 * `baseWeight × multiplier` (AH-0MW8178ZR0090CNY). The single seam the game
 * and every drop-bearing gym use to apply the life-adaptive curve, so the
 * Extra Life weight can never diverge between them. A source without
 * `setWeight`/`getWeights` (a deterministic round-robin gym source) or one that
 * does not already track `extra_life` is left untouched — the adaptive weight
 * only retunes an existing Extra Life entry, never adds one.
 *
 * @returns the weight applied, or `null` when the source has no adjustable
 *   weights.
 */
export function applyAdaptiveExtraLifeWeight<T extends string>(
  spawner: SlotGatedDropSpawner<T>,
  adaptive: AdaptiveExtraLifeWeight,
): number | null {
  if (
    typeof spawner.setWeight !== 'function' ||
    typeof spawner.getWeights !== 'function'
  ) {
    return null;
  }
  // Only retune a source that already tracks Extra Life. A scripted/round-robin
  // gym source (e.g. a single-id weapon-drop spawner) must be left exactly as
  // authored — adding a new id here would change its draw pool.
  const tracked = spawner.getWeights();
  if (!tracked || !Object.prototype.hasOwnProperty.call(tracked, 'extra_life')) {
    return null;
  }
  const base =
    typeof adaptive.baseWeight === 'number' &&
    Number.isFinite(adaptive.baseWeight) &&
    adaptive.baseWeight >= 0
      ? adaptive.baseWeight
      : 0;
  const multiplier =
    typeof adaptive.multiplier === 'number' &&
    Number.isFinite(adaptive.multiplier) &&
    adaptive.multiplier >= 1
      ? adaptive.multiplier
      : 1;
  const weight = base * multiplier;
  // The spawner's generic `T` is always a drop id at this seam (power-up or
  // weapon); the cast is a type-level widening only, exactly like the slot
  // gate's `eligibleDropIds` cast below.
  spawner.setWeight('extra_life' as unknown as T, weight);
  return weight;
}

/**
 * Skips used when a generic source exposes neither a filter nor its cycle.
 * A round-robin cycle is at most the catalogue size, so 64 bounds any real
 * source well above one full pass while staying trivially cheap.
 */
const SLOT_GATE_DRAW_ATTEMPTS = 64;

/**
 * Structural contract the shared lifecycle/collection/magnet helpers read.
 * Every scene drop type (`PlayDrop`, `FormationSceneDrop`, `ActiveDrop`,
 * `CombatActiveDrop`) satisfies it. `graphics` is kept structural so the pure
 * helpers never need Phaser at runtime and unit tests can inject doubles.
 */
export interface DropLifecycleDrop {
  x: number;
  y: number;
  graphics: {
    setPosition(x: number, y: number): void;
    setScale(x: number, y?: number): void;
    destroy(): void;
  };
  powerUp: {
    advance(dt: number): void;
    readonly currentScale: number;
    readonly state: PowerUpState;
    canCollect(): boolean;
  };
  /** True once collected and playing its absorb VFX. */
  absorbing?: boolean;
  /**
   * Present only while the drop is stuck to the ship after the six-slot gate
   * refused it, and after it has been thrown away (parent AH-0MW0UAQ23005AC9L).
   * The state itself lives in `./blockedDropDiscard`, the one implementation of
   * the stick-then-throw rule shared by the game and every drop-spawning gym.
   */
  blockedDiscard?: BlockedDiscardState;
}

/** The id fields the shared pickup-cue dispatcher reads. */
export interface PickupCueDrop {
  dropId: DropId;
  weaponDropId?: string;
}

/**
 * Builds the default weighted-random drop spawner over the combined pool
 * (power-up IDs Shield–Mineral Scoop plus the weapon drops) using the game-rules weights.
 * The single implementation behind `PlayScene` and every gym.
 */
export function buildDefaultDropSpawner(
  powerUpWeights: PowerUpWeights,
  weaponWeights: WeaponWeights,
  rng: () => number,
): PowerUpSpawner<DropId> {
  const ids: DropId[] = [...POWER_UP_WEIGHT_IDS, ...WEAPON_WEIGHT_IDS];
  const spawner = new WeightedRandomSpawner<DropId>(ids, rng);
  for (const id of POWER_UP_WEIGHT_IDS) spawner.setWeight(id, powerUpWeights[id]);
  for (const id of WEAPON_WEIGHT_IDS) spawner.setWeight(id, weaponWeights[id]);
  return spawner;
}

/**
 * The ring filter a draw applies: a supplied non-empty ring-eligible set, or
 * `null` for today's unringed pool (an omitted/empty set can never empty the
 * pool).
 */
type RingDropFilter = ReadonlySet<DropId> | null;

/** Normalises the optional ring-eligible input to the filter a draw applies. */
function ringDropFilter(
  ringEligibleIds: ReadonlySet<DropId> | undefined,
): RingDropFilter {
  return ringEligibleIds !== undefined && ringEligibleIds.size > 0
    ? ringEligibleIds
    : null;
}

/**
 * The deterministic id a ring-filtered draw degrades to when its source offers
 * nothing admissible: a ring-eligible id, preferring one still inside the slot
 * pool (never the global first exempt id, which can be outside the ring).
 */
function firstRingEligibleDropId(
  ring: ReadonlySet<DropId>,
  state: PowerUpSlotState,
): DropId {
  let first: DropId | null = null;
  for (const id of ring) {
    if (!state.isFull || isWithinSlotPool(id, state)) return id;
    if (first === null) first = id;
  }
  return first ?? firstExemptDropId();
}

/** The ids eligible under both the ring filter and the six-slot cap. */
function ringSlotIntersection(
  ring: ReadonlySet<DropId>,
  state: PowerUpSlotState,
): Set<DropId> {
  const slotEligible = eligibleDropIds(state);
  const intersection = new Set<DropId>();
  for (const id of ring) {
    if (slotEligible.has(id)) intersection.add(id);
  }
  return intersection;
}

/**
 * Draws the next drop id through the shared six-slot gate (parent
 * AH-0MVLIJT3M005HPHF): the one eligible-filtered draw path `PlayScene` and
 * every gym consume, so a full pool stops spawning new kinds everywhere at
 * once (gym↔game parity, AH-0MUGZDTFX004RBD1).
 *
 * - **Below the cap** every id is eligible, so the source's draw is returned
 *   untouched — the pre-cap sequence is byte-for-byte identical. With a
 *   supplied ring-eligible set the effective filter is that ring set (never
 *   `null`), so every draw stays inside the ring (parent
 *   AH-0MXCGXMUC009G97Q).
 * - **At/above the cap** only owned kinds plus catalogue entries flagged
 *   `availableWhenSlotsFull` may be returned; with a ring set the effective
 *   filter is `ring ∩ slot-eligible`. Weighted spawners are filtered during
 *   sampling (weights never zeroed or retuned); cycle sources skip ineligible
 *   candidates for at most one full pass.
 * - **Degradation:** a source that offers no eligible id (every candidate
 *   gated out) falls back deterministically to a ring-eligible id when a ring
 *   filter is supplied (preferring a slot-eligible one), else the first
 *   available-when-full catalogue entry — never a crash and never the
 *   all-zero-weight first-entry fallback.
 */
export function drawNextDrop<T extends string>(
  spawner: SlotGatedDropSpawner<T>,
  state: PowerUpSlotState,
  adaptive?: AdaptiveExtraLifeWeight,
  ringEligibleIds?: ReadonlySet<DropId>,
): T {
  // Apply the life-adaptive Extra Life weight before sampling
  // (AH-0MW8178ZR0090CNY). Idempotent: the weight is set from the canonical
  // base every draw, so repeated draws never compound. Omitted context keeps
  // the source's configured weights exactly as before.
  if (adaptive) applyAdaptiveExtraLifeWeight(spawner, adaptive);

  const ring = ringDropFilter(ringEligibleIds);

  if (!state.isFull) {
    if (ring === null) {
      // Below the cap with no ring gate: clear any filter left by an earlier
      // full-pool draw and return the source's own next draw unchanged
      // (identical distribution).
      spawner.setEligibleIds?.(null);
      return spawner.next();
    }
    if (spawner.setEligibleIds) {
      // Weighted source with a ring gate: the effective filter is the ring set
      // itself (never `null`), so every draw stays inside the ring.
      spawner.setEligibleIds(ring as unknown as Iterable<T>);
      const id = spawner.next();
      return ring.has(id as unknown as DropId)
        ? id
        : (firstRingEligibleDropId(ring, state) as T);
    }
    // Cycle source with a ring gate: skip ring-ineligible candidates for at
    // most one full pass, then degrade to a ring-eligible id.
    const cycle = spawner.getOrder?.() ?? [];
    const attempts = cycle.length > 0 ? cycle.length : SLOT_GATE_DRAW_ATTEMPTS;
    for (let i = 0; i < attempts; i++) {
      const id = spawner.next();
      if (ring.has(id as unknown as DropId)) return id;
    }
    return firstRingEligibleDropId(ring, state) as T;
  }

  if (spawner.setEligibleIds) {
    // Weighted source: restrict sampling to the eligible set — the ring ∩
    // slot-eligible intersection when a ring gate is supplied, else the slot
    // set alone (today's behaviour). The drawn id is eligible whenever the
    // source overlaps the pool; an empty overlap degrades deterministically
    // (the intersection check keeps a weighted source's fallback honest).
    //
    // The eligible set is built from the concrete `DropId` union regardless of
    // the spawner's generic `T` — callers only ever parameterise the seam with
    // drop ids (power-up/weapon), so the cast is a type-level widening only.
    let eligible: ReadonlySet<DropId> = eligibleDropIds(state);
    if (ring !== null) {
      const intersection = ringSlotIntersection(ring, state);
      if (intersection.size === 0) {
        return firstRingEligibleDropId(ring, state) as T;
      }
      eligible = intersection;
    }
    spawner.setEligibleIds(eligible as unknown as Iterable<T>);
    const id = spawner.next();
    const dropId = id as unknown as DropId;
    const admissible =
      (ring === null || ring.has(dropId)) && isWithinSlotPool(dropId, state);
    if (admissible) return id;
    return (ring !== null
      ? firstRingEligibleDropId(ring, state)
      : firstExemptDropId()) as T;
  }

  // Cycle source (round-robin / injected): skip ineligible candidates for at
  // most one full pass, then degrade deterministically to an exempt entry the
  // source itself carries, or its leading id when it carries none (a
  // weapon-only gym has no exempt member, so it degrades to its own first
  // drop — always renderable, never a cross-family id). With a ring filter an
  // ineligible candidate is skipped whatever its slot status, so a ring-2-only
  // kind can never leak into a ring-1 pool, and degradation lands on a
  // ring-eligible id rather than the global first exempt.
  const cycle = spawner.getOrder?.() ?? [];
  const attempts = cycle.length > 0 ? cycle.length : SLOT_GATE_DRAW_ATTEMPTS;
  let exhaustedExempt: T | null = null;
  let exhaustedRing: T | null = null;
  for (let i = 0; i < attempts; i++) {
    const id = spawner.next();
    const dropId = id as unknown as DropId;
    const ringEligible = ring === null || ring.has(dropId);
    if (ringEligible && isWithinSlotPool(dropId, state)) return id;
    if (ringEligible && exhaustedRing === null) exhaustedRing = id;
    if (
      exhaustedExempt === null &&
      ringEligible &&
      (SLOTS_FULL_EXEMPT_IDS as readonly string[]).includes(id)
    ) {
      exhaustedExempt = id;
    }
  }
  if (ring !== null) {
    return (exhaustedRing ?? firstRingEligibleDropId(ring, state)) as T;
  }
  return exhaustedExempt ?? cycle[0] ?? (firstExemptDropId() as T);
}

/**
 * Advances every drop's grow → hold → shrink → despawn lifecycle by `dt` and
 * syncs its Graphics scale. Fully despawned drops have their Graphics
 * destroyed and are removed; absorbing drops are owned by their absorb
 * animation and are skipped. Returns the kept drops (a new array).
 *
 * `onDespawn` (optional) runs exactly once for an uncollected drop that fades
 * away — the seam `GymWeapons` uses for its despawn cue. The game and the
 * other gyms omit it.
 */
export function advanceDropLifecycles<T extends DropLifecycleDrop>(
  drops: T[],
  dt: number,
  onDespawn?: (drop: T) => void,
): T[] {
  const kept: T[] = [];
  for (const drop of drops) {
    // An absorbing drop is owned by its animation — never re-process it.
    if (drop.absorbing) continue;
    // A thrown-away drop is owned by the blocked-discard stepper until it
    // leaves the screen: it never grows, shrinks, despawns or fades away
    // (parent AH-0MW0UAQ23005AC9L AC6).
    if (isDiscarding(drop)) {
      kept.push(drop);
      continue;
    }
    drop.powerUp.advance(dt);
    drop.graphics.setScale(drop.powerUp.currentScale);
    if (drop.powerUp.state === PowerUpState.DESPAWNED) {
      onDespawn?.(drop);
      drop.graphics.destroy();
    } else {
      kept.push(drop);
    }
  }
  return kept;
}

/**
 * Optional gates for {@link collectOverlappingDrops}.
 */
export interface CollectOverlapOptions<T extends DropLifecycleDrop> {
  /**
   * Whether this overlapping drop may actually be collected. Returning false
   * keeps it on the field (the six-slot pool is full and the kind is neither
   * held nor exempt — parent AC8).
   */
  canCollect?: (drop: T) => boolean;
  /**
   * Called for a drop that overlapped but was refused by `canCollect`, so the
   * caller can play feedback (the not-collectable cue). Kept separate from
   * `onCollect` so a refused drop never runs the collection path.
   */
  onBlocked?: (drop: T) => void;
}

/**
 * Collects every collectible drop whose current radius overlaps the player's
 * hull: the gate is `canCollect()` (≥ 3 % scale) plus hull-touches-bubble
 * (`dropCollectRadius(dropSize, scale)`). Calling `onCollect` removes the drop
 * from the returned array; the caller decides what collection applies.
 *
 * ## Six-slot collection gate (parent AH-0MVLIJT3M005HPHF AC8)
 *
 * `options.canCollect` is consulted for a drop that passes the geometric
 * gate. When it returns false the drop is **kept on the field** (it is not
 * collected, so no effect is applied and it stays collectable if a slot frees
 * later), its **stick window starts on that first refused frame** (producer
 * Q1a, parent AH-0MW0UAQ23005AC9L) and `options.onBlocked` runs so the caller
 * can give feedback — the shared combat scene plays the not-collectable cue
 * there. A null player leaves the drops untouched.
 *
 * ## Blocked stick-then-throw (parent AH-0MW0UAQ23005AC9L)
 *
 * A refused drop is snapped onto the ship here and follows it until the shared
 * stepper in `./blockedDropDiscard` throws it away; if a slot frees during the
 * window the drop is collected normally and the throw is **cancelled**
 * (producer Q3a), so it never both comes home and gets thrown. The stick is
 * **explicit**, not a Magnet side effect (producer Q2a): this seam snaps the
 * drop onto the ship itself, so the window behaves identically whether or not
 * the player owns Magnet. The thrown drop is **cosmetic** — once launched it
 * applies no effect and is no longer collectable, so it is exempt from the
 * collection gate; it is being discarded, not picked up.
 *
 * Parent: AH-0MW0UAQ23005AC9L.
 */
export function collectOverlappingDrops<T extends DropLifecycleDrop>(
  drops: T[],
  player: { x: number; y: number } | null,
  onCollect: (drop: T) => void,
  dropSize: number = POWER_UP_DROP_SIZE,
  options: CollectOverlapOptions<T> = {},
): T[] {
  if (!player) return drops;
  const hull = SHIP_SIZE / 2;
  const kept: T[] = [];
  for (const drop of drops) {
    // A thrown-away drop is being discarded: it is no longer collectable.
    if (isDiscarding(drop)) {
      kept.push(drop);
      continue;
    }
    if (drop.absorbing || !drop.powerUp.canCollect()) {
      kept.push(drop);
      continue;
    }
    const radius = dropCollectRadius(dropSize, drop.powerUp.currentScale);
    if (Math.hypot(player.x - drop.x, player.y - drop.y) <= hull + radius) {
      if (options.canCollect && !options.canCollect(drop)) {
        // Eligible for overlap but not for pickup: keep it live, snap it onto
        // the ship and start the stick window on this first refused frame
        // (idempotent, so later overlapping frames never restart it), then let
        // the caller explain why (the drop may become collectable later).
        startBlockedStick(drop, player);
        options.onBlocked?.(drop);
        kept.push(drop);
        continue;
      }
      // A slot freed inside the stick window: collect normally and cancel the
      // throw (producer Q3a).
      cancelBlockedDiscard(drop);
      onCollect(drop);
    } else {
      kept.push(drop);
    }
  }
  return kept;
}

/**
 * Applies the Magnet magnet pull to every collectible drop within range, reusing
 * the shared `applyMagnetAttraction` (range/speed defined in exactly one
 * place). No-op when no stacks are active.
 */
export function applyDropMagnet<T extends DropLifecycleDrop>(
  drops: T[],
  player: { x: number; y: number; size?: number } | null,
  stacks: number,
  dt: number,
): void {
  if (!player || stacks <= 0) return;
  // A thrown-away drop keeps the straight-line flight its throw gave it — the
  // Magnet never curbs it back toward the ship (parent AH-0MW0UAQ23005AC9L
  // AC6). Sticking drops are already re-anchored to the ship by the stepper.
  const pullable = drops.filter((drop) => !isDiscarding(drop));
  applyMagnetAttraction(pullable, player, stacks, dt);
}

/**
 * Plays the per-type pickup cue for a collected drop. One shared dispatcher so
 * every scene plays the same cue: a generic pop on every pickup, then the
 * dedicated Speed Boost/Extra Life/Magnet cue, the dedicated weapon/Reset cue, or the generic
 * collect chime fallback for types without a dedicated cue (Shield/Bomb/Phase Shift/Teleport).
 * Safe no-op without an AudioContext (headless tests).
 */
export function playDropPickupCue(drop: PickupCueDrop): void {
  try {
    // Generic collection pop — immediate tactile feedback on every pickup
    // (AH-0MUBYXR280018HST); plays alongside the per-type cue below.
    playPowerUpCollectPopSound();
    if (drop.weaponDropId) {
      switch (drop.weaponDropId) {
        case 'reset':
          playResetPickupSound();
          break;
        case 'spread':
          playSpreadPickupSound();
          break;
        case 'dual':
          playDualPickupSound();
          break;
        case 'rapid':
          playRapidPickupSound();
          break;
        case 'wave_laser':
          playWaveLaserPickupSound();
          break;
        default:
          playPowerUpCollectSound();
      }
      return;
    }
    switch (drop.dropId) {
      case 'speed_boost':
        playSpeedBoostCollectSound();
        break;
      case 'extra_life':
        playExtraLifeCollectSound();
        break;
      case 'magnet':
        playMagnetCollectSound();
        break;
      case 'mineral_scoop':
        // Mineral Scoop reuses the magnet field-hum cue (optional polish to
        // add a dedicated cue later).
        playMagnetCollectSound();
        break;
      default:
        // Shield shield, Bomb bomb, Phase Shift phase, Teleport teleport have no dedicated cue
        // in the audio module yet — generic chime fallback.
        playPowerUpCollectSound();
    }
  } catch {
    // Audio is best-effort in headless tests.
  }
}
