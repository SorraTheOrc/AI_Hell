/**
 * Enemy laser beam VFX (AH-0MXCCKJD8007AVNT, parent AH-0MXBYUK0W004CJVD AC2c).
 *
 * A telegraphed enemy beam is a **stationary hazard segment**: the shared
 * `scenes/core/enemyBeamHazard` handle owns the ≥ 500 ms charge tell, the
 * bounded live window and the damage-once latch, while this module is the one
 * rendering seam for its look. It draws the charge tell (a high-contrast lane
 * band along the exact lethal corridor with a growing emitter core at the
 * firing point) and then the live beam (a thick violet column with a white-hot
 * core), **never wrapping** across the arena seam — the drawn segment is
 * exactly the hazard's finite origin → end geometry, so the beam the player
 * reads is the line that can hit them. The origin tracks the firing enemy
 * while the destination endpoint stays fixed (AH-0MYA3MBTV005QEY3), and the
 * VFX self-cleans when the hazard expires.
 *
 * The look is deliberately distinct from the player's amber **mining laser**
 * (`vfx/miningLaserBeam`), the wave laser's red hitscan (`vfx/hitscanBeam`)
 * and the Capturer's magenta **tractor beam** (a tapered funnel drawn by the
 * entity): an enemy laser is a straight, thick electric-violet column with a
 * white-hot core and a charge reticle.
 *
 * The VFX is driven by the owning bullet's shared `redraw` hook (one call per
 * frame from `advanceWrappingBullets`, after the hazard stepped) and tears
 * itself down idempotently on expiry or when its owning bullet is destroyed —
 * no scene update listener and no per-frame allocation (one Graphics, cleared
 * and re-stroked in place).
 *
 * @module vfx/enemyLaserBeam
 */

import type Phaser from 'phaser';

import {
  BEAM_TELL_MIN_WIDTH_PX,
  beamTellFlashOn,
  beamTellWidthPx,
  type EnemyBeamHazardHandle,
} from '../scenes/core/enemyBeamHazard';

/** Outer beam colour — electric violet, distinct from every player beam. */
export const ENEMY_LASER_BEAM_COLOR = 0x9b5cff;

/** Hot-core colour of the beam (the white-hot centre column). */
export const ENEMY_LASER_BEAM_CORE_COLOR = 0xf4eaff;

/** Render depth — above the fight, below the player strike effects. */
export const ENEMY_LASER_BEAM_DEPTH = 58;

/**
 * Minimum width (px) of the charge-tell lane band (AH-0MYA3MBTV005QEY3 AC2):
 * the tell shows the lethal lane as a clear band, never a hairline. Shared
 * with the hazard module so the tell geometry and its tests read one floor.
 */
export const ENEMY_LASER_TELL_MIN_WIDTH_PX = BEAM_TELL_MIN_WIDTH_PX;

/**
 * Minimum alpha of the charge-tell lane band (AH-0MYA3MBTV005QEY3 AC2): high
 * contrast against a crowded late-level field for the whole telegraph.
 */
export const ENEMY_LASER_TELL_MIN_ALPHA = 0.7;

/** Options for {@link spawnEnemyLaserBeam}. */
export interface EnemyLaserBeamOptions {
  /**
   * Optional registry the beam is added to while alive and removed from on
   * completion — lets tests observe the VFX without pixel assertions.
   */
  registry?: Phaser.GameObjects.Graphics[];
  /** Outer beam colour (Phaser integer). Defaults to {@link ENEMY_LASER_BEAM_COLOR}. */
  color?: number;
  /** Hot-core colour. Defaults to {@link ENEMY_LASER_BEAM_CORE_COLOR}. */
  coreColor?: number;
  /** Render depth. Defaults to {@link ENEMY_LASER_BEAM_DEPTH}. */
  depth?: number;
}

/** Live enemy-laser rendering handle. */
export interface EnemyLaserBeamVfx {
  /** The owned beam Graphics (destroyed on expiry). */
  readonly graphics: Phaser.GameObjects.Graphics;
  /**
   * Redraws the current hazard phase. `elapsedSeconds` is the owning bullet's
   * scaled age, used for the charge-tell pulse/growth. Destroys the beam once
   * the hazard has expired.
   */
  update(elapsedSeconds: number): void;
  /** Idempotent teardown (expiry, bullet destruction, scene teardown). */
  destroy(): void;
  /** True once destroyed. */
  readonly destroyed: boolean;
}

/** Strokes one straight beam line at the hazard's frozen geometry. */
function strokeBeam(
  graphics: Phaser.GameObjects.Graphics,
  hazard: EnemyBeamHazardHandle,
): void {
  graphics.beginPath();
  graphics.moveTo(hazard.originX, hazard.originY);
  graphics.lineTo(hazard.endX, hazard.endY);
  graphics.strokePath();
}

/**
 * Spawns the enemy laser beam VFX for `hazard`. The beam is drawn from the
 * hazard's fixed origin to its finite end (no wrap) and its phase is read
 * live from the hazard: charge tell while unarmed, live column while live,
 * destroyed once expired.
 */
export function spawnEnemyLaserBeam(
  scene: Phaser.Scene,
  hazard: EnemyBeamHazardHandle,
  options: EnemyLaserBeamOptions = {},
): EnemyLaserBeamVfx {
  const color = options.color ?? ENEMY_LASER_BEAM_COLOR;
  const coreColor = options.coreColor ?? ENEMY_LASER_BEAM_CORE_COLOR;
  const registry = options.registry;
  const graphics = scene.add.graphics();
  graphics.setDepth(options.depth ?? ENEMY_LASER_BEAM_DEPTH);
  registry?.push(graphics);

  let done = false;

  const destroy = (): void => {
    if (done) return;
    done = true;
    if (registry) {
      const index = registry.indexOf(graphics);
      if (index >= 0) registry.splice(index, 1);
    }
    try {
      graphics.destroy();
    } catch {
      /* already destroyed with the scene */
    }
  };

  const drawCharge = (elapsedSeconds: number): void => {
    const telegraphSeconds = Math.max(0.001, hazard.telegraphMs / 1000);
    const progress = Math.max(
      0,
      Math.min(1, elapsedSeconds / telegraphSeconds),
    );
    // High-contrast lane band along the exact lethal corridor for the whole
    // telegraph: never fainter than the minimum alpha, never thinner than the
    // tell floor. The band widens towards the lethal width and flashes at an
    // accelerating rate (shared schedule, starting every 0.5 s) as the beam
    // nears going live (AH-0MYA3MBTV005QEY3 review).
    const flashOn = beamTellFlashOn(elapsedSeconds);
    const width = beamTellWidthPx(progress, hazard.width);
    const bandAlpha = flashOn ? 1 : ENEMY_LASER_TELL_MIN_ALPHA;
    graphics.lineStyle(width, color, bandAlpha);
    strokeBeam(graphics, hazard);
    // Bright inner core along the same lane so the tell reads unmistakably.
    graphics.lineStyle(
      Math.max(2, width * 0.35),
      coreColor,
      bandAlpha,
    );
    strokeBeam(graphics, hazard);
    // Growing emitter core at the origin.
    const orb = 2 + 6 * progress;
    graphics.fillStyle(coreColor, flashOn ? 1 : 0.7);
    graphics.fillCircle(hazard.originX, hazard.originY, orb);
    graphics.lineStyle(1, color, 0.7);
    graphics.strokeCircle(hazard.originX, hazard.originY, orb + 2);
  };

  const drawLive = (): void => {
    const width = Math.max(1, hazard.width);
    // Soft outer glow, then the beam column, then the white-hot core.
    graphics.lineStyle(width * 1.7, color, 0.25);
    strokeBeam(graphics, hazard);
    graphics.lineStyle(width, color, 1);
    strokeBeam(graphics, hazard);
    graphics.lineStyle(Math.max(1, width * 0.4), coreColor, 1);
    strokeBeam(graphics, hazard);
    graphics.fillStyle(coreColor, 0.95);
    graphics.fillCircle(hazard.originX, hazard.originY, width * 0.65);
  };

  const update = (elapsedSeconds: number): void => {
    if (done) return;
    if (hazard.expired) {
      destroy();
      return;
    }
    graphics.clear();
    if (!hazard.armed) {
      drawCharge(elapsedSeconds);
      return;
    }
    if (hazard.live) drawLive();
  };

  // Draw the first charge frame immediately so the tell is visible at spawn.
  update(0);

  return {
    graphics,
    update,
    destroy,
    get destroyed(): boolean {
      return done;
    },
  };
}
