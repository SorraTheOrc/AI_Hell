/**
 * Looper entity tests — net-new looping figure-eight flyer
 * (epic AH-0MXBYRJ1G005YWRW, item AH-0MXCE2HH9004ZEHJ).
 *
 * Pins the archetype's signature behaviour: its motion comes only from the
 * shared movement-path `loop` step (tick-for-tick, seeded, continuous,
 * bounded and returning to the slot), it carries a distinct body from the
 * Scout, and it rides the shared aimed-shot fire seam without a local
 * movement seam.
 */

import { afterEach, describe, expect, it } from 'vitest';
import Phaser from 'phaser';

import { bootScene, BootedGame } from '../test/gameHarness';
import { createSeededRng } from '../core/rng';
import { Scout, SCOUT_COLOR } from './Scout';
import {
  LOOPER_BULLET_COLOR,
  LOOPER_BULLET_SIZE,
  LOOPER_BULLET_SPEED,
  LOOPER_COLOR,
  LOOPER_FIRE_INTERVAL,
  LOOPER_LOOP_INTERVAL_SECONDS,
  LOOPER_LOOP_PERIOD_SECONDS,
  LOOPER_LOOP_RADIUS_X_PX,
  LOOPER_LOOP_RADIUS_Y_PX,
  LOOPER_MOVEMENT_PATH,
  LOOPER_SIZE,
  Looper,
  type LooperConfig,
} from './Looper';
import {
  advanceMovementPath,
  createMovementPathRun,
} from '../scenes/core/movementPaths';
import { ENEMY_MOVEMENT_REGISTRY } from '../scenes/core/enemyMovement';

class HarnessScene extends Phaser.Scene {
  constructor() {
    super('LooperHarnessScene');
  }
}

const OFFSET = { row: 0, col: 0 };

describe('Looper entity — shared loop behaviour (AH-0MXCE2HH9004ZEHJ)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
  });

  function seededLooper(
    seed: number,
    extra: Partial<LooperConfig> = {},
  ): Looper {
    return new Looper(booted!.scene, {
      x: 100,
      y: 100,
      formationOffset: OFFSET,
      rng: createSeededRng(seed),
      ...extra,
    });
  }

  it('ships a distinct body, colour and archetype key', async () => {
    booted = await bootScene([HarnessScene]);
    const looper = seededLooper(7);
    const scout = new Scout(booted.scene, {
      x: 100,
      y: 100,
      formationOffset: OFFSET,
    });

    expect(looper.alive).toBe(true);
    expect(looper.bodyVisible).toBe(true);
    expect(looper.archetype).toBe('looper');
    expect(looper.effectiveSize).toBe(LOOPER_SIZE);
    expect(looper.effectiveColor).toBe(LOOPER_COLOR);
    expect(LOOPER_COLOR).not.toBe(SCOUT_COLOR);

    // The drawn silhouette is not a copy of the Scout chevron.
    const commandBufferOf = (entity: object): number[] =>
      (entity as unknown as { bodyGraphics: Phaser.GameObjects.Graphics })
        .bodyGraphics.commandBuffer;
    expect(commandBufferOf(looper)).not.toEqual(commandBufferOf(scout));

    looper.destroy();
    scout.destroy();
  });

  it('rides the shared loop path as its signature behaviour, with no local component or seam override', async () => {
    booted = await bootScene([HarnessScene]);
    const before = ENEMY_MOVEMENT_REGISTRY.size;
    const looper = seededLooper(7);

    expect(looper.movementId).toBe(null);
    expect(ENEMY_MOVEMENT_REGISTRY.size).toBe(before);
    expect(
      Object.prototype.hasOwnProperty.call(
        Looper.prototype,
        'applyFormationPosition',
      ),
    ).toBe(false);
    expect(looper.movementPathRun?.entries.map((entry) => entry.id)).toEqual([
      'loop',
    ]);
    looper.destroy();
  });

  it('uses a continuous bounded figure-eight spec with the expected tuning', () => {
    expect(LOOPER_LOOP_INTERVAL_SECONDS).toBe(0);
    expect(LOOPER_LOOP_PERIOD_SECONDS).toBeGreaterThan(0);
    expect(LOOPER_LOOP_RADIUS_X_PX).toBeGreaterThan(0);
    expect(LOOPER_LOOP_RADIUS_Y_PX).toBeGreaterThan(0);
    expect(LOOPER_MOVEMENT_PATH.map((spec) => spec.id)).toEqual(['loop']);
    expect(LOOPER_BULLET_COLOR).not.toBe(LOOPER_COLOR);
    expect(LOOPER_BULLET_SIZE).toBeGreaterThan(0);
    expect(LOOPER_BULLET_SPEED).toBeGreaterThan(0);
    expect(LOOPER_FIRE_INTERVAL).toBeGreaterThan(0);
  });

  it('matches the shared loop step functions tick-for-tick (no divergent copy)', async () => {
    booted = await bootScene([HarnessScene]);
    const DT = 0.05;
    const looper = seededLooper(21);
    const reference = createMovementPathRun(
      LOOPER_MOVEMENT_PATH,
      createSeededRng(21),
    );

    for (let frame = 0; frame < 400; frame++) {
      const got = advanceMovementPath(looper.movementPathRun, DT);
      const expected = advanceMovementPath(reference, DT);
      expect(got.x, `x frame ${frame}`).toBeCloseTo(expected.x, 10);
      expect(got.y, `y frame ${frame}`).toBeCloseTo(expected.y, 10);
    }
    looper.destroy();
  });

  it('traces a continuous bounded figure-eight that leaves and rejoins the slot on both axes', async () => {
    booted = await bootScene([HarnessScene]);
    const looper = seededLooper(5);
    const run = looper.movementPathRun!;
    const DT = 1 / 60;
    // Five full loop cycles plus margin.
    const frames = Math.round(5 * LOOPER_LOOP_PERIOD_SECONDS * (1 / DT));

    let minX = Infinity;
    let maxX = -Infinity;
    let maxAbsY = 0;
    let rejoinCount = 0;
    for (let frame = 0; frame < frames; frame++) {
      const off = advanceMovementPath(run, DT);
      minX = Math.min(minX, off.x);
      maxX = Math.max(maxX, off.x);
      maxAbsY = Math.max(maxAbsY, Math.abs(off.y));
      // The shared loop step is bounded by its configured radii.
      expect(Math.abs(off.x)).toBeLessThanOrEqual(
        LOOPER_LOOP_RADIUS_X_PX + 1e-6,
      );
      expect(Math.abs(off.y)).toBeLessThanOrEqual(
        LOOPER_LOOP_RADIUS_Y_PX / 2 + 1e-6,
      );
      // A cycle boundary lands exactly back on the slot (offset zero).
      if (Math.abs(off.x) < 1e-9 && Math.abs(off.y) < 1e-9) {
        rejoinCount += 1;
      }
    }

    expect(maxX).toBeGreaterThan(LOOPER_LOOP_RADIUS_X_PX * 0.9);
    expect(minX).toBeLessThan(-LOOPER_LOOP_RADIUS_X_PX * 0.9);
    expect(maxAbsY).toBeGreaterThan((LOOPER_LOOP_RADIUS_Y_PX / 2) * 0.9);
    // Continuous looping: every cycle returns to the slot (and crosses it
    // mid-cycle on the figure-eight), never stopping.
    expect(rejoinCount).toBeGreaterThanOrEqual(5);
    looper.destroy();
  });

  it('is deterministic: identically seeded Loopers replay identical paths, other seeds diverge', async () => {
    booted = await bootScene([HarnessScene]);
    const DT = 1 / 60;
    const a = seededLooper(99);
    const b = seededLooper(99);

    let diverged = false;
    const others = [100, 101, 102].map((seed) => seededLooper(seed));
    for (let frame = 0; frame < 200; frame++) {
      const offA = advanceMovementPath(a.movementPathRun, DT);
      const ax = offA.x;
      const ay = offA.y;
      const offB = advanceMovementPath(b.movementPathRun, DT);
      expect(offB.x, `x frame ${frame}`).toBeCloseTo(ax, 10);
      expect(offB.y, `y frame ${frame}`).toBeCloseTo(ay, 10);
      for (const other of others) {
        const offOther = advanceMovementPath(other.movementPathRun, DT);
        if (
          Math.abs(offOther.x - offA.x) > 1e-9 ||
          Math.abs(offOther.y - offA.y) > 1e-9
        ) {
          diverged = true;
        }
      }
    }
    expect(diverged).toBe(true);
    a.destroy();
    b.destroy();
    for (const other of others) other.destroy();
  });

  it('accepts an explicit movementPath override (default spec is replaceable)', async () => {
    booted = await bootScene([HarnessScene]);
    const zero = seededLooper(13, { movementPath: [] });
    expect(zero.movementPathRun?.entries).toEqual([]);
    const off = advanceMovementPath(zero.movementPathRun, 0.5);
    expect(off.x).toBe(0);
    expect(off.y).toBe(0);
    zero.destroy();

    const custom = seededLooper(13, { movementPath: { id: 'weave' } });
    expect(custom.movementPathRun?.entries.map((entry) => entry.id)).toEqual([
      'weave',
    ]);
    custom.destroy();
  });

  it('uses the shared aimed-shot seam with the configured default fire interval', async () => {
    booted = await bootScene([HarnessScene]);
    const looper = seededLooper(3);
    expect(LOOPER_FIRE_INTERVAL).toBeGreaterThan(0);
    looper.shootEnabled = true;

    const t0 = 1_000_000;
    expect(looper.tryFireAimedBullet(t0)).toBeNull(); // starts the tell
    const bullet = looper.tryFireAimedBullet(t0 + 600);
    expect(bullet).not.toBeNull();
    expect(bullet!.lifetime).toBe(1.5);
    looper.destroy();
  });
});
