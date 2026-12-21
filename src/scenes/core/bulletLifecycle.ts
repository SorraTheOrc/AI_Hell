/**
 * Shared projectile-lifecycle helpers (parent AH-0MUII2FJ5007MDDA, gap 3).
 *
 * Enemy-bullet *advance + four-edge wrap + lifetime expiry* was copy-pasted
 * in `PlayScene._advanceBullets`, `GymFormationScene.tick` and
 * `GymPowerUpsCombat._advanceEnemyBullets`; player-bullet advancement
 * (`advanceAndCull`) was repeated in `PlayScene`, `GymFormationScene` and
 * `GymWeapons`. A wrap/expiry fix therefore reached one scene only. Both
 * behaviours now live in the single helpers below and every scene consumes
 * them, so the semantics cannot drift apart (AH-0MU960UTE001PTV0).
 *
 * ## Movement components (AH-0MXC4421N000KJ76)
 *
 * Since AH-0MXC4421N000KJ76 a bullet's **path** is a shared
 * `MovementComponent` (`scenes/core/bulletMovement.ts`), the same contract
 * enemy movement uses — never hard-coded `vx`/`vy` integration. Bullets
 * default to the `constant` component (seeded from `vx`/`vy`), so every
 * existing straight shot is unchanged, while a bullet configured with a
 * `weave`/`sine` pattern curves through the same advance call. Wrap, fade
 * and lifetime expiry stay here: this refactor changed *how a bullet's
 * heading/position advances*, not its lifecycle.
 *
 * @module scenes/core/bulletLifecycle
 */

import { GAME_HEIGHT, GAME_WIDTH } from '../../core/constants';
import { advanceAndCull, type PlayerBullet } from '../../entities/PlayerBullet';
import {
  createBulletMovement,
  type BulletMovementHandle,
} from './bulletMovement';
import {
  MAX_BEHAVIOUR_PROJECTILES,
  MAX_BEHAVIOUR_STEPS_PER_FRAME,
  type BulletBehaviourHandle,
} from './bulletBehaviour';
import type { EnemyBeamHazardHandle } from './enemyBeamHazard';

/**
 * The minimal visual-object contract a bullet view must satisfy: the shared
 * lifecycle reads its position and scale, destroys it on expiry.
 *
 * Since AH-0MW2DAY2L004QSKF a bullet's view is a **sprite of a cached
 * texture**, not a Graphics object; the structural type keeps the lifecycle
 * agnostic (and lets tests supply a plain Graphics double).
 */
export interface BulletView {
  /** World x position (px). */
  x: number;
  /** World y position (px). */
  y: number;
  /** Current scale factor; read by collision code to compute the hit radius.
   *  The shared lifecycle sets this to 1.0 → ~0 during the last 20 % of
   *  the bullet's lifetime (AH-0MWJ9PMYF005N588).
   */
  scale: number;
  /** Set the sprite scale (both axes uniformly). */
  setScale(x: number, y?: number): void;
  /** Removes the view from the scene. */
  destroy(fromScene?: boolean): void;
}

/**
 * Minimal structural contract an enemy bullet must satisfy for the shared
 * lifecycle helper to own it. `PlayEnemyBullet` (game),
 * `FormationSceneBullet` (formation gym) and `ScoutBullet` (combat gym) all
 * satisfy it structurally.
 */
export interface WrappingBullet {
  /** The bullet's view — the helper advances its x/y position. */
  readonly graphics: BulletView;
  /** Horizontal speed (px/s). */
  vx: number;
  /** Vertical speed (px/s). */
  vy: number;
  /** Bullet lifetime in seconds (AH-0MU960UTE001PTV0). */
  lifetime: number;
  /** Elapsed time since creation (seconds). */
  elapsed: number;
  /**
   * Optional per-frame animation hook for shapes that move with the bullet's
   * age (the pellet's faint pulse, AH-0MV822CQL005R4MM). Present only on
   * identity bullets whose shape animates; called with the elapsed seconds.
   * It animates the cached-texture sprite's scale/alpha, never a redraw;
   * absent → a static sprite (no per-frame cost).
   */
  redraw?: (elapsed: number) => void;
  /**
   * Movement component driving this bullet's path (AH-0MXC4421N000KJ76).
   * Firing code attaches a seeded handle for the configured pattern; absent →
   * the shared lifecycle attaches the default `constant` component from
   * `vx`/`vy` on first advance (existing bullets keep their exact path).
   */
  movement?: BulletMovementHandle;
  /**
   * Registered bullet movement pattern id used when the bullet carries no
   * pre-built `movement` handle (default `constant`). Lets a plain bullet
   * object from a gym or an unseeded caller select any registered pattern
   * through config; a moving pattern created this way uses the deterministic
   * fallback phase (pass a seeded `movement` handle from firing code for a
   * run-varying seeded phase).
   */
  movementPattern?: string;
  /**
   * Optional per-frame behaviour handle (AH-0MXCCKH9S0061NC7): homing,
   * mine or beam. Absent (or an explicit `straight` kind) ⇒ the unchanged
   * straight fast path, so existing bullets are byte-identical. Stepped by
   * this shared lifecycle with the live target, never by a scene loop.
   */
  behaviour?: BulletBehaviourHandle;
  /**
   * Optional stationary telegraphed beam hazard (AH-0MXCCKJD8007AVNT): the
   * shared `enemyBeamHazard` handle carried by the laser weapon's marker
   * bullet. Stepped here on the same scaled step as every other projectile;
   * a hazard bullet never wraps (a beam is a finite straight segment) and the
   * shared combat collision pass consumes its damage-once hit.
   */
  beamHazard?: EnemyBeamHazardHandle;
}

/** Live target a bullet behaviour aims at / tests proximity against (px). */
export interface BulletBehaviourTarget {
  readonly x: number;
  readonly y: number;
}

/**
 * Steers a homing bullet onto its behaviour heading at its current speed,
 * writing both the bullet velocity and its movement component state so this
 * frame's integration flies the new heading (the `constant` component reads
 * `state.vx`/`state.vy`; `weave`/`sine` read `state.heading`/`speed`).
 */
function applyHomingHeading(
  bullet: WrappingBullet,
  movement: BulletMovementHandle,
  heading: number,
): void {
  const speed = Math.hypot(bullet.vx, bullet.vy);
  const vx = Math.cos(heading) * speed;
  const vy = Math.sin(heading) * speed;
  bullet.vx = vx;
  bullet.vy = vy;
  const state = movement.state;
  if (typeof state['vx'] === 'number') {
    state['vx'] = vx;
    state['vy'] = vy;
  }
  if (typeof state['heading'] === 'number') {
    state['heading'] = heading;
    state['speed'] = speed;
  }
}

/**
 * Advances every enemy bullet by `dt` seconds: integrates its velocity,
 * wraps its position at all four screen edges, and expires it once its
 * lifetime elapses (destroying its Graphics so it leaves the display list).
 *
 * Bullets are never culled for leaving the screen — they wrap across the
 * seam and persist until their configured lifetime ends, matching the player
 * ship / asteroid model (AH-0MU960UTE001PTV0).
 *
 * The array is mutated **in place** (expired bullets are spliced out), which
 * matches the previous per-scene loops and keeps scene-owned references valid.
 *
 * **This is the one seam every scene uses to scale enemy-bullet time.**
 * The optional per-bullet resolver (AH-0MWWDS9DZ0030HX2) lets a power-up
 * slow *some* bullets inside a single call — Chrono Field's range-limited
 * slow and any future world slow-motion scale compose through it, never as a
 * per-scene copy. Omitting the resolver reproduces today's uniform-`dt`
 * behaviour exactly.
 *
 * @param bullets - The live bullet array; mutated in place.
 * @param dt - Time step in seconds.
 * @param width - World width (px); defaults to the game width.
 * @param height - World height (px); defaults to the game height.
 * @param resolveScale - Optional per-bullet time-scale resolver: consulted
 *   exactly once per bullet per call, from the bullet's **pre-integration**
 *   position, returning the scale for that bullet's step (`dt × scale`
 *   governs integration, ageing, fade and expiry). A pure, side-effect-free
 *   resolver keeps the seam composable with a multiplicative outer scale on
 *   `dt` — the composition point for future world slow-motion
 *   (AH-0MWWDJCPS0005UQB). Absent → scale 1.
 * @param target - Optional live target (the player ship position) for a
 *   bullet's carried behaviour (AH-0MXCCKH9S0061NC7): stepped before
 *   integration with the target position relative to the bullet on the same
 *   scaled `step`. Absent → behaviours stay frozen (straight flight). Never
 *   read for bullets without an active behaviour, so the straight fast path
 *   is unchanged.
 * @returns The same array (for fluent/test use).
 */
export function advanceWrappingBullets<T extends WrappingBullet>(
  bullets: T[],
  dt: number,
  width: number = GAME_WIDTH,
  height: number = GAME_HEIGHT,
  resolveScale?: (bullet: T) => number,
  target?: BulletBehaviourTarget,
): T[] {
  // Hard caps (AH-0MXCCKH9S0061NC7 AC4): a forward pre-pass counts the
  // active behaviour-driven bullets once so the *oldest* keep their slots
  // when a list exceeds `MAX_BEHAVIOUR_PROJECTILES`; the newest excess keep
  // the unchanged straight path until a slot frees on expiry. Uncounted on
  // the fast path: every bullet without an active behaviour is untouched and
  // the no-behaviour hot loop stays allocation-free and within its budget.
  let activeBehaviours = 0;
  if (target !== undefined) {
    for (let i = 0; i < bullets.length; i += 1) {
      const behaviour = bullets[i].behaviour;
      if (behaviour !== undefined && behaviour.kind !== 'straight') {
        activeBehaviours += 1;
      }
    }
  }
  let behaviourSkips = Math.max(
    0,
    activeBehaviours - MAX_BEHAVIOUR_PROJECTILES,
  );
  let behaviourSteps = MAX_BEHAVIOUR_STEPS_PER_FRAME;

  for (let i = bullets.length - 1; i >= 0; i--) {
    const bullet = bullets[i];
    // One scale read per bullet, before any integration: the resolver sees
    // where the bullet *is*, and ageing/fade/expiry all ride the same scaled
    // step, so no scene can apply a scale twice (AH-0MWWDS9DZ0030HX2).
    const step = resolveScale === undefined ? dt : dt * resolveScale(bullet);
    bullet.elapsed += step;
    // The bullet's path is its movement component (AH-0MXC4421N000KJ76):
    // default `constant` seeded from vx/vy returns exactly vx*step, vy*step
    // (bit-identical to the old integration); a configured pattern curves.
    let movement = bullet.movement;
    if (movement === undefined) {
      movement = createBulletMovement(
        bullet.movementPattern === undefined
          ? undefined
          : { pattern: bullet.movementPattern },
        { vx: bullet.vx, vy: bullet.vy },
      );
      bullet.movement = movement;
    }
    // Stationary telegraphed beam hazard (AH-0MXCCKJD8007AVNT): the shared
    // hazard handle owns its charge → live → expiry clock and is stepped on
    // the same scaled `step` (Chrono slow motion applies), so PlayScene and
    // every gym expire a beam identically with no scene-local timer.
    if (bullet.beamHazard !== undefined) {
      bullet.beamHazard.step(step);
    }
    // Per-frame behaviour step (AH-0MXCCKH9S0061NC7): homing/mine/beam step
    // before integration, from the pre-integration position, on the same
    // scaled `step`. Gated by the hard caps; once a budget is spent the bullet
    // falls through to the straight path with its behaviour frozen.
    const behaviour = bullet.behaviour;
    if (
      behaviour !== undefined &&
      behaviour.kind !== 'straight' &&
      target !== undefined
    ) {
      if (behaviourSkips > 0) {
        behaviourSkips -= 1;
      } else if (behaviourSteps > 0) {
        behaviourSteps -= 1;
        behaviour.step(
          step,
          target.x - bullet.graphics.x,
          target.y - bullet.graphics.y,
        );
        if (behaviour.kind === 'homing') {
          applyHomingHeading(bullet, movement, behaviour.heading);
        }
      }
    }
    const delta = movement.step(step);
    bullet.graphics.x += delta.x;
    bullet.graphics.y += delta.y;
    // Four-edge wrap — leave left → reappear right, etc. A beam hazard is a
    // finite straight segment and never wraps (AH-0MXCCKJD8007AVNT).
    if (bullet.beamHazard === undefined) {
      if (bullet.graphics.x < 0) bullet.graphics.x += width;
      if (bullet.graphics.x >= width) bullet.graphics.x -= width;
      if (bullet.graphics.y < 0) bullet.graphics.y += height;
      if (bullet.graphics.y >= height) bullet.graphics.y -= height;
    }
    // Animated identity bullets (the pellet's faint pulse) redraw at their
    // new position with their current age — the same seam PlayerBullet uses,
    // so the pulse breathes identically in the game and every gym
    // (AH-0MV822CQL005R4MM).
    bullet.redraw?.(bullet.elapsed);
    // Fade the bullet out during the last 20 % of its lifetime: scale
    // linearly from full size (1.0) down to ~0 so the expiry reads as a
    // smooth visual dissolve rather than a snap (AH-0MWJ9PMYF005N588).
    // Applied after `redraw` so it takes precedence over any animation scale
    // inside the fade window: the bullet shrinks away rather than pulsing.
    // Full scale is restored-by-construction (the view is only scaled here).
    const fadeWindow = bullet.lifetime * 0.2;
    const remaining = bullet.lifetime - bullet.elapsed;
    if (remaining < fadeWindow) {
      const fadeScale = Math.max(0, remaining / fadeWindow);
      bullet.graphics.setScale(fadeScale);
    }
    if (bullet.elapsed >= bullet.lifetime) {
      // Defensive destruction: a Graphics object already removed from a
      // shutting-down scene must not throw (GymPowerUpsCombat precedent).
      try {
        bullet.graphics.destroy();
      } catch {
        /* already destroyed */
      }
      bullets.splice(i, 1);
    }
  }
  return bullets;
}

/**
 * Advances every player bullet by `dt` seconds and keeps those still alive,
 * delegating the per-bullet wrap/expiry to the existing `advanceAndCull` so
 * player-bullet semantics stay defined in exactly one place.
 *
 * The survivors are compacted **in place** and the same array is returned
 * (AH-0MVXV0F0Y004NENT): this helper runs once per frame in the game and every
 * gym, so the previous `.filter` allocated a fresh, thrown-away array on the
 * hot path. Compaction is a stable pass — survivors keep their relative order
 * — and every scene assigns the return into its own `playerBullets` field, so
 * the observable behaviour (which bullets survive, in which order) is
 * identical to the filtered copy it replaces.
 *
 * @param bullets - The live player-bullet array; mutated in place.
 * @param dt - Time step in seconds.
 * @returns The same array, holding the surviving bullets in their original
 *   order.
 */
export function advancePlayerBullets(
  bullets: PlayerBullet[],
  dt: number,
): PlayerBullet[] {
  // Walk forward and write each survivor back at the compaction cursor —
  // `kept` never passes the read index, so no unread entry is overwritten.
  let kept = 0;
  for (let i = 0; i < bullets.length; i += 1) {
    const bullet = bullets[i];
    if (advanceAndCull(bullet, dt)) bullets[kept++] = bullet;
  }
  bullets.length = kept;
  return bullets;
}
