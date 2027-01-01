/**
 * Looper enemy entity — net-new looping figure-eight flyer
 * (epic AH-0MXBYRJ1G005YWRW, item AH-0MXCE2HH9004ZEHJ).
 *
 * The Looper owns the shared `loop` movement path as its signature behaviour:
 * a continuous figure-eight excursion (`x = Rx·sin θ`, `y = (Ry/2)·sin 2θ`)
 * that leaves its formation slot and returns exactly to it on every cycle.
 * The motion lives once in `src/scenes/core/movementPaths.ts`; this class only
 * supplies the tuned default spec, a distinct infinity-loop body and the
 * shared aimed-shot fire seam inherited from the Scout (same tell/visual path,
 * so the game and every gym run identical code).
 *
 * 1 HP, fires aimed shots at Level 4+ (the shared Scout tell/telegraph), and
 * never collides with other enemies (GDD §2.6).
 *
 * Visual: a neon-rose infinity-loop body with an electric-blue aimed shot.
 */

import Phaser from 'phaser';

import { Scout, type ScoutConfig } from './Scout';
import type { MovementPathSpec } from '../scenes/core/movementPaths';
import {
  BULLET_CONSTANT_ID,
  type BulletMovementSpec,
} from '../scenes/core/bulletMovement';

// ── Visual / behaviour tuning (GDD §4.1) ────────────────────────────

/** Neon rose body colour, distinct from the Scout green and Swooper turquoise. */
export const LOOPER_COLOR = 0xff5fa2;

/** Half-size of the Looper body (px). */
export const LOOPER_SIZE = 18;

/** Aimed-shot bullet colour (electric blue, distinct from the rose body). */
export const LOOPER_BULLET_COLOR = 0x7df9ff;

/** Bullet radius in px. */
export const LOOPER_BULLET_SIZE = 3;

/** Aimed-shot bullet speed in px/s. */
export const LOOPER_BULLET_SPEED = 100;

/** Milliseconds between aimed shots. */
export const LOOPER_FIRE_INTERVAL = 1312.5;

/**
 * Looper bullet movement: straight-line constant velocity — pinned explicitly
 * so the Scout's variety-pass `accelerate` default (AH-0MXCCKK16008EMUC) can
 * never leak into the Looper's aimed shots, which stay the historical
 * straight pellet (regression-pinned in `enemyVarietyPass.test.ts`).
 */
export const LOOPER_BULLET_MOVEMENT: BulletMovementSpec = Object.freeze({
  pattern: BULLET_CONSTANT_ID,
});

// ── Shared movement path: continuous loop (AH-0MXCE2HH9004ZEHJ) ─────
//
// Every Looper's default `movementPath` is the shared `loop` entry alone,
// running continuously (zero idle interval) so the figure-eight never stops
// tracing. The phase is seeded once per entity from the entity's own seeded
// `rng` (params omit `phase`), so formation members trace staggered
// excursions and a seeded run replays identically.

/** Duration of one figure-eight loop excursion (seconds). */
export const LOOPER_LOOP_PERIOD_SECONDS = 2.6;

/** Idle gap between loop excursions (seconds); `0` loops continuously. */
export const LOOPER_LOOP_INTERVAL_SECONDS = 0;

/** Lateral loop radius (px) — bounded excursion half-width around the slot. */
export const LOOPER_LOOP_RADIUS_X_PX = 64;

/**
 * Vertical loop radius (px) — the shared step traces `(Ry/2)·sin 2θ`, so the
 * figure-eight reaches ±24 px vertically while staying inside the playfield.
 */
export const LOOPER_LOOP_RADIUS_Y_PX = 48;

/**
 * The Looper's default shared movement-path spec: its unique tethered
 * figure-eight `loop` excursion — the shared `loop` path alone, continuous
 * (no idle gap) and returning exactly to its formation slot. The phase is
 * seeded from the entity's own `rng` (omitted here), and the offset is bounded
 * by the configured radii.
 */
export const LOOPER_MOVEMENT_PATH: readonly MovementPathSpec[] = Object.freeze([
  {
    id: 'loop',
    params: {
      periodSeconds: LOOPER_LOOP_PERIOD_SECONDS,
      intervalSeconds: LOOPER_LOOP_INTERVAL_SECONDS,
      radiusX: LOOPER_LOOP_RADIUS_X_PX,
      radiusY: LOOPER_LOOP_RADIUS_Y_PX,
    },
  },
]);

/** Config accepted by the Looper (shared Scout config + Looper defaults). */
export type LooperConfig = ScoutConfig;

export class Looper extends Scout {
  constructor(scene: Phaser.Scene, config: LooperConfig) {
    super(scene, {
      ...config,
      size: config.size ?? LOOPER_SIZE,
      color: config.color ?? LOOPER_COLOR,
      bulletColor: config.bulletColor ?? LOOPER_BULLET_COLOR,
      bulletSize: config.bulletSize ?? LOOPER_BULLET_SIZE,
      bulletSpeed: config.bulletSpeed ?? LOOPER_BULLET_SPEED,
      fireInterval: config.fireInterval ?? LOOPER_FIRE_INTERVAL,
      bulletMovement: config.bulletMovement ?? LOOPER_BULLET_MOVEMENT,
      movementPath: config.movementPath ?? LOOPER_MOVEMENT_PATH,
    });
  }

  /** Archetype key (`'looper'`), matching the scene's enemy key. */
  override get archetype(): string {
    return 'looper';
  }

  /** VFX pattern name for Looper explosions (shared Scout burst). */
  protected override getExplosionPatternName(): string {
    return 'scout';
  }

  // ── Drawing ──────────────────────────────────────────────────────

  /**
   * Draws a horizontal figure-eight (infinity) silhouette — two luminous
   * neon-rose lobes joined at the centre with a bright core, so the body reads as a
   * looping flyer distinct from the circular Phaser ring and the Scout
   * chevron. Style is set after `clear()` so the body never inherits Phaser's
   * dangling stroke tint (docs/ENEMY_DESIGN_AND_IMPLEMENTATION.md §4.2).
   */
  protected override _drawBody(): void {
    const g = this.bodyGraphics;
    const half = this._size / 2;
    g.clear();
    g.lineStyle(2, this._color, 1);

    // Twin lobes of the infinity loop, left and right of centre.
    g.strokeCircle(-half * 0.52, 0, half * 0.48);
    g.strokeCircle(half * 0.52, 0, half * 0.48);
    // Crossing bridge at the centre.
    g.beginPath();
    g.moveTo(-half * 0.52, -half * 0.46);
    g.lineTo(half * 0.52, half * 0.46);
    g.moveTo(-half * 0.52, half * 0.46);
    g.lineTo(half * 0.52, -half * 0.46);
    g.strokePath();

    // Bright core at the crossing.
    g.fillStyle(0xffffff, 1);
    g.fillCircle(0, 0, half * 0.17);
  }
}
