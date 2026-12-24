/**
 * GymSwooper parity tests (AH-0MXCE2GCY007CE69).
 *
 * The dedicated `GymSwooper` scene exercises the same shared factory and the
 * same shared `swoop` movement path the game runs: the formation comes from
 * the `swooper` config row, every spawn is a `Swooper` built through
 * `createEnemyFromConfig`, and its motion is the shared movement-path run
 * layered by `GymFormationScene`.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { bootScene, type BootedGame } from '../../test/gameHarness';
import { DEFAULT_CONFIG } from '../../core/config';
import { DEFAULT_ENEMY_CONFIGS } from '../../core/enemyConfig';
import { resetConfigStore, seedConfigStore } from '../../core/configStore';
import { Swooper, SWOOPER_SWOOP_PEAK_Y_PX } from '../../entities/Swooper';
import { GymSwooper, GYM_SWOOPER_HINT } from './GymSwooper';

describe('GymSwooper — dedicated Galaxian-style swooper gym parity', () => {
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

  async function boot(): Promise<GymSwooper> {
    booted = await bootScene([GymSwooper]);
    return booted.scene as GymSwooper;
  }

  it('spawns the configured Swooper formation through the shared factory', async () => {
    const scene = await boot();
    const cfg = DEFAULT_ENEMY_CONFIGS.swooper;

    expect(scene.formationEntities).toHaveLength(cfg.count);
    expect(scene.formationEntities.every((e) => e instanceof Swooper)).toBe(
      true,
    );
    expect(
      scene.formationEntities.every(
        (e) => (e as Swooper).archetype === 'swooper',
      ),
    ).toBe(true);
    for (const entity of scene.formationEntities) {
      expect(scene.children.list).toContain(entity);
      expect(entity.movementPathRun?.entries.map((entry) => entry.id)).toEqual(
        ['swoop'],
      );
    }
  });

  it('runs the shared swoop path (visible break-away and bounded excursion)', async () => {
    const scene = await boot();
    scene.finishSpawnAnimations();
    scene.tick(0);
    const entities = scene.formationEntities as Swooper[];
    const startY = entities.map((entity) => entity.y);

    // Sample the excursion over the whole window (not just the final frame):
    // the swoop idles for 2.2 s between 1.1 s arcs, so whether any member is
    // off its slot at a single sampling instant depends on which phase the
    // last tick lands in. Tracking the peak across the full simulated window
    // makes the assertion independent of that phase and host load.
    let maxVertical = 0;
    for (let i = 0; i < 150; i++) {
      scene.tick(0.05);
      for (const [index, entity] of entities.entries()) {
        maxVertical = Math.max(
          maxVertical,
          Math.abs(entity.y - startY[index]),
        );
      }
    }

    // The shared swoop arc lifts the formation members off the slot on y
    // while never leaving the configured peak bound; plain driftX would keep
    // every entity at its start row.
    expect(maxVertical).toBeGreaterThan(SWOOPER_SWOOP_PEAK_Y_PX * 0.25);
    expect(maxVertical).toBeLessThanOrEqual(SWOOPER_SWOOP_PEAK_Y_PX + 1e-6);
  });

  it('draws the shared hint line', async () => {
    const scene = await boot();
    const hint = scene.children.list.find(
      (child) => (child as { text?: string }).text === GYM_SWOOPER_HINT,
    );
    expect(hint).toBeDefined();
  });
});
