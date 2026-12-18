/**
 * Shared enemy-fire dispatcher (parent AH-0MUII2FJ5007MDDA, gap 2).
 *
 * The archetype-key → `tryFire*` mapping used to be duplicated in
 * `PlayScene._fireFor` and `GymFodderEnemies.collectBullets`, with a third copy in
 * `GymPowerUpsCombat._tickScouts` that also used a fake fixed 16 ms clock.
 * This module is the single seam: every scene resolves an enemy's fire method
 * here, so wiring a new archetype (e.g. the planned Harvester) is a one-line
 * change and the fire cadence is always driven by the caller's scene clock.
 *
 * The dispatcher takes `now` as an explicit parameter rather than reading a
 * clock itself, so the seam survives the planned beat-clock fire scheduling
 * (`AH-0MUAYB8EH005RJ8B`) and stays deterministic under test.
 *
 * @module entities/enemyFire
 */

/**
 * Canonical archetype-key → `tryFire*` method-name mapping. This is the one
 * place a new enemy archetype is wired for firing.
 */
export const ENEMY_FIRE_METHODS = {
  scout: 'tryFireAimedBullet',
  // Space Invaders marching block (AH-0MV01EDZS0005R20): aimed shots, gated
  // by the level's fire rule exactly like the Scout.
  march: 'tryFireAimedBullet',
  diver: 'tryFireSpreadBurst',
  tank: 'tryFireRadialBurst',
  phaser: 'tryFireRadialBullets',
  swarm: 'tryFireBurstBullet',
  // The Harvester never fires. An explicit non-firing entry (rather than a
  // missing key) keeps it out of the aimed-shot fallback and documents the
  // intent next to the firing archetypes.
  harvester: 'tryFireNone',
  // The Galaga capturer never fires a bullet — its beam is a distinct hazard
  // resolved by the shared capture-beam step (AH-0MV01EFII008298D).
  capturer: 'tryFireNone',
  // Pac-Man personality pursuers (AH-0MV01EH2U008XT3Q) never fire at any
  // level — their threat is body contact, resolved by the shared enemy-body
  // collision rule. Explicit non-firing entries keep them out of the
  // aimed-shot fallback.
  'ghost-chase': 'tryFireNone',
  'ghost-ambush': 'tryFireNone',
  'ghost-flank': 'tryFireNone',
  'ghost-wander': 'tryFireNone',
  // Centipede segments (classic-arcade archetype, AH-0MV01EJ92008ZZ86) never
  // fire at any level — the weaving linked body is the threat. An explicit
  // non-firing entry keeps the key out of the aimed-shot fallback.
  centipede: 'tryFireNone',
  // Robotron homing-horde grunts (classic-arcade archetype,
  // AH-0MV01EKTL001NRE6) never fire at any level — the swarm of bodies is the
  // threat. An explicit non-firing entry keeps the key out of the aimed-shot
  // fallback.
  grunt: 'tryFireNone',
  // Defender patrol-and-attack raider (classic-arcade archetype,
  // AH-0MV01EM7U0033W7L) fires an aimed shot during its committed attack run;
  // the level fire rule (shootEnabled, Levels 4+) and the attack-mode gate are
  // enforced inside the entity's `tryFireAimedBullet`.
  raider: 'tryFireAimedBullet',
  // Net-new Galaxian-style swooper (AH-0MXCE2GCY007CE69) shares the Scout's
  // aimed-shot seam (two-phase tell + shared pellet visual); its signature
  // difference is the shared `swoop` movement path, not a new fire rule.
  swooper: 'tryFireAimedBullet',
  // Net-new R-Type-style sine waver (AH-0MXCE2GWZ005P5T5) shares the Scout's
  // aimed-shot seam (two-phase tell + shared pellet visual); its signature
  // difference is the pronounced shared `weave` movement path, not a new fire
  // rule.
  'sine-waver': 'tryFireAimedBullet',
  // Net-new looping figure-eight flyer (AH-0MXCE2HH9004ZEHJ) shares the
  // Scout's aimed-shot seam (two-phase tell + shared pellet visual); its
  // signature difference is the continuous shared `loop` movement path, not a
  // new fire rule.
  looper: 'tryFireAimedBullet',
  // Missile Command orbital strike (AH-0MV01ENX00055CG1) never fires bullets
  // — its threat is the telegraphed falling projectile that detonates in a
  // radial burst. An explicit non-firing entry keeps it out of the aimed-shot
  // fallback.
  'orbital-strike': 'tryFireNone',
  // Frogger lane traffic (classic-arcade archetype, AH-0MV01EPM40008N8T) never
  // fires — the moving lane body is the threat. An explicit non-firing entry
  // keeps the key out of the aimed-shot fallback.
  'lane-traffic': 'tryFireNone',
} as const;

/** A method name that participates in the shared mapping. */
export type EnemyFireMethod =
  (typeof ENEMY_FIRE_METHODS)[keyof typeof ENEMY_FIRE_METHODS];

/**
 * Fallback method for unknown/custom keys — mirrors the Scout default used
 * by the previous per-scene copies, so Save As enemies (custom keys) keep
 * firing with the aimed-shot behaviour.
 */
export const DEFAULT_ENEMY_FIRE_METHOD: EnemyFireMethod = 'tryFireAimedBullet';

/**
 * Method name used for archetypes that deliberately never fire. It is not
 * implemented by any entity, so {@link fireForEnemy} always returns `[]` for
 * such an archetype — and, because it is an explicit mapping, the key can
 * never fall back to the aimed shot.
 */
export const NON_FIRING_FIRE_METHOD: EnemyFireMethod = 'tryFireNone';

/** Resolves the `tryFire*` method name for an enemy archetype key. */
export function enemyFireMethod(enemyKey: string): EnemyFireMethod {
  return (
    (ENEMY_FIRE_METHODS as Record<string, EnemyFireMethod | undefined>)[
      enemyKey
    ] ?? DEFAULT_ENEMY_FIRE_METHOD
  );
}

/**
 * Fires an enemy once through the shared dispatcher, appending whatever it
 * fired to `out`.
 *
 * This is the allocation-free form of {@link fireForEnemy}: it never creates
 * the result array, so a scene that collects one frame of fire from every
 * enemy can push straight into its live bullet list (AH-0MVXV0F0Y004NENT).
 * The dispatch itself — the spawning gate, the archetype mapping and the
 * single-bullet-or-array normalisation — lives **only** here, so the two
 * entry points cannot drift (gym↔game parity, AH-0MUGZDTFX004RBD1):
 * `fireForEnemy` is a thin wrapper that allocates `out` and delegates.
 *
 * @param entity — the enemy entity (structurally any object exposing the
 *   mapped `tryFire*(now)` method); typed `unknown` so every scene's entity
 *   type can be passed without a cast.
 * @param enemyKey — the archetype key (e.g. `scout`, `diver`); unknown keys
 *   fall back to the aimed shot.
 * @param now — the caller's scene clock in milliseconds.
 * @param out — the caller-owned array the fired bullets are appended to, in
 *   fire order. Never reallocated or replaced by this helper.
 */
export function collectEnemyFire<TBullet>(
  entity: unknown,
  enemyKey: string,
  now: number,
  out: TBullet[],
): void {
  if (entity === null || entity === undefined) return;
  // Spawning enemies are still growing — they cannot fire yet.
  if ((entity as { isSpawning?: boolean }).isSpawning) return;
  const method = enemyFireMethod(enemyKey);
  const fn = (entity as Record<string, unknown>)[method];
  if (typeof fn !== 'function') return;
  const result = (fn as (n: number) => unknown).call(entity, now);
  if (Array.isArray(result)) {
    for (const bullet of result as TBullet[]) out.push(bullet);
    return;
  }
  if (result !== null && result !== undefined) out.push(result as TBullet);
}

/**
 * Fires an enemy once through the shared dispatcher.
 *
 * The allocating form: it owns the returned array. A per-frame hot loop that
 * only needs to append the fire to an existing list should call
 * {@link collectEnemyFire} instead (AH-0MVXV0F0Y004NENT).
 *
 * @param entity — the enemy entity (structurally any object exposing the
 *   mapped `tryFire*(now)` method); typed `unknown` so every scene's entity
 *   type can be passed without a cast.
 * @param enemyKey — the archetype key (e.g. `scout`, `diver`); unknown keys
 *   fall back to the aimed shot.
 * @param now — the caller's scene clock in milliseconds.
 * @returns the bullets fired this call, always as a new array (the mapping's
 *   methods return either a single bullet or an array).
 */
export function fireForEnemy<TBullet>(
  entity: unknown,
  enemyKey: string,
  now: number,
): TBullet[] {
  const fired: TBullet[] = [];
  collectEnemyFire<TBullet>(entity, enemyKey, now, fired);
  return fired;
}
