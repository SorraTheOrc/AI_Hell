/**
 * GymLooper parity tests (AH-0MXCE2HH9004ZEHJ).
 *
 * The dedicated `GymLooper` scene exercises the same shared factory and the
 * same shared `loop` movement path the game runs: the formation comes from the
 * `looper` config row, every spawn is a `Looper` built through
 * `createEnemyFromConfig`, and its motion is the shared movement-path run
 * layered by `GymFormationScene`.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { bootScene, type BootedGame } from '../../test/gameHarness';
import { DEFAULT_CONFIG } from '../../core/config';
import { DEFAULT_ENEMY_CONFIGS } from '../../core/enemyConfig';
import { resetConfigStore, seedConfigStore } from '../../core/configStore';
import {
  Looper,
  LOOPER_LOOP_RADIUS_X_PX,
  LOOPER_LOOP_RADIUS_Y_PX,
} from '../../entities/Looper';
import { GymLooper, GYM_LOOPER_HINT } from './GymLooper';

describe('GymLooper — dedicated looping figure-eight gym parity', () => {
  let booted: BootedGame | null = null;

  beforeEach(() => {
    resetConfigStore();
    seedConfigStore(Object.values(DEFAULT_ENEMY_CONFIGS), DEFAULT_CONFIG);
  });

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    localStorage.clear();
    document.body.innerHTML = '';
  });

  async function boot(): Promise<GymLooper> {
    booted = await bootScene([GymLooper]);
    return booted.scene as GymLooper;
  }

  it('spawns the configured Looper formation through the shared factory', async () => {
    const scene = await boot();
    const cfg = DEFAULT_ENEMY_CONFIGS.looper;

    expect(scene.formationEntities).toHaveLength(cfg.count);
    expect(scene.formationEntities.every((e) => e instanceof Looper)).toBe(
      true,
    );
    expect(
      scene.formationEntities.every(
        (e) => (e as Looper).archetype === 'looper',
      ),
    ).toBe(true);
    for (const entity of scene.formationEntities) {
      expect(scene.children.list).toContain(entity);
      expect(entity.movementPathRun?.entries.map((entry) => entry.id)).toEqual(
        ['loop'],
      );
    }
  });

  it('runs the shared loop path (visible bounded figure-eight on both axes)', async () => {
    const scene = await boot();
    const cfg = DEFAULT_ENEMY_CONFIGS.looper;
    scene.finishSpawnAnimations();
    scene.tick(0);
    const entities = scene.formationEntities as Looper[];
    const minX = entities.map(() => Infinity);
    const maxX = entities.map(() => -Infinity);
    const minY = entities.map(() => Infinity);
    const maxY = entities.map(() => -Infinity);

    for (let i = 0; i < 180; i++) {
      scene.tick(0.05);
      for (const [index, entity] of entities.entries()) {
        const run = entity.movementPathRun!;
        // The scene positions the entity on its formation slot plus the shared
        // path offset this frame; the slot itself keeps drifting.
        const offset = (
          entity as unknown as {
            formationOffset: { row: number; col: number };
          }
        ).formationOffset;
        expect(
          entity.x - scene.formationX - offset.col * cfg.spacingX,
        ).toBeCloseTo(run.x, 8);
        expect(
          entity.y - scene.formationY - offset.row * cfg.spacingY,
        ).toBeCloseTo(run.y, 8);
        minX[index] = Math.min(minX[index], run.x);
        maxX[index] = Math.max(maxX[index], run.x);
        minY[index] = Math.min(minY[index], run.y);
        maxY[index] = Math.max(maxY[index], run.y);
      }
    }

    // The shared loop sweeps each member across its figure-eight bounds; plain
    // driftX would keep the path offset at zero (range 0).
    for (const [index] of entities.entries()) {
      const swingX = maxX[index] - minX[index];
      const swingY = maxY[index] - minY[index];
      expect(swingX).toBeLessThanOrEqual(2 * LOOPER_LOOP_RADIUS_X_PX + 1e-6);
      expect(swingX).toBeGreaterThan(2 * LOOPER_LOOP_RADIUS_X_PX * 0.9);
      expect(swingY).toBeLessThanOrEqual(LOOPER_LOOP_RADIUS_Y_PX + 1e-6);
      expect(swingY).toBeGreaterThan(LOOPER_LOOP_RADIUS_Y_PX * 0.9);
    }
  });

  it('draws the shared hint line', async () => {
    const scene = await boot();
    const hint = scene.children.list.find(
      (child) => (child as { text?: string }).text === GYM_LOOPER_HINT,
    );
    expect(hint).toBeDefined();
  });
});
