/**
 * SineWaver enemy entity — net-new R-Type-style sine waver
 * (epic AH-0MXBYRJ1G005YWRW, item AH-0MXCE2GWZ005P5T5).
 *
 * The SineWaver owns the shared `weave` movement path as its signature
 * behaviour: a pronounced lateral sinusoid that sweeps each formation member
 * across its slot on the lateral axis alone. The motion lives once in
 * `src/scenes/core/movementPaths.ts`; this class only supplies the tuned
 * default spec, a distinct forward-dart body and the shared aimed-shot fire
 * seam inherited from the Scout (same tell/visual path, so the game and every
 * gym run identical code).
 *
 * 1 HP, fires aimed shots at Level 4+ (the shared Scout tell/telegraph), and
 * never collides with other enemies (GDD §2.6).
 */

import Phaser from 'phaser';

import { Scout, type ScoutConfig } from './Scout';
import type { MovementPathSpec } from '../scenes/core/movementPaths';
import type { BulletMovementSpec } from '../scenes/core/bulletMovement';

// ── Visual / behaviour tuning (GDD §4.1) ────────────────────────────

/** Violet-indigo body colour, distinct from the Scout green and Swooper turquoise. */
export const SINEWAVER_COLOR = 0x8a6cff;

/** Half-size of the SineWaver body (px). */
export const SINEWAVER_SIZE = 18;

/** Aimed-shot bullet colour (warm amber, distinct from the violet body). */
export const SINEWAVER_BULLET_COLOR = 0xffe066;

/** Bullet radius in px. */
export const SINEWAVER_BULLET_SIZE = 3;

/** Aimed-shot bullet speed in px/s. */
export const SINEWAVER_BULLET_SPEED = 100;

/** Milliseconds between aimed shots. */
export const SINEWAVER_FIRE_INTERVAL = 1312.5;

/**
 * SineWaver bullet movement (AH-0MXC4421N000KJ76): the shared `sine` bullet
 * movement component — the shot's heading sweeps ±0.45 rad around its launch
 * angle at 5 rad/s, so SineWaver volleys ripple instead of flying straight.
 * The initial phase is seeded from the firing entity's own `rng` (omitted
 * here), keeping seeded runs deterministic.
 */
export const SINEWAVER_BULLET_MOVEMENT: BulletMovementSpec = Object.freeze({
  pattern: 'sine',
  params: { amplitude: 0.45, frequency: 5 },
});

// ── Shared movement path: diagonal wave (AH-0MYAIN24X003UT2E) ──────
//
// Every SineWaver's default `movementPath` is the shared structural
// `diagonal-wave` path: diagonal travel across a reflecting box while
// weaving perpendicular to the travel axis — distinct from the Scout's
// straight diagonal and the Tank's vertical patrol. The free path is
// anchored at spawn and its initial position, weave phase and heading are
// seeded once per entity from its own seeded `rng`, so a seeded run replays
// identically.

/**
 * The SineWaver's default shared movement-path spec: the free
 * `diagonal-wave` structural shape, anchored at spawn.
 */
export const SINEWAVER_MOVEMENT_PATH: readonly MovementPathSpec[] = Object.freeze([
  { id: 'diagonal-wave' },
]);

/** Config accepted by the SineWaver (shared Scout config + SineWaver defaults). */
export type SineWaverConfig = ScoutConfig;

export class SineWaver extends Scout {
  constructor(scene: Phaser.Scene, config: SineWaverConfig) {
    super(scene, {
      ...config,
      size: config.size ?? SINEWAVER_SIZE,
      color: config.color ?? SINEWAVER_COLOR,
      bulletColor: config.bulletColor ?? SINEWAVER_BULLET_COLOR,
      bulletSize: config.bulletSize ?? SINEWAVER_BULLET_SIZE,
      bulletSpeed: config.bulletSpeed ?? SINEWAVER_BULLET_SPEED,
      fireInterval: config.fireInterval ?? SINEWAVER_FIRE_INTERVAL,
      bulletMovement: config.bulletMovement ?? SINEWAVER_BULLET_MOVEMENT,
      movementPath: config.movementPath ?? SINEWAVER_MOVEMENT_PATH,
    });
  }

  /** Archetype key (`'sine-waver'`), matching the scene's enemy key. */
  override get archetype(): string {
    return 'sine-waver';
  }

  /** VFX pattern name for SineWaver explosions (shared Scout burst). */
  protected override getExplosionPatternName(): string {
    return 'scout';
  }

  // ── Drawing ──────────────────────────────────────────────────────

  /**
   * Draws a forward-pointing R-Type dart silhouette: long nose, swept delta
   * wings, tail notch, an inner fuselage spine and a bright core dot. Style
   * is set after `clear()` so the body never inherits Phaser's dangling
   * stroke tint (docs/ENEMY_DESIGN_AND_IMPLEMENTATION.md §4.2).
   */
  protected override _drawBody(): void {
    const g = this.bodyGraphics;
    const half = this._size / 2;
    g.clear();
    g.lineStyle(2, this._color, 1);

    g.beginPath();
    g.moveTo(0, half); // nose
    g.lineTo(half * 0.42, half * 0.1); // right shoulder
    g.lineTo(half, -half * 0.45); // right wingtip
    g.lineTo(half * 0.34, -half * 0.22); // right wing root
    g.lineTo(0, -half * 0.62); // tail notch
    g.lineTo(-half * 0.34, -half * 0.22); // left wing root
    g.lineTo(-half, -half * 0.45); // left wingtip
    g.lineTo(-half * 0.42, half * 0.1); // left shoulder
    g.closePath();
    g.strokePath();

    // Inner fuselage spine: a narrower dart that gives the body its own read.
    g.lineStyle(1, this._color, 0.65);
    g.beginPath();
    g.moveTo(0, half * 0.85);
    g.lineTo(half * 0.24, 0);
    g.lineTo(0, -half * 0.42);
    g.lineTo(-half * 0.24, 0);
    g.closePath();
    g.strokePath();

    // Bright core dot at the fuselage centre.
    g.fillStyle(0xffffff, 1);
    g.fillCircle(0, 0, half * 0.14);
  }
}
