/**
 * Pluggable enemy-weapon layer — data-driven `weaponId` dispatch tests
 * (AH-0MXCCKGLV000DE22, parent AH-0MXBYUK0W004CJVD AC1).
 *
 * The shared dispatcher resolves an archetype's configured weapon id, so a
 * designer can assign a registered weapon to an archetype by editing one CSV
 * row: the archetype's own legacy fire method is bypassed and the assigned
 * weapon runs through the shared firing engine using the entity's weapon
 * host. Registered-but-not-yet-implemented net-new ids fall back safely to
 * the aimed weapon, and custom/unknown keys keep the aimed fallback.
 */

import { afterEach, describe, expect, it } from 'vitest';
import Phaser from 'phaser';

import { bootScene, type BootedGame } from '../../test/gameHarness';
import { DEFAULT_ENEMY_CONFIGS } from '../../core/enemyConfig';
import { resetConfigStore, seedConfigStore } from '../../core/configStore';
import { createEnemyFromConfig } from '../enemyFactory';
import { fireForEnemy } from '../enemyFire';
import { DEFAULT_ENEMY_WEAPON_ID } from '../enemyWeapons';

class LayerHarness extends Phaser.Scene {
  constructor() {
    super('EnemyWeaponLayerHarness');
  }
}

const ENTITY_X = 240;
const ENTITY_Y = 200;
const NOW = 1_000_000;
const TELL_MS = 600;

interface FiringEntity {
  shootEnabled: boolean;
  setAimTarget?(x: number, y: number): void;
}

describe('enemy-weapon layer — data-driven weaponId dispatch', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    resetConfigStore();
  });

  async function makeScene(): Promise<Phaser.Scene> {
    booted = await bootScene([LayerHarness]);
    return booted.scene;
  }

  /** A Diver entity whose configured weapon is overridden via the registry. */
  function diverWithWeapon(
    scene: Phaser.Scene,
    weaponId: string,
  ): FiringEntity {
    const config = {
      ...DEFAULT_ENEMY_CONFIGS.diver,
      weaponId,
      fireInterval: 1,
      shotProbability: 1,
      bulletSpeed: 100,
      bulletLifetime: 1.5,
    };
    seedConfigStore([config as never]);
    return createEnemyFromConfig(
      scene,
      config,
      ENTITY_X,
      ENTITY_Y,
      { row: 0, col: 0 },
      () => 0,
    ) as unknown as FiringEntity;
  }

  it('runs an explicitly assigned weapon that the archetype has no legacy method for', async () => {
    const scene = await makeScene();
    // The Diver archetype's default is `spread`; assign the aimed weapon via
    // config instead. The Diver has no `tryFireAimedBullet`, so this proves
    // the dispatcher fires through the shared layer with the entity host.
    const diver = diverWithWeapon(scene, 'aimed');
    diver.shootEnabled = true;
    diver.setAimTarget!(ENTITY_X, ENTITY_Y - 100); // straight up

    // Aimed weapon telegraphs first (two-phase tell), then fires.
    expect(fireForEnemy(diver, 'diver', NOW)).toHaveLength(0);
    const bullets = fireForEnemy<{ vx: number; vy: number }>(
      diver,
      'diver',
      NOW + TELL_MS,
    );

    expect(bullets).toHaveLength(1);
    expect(bullets[0].vx).toBeCloseTo(0, 6);
    expect(bullets[0].vy).toBeCloseTo(-100, 6);
  });

  it('assigns a registered weapon with its own geometry (spread on a Scout)', async () => {
    const scene = await makeScene();
    const config = {
      ...DEFAULT_ENEMY_CONFIGS.scout,
      key: 'scout',
      weaponId: 'spread',
      burstCount: 4,
      fireInterval: 1,
      shotProbability: 1,
      bulletSpeed: 110,
      bulletLifetime: 1.5,
    };
    seedConfigStore([config as never]);
    const scout = createEnemyFromConfig(
      scene,
      config,
      ENTITY_X,
      ENTITY_Y,
      { row: 0, col: 0 },
      () => 0,
    ) as unknown as FiringEntity;
    scout.shootEnabled = true;

    const bullets = fireForEnemy<{ vx: number; vy: number }>(
      scout,
      'scout',
      NOW,
    );

    expect(bullets).toHaveLength(4);
    for (const bullet of bullets) {
      expect(Math.hypot(bullet.vx, bullet.vy)).toBeCloseTo(110, 6);
    }
  });

  it('falls back safely to the aimed weapon for a registered-but-unimplemented weapon', async () => {
    const scene = await makeScene();
    // `laser` is still a planned slice; `minefield` (AH-0MXCCKHYY004C4PR)
    // and `seeker` (AH-0MXCCKIO3004O9HA) shipped and are exercised by their
    // own suites.
    const diver = diverWithWeapon(scene, 'laser');
    diver.shootEnabled = true;
    diver.setAimTarget!(ENTITY_X, ENTITY_Y - 100);

    expect(fireForEnemy(diver, 'diver', NOW)).toHaveLength(0);
    const bullets = fireForEnemy<{ vx: number; vy: number }>(
      diver,
      'diver',
      NOW + TELL_MS,
    );
    expect(bullets).toHaveLength(1);
    expect(bullets[0].vy).toBeCloseTo(-100, 6);
  });

  it('keeps the aimed fallback for a custom/unknown archetype key', async () => {
    const scene = await makeScene();
    const scout = createEnemyFromConfig(
      scene,
      {
        ...DEFAULT_ENEMY_CONFIGS.scout,
        fireInterval: 1,
        shotProbability: 1,
        bulletSpeed: 100,
      },
      ENTITY_X,
      ENTITY_Y,
      { row: 0, col: 0 },
      () => 0,
    ) as unknown as FiringEntity;
    scout.shootEnabled = true;
    scout.setAimTarget!(ENTITY_X, ENTITY_Y - 100);

    expect(DEFAULT_ENEMY_WEAPON_ID).toBe('aimed');
    expect(fireForEnemy(scout, 'brand-new-save-as-key', NOW)).toHaveLength(0);
    const bullets = fireForEnemy<{ vx: number; vy: number }>(
      scout,
      'brand-new-save-as-key',
      NOW + TELL_MS,
    );
    expect(bullets).toHaveLength(1);
    expect(bullets[0].vy).toBeCloseTo(-100, 6);
  });
});
