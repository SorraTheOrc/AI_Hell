/**
 * Swooper enemy entity — net-new Galaxian-style swooper
 * (epic AH-0MXBYRJ1G005YWRW, item AH-0MXCE2GCY007CE69).
 *
 * The Swooper owns the shared `swoop` movement path as its signature
 * behaviour: unlike the Scout's occasional sortie layered on a subtle weave,
 * every Swooper repeatedly breaks away from its formation slot on a wide,
 * fast, mirrored curved sortie and eases back exactly onto the slot. The
 * motion lives once in `src/scenes/core/movementPaths.ts`; this class only
 * supplies the tuned default spec, a distinct swept-wing body and the shared
 * aimed-shot fire seam inherited from the Scout (same tell/visual path, so
 * the game and every gym run identical code).
 *
 * 1 HP, fires aimed shots at Level 4+ (the shared Scout tell/telegraph), and
 * never collides with other enemies (GDD §2.6).
 */

import Phaser from 'phaser';

import { Scout, type ScoutConfig } from './Scout';
import type { MovementPathSpec } from '../scenes/core/movementPaths';
import type { BulletMovementSpec } from '../scenes/core/bulletMovement';

// ── Visual / behaviour tuning (GDD §4.1) ────────────────────────────

/** Turquoise body colour, distinct from the Scout green and Swarm blue. */
export const SWOOPER_COLOR = 0x00e5c0;

/** Half-size of the Swooper body (px). */
export const SWOOPER_SIZE = 18;

/** Aimed-shot bullet colour (pink, distinct from the turquoise body). */
export const SWOOPER_BULLET_COLOR = 0xff66cc;

/** Bullet radius in px. */
export const SWOOPER_BULLET_SIZE = 3;

/** Aimed-shot bullet speed in px/s. */
export const SWOOPER_BULLET_SPEED = 95;

/** Milliseconds between aimed shots. */
export const SWOOPER_FIRE_INTERVAL = 1312.5;

/**
 * Swooper bullet movement (AH-0MXC4421N000KJ76): the shared `weave` bullet
 * movement component — the shot flies forward along its launch heading while
 * weaving ±24 px perpendicular to it at 5 rad/s, mirroring the enemy's own
 * swooping character. The initial phase is seeded from the firing entity's
 * own `rng` (omitted here), keeping seeded runs deterministic.
 */
export const SWOOPER_BULLET_MOVEMENT: BulletMovementSpec = Object.freeze({
  pattern: 'weave',
  params: { amplitude: 24, frequency: 5 },
});

// ── Shared movement path: signature swoop (AH-0MXCE2GCY007CE69) ─────
//
// Every Swooper's default `movementPath` is the shared `swoop` entry alone —
// a prominent Galaxian formation-breaker cadence (2.2 s idle gap, 1.1 s arc,
// 90 px lateral / 36 px vertical peaks) that returns exactly to the slot and
// mirrors sides after each sortie. The lateral side is seeded once per entity
// from the entity's own seeded `rng` (params omit `directionX`), so a seeded
// run replays identically.

/** Idle gap between Swooper sorties (seconds). */
export const SWOOPER_SWOOP_INTERVAL_SECONDS = 2.2;

/** Duration of one Swooper sortie (seconds). */
export const SWOOPER_SWOOP_DURATION_SECONDS = 1.1;

/** Lateral peak displacement of a Swooper sortie (px). */
export const SWOOPER_SWOOP_PEAK_X_PX = 90;

/** Vertical peak displacement of a Swooper sortie (px). */
export const SWOOPER_SWOOP_PEAK_Y_PX = 36;

/**
 * The Swooper's default shared movement-path spec: its unique tethered
 * `swoop` excursion — the shared `swoop` path alone, breaking away on an
 * arc and returning exactly to its formation slot every cycle. The direction
 * is seeded from the entity's own `rng` (omitted here), and the shared
 * `stepSwoop` flips the lateral side after every completed sortie.
 */
export const SWOOPER_MOVEMENT_PATH: readonly MovementPathSpec[] = Object.freeze([
  {
    id: 'swoop',
    params: {
      intervalSeconds: SWOOPER_SWOOP_INTERVAL_SECONDS,
      durationSeconds: SWOOPER_SWOOP_DURATION_SECONDS,
      peakX: SWOOPER_SWOOP_PEAK_X_PX,
      peakY: SWOOPER_SWOOP_PEAK_Y_PX,
      directionY: 1,
    },
  },
]);

/** Config accepted by the Swooper (shared Scout config + Swooper defaults). */
export type SwooperConfig = ScoutConfig;

export class Swooper extends Scout {
  constructor(scene: Phaser.Scene, config: SwooperConfig) {
    super(scene, {
      ...config,
      size: config.size ?? SWOOPER_SIZE,
      color: config.color ?? SWOOPER_COLOR,
      bulletColor: config.bulletColor ?? SWOOPER_BULLET_COLOR,
      bulletSize: config.bulletSize ?? SWOOPER_BULLET_SIZE,
      bulletSpeed: config.bulletSpeed ?? SWOOPER_BULLET_SPEED,
      fireInterval: config.fireInterval ?? SWOOPER_FIRE_INTERVAL,
      bulletMovement: config.bulletMovement ?? SWOOPER_BULLET_MOVEMENT,
      movementPath: config.movementPath ?? SWOOPER_MOVEMENT_PATH,
    });
  }

  /** Archetype key (`'swooper'`), matching the scene's enemy key. */
  override get archetype(): string {
    return 'swooper';
  }

  /** VFX pattern name for Swooper explosions (shared Scout burst). */
  protected override getExplosionPatternName(): string {
    return 'scout';
  }

  // ── Drawing ──────────────────────────────────────────────────────

  /**
   * Draws a swept-wing Galaxian "hawk" silhouette pointing toward the player,
   * with a tail notch, twin wing spines and a bright cockpit core. Style is
   * set after `clear()` so the body never inherits Phaser's dangling stroke
   * tint (docs/ENEMY_DESIGN_AND_IMPLEMENTATION.md §4.2).
   */
  protected override _drawBody(): void {
    const g = this.bodyGraphics;
    const half = this._size / 2;
    g.clear();
    g.lineStyle(2, this._color, 1);

    // Swept-wing hull: nose down, wingtips wide, tail notch at the top.
    g.beginPath();
    g.moveTo(0, half); // nose
    g.lineTo(half, -half * 0.1); // right wingtip
    g.lineTo(half * 0.55, -half * 0.8); // right swept shoulder
    g.lineTo(0, -half * 0.35); // tail notch
    g.lineTo(-half * 0.55, -half * 0.8); // left swept shoulder
    g.lineTo(-half, -half * 0.1); // left wingtip
    g.closePath();
    g.strokePath();

    // Twin wing spines give the body a distinct read from the Scout chevron.
    g.lineStyle(1, this._color, 0.6);
    g.beginPath();
    g.moveTo(-half * 0.4, -half * 0.45);
    g.lineTo(-half * 0.55, -half * 0.1);
    g.moveTo(half * 0.4, -half * 0.45);
    g.lineTo(half * 0.55, -half * 0.1);
    g.strokePath();

    // Cockpit core.
    g.fillStyle(0xffffff, 1);
    g.fillCircle(0, half * 0.1, half * 0.16);
  }
}
