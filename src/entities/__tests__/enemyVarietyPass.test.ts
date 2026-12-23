/**
 * Existing-weapon variety pass (AH-0MXCCKK16008EMUC, parent
 * AH-0MXBYUK0W004CJVD AC3).
 *
 * Pins the three changed shipped firing archetypes through the shared
 * weapon-layer seam (`fireForEnemy` → `enemyWeapons`):
 *
 * - `scout`: the aimed pellet accelerates along its aimed heading (bounded),
 *   while the march/custom aimed shot stays the historical straight line;
 * - `tank`: successive radial volleys rotate their ring phase, spiralling the
 *   spokes while the first volley stays at the historical phase 0;
 * - `swarm`: the coordinated burst staggers `burstCount` flecks on the shared
 *   16th-note stagger, fanned around the aim line, with one probability roll
 *   per volley.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import Phaser from 'phaser';

import { bootScene, type BootedGame } from '../../test/gameHarness';
import { DEFAULT_ENEMY_CONFIGS } from '../../core/enemyConfig';
import { resetConfigStore } from '../../core/configStore';
import { createEnemyFromConfig } from '../enemyFactory';
import { fireForEnemy } from '../enemyFire';
import {
  BULLET_ACCELERATE_ID,
  BULLET_CONSTANT_ID,
} from '../../scenes/core/bulletMovement';
import { advanceWrappingBullets } from '../../scenes/core/bulletLifecycle';
import {
  COORDINATED_STAGGER_FAN_RAD,
  COORDINATED_STAGGER_MS,
  RADIAL_RING_ROTATION_STEP_RAD,
  type EnemyWeaponBullet,
} from '../enemyWeapons';

class VarietyHarnessScene extends Phaser.Scene {
  constructor() {
    super('EnemyVarietyPassHarness');
  }
}

const ENTITY_X = 240;
const ENTITY_Y = 200;
const NOW = 1_000_000;

describe('existing-weapon variety pass (AH-0MXCCKK16008EMUC)', () => {
  let booted: BootedGame | null = null;

  beforeEach(() => {
    resetConfigStore();
  });

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    resetConfigStore();
  });

  async function makeScene(): Promise<Phaser.Scene> {
    booted = await bootScene([VarietyHarnessScene]);
    return booted.scene;
  }

  it('Scout fires an accelerating aimed pellet (bounded speed ramp)', async () => {
    const scene = await makeScene();
    const scout = createEnemyFromConfig(
      scene,
      {
        ...DEFAULT_ENEMY_CONFIGS.scout,
        key: 'scout',
        fireInterval: 1000,
        shotProbability: 1,
        bulletSpeed: 90,
        bulletLifetime: 1.4,
      },
      ENTITY_X,
      ENTITY_Y,
      { row: 0, col: 0 },
      () => 0,
    ) as unknown as {
      shootEnabled: boolean;
      setAimTarget(x: number, y: number): void;
    };
    scout.shootEnabled = true;
    scout.setAimTarget(ENTITY_X, ENTITY_Y - 100);

    expect(fireForEnemy(scout, 'scout', NOW)).toHaveLength(0);
    const [pellet] = fireForEnemy<EnemyWeaponBullet>(scout, 'scout', NOW + 600);
    expect(pellet).toBeDefined();
    expect(pellet.movement?.componentId).toBe(BULLET_ACCELERATE_ID);
    expect(pellet.vx).toBeCloseTo(0, 6);
    expect(pellet.vy).toBeCloseTo(-90, 6);

    // The shared lifecycle advances the accelerate component: the shot speeds
    // up along its launch heading and never exceeds its bounded ceiling.
    const live = [pellet];
    const startSpeed = Math.hypot(pellet.vx, pellet.vy);
    for (let i = 0; i < 45; i++) {
      advanceWrappingBullets(live, 1 / 60);
    }
    const speed = pellet.movement?.state['speed'] as number;
    expect(speed).toBeGreaterThan(startSpeed);
    expect(speed).toBeLessThanOrEqual(170 + 1e-6);
    expect(pellet.graphics.x).toBeCloseTo(ENTITY_X, 3);
    expect(pellet.graphics.y).toBeLessThan(ENTITY_Y);
  });

  it('the march block keeps the historical straight aimed shot', async () => {
    const scene = await makeScene();
    const march = createEnemyFromConfig(
      scene,
      {
        ...DEFAULT_ENEMY_CONFIGS.march,
        key: 'march',
        fireInterval: 1,
        shotProbability: 1,
      },
      ENTITY_X,
      ENTITY_Y,
      { row: 0, col: 0 },
      () => 0,
    ) as unknown as {
      shootEnabled: boolean;
      setAimTarget(x: number, y: number): void;
    };
    march.shootEnabled = true;
    march.setAimTarget(ENTITY_X, ENTITY_Y - 100);

    expect(fireForEnemy(march, 'march', NOW)).toHaveLength(0);
    const [pellet] = fireForEnemy<EnemyWeaponBullet>(march, 'march', NOW + 600);
    expect(pellet.movement?.componentId).toBe(BULLET_CONSTANT_ID);
  });

  it('Looper stays on the historical straight aimed shot (does not inherit the Scout accelerate default)', async () => {
    const scene = await makeScene();
    const looper = createEnemyFromConfig(
      scene,
      {
        ...DEFAULT_ENEMY_CONFIGS.looper,
        key: 'looper',
        fireInterval: 1,
        shotProbability: 1,
      },
      ENTITY_X,
      ENTITY_Y,
      { row: 0, col: 0 },
      () => 0,
    ) as unknown as {
      shootEnabled: boolean;
      setAimTarget(x: number, y: number): void;
    };
    looper.shootEnabled = true;
    looper.setAimTarget(ENTITY_X, ENTITY_Y - 100);

    expect(fireForEnemy(looper, 'looper', NOW)).toHaveLength(0);
    const [pellet] = fireForEnemy<EnemyWeaponBullet>(
      looper,
      'looper',
      NOW + 600,
    );
    expect(pellet.movement?.componentId).toBe(BULLET_CONSTANT_ID);
  });

  it('Tank radial volleys rotate the ring phase on the shared spiral step', async () => {
    const scene = await makeScene();
    const tank = createEnemyFromConfig(
      scene,
      {
        ...DEFAULT_ENEMY_CONFIGS.tank,
        key: 'tank',
        fireInterval: 1000,
        shotProbability: 1,
        burstCount: 6,
        bulletSpeed: 75,
      },
      ENTITY_X,
      ENTITY_Y,
      { row: 0, col: 0 },
      () => 0,
    ) as unknown as { shootEnabled: boolean };
    tank.shootEnabled = true;

    const first = fireForEnemy<EnemyWeaponBullet>(tank, 'tank', NOW);
    const second = fireForEnemy<EnemyWeaponBullet>(tank, 'tank', NOW + 1000);
    const third = fireForEnemy<EnemyWeaponBullet>(tank, 'tank', NOW + 2000);

    expect(first).toHaveLength(6);
    expect(second).toHaveLength(6);
    expect(third).toHaveLength(6);
    // First volley keeps the historical phase 0 (angle 0 on shell 0).
    expect(first[0].vx).toBeCloseTo(75, 6);
    expect(first[0].vy).toBeCloseTo(0, 6);

    // Each later volley shifts every spoke by one spiral step.
    const angleDiff = (a: number, b: number): number =>
      Math.atan2(Math.sin(a - b), Math.cos(a - b));
    for (let i = 0; i < 6; i++) {
      const base = Math.PI * 2 * i / 6;
      expect(
        Math.abs(
          angleDiff(
            Math.atan2(second[i].vy, second[i].vx),
            base + RADIAL_RING_ROTATION_STEP_RAD,
          ),
        ),
      ).toBeLessThan(1e-6);
      expect(
        Math.abs(
          angleDiff(
            Math.atan2(third[i].vy, third[i].vx),
            base + 2 * RADIAL_RING_ROTATION_STEP_RAD,
          ),
        ),
      ).toBeLessThan(1e-6);
      // Speed and count are unchanged (the change is timing/phase only).
      expect(Math.hypot(second[i].vx, second[i].vy)).toBeCloseTo(75, 6);
    }
  });

  it('Swarm fires a staggered, fanned coordinated burst with one roll per volley', async () => {
    const scene = await makeScene();
    let rngCalls = 0;
    const rng = () => {
      rngCalls += 1;
      return 0.5; // forced success + zero base spread
    };
    const swarm = createEnemyFromConfig(
      scene,
      {
        ...DEFAULT_ENEMY_CONFIGS.swarm,
        key: 'swarm',
        fireInterval: 1500,
        burstCount: 3,
        shotProbability: 1,
        bulletSpeed: 90,
      },
      ENTITY_X,
      ENTITY_Y,
      { row: 0, col: 0 },
      rng,
    ) as unknown as {
      shootEnabled: boolean;
      setAimTarget(x: number, y: number): void;
    };
    swarm.shootEnabled = true;
    swarm.setAimTarget(ENTITY_X, ENTITY_Y - 100); // straight up
    rngCalls = 0;

    const t0 = NOW;
    const first = fireForEnemy<EnemyWeaponBullet>(swarm, 'swarm', t0);
    expect(first).toHaveLength(1);
    // One probability roll + one spread draw per volley.
    expect(rngCalls).toBe(2);

    // The next fleck is not due before the stagger gap.
    expect(
      fireForEnemy(swarm, 'swarm', t0 + COORDINATED_STAGGER_MS - 1),
    ).toHaveLength(0);
    const second = fireForEnemy<EnemyWeaponBullet>(
      swarm,
      'swarm',
      t0 + COORDINATED_STAGGER_MS,
    );
    expect(second).toHaveLength(1);
    expect(rngCalls).toBe(2); // no new roll mid-burst
    const third = fireForEnemy<EnemyWeaponBullet>(
      swarm,
      'swarm',
      t0 + 2 * COORDINATED_STAGGER_MS,
    );
    expect(third).toHaveLength(1);
    expect(rngCalls).toBe(2);

    // Three flecks fanned evenly across the documented stagger fan.
    const base = -Math.PI / 2;
    expect(Math.atan2(first[0].vy, first[0].vx)).toBeCloseTo(
      base - COORDINATED_STAGGER_FAN_RAD / 2,
      6,
    );
    expect(Math.atan2(second[0].vy, second[0].vx)).toBeCloseTo(base, 6);
    expect(Math.atan2(third[0].vy, third[0].vx)).toBeCloseTo(
      base + COORDINATED_STAGGER_FAN_RAD / 2,
      6,
    );

    // After the burst is spent, the next volley waits for fireInterval.
    expect(
      fireForEnemy(swarm, 'swarm', t0 + 2 * COORDINATED_STAGGER_MS + 1),
    ).toHaveLength(0);
    expect(fireForEnemy(swarm, 'swarm', t0 + 1500)).toHaveLength(1);
    expect(rngCalls).toBe(4);
  });

  it('Swarm rolls the shot probability once per volley (failure produces no burst)', async () => {
    const scene = await makeScene();
    const swarm = createEnemyFromConfig(
      scene,
      {
        ...DEFAULT_ENEMY_CONFIGS.swarm,
        key: 'swarm',
        fireInterval: 1500,
        burstCount: 3,
        shotProbability: 0.15,
      },
      ENTITY_X,
      ENTITY_Y,
      { row: 0, col: 0 },
      () => 0.9, // forced failure
    ) as unknown as { shootEnabled: boolean };
    swarm.shootEnabled = true;
    expect(fireForEnemy(swarm, 'swarm', NOW)).toHaveLength(0);
    expect(fireForEnemy(swarm, 'swarm', NOW + COORDINATED_STAGGER_MS)).toHaveLength(0);
    expect(fireForEnemy(swarm, 'swarm', NOW + 2 * COORDINATED_STAGGER_MS)).toHaveLength(0);
  });

  it('caps the coordinated burst to the documented hard cap', async () => {
    const scene = await makeScene();
    const swarm = createEnemyFromConfig(
      scene,
      {
        ...DEFAULT_ENEMY_CONFIGS.swarm,
        key: 'swarm',
        fireInterval: 5000,
        burstCount: 99,
        shotProbability: 1,
      },
      ENTITY_X,
      ENTITY_Y,
      { row: 0, col: 0 },
      () => 0.5,
    ) as unknown as { shootEnabled: boolean; setAimTarget(x: number, y: number): void };
    swarm.shootEnabled = true;
    swarm.setAimTarget(ENTITY_X, ENTITY_Y - 100);

    let fired = 0;
    for (let i = 0; i < 10; i++) {
      if (
        fireForEnemy(swarm, 'swarm', NOW + i * COORDINATED_STAGGER_MS).length > 0
      ) {
        fired += 1;
      }
    }
    expect(fired).toBe(5);
  });
});
