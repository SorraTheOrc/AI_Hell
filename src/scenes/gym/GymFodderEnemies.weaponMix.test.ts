/**
 * Gym weapon-mix selector & parity record (AH-0MXCCKLDJ005BXJE).
 *
 * The fodder gym's in-panel weapon selector exposes every registered enemy
 * weapon (`src/entities/enemyWeapons.ts`) so a designer can assign any weapon
 * to any archetype at runtime. The choice is a **session-only harness
 * override**: it re-arms the active archetype through the same shared
 * `fireForEnemy` dispatcher the game runs, and is never persisted to the CSV
 * config.
 *
 * These tests cover selector options (resolved directly from the shared
 * registry), the override lifecycle (set → re-arm → clear; survives an
 * archetype or elite switch; CSV untouched) and gym↔game weapon parity.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Phaser from 'phaser';

import { DEFAULT_ENEMY_CONFIGS } from '../../core/enemyConfig';
import type { EnemyConfig } from '../../core/configTypes';
import {
  loadEnemyConfig,
  resetConfigStore,
  saveEnemyConfig,
  seedConfigStore,
} from '../../core/configStore';
import { bootScene, advanceGame, type BootedGame } from '../../test/gameHarness';
import {
  ENEMY_WEAPON_IDS,
  ENEMY_WEAPON_REGISTRY,
  effectiveEnemyWeaponId,
  resolveEnemyWeapon,
} from '../../entities/enemyWeapons';
import { fireForEnemy, resolveEnemyFireWeapon } from '../../entities/enemyFire';
import { createEnemyFromConfig } from '../../entities/enemyFactory';
import { resolveEnemyBulletVisual } from '../../utils/bulletVisuals';
import { bulletTextureKey } from '../../utils/bulletTextures';
import { createSeededRng } from '../../core/rng';
import {
  ENEMY_ELITE_SELECT_ID,
  ENEMY_SELECT_ID,
  ENEMY_WEAPON_SELECT_ID,
  GYM_ELITE_NONE,
  GYM_FODDER_ENEMIES_CENTIPEDE_KEY,
  GYM_FODDER_ENEMIES_DEFAULT_KEY,
  GymFodderEnemies,
} from './GymFodderEnemies';

// Simulate the dev-server CSV plugin: writes update the in-memory registry.
vi.mock('../../core/configStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../core/configStore')>();
  return {
    ...actual,
    saveEnemyConfig: vi.fn(
      async (config: Parameters<typeof actual.saveEnemyConfig>[0]) => {
        const rest = actual
          .loadAllEnemyConfigs()
          .filter((c) => c.key !== config.key);
        actual.seedConfigStore([...rest, config]);
        return { ok: true };
      },
    ),
  };
});

class Harness extends Phaser.Scene {
  constructor() {
    super('WeaponMixHarness');
  }
}

/** Projection of a fired bullet used to compare gym and game fire results. */
interface BulletProbe {
  vx: number;
  vy: number;
  lifetime: number;
  color: number;
  textureKey: string;
  behaviourKind: string | null;
  hasBeamHazard: boolean;
}

function probeBullets(bullets: readonly unknown[]): BulletProbe[] {
  return bullets.map((rawBullet) => {
    const bullet = rawBullet as {
      vx: number;
      vy: number;
      lifetime: number;
      color?: number;
      graphics?: { texture?: { key?: string } };
      behaviour?: { kind?: string };
      beamHazard?: unknown;
    };
    return {
      vx: bullet.vx,
      vy: bullet.vy,
      lifetime: bullet.lifetime,
      color: bullet.color ?? 0,
      textureKey: bullet.graphics?.texture?.key ?? '',
      behaviourKind: bullet.behaviour?.kind ?? null,
      hasBeamHazard: bullet.beamHazard !== undefined,
    };
  });
}

/**
 * Expires any telegraphed beam hazards in `bullets` so the next probe in the
 * same arena starts against an empty beam registry (the shared laser
 * concurrency cap counts charging/live beams per scene).
 */
function expireBeamHazards(bullets: readonly unknown[]): void {
  for (const rawBullet of bullets) {
    const hazard = (
      rawBullet as { beamHazard?: { step(dt: number): void } }
    ).beamHazard;
    hazard?.step(60);
  }
}

describe('GymFodderEnemies — weapon-mix selector (AH-0MXCCKLDJ005BXJE)', () => {
  let booted: BootedGame | null = null;

  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    resetConfigStore();
    seedConfigStore(Object.values(DEFAULT_ENEMY_CONFIGS));
  });

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    localStorage.clear();
    resetConfigStore();
    document.getElementById('enemy-gym-panel')?.remove();
    document.getElementById('gym-config-panel')?.remove();
  });

  async function bootWithKey(enemyKey?: string): Promise<GymFodderEnemies> {
    const key = enemyKey ?? GYM_FODDER_ENEMIES_DEFAULT_KEY;
    class Wrapper extends GymFodderEnemies {
      override init(_data?: { enemyKey?: string }): void {
        super.init({ enemyKey: key });
      }
    }
    Object.defineProperty(Wrapper, 'name', { value: `WeaponMixWrapper_${key}` });
    booted = await bootScene([Wrapper as unknown as typeof Phaser.Scene]);
    const scene = booted.scene as unknown as GymFodderEnemies;
    scene.finishSpawnAnimations();
    return scene;
  }

  function weaponSelect(): HTMLSelectElement {
    const select = document.getElementById(ENEMY_WEAPON_SELECT_ID);
    expect(select, 'weapon selector missing').not.toBeNull();
    return select as HTMLSelectElement;
  }

  function selectWeapon(weaponId: string): void {
    const select = weaponSelect();
    select.value = weaponId;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }

  // ── Selector options and registry resolution ────────────────────

  it('AC — renders exactly one weapon <select> listing every registered weapon id, configured weapon preselected', async () => {
    const scene = await bootWithKey('scout');
    const panel = document.getElementById('enemy-gym-panel')!;
    expect(panel.querySelectorAll(`#${ENEMY_WEAPON_SELECT_ID}`)).toHaveLength(1);

    const select = weaponSelect();
    const optionIds = Array.from(select.options).map((o) => o.value);
    // Options are the shared registry's registered ids — no gym-local table.
    expect(optionIds).toEqual(Object.keys(ENEMY_WEAPON_REGISTRY));
    expect([...optionIds].sort()).toEqual([...ENEMY_WEAPON_IDS].sort());

    // The active archetype's configured weapon is preselected.
    const configured = effectiveEnemyWeaponId(loadEnemyConfig('scout'));
    expect(select.value).toBe(configured);
    expect(scene.activeWeaponId).toBe(configured);
    expect(scene.weaponOverride).toBeNull();
  });

  it('AC — every selector option resolves the shared enemyWeapons registry directly', async () => {
    await bootWithKey('scout');
    const select = weaponSelect();
    for (const option of Array.from(select.options)) {
      const definition = resolveEnemyWeapon(option.value);
      expect(definition.id, option.value).toBe(option.value);
      // Identity — the same registry object the game dispatches, never a copy.
      expect(definition, option.value).toBe(ENEMY_WEAPON_REGISTRY[option.value]);
    }
  });

  it('AC — the selector preselects each archetype’s own configured weapon id', async () => {
    for (const key of ['diver', 'tank', 'phaser', 'swarm'] as const) {
      const scene = await bootWithKey(key);
      const configured = effectiveEnemyWeaponId(loadEnemyConfig(key));
      expect(weaponSelect().value, key).toBe(configured);
      expect(scene.activeWeaponId, key).toBe(configured);
      booted?.game.destroy(true);
      booted = null;
      document.getElementById('enemy-gym-panel')?.remove();
    }
  });

  // ── Override lifecycle ──────────────────────────────────────────

  it('AC — selecting a weapon re-arms the archetype for the session without persisting to the CSV', async () => {
    const scene = await bootWithKey('scout');
    const before = [...scene.formationEntities];

    selectWeapon('laser');

    expect(scene.weaponOverride).toBe('laser');
    expect(scene.activeWeaponId).toBe('laser');
    expect(weaponSelect().value).toBe('laser');
    // Re-armed: the formation was rebuilt fresh through the shared respawn seam.
    expect(scene.formationEntities.length).toBeGreaterThan(0);
    for (const entity of scene.formationEntities) {
      expect(before).not.toContain(entity);
    }
    // Never persisted: the CSV row still resolves its authored weapon and the
    // save flow was never invoked.
    expect(loadEnemyConfig('scout').weaponId).toBe('aimed');
    expect(effectiveEnemyWeaponId(loadEnemyConfig('scout'))).toBe('aimed');
    expect(saveEnemyConfig).not.toHaveBeenCalled();
  });

  it('AC — choosing the archetype’s own configured weapon clears the override', async () => {
    const scene = await bootWithKey('scout');
    selectWeapon('laser');
    expect(scene.weaponOverride).toBe('laser');

    selectWeapon('aimed');
    expect(scene.weaponOverride).toBeNull();
    expect(scene.activeWeaponId).toBe('aimed');
    expect(weaponSelect().value).toBe('aimed');
  });

  it('AC — the session override survives an elite scenario change', async () => {
    const scene = await bootWithKey('scout');
    selectWeapon('spread');
    expect(scene.activeWeaponId).toBe('spread');

    const eliteSelect = document.getElementById(
      ENEMY_ELITE_SELECT_ID,
    ) as HTMLSelectElement;
    eliteSelect.value = 'volatile';
    eliteSelect.dispatchEvent(new Event('change', { bubbles: true }));

    expect(scene.eliteBehaviour).toBe('volatile');
    expect(scene.weaponOverride).toBe('spread');
    expect(scene.activeWeaponId).toBe('spread');
    expect(weaponSelect().value).toBe('spread');
  });

  it('AC — the session override survives an archetype switch (mix any weapon with any archetype)', async () => {
    const scene = await bootWithKey('scout');
    selectWeapon('seeker');
    expect(scene.weaponOverride).toBe('seeker');

    const enemySelect = document.getElementById(ENEMY_SELECT_ID) as HTMLSelectElement;
    enemySelect.value = 'tank';
    enemySelect.dispatchEvent(new Event('change', { bubbles: true }));

    expect(scene.activeEnemyKey).toBe('tank');
    expect(scene.weaponOverride).toBe('seeker');
    expect(scene.activeWeaponId).toBe('seeker');
    expect(weaponSelect().value).toBe('seeker');
    // The selected archetype's own CSV row stays untouched.
    expect(loadEnemyConfig('tank').weaponId).toBe('radial');
  });

  it('AC — the Centipede chain (no CSV config body, segments never fire) keeps the neutral weapon', async () => {
    const scene = await bootWithKey(GYM_FODDER_ENEMIES_CENTIPEDE_KEY);
    expect(weaponSelect().value).toBe('none');
    expect(scene.weaponOverride).toBeNull();
    expect(scene.activeWeaponId).toBe('none');
  });

  it('AC — the override is cleared by an elite reset only when the configured weapon is re-selected', async () => {
    // Guard against accidentally persisting a stale override across a clean
    // elite scenario reset: the scenario change preserves the mix, and only an
    // explicit return to the configured weapon clears it.
    const scene = await bootWithKey('scout');
    selectWeapon('minefield');
    const eliteSelect = document.getElementById(
      ENEMY_ELITE_SELECT_ID,
    ) as HTMLSelectElement;
    eliteSelect.value = GYM_ELITE_NONE;
    eliteSelect.dispatchEvent(new Event('change', { bubbles: true }));
    expect(scene.weaponOverride).toBe('minefield');
    selectWeapon(effectiveEnemyWeaponId(loadEnemyConfig('scout')));
    expect(scene.weaponOverride).toBeNull();
  });

  // ── Shared firing path & gym↔game parity ────────────────────────

  it('AC — the gym override and the game config resolve the same shared weapon definition', async () => {
    const gameConfigs = ENEMY_WEAPON_IDS.map((weaponId) => ({
      ...DEFAULT_ENEMY_CONFIGS.scout,
      key: `parity-${weaponId}`,
      weaponId,
    }));
    seedConfigStore([...Object.values(DEFAULT_ENEMY_CONFIGS), ...gameConfigs]);

    for (const weaponId of ENEMY_WEAPON_IDS) {
      const gameDefinition = resolveEnemyFireWeapon(`parity-${weaponId}`);
      const gymDefinition = resolveEnemyFireWeapon(
        GYM_FODDER_ENEMIES_DEFAULT_KEY,
        weaponId,
      );
      // Game path (CSV `weaponId`) and gym path (selector override) resolve the
      // identical shared definition object.
      expect(gymDefinition, weaponId).toBe(gameDefinition);
      const expected = ENEMY_WEAPON_REGISTRY[weaponId].implemented
        ? ENEMY_WEAPON_REGISTRY[weaponId]
        : ENEMY_WEAPON_REGISTRY.aimed;
      expect(gymDefinition, weaponId).toBe(expected);
    }
  });

  it('AC — every registered weapon fires identically through the gym override and the game config', async () => {
    const baseScout: EnemyConfig = {
      ...DEFAULT_ENEMY_CONFIGS.scout,
      key: GYM_FODDER_ENEMIES_DEFAULT_KEY,
      fireInterval: 1,
      shotProbability: 1,
      burstCount: 3,
    };
    const otherConfigs = Object.values(DEFAULT_ENEMY_CONFIGS).filter(
      (c) => c.key !== 'scout',
    );
    booted = await bootScene([Harness]);
    const scene = booted.scene;

    const spawn = (cfg: EnemyConfig) =>
      createEnemyFromConfig(
        scene,
        cfg,
        100,
        100,
        { row: 0, col: 0 },
        createSeededRng(31),
      ) as unknown as { shootEnabled: boolean };

    for (const weaponId of ENEMY_WEAPON_IDS) {
      // Game path: the archetype's CSV `weaponId` is the registered weapon.
      seedConfigStore([
        ...otherConfigs,
        { ...baseScout, weaponId },
      ]);
      const configWithWeapon: EnemyConfig = { ...baseScout, weaponId };
      const gameEntity = spawn(configWithWeapon);
      // Gym path: the selector's session override supplies the registered
      // weapon for the same archetype/entity — the CSV row is not consulted
      // for the override.
      const gymEntity = spawn(configWithWeapon);
      gameEntity.shootEnabled = true;
      gymEntity.shootEnabled = true;

      const gameBullets: BulletProbe[] = [];
      const gymBullets: BulletProbe[] = [];
      // Two probes cover the telegraphed weapons (tell starts at 1 000 ms and
      // completes by 2 000 ms) as well as the tell-free ones.
      for (const now of [1_000, 2_000]) {
        const rawGame = fireForEnemy(
          gameEntity,
          GYM_FODDER_ENEMIES_DEFAULT_KEY,
          now,
        );
        gameBullets.push(...probeBullets(rawGame));
        expireBeamHazards(rawGame);
        const rawGym = fireForEnemy(
          gymEntity,
          GYM_FODDER_ENEMIES_DEFAULT_KEY,
          now,
          weaponId,
        );
        gymBullets.push(...probeBullets(rawGym));
        expireBeamHazards(rawGym);
      }
      expect(gymBullets, weaponId).toEqual(gameBullets);
    }
  });

  it('AC — the panel-selected weapon is what the gym’s live entities fire', async () => {
    const scoutConfig: EnemyConfig = {
      ...DEFAULT_ENEMY_CONFIGS.scout,
      key: 'scout',
      fireInterval: 1,
      shotProbability: 1,
      burstCount: 4,
      bulletSize: 4,
    };
    seedConfigStore([
      ...Object.values(DEFAULT_ENEMY_CONFIGS).filter((c) => c.key !== 'scout'),
      scoutConfig,
    ]);
    const scene = await bootWithKey('scout');

    selectWeapon('spread');
    scene.finishSpawnAnimations();
    scene.toggleShooting();

    await advanceGame(booted!.game, 500);

    const fired = scene.activeBullets;
    expect(fired.length).toBeGreaterThan(0);

    // Every live bullet carries the shared `spread` weapon's visual identity —
    // the panel override reaches the scene's dispatched fire, never a gym-local
    // construction.
    const visual = resolveEnemyBulletVisual(
      resolveEnemyWeapon('spread').visual as Parameters<
        typeof resolveEnemyBulletVisual
      >[0],
    );
    const expectedKey = bulletTextureKey({
      shape: visual.shape,
      color: scoutConfig.bulletColor,
      radius: scoutConfig.bulletSize,
      length: visual.length,
      rimColor: visual.rimColor,
      thickness: visual.thickness,
      alpha: visual.alpha,
      tail: visual.tail,
      flame: undefined,
    });
    for (const bullet of fired) {
      expect((bullet as unknown as { graphics: { texture: { key: string } } }).graphics.texture.key).toBe(
        expectedKey,
      );
    }
  });
});
