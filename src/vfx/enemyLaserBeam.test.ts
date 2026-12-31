/**
 * Enemy laser beam VFX tests (AH-0MXCCKJD8007AVNT).
 *
 * Pins the enemy beam's distinct rendering seam: a charge-tell aim line with
 * a growing emitter core, then a live violet column with a white-hot core
 * drawn from the shared hazard's finite geometry (no wrap), self-cleaning on
 * expiry and when the owning handle is destroyed.
 */

import { afterEach, describe, expect, it } from 'vitest';
import Phaser from 'phaser';

import { bootScene, type BootedGame } from '../test/gameHarness';
import { countOps, Cmd, probedStrokeRuns } from '../test/vfxProbe';
import {
  BEAM_TELL_FLASH_INITIAL_INTERVAL_S,
  beamTellFlashOn,
  beamTellWidthPx,
  createEnemyBeamHazard,
} from '../scenes/core/enemyBeamHazard';
import {
  ENEMY_LASER_BEAM_DEPTH,
  ENEMY_LASER_TELL_MIN_ALPHA,
  ENEMY_LASER_TELL_MIN_WIDTH_PX,
  spawnEnemyLaserBeam,
} from './enemyLaserBeam';

class LaserVfxScene extends Phaser.Scene {
  constructor() {
    super('LaserVfxScene');
  }
}

describe('enemyLaserBeam — charge tell, live column and cleanup (AH-0MXCCKJD8007AVNT)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
  });

  async function boot(): Promise<Phaser.Scene> {
    booted = await bootScene([LaserVfxScene]);
    return booted.scene;
  }

  function makeHazard() {
    return createEnemyBeamHazard({
      originX: 100,
      originY: 200,
      angle: 0,
      length: 400,
      width: 12,
      telegraphMs: 600,
      durationMs: 350,
    });
  }

  it('draws the charge tell first, then the live beam column and hot core', async () => {
    const scene = await boot();
    const hazard = makeHazard();
    const registry: Phaser.GameObjects.Graphics[] = [];
    const vfx = spawnEnemyLaserBeam(scene, hazard, { registry });

    expect(scene.children.list).toContain(vfx.graphics);
    expect(vfx.graphics.depth).toBe(ENEMY_LASER_BEAM_DEPTH);
    expect(registry).toEqual([vfx.graphics]);

    // Charge frame: one aiming line + an emitter core (no live column yet).
    const chargeBuffer = [...(vfx.graphics.commandBuffer as number[])];
    expect(countOps(chargeBuffer, Cmd.STROKE_PATH)).toBeGreaterThanOrEqual(1);
    expect(countOps(chargeBuffer, Cmd.FILL_PATH)).toBeGreaterThanOrEqual(1);

    // Telegraph elapses → live: glow + column + core (three strokes).
    hazard.step(0.61);
    expect(hazard.live).toBe(true);
    vfx.update(0.61);
    const liveBuffer = [...(vfx.graphics.commandBuffer as number[])];
    expect(countOps(liveBuffer, Cmd.STROKE_PATH)).toBe(3);
    expect(chargeBuffer).not.toEqual(liveBuffer);

    // Live window elapses → expired: the next update tears the beam down.
    hazard.step(0.35);
    expect(hazard.expired).toBe(true);
    vfx.update(0.96);
    expect(vfx.destroyed).toBe(true);
    expect(registry).not.toContain(vfx.graphics);
    expect(scene.children.list).not.toContain(vfx.graphics);
  });

  it('AC2: draws the whole charge tell as a high-contrast lane band matching the hazard segment', async () => {
    const scene = await boot();
    const hazard = createEnemyBeamHazard({
      originX: 100,
      originY: 200,
      angle: 0.4,
      length: 400,
      width: 12,
      telegraphMs: 2000,
      durationMs: 700,
    });
    const registry: Phaser.GameObjects.Graphics[] = [];
    const vfx = spawnEnemyLaserBeam(scene, hazard, { registry });
    const telegraphSeconds = hazard.telegraphMs / 1000;
    const samples = [
      0,
      0.05,
      telegraphSeconds * 0.25,
      telegraphSeconds * 0.5,
      telegraphSeconds * 0.75,
      telegraphSeconds - 0.001,
    ];

    let previousWidth = 0;
    for (const elapsed of samples) {
      vfx.update(elapsed);
      const runs = probedStrokeRuns(vfx.graphics);
      expect(runs.length).toBeGreaterThanOrEqual(1);
      // Every straight run is the lethal lane: exact hazard segment geometry.
      for (const run of runs) {
        expect(run.x1).toBeCloseTo(hazard.originX, 6);
        expect(run.y1).toBeCloseTo(hazard.originY, 6);
        expect(run.x2).toBeCloseTo(hazard.endX, 6);
        expect(run.y2).toBeCloseTo(hazard.endY, 6);
        expect(run.alpha).toBeGreaterThanOrEqual(ENEMY_LASER_TELL_MIN_ALPHA);
      }
      // A clear band (never a hairline) carries the lane for the whole tell.
      const band = runs.find((run) => run.width >= ENEMY_LASER_TELL_MIN_WIDTH_PX);
      expect(band).toBeDefined();
      expect(band!.alpha).toBeGreaterThanOrEqual(ENEMY_LASER_TELL_MIN_ALPHA);
      // Review: the band width grows towards the lethal width as time nears.
      const progress = Math.min(1, elapsed / telegraphSeconds);
      expect(band!.width).toBeCloseTo(beamTellWidthPx(progress, hazard.width), 6);
      expect(band!.width).toBeGreaterThanOrEqual(previousWidth);
      previousWidth = band!.width;
    }
    // At the end of the tell the band has grown to the exact lethal width.
    expect(previousWidth).toBeCloseTo(hazard.width, 1);
    expect(previousWidth).toBeGreaterThan(ENEMY_LASER_TELL_MIN_WIDTH_PX);
  });

  it('review: flashes at an increasing rate, starting at every half second', async () => {
    const scene = await boot();
    const hazard = createEnemyBeamHazard({
      originX: 100,
      originY: 200,
      angle: 0.4,
      length: 400,
      width: 12,
      telegraphMs: 2000,
      durationMs: 700,
    });
    const vfx = spawnEnemyLaserBeam(scene, hazard);
    expect(BEAM_TELL_FLASH_INITIAL_INTERVAL_S).toBe(0.5);

    // Sample the drawn band alpha across the tell: it flips between the full
    // flash (alpha 1) and the readable floor (0.7), never below the floor.
    const bandAlphaAt = (elapsed: number): number => {
      vfx.update(elapsed);
      const band = probedStrokeRuns(vfx.graphics).find(
        (run) => run.width >= ENEMY_LASER_TELL_MIN_WIDTH_PX,
      );
      expect(band).toBeDefined();
      return band!.alpha;
    };

    expect(bandAlphaAt(0)).toBeGreaterThanOrEqual(0.99);
    expect(bandAlphaAt(0.26)).toBeCloseTo(ENEMY_LASER_TELL_MIN_ALPHA, 6);
    expect(bandAlphaAt(0.5)).toBeGreaterThanOrEqual(0.99);

    // Count rising flash edges per second: the second second flashes faster
    // than the first, and the first flash period is 0.5 s.
    let flashesFirstSecond = 0;
    let flashesSecondSecond = 0;
    let wasOn = beamTellFlashOn(0);
    for (let step = 1; step <= 200; step += 1) {
      const elapsed = step * 0.01;
      const alpha = bandAlphaAt(elapsed);
      expect(alpha).toBeGreaterThanOrEqual(ENEMY_LASER_TELL_MIN_ALPHA);
      const on = alpha >= 0.99;
      expect(on).toBe(beamTellFlashOn(elapsed));
      if (on && !wasOn) {
        if (elapsed < 1) flashesFirstSecond += 1;
        else flashesSecondSecond += 1;
      }
      wasOn = on;
    }
    expect(flashesSecondSecond).toBeGreaterThan(flashesFirstSecond);
    expect(flashesFirstSecond).toBeGreaterThanOrEqual(2);
  });

  it('tracks the firing source while the destination stays fixed in the drawn tell', async () => {
    const scene = await boot();
    const source = { x: 100, y: 200 };
    const hazard = createEnemyBeamHazard({
      originX: 100,
      originY: 200,
      angle: 0.4,
      length: 400,
      width: 12,
      source,
      telegraphMs: 2000,
      durationMs: 350,
    });
    const vfx = spawnEnemyLaserBeam(scene, hazard);
    const fixedEndX = hazard.endX;
    const fixedEndY = hazard.endY;

    source.x = 130;
    source.y = 220;
    hazard.step(0.1);
    vfx.update(0.1);

    const runs = probedStrokeRuns(vfx.graphics);
    expect(runs.length).toBeGreaterThanOrEqual(1);
    for (const run of runs) {
      expect(run.x1).toBeCloseTo(130, 6);
      expect(run.y1).toBeCloseTo(220, 6);
      expect(run.x2).toBeCloseTo(fixedEndX, 6);
      expect(run.y2).toBeCloseTo(fixedEndY, 6);
    }
  });

  it('destroy is idempotent and cleans up the registry entry', async () => {
    const scene = await boot();
    const hazard = makeHazard();
    const registry: Phaser.GameObjects.Graphics[] = [];
    const vfx = spawnEnemyLaserBeam(scene, hazard, { registry });

    vfx.destroy();
    expect(vfx.destroyed).toBe(true);
    expect(registry).toHaveLength(0);
    expect(() => vfx.destroy()).not.toThrow();
    expect(() => vfx.update(0)).not.toThrow();
  });
});
