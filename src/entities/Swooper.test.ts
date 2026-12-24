/**
 * Swooper entity tests — net-new Galaxian-style swooper
 * (epic AH-0MXBYRJ1G005YWRW, item AH-0MXCE2GCY007CE69).
 *
 * Pins the archetype's signature behaviour: its motion comes only from the
 * shared movement-path `swoop` step (tick-for-tick, seeded, bounded and
 * mirrored), it carries a distinct body from the Scout, and it rides the
 * shared aimed-shot fire seam without a local movement seam.
 */

import { afterEach, describe, expect, it } from 'vitest';
import Phaser from 'phaser';

import { bootScene, BootedGame } from '../test/gameHarness';
import { createSeededRng } from '../core/rng';
import { Scout, SCOUT_COLOR } from './Scout';
import {
  SWOOPER_COLOR,
  SWOOPER_FIRE_INTERVAL,
  SWOOPER_MOVEMENT_PATH,
  SWOOPER_SIZE,
  SWOOPER_SWOOP_DURATION_SECONDS,
  SWOOPER_SWOOP_INTERVAL_SECONDS,
  SWOOPER_SWOOP_PEAK_X_PX,
  SWOOPER_SWOOP_PEAK_Y_PX,
  Swooper,
  type SwooperConfig,
} from './Swooper';
import {
  advanceMovementPath,
  createMovementPathRun,
} from '../scenes/core/movementPaths';
import { ENEMY_MOVEMENT_REGISTRY } from '../scenes/core/enemyMovement';

class HarnessScene extends Phaser.Scene {
  constructor() {
    super('SwooperHarnessScene');
  }
}

const OFFSET = { row: 0, col: 0 };

describe('Swooper entity — shared swoop behaviour (AH-0MXCE2GCY007CE69)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
  });

  function seededSwooper(
    seed: number,
    extra: Partial<SwooperConfig> = {},
  ): Swooper {
    return new Swooper(booted!.scene, {
      x: 100,
      y: 100,
      formationOffset: OFFSET,
      rng: createSeededRng(seed),
      ...extra,
    });
  }

  it('ships a distinct body, colour and archetype key', async () => {
    booted = await bootScene([HarnessScene]);
    const swooper = seededSwooper(7);
    const scout = new Scout(booted.scene, {
      x: 100,
      y: 100,
      formationOffset: OFFSET,
    });

    expect(swooper.alive).toBe(true);
    expect(swooper.bodyVisible).toBe(true);
    expect(swooper.archetype).toBe('swooper');
    expect(swooper.effectiveSize).toBe(SWOOPER_SIZE);
    expect(swooper.effectiveColor).toBe(SWOOPER_COLOR);
    expect(SWOOPER_COLOR).not.toBe(SCOUT_COLOR);

    // The drawn silhouette is not a copy of the Scout chevron.
    const commandBufferOf = (entity: object): number[] =>
      (entity as unknown as { bodyGraphics: Phaser.GameObjects.Graphics })
        .bodyGraphics.commandBuffer;
    expect(commandBufferOf(swooper)).not.toEqual(commandBufferOf(scout));

    swooper.destroy();
    scout.destroy();
  });

  it('rides the shared movement path as its signature behaviour, with no local component or seam override', async () => {
    booted = await bootScene([HarnessScene]);
    const before = ENEMY_MOVEMENT_REGISTRY.size;
    const swooper = seededSwooper(7);

    expect(swooper.movementId).toBe(null);
    expect(ENEMY_MOVEMENT_REGISTRY.size).toBe(before);
    expect(
      Object.prototype.hasOwnProperty.call(
        Swooper.prototype,
        'applyFormationPosition',
      ),
    ).toBe(false);
    expect(swooper.movementPathRun?.entries.map((entry) => entry.id)).toEqual([
      'swoop',
    ]);
    swooper.destroy();
  });

  it('matches the shared swoop step functions tick-for-tick (no divergent copy)', async () => {
    booted = await bootScene([HarnessScene]);
    const DT = 0.05;
    const swooper = seededSwooper(21);
    const reference = createMovementPathRun(
      SWOOPER_MOVEMENT_PATH,
      createSeededRng(21),
    );

    for (let frame = 0; frame < 400; frame++) {
      const got = advanceMovementPath(swooper.movementPathRun, DT);
      const expected = advanceMovementPath(reference, DT);
      expect(got.x, `x frame ${frame}`).toBeCloseTo(expected.x, 10);
      expect(got.y, `y frame ${frame}`).toBeCloseTo(expected.y, 10);
    }
    swooper.destroy();
  });

  it('traces a prominent bounded swoop excursion that mirrors sides and returns to the slot', async () => {
    booted = await bootScene([HarnessScene]);
    const swooper = seededSwooper(5);
    const run = swooper.movementPathRun!;
    const DT = 1 / 60;
    // Two full sortie cycles (2 × (idle gap + duration)) plus margin.
    const frames = Math.round(
      (2 * (SWOOPER_SWOOP_INTERVAL_SECONDS + SWOOPER_SWOOP_DURATION_SECONDS) +
        0.5) *
        (1 / DT),
    );

    let maxAbsX = 0;
    let maxAbsY = 0;
    const peaks: number[] = [];
    let sortieActive = false;
    let sortiePeak = 0;
    for (let frame = 0; frame < frames; frame++) {
      const off = advanceMovementPath(run, DT);
      maxAbsX = Math.max(maxAbsX, Math.abs(off.x));
      maxAbsY = Math.max(maxAbsY, Math.abs(off.y));
      // The shared swoop step is bounded by its configured peaks.
      expect(Math.abs(off.x)).toBeLessThanOrEqual(SWOOPER_SWOOP_PEAK_X_PX + 1e-6);
      expect(Math.abs(off.y)).toBeLessThanOrEqual(SWOOPER_SWOOP_PEAK_Y_PX + 1e-6);

      if (Math.abs(off.y) > 1e-6) {
        sortieActive = true;
        if (Math.abs(off.x) > Math.abs(sortiePeak)) sortiePeak = off.x;
      } else if (sortieActive) {
        // The arc ends exactly back on the slot.
        expect(off.x).toBeCloseTo(0, 10);
        peaks.push(sortiePeak);
        sortieActive = false;
        sortiePeak = 0;
      }
    }

    expect(maxAbsX).toBeGreaterThan(SWOOPER_SWOOP_PEAK_X_PX * 0.9);
    expect(maxAbsY).toBeGreaterThan(SWOOPER_SWOOP_PEAK_Y_PX * 0.9);
    expect(peaks.length).toBeGreaterThanOrEqual(2);
    // Successive break-aways mirror across the formation slot.
    expect(Math.sign(peaks[0])).toBe(-Math.sign(peaks[1]));
    swooper.destroy();
  });

  it('is deterministic: identically seeded Swoopers replay identical paths, other seeds diverge', async () => {
    booted = await bootScene([HarnessScene]);
    const DT = 1 / 60;
    const a = seededSwooper(99);
    const b = seededSwooper(99);

    let diverged = false;
    const others = [100, 101, 102].map((seed) => seededSwooper(seed));
    for (let frame = 0; frame < 600; frame++) {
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
    const zero = seededSwooper(13, { movementPath: [] });
    expect(zero.movementPathRun?.entries).toEqual([]);
    const off = advanceMovementPath(zero.movementPathRun, 0.5);
    expect(off.x).toBe(0);
    expect(off.y).toBe(0);
    zero.destroy();

    const custom = seededSwooper(13, { movementPath: { id: 'weave' } });
    expect(custom.movementPathRun?.entries.map((entry) => entry.id)).toEqual([
      'weave',
    ]);
    custom.destroy();
  });

  it('uses the shared aimed-shot seam with the configured default fire interval', async () => {
    booted = await bootScene([HarnessScene]);
    const swooper = seededSwooper(3);
    expect(SWOOPER_FIRE_INTERVAL).toBeGreaterThan(0);
    swooper.shootEnabled = true;

    const t0 = 1_000_000;
    expect(swooper.tryFireAimedBullet(t0)).toBeNull(); // starts the tell
    const bullet = swooper.tryFireAimedBullet(t0 + 600);
    expect(bullet).not.toBeNull();
    expect(bullet!.lifetime).toBe(1.5);
    swooper.destroy();
  });
});
