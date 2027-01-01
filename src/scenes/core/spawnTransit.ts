/**
 * Shared wormhole-transit destination seam (AH-0MVRMHQC9003VDNN).
 *
 * Every spawn site — the shipped `PlayScene._spawnEnemy`, the formation gyms
 * (`GymFormationScene._spawnFormation`), the level-launch gym
 * (`GymLevel.spawnWave`) and the boss gym's phase minions (`GymBoss`) — asks
 * **this one function** where a newly emerged enemy should travel to. The rule
 * is defined exactly once so the game and every gym cannot drift:
 *
 * 1. **Autonomous movers are exempt.** Entities that own their motion are
 *    classified `autonomous` and never target a formation slot. There are two
 *    flavours:
 *    - a self-driven entity (`autonomousPositioning`, e.g. the Raider, whose
 *      patrol/attack state drives its own position) gets **no** destination at
 *      all: it emerges at the wormhole and its own motion carries it out.
 *      Forcing a destination would fight that motion and pop the entity into
 *      place when the spawn window ends;
 *    - a **free-path** archetype (Scout, Tank, Phaser, Swarm, Sine Waver —
 *      AH-0MYAIN24X003UT2E, AH-0MYAIN37B0072UMH) flies a bounded shape about
 *      its spawn anchor and never returns to a formation slot, so its
 *      destination is its **own live position** (its seeded path displacement
 *      at the spawn anchor, or the live `formationSlot` it exposes) and never
 *      a drifting formation slot.
 * 2. **Orbital entities target their live slot.** The Phaser exposes a live
 *    `formationSlot(baseX, baseY)` seam (AH-0MVEXVME1004SIIS, Q2=A); the
 *    transit targets that slot instead of the grid line, so a Phaser never
 *    appears in a straight line and then snaps onto the ring when the spawn
 *    window ends (AH-0MVEXVME1004SIIS, AH-0MVF4P31M0033RAC). The slot is
 *    re-resolved every frame by the caller's destination function, so the
 *    advancing orbit is tracked and the enemy lands exactly on its ring
 *    position.
 * 3. **Everything else keeps the grid slot.** A non-orbital enemy travels to
 *    `base + offset × spacing` — the formation slot it will occupy once the
 *    spawn window closes.
 *
 * ## What this module does *not* own
 *
 * The **base** is scene structure, not the rule. `PlayScene` supplies the
 * live `marchState` base for a march block (or `startX + driftX`, `startY`
 * otherwise); `GymFormationScene` supplies its formation base;
 * `GymLevel` supplies its launched formation base plus its `driftX`;
 * `GymBoss` has no wormhole origin at all and asks for the in-place
 * exemption. Each site keeps that computation and passes the result here.
 *
 * The function is deliberately **pure and Phaser-free**:
 *
 * - it takes a narrow structural input type (no entity classes, no scenes),
 *   so gyms with their own entity shapes can consume it;
 * - it never reads scene fields;
 * - it never mutates the entity (or its inputs) — the `formationSlot` call is
 *   the entity's own read-only seam.
 *
 * ## Duplicate-body guard
 *
 * The helper is registered in `EPIC_SHARED_HELPERS`
 * (`src/scenes/core/CombatScene.equivalence.test.ts`), so a scene that
 * re-introduces the autonomous/orbital/offset branch chain fails the
 * repo-wide duplicate-body guard.
 *
 * @module scenes/core/spawnTransit
 */

import {
  isFreeMovementPathRun,
  type MovementPathRun,
} from './movementPaths';

/** A 2D position (px). */
export interface SpawnTransitPoint {
  readonly x: number;
  readonly y: number;
}

/** This enemy's position within its formation, relative to the base. */
export interface SpawnTransitOffset {
  /** Formation row — 0 is the front/apex. */
  readonly row: number;
  /** Formation column — negative values hug the left wing. */
  readonly col: number;
}

/**
 * The structural entity view the rule reads. Never imported from an entity
 * class: the seam only needs these optional capabilities, so a gym can pass
 * its own shape (and `GymLevel` can pass the autonomous-mover capability alone
 * until it adopts the orbital seam).
 */
export interface SpawnTransitEntity {
  /**
   * True for an entity that drives its own position (the Raider). Such an
   * entity is exempt from transit: it emerges and carries itself out.
   */
  readonly autonomousPositioning?: boolean;
  /**
   * Live orbital-slot seam (the Phaser, AH-0MVEXVME1004SIIS). Receives the
   * current formation base and returns the entity's live orbit position, so
   * the entity's own geometry stays authoritative.
   */
  readonly formationSlot?: (baseX: number, baseY: number) => SpawnTransitPoint;
  /**
   * The entity's shared movement-path run, read structurally so a free-path
   * archetype (AH-0MYAIN24X003UT2E) transits to its live anchored position
   * (spawn anchor + its own path displacement) rather than a formation slot.
   */
  readonly movementPathRun?: MovementPathRun;
}

/** Everything the shared transit rule reads. */
export interface SpawnTransitInput {
  /** The emerging entity, read structurally (never mutated). */
  entity: SpawnTransitEntity;
  /**
   * Whether this spawn is a wormhole transit at all. `false` for an in-place
   * spawn with no wormhole origin (boss minions), which always resolves to
   * `undefined` ("spawn in place"). `true` for a wave/formation entry.
   */
  transit: boolean;
  /**
   * The formation base position for this frame — the scene-owned march base,
   * drift base or formation base. Recompute it every frame to track a moving
   * block/orbit.
   */
  base: SpawnTransitPoint;
  /** This enemy's formation offset from {@link base}. */
  offset: SpawnTransitOffset;
  /** Horizontal formation spacing (px). */
  spacingX: number;
  /** Vertical formation spacing (px). */
  spacingY: number;
}

/**
 * How the transit seam classifies an entity's motion ownership
 * (AH-0MYAIN37B0072UMH).
 *
 * - `autonomous` — the entity owns its position: a self-driven mover
 *   (`autonomousPositioning`) or a **free-path** archetype (Scout, Tank,
 *   Phaser, Swarm, Sine Waver). No formation slot is ever targeted.
 * - `orbital` — the entity exposes a live `formationSlot` seam but does not
 *   fly a free path; the transit follows that slot.
 * - `slot` — everything else (including the tethered archetypes, which return
 *   to their formation slot): the transit targets the grid slot.
 */
export type SpawnTransitMoverClass = 'autonomous' | 'orbital' | 'slot';

/**
 * Classifies the entity's motion ownership — the one place the seam decides
 * whether a free-path archetype is an autonomous mover
 * (AH-0MYAIN37B0072UMH).
 *
 * Precedence is deliberate: `autonomousPositioning` first (a self-driven entity
 * is never a path archetype), then a **free** movement-path run, then the
 * orbital seam. A free-path entity that also exposes `formationSlot` (the
 * Phaser) is still `autonomous` — its own live position is what the transit
 * follows.
 */
export function classifySpawnTransitMover(
  entity: SpawnTransitEntity,
): SpawnTransitMoverClass {
  if (entity.autonomousPositioning) return 'autonomous';
  if (isFreeMovementPathRun(entity.movementPathRun)) return 'autonomous';
  if (typeof entity.formationSlot === 'function') return 'orbital';
  return 'slot';
}

/**
 * Resolves where a spawning enemy should transit to — the single definition
 * of the "autonomous exemption → orbital live slot → grid-slot/offset
 * fallback" rule (AH-0MVRMHQC9003VDNN).
 *
 * @returns The transit destination, or `undefined` meaning **no transit —
 *   spawn in place** (a self-driven autonomous mover, or a spawn with no
 *   wormhole origin).
 */
export function resolveSpawnTransitTarget(
  input: SpawnTransitInput,
): SpawnTransitPoint | undefined {
  if (!input.transit) return undefined;
  const mover = classifySpawnTransitMover(input.entity);
  // A self-driven entity owns its motion outright: no destination at all.
  if (mover === 'autonomous' && input.entity.autonomousPositioning) {
    return undefined;
  }

  const { base, offset, spacingX, spacingY } = input;
  // An autonomous mover that reached here flies a free path: its destination is
  // the entity's own live position — the orbital seam when it exposes one (the
  // Phaser), else its seeded path displacement at the spawn anchor.
  const orbitalSlot = input.entity.formationSlot;
  if (mover !== 'slot' && typeof orbitalSlot === 'function') {
    // The entity's own live slot stays authoritative (AH-0MVF4P31M0033RAC).
    return orbitalSlot.call(input.entity, base.x, base.y);
  }
  let pathX = 0;
  let pathY = 0;
  if (mover === 'autonomous') {
    // A free path flies from its spawn anchor; the caller passes that anchor as
    // `base`, so the transit destination tracks the entity's live rendered
    // position (relative displacement from the seeded t = 0 offset).
    const run = input.entity.movementPathRun;
    pathX = run!.x - run!.initialX;
    pathY = run!.y - run!.initialY;
  }
  return {
    x: base.x + offset.col * spacingX + pathX,
    y: base.y + offset.row * spacingY + pathY,
  };
}
