/**
 * Looper gym scene — dedicated looping figure-eight flyer gym
 * (epic AH-0MXBYRJ1G005YWRW, item AH-0MXCE2HH9004ZEHJ).
 *
 * A thin `GymFormationScene` subclass: the formation properties come from the
 * `looper` CSV config row, every entity is built through the shared
 * `createEnemyFromConfig` factory, and the motion is the shared `loop`
 * movement path layered by `GymFormationScene`'s shared positioning pass —
 * the same code the game runs. No formation, spawn or path rule lives here,
 * so gym↔game parity is structural.
 *
 * Discovered automatically by `GymIndex` via the `Gym<Name>.ts` convention.
 *
 * @module src/scenes/gym/GymLooper
 */

import Phaser from 'phaser';

import { PLAYER_SPAWN } from '../../core/constants';
import { loadEnemyConfig } from '../../core/configStore';
import type { EnemyConfig } from '../../core/configTypes';
import { fireForEnemy } from '../../entities/enemyFire';
import {
  createEnemyFromConfig,
  type EnemyEntity,
} from '../../entities/enemyFactory';
import { getFormationBuilder, type FormationOffset } from '../../utils/formations';
import { WAVE_TIME_LIMIT_SECONDS } from '../core/waveTimeout';
import {
  GymFormationScene,
  type EnemyFormationConfig,
  type FormationSceneBullet,
} from './core/GymFormationScene';
import { gymDirectForceFieldHits } from './GymFodderEnemies';

/** Scene key (== class name, discovered by `GymIndex`). */
export const GYM_LOOPER_SCENE_KEY = 'GymLooper';
/** Enemy-config key the scene fields. */
export const GYM_LOOPER_ENEMY_KEY = 'looper';
/** Bottom hint line shown in the gym. */
export const GYM_LOOPER_HINT =
  'Looper — continuous figure-eight loops on the shared movement path';

/** Builds the formation-gym config from the shared `looper` config row. */
function looperFormationConfig(): EnemyFormationConfig<
  EnemyEntity,
  FormationSceneBullet
> {
  const cfg: EnemyConfig = loadEnemyConfig(GYM_LOOPER_ENEMY_KEY);
  const key = cfg.key || GYM_LOOPER_ENEMY_KEY;
  const builder = getFormationBuilder(cfg.formationKind);
  return {
    sceneKey: GYM_LOOPER_SCENE_KEY,
    buildOffsets: builder,
    count: cfg.count,
    spacingX: cfg.spacingX,
    spacingY: cfg.spacingY,
    driftSpeed: cfg.driftSpeed,
    formationKind: cfg.formationKind,
    startX: cfg.startX,
    startY: cfg.startY,
    startXMin: cfg.startXMin,
    startXMax: cfg.startXMax,
    startYMin: cfg.startYMin,
    startYMax: cfg.startYMax,
    statusLabel: cfg.displayName.toLowerCase(),
    hintText: GYM_LOOPER_HINT,
    player: { ...PLAYER_SPAWN },
    timeoutDuration: WAVE_TIME_LIMIT_SECONDS,
    createEntity: (
      scene: Phaser.Scene,
      x: number,
      y: number,
      offset: FormationOffset,
    ) =>
      createEnemyFromConfig(
        scene,
        cfg,
        x,
        y,
        offset,
        undefined,
        // Formation gyms have no campaign level, so the authored start hits
        // are applied directly — the same documented divergence the fodder
        // gym carries; the game resolves the campaign curve.
        gymDirectForceFieldHits(cfg),
      ),
    collectBullets: (entity: EnemyEntity, now: number) =>
      fireForEnemy<FormationSceneBullet>(entity, key, now),
  };
}

export class GymLooper extends GymFormationScene<
  EnemyEntity,
  FormationSceneBullet
> {
  constructor() {
    super(looperFormationConfig());
  }
}
