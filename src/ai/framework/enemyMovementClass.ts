/**
 * Bot-side archetype → movement-class map
 * (AH-0MWM0C6OW006G5SE · Feature 1 of the hazard motion-model epic).
 *
 * The bot reasons over a read-only `BotSnapshot` whose enemies expose only an
 * `archetype` string (e.g. `'diver'`, `'raider'`). Predictive hazard handling
 * needs the enemy's {@link EnemyMovementClass} — whether its contact body
 * curves, dives, patrols, holds formation or drifts — without importing a
 * scene, an entity or the runtime config store into the decision layer.
 *
 * This module is therefore a **static, frozen literal** mirroring the
 * `movementClass` column of `src/data/enemy-configs.csv`. It is deliberately
 * not a `configStore` lookup: the decision path stays pure and allocation-free
 * per snapshot, and the committed CSV remains the single source of truth.
 *
 * **Drift guard.** `enemyMovementClass.test.ts` reads
 * `src/data/enemy-configs.csv` and asserts every archetype's resolved class
 * equals its committed `movementClass` — in both directions — so the map and
 * the data source cannot silently diverge. Add a CSV row and update this map
 * in the same change.
 *
 * Unknown or absent archetypes (hand-built fixtures, an entity type the CSV
 * does not ship) fall back to {@link DEFAULT_BOT_ENEMY_MOVEMENT_CLASS}
 * (`roamer`): a hazard whose trajectory shape is unknown is treated as an
 * independent drift, the conservative "assume it keeps going" case.
 *
 * @module src/ai/framework/enemyMovementClass
 */

import type { EnemyMovementClass } from '../../core/configTypes';
import { isFreePathArchetype } from '../../scenes/core/movementPaths';

/**
 * The movement class the bot assumes when an archetype is unknown or absent.
 * Deliberately `roamer` (not the CSV/code-config default `formation`): an
 * unrecognised hazard is not assumed to move in step with a formation.
 */
export const DEFAULT_BOT_ENEMY_MOVEMENT_CLASS: EnemyMovementClass = 'roamer';

/**
 * Frozen `archetype → EnemyMovementClass` mirror of the `movementClass`
 * column in `src/data/enemy-configs.csv` (all 21 shipped archetypes).
 */
export const ENEMY_MOVEMENT_CLASS_BY_ARCHETYPE: Readonly<
  Record<string, EnemyMovementClass>
> = Object.freeze({
  scout: 'formation',
  diver: 'diver',
  tank: 'formation',
  phaser: 'formation',
  swarm: 'formation',
  boss: 'formation',
  asteroid: 'roamer',
  harvester: 'roamer',
  march: 'formation',
  capturer: 'formation',
  'ghost-chase': 'chaser',
  'ghost-ambush': 'chaser',
  'ghost-flank': 'chaser',
  'ghost-wander': 'chaser',
  grunt: 'chaser',
  raider: 'patroller',
  'lane-traffic': 'roamer',
  'orbital-strike': 'roamer',
  swooper: 'formation',
  'sine-waver': 'formation',
  looper: 'formation',
});

/**
 * Resolves an archetype key to its movement class, falling back to
 * {@link DEFAULT_BOT_ENEMY_MOVEMENT_CLASS} for an unknown or absent key.
 *
 * Uses an own-property check so inherited object keys (`constructor`,
 * `__proto__`, …) can never be mistaken for an archetype.
 *
 * @param archetype - The enemy's archetype key, or `undefined`/`null`/`''`.
 */
export function resolveEnemyMovementClass(
  archetype: string | null | undefined,
): EnemyMovementClass {
  if (!archetype) return DEFAULT_BOT_ENEMY_MOVEMENT_CLASS;
  return Object.prototype.hasOwnProperty.call(
    ENEMY_MOVEMENT_CLASS_BY_ARCHETYPE,
    archetype,
  )
    ? ENEMY_MOVEMENT_CLASS_BY_ARCHETYPE[archetype]
    : DEFAULT_BOT_ENEMY_MOVEMENT_CLASS;
}

/**
 * Whether `archetype` is one of the **free-path** archetypes — an enemy that
 * flies a bounded shape about its spawn anchor instead of drifting with its
 * formation (AH-0MYAIN37B0072UMH).
 *
 * This is a second, orthogonal bot-side dimension, **not** a movement class:
 * the CSV `movementClass` column stays `formation` for these archetypes (it
 * drives wave balance, R1–R4) and the drift guard in
 * `enemyMovementClass.test.ts` keeps the mirror tied to it. What the hazard
 * model needs to know is that their motion is anchored, so a straight-line
 * drift prediction is wrong for them — the shared movement seam owns that fact
 * (`FREE_PATH_ARCHETYPE_PATH_ID` in `src/scenes/core/movementPaths.ts`) and the
 * drift guard in `src/entities/enemyMovementWiring.test.ts` ties it to the
 * entity defaults.
 */
export function isAnchoredHazardArchetype(
  archetype: string | null | undefined,
): boolean {
  return isFreePathArchetype(archetype);
}

/**
 * The anchored archetypes whose shape a **constant-curvature arc** describes
 * well enough to predict with (AH-0MYAIN37B0072UMH).
 *
 * Measured over the shipped shapes (see
 * `src/ai/framework/hazardMotionModel.freePath.test.ts`), predicting an
 * anchored hazard along its fitted arc is a large improvement for the shapes
 * that turn at a steady rate — the Phaser's circular orbit and the Swarm's
 * spiral, where the straight-line drift model under-predicted the closest
 * approach by 14–19 px and the arc brings it to ~10 px on the safe side — and
 * it is **not** an improvement for the others: the diagonal run is straight
 * between its reflections, the vertical patrol turns too slowly for the arc to
 * matter, and the Sine Waver's weave reverses inside the prediction horizon, so
 * a constant-curvature extrapolation of it is worse than a straight line.
 * Those three therefore keep the class model unchanged.
 */
export const ANCHORED_ARC_ARCHETYPES: readonly string[] = Object.freeze([
  'phaser',
  'swarm',
]);

/**
 * Whether an anchored archetype's motion is well described by the fitted arc
 * (see {@link ANCHORED_ARC_ARCHETYPES}).
 */
export function isAnchoredArcArchetype(
  archetype: string | null | undefined,
): boolean {
  return (
    typeof archetype === 'string' &&
    ANCHORED_ARC_ARCHETYPES.includes(archetype)
  );
}
