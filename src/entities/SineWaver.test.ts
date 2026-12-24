/**
 * SineWaver entity tests — net-new R-Type-style sine waver
 * (epic AH-0MXBYRJ1G005YWRW, item AH-0MXCE2GWZ005P5T5).
 *
 * Pins the archetype's signature behaviour: its motion comes only from the
 * shared movement-path `weave` step at a pronounced lateral amplitude
 * (tick-for-tick, seeded, bounded and sinusoidal), it carries a distinct body
 * from the Scout, and it rides the shared aimed-shot fire seam without a
 * local movement seam.
 */

import { afterEach, describe, expect, it } from 'vitest';
import Phaser from 'phaser';

import { bootScene, BootedGame } from '../test/gameHarness';
import { createSeededRng } from '../core/rng';
import {
  Scout,
  SCOUT_COLOR,
  SCOUT_WEAVE_AMPLITUDE_X_PX,
} from './Scout';
import {
  SINEWAVER_WEAVE_AMPLITUDE_X_PX,
  SINEWAVER_WEAVE_AMPLITUDE_Y_PX,
  SINEWAVER_WEAVE_FREQUENCY_RAD_PER_SECOND,
  SINEWAVER_BULLET_COLOR,
  SINEWAVER_BULLET_SIZE,
  SINEWAVER_BULLET_SPEED,
  SINEWAVER_COLOR,
  SINEWAVER_FIRE_INTERVAL,
  SINEWAVER_MOVEMENT_PATH,
  SINEWAVER_SIZE,
  SineWaver,
  type SineWaverConfig,
} from './SineWaver';
import {
  advanceMovementPath,
  createMovementPathRun,
} from '../scenes/core/movementPaths';
import { ENEMY_MOVEMENT_REGISTRY } from '../scenes/core/enemyMovement';

class HarnessScene extends Phaser.Scene {
  constructor() {
    super('SineWaverHarnessScene');
  }
}

const OFFSET = { row: 0, col: 0 };

describe('SineWaver entity — shared weave behaviour (AH-0MXCE2GWZ005P5T5)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
  });

  function seededSineWaver(
    seed: number,
    extra: Partial<SineWaverConfig> = {},
  ): SineWaver {
    return new SineWaver(booted!.scene, {
      x: 100,
      y: 100,
      formationOffset: OFFSET,
      rng: createSeededRng(seed),
      ...extra,
    });
  }

  it('ships a distinct body, colour and archetype key', async () => {
    booted = await bootScene([HarnessScene]);
    const sineWaver = seededSineWaver(7);
    const scout = new Scout(booted.scene, {
      x: 100,
      y: 100,
      formationOffset: OFFSET,
    });

    expect(sineWaver.alive).toBe(true);
    expect(sineWaver.bodyVisible).toBe(true);
    expect(sineWaver.archetype).toBe('sine-waver');
    expect(sineWaver.effectiveSize).toBe(SINEWAVER_SIZE);
    expect(sineWaver.effectiveColor).toBe(SINEWAVER_COLOR);
    expect(SINEWAVER_COLOR).not.toBe(SCOUT_COLOR);

    // The drawn silhouette is not a copy of the Scout chevron.
    const commandBufferOf = (entity: object): number[] =>
      (entity as unknown as { bodyGraphics: Phaser.GameObjects.Graphics })
        .bodyGraphics.commandBuffer;
    expect(commandBufferOf(sineWaver)).not.toEqual(commandBufferOf(scout));

    sineWaver.destroy();
    scout.destroy();
  });

  it('rides the shared weave path as its signature behaviour, with no local component or seam override', async () => {
    booted = await bootScene([HarnessScene]);
    const before = ENEMY_MOVEMENT_REGISTRY.size;
    const sineWaver = seededSineWaver(7);

    expect(sineWaver.movementId).toBe(null);
    expect(ENEMY_MOVEMENT_REGISTRY.size).toBe(before);
    expect(
      Object.prototype.hasOwnProperty.call(
        SineWaver.prototype,
        'applyFormationPosition',
      ),
    ).toBe(false);
    expect(sineWaver.movementPathRun?.entries.map((entry) => entry.id)).toEqual([
      'weave',
    ]);
    sineWaver.destroy();
  });

  it('uses a pronounced lateral amplitude, far wider than the Scout subtle weave', () => {
    expect(SINEWAVER_WEAVE_AMPLITUDE_X_PX).toBeGreaterThan(
      SCOUT_WEAVE_AMPLITUDE_X_PX * 4,
    );
    expect(SINEWAVER_WEAVE_AMPLITUDE_Y_PX).toBe(0);
    expect(SINEWAVER_WEAVE_FREQUENCY_RAD_PER_SECOND).toBeGreaterThan(0);
    expect(SINEWAVER_MOVEMENT_PATH.map((spec) => spec.id)).toEqual(['weave']);
    expect(SINEWAVER_BULLET_COLOR).not.toBe(SINEWAVER_COLOR);
    expect(SINEWAVER_BULLET_SIZE).toBeGreaterThan(0);
    expect(SINEWAVER_BULLET_SPEED).toBeGreaterThan(0);
  });

  it('matches the shared weave step functions tick-for-tick (no divergent copy)', async () => {
    booted = await bootScene([HarnessScene]);
    const DT = 0.05;
    const sineWaver = seededSineWaver(21);
    const reference = createMovementPathRun(
      SINEWAVER_MOVEMENT_PATH,
      createSeededRng(21),
    );

    for (let frame = 0; frame < 400; frame++) {
      const got = advanceMovementPath(sineWaver.movementPathRun, DT);
      const expected = advanceMovementPath(reference, DT);
      expect(got.x, `x frame ${frame}`).toBeCloseTo(expected.x, 10);
      expect(got.y, `y frame ${frame}`).toBeCloseTo(expected.y, 10);
    }
    sineWaver.destroy();
  });

  it('traces a pronounced bounded lateral sinusoid (non-zero oscillation, both sides)', async () => {
    booted = await bootScene([HarnessScene]);
    const sineWaver = seededSineWaver(5);
    const run = sineWaver.movementPathRun!;
    const DT = 1 / 60;
    // Two full weave cycles (period = 2π / frequency) plus margin.
    const periodSeconds =
      (2 * Math.PI) / SINEWAVER_WEAVE_FREQUENCY_RAD_PER_SECOND;
    const frames = Math.round(2.5 * periodSeconds * (1 / DT));

    let minX = Infinity;
    let maxX = -Infinity;
    let maxAbsY = 0;
    for (let frame = 0; frame < frames; frame++) {
      const off = advanceMovementPath(run, DT);
      minX = Math.min(minX, off.x);
      maxX = Math.max(maxX, off.x);
      maxAbsY = Math.max(maxAbsY, Math.abs(off.y));
      // The shared weave step is bounded by its configured amplitude.
      expect(Math.abs(off.x)).toBeLessThanOrEqual(
        SINEWAVER_WEAVE_AMPLITUDE_X_PX + 1e-6,
      );
    }

    expect(maxX).toBeGreaterThan(SINEWAVER_WEAVE_AMPLITUDE_X_PX * 0.9);
    expect(minX).toBeLessThan(-SINEWAVER_WEAVE_AMPLITUDE_X_PX * 0.9);
    expect(maxAbsY).toBe(0);
    sineWaver.destroy();
  });

  it('is deterministic: identically seeded SineWavers replay identical paths, other seeds diverge', async () => {
    booted = await bootScene([HarnessScene]);
    const DT = 1 / 60;
    const a = seededSineWaver(99);
    const b = seededSineWaver(99);

    let diverged = false;
    const others = [100, 101, 102].map((seed) => seededSineWaver(seed));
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
    const zero = seededSineWaver(13, { movementPath: [] });
    expect(zero.movementPathRun?.entries).toEqual([]);
    const off = advanceMovementPath(zero.movementPathRun, 0.5);
    expect(off.x).toBe(0);
    expect(off.y).toBe(0);
    zero.destroy();

    const custom = seededSineWaver(13, { movementPath: { id: 'swoop' } });
    expect(custom.movementPathRun?.entries.map((entry) => entry.id)).toEqual([
      'swoop',
    ]);
    custom.destroy();
  });

  it('uses the shared aimed-shot seam with the configured default fire interval', async () => {
    booted = await bootScene([HarnessScene]);
    const sineWaver = seededSineWaver(3);
    expect(SINEWAVER_FIRE_INTERVAL).toBeGreaterThan(0);
    sineWaver.shootEnabled = true;

    const t0 = 1_000_000;
    expect(sineWaver.tryFireAimedBullet(t0)).toBeNull(); // starts the tell
    const bullet = sineWaver.tryFireAimedBullet(t0 + 600);
    expect(bullet).not.toBeNull();
    expect(bullet!.lifetime).toBe(1.5);
    sineWaver.destroy();
  });
});
