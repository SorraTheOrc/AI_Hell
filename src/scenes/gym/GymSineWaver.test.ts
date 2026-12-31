/**
 * GymSineWaver parity tests.
 *
 * The dedicated `GymSineWaver` scene exercises the same shared factory and the
 * same shared `diagonal-wave` movement path the game runs: the formation comes
 * from the `sine-waver` config row, every spawn is a `SineWaver` built through
 * `createEnemyFromConfig`, and its motion is the shared movement-path run
 * layered by `GymFormationScene` (free, anchored at spawn).
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { bootScene, type BootedGame } from '../../test/gameHarness';
import { DEFAULT_CONFIG } from '../../core/config';
import { DEFAULT_ENEMY_CONFIGS } from '../../core/enemyConfig';
import { resetConfigStore, seedConfigStore } from '../../core/configStore';
import { SineWaver } from '../../entities/SineWaver';
import {
  DIAGONAL_WAVE_BOUND_X_PX,
  DIAGONAL_WAVE_BOUND_Y_PX,
  DIAGONAL_WAVE_WEAVE_AMPLITUDE_PX,
} from '../core/movementPaths';
import { GymSineWaver, GYM_SINEWAVER_HINT } from './GymSineWaver';

describe('GymSineWaver — dedicated R-Type-style sine waver gym parity', () => {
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

  async function boot(): Promise<GymSineWaver> {
    booted = await bootScene([GymSineWaver]);
    return booted.scene as GymSineWaver;
  }

  it('spawns the configured SineWaver formation through the shared factory', async () => {
    const scene = await boot();
    const cfg = DEFAULT_ENEMY_CONFIGS['sine-waver'];

    expect(scene.formationEntities).toHaveLength(cfg.count);
    expect(scene.formationEntities.every((e) => e instanceof SineWaver)).toBe(
      true,
    );
    expect(
      scene.formationEntities.every(
        (e) => (e as SineWaver).archetype === 'sine-waver',
      ),
    ).toBe(true);
    for (const entity of scene.formationEntities) {
      expect(scene.children.list).toContain(entity);
      expect(entity.movementPathRun?.entries.map((entry) => entry.id)).toEqual(
        ['diagonal-wave'],
      );
    }
  });

  it('runs the shared diagonal-wave path anchored at spawn (diagonal travel plus faster weave)', async () => {
    const scene = await boot();
    (scene as unknown as { autoFireEnabled: () => boolean }).autoFireEnabled =
      () => false;
    // Remove the ship so no player/bullet collision can destroy a probe mid-run.
    (scene as unknown as { setPlayerEnabled(enabled: boolean): boolean })
      .setPlayerEnabled(false);
    scene.finishSpawnAnimations();
    scene.tick(0);
    const entities = scene.formationEntities as SineWaver[];
    const anchors = entities.map((entity) => ({
      x: entity.x - (entity.movementPathRun?.x ?? 0),
      y: entity.y - (entity.movementPathRun?.y ?? 0),
    }));
    const xSpan = entities.map(() => ({ min: Infinity, max: -Infinity }));
    const ySpan = entities.map(() => ({ min: Infinity, max: -Infinity }));

    for (let i = 0; i < 360; i++) {
      scene.tick(1 / 60);
      for (const [index, entity] of entities.entries()) {
        const run = entity.movementPathRun!;
        const anchor = anchors[index]!;
        // Free path: the entity stays at its spawn anchor plus its own offset
        // while the formation base drifts on without it.
        expect(entity.x - run.x).toBeCloseTo(anchor.x, 6);
        expect(entity.y - run.y).toBeCloseTo(anchor.y, 6);
        xSpan[index]!.min = Math.min(xSpan[index]!.min, run.x);
        xSpan[index]!.max = Math.max(xSpan[index]!.max, run.x);
        ySpan[index]!.min = Math.min(ySpan[index]!.min, run.y);
        ySpan[index]!.max = Math.max(ySpan[index]!.max, run.y);
        expect(Math.abs(run.x)).toBeLessThanOrEqual(
          DIAGONAL_WAVE_BOUND_X_PX + 1e-6,
        );
        expect(Math.abs(run.y)).toBeLessThanOrEqual(
          DIAGONAL_WAVE_BOUND_Y_PX + DIAGONAL_WAVE_WEAVE_AMPLITUDE_PX + 1e-6,
        );
      }
    }

    expect(scene.formationX).not.toBe(anchors[0]!.x);
    for (const [index] of entities.entries()) {
      expect(xSpan[index]!.max - xSpan[index]!.min).toBeGreaterThan(
        DIAGONAL_WAVE_BOUND_X_PX * 0.9,
      );
      expect(ySpan[index]!.max - ySpan[index]!.min).toBeGreaterThan(
        DIAGONAL_WAVE_BOUND_Y_PX * 0.9,
      );
    }
  });

  it('draws the shared hint line', async () => {
    const scene = await boot();
    const hint = scene.children.list.find(
      (child) => (child as { text?: string }).text === GYM_SINEWAVER_HINT,
    );
    expect(hint).toBeDefined();
  });
});
