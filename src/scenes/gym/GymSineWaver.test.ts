/**
 * GymSineWaver parity tests (AH-0MXCE2GWZ005P5T5).
 *
 * The dedicated `GymSineWaver` scene exercises the same shared factory and the
 * same shared `weave` movement path the game runs: the formation comes from
 * the `sine-waver` config row, every spawn is a `SineWaver` built through
 * `createEnemyFromConfig`, and its motion is the shared movement-path run
 * layered by `GymFormationScene`.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { bootScene, type BootedGame } from '../../test/gameHarness';
import { DEFAULT_CONFIG } from '../../core/config';
import { DEFAULT_ENEMY_CONFIGS } from '../../core/enemyConfig';
import { resetConfigStore, seedConfigStore } from '../../core/configStore';
import {
  SineWaver,
  SINEWAVER_WEAVE_AMPLITUDE_X_PX,
} from '../../entities/SineWaver';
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
        ['weave'],
      );
    }
  });

  it('runs the shared weave path (visible sinusoidal swing bounded by the amplitude)', async () => {
    const scene = await boot();
    scene.finishSpawnAnimations();
    scene.tick(0);
    const entities = scene.formationEntities as SineWaver[];
    // Offset relative to the drifting formation base isolates the shared path
    // layer (plus the constant formation-column spacing) from the retained
    // driftX base.
    const minRel = entities.map(() => Infinity);
    const maxRel = entities.map(() => -Infinity);

    for (let i = 0; i < 180; i++) {
      scene.tick(0.05);
      for (const [index, entity] of entities.entries()) {
        const rel = entity.x - scene.formationX;
        minRel[index] = Math.min(minRel[index], rel);
        maxRel[index] = Math.max(maxRel[index], rel);
      }
    }

    // The shared weave sweeps each member across a peak-to-peak range of two
    // amplitudes around its slot while staying bounded by it; plain driftX
    // would keep every entity at its fixed column (range 0).
    for (const [index] of entities.entries()) {
      const swing = maxRel[index] - minRel[index];
      expect(swing).toBeLessThanOrEqual(
        2 * SINEWAVER_WEAVE_AMPLITUDE_X_PX + 1e-6,
      );
      expect(swing).toBeGreaterThan(
        2 * SINEWAVER_WEAVE_AMPLITUDE_X_PX * 0.9,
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
