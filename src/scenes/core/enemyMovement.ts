/**
 * Enemy movement-component registry and archetype mapping
 * (AH-0MXCF2Q1F0054NCU).
 *
 * `src/scenes/core/movementComponent.ts` defines the contract and the
 * registry; each formation archetype's motion lives in its own pure
 * component module (`scoutWiggle`, `tankHoldMove`, `phaserOrbit`,
 * `swarmClusterDrift`, `diverStateMachine`). This module is the single place
 * that:
 *
 * - maps an archetype key to the component id it resolves by default, and
 * - owns the shared {@link ENEMY_MOVEMENT_REGISTRY} every archetype entity
 *   registers with.
 *
 * `BaseEnemy` resolves its component through
 * {@link movementComponentIdForArchetype} unless the entity's config carries
 * an explicit `movementId`, so an authoring config can attach any registered
 * path to any enemy without editing the class. Because every archetype in
 * the game and in every gym consumes this one registry, gym↔game parity is
 * preserved by construction (AGENTS.md).
 *
 * Archetypes with no entry here (`boss`, `asteroid`, `grunt`, `ghost`,
 * `centipede`, `raider`, …) either keep their own formation seam or are
 * documented intentional exceptions — see
 * `docs/ENEMY_DESIGN_AND_IMPLEMENTATION.md`.
 *
 * @module scenes/core/enemyMovement
 */

import { diverStateMachine, DIVER_STATE_MACHINE_ID } from './diverStateMachine';
import { MovementComponentRegistry } from './movementComponent';
import { phaserOrbit, PHASER_ORBIT_ID } from './phaserOrbit';
import { scoutWiggle, SCOUT_WIGGLE_ID } from './scoutWiggle';
import { swarmClusterDrift, SWARM_CLUSTER_DRIFT_ID } from './swarmClusterDrift';
import { tankHoldMove, TANK_HOLD_MOVE_ID } from './tankHoldMove';

/**
 * Default movement component for each formation archetype.
 *
 * The keys are the `archetype` values the entities expose (and the scene's
 * enemy keys); the values are the component ids registered with
 * {@link ENEMY_MOVEMENT_REGISTRY}.
 */
export const ARCHETYPE_MOVEMENT_IDS = {
  scout: SCOUT_WIGGLE_ID,
  tank: TANK_HOLD_MOVE_ID,
  phaser: PHASER_ORBIT_ID,
  swarm: SWARM_CLUSTER_DRIFT_ID,
  diver: DIVER_STATE_MACHINE_ID,
} as const;

/** An archetype that resolves its motion from a registered component. */
export type FormationArchetype = keyof typeof ARCHETYPE_MOVEMENT_IDS;

/**
 * Resolves the default component id for an archetype key, or `undefined`
 * when the archetype has no registered movement component.
 */
export function movementComponentIdForArchetype(
  archetype: string,
): string | undefined {
  const ids = ARCHETYPE_MOVEMENT_IDS as Readonly<Record<string, string>>;
  return ids[archetype];
}

/**
 * Builds a registry with every formation movement component registered.
 *
 * Exposed for tests and for any future scene that needs an isolated
 * registry; entities use the shared {@link ENEMY_MOVEMENT_REGISTRY}.
 */
export function createEnemyMovementRegistry(): MovementComponentRegistry {
  const registry = new MovementComponentRegistry();
  registry.register(scoutWiggle);
  registry.register(tankHoldMove);
  registry.register(phaserOrbit);
  registry.register(swarmClusterDrift);
  registry.register(diverStateMachine);
  return registry;
}

/**
 * The one movement registry consumed by the game and every gym.
 *
 * Components are stateless; only per-entity state lives in the registry, and
 * each entity releases its registration when it is destroyed.
 */
export const ENEMY_MOVEMENT_REGISTRY = createEnemyMovementRegistry();
