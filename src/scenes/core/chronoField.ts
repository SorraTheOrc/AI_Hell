/**
 * Ship-centred, range-limited Chrono Field time-scale resolver
 * (AH-0MWWDSB0B000XH7R, parent AH-0MWW5BI5C006WOI3).
 *
 * The Chrono Field used to multiply the whole enemy-bullet step by one global
 * scalar, braking every bullet on screen. It is now a **positional** dodge aid:
 * only enemy bullets whose centre lies inside the field — measured from the
 * player ship, with an inclusive boundary — are slowed; every bullet outside
 * advances at exactly `1.0×`.
 *
 * This module owns the membership rule **once**. `PlayScene._advanceBullets`,
 * `GymFormationScene._advanceEnemyBullets` (inherited by every formation gym),
 * `GymPowerUpsCombat._advanceEnemyBullets`, `GymLevel.tick` and
 * `GymRechargeTuning._advanceEnemyBullets` all pass the resolver built here
 * into the shared `advanceWrappingBullets` seam; no scene re-implements the
 * squared-distance test.
 *
 * The resolver is **pure and hot-loop-safe**: {@link createChronoTimeScaleResolver}
 * captures four scalars when built (ship x/y, squared radius, slowed scale),
 * reads the bullet's two position axes per call, and allocates nothing per
 * bullet or per call. The single closure is created once per frame, never once
 * per bullet.
 *
 * @module scenes/core/chronoField
 */

/** The unslowed enemy-bullet time scale (any bullet outside the field). */
export const NORMAL_BULLET_TIME_SCALE = 1;

/** Minimal positional shape shared by the player ship and a bullet view. */
export interface FieldPoint {
  readonly x: number;
  readonly y: number;
}

/** Minimal bullet shape the resolver reads: position lives on its view. */
export interface FieldBullet {
  readonly graphics: FieldPoint;
}

/**
 * The two level-resolved Chrono accesses the resolver needs. `EffectsRegistry`
 * satisfies this structurally, so the shared helper never imports the
 * power-ups module (and cannot drift from its single radius/scale source).
 */
export interface ChronoFieldSource {
  /** Current enemy-bullet scale (< 1 while the field is active, else 1). */
  enemyBulletTimeScale(): number;
  /** The level-resolved field radius in px (inclusive boundary). */
  chronoFieldRadius(): number;
}

/**
 * Pure membership + scale test for one bullet.
 *
 * Returns `slowScale` when the bullet's centre lies within (inclusive) the
 * field's squared radius of the ship, and exactly
 * {@link NORMAL_BULLET_TIME_SCALE} otherwise. The inclusive `<=` matches
 * `dangerDetection.isWithinRadiusSq`'s boundary rule: a bullet exactly on the
 * radius counts as **inside**.
 *
 * No easing and no hysteresis: every call is a fresh comparison of the
 * bullet's current position, so a bullet entering or leaving the field changes
 * step on that frame. The negative positions produced by the four-edge wrap are
 * compared directly, so a bullet just after a wrap is judged where it visually
 * is.
 *
 * @param bullet — the bullet being advanced (its pre-integration position).
 * @param shipX — player-ship world x (px).
 * @param shipY — player-ship world y (px).
 * @param radiusSq — the field radius squared (px²).
 * @param slowScale — the active Chrono scale (`< 1`) applied inside the field.
 * @returns the slowed scale inside the field, exactly `1` outside.
 */
export function resolveChronoTimeScale(
  bullet: FieldBullet,
  shipX: number,
  shipY: number,
  radiusSq: number,
  slowScale: number,
): number {
  const dx = bullet.graphics.x - shipX;
  const dy = bullet.graphics.y - shipY;
  return dx * dx + dy * dy <= radiusSq
    ? slowScale
    : NORMAL_BULLET_TIME_SCALE;
}

/**
 * Builds the per-bullet time-scale resolver a scene passes to
 * `advanceWrappingBullets` for one frame.
 *
 * The ship position, radius and slow scale are captured as scalars, so the
 * returned callback adds only the bullet's two position reads and a
 * squared-distance compare — no allocation, no per-bullet closure.
 *
 * The returned scale multiplies into the caller's `dt`, which already carries
 * any outer world scale (the teleport beat). The two therefore compose
 * multiplicatively, which is the seam future world slow-motion
 * (AH-0MWWDJCPS0005UQB) needs — it can scale `dt` itself without touching this
 * resolver.
 *
 * @param shipX — player-ship world x this frame (px).
 * @param shipY — player-ship world y this frame (px).
 * @param radius — the field radius in px (inclusive boundary).
 * @param slowScale — the active Chrono scale (`enemyBulletTimeScale()`).
 * @returns a pure `(bullet) => scale` callback for the shared seam.
 */
export function createChronoTimeScaleResolver(
  shipX: number,
  shipY: number,
  radius: number,
  slowScale: number,
): (bullet: FieldBullet) => number {
  const radiusSq = radius * radius;
  return (bullet) =>
    resolveChronoTimeScale(bullet, shipX, shipY, radiusSq, slowScale);
}

/**
 * Resolves the resolver a scene should pass to `advanceWrappingBullets` for
 * this frame, or `undefined` when the field cannot slow anything.
 *
 * Returning `undefined` keeps the common (field-inactive or no-player) frame on
 * the shared seam's uniform-`dt` fast path: no closure, no per-bullet call and
 * no extra position reads. The field radius is only consulted when the window
 * is active.
 *
 * The ship is read **once per frame** before the bullet loop, so every bullet
 * in the frame is judged against the same ship position.
 *
 * @param source — the scene's effects registry (radius + scale source).
 * @param ship — the player ship this frame, or `null` before spawn.
 * @returns the per-bullet resolver, or `undefined` for a uniform step.
 */
export function createChronoResolverFor(
  source: ChronoFieldSource,
  ship: FieldPoint | null,
): ((bullet: FieldBullet) => number) | undefined {
  if (ship === null) return undefined;
  const slowScale = source.enemyBulletTimeScale();
  // `>=` (not `!==`) so a nonsensical > 1 scale can never speed bullets up.
  if (slowScale >= NORMAL_BULLET_TIME_SCALE) return undefined;
  return createChronoTimeScaleResolver(
    ship.x,
    ship.y,
    source.chronoFieldRadius(),
    slowScale,
  );
}
