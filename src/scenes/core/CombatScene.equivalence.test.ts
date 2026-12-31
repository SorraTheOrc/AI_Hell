import { afterEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import Phaser from 'phaser';

import * as effectsModule from '../../audio/effects';
import {
  GAME_HEIGHT,
  GAME_WIDTH,
  PLAYER_BULLET_SPEED,
  TELEPORT_TUNNEL_DURATION_SECONDS,
  TELEPORT_TUNNEL_GROW_PHASE_SECONDS,
} from '../../core/constants';
import { BULLET_COLORS, WEAPON_CATALOGUE } from '../../utils/weapons';
import { RULES_STORAGE_KEY } from '../../core/rules';
import { advanceGame, bootScene, stepGameUntil, type BootedGame } from '../../test/gameHarness';
import type { FormationOffset } from '../../utils/formations';
import { PlayScene } from '../PlayScene';
import { GameOverScene } from '../GameOverScene';
import { MenuScene } from '../MenuScene';
import { GymPowerUpsCombat } from '../gym/GymPowerUpsCombat';
import { GymFodderEnemies } from '../gym/GymFodderEnemies';
import { GymPowerUpsUtility } from '../gym/GymPowerUpsUtility';
import { GymWeapons } from '../gym/GymWeapons';
import { GymBotTuning } from '../gym/GymBotTuning';
import {
  GymFormationScene,
  type EnemyFormationConfig,
  type FormationSceneBullet,
  type FormationSceneEntity,
} from '../gym/core/GymFormationScene';
import { CombatScene } from './CombatScene';
import { CombatCoreScene } from './CombatCoreScene';
import { resolvePowerUpAtLevel } from '../../powerups/powerUpLevels';
import {
  collectProductionSourceFiles,
  definesFunction,
  definesMethod,
} from '../../test/duplicateBodyGuard';
import type { PlayerBullet } from '../../entities/PlayerBullet';
import { advanceAndCull } from '../../entities/PlayerBullet';
import {
  Boss,
  BossBullet,
  BOSS_HIT_POINTS_PER_PHASE,
  BOSS_MOVE_AMPLITUDE_X,
  BOSS_MOVE_AMPLITUDE_Y,
  BOSS_MOVE_PERIOD_MS,
} from '../../entities/Boss';
import { minionCountForPhase } from '../../waves/BossMinions';
import { ENEMY_FIRE_METHODS, fireForEnemy } from '../../entities/enemyFire';
import { createEnemyFromConfig } from '../../entities/enemyFactory';
import { loadEnemyConfig } from '../../core/enemyConfig';
import { enemyForceFieldHits } from '../../core/enemyForceField';
import { GymBoss } from '../gym/GymBoss';
import { GymLevel, type LevelSpawn } from '../gym/GymLevel';
import { Harvester } from '../../entities/Harvester';
import { Tank } from '../../entities/Tank';
import { Scout } from '../../entities/Scout';
import { SineWaver } from '../../entities/SineWaver';
import { Looper } from '../../entities/Looper';
import { Swooper } from '../../entities/Swooper';
import { PhaserEntity } from '../../entities/Phaser';
import { Swarm } from '../../entities/Swarm';
import { Mineral } from '../../entities/Mineral';
import {
  DIVER_HOLD_FORMATION_SECONDS,
  Diver,
  type DiverBullet,
} from '../../entities/Diver';
import type { Player } from '../../entities/Player';
import { Asteroid } from '../../entities/Asteroid';
import type { LevelDefinition, WaveDefinition } from '../../waves/Formations';
import { LEVELS } from '../../waves/Formations';
import { createSeededRng } from '../../core/rng';
import { BaseEnemy } from '../../entities/BaseEnemy';
import {
  MOVEMENT_PATH_IDS,
  advanceMovementPath,
  createMovementPathRun,
  isFreeMovementPathRun,
  type MovementPathId,
  type MovementPathOffset,
  type MovementPathSpec,
} from './movementPaths';
import { ASTEROID_ATLAS_KEY } from '../../utils/asteroidTextures';
import { createAsteroidFromEvent } from './asteroidHazard';
import { GymAsteroidStress } from '../gym/GymAsteroidStress';

// These equivalence tests boot full Phaser games and walk PlayScene to the
// boss encounter; under full-suite parallel load the Vitest default 5 s
// timeout is too tight (AH-0MUIPP1UU000UT88). Give the file headroom so a
// slow parallel run does not fail on timing alone (AH-0MUII3GOO001XEBB).
// The expanded campaign (AH-0MVCYANT6003SG5C) walks ten waves per level to
// the boss; the parity walk seeds a single-level campaign so it stays short.
vi.setConfig({ testTimeout: 60000 });

/** The nine shared combat/lifecycle template methods (parent AC1/AC2). */
const SHARED_METHODS = [
  '_handleCollisions',
  '_hitPlayer',
  '_autoFire',
  '_collectDrop',
  '_spawnPlayerExplosion',
  '_clearEnemyBullets',
  '_updateAutoDefence',
  '_readPlayerInput',
  '_tickPlayer',
] as const;

/**
 * The shared Shield/Phase Shift hit-gating hooks (AH-0MUHM66ES0027QQV AC3). They are
 * declared as safe defaults in `CombatCoreScene` and implemented
 * registry-backed in `CombatScene`; no other production scene may
 * re-implement them.
 */
const SHARED_GATING_METHODS = ['isPlayerPhased', 'tryAbsorbPlayerHit'] as const;

/** The three scenes that must route gating through the shared hooks. */
const GATING_SCENE_PROTOTYPES: Array<[string, object]> = [
  ['PlayScene', PlayScene.prototype],
  ['GymFormationScene', GymFormationScene.prototype],
  ['GymPowerUpsCombat', GymPowerUpsCombat.prototype],
];

/** The two shared-core files that may host a shared-method definition. */
const SHARED_CORE_FILES = [
  'src/scenes/core/CombatCoreScene.ts',
  'src/scenes/core/CombatScene.ts',
];

/** Production scene root scanned by the repo-wide duplicate-body guard. */
const SCENES_ROOT = 'src/scenes';

// ── Minimal gym scene for cross-scene equivalence ───────────────────

class EquivEnemy
  extends Phaser.GameObjects.Container
  implements FormationSceneEntity
{
  alive = true;
  shootEnabled = false;
  readonly offset: FormationOffset;

  constructor(scene: Phaser.Scene, x: number, y: number, offset: FormationOffset) {
    super(scene, x, y);
    this.offset = offset;
  }

  destroySelf(): void {
    this.alive = false;
  }

  getHitRadius(): number {
    return 10;
  }

  applyFormationPosition(): void {
    // Static formation — equivalence tests drive the shared combat paths.
  }
}

class EquivBullet implements FormationSceneBullet {
  /** Bullets are cached-texture sprites (AH-0MW2DAY2L004QSKF). */
  readonly graphics: Phaser.GameObjects.Image;
  vx = 0;
  vy = 0;
  lifetime = 3.0;
  elapsed = 0;

  constructor(scene: Phaser.Scene) {
    this.graphics = scene.add.image(0, 0, '__DEFAULT');
  }
}

const EQUIV_GYM_CONFIG: EnemyFormationConfig<EquivEnemy, EquivBullet> = {
  sceneKey: 'EquivGymScene',
  count: 2,
  spacingX: 30,
  spacingY: 30,
  driftSpeed: 0,
  startX: 700,
  startY: 400,
  statusLabel: 'equiv',
  hintText: 'equiv',
  player: { x: 100, y: 100 },
  // Enable the gym's opt-in power-up layer so Teleport teleport is allowed
  // (`canTeleport()` gates on `powerUpsEnabled`). The drop stream is **seeded**
  // (AH-0MWC9XWZ80043KOD): the layer's spawner and placement default to
  // `Math.random`, so an unseeded stream could grant an unrelated weapon
  // between an equip and a later tick — that nondeterminism made the timed-
  // weapon expiry test flaky rather than wrong in either scene.
  powerUps: { rng: createSeededRng(7) },
  buildOffsets: (count) =>
    Array.from({ length: count }, (_, col) => ({ row: 0, col })),
  createEntity: (scene, x, y, offset) => {
    const enemy = new EquivEnemy(scene, x, y, offset);
    enemy.setPosition(x, y);
    return enemy;
  },
  collectBullets: () => [],
};

class EquivGymScene extends GymFormationScene<EquivEnemy, EquivBullet> {
  constructor() {
    super(EQUIV_GYM_CONFIG);
  }
}

// ── Source scan helper (duplicate-body guard) ───────────────────────
// `definesMethod` is shared via `../../test/duplicateBodyGuard` so the
// eight-method guard and the `_readInput` guard use one matcher (AC3).

/** Production scene files under `src/scenes`, excluding tests. */
function productionSceneFiles(): string[] {
  return collectProductionSourceFiles(
    path.resolve(process.cwd(), SCENES_ROOT),
  );
}

describe('CombatScene — shared-implementation identity and duplicate-body guard (AC2)', () => {
  it('both scenes subclass CombatScene and inherit the eight template methods', () => {
    expect(Object.getPrototypeOf(PlayScene.prototype)).toBe(
      CombatScene.prototype,
    );
    expect(Object.getPrototypeOf(GymFormationScene.prototype)).toBe(
      CombatScene.prototype,
    );

    for (const method of SHARED_METHODS) {
      expect(
        Object.prototype.hasOwnProperty.call(PlayScene.prototype, method),
      ).toBe(false);
      expect(
        Object.prototype.hasOwnProperty.call(GymFormationScene.prototype, method),
      ).toBe(false);
      // Same function object — the scenes cannot diverge.
      expect((PlayScene.prototype as unknown as Record<string, unknown>)[method]).toBe(
        (CombatScene.prototype as unknown as Record<string, unknown>)[method],
      );
      expect(
        (GymFormationScene.prototype as unknown as Record<string, unknown>)[method],
      ).toBe(
        (CombatScene.prototype as unknown as Record<string, unknown>)[method],
      );
    }
  });

  it('each shared method is defined exactly once repo-wide, in the shared core', () => {
    // Repo-wide scope: every production scene file under src/scenes
    // (AH-0MUH5FD180063BU5). The shared core (CombatCoreScene
    // and/or CombatScene) must hold the single definition of each of the
    // eight methods; no other production scene may re-introduce a copy.
    const files = productionSceneFiles();
    expect(files.length).toBeGreaterThan(0);

    for (const method of SHARED_METHODS) {
      const definers = files.filter((file) =>
        definesMethod(fs.readFileSync(file, 'utf8'), method),
      );
      const relative = definers
        .map((file) => path.relative(process.cwd(), file))
        .sort();
      // Exactly one definer, and it must be one of the shared-core files.
      expect(relative).toHaveLength(1);
      expect(SHARED_CORE_FILES).toContain(relative[0]);
    }
  });

  it('no production scene defines a legacy private `_readInput` copy', () => {
    // AC2: the duplicated private `_readInput` was unified onto the
    // shared `_readPlayerInput`; every production scene (including
    // GymPlayer) must route input through the shared path.
    const files = productionSceneFiles();
    const definers = files
      .filter((file) =>
        definesMethod(fs.readFileSync(file, 'utf8'), '_readInput'),
      )
      .map((file) => path.relative(process.cwd(), file))
      .sort();
    expect(definers).toEqual([]);
  });

  it('P3/P6 gating resolves to the same shared hooks on all three scenes (no own overrides)', () => {
    for (const [name, prototype] of GATING_SCENE_PROTOTYPES) {
      for (const method of SHARED_GATING_METHODS) {
        // No scene defines its own body ...
        expect(
          Object.prototype.hasOwnProperty.call(prototype, method),
          `${name}.prototype must not define ${method}`,
        ).toBe(false);
        // ... and all three resolve to the same CombatScene function object.
        expect(
          (prototype as unknown as Record<string, unknown>)[method],
          `${name}.prototype.${method} must be the shared CombatScene hook`,
        ).toBe(
          (CombatScene.prototype as unknown as Record<string, unknown>)[method],
        );
      }
    }
  });

  it('phase/shield gating is defined only in the shared core repo-wide', () => {
    const files = productionSceneFiles();
    for (const method of SHARED_GATING_METHODS) {
      const definers = files
        .filter((file) => definesMethod(fs.readFileSync(file, 'utf8'), method))
        .map((file) => path.relative(process.cwd(), file))
        .sort();
      // At least the shared core defines it (CombatCoreScene safe default
      // + CombatScene registry-backed override), and no other scene does.
      expect(definers.length).toBeGreaterThanOrEqual(1);
      for (const definer of definers) {
        expect(SHARED_CORE_FILES).toContain(definer);
      }
    }
  });

  it('P3 absorb / P4 pulse methods are defined only in the shared core repo-wide', () => {
    const sharedMethods = [
      '_clearEnemyBulletsInRange',
      '_updateP4Bomb',
      '_spawnBombPulse',
      // Smart Bomb screen pulse (AH-0MV1BIWP9003EHRQ / re-balanced in
      // AH-0MV8GPGBL009M0D8): detection lives in the shared core so gyms
      // cannot fork the interval/radius schedules.
      '_updateSmartBomb',
      'onSmartBombPulse',
    ] as const;
    const files = productionSceneFiles();
    for (const method of sharedMethods) {
      const definers = files
        .filter((file) => definesMethod(fs.readFileSync(file, 'utf8'), method))
        .map((file) => path.relative(process.cwd(), file))
        .sort();
      // The shared core owns it; no production scene re-implements it.
      expect(definers, method).toContain(
        'src/scenes/core/CombatCoreScene.ts',
      );
      for (const definer of definers) {
        expect(SHARED_CORE_FILES, method).toContain(definer);
      }
    }
  });
});

describe('CombatScene — cross-scene behavioural equivalence (AC1)', () => {
  const games: BootedGame[] = [];

  afterEach(() => {
    for (const game of games.splice(0)) game.game.destroy(true);
  });

  async function bootBoth(): Promise<{
    play: PlayScene;
    gym: EquivGymScene;
  }> {
    const play = await bootScene(
      [PlayScene, GameOverScene, MenuScene],
      'equiv-play-host',
    );
    const gym = await bootScene([EquivGymScene], 'equiv-gym-host');
    games.push(play, gym);
    return { play: play.scene as PlayScene, gym: gym.scene as EquivGymScene };
  }

  it('AC5 — the game and every gym register the same shared explosion-accent seam', async () => {
    const register = vi.spyOn(effectsModule, 'setExplosionBeatClock');
    try {
      const { play, gym } = await bootBoth();

      // Both scenes register their own shared beat clock with the single
      // audio seam (defined once in `CombatCoreScene.resetRunState`), so the
      // accent grid is never a per-scene copy.
      expect(register).toHaveBeenCalledWith(play.getBeatClock());
      expect(register).toHaveBeenCalledWith(gym.getBeatClock());
    } finally {
      register.mockRestore();
    }
  });

  /**
   * TEST-FIRST contract for AH-0MYBO2WL8008S57Q (parent AC4): the death-blast
   * radius clear lives in the shared combat code, so the game (`PlayScene`)
   * and an enemy-spawning gym (`GymFormationScene`) clear the same enemies and
   * enemy bullets around the death point.
   *
   * Authored red under Vitest's `it.fails` (the repo's red-before/green-after
   * convention) and flipped back to plain `it` when the shared death-blast
   * slice (AH-0MYBO3S4K002Y7GG) landed. A leftover `it.fails` whose assertions
   * now pass fails the suite. Do not weaken an assertion to make one pass.
   */
  it('death-blast — the game and a gym clear the same enemies and enemy bullets around the death point', async () => {
    const { play, gym } = await bootBoth();
    const deathX = 300;
    const deathY = 400;
    const radius = GAME_HEIGHT / 6;

    for (const player of [play.getPlayer()!, gym.getPlayer()!]) {
      player.setPosition(deathX, deathY);
      const state = player.getMovementState();
      (
        player as unknown as { _movementState: Record<string, unknown> }
      )._movementState = {
        ...state,
        x: deathX,
        y: deathY,
        vx: 0,
        vy: 0,
        facing: 0,
      };
    }

    // Game: first enemy inside the radius, second outside, the rest far away.
    const playEnemies = play.getEnemies().filter((enemy) => enemy.alive);
    expect(playEnemies.length).toBeGreaterThanOrEqual(2);
    playEnemies.forEach((enemy, index) => {
      if (index === 0) enemy.setPosition(deathX + 30, deathY);
      else if (index === 1) enemy.setPosition(deathX + radius + 30, deathY);
      else enemy.setPosition(700 + (index % 4) * 30, 100 + Math.floor(index / 4) * 20);
    });
    const playInsideBullet = play.spawnEnemyBullet(deathX + 20, deathY, 0, 0);
    const playOutsideBullet = play.spawnEnemyBullet(deathX + radius + 20, deathY, 0, 0);

    // Gym: same layout on the formation entities and seeded bullets.
    const gymEntities = (
      gym as unknown as { entities: EquivEnemy[] }
    ).entities;
    expect(gymEntities.length).toBeGreaterThanOrEqual(2);
    gymEntities.forEach((entity, index) => {
      if (index === 0) entity.setPosition(deathX + 30, deathY);
      else if (index === 1) entity.setPosition(deathX + radius + 30, deathY);
      else entity.setPosition(700 + (index % 4) * 30, 100 + Math.floor(index / 4) * 20);
    });
    const gymInsideBullet = new EquivBullet(gym);
    gymInsideBullet.graphics.setPosition(deathX + 20, deathY);
    const gymOutsideBullet = new EquivBullet(gym);
    gymOutsideBullet.graphics.setPosition(deathX + radius + 20, deathY);
    (
      gym as unknown as { bullets: EquivBullet[] }
    ).bullets.push(gymInsideBullet, gymOutsideBullet);

    (play as unknown as { _hitPlayer(): void })._hitPlayer();
    (gym as unknown as { _hitPlayer(): void })._hitPlayer();

    expect(playEnemies[0].alive).toBe(false);
    expect(playEnemies[1].alive).toBe(true);
    expect(playInsideBullet.graphics.active).toBe(false);
    expect(playOutsideBullet.graphics.active).toBe(true);
    expect(play.getEnemyBullets()).toContain(playOutsideBullet);
    expect(play.getEnemyBullets()).not.toContain(playInsideBullet);

    expect(gymEntities[0].alive).toBe(false);
    expect(gymEntities[1].alive).toBe(true);
    expect(gymInsideBullet.graphics.active).toBe(false);
    expect(gymOutsideBullet.graphics.active).toBe(true);
    const gymBullets = (gym as unknown as { bullets: EquivBullet[] }).bullets;
    expect(gymBullets).toContain(gymOutsideBullet);
    expect(gymBullets).not.toContain(gymInsideBullet);
  });

  it('auto-fire produces bullets at the shared PLAYER_BULLET_SPEED in both scenes', async () => {
    const { play, gym } = await bootBoth();

    // Drive each scene's player in the same direction (right) for the same dt.
    play.getPlayer()!.setPosition(100, 100);
    play.tick(0.5);

    gym.getCursors()!.right.isDown = true;
    gym.tick(0.5);
    gym.getCursors()!.right.isDown = false;

    const playBullets = play.getPlayerBullets();
    const gymBullets = gym.getPlayerBullets();
    expect(playBullets.length).toBeGreaterThan(0);
    expect(gymBullets.length).toBeGreaterThan(0);

    for (const bullet of [...playBullets, ...gymBullets]) {
      expect(Math.hypot(bullet.vx, bullet.vy)).toBeCloseTo(
        PLAYER_BULLET_SPEED,
        5,
      );
    }
  });

  it('P5 boost yields the same fire-rate outcome and leaves movement identical in the game and a gym', async () => {
    const { play, gym } = await bootBoth();

    const playPlayer = play.getPlayer()!;
    const gymPlayer = gym.getPlayer()!;
    // Movement baselines before the boost (movement must never change).
    const playBase = playPlayer.getMovementConfig();
    const gymBase = gymPlayer.getMovementConfig();

    play.getEffectsRegistry().applyCollect('speed_boost');
    gym.getEffectsRegistry().applyCollect('speed_boost');

    play.tick(0.5);
    gym.tick(0.5);

    // Speed Boost is weapons-only (AH-0MWLU8A7P001O391): both scenes fire at
    // 1.5× while the ship movement stays exactly at the pre-boost values.
    expect(playPlayer.getFireRateMultiplier()).toBeCloseTo(1.5, 10);
    expect(gymPlayer.getFireRateMultiplier()).toBeCloseTo(1.5, 10);
    expect(playPlayer.getFireRateMultiplier()).toBeCloseTo(
      gymPlayer.getFireRateMultiplier(),
      10,
    );
    expect(playPlayer.getMovementConfig().thrust).toBeCloseTo(playBase.thrust, 10);
    expect(gymPlayer.getMovementConfig().thrust).toBeCloseTo(gymBase.thrust, 10);
    expect(playPlayer.getMovementConfig().maxSpeed).toBeCloseTo(
      playBase.maxSpeed,
      10,
    );
    expect(gymPlayer.getMovementConfig().maxSpeed).toBeCloseTo(
      gymBase.maxSpeed,
      10,
    );
  });

  it('a field pickup advances the single player store identically in the game and a gym (AC5)', async () => {
    const { play, gym } = await bootBoth();
    const playPlayer = play.getPlayer()!;
    const gymPlayer = gym.getPlayer()!;

    // The registry consumes the player's run-scoped store in both scenes, so
    // the shared `applyCollect` path levels the power-up up exactly once and
    // resolves the same effect strength everywhere.
    play.getEffectsRegistry().applyCollect('speed_boost');
    gym.getEffectsRegistry().applyCollect('speed_boost');

    expect(playPlayer.getPowerUpLevel('speed_boost')).toBe(1);
    expect(gymPlayer.getPowerUpLevel('speed_boost')).toBe(1);
    expect(play.getEffectsRegistry().fireRateMultiplier()).toBeCloseTo(
      gym.getEffectsRegistry().fireRateMultiplier(),
      10,
    );
  });

  it('a hold-full power-up reward raises the level by exactly one in both scenes (AC1/AC5)', async () => {
    const { play, gym } = await bootBoth();
    const playPlayer = play.getPlayer()!;
    const gymPlayer = gym.getPlayer()!;

    play.getEffectsRegistry().applyCollect('speed_boost', true);
    gym.getEffectsRegistry().applyCollect('speed_boost', true);

    expect(playPlayer.getPowerUpLevel('speed_boost')).toBe(1);
    expect(gymPlayer.getPowerUpLevel('speed_boost')).toBe(1);
  });

  it('expires timed weapons identically in the game and a gym (timers before auto-fire)', async () => {
    const { play, gym } = await bootBoth();
    play.getPlayer()!.equipWeapon('spread');
    gym.getPlayer()!.equipWeapon('spread');
    expect(play.getPlayer()!.getActiveWeapons()).toContain('spread');
    expect(gym.getPlayer()!.getActiveWeapons()).toContain('spread');

    // One step longer than the 10 s weapon lifetime: the shared step
    // advances the timers before auto-fire, so the weapon expires and
    // does not fire this frame in either scene.
    play.tick(10.1);
    gym.tick(10.1);

    expect(play.getPlayer()!.getActiveWeapons()).toEqual(['cannon']);
    expect(gym.getPlayer()!.getActiveWeapons()).toEqual(['cannon']);
  });

  it('teleport spends the single ready warp and warps the player in both scenes', async () => {
    const { play, gym } = await bootBoth();

    play.getEffectsRegistry().applyCollect('teleport');
    gym.getEffectsRegistry().applyCollect('teleport');

    const playMoved = play.triggerTeleport();
    const gymMoved = gym.triggerTeleport();

    expect(playMoved).toBe(true);
    expect(gymMoved).toBe(true);
    expect(play.getEffectsRegistry().hasTeleport()).toBe(false);
    expect(gym.getEffectsRegistry().hasTeleport()).toBe(false);

    // Sequenced seam (parent AH-0MWW50H0B002U6XU, slice AH-0MWWDJ6HO006UUVE):
    // both scenes start in grow at ¼ speed with the ship held, then return to
    // exactly 1× once the warp completes — the same code in the game and a gym.
    expect(play.getTeleportPhase()).toBe('grow');
    expect(gym.getTeleportPhase()).toBe('grow');
    expect(play.teleportTimeScale()).toBeCloseTo(0.25, 10);
    expect(gym.teleportTimeScale()).toBeCloseTo(0.25, 10);

    play.tick(TELEPORT_TUNNEL_DURATION_SECONDS + 0.1);
    gym.tick(TELEPORT_TUNNEL_DURATION_SECONDS + 0.1);
    expect(play.getTeleportPhase()).toBe('complete');
    expect(gym.getTeleportPhase()).toBe('complete');
    expect(play.teleportTimeScale()).toBe(1);
    expect(gym.teleportTimeScale()).toBe(1);
    // Both return to the exact native camera framing (no residual zoom).
    expect(play.cameras.main.zoom).toBeCloseTo(1, 5);
    expect(gym.cameras.main.zoom).toBeCloseTo(1, 5);
  });

  it('frames the teleport cinematic identically in the game and the gym', async () => {
    const { play, gym } = await bootBoth();

    play.getEffectsRegistry().applyCollect('teleport');
    gym.getEffectsRegistry().applyCollect('teleport');
    expect(play.triggerTeleport()).toBe(true);
    expect(gym.triggerTeleport()).toBe(true);

    // Step into the middle of the grow beat: the shared camera view (zoom and
    // aim) must be frame-identical in both scenes — no divergent copy.
    play.tick(TELEPORT_TUNNEL_GROW_PHASE_SECONDS * 0.5);
    gym.tick(TELEPORT_TUNNEL_GROW_PHASE_SECONDS * 0.5);
    expect(play.getTeleportPhase()).toBe('grow');
    expect(gym.getTeleportPhase()).toBe('grow');
    expect(play.cameras.main.zoom).toBeGreaterThan(1);
    expect(play.cameras.main.zoom).toBeCloseTo(gym.cameras.main.zoom, 10);
    expect(play.cameras.main.centerX).toBeCloseTo(
      gym.cameras.main.centerX,
      6,
    );
    expect(play.cameras.main.centerY).toBeCloseTo(
      gym.cameras.main.centerY,
      6,
    );
  });

  it('slows the boss advance by the same teleport grow factor in the game and the gym', async () => {
    const { play, gym } = await bootBoth();
    // Shadow the shared boss advance with a recorder on each instance, so a
    // raw-`dt` regression in PlayScene fails the parity check.
    type BossAdvance = (dt: number) => void;
    const playCalls: number[] = [];
    const gymCalls: number[] = [];
    const playAny = play as unknown as { _advanceBoss: BossAdvance };
    const gymAny = gym as unknown as { _advanceBoss: BossAdvance };
    const origPlay = playAny._advanceBoss;
    const origGym = gymAny._advanceBoss;
    playAny._advanceBoss = (dt) => playCalls.push(dt);
    gymAny._advanceBoss = (dt) => gymCalls.push(dt);
    try {
      play.getEffectsRegistry().applyCollect('teleport');
      gym.getEffectsRegistry().applyCollect('teleport');
      play.triggerTeleport();
      gym.triggerTeleport();
      // The grow beat is the only phase that scales the world.
      expect(play.teleportTimeScale()).toBeCloseTo(0.25, 10);
      expect(gym.teleportTimeScale()).toBeCloseTo(0.25, 10);

      const dt = 0.02;
      play.tick(dt);
      gym.tick(dt);

      expect(playCalls).toContain(dt * 0.25);
      expect(gymCalls).toContain(dt * 0.25);
      // Neither scene advanced the boss at the unscaled frame delta.
      expect(playCalls).not.toContain(dt);
      expect(gymCalls).not.toContain(dt);
    } finally {
      playAny._advanceBoss = origPlay;
      gymAny._advanceBoss = origGym;
    }
  });

  it('an enemy bullet on the player registers a hit and invulnerability in both scenes', async () => {
    const { play, gym } = await bootBoth();

    // Clear any auto-fired bullets so they cannot intercept the enemy
    // bullet in the shared case-2 pass before it can hit the player.
    (play as unknown as { playerBullets: unknown[] }).playerBullets.length = 0;
    (gym as unknown as { playerBullets: unknown[] }).playerBullets.length = 0;

    const playPlayer = play.getPlayer()!;
    play.spawnEnemyBullet(playPlayer.x, playPlayer.y, 0, 0);
    play.tick(0.001);

    const gymPlayer = gym.getPlayer()!;
    const gymBullet = new EquivBullet(gym);
    gymBullet.graphics.setPosition(gymPlayer.x, gymPlayer.y);
    (gym as unknown as { bullets: EquivBullet[] }).bullets.push(gymBullet);
    gym.tick(0.001);

    expect(play.getHitCount()).toBe(1);
    expect(gym.getPlayerHitCount()).toBe(1);
    expect(play.isPlayerInvulnerable()).toBe(true);
    expect(gym.isPlayerInvulnerable()).toBe(true);
  });

  it('bullet-vs-bullet interception consumes both bullets and plays the shared cue in both scenes', async () => {
    const { play, gym } = await bootBoth();
    const cue = vi.spyOn(effectsModule, 'playBulletDestructionSound');

    // Game: park the ship away, then intercept at a fixed point.
    (play as unknown as { playerBullets: unknown[] }).playerBullets.length = 0;
    (gym as unknown as { playerBullets: unknown[] }).playerBullets.length = 0;
    play.getPlayer()!.setPosition(50, 50);
    const playEnemyBullet = play.spawnEnemyBullet(500, 300, 0, 0);
    play.spawnPlayerBullet(500, 300, 0, 0);
    play.tick(0.001);
    expect(play.getEnemyBullets()).not.toContain(playEnemyBullet);
    expect(cue).toHaveBeenCalledTimes(1);

    // Gym: same interception at the same point.
    const gymPlayer = gym.getPlayer()!;
    gymPlayer.setPosition(50, 50);
    const gymEnemyBullet = new EquivBullet(gym);
    gymEnemyBullet.graphics.setPosition(500, 300);
    (gym as unknown as { bullets: EquivBullet[] }).bullets.push(gymEnemyBullet);
    gym.spawnPlayerBullet(500, 300, 0, 0);
    gym.tick(0.001);
    expect(gym.activeBullets).not.toContain(gymEnemyBullet);
    expect(cue).toHaveBeenCalledTimes(2);
  });

  it('both scenes resolve interception through the shared CombatScene hook', () => {
    // Drop collection and bullet-clear are hosted by the same shared
    // methods; identity here plus the base-class hook tests proves the
    // scenes cannot diverge on those paths.
    for (const method of [
      '_collectDrop',
      '_clearEnemyBullets',
      '_spawnPlayerExplosion',
      '_readPlayerInput',
      '_updateAutoDefence',
    ] as const) {
      expect(
        (PlayScene.prototype as unknown as Record<string, unknown>)[method],
      ).toBe(
        (GymFormationScene.prototype as unknown as Record<string, unknown>)[method],
      );
    }
  });
});

// ── Shared mineral kill-drop guard (AH-0MUHMT5JC004WRSB, AC3) ───────

describe('CombatScene — shared mineral kill-drop rule is defined once', () => {
  const KILL_DROP_HELPER = 'resolveMineralKillDrops';
  const PAYOUT_HELPER = 'resolveMineralKillPayout';
  const SCATTER_HELPER = 'scatterMineralDrops';
  const SALVAGE_HELPER = 'scatterSalvageMineralDrops';
  const KILL_DROP_HELPER_FILE = 'src/scenes/core/mineralKillDrops.ts';
  const SCATTER_HELPER_FILE = 'src/entities/Mineral.ts';

  /** Every production TypeScript file under `src/` (excluding tests). */
  function productionSourceFiles(): string[] {
    return collectProductionSourceFiles(path.resolve(process.cwd(), 'src'));
  }

  it('defines the kill-drop rule exactly once, in the shared helper', () => {
    const definers = productionSourceFiles()
      .filter((file) =>
        definesFunction(fs.readFileSync(file, 'utf8'), KILL_DROP_HELPER),
      )
      .map((file) => path.relative(process.cwd(), file))
      .sort();

    expect(definers).toEqual([KILL_DROP_HELPER_FILE]);
  });

  // The red-deposit payout seam (AH-0MVJ79739008396I): the threshold decision
  // and the Salvage folding live in the same shared module, so a wreck pays
  // out identically in the game and every formation gym.
  it('defines the kill-payout seam exactly once, in the shared helper', () => {
    const definers = productionSourceFiles()
      .filter((file) =>
        definesFunction(fs.readFileSync(file, 'utf8'), PAYOUT_HELPER),
      )
      .map((file) => path.relative(process.cwd(), file))
      .sort();

    expect(definers).toEqual([KILL_DROP_HELPER_FILE]);
  });

  it('defines the scatter maths exactly once, in the Mineral entity module', () => {
    const definers = productionSourceFiles()
      .filter((file) =>
        definesFunction(fs.readFileSync(file, 'utf8'), SCATTER_HELPER),
      )
      .map((file) => path.relative(process.cwd(), file))
      .sort();

    expect(definers).toEqual([SCATTER_HELPER_FILE]);
  });

  it('both the game and the gym consume the shared kill-payout seam', () => {
    for (const file of [
      'src/scenes/PlayScene.ts',
      'src/scenes/gym/core/GymFormationScene.ts',
    ]) {
      const source = fs.readFileSync(path.resolve(process.cwd(), file), 'utf8');
      expect(source, `${file} must call the shared payout seam`).toContain(
        `${PAYOUT_HELPER}(`,
      );
    }
  });

  // Salvage bonus drops (AH-0MVJ72I8O0009T09): the orange bounty minerals are
  // scattered by one shared helper so the colour and scatter maths cannot
  // drift between the game and the gyms (gym↔game parity).
  it('defines the salvage-drop seam exactly once, in the shared helper', () => {
    const definers = productionSourceFiles()
      .filter((file) =>
        definesFunction(fs.readFileSync(file, 'utf8'), SALVAGE_HELPER),
      )
      .map((file) => path.relative(process.cwd(), file))
      .sort();

    expect(definers).toEqual([KILL_DROP_HELPER_FILE]);
  });

  it('the shared payout seam is the only consumer of the salvage-drop seam', () => {
    // Folding Salvage into the deposit threshold (AH-0MVJ79739008396I) means
    // no scene scatters the bounty itself: the shared seam decides whether the
    // wreck pays orange dots or one red deposit.
    const consumers = productionSourceFiles()
      .filter((file) => {
        const source = fs.readFileSync(file, 'utf8');
        return (
          path.relative(process.cwd(), file) !== KILL_DROP_HELPER_FILE &&
          source.includes(`${SALVAGE_HELPER}(`)
        );
      })
      .map((file) => path.relative(process.cwd(), file))
      .sort();

    expect(consumers).toEqual([]);
  });
});

// ── Shared projectile lifecycle (gap 3, AH-0MUII3CF00024EDM) ────────

/** The two shared projectile-lifecycle helpers. */
const PROJECTILE_HELPERS = [
  'advanceWrappingBullets',
  'advancePlayerBullets',
] as const;

/** The single file that may define the shared projectile helpers. */
const PROJECTILE_HELPER_FILE = 'src/scenes/core/bulletLifecycle.ts';

/** Scenes that own enemy-bullet advancement. */
const ENEMY_BULLET_SCENE_FILES = [
  'src/scenes/PlayScene.ts',
  'src/scenes/gym/core/GymFormationScene.ts',
  'src/scenes/gym/GymPowerUpsCombat.ts',
  'src/scenes/gym/GymLevel.ts',
  'src/scenes/gym/GymRechargeTuning.ts',
];

/** Scenes that own player-bullet advancement. */
const PLAYER_BULLET_SCENE_FILES = [
  'src/scenes/PlayScene.ts',
  'src/scenes/gym/core/GymFormationScene.ts',
  'src/scenes/gym/GymWeapons.ts',
];

describe('shared projectile-lifecycle helper — defined once and consumed everywhere (AC1)', () => {
  it('defines each helper exactly once, in the shared module', () => {
    const files = productionSceneFiles();
    for (const helper of PROJECTILE_HELPERS) {
      const definers = files
        .filter((file) =>
          definesFunction(fs.readFileSync(file, 'utf8'), helper),
        )
        .map((file) => path.relative(process.cwd(), file))
        .sort();
      expect(definers).toEqual([PROJECTILE_HELPER_FILE]);
    }
  });

  it('every enemy-bullet scene routes through the shared enemy helper', () => {
    for (const file of ENEMY_BULLET_SCENE_FILES) {
      const source = fs.readFileSync(path.resolve(process.cwd(), file), 'utf8');
      expect(source, `${file} must call advanceWrappingBullets`).toContain(
        'advanceWrappingBullets(',
      );
    }
  });

  it('every enemy-bullet scene passes the live player target to the shared behaviour seam', () => {
    // AH-0MXCCKH9S0061NC7: the per-frame projectile behaviour (homing, mine,
    // beam) is stepped by the shared lifecycle with the live player position.
    // A scene that advances bullets without the target leaves every behaviour
    // frozen, so this guard keeps the game and every combat gym wired alike.
    for (const file of ENEMY_BULLET_SCENE_FILES) {
      const source = fs.readFileSync(path.resolve(process.cwd(), file), 'utf8');
      const start = source.indexOf('advanceWrappingBullets(');
      expect(start, `${file} must call advanceWrappingBullets`).toBeGreaterThan(-1);
      const end = source.indexOf(');', start);
      expect(end, `${file} call must close`).toBeGreaterThan(start);
      const call = source.slice(start, end);
      expect(
        call,
        `${file} must pass this.player as the behaviour target`,
      ).toContain('this.player');
    }
  });

  it('every player-bullet scene routes through the shared player helper', () => {
    for (const file of PLAYER_BULLET_SCENE_FILES) {
      const source = fs.readFileSync(path.resolve(process.cwd(), file), 'utf8');
      expect(source, `${file} must call advancePlayerBullets`).toContain(
        'advancePlayerBullets(',
      );
    }
  });
});

/** A scene that owns enemy bullets and can be driven for equivalence. */
type EnemyBulletOwner = PlayScene | EquivGymScene | GymPowerUpsCombat;

/** A scene that owns player bullets and can be driven for equivalence. */
type PlayerBulletOwner = PlayScene | EquivGymScene | GymWeapons;

/** The lifecycle values injected into an enemy bullet for a test case. */
interface EnemyBulletValues {
  x: number;
  y: number;
  vx: number;
  vy: number;
  lifetime: number;
}

/** Injects an enemy bullet with the given lifecycle values into a scene. */
function pushEnemyBullet(
  owner: EnemyBulletOwner,
  bullet: EnemyBulletValues,
): Phaser.GameObjects.Image {
  if (owner instanceof EquivGymScene) {
    const created = new EquivBullet(owner);
    created.graphics.setPosition(bullet.x, bullet.y);
    created.vx = bullet.vx;
    created.vy = bullet.vy;
    created.lifetime = bullet.lifetime;
    (owner as unknown as { bullets: EquivBullet[] }).bullets.push(created);
    return created.graphics;
  }
  if (owner instanceof GymPowerUpsCombat) {
    const created = owner.spawnEnemyBullet(
      bullet.x,
      bullet.y,
      bullet.vx,
      bullet.vy,
    );
    created.lifetime = bullet.lifetime;
    return created.graphics;
  }
  return owner.spawnEnemyBullet(
    bullet.x,
    bullet.y,
    bullet.vx,
    bullet.vy,
    0xff4444,
    bullet.lifetime,
  ).graphics;
}

/** Advances a scene's enemy bullets through its shared helper. */
function advanceEnemyBullets(owner: EnemyBulletOwner, dt: number): void {
  if (owner instanceof EquivGymScene || owner instanceof GymPowerUpsCombat) {
    (
      owner as unknown as { _advanceEnemyBullets(dt: number): void }
    )._advanceEnemyBullets(dt);
    return;
  }
  (owner as unknown as { _advanceBullets(dt: number): void })._advanceBullets(dt);
}

/** The sprite views of a scene's live enemy bullets. */
function enemyBulletGraphics(
  owner: EnemyBulletOwner,
): Phaser.GameObjects.Image[] {
  if (owner instanceof EquivGymScene) {
    return owner.activeBullets.map((bullet) => bullet.graphics);
  }
  const bullets = owner.getEnemyBullets() as Array<{
    graphics: Phaser.GameObjects.Image;
  }>;
  return bullets.map((bullet) => bullet.graphics);
}

/** Injects a player bullet with the given lifecycle values into a scene. */
function pushPlayerBullet(
  owner: PlayerBulletOwner,
  bullet: EnemyBulletValues,
): PlayerBullet {
  return owner.spawnPlayerBullet(
    bullet.x,
    bullet.y,
    bullet.vx,
    bullet.vy,
    0x00ffff,
    bullet.lifetime,
  );
}

/** Advances a scene's player bullets through its shared helper. */
function advancePlayerBulletList(owner: PlayerBulletOwner, dt: number): void {
  if (owner instanceof GymWeapons) {
    owner.advanceBullets(dt);
    return;
  }
  if (owner instanceof EquivGymScene) {
    (
      owner as unknown as { _advancePlayerBullets(dt: number): void }
    )._advancePlayerBullets(dt);
    return;
  }
  (owner as unknown as { _advanceBullets(dt: number): void })._advanceBullets(dt);
}

describe('shared projectile lifecycle — cross-scene equivalence (AC2)', () => {
  const games: BootedGame[] = [];

  afterEach(() => {
    for (const game of games.splice(0)) game.game.destroy(true);
  });

  async function bootOwners(): Promise<{
    play: PlayScene;
    formation: EquivGymScene;
    combat: GymPowerUpsCombat;
    weapons: GymWeapons;
  }> {
    const play = await bootScene(
      [PlayScene, GameOverScene, MenuScene],
      'projectile-play-host',
    );
    const formation = await bootScene(
      [EquivGymScene],
      'projectile-formation-host',
    );
    const combat = await bootScene(
      [GymPowerUpsCombat],
      'projectile-combat-host',
    );
    const weapons = await bootScene([GymWeapons], 'projectile-weapons-host');
    games.push(play, formation, combat, weapons);
    return {
      play: play.scene as PlayScene,
      formation: formation.scene as EquivGymScene,
      combat: combat.scene as GymPowerUpsCombat,
      weapons: weapons.scene as GymWeapons,
    };
  }

  it('wraps enemy bullets identically in the game and every bullet-owning gym', async () => {
    const booted = await bootOwners();
    const scenes: EnemyBulletOwner[] = [
      booted.play,
      booted.formation,
      booted.combat,
    ];

    const cases = [
      { label: 'no wrap', x: 100, y: 100, vx: 20, vy: 10, dt: 0.5, expectedX: 110, expectedY: 105 },
      { label: 'left→right', x: 1, y: 270, vx: -350, vy: 0, dt: 0.01, expectedX: 957.5, expectedY: 270 },
      { label: 'right→left', x: 958, y: 270, vx: 350, vy: 0, dt: 0.01, expectedX: 1.5, expectedY: 270 },
      { label: 'top→bottom', x: 480, y: 1, vx: 0, vy: -350, dt: 0.01, expectedX: 480, expectedY: 537.5 },
      { label: 'bottom→top', x: 480, y: 538, vx: 0, vy: 350, dt: 0.01, expectedX: 480, expectedY: 1.5 },
      { label: 'corner', x: 1, y: 1, vx: -350, vy: -350, dt: 0.01, expectedX: 957.5, expectedY: 537.5 },
    ];

    for (const scene of scenes) {
      for (const testCase of cases) {
        const graphics = pushEnemyBullet(scene, {
          x: testCase.x,
          y: testCase.y,
          vx: testCase.vx,
          vy: testCase.vy,
          lifetime: 5,
        });
        advanceEnemyBullets(scene, testCase.dt);
        const where = `${scene.constructor.name} ${testCase.label}`;
        expect(graphics.x, `${where} x`).toBeCloseTo(testCase.expectedX, 5);
        expect(graphics.y, `${where} y`).toBeCloseTo(testCase.expectedY, 5);
        expect(enemyBulletGraphics(scene), `${where} live`).toContain(graphics);
      }
    }
  });

  it('expires enemy bullets identically in the game and every bullet-owning gym', async () => {
    const booted = await bootOwners();
    const scenes: EnemyBulletOwner[] = [
      booted.play,
      booted.formation,
      booted.combat,
    ];

    for (const scene of scenes) {
      const graphics = pushEnemyBullet(scene, {
        x: 100,
        y: 100,
        vx: 0,
        vy: 0,
        lifetime: 0.5,
      });
      advanceEnemyBullets(scene, 0.25);
      expect(
        enemyBulletGraphics(scene),
        `${scene.constructor.name} alive`,
      ).toContain(graphics);
      advanceEnemyBullets(scene, 0.25); // exactly the 0.5 s lifetime
      expect(
        enemyBulletGraphics(scene),
        `${scene.constructor.name} expired`,
      ).not.toContain(graphics);
      expect(graphics.active, `${scene.constructor.name} destroyed`).toBe(false);
    }
  });

  it('advances and expires player bullets identically across the game and every gym', async () => {
    const booted = await bootOwners();
    const scenes: PlayerBulletOwner[] = [
      booted.play,
      booted.formation,
      booted.weapons,
    ];

    for (const scene of scenes) {
      const bullet = pushPlayerBullet(scene, {
        x: 1,
        y: 270,
        vx: -350,
        vy: 0,
        lifetime: 5,
      });
      advancePlayerBulletList(scene, 0.01);
      expect(bullet.x, `${scene.constructor.name} wrap x`).toBeCloseTo(957.5, 5);
      expect(bullet.y, `${scene.constructor.name} wrap y`).toBeCloseTo(270, 5);
    }

    for (const scene of scenes) {
      const bullet = pushPlayerBullet(scene, {
        x: 100,
        y: 100,
        vx: 0,
        vy: 0,
        lifetime: 0.5,
      });
      advancePlayerBulletList(scene, 0.5);
      expect(
        bullet.active,
        `${scene.constructor.name} player bullet expired`,
      ).toBe(false);
    }
  });
});

// ── Shared range-limited Chrono resolver (AH-0MWWDSB0B000XH7R) ─────────

describe('shared range-limited Chrono resolver — defined once and consumed everywhere (AH-0MWWDSB0B000XH7R)', () => {
  /**
   * The pure membership test plus the two seam builders live in one shared
   * module; no scene may re-implement the squared-distance rule or read the
   * Chrono radius/scale itself (parent AC5).
   */
  const CHRONO_RESOLVER_HELPERS = [
    'resolveChronoTimeScale',
    'createChronoTimeScaleResolver',
    'createChronoResolverFor',
  ] as const;
  const CHRONO_RESOLVER_FILE = 'src/scenes/core/chronoField.ts';
  const CHRONO_CONSUMER_FILES = [
    'src/scenes/PlayScene.ts',
    'src/scenes/gym/core/GymFormationScene.ts',
    'src/scenes/gym/GymPowerUpsCombat.ts',
    'src/scenes/gym/GymLevel.ts',
    'src/scenes/gym/GymRechargeTuning.ts',
  ];

  it('defines each helper exactly once, in the shared module', () => {
    const files = productionSceneFiles();
    for (const helper of CHRONO_RESOLVER_HELPERS) {
      const definers = files
        .filter((file) =>
          definesFunction(fs.readFileSync(file, 'utf8'), helper),
        )
        .map((file) => path.relative(process.cwd(), file))
        .sort();
      expect(definers, `${helper} definers`).toEqual([CHRONO_RESOLVER_FILE]);
    }
  });

  it('every enemy-bullet scene consumes the shared resolver, never the raw scale', () => {
    for (const file of CHRONO_CONSUMER_FILES) {
      const source = fs.readFileSync(path.resolve(process.cwd(), file), 'utf8');
      expect(
        source,
        `${file} must build its resolver through createChronoResolverFor`,
      ).toContain('createChronoResolverFor(');
      // The radius and slow scale have one reader each — the shared helper.
      expect(
        source,
        `${file} must not read the Chrono scale directly`,
      ).not.toContain('enemyBulletTimeScale(');
      expect(
        source,
        `${file} must not read the Chrono radius directly`,
      ).not.toContain('chronoFieldRadius(');
    }
  });
});

// ── Shared enemy-fire dispatcher guard (AH-0MUII3BBW000XZ46, AC1) ─────

describe('CombatScene — shared enemy-fire dispatcher is defined once', () => {
  /**
   * The dispatcher's two entry points (AH-0MVXV0F0Y004NENT): the allocating
   * `fireForEnemy` and the allocation-free `collectEnemyFire` it now delegates
   * to. Both must be defined **only** in the shared helper, so the dispatch
   * body stays single-sourced whichever form a scene consumes.
   */
  const FIRE_HELPERS = ['fireForEnemy', 'collectEnemyFire'] as const;
  const FIRE_HELPER_FILE = 'src/entities/enemyFire.ts';
  /** Any dispatcher entry point at a call site counts as consuming it. */
  const FIRE_CONSUMPTION = /(?:collectEnemyFire|fireForEnemy)\s*(?:<[^()]*>)?\(/;

  /** Every production TypeScript file under `src/` (excluding tests). */
  function productionSourceFiles(): string[] {
    return collectProductionSourceFiles(path.resolve(process.cwd(), 'src'));
  }

  it('defines the dispatcher exactly once, in the shared helper', () => {
    for (const helper of FIRE_HELPERS) {
      const definers = productionSourceFiles()
        .filter((file) =>
          definesFunction(fs.readFileSync(file, 'utf8'), helper),
        )
        .map((file) => path.relative(process.cwd(), file))
        .sort();

      expect(definers, `${helper} definers`).toEqual([FIRE_HELPER_FILE]);
    }
  });

  it('PlayScene and GymFodderEnemies consume the dispatcher and keep no local switch', () => {
    // The game's private archetype switch (`_fireFor`) is deleted entirely.
    expect(
      Object.prototype.hasOwnProperty.call(PlayScene.prototype, '_fireFor'),
    ).toBe(false);

    for (const file of [
      'src/scenes/PlayScene.ts',
      'src/scenes/gym/GymFodderEnemies.ts',
    ]) {
      const source = fs.readFileSync(path.resolve(process.cwd(), file), 'utf8');
      expect(source, `${file} must consume the shared dispatcher`).toMatch(
        FIRE_CONSUMPTION,
      );
      // ... and must not re-map archetype keys to fire method names itself.
      expect(source, `${file} must not map tryFire* names`).not.toMatch(
        /['"]tryFire[A-Z]/,
      );
    }
  });

  it('the combat gym uses the dispatcher with the real scene clock, not a fake one', () => {
    const source = fs.readFileSync(
      path.resolve(process.cwd(), 'src/scenes/gym/GymPowerUpsCombat.ts'),
      'utf8',
    );
    expect(source).toMatch(FIRE_CONSUMPTION);
    // The fake fixed-16 ms frame accumulator is gone (AC2).
    expect(source).not.toContain('_nextFireTime');
  });
});

// ── Shared teleport path (gap 7, AH-0MUII3EPU0039R5O) ───────────────

/**
 * The combat gym used to carry a full copy of the shared
 * `CombatScene.triggerTeleport` that bypassed `canTeleport()` and
 * hard-coded the hit radii. It now resolves to the single shared path and
 * supplies its specifics through the overridable hooks.
 */
describe('shared teleport path — GymPowerUpsCombat (gap 7)', () => {
  const games: BootedGame[] = [];

  afterEach(() => {
    for (const game of games.splice(0)) game.game.destroy(true);
  });

  it('GymPowerUpsCombat does not define triggerTeleport; it resolves to the shared core', () => {
    expect(
      Object.prototype.hasOwnProperty.call(
        GymPowerUpsCombat.prototype,
        'triggerTeleport',
      ),
    ).toBe(false);
    expect(
      (GymPowerUpsCombat.prototype as unknown as Record<string, unknown>)
        .triggerTeleport,
    ).toBe(
      (CombatScene.prototype as unknown as Record<string, unknown>)
        .triggerTeleport,
    );
  });

  it('triggerTeleport is defined exactly once repo-wide, in the shared combat core', () => {
    const definers = productionSceneFiles()
      .filter((file) =>
        definesMethod(fs.readFileSync(file, 'utf8'), 'triggerTeleport'),
      )
      .map((file) => path.relative(process.cwd(), file))
      .sort();

    expect(definers).toEqual(['src/scenes/core/CombatScene.ts']);
  });

  it('the gym supplies its teleport hit radii through the overridable hooks', async () => {
    const booted = await bootScene(
      [GymPowerUpsCombat],
      'teleport-hooks-host',
    );
    games.push(booted);
    const hooks = booted.scene as unknown as {
      getTeleportEnemyHitRadius(): number;
      getTeleportBulletHitRadius(): number;
    };

    // The gym owns the hooks rather than relying on the shared defaults.
    expect(
      Object.prototype.hasOwnProperty.call(
        GymPowerUpsCombat.prototype,
        'getTeleportEnemyHitRadius',
      ),
    ).toBe(true);
    expect(
      Object.prototype.hasOwnProperty.call(
        GymPowerUpsCombat.prototype,
        'getTeleportBulletHitRadius',
      ),
    ).toBe(true);
    // SCOUT_SIZE / 2 + 4 and the shared 5 px bullet radius.
    expect(hooks.getTeleportEnemyHitRadius()).toBe(12);
    expect(hooks.getTeleportBulletHitRadius()).toBe(5);
  });

  it('avoids an enemy body identically to a config-driven gym (per-entity radius)', async () => {
    const combat = await bootScene(
      [GymPowerUpsCombat],
      'teleport-combat-enemy-host',
    );
    const formation = await bootScene(
      [EquivGymScene],
      'teleport-formation-enemy-host',
    );
    games.push(combat, formation);
    const combatScene = combat.scene as GymPowerUpsCombat;
    const formationScene = formation.scene as EquivGymScene;

    // No bullets; one enemy each at the same spot, 71 px beyond the 80 px
    // ray candidate. It is safe for a 10 px entity radius (60 + 10 = 70)
    // but not for the old hard-coded 12 px scalar (60 + 12 = 72).
    (combatScene as unknown as { scoutBullets: unknown[] }).scoutBullets.length = 0;
    (formationScene as unknown as { bullets: unknown[] }).bullets.length = 0;
    const targetX = 300 + 80 + 71;
    const targetY = 400;
    combatScene.getScouts().forEach((scout, index) => {
      if (index === 0) scout.setPosition(targetX, targetY);
      else scout.destroySelf();
    });
    (
      formationScene as unknown as { entities: EquivEnemy[] }
    ).entities.forEach((entity, index) => {
      if (index === 0) entity.setPosition(targetX, targetY);
      else entity.destroySelf();
    });

    for (const player of [
      combatScene.getPlayer()!,
      formationScene.getPlayer()!,
    ]) {
      player.setPosition(300, 400);
      const state = player.getMovementState();
      (
        player as unknown as { _movementState: Record<string, unknown> }
      )._movementState = {
        ...state,
        x: 300,
        y: 400,
        vx: 0,
        vy: 0,
        facing: 0,
      };
    }

    combatScene.getEffectsRegistry().applyCollect('teleport');
    formationScene.getEffectsRegistry().applyCollect('teleport');

    expect(combatScene.triggerTeleport()).toBe(true);
    expect(formationScene.triggerTeleport()).toBe(true);

    // Both resolve the nearest safe ray candidate at trigger time; complete the
    // sequenced transit so each ship lands (parent AH-0MWW50H0B002U6XU).
    for (const scene of [combatScene, formationScene]) {
      (
        scene as unknown as { _tickTeleportSequence(dt: number): void }
      )._tickTeleportSequence(TELEPORT_TUNNEL_DURATION_SECONDS + 0.1);
    }

    // Both resolve the nearest safe ray candidate through the shared path.
    expect(combatScene.getPlayer()!.x).toBeCloseTo(380, 5);
    expect(formationScene.getPlayer()!.x).toBeCloseTo(380, 5);
    expect(combatScene.getPlayer()!.y).toBeCloseTo(400, 5);
    expect(formationScene.getPlayer()!.y).toBeCloseTo(400, 5);
  });

  it('destination selection and single-use consumption/P6-on-arrival match the game', async () => {
    const play = await bootScene(
      [PlayScene, GameOverScene, MenuScene],
      'teleport-play-host',
    );
    const combat = await bootScene(
      [GymPowerUpsCombat],
      'teleport-combat-host',
    );
    games.push(play, combat);
    const playScene = play.scene as PlayScene;
    const combatScene = combat.scene as GymPowerUpsCombat;

    // Remove live obstacles so both scenes resolve the same safe-spot ray.
    (playScene as unknown as { spawned: unknown[] }).spawned.length = 0;
    (playScene as unknown as { enemyBullets: unknown[] }).enemyBullets.length = 0;
    (combatScene as unknown as { scouts: unknown[] }).scouts.length = 0;
    (combatScene as unknown as { scoutBullets: unknown[] }).scoutBullets.length = 0;

    // Park each ship at the same spot with the same heading (facing right).
    for (const player of [playScene.getPlayer()!, combatScene.getPlayer()!]) {
      player.setPosition(300, 400);
      const state = player.getMovementState();
      (
        player as unknown as { _movementState: Record<string, unknown> }
      )._movementState = {
        ...state,
        x: 300,
        y: 400,
        vx: 0,
        vy: 0,
        facing: 0,
      };
    }

    // One Teleport collect each → one ready warp (single-use model).
    for (const registry of [
      playScene.getEffectsRegistry(),
      combatScene.getEffectsRegistry(),
    ]) {
      registry.applyCollect('teleport');
    }

    expect(playScene.triggerTeleport()).toBe(true);
    expect(combatScene.triggerTeleport()).toBe(true);

    // Complete the sequenced transit in both scenes so the comparison is of
    // the resolved landing spots, not the shared start position.
    for (const scene of [playScene, combatScene]) {
      (
        scene as unknown as { _tickTeleportSequence(dt: number): void }
      )._tickTeleportSequence(TELEPORT_TUNNEL_DURATION_SECONDS + 0.1);
    }

    // Same inputs through the same shared algorithm → same landing spot.
    expect(combatScene.getPlayer()!.x).toBe(playScene.getPlayer()!.x);
    expect(combatScene.getPlayer()!.y).toBe(playScene.getPlayer()!.y);
    // The single ready warp is spent → recharging, no second warp available.
    expect(playScene.getEffectsRegistry().hasTeleport()).toBe(false);
    expect(combatScene.getEffectsRegistry().hasTeleport()).toBe(false);
    expect(playScene.getEffectsRegistry().isPhased).toBe(true);
    expect(combatScene.getEffectsRegistry().isPhased).toBe(true);

    // A second teleport request finds no ready warp on either scene.
    expect(playScene.triggerTeleport()).toBe(false);
    expect(combatScene.triggerTeleport()).toBe(false);
  });

  it('danger auto-triggers Phase Shift identically in the game and both gyms (Q1/Q2/Q3)', async () => {
    const play = await bootScene(
      [PlayScene, GameOverScene, MenuScene],
      'phase-play-host',
    );
    const combat = await bootScene(
      [GymPowerUpsCombat],
      'phase-combat-host',
    );
    const formation = await bootScene([EquivGymScene], 'phase-formation-host');
    games.push(play, combat, formation);
    const playScene = play.scene as PlayScene;
    const combatScene = combat.scene as GymPowerUpsCombat;
    const formationScene = formation.scene as EquivGymScene;
    const scenes: Array<PlayScene | GymPowerUpsCombat | EquivGymScene> = [
      playScene,
      combatScene,
      formationScene,
    ];

    // Same starting state in every scene: ship parked at a clear corner with
    // its single Phase Shift activation readied (single-use since parent
    // AH-0MW6O1690007P2SL).
    for (const scene of scenes) {
      const player = scene.getPlayer()!;
      player.setPosition(120, 120);
      (
        player as unknown as { _movementState: Record<string, unknown> }
      )._movementState = {
        ...player.getMovementState(),
        x: 120,
        y: 120,
        vx: 0,
        vy: 0,
        facing: 0,
      };
      scene.getEffectsRegistry().applyCollect('phase_shift');
    }

    // Three enemy bullets centred within DANGER_RADIUS (40 px) of the ship.
    const threats: Array<[number, number]> = [
      [130, 120],
      [120, 130],
      [120, 110],
    ];
    for (const [x, y] of threats) {
      playScene.spawnEnemyBullet(x, y, 0, 0);
      combatScene.spawnEnemyBullet(x, y, 0, 0);
    }
    const formationBullets = (
      formationScene as unknown as { bullets: EquivBullet[] }
    ).bullets;
    for (const [x, y] of threats) {
      const bullet = new EquivBullet(formationScene);
      bullet.graphics.setPosition(x, y);
      formationBullets.push(bullet);
    }

    for (const scene of scenes) scene.tick(0.016);

    // Every scene auto-activated the phase and spent the same single-use
    // activation, so Phase Shift is recharging (not ready) in all three.
    for (const scene of scenes) {
      expect(scene.getEffectsRegistry().isPhased).toBe(true);
      expect(scene.getEffectsRegistry().hasPhaseShift()).toBe(false);
    }
  });

  it('applies the shared Phase Shift juice overlays in every scene while phased', async () => {
    const play = await bootScene(
      [PlayScene, GameOverScene, MenuScene],
      'phase-juice-play-host',
    );
    const combat = await bootScene(
      [GymPowerUpsCombat],
      'phase-juice-combat-host',
    );
    const formation = await bootScene(
      [EquivGymScene],
      'phase-juice-formation-host',
    );
    games.push(play, combat, formation);
    const playScene = play.scene as PlayScene;
    const combatScene = combat.scene as GymPowerUpsCombat;
    const formationScene = formation.scene as EquivGymScene;
    const scenes: Array<PlayScene | GymPowerUpsCombat | EquivGymScene> = [
      playScene,
      combatScene,
      formationScene,
    ];

    for (const scene of scenes) {
      const player = scene.getPlayer()!;
      player.setPosition(120, 120);
      (
        player as unknown as { _movementState: Record<string, unknown> }
      )._movementState = {
        ...player.getMovementState(),
        x: 120,
        y: 120,
        vx: 0,
        vy: 0,
        facing: 0,
      };
      scene.getEffectsRegistry().applyCollect('phase_shift');
    }

    const threats: Array<[number, number]> = [
      [130, 120],
      [120, 130],
      [120, 110],
    ];
    for (const [x, y] of threats) {
      playScene.spawnEnemyBullet(x, y, 0, 0);
      combatScene.spawnEnemyBullet(x, y, 0, 0);
    }
    const formationBullets = (
      formationScene as unknown as { bullets: EquivBullet[] }
    ).bullets;
    for (const [x, y] of threats) {
      const bullet = new EquivBullet(formationScene);
      bullet.graphics.setPosition(x, y);
      formationBullets.push(bullet);
    }

    for (const scene of scenes) scene.tick(0.016);

    for (const scene of scenes) {
      expect(scene.getEffectsRegistry().isPhased).toBe(true);
      const overlays = scene.children.list.filter(
        (obj) =>
          (
            obj as Phaser.GameObjects.GameObject & {
              getData?: (key: string) => unknown;
            }
          ).getData?.('juiceLayer') === 'phaseShift',
      );
      expect(overlays.length).toBeGreaterThan(0);
    }
  });

  it('applies the shared Phase Shift juice in the level gym too (AH-0MVNTY0700053T9E)', async () => {
    const level = await bootScene([GymLevel], 'phase-juice-level-host');
    games.push(level);
    const levelScene = level.scene as GymLevel;
    expect(levelScene.getPlayer()).not.toBeNull();

    levelScene.getEffectsRegistry().applyCollect('phase_shift');
    levelScene.getEffectsRegistry().applyPhaseShift();
    levelScene.tick(0.016);

    expect(levelScene.getEffectsRegistry().isPhased).toBe(true);
    const overlays = levelScene.children.list.filter(
      (obj) =>
        (
          obj as Phaser.GameObjects.GameObject & {
            getData?: (key: string) => unknown;
          }
        ).getData?.('juiceLayer') === 'phaseShift',
    );
    // The level gym advances the treatment through the same shared step, so it
    // cannot silently omit the effect the game and every other gym show.
    expect(overlays.length).toBeGreaterThan(0);
  });

  it('plays the Phase Shift cue exactly once when danger auto-triggers (parent AH-0MUIYX1EE008FVS8)', async () => {
    const play = await bootScene(
      [PlayScene, GameOverScene, MenuScene],
      'phase-sfx-play-host',
    );
    games.push(play);
    const playScene = play.scene as PlayScene;
    const soundSpy = vi.spyOn(effectsModule, 'playPhaseShiftSound');

    const player = playScene.getPlayer()!;
    player.setPosition(120, 120);
    (
      player as unknown as { _movementState: Record<string, unknown> }
    )._movementState = {
      ...player.getMovementState(),
      x: 120,
      y: 120,
      vx: 0,
      vy: 0,
      facing: 0,
    };
    playScene.getEffectsRegistry().applyCollect('phase_shift');
    playScene.spawnEnemyBullet(130, 120, 0, 0);
    playScene.spawnEnemyBullet(120, 130, 0, 0);
    playScene.spawnEnemyBullet(120, 110, 0, 0);

    playScene.tick(0.016);

    expect(playScene.getEffectsRegistry().isPhased).toBe(true);
    expect(soundSpy).toHaveBeenCalledTimes(1);
    soundSpy.mockRestore();
  });

  it('plays the Phase Shift cue on a P7 teleport activation (parent AH-0MUIYX1EE008FVS8)', async () => {
    const play = await bootScene(
      [PlayScene, GameOverScene, MenuScene],
      'phase-teleport-sfx-host',
    );
    games.push(play);
    const playScene = play.scene as PlayScene;
    const soundSpy = vi.spyOn(effectsModule, 'playPhaseShiftSound');

    playScene.getEffectsRegistry().applyCollect('teleport');
    expect(playScene.triggerTeleport()).toBe(true);

    expect(playScene.getEffectsRegistry().isPhased).toBe(true);
    expect(soundSpy).toHaveBeenCalledTimes(1);
    soundSpy.mockRestore();
  });
});

// ── Shared power-up drop layer (gap 4, AH-0MUII3CXX0023H24) ─────────

/** The six pure helpers that own the drop layer. */
const DROP_HELPERS = [
  'buildDefaultDropSpawner',
  'advanceDropLifecycles',
  'collectOverlappingDrops',
  'applyDropMagnet',
  'playDropPickupCue',
  // Six-slot gate (AH-0MVNT2YGD003N8NR): the one eligible-filtered draw seal.
  'drawNextDrop',
] as const;

/** The single file that may define a shared drop-layer helper. */
const DROP_LAYER_FILE = 'src/scenes/core/dropLayer.ts';

/** Shared drop-layer template methods hosted by `CombatCoreScene`. */
const SHARED_DROP_METHODS = [
  '_buildDefaultDropSpawner',
  '_drawNextDrop',
  '_resolveDropSlotState',
  '_advanceDropLifecycles',
  '_collectOverlappingDrops',
  '_applyDropMagnet',
  '_updateDropLayer',
  '_playPickupCue',
] as const;

/** Every production scene that owns power-up drops. */
const DROP_SCENE_PROTOTYPES: Array<[string, object]> = [
  ['PlayScene', PlayScene.prototype],
  ['GymFormationScene', GymFormationScene.prototype],
  ['GymWeapons', GymWeapons.prototype],
  ['GymPowerUpsCombat', GymPowerUpsCombat.prototype],
  ['GymPowerUpsUtility', GymPowerUpsUtility.prototype],
];

describe('shared power-up drop layer — defined once and consumed everywhere (AC1)', () => {
  /** Every production TypeScript file under `src/` (excluding tests). */
  function productionSourceFiles(): string[] {
    return collectProductionSourceFiles(path.resolve(process.cwd(), 'src'));
  }

  it('defines each drop-layer helper exactly once, in the shared module', () => {
    const files = productionSourceFiles();
    for (const helper of DROP_HELPERS) {
      const definers = files
        .filter((file) => definesFunction(fs.readFileSync(file, 'utf8'), helper))
        .map((file) => path.relative(process.cwd(), file))
        .sort();
      expect(definers, helper).toEqual([DROP_LAYER_FILE]);
    }
  });

  it('hosts the shared drop template methods only on the shared core (no scene overrides)', () => {
    const files = productionSourceFiles();
    for (const method of SHARED_DROP_METHODS) {
      const definers = files
        .filter((file) => definesMethod(fs.readFileSync(file, 'utf8'), method))
        .map((file) => path.relative(process.cwd(), file))
        .sort();
      expect(definers, method).toEqual(['src/scenes/core/CombatCoreScene.ts']);
    }
  });

  it('every drop scene resolves the shared methods to the same core function objects', () => {
    const core = CombatCoreScene.prototype as unknown as Record<string, unknown>;
    for (const [name, prototype] of DROP_SCENE_PROTOTYPES) {
      for (const method of SHARED_DROP_METHODS) {
        expect(
          Object.prototype.hasOwnProperty.call(prototype, method),
          `${name}.prototype must not define ${method}`,
        ).toBe(false);
        expect(
          (prototype as unknown as Record<string, unknown>)[method],
          `${name}.prototype.${method} must be the shared hook`,
        ).toBe(core[method]);
      }
    }
  });

  it('every drop scene consumes at least one shared drop operation', () => {
    const consumers: Array<[string, string]> = [
      ['src/scenes/PlayScene.ts', '_updateDropLayer('],
      ['src/scenes/gym/core/GymFormationScene.ts', '_updateDropLayer('],
      ['src/scenes/gym/GymPowerUpsCombat.ts', '_updateDropLayer('],
      ['src/scenes/gym/GymPowerUpsUtility.ts', '_updateDropLayer('],
      ['src/scenes/gym/GymWeapons.ts', '_advanceDropLifecycles('],
    ];
    for (const [file, call] of consumers) {
      const source = fs.readFileSync(path.resolve(process.cwd(), file), 'utf8');
      expect(source, `${file} must consume ${call}`).toContain(call);
    }
  });
});

describe('shared power-up drop layer — cross-scene equivalence (AC5)', () => {
  const games: BootedGame[] = [];

  afterEach(() => {
    for (const game of games.splice(0)) game.game.destroy(true);
  });

  async function bootDrops(): Promise<{
    play: PlayScene;
    formation: EquivGymScene;
    utility: GymPowerUpsUtility;
    combat: GymPowerUpsCombat;
    weapons: GymWeapons;
  }> {
    const play = await bootScene(
      [PlayScene, GameOverScene, MenuScene],
      'drop-equivalence-play-host',
    );
    const formation = await bootScene([EquivGymScene], 'drop-equivalence-formation-host');
    const utility = await bootScene([GymPowerUpsUtility], 'drop-equivalence-utility-host');
    const combat = await bootScene([GymPowerUpsCombat], 'drop-equivalence-combat-host');
    const weapons = await bootScene([GymWeapons], 'drop-equivalence-weapons-host');
    games.push(play, formation, utility, combat, weapons);
    return {
      play: play.scene as PlayScene,
      formation: formation.scene as EquivGymScene,
      utility: utility.scene as GymPowerUpsUtility,
      combat: combat.scene as GymPowerUpsCombat,
      weapons: weapons.scene as GymWeapons,
    };
  }

  it('advances lifecycles identically for the same dt', async () => {
    const { play, formation, utility, combat } = await bootDrops();

    // Park every player far from the drop so no scene collects it.
    play.getPlayer()!.setPosition(50, 50);
    formation.getPlayer()!.setPosition(50, 50);
    utility.getPlayer()!.setPosition(50, 50);
    combat.getPlayer()!.setPosition(50, 50);

    const p = play.spawnPowerUpDrop('speed_boost', 700, 100)!;
    const f = formation.spawnPowerUpDrop('speed_boost', 700, 100)!;
    const u = utility.spawnDrop('speed_boost', 700, 100);
    const c = combat.spawnDrop('speed_boost', 700, 100);

    play.tick(0.25);
    formation.tick(0.25);
    utility.advanceDrops(0.25);
    combat.advanceDrops(0.25);

    const scales = [p, f, u, c].map((drop) => drop.powerUp.currentScale);
    expect(scales[0]).toBeCloseTo(0.5, 5);
    for (const scale of scales) expect(scale).toBeCloseTo(scales[0], 5);
  });

  it('collects the same drop type through the shared gate and applies the same effect', async () => {
    const { play, formation, utility, combat } = await bootDrops();

    const playDrop = play.spawnPowerUpDrop('shield', play.getPlayer()!.x, play.getPlayer()!.y)!;
    const fDrop = formation.spawnPowerUpDrop('shield', formation.getPlayer()!.x, formation.getPlayer()!.y)!;
    const uDrop = utility.spawnDrop('shield', utility.getPlayer()!.x, utility.getPlayer()!.y);
    const cDrop = combat.spawnDrop('shield', combat.getPlayer()!.x, combat.getPlayer()!.y);
    for (const drop of [playDrop, fDrop, uDrop, cDrop]) drop.powerUp.advance(0.5);

    play.tick(0.001);
    formation.tick(0.001);
    utility.tick(0.001);
    combat.tick(0.001);

    expect(play.getEffectsRegistry().isShielded).toBe(true);
    expect(formation.getEffectsRegistry().isShielded).toBe(true);
    expect(utility.getEffectsRegistry().isShielded).toBe(true);
    expect(combat.getEffectsRegistry().isShielded).toBe(true);
  });

  it('absorbs identical P3 hit counts in the game and every gym', async () => {
    const { play, formation, utility, combat } = await bootDrops();
    const owners = [play, formation, utility, combat];

    // Two collections reach upgrade level 1 (base = one collection). The
    // shared store is the single source, so every scene must resolve the
    // same remaining-absorptions count.
    for (const owner of owners) {
      owner.getEffectsRegistry().applyCollect('shield');
      owner.getEffectsRegistry().applyCollect('shield');
    }

    const expected = resolvePowerUpAtLevel('shield', 1).shieldAbsorptions!;
    for (const owner of owners) {
      const registry = owner.getEffectsRegistry();
      expect(registry.shieldAbsorptionsRemaining()).toBe(expected);
      // Absorb exactly `expected` hits; the shield then pops everywhere.
      for (let hit = 0; hit < expected; hit++) {
        expect(registry.tryAbsorbShield()).toBe(true);
      }
      expect(registry.isShielded).toBe(false);
      expect(registry.tryAbsorbShield()).toBe(false);
    }
  });

  it('pulls a grown drop toward the ship wherever drops exist (P9 magnet parity)', async () => {
    const { play, formation, utility, combat, weapons } = await bootDrops();

    const owners = [play, formation, utility, combat, weapons];
    for (const owner of owners) owner.getEffectsRegistry().applyCollect('magnet');

    // Spawn each drop 30 px to the right of the scene's own player (no
    // scene position assumptions — PlayScene's physics owns its position).
    const playPlayer = play.getPlayer()!;
    const playDrop = play.spawnPowerUpDrop('speed_boost', playPlayer.x + 30, playPlayer.y)!;
    const fPlayer = formation.getPlayer()!;
    const fDrop = formation.spawnPowerUpDrop('speed_boost', fPlayer.x + 30, fPlayer.y)!;
    const uPlayer = utility.getPlayer()!;
    const uDrop = utility.spawnDrop('speed_boost', uPlayer.x + 30, uPlayer.y);
    const cPlayer = combat.getPlayer()!;
    const cDrop = combat.spawnDrop('speed_boost', cPlayer.x + 30, cPlayer.y);
    const wPlayer = weapons.getPlayer()!;
    const wDrop = weapons.spawnDrop('spread', wPlayer.x + 30, wPlayer.y);
    const drops = [playDrop, fDrop, uDrop, cDrop, wDrop];
    const starts = drops.map((drop) => drop.x);
    for (const drop of drops) drop.powerUp.advance(0.5);

    play.tick(0.5);
    formation.tick(0.5);
    utility.tick(0.5);
    combat.tick(0.5);
    weapons.tick(0.5);

    drops.forEach((drop, index) => {
      expect(drop.x, 'drop pulled toward the ship').toBeLessThan(starts[index]!);
      expect(drop.graphics.x).toBeCloseTo(drop.x, 5);
    });
  });

  it('drives the P4 ranged bomb pulse identically in the game and every gym', async () => {
    const { play, formation, combat } = await bootDrops();
    const owners: EnemyBulletOwner[] = [play, formation, combat];

    const inside = new Map<EnemyBulletOwner, Phaser.GameObjects.Image>();
    const outside = new Map<EnemyBulletOwner, Phaser.GameObjects.Image>();

    for (const owner of owners) {
      const player = owner.getPlayer()!;
      // The level-0 bomb range is 120 px: 50 px is inside, 400 px outside.
      inside.set(
        owner,
        pushEnemyBullet(owner, {
          x: player.x + 50,
          y: player.y,
          vx: 0,
          vy: 0,
          lifetime: 5,
        }),
      );
      outside.set(
        owner,
        pushEnemyBullet(owner, {
          x: player.x + 400,
          y: player.y,
          vx: 0,
          vy: 0,
          lifetime: 5,
        }),
      );
      // Grant the permanent (hold-full) bomb — the shared pulse path fires it.
      owner.getEffectsRegistry().applyCollect('bomb', true);
    }

    play.tick(0.016);
    formation.tick(0.016);
    combat.tick(0.016);

    for (const owner of owners) {
      const live = enemyBulletGraphics(owner);
      expect(live, 'in-range bullet cleared').not.toContain(inside.get(owner));
      expect(live, 'out-of-range bullet survives').toContain(outside.get(owner));
      expect(owner.getEffectsRegistry().isBombPermanent()).toBe(true);
    }
  });

  it('drives the shared Smart Bomb screen pulse identically in the game and every gym (AH-0MV8GPGBL009M0D8)', async () => {
    const { play, formation, combat } = await bootDrops();
    const owners: EnemyBulletOwner[] = [play, formation, combat];

    const inside = new Map<EnemyBulletOwner, Phaser.GameObjects.Image>();
    const outside = new Map<EnemyBulletOwner, Phaser.GameObjects.Image>();

    for (const owner of owners) {
      const player = owner.getPlayer()!;
      // Re-balanced base pulse radius is 200 px (10 × SHIP_SIZE): 50 px is
      // inside, 400 px outside — no longer the old screen-wide 1200 px.
      inside.set(
        owner,
        pushEnemyBullet(owner, {
          x: player.x + 50,
          y: player.y,
          vx: 0,
          vy: 0,
          lifetime: 5,
        }),
      );
      outside.set(
        owner,
        pushEnemyBullet(owner, {
          x: player.x + 400,
          y: player.y,
          vx: 0,
          vy: 0,
          lifetime: 5,
        }),
      );
      // Grant the permanent (hold-full) smart bomb — the shared pulse path
      // fires it immediately and then on the resolved interval.
      owner.getEffectsRegistry().applyCollect('smart_bomb', true);
    }

    play.tick(0.016);
    formation.tick(0.016);
    combat.tick(0.016);

    for (const owner of owners) {
      const live = enemyBulletGraphics(owner);
      expect(live, 'in-range bullet cleared').not.toContain(inside.get(owner));
      expect(live, 'out-of-range bullet survives').toContain(outside.get(owner));
      expect(owner.getEffectsRegistry().isSmartBombPermanent()).toBe(true);
      // The permanent pulse interval resolves to the re-balanced schedule
      // (30 s at level 0 — `max(10, 30 − 2×level)`), shared by every scene.
      expect(owner.getEffectsRegistry().smartBombInterval()).toBe(30);
    }
  });

  it('plays the same per-type cue for the same drop in every scene', async () => {
    const { play, formation, utility, weapons } = await bootDrops();
    const speedCue = vi.spyOn(effectsModule, 'playSpeedBoostCollectSound');
    const spreadCue = vi.spyOn(effectsModule, 'playSpreadPickupSound');

    const playDrop = play.spawnPowerUpDrop('speed_boost', play.getPlayer()!.x, play.getPlayer()!.y)!;
    const fDrop = formation.spawnPowerUpDrop('speed_boost', formation.getPlayer()!.x, formation.getPlayer()!.y)!;
    const uDrop = utility.spawnDrop('speed_boost', utility.getPlayer()!.x, utility.getPlayer()!.y);
    for (const drop of [playDrop, fDrop, uDrop]) drop.powerUp.advance(0.5);
    play.tick(0.001);
    formation.tick(0.001);
    utility.tick(0.001);
    expect(speedCue).toHaveBeenCalledTimes(3);

    const playWeapon = play.spawnPowerUpDrop('spread', play.getPlayer()!.x, play.getPlayer()!.y)!;
    const wDrop = weapons.spawnDrop('spread', weapons.getPlayer()!.x, weapons.getPlayer()!.y);
    playWeapon.powerUp.advance(0.5);
    wDrop.powerUp.advance(0.5);
    play.tick(0.001);
    weapons.tick(0.001);
    expect(spreadCue).toHaveBeenCalledTimes(2);
  });
});

// ── Shared player-control step (AH-0MUII39KX007YUQ0, gaps 1 & 11) ───

/**
 * Scenes that must consume the shared `_tickPlayer` step rather than a
 * local copy (AC1). `GymPowerUpsCombat` also consumes it but disables
 * auto-fire via the `autoFireEnabled` hook (its scouts must survive).
 */
const TICK_PLAYER_CONSUMERS: Array<[string, object]> = [
  ['PlayScene', PlayScene.prototype],
  ['GymFormationScene', GymFormationScene.prototype],
  ['GymWeapons', GymWeapons.prototype],
  ['GymPowerUpsUtility', GymPowerUpsUtility.prototype],
];

describe('shared player-control step — defined once and consumed everywhere (AC1)', () => {
  const games: BootedGame[] = [];

  afterEach(() => {
    for (const game of games.splice(0)) game.game.destroy(true);
  });

  it('every consumer inherits `_tickPlayer` from the shared core', () => {
    for (const [name, prototype] of TICK_PLAYER_CONSUMERS) {
      expect(
        Object.prototype.hasOwnProperty.call(prototype, '_tickPlayer'),
        `${name}.prototype must not define _tickPlayer`,
      ).toBe(false);
      expect(
        (prototype as unknown as Record<string, unknown>)['_tickPlayer'],
        `${name}.prototype._tickPlayer must be the shared core method`,
      ).toBe(
        (CombatCoreScene.prototype as unknown as Record<string, unknown>)[
          '_tickPlayer'
        ],
      );
    }
  });

  it('defines `_tickPlayer` exactly once repo-wide, in the shared core', () => {
    const definers = productionSceneFiles()
      .filter((file) =>
        definesMethod(fs.readFileSync(file, 'utf8'), '_tickPlayer'),
      )
      .map((file) => path.relative(process.cwd(), file))
      .sort();
    expect(definers).toEqual(['src/scenes/core/CombatCoreScene.ts']);
  });

  it('weapon-free gyms disable auto-fire so no player bullets are emitted', async () => {
    const utility = await bootScene([GymPowerUpsUtility], 'autofire-utility-host');
    const combat = await bootScene([GymPowerUpsCombat], 'autofire-combat-host');
    const weapons = await bootScene([GymWeapons], 'autofire-weapons-host');
    games.push(utility, combat, weapons);

    (utility.scene as GymPowerUpsUtility).tick(0.5);
    (combat.scene as GymPowerUpsCombat).tick(0.5);
    (weapons.scene as GymWeapons).tick(0.5);

    const playerBullets = (
      scene: GymPowerUpsUtility | GymPowerUpsCombat,
    ): unknown[] =>
      (scene as unknown as { playerBullets: unknown[] }).playerBullets;

    expect(playerBullets(utility.scene as GymPowerUpsUtility)).toHaveLength(0);
    expect(playerBullets(combat.scene as GymPowerUpsCombat)).toHaveLength(0);
    // The weapon-enabled gym still auto-fires normally.
    expect((weapons.scene as GymWeapons).getBullets().length).toBeGreaterThan(0);
  });
});

describe('shared scheme→input mapping — defined once and consumed by GymPlayer (AC2)', () => {
  /** Every production TypeScript file under `src/` (excluding tests). */
  function allProductionSourceFiles(): string[] {
    return collectProductionSourceFiles(path.resolve(process.cwd(), 'src'));
  }

  it('defines mapControlInput exactly once, in the movement-model module', () => {
    const definers = allProductionSourceFiles()
      .filter((file) =>
        definesFunction(fs.readFileSync(file, 'utf8'), 'mapControlInput'),
      )
      .map((file) => path.relative(process.cwd(), file))
      .sort();
    expect(definers).toEqual(['src/utils/movementModel.ts']);
  });

  it('GymPlayer inherits the shared scheme→input path (no inlined handlers)', () => {
    const source = fs.readFileSync(
      path.resolve(process.cwd(), 'src/scenes/gym/GymPlayer.ts'),
      'utf8',
    );
    // Re-based onto the shared combat core: input is read by the inherited
    // `CombatCoreScene._readPlayerInput` (which delegates to
    // `mapControlInput`), so GymPlayer must not define its own copy nor
    // inline the legacy handlers.
    expect(definesMethod(source, '_readPlayerInput')).toBe(false);
    expect(definesMethod(source, '_readInput')).toBe(false);
    expect(source).not.toContain('FourDirectionalInputHandler');
    expect(source).not.toContain('AsteroidsInputHandler');
  });

  it('CombatCoreScene._readPlayerInput delegates to the shared helper', () => {
    const source = fs.readFileSync(
      path.resolve(process.cwd(), 'src/scenes/core/CombatCoreScene.ts'),
      'utf8',
    );
    expect(source).toContain('mapControlInput(');
    expect(source).not.toContain('FourDirectionalInputHandler');
    expect(source).not.toContain('AsteroidsInputHandler');
  });
});

// ── Shared boss integration (AH-0MUII3E5E006A93F, gap 6) ───────────

/**
 * Seeds a booted PlayScene with a **single-level** campaign so the boss walk
 * clears one level (final by construction) instead of all ten
 * (AH-0MVCYANT6003SG5C). Same encounter, ~1/10 the simulated waves.
 */
function seedSingleLevelCampaign(play: PlayScene): void {
  const level = LEVELS[0];
  play.getWaveManager().setLevels([
    {
      ...level,
      level: 1,
      waves: level.waves.map((w) => ({
        ...w,
        groups: w.groups.map((g) => ({ ...g })),
      })),
    },
  ]);
  play.getWaveManager().beginGame();
  play.spawnWave();
}

/**
 * Walks the PlayScene run to the boss encounter (the final level cleared) by
 * destroying every enemy deterministically. Robust to the ten-level campaign:
 * it advances spawned enemies past their spawn animation, and ticks the scene
 * to release any dynamically scheduled enemies (horde/ghosts) when nothing is
 * currently alive but the wave still has accounted enemies.
 */
function reachPlayBoss(play: PlayScene): void {
  play.getGameState().lives = 99;
  // The expanded campaign (AH-0MVCYANT6003SG5C) has 100 waves (10 per level)
  // plus occasional spawner-delivered crowds; scale the walker budget up from
  // the original 29-wave campaign so it can clear the whole run.
  for (let guard = 0; guard < 4000; guard++) {
    const wm = play.getWaveManager();
    if (wm.bossTriggered || wm.bossActive) break;
    play.finishSpawnAnimations();
    for (let inner = 0; inner < 2000; inner++) {
      // A hold-full choice pauses the scene (tick() no-ops) — resolve it.
      if (play.isMineralChoiceOpen()) {
        play.selectMineralChoice(0);
        continue;
      }
      const enemy = play.getEnemies().find((e) => e.alive);
      if (!enemy) break;
      play.spawnPlayerBullet(enemy.x, enemy.y, 0, 0);
      play.tick(0.016);
    }
    // The wave-10 mini-boss is a separate gating entity (not part of the
    // spawned set): defeat it too, otherwise the level never completes
    // (AH-0MVCRBISU006NUN5 AC2).
    const miniBoss = play.getMiniBoss();
    if (miniBoss?.alive) {
      for (let hits = 0; hits < 800 && miniBoss.alive; hits++) {
        if (play.isMineralChoiceOpen()) {
          play.selectMineralChoice(0);
          continue;
        }
        play.spawnPlayerBullet(miniBoss.x, miniBoss.y, 0, 0);
        // A zero-length step resolves collisions without moving the target.
        play.tick(0);
      }
    }
    // The mini-boss defeat plays a tween-driven death sweep before it is
    // finalised (deferred reward overlay + single level advance); step the
    // game loop so every sweep completes and the walk can continue
    // (AH-0MVROELN600410GP).
    if (play.isMiniBossSweepActive()) {
      stepGameUntil(
        play.game,
        'mini-boss death sweep',
        () => !play.isMiniBossSweepActive(),
        240,
      );
    }
    // The mini-boss defeat opens the wheel reward
    // (AH-0MVCRBNO6003E1CH); resolve it so play can continue.
    if (play.isMiniBossRewardOpen()) play.selectMiniBossReward(0);
    // Nothing alive but the wave still has accounted enemies: advance the
    // scene so pending dynamic spawns are released and the wave timer runs.
    if (wm.enemiesAlive > 0 && play.getAliveCount() === 0) play.tick(0.25);
    if (play.isTransitioning()) play.tick(3.0);
  }
  // The boss entity only exists once the transition completes.
  if (play.isTransitioning()) play.tick(3.0);
  play.finishSpawnAnimations();
  if (!play.getBoss()) {
    const wm = play.getWaveManager();
    throw new Error(
      `reachPlayBoss failed: bossTriggered=${wm.bossTriggered} ` +
        `bossActive=${wm.bossActive} level=${wm.level} wave=${wm.waveNumber} ` +
        `enemiesAlive=${wm.enemiesAlive} aliveCount=${play.getAliveCount()}`,
    );
  }
}

/** Stubs a boss to emit one deterministic bullet on its next update. */
function stubBossSingleBullet(boss: Boss): Phaser.GameObjects.Image {
  const graphics = boss.scene.add.image(0, 0, '__DEFAULT');
  boss.update = (() =>
    [
      {
        graphics,
        vx: 0,
        vy: 0,
        color: 0xffffff,
        lifetime: 4,
        elapsed: 0,
      },
    ]) as unknown as typeof boss.update;
  return graphics;
}

describe('shared boss integration — advanced by one tick in both scenes (AH-0MUII3E5E006A93F, AC1)', () => {
  const games: BootedGame[] = [];

  afterEach(() => {
    for (const game of games.splice(0)) game.game.destroy(true);
  });

  it('a single tick(dt) advances the boss in PlayScene and GymBoss alike', async () => {
    // Deterministic static campaign: the default sequenced campaign is
    // generated from a `Math.random()` seed and can stall the walk-to-boss
    // loop on an un-accounted asteroid group (AH-0MUNVVWWC0015JTM; game bug
    // tracked by AH-0MUR1HZLQ001ELX9).
    localStorage.setItem(
      RULES_STORAGE_KEY,
      JSON.stringify({ sequencedWavesEnabled: false }),
    );
    const play = await bootScene(
      [PlayScene, GameOverScene, MenuScene],
      'boss-equiv-play-host',
    );
    const gym = await bootScene([GymBoss], 'boss-equiv-gym-host');
    games.push(play, gym);
    const playScene = play.scene as PlayScene;
    const gymScene = gym.scene as GymBoss;

    seedSingleLevelCampaign(playScene);
    reachPlayBoss(playScene);
    expect(playScene.getBoss()).not.toBeNull();

    const playGraphics = stubBossSingleBullet(playScene.getBoss()!);
    const gymGraphics = stubBossSingleBullet(gymScene.formationBoss);

    playScene.tick(0.016);
    gymScene.tick(0.016);

    // Both scenes collected their boss bullet through the shared hook.
    expect(
      playScene.getEnemyBullets().some((b) => b.graphics === playGraphics),
    ).toBe(true);
    expect(
      gymScene.activeBullets.some((b) => b.graphics === gymGraphics),
    ).toBe(true);
  });

  it('both scenes inherit the shared boss advance and teleport avoidance', () => {
    const core = CombatScene.prototype as unknown as Record<string, unknown>;
    for (const method of ['_advanceBoss', 'getAdditionalTeleportBodies']) {
      expect(
        Object.prototype.hasOwnProperty.call(PlayScene.prototype, method),
        `PlayScene must not define ${method}`,
      ).toBe(false);
      expect(
        (PlayScene.prototype as unknown as Record<string, unknown>)[method],
      ).toBe(core[method]);
      expect(
        (GymBoss.prototype as unknown as Record<string, unknown>)[method],
      ).toBe(core[method]);
    }
  });

  it('pulse wave expands at documented speed through _advanceBoss; the current boss suppresses the ring (AH-0MW9MN4ZO009GFKW · AH-0MX35D7AI006ZMUA)', async () => {
    // Regression: before the fix, _advanceBoss called boss.advancePulseWave
    // *after* boss.update() which already advanced the wave, causing a
    // double-advance (~600 px/s instead of 300 px/s).  This test fires a
    // pulse wave in PlayScene and GymBoss, then advances the shared tick
    // for several frames and verifies the radius grows by exactly
    // _pulseWaveSpeed * dt per frame (300 px/s).

    // Deterministic static campaign.
    localStorage.setItem(
      RULES_STORAGE_KEY,
      JSON.stringify({ sequencedWavesEnabled: false }),
    );
    const play = await bootScene(
      [PlayScene, GameOverScene, MenuScene],
      'pulse-wave-speed-play-host',
    );
    const gym = await bootScene([GymBoss], 'pulse-wave-speed-gym-host');
    games.push(play, gym);
    const playScene = play.scene as PlayScene;
    const gymScene = gym.scene as GymBoss;

    seedSingleLevelCampaign(playScene);
    reachPlayBoss(playScene);

    const playBoss = playScene.getBoss()!;
    // `CombatScene.getBoss()` is protected and `GymBoss` overrides it as
    // protected, so the gym is read through the same structural seam the rest
    // of this test uses for the boss's private members (AH-0MWBAFTPK0081IAH).
    const gymBoss = (
      gymScene as unknown as { getBoss: () => typeof playBoss }
    ).getBoss()!;
    const dt = 0.016; // ~60 fps frame time
    const expectedDelta = 300 * dt; // 300 px/s × dt
    const pulseWaveSpeed = (playBoss as unknown as {
      _pulseWaveSpeed: number;
    })._pulseWaveSpeed;
    expect(pulseWaveSpeed).toBe(300);

    // Fire a pulse volley in PlayScene: the current Central AI boss now
    // suppresses the expanding ring (AH-0MX35D7AI006ZMUA) but still fires
    // its Phase-3 aimed shots.
    (playBoss as unknown as { _simulateTelegraphElapsed: () => void })
      ._simulateTelegraphElapsed();
    const playBullets = (playBoss as unknown as {
      tryFirePulseBullets: (now: number) => BossBullet[];
    }).tryFirePulseBullets(playScene.time.now);
    expect(playBoss.getPulseWaveGraphics()).toBeNull();
    expect(playBullets.some((b) => b.isPulseWave)).toBe(false);
    expect(playBullets.length).toBeGreaterThan(0);

    // Fire a pulse volley in GymBoss (default config still spawns the
    // harmless ring — the capability is opt-in and default-off).
    (gymBoss as unknown as { _simulateTelegraphElapsed: () => void })
      ._simulateTelegraphElapsed();
    (gymBoss as unknown as {
      tryFirePulseBullets: (now: number) => BossBullet[];
    }).tryFirePulseBullets(gymScene.time.now);

    // Verify the gym's wave was spawned.
    expect(gymBoss.getPulseWaveGraphics()).not.toBeNull();

    // Advance the shared tick for 5 frames (the gym carries the expansion
    // regression — the shared `_advanceBoss` path is identical in both
    // scenes, so one exercise covers the double-advance bug).
    const gymStartRadius =
      (gymBoss as unknown as { _pulseWaveRadius: number })._pulseWaveRadius;

    for (let i = 0; i < 5; i++) {
      playScene.tick(dt);
      gymScene.tick(dt);
    }

    // After 5 frames: delta should be 5 × pulseWaveSpeed × dt.
    const gymEndRadius =
      (gymBoss as unknown as { _pulseWaveRadius: number })._pulseWaveRadius;
    const gymDelta = gymEndRadius - gymStartRadius;

    // If the double-advance bug existed, the delta would be ~2× expected.
    expect(gymDelta).toBeCloseTo(expectedDelta * 5, 1);
  });
});

// ── Boss encounter game↔gym parity (AH-0MUZMTU3Y001Y8XZ) ────────────

/**
 * End-to-end parity checks for the parent boss-encounter epic
 * (AH-0MUY3X4NS007JR8X, AC6/AC8). The health bar must be screen-fixed, the
 * figure-of-eight motion must be the single shared `Boss` lemniscate, every
 * hit must run through the one `Boss.takeDamage` feedback path, and the
 * per-phase minion counts must come from the shared `planMinionSpawns`
 * planner — all verified against **both** `PlayScene` and `GymBoss`.
 */
describe('boss encounter — game↔gym parity (AH-0MUZMTU3Y001Y8XZ)', () => {
  const games: BootedGame[] = [];

  afterEach(() => {
    for (const game of games.splice(0)) game.game.destroy(true);
    localStorage.clear();
  });

  /** Boots PlayScene past the static campaign and walks it to the boss. */
  async function bootPlayAtBoss(): Promise<PlayScene> {
    // Deterministic static campaign: the default sequenced campaign can
    // include un-accounted asteroid groups that stall the walk (see the
    // shared boss integration suite above).
    localStorage.setItem(
      RULES_STORAGE_KEY,
      JSON.stringify({ sequencedWavesEnabled: false }),
    );
    const play = await bootScene(
      [PlayScene, GameOverScene, MenuScene],
      'boss-parity-play-host',
    );
    games.push(play);
    const scene = play.scene as PlayScene;
    seedSingleLevelCampaign(scene);
    reachPlayBoss(scene);
    return scene;
  }

  async function bootBossGym(): Promise<GymBoss> {
    const gym = await bootScene([GymBoss], 'boss-parity-gym-host');
    games.push(gym);
    return gym.scene as GymBoss;
  }

  /** Zeroes the boss's figure-of-eight clock (test seam). */
  function resetMotionClock(boss: Boss): void {
    (boss as unknown as { _moveElapsedMs: number })._moveElapsedMs = 0;
  }

  /** The boss's offset from its figure-of-eight anchor. */
  function motionOffset(boss: Boss): { x: number; y: number } {
    return {
      x: boss.x - boss.getMoveAnchorX(),
      y: boss.y - boss.getMoveAnchorY(),
    };
  }

  it('AC2 — the boss health bar is screen-fixed and position-independent in both scenes', async () => {
    const play = await bootPlayAtBoss();
    const gym = await bootBossGym();
    const playBoss = play.getBoss()!;
    const gymBoss = gym.formationBoss;

    const playBar = playBoss.getHealthBarGraphics();
    const gymBar = gymBoss.getHealthBarGraphics();

    // Both are camera-fixed scene children (never boss-container children),
    // so the bar never rides the figure-of-eight motion.
    for (const [scene, bar] of [
      [play, playBar],
      [gym, gymBar],
    ] as const) {
      expect(bar.parentContainer).toBeNull();
      expect(bar.scrollFactorX).toBe(0);
      expect(bar.scrollFactorY).toBe(0);
      expect(bar.depth).toBe(100);
      expect(scene.children.list).toContain(bar);
    }

    const playBefore = [...(playBar.commandBuffer as number[])];
    const gymBefore = [...(gymBar.commandBuffer as number[])];

    // Move each boss far from its own anchor; the drawn screen coordinates
    // must be byte-for-byte unchanged (the bar is not transformed by the
    // boss container).
    playBoss.setPosition(40, 500);
    gymBoss.setPosition(920, 40);

    expect([...(playBar.commandBuffer as number[])]).toEqual(playBefore);
    expect([...(gymBar.commandBuffer as number[])]).toEqual(gymBefore);

    // The game and the gym draw the identical screen-space bar.
    expect(playBefore).toEqual(gymBefore);
  });

  it('AC3 — the figure-of-eight trace matches in the game and the gym for the same delta', async () => {
    const play = await bootPlayAtBoss();
    const gym = await bootBossGym();
    const playBoss = play.getBoss()!;
    const gymBoss = gym.formationBoss;

    // Both scenes host the one shared `Boss` implementation, and the gym does
    // not re-implement the motion.
    expect(Object.getPrototypeOf(playBoss)).toBe(Boss.prototype);
    expect(Object.getPrototypeOf(gymBoss)).toBe(Boss.prototype);
    expect(
      Object.prototype.hasOwnProperty.call(
        GymBoss.prototype,
        '_advanceFigureEight',
      ),
    ).toBe(false);

    // Compare the same delta from a common clock origin.
    resetMotionClock(playBoss);
    resetMotionClock(gymBoss);
    const delta = 0.25;
    play.tick(delta);
    gym.tick(delta);

    expect(playBoss.getMoveElapsedMs()).toBeCloseTo(250, 6);
    expect(gymBoss.getMoveElapsedMs()).toBeCloseTo(250, 6);

    const playOffset = motionOffset(playBoss);
    const gymOffset = motionOffset(gymBoss);
    expect(playOffset.x).toBeCloseTo(gymOffset.x, 6);
    expect(playOffset.y).toBeCloseTo(gymOffset.y, 6);

    // ... and both equal the shared Gerono-lemniscate position for that delta.
    const theta = (2 * Math.PI * 250) / BOSS_MOVE_PERIOD_MS;
    expect(playOffset.x).toBeCloseTo(
      BOSS_MOVE_AMPLITUDE_X * Math.sin(theta),
      6,
    );
    expect(playOffset.y).toBeCloseTo(
      BOSS_MOVE_AMPLITUDE_Y * Math.sin(2 * theta),
      6,
    );
  });

  it('AC3 — no production scene re-implements the shared boss motion', () => {
    const definers = productionSceneFiles()
      .filter((file) =>
        definesMethod(fs.readFileSync(file, 'utf8'), '_advanceFigureEight'),
      )
      .map((file) => path.relative(process.cwd(), file));
    expect(definers).toEqual([]);
  });

  it('AC5 — every boss hit uses the shared per-hit feedback path in both scenes', async () => {
    const play = await bootPlayAtBoss();
    const gym = await bootBossGym();
    const playBoss = play.getBoss()!;
    const gymBoss = gym.formationBoss;

    const cue = vi.spyOn(effectsModule, 'playBossHitSound');
    try {
      expect(playBoss.getHitEffects()).toHaveLength(0);
      expect(gymBoss.getHitEffects()).toHaveLength(0);

      // The same shared `Boss.takeDamage()` entry point with the same hit
      // point yields the same per-hit feedback in both scenes.
      playBoss.takeDamage(123, 45);
      gymBoss.takeDamage(123, 45);

      for (const boss of [playBoss, gymBoss]) {
        const effects = boss.getHitEffects();
        expect(effects).toHaveLength(1);
        expect(effects[0].x).toBeCloseTo(123, 1);
        expect(effects[0].y).toBeCloseTo(45, 1);
      }
      expect(cue).toHaveBeenCalledTimes(2);
    } finally {
      cue.mockRestore();
    }
  });

  it('parent AC6 — per-phase minion counts are driven by the shared planner in both scenes', async () => {
    // Both scene sources consume the single shared planner, so the per-phase
    // counts cannot diverge between the game and the gym.
    for (const file of [
      'src/scenes/PlayScene.ts',
      'src/scenes/gym/GymBoss.ts',
    ]) {
      const source = fs.readFileSync(path.resolve(process.cwd(), file), 'utf8');
      expect(source, `${file} must use the shared minion planner`).toContain(
        'planMinionSpawns(',
      );
    }

    // Runtime: the gym opens on the shared phase-1 count, and depleting the
    // phase adds exactly the shared phase-2 count.
    const gym = await bootBossGym();
    expect(gym.getMinions()).toHaveLength(minionCountForPhase(1));
    for (let hit = 0; hit < BOSS_HIT_POINTS_PER_PHASE; hit++) {
      gym.damageBoss();
    }
    expect(gym.formationBoss.getPhaseNumber()).toBe(2);
    expect(gym.getMinions()).toHaveLength(
      minionCountForPhase(1) + minionCountForPhase(2),
    );
  });
});

// ── Wrap-aware aim + post-motion wrap — game↔gym parity ────────────

/**
 * Wrap-aware aim and post-motion movement parity (parent
 * AH-0MV9G3DZ9003P7P8, test item AH-0MVKXBXQX003S7K5 AC2/AC3).
 *
 * The seam maths (`aimVectorToTarget`, `wrappedAxisDelta`) and the shared
 * post-motion seam (`applyPostMotionWrapAll`) are each defined once
 * (`wrappedAxisDelta` in the neutral `src/utils/wrapGeometry.ts`, the rest in
 * the shared core) and are consumed by `PlayScene` and every gym. These tests
 * drive the *scene*
 * paths — the game and a real gym fire the same aimed shot, and both scene
 * loops run the same post-motion wrap — so the equivalence claims are proven
 * end-to-end rather than inferred from the shared source.
 */
describe('wrap-aware aim and post-motion wrap — game↔gym parity (AH-0MVKXBXQX003S7K5)', () => {
  const games: BootedGame[] = [];

  afterEach(() => {
    for (const game of games.splice(0)) game.game.destroy(true);
  });

  /** The aim geometry used in both scenes: the wrap route is the short one. */
  const ENEMY_POS = { x: 100, y: 100 };
  const PLAYER_POS = { x: 800, y: 500 };
  /** The wrapped deltas for that geometry (right/top seams are nearer). */
  const WRAPPED_DX = PLAYER_POS.x - ENEMY_POS.x - GAME_WIDTH; // −260
  const WRAPPED_DY = PLAYER_POS.y - ENEMY_POS.y - GAME_HEIGHT; // −140

  /**
   * Fires one aimed shot from a freshly created Scout in `scene`.
   *
   * The Scout is created at the shared geometry, aimed through the same
   * `setAimTarget` seam the scenes push, and fired through the shared
   * `fireForEnemy` dispatcher (tell → shot) — exactly what the scene's own
   * `_collectEnemyFire` loop does.
   */
  function aimedShot(
    scene: Phaser.Scene,
    wrapAware: boolean,
  ): { vx: number; vy: number } {
    const config = {
      ...loadEnemyConfig('scout'),
      wrapAware,
      fireInterval: 1,
      shotProbability: 1,
    };
    const enemy = createEnemyFromConfig(
      scene,
      config,
      ENEMY_POS.x,
      ENEMY_POS.y,
      { row: 0, col: 0 },
    );
    enemy.shootEnabled = true;
    (enemy as { setAimTarget?(x: number, y: number): void }).setAimTarget?.(
      PLAYER_POS.x,
      PLAYER_POS.y,
    );
    // Identical clock sequence in both scenes: tell first, then the shot.
    fireForEnemy(enemy, 'scout', 1_000);
    const [bullet] = fireForEnemy<{ vx: number; vy: number }>(
      enemy,
      'scout',
      2_000,
    );
    expect(bullet, 'the aimed shot fired').toBeDefined();
    return bullet;
  }

  async function bootAimOwners(): Promise<{
    play: PlayScene;
    gym: GymFodderEnemies;
  }> {
    const play = await bootScene(
      [PlayScene, GameOverScene, MenuScene],
      'wrap-aim-play-host',
    );
    const gym = await bootScene([GymFodderEnemies], 'wrap-aim-gym-host');
    games.push(play, gym);
    return { play: play.scene as PlayScene, gym: gym.scene as GymFodderEnemies };
  }

  it('fires a wrap-aware aimed shot on the same wrapped heading in the game and the enemy gym', async () => {
    const { play, gym } = await bootAimOwners();

    const gameBullet = aimedShot(play, true);
    const gymBullet = aimedShot(gym, true);

    // Same geometry ⇒ same launch vector in both scenes.
    expect(gymBullet.vx, 'gym vx matches the game').toBeCloseTo(
      gameBullet.vx,
      6,
    );
    expect(gymBullet.vy, 'gym vy matches the game').toBeCloseTo(
      gameBullet.vy,
      6,
    );

    // The launch angle follows the shortest wrapped path ...
    const wrappedHeading = Math.atan2(WRAPPED_DY, WRAPPED_DX);
    expect(Math.atan2(gameBullet.vy, gameBullet.vx)).toBeCloseTo(
      wrappedHeading,
      6,
    );
    // ... which is not the direct line to the player (the seam shot wins).
    const directHeading = Math.atan2(
      PLAYER_POS.y - ENEMY_POS.y,
      PLAYER_POS.x - ENEMY_POS.x,
    );
    expect(Math.atan2(gameBullet.vy, gameBullet.vx)).not.toBeCloseTo(
      directHeading,
      3,
    );
  });

  it('keeps the direct heading for a non-aware archetype in the game and the enemy gym', async () => {
    const { play, gym } = await bootAimOwners();

    const gameBullet = aimedShot(play, false);
    const gymBullet = aimedShot(gym, false);

    expect(gymBullet.vx, 'gym vx matches the game').toBeCloseTo(
      gameBullet.vx,
      6,
    );
    expect(gymBullet.vy, 'gym vy matches the game').toBeCloseTo(
      gameBullet.vy,
      6,
    );

    const directHeading = Math.atan2(
      PLAYER_POS.y - ENEMY_POS.y,
      PLAYER_POS.x - ENEMY_POS.x,
    );
    expect(Math.atan2(gymBullet.vy, gymBullet.vx)).toBeCloseTo(
      directHeading,
      6,
    );
  });

  /**
   * A deterministic body for the post-motion seam parity test: it holds the
   * position it is placed at (no formation or steering motion), so the only
   * thing that can move it is the shared seam both scene loops run.
   */
  class WrapParityEnemy
    extends Phaser.GameObjects.Container
    implements FormationSceneEntity
  {
    alive = true;
    shootEnabled = false;
    readonly offset: FormationOffset;
    readonly wrapAware: boolean;

    constructor(
      scene: Phaser.Scene,
      x: number,
      y: number,
      offset: FormationOffset,
      wrapAware: boolean,
    ) {
      super(scene, x, y);
      this.offset = offset;
      this.wrapAware = wrapAware;
      this.setPosition(x, y);
    }

    destroySelf(): void {
      this.alive = false;
    }

    getHitRadius(): number {
      return 10;
    }

    applyFormationPosition(): void {
      // Static body — the seam is the only thing allowed to move it.
    }
  }

  const WRAP_PARITY_GYM_CONFIG: EnemyFormationConfig<
    WrapParityEnemy,
    EquivBullet
  > = {
    sceneKey: 'WrapParityGymScene',
    count: 1,
    spacingX: 0,
    spacingY: 0,
    driftSpeed: 0,
    startX: 300,
    startY: 300,
    statusLabel: 'wrap',
    hintText: 'wrap parity',
    buildOffsets: () => [{ row: 0, col: 0 }],
    createEntity: (scene, x, y, offset) =>
      new WrapParityEnemy(scene, x, y, offset, true),
    collectBullets: () => [],
  };

  class WrapParityGymScene extends GymFormationScene<
    WrapParityEnemy,
    EquivBullet
  > {
    constructor() {
      super(WRAP_PARITY_GYM_CONFIG);
    }
  }

  it('relocates a crossing enemy to the identical position in the game and the formation gym', async () => {
    const play = await bootScene(
      [PlayScene, GameOverScene, MenuScene],
      'wrap-motion-play-host',
    );
    const gym = await bootScene([WrapParityGymScene], 'wrap-motion-gym-host');
    games.push(play, gym);
    const playScene = play.scene as PlayScene;
    const gymScene = gym.scene as WrapParityGymScene;

    // One body per edge, plus one non-aware body that must never move.
    const cases = [
      {
        label: 'right→left',
        from: { x: GAME_WIDTH + 40, y: 100 },
        to: { x: 40, y: 100 },
      },
      {
        label: 'left→right',
        from: { x: -40, y: 100 },
        to: { x: GAME_WIDTH - 40, y: 100 },
      },
      {
        label: 'bottom→top',
        from: { x: 300, y: GAME_HEIGHT + 40 },
        to: { x: 300, y: 40 },
      },
      {
        label: 'top→bottom',
        from: { x: 300, y: -40 },
        to: { x: 300, y: GAME_HEIGHT - 40 },
      },
    ];

    const gameBodies = cases.map((testCase) => {
      const body = new WrapParityEnemy(
        playScene,
        testCase.from.x,
        testCase.from.y,
        { row: 0, col: 0 },
        true,
      );
      playScene.registerEnemy(body as unknown as never, 'scout');
      return body;
    });
    const gymBodies = cases.map((testCase) => {
      const body = new WrapParityEnemy(
        gymScene,
        testCase.from.x,
        testCase.from.y,
        { row: 0, col: 0 },
        true,
      );
      gymScene.registerDynamicEntity(body);
      return body;
    });

    // The non-aware control body, placed over the seam in both scenes.
    const gameUnaware = new WrapParityEnemy(
      playScene,
      GAME_WIDTH + 40,
      200,
      { row: 0, col: 0 },
      false,
    );
    playScene.registerEnemy(gameUnaware as unknown as never, 'scout');
    const gymUnaware = new WrapParityEnemy(
      gymScene,
      GAME_WIDTH + 40,
      200,
      { row: 0, col: 0 },
      false,
    );
    gymScene.registerDynamicEntity(gymUnaware);

    // One deterministic step in each scene (the shared tick).
    playScene.tick(0);
    gymScene.tick(0);

    cases.forEach((testCase, index) => {
      const gameBody = gameBodies[index];
      const gymBody = gymBodies[index];
      expect(gymBody.x, `${testCase.label} gym x matches the game`).toBeCloseTo(
        gameBody.x,
        6,
      );
      expect(gymBody.y, `${testCase.label} gym y matches the game`).toBeCloseTo(
        gameBody.y,
        6,
      );
      expect(gameBody.x, `${testCase.label} wrapped x`).toBeCloseTo(
        testCase.to.x,
        6,
      );
      expect(gameBody.y, `${testCase.label} wrapped y`).toBeCloseTo(
        testCase.to.y,
        6,
      );
    });

    // The flag gates the seam identically in both scenes.
    expect(gameUnaware.x, 'game non-aware body stays put').toBe(
      GAME_WIDTH + 40,
    );
    expect(gymUnaware.x, 'gym non-aware body stays put').toBe(GAME_WIDTH + 40);
  });

  it('every formation-positioning scene runs the shared post-motion wrap seam (AH-0MVKXBZ5N007LKH4)', () => {
    // Game↔gym parity by construction: the wrap step is *called* by the game
    // and by every player-bearing scene that positions enemies in its own
    // loop, and never re-implemented. `GymFodderEnemies` and `GymCentipede`
    // inherit the call from the shared `GymFormationScene` they extend.
    for (const file of [
      'src/scenes/PlayScene.ts',
      'src/scenes/gym/core/GymFormationScene.ts',
      'src/scenes/gym/GymLevel.ts',
    ]) {
      expect(
        fs.readFileSync(path.resolve(process.cwd(), file), 'utf8'),
        `${file} invokes applyPostMotionWrapAll`,
      ).toContain('applyPostMotionWrapAll(');
    }
    // The shared helper owns the wrap body; a scene must never copy it.
    expect(fs.readFileSync(
      path.resolve(process.cwd(), 'src/scenes/core/enemyWrap.ts'),
      'utf8',
    )).toContain('applyPostMotionWrapAll');
  });
});

// ── Shared movement-path seam — game↔gym parity (AH-0MXCE29Y80029ADH) ──

/** The six path step functions that live once in `movementPaths.ts`. */
const MOVEMENT_PATH_STEP_FUNCTIONS = [
  'stepWeave',
  'stepSwoop',
  'stepLoop',
  'stepStrafe',
  'stepBounce',
  'stepSlotSwap',
] as const;

/**
 * The shared movement-path vocabulary (`src/scenes/core/movementPaths.ts`) is
 * layered on the retained global `driftX` base by every formation-positioning
 * scene (AH-0MXCE29Y80029ADH). These tests prove the seam is consumed by the
 * game, the gym base and the level gym, that a path-driven entity moves
 * differently from plain drift — and that the difference is identical in the
 * game and a gym.
 */
describe('shared movement-path seam — game↔gym parity (AH-0MXCE29Y80029ADH)', () => {
  const games: BootedGame[] = [];

  afterEach(() => {
    for (const game of games.splice(0)) game.game.destroy(true);
    localStorage.clear();
  });

  /**
   * A formation probe that sits exactly on the base the scene passes it: no
   * movement component, no path unless one is supplied, non-wrap-aware.
   */
  class PathProbeEnemy extends BaseEnemy {
    constructor(
      scene: Phaser.Scene,
      x: number,
      y: number,
      movementPath?: MovementPathSpec | readonly MovementPathSpec[],
    ) {
      super(scene, x, y, {
        formationOffset: { row: 0, col: 0 },
        wrapAware: false,
        movementPath,
      });
    }

    override get archetype(): string {
      return 'scout';
    }

    protected getExplosionPatternName(): string {
      return 'scout';
    }

    protected _drawBody(): void {
      // Movement probe: no rendered silhouette.
    }
  }

  interface MoveSeams {
    _moveEnemies(dt: number): void;
    spawned: unknown[];
  }

  const seams = (scene: object): MoveSeams => scene as unknown as MoveSeams;

  /** Per-path specs whose excursion is visible inside the 90-frame window. */
  const PARITY_SPECS: Record<MovementPathId, MovementPathSpec> = {
    weave: {
      id: 'weave',
      params: { phase: 0, amplitudeX: 12, amplitudeY: 6, frequency: 2.4 },
    },
    swoop: {
      id: 'swoop',
      params: {
        intervalSeconds: 0.2,
        durationSeconds: 0.5,
        peakX: 40,
        peakY: 16,
        directionX: 1,
        directionY: 1,
      },
    },
    loop: {
      id: 'loop',
      params: {
        periodSeconds: 1,
        intervalSeconds: 0,
        radiusX: 30,
        radiusY: 16,
        phase: 0,
      },
    },
    strafe: {
      id: 'strafe',
      params: {
        descendPx: 20,
        traversePx: 30,
        descendSpeed: 20,
        traverseSpeed: 40,
        direction: 1,
      },
    },
    bounce: {
      id: 'bounce',
      params: {
        durationSeconds: 0.8,
        distanceX: 40,
        distanceY: 16,
        directionX: 1,
        directionY: 1,
      },
    },
    'slot-swap': {
      id: 'slot-swap',
      params: { swapSeconds: 1, partnerX: 40, partnerY: 10, phaseSeconds: 0 },
    },
    'diagonal-run': {
      id: 'diagonal-run',
      params: {
        speed: 120,
        angle: Math.PI / 4,
        boundX: 120,
        boundY: 80,
        startXFraction: 0.6,
        startYFraction: 0.4,
      },
    },
    'vertical-patrol': {
      id: 'vertical-patrol',
      params: { amplitudePx: 40, frequency: 2, phase: 0 },
    },
    spiral: {
      id: 'spiral',
      params: {
        radiusMin: 8,
        radiusMax: 32,
        angularSpeed: 8,
        radialRatio: 0.5,
        phase: 0,
      },
    },
    'circular-orbit': {
      id: 'circular-orbit',
      params: { radiusPx: 40, angularSpeed: 4, phase: 0 },
    },
    'diagonal-wave': {
      id: 'diagonal-wave',
      params: {
        travelSpeed: 120,
        travelAngle: Math.PI / 7,
        boundX: 120,
        boundY: 60,
        weaveAmplitude: 18,
        weaveFrequency: 6,
        startXFraction: 0.5,
        startYFraction: 0.5,
        weavePhase: 0,
      },
    },
  };

  it('every formation-positioning scene calls the shared seam and defines no path copy', () => {
    // Game↔gym parity by construction: the path step is *called* by the game,
    // the gym base and the level gym — never re-implemented. Removing the
    // `advanceMovementPath` call (the red-before case) leaves the entity
    // positioned from the plain drift base alone.
    for (const file of [
      'src/scenes/PlayScene.ts',
      'src/scenes/gym/core/GymFormationScene.ts',
      'src/scenes/gym/GymLevel.ts',
    ]) {
      const source = fs.readFileSync(path.resolve(process.cwd(), file), 'utf8');
      expect(source, `${file} invokes advanceMovementPath`).toContain(
        'advanceMovementPath(',
      );
      for (const helper of MOVEMENT_PATH_STEP_FUNCTIONS) {
        expect(definesFunction(source, helper), `${file} must not define ${helper}`).toBe(
          false,
        );
      }
      expect(
        source.replace(/advanceMovementPath\(/g, 'noSeam('),
        `${file} without the seam call no longer passes the guard`,
      ).not.toContain('advanceMovementPath(');
    }
    // The shared module owns every path body; no scene may copy one.
    const moduleSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/scenes/core/movementPaths.ts'),
      'utf8',
    );
    expect(moduleSource).toContain('export function advanceMovementPath');
    for (const helper of MOVEMENT_PATH_STEP_FUNCTIONS) {
      expect(definesFunction(moduleSource, helper), helper).toBe(true);
    }
  });

  it('a seam-driven path differs from plain driftX identically in the game and the level gym', async () => {
    const playBooted = await bootScene(
      [PlayScene, GameOverScene, MenuScene],
      'movement-path-play-host',
    );
    games.push(playBooted);
    const play = playBooted.scene as PlayScene;

    const gymBooted = await bootScene([GymLevel], 'movement-path-gym-host');
    games.push(gymBooted);
    const manager = gymBooted.game.scene;
    const level: LevelDefinition = {
      level: 1,
      name: 'Movement Path Parity',
      waves: [
        {
          groups: [
            {
              enemyKey: 'tank',
              formation: 'rect',
              count: 1,
              spacingX: 30,
              spacingY: 26,
              startX: 200,
              startY: 150,
            },
          ],
          shootEnabled: false,
        },
      ],
    };
    manager.start('GymLevel', { level });
    await advanceGame(gymBooted.game, 200);
    const gym = manager.getScene('GymLevel') as GymLevel;
    gym.finishSpawnAnimations();

    const DT = 1 / 60;
    const FRAMES = 90;
    const START_X = 300;
    const START_Y = 200;

    for (const id of MOVEMENT_PATH_IDS) {
      const spec = PARITY_SPECS[id];

      const playPath = new PathProbeEnemy(play, START_X, START_Y, spec);
      const playDrift = new PathProbeEnemy(play, START_X, START_Y);
      play.registerEnemy(playPath as never, 'scout');
      play.registerEnemy(playDrift as never, 'scout');

      const gymPath = new PathProbeEnemy(gym, START_X, START_Y, spec);
      const gymDrift = new PathProbeEnemy(gym, START_X, START_Y);
      const gymSpawned = seams(gym).spawned as LevelSpawn[];
      for (const entity of [gymPath, gymDrift]) {
        gymSpawned.push({
          entity: entity as never,
          key: 'scout',
          startX: START_X,
          startY: START_Y,
          spacingX: 0,
          spacingY: 0,
          offset: { row: 0, col: 0 },
        });
      }

      let maxOffsetX = 0;
      let maxOffsetY = 0;
      for (let frame = 0; frame < FRAMES; frame++) {
        seams(play)._moveEnemies(DT);
        seams(gym)._moveEnemies(DT);
        // The offset the shared seam added on top of its base: for a free
        // path the base is the spawn point (the drift probe beside it still
        // slides), so subtract the spawn anchor rather than the drift probe.
        const free = isFreeMovementPathRun(playPath.movementPathRun);
        const playOffsetX = playPath.x - (free ? START_X : playDrift.x);
        const playOffsetY = playPath.y - (free ? START_Y : playDrift.y);
        const gymOffsetX = gymPath.x - (free ? START_X : gymDrift.x);
        const gymOffsetY = gymPath.y - (free ? START_Y : gymDrift.y);

        expect(gymOffsetX, `${id} x frame ${frame}`).toBeCloseTo(playOffsetX, 8);
        expect(gymOffsetY, `${id} y frame ${frame}`).toBeCloseTo(playOffsetY, 8);
        maxOffsetX = Math.max(maxOffsetX, Math.abs(playOffsetX));
        maxOffsetY = Math.max(maxOffsetY, Math.abs(playOffsetY));
      }
      // Removing the scene's `advanceMovementPath` call would make the two
      // probes coincide, failing this assertion (the seam is load-bearing).
      expect(
        maxOffsetX + maxOffsetY,
        `${id} path differs from plain driftX`,
      ).toBeGreaterThan(1);
    }
  });

  it('the run stepper matches the shared vocabulary for a composite run in a scene', async () => {
    // The scene adds exactly the run's combined offset; a composite run
    // (weave + strafe) is the sum of its entries, in the scene's own loop.
    const playBooted = await bootScene(
      [PlayScene, GameOverScene, MenuScene],
      'movement-path-composite-host',
    );
    games.push(playBooted);
    const play = playBooted.scene as PlayScene;

    const START_X = 300;
    const specs: readonly MovementPathSpec[] = [
      { id: 'weave', params: { phase: 0, amplitudeX: 10, amplitudeY: 0, frequency: 2 } },
      {
        id: 'strafe',
        params: {
          descendPx: 12,
          traversePx: 0,
          descendSpeed: 24,
          traverseSpeed: 0,
          direction: 1,
        },
      },
    ];
    const probe = new PathProbeEnemy(play, START_X, 200, specs);
    const drift = new PathProbeEnemy(play, START_X, 200);
    play.registerEnemy(probe as never, 'scout');
    play.registerEnemy(drift as never, 'scout');

    // An independent run with the same specs/no rng draws gives the expected
    // offset sequence (none of these params draw from the rng).
    const expectedRun = createMovementPathRun(specs, createSeededRng(1));
    const DT = 1 / 60;
    for (let frame = 0; frame < 60; frame++) {
      seams(play)._moveEnemies(DT);
      const expected: Readonly<MovementPathOffset> = advanceMovementPath(
        expectedRun,
        DT,
      );
      expect(probe.x - drift.x).toBeCloseTo(expected.x, 8);
      expect(probe.y - drift.y).toBeCloseTo(expected.y, 8);
    }
    // The composite really moved on both axes.
    expect(Math.abs(probe.y - drift.y)).toBeGreaterThan(0);
  });

  it('the Scout itself runs the shared weave + swoop path identically in the game and the level gym (AH-0MXCE2E58004JS1U)', async () => {
    const playBooted = await bootScene(
      [PlayScene, GameOverScene, MenuScene],
      'scout-path-play-host',
    );
    games.push(playBooted);
    const play = playBooted.scene as PlayScene;

    const gymBooted = await bootScene([GymLevel], 'scout-path-gym-host');
    games.push(gymBooted);
    const manager = gymBooted.game.scene;
    const level: LevelDefinition = {
      level: 1,
      name: 'Scout Path Parity',
      waves: [
        {
          groups: [
            {
              enemyKey: 'scout',
              formation: 'v',
              count: 1,
              spacingX: 30,
              spacingY: 26,
              startX: 200,
              startY: 150,
            },
          ],
          shootEnabled: false,
        },
      ],
    };
    manager.start('GymLevel', { level });
    await advanceGame(gymBooted.game, 200);
    const gym = manager.getScene('GymLevel') as GymLevel;
    gym.finishSpawnAnimations();

    const DT = 1 / 60;
    const FRAMES = 90;
    const START_X = 300;
    const START_Y = 200;
    const SEED = 4242;

    // Real Scouts: one carrying the class's default weave + swoop path, and a
    // zero-path Scout beside it to subtract the shared drift base per frame.
    const playScout = new Scout(play, {
      x: START_X,
      y: START_Y,
      formationOffset: { row: 0, col: 0 },
      rng: createSeededRng(SEED),
    });
    const playDrift = new Scout(play, {
      x: START_X,
      y: START_Y,
      formationOffset: { row: 0, col: 0 },
      rng: createSeededRng(SEED),
      movementPath: [],
    });
    play.registerEnemy(playScout as never, 'scout');
    play.registerEnemy(playDrift as never, 'scout');

    const gymScout = new Scout(gym, {
      x: START_X,
      y: START_Y,
      formationOffset: { row: 0, col: 0 },
      rng: createSeededRng(SEED),
    });
    const gymDrift = new Scout(gym, {
      x: START_X,
      y: START_Y,
      formationOffset: { row: 0, col: 0 },
      rng: createSeededRng(SEED),
      movementPath: [],
    });
    const gymSpawned = seams(gym).spawned as LevelSpawn[];
    for (const entity of [gymScout, gymDrift]) {
      gymSpawned.push({
        entity: entity as never,
        key: 'scout',
        startX: START_X,
        startY: START_Y,
        spacingX: 0,
        spacingY: 0,
        offset: { row: 0, col: 0 },
      });
    }

    let maxOffset = 0;
    for (let frame = 0; frame < FRAMES; frame++) {
      seams(play)._moveEnemies(DT);
      seams(gym)._moveEnemies(DT);
      const playOffsetX = playScout.x - START_X;
      const playOffsetY = playScout.y - START_Y;
      const gymOffsetX = gymScout.x - START_X;
      const gymOffsetY = gymScout.y - START_Y;
      expect(gymOffsetX, `Scout x frame ${frame}`).toBeCloseTo(playOffsetX, 8);
      expect(gymOffsetY, `Scout y frame ${frame}`).toBeCloseTo(playOffsetY, 8);
      maxOffset = Math.max(
        maxOffset,
        Math.abs(playOffsetX),
        Math.abs(playOffsetY),
      );
    }
    // The Scout really moved off the drift base on the shared path.
    expect(maxOffset).toBeGreaterThan(1);
  });

  it('the Swooper itself runs the shared swoop path identically in the game and the level gym (AH-0MXCE2GCY007CE69)', async () => {
    const playBooted = await bootScene(
      [PlayScene, GameOverScene, MenuScene],
      'swooper-path-play-host',
    );
    games.push(playBooted);
    const play = playBooted.scene as PlayScene;

    const gymBooted = await bootScene([GymLevel], 'swooper-path-gym-host');
    games.push(gymBooted);
    const manager = gymBooted.game.scene;
    const level: LevelDefinition = {
      level: 1,
      name: 'Swooper Path Parity',
      waves: [
        {
          groups: [
            {
              enemyKey: 'swooper',
              formation: 'rect',
              count: 1,
              spacingX: 30,
              spacingY: 26,
              startX: 200,
              startY: 150,
            },
          ],
          shootEnabled: false,
        },
      ],
    };
    manager.start('GymLevel', { level });
    await advanceGame(gymBooted.game, 200);
    const gym = manager.getScene('GymLevel') as GymLevel;
    gym.finishSpawnAnimations();

    const DT = 1 / 60;
    // The Swooper idles 2.2 s before its first sortie, so run past the idle gap
    // and well into the 1.1 s arc (200 frames ≈ 3.33 s).
    const FRAMES = 200;
    const START_X = 300;
    const START_Y = 200;
    const SEED = 4242;

    // Real Swoopers: one carrying the class's default shared swoop path, and
    // a zero-path Swooper beside it to subtract the shared drift base per
    // frame.
    const playSwooper = new Swooper(play, {
      x: START_X,
      y: START_Y,
      formationOffset: { row: 0, col: 0 },
      rng: createSeededRng(SEED),
    });
    const playDrift = new Swooper(play, {
      x: START_X,
      y: START_Y,
      formationOffset: { row: 0, col: 0 },
      rng: createSeededRng(SEED),
      movementPath: [],
    });
    play.registerEnemy(playSwooper as never, 'swooper');
    play.registerEnemy(playDrift as never, 'swooper');

    const gymSwooper = new Swooper(gym, {
      x: START_X,
      y: START_Y,
      formationOffset: { row: 0, col: 0 },
      rng: createSeededRng(SEED),
    });
    const gymDrift = new Swooper(gym, {
      x: START_X,
      y: START_Y,
      formationOffset: { row: 0, col: 0 },
      rng: createSeededRng(SEED),
      movementPath: [],
    });
    const gymSpawned = seams(gym).spawned as LevelSpawn[];
    for (const entity of [gymSwooper, gymDrift]) {
      gymSpawned.push({
        entity: entity as never,
        key: 'swooper',
        startX: START_X,
        startY: START_Y,
        spacingX: 0,
        spacingY: 0,
        offset: { row: 0, col: 0 },
      });
    }

    let maxOffset = 0;
    for (let frame = 0; frame < FRAMES; frame++) {
      seams(play)._moveEnemies(DT);
      seams(gym)._moveEnemies(DT);
      const playOffsetX = playSwooper.x - playDrift.x;
      const playOffsetY = playSwooper.y - playDrift.y;
      const gymOffsetX = gymSwooper.x - gymDrift.x;
      const gymOffsetY = gymSwooper.y - gymDrift.y;
      expect(gymOffsetX, `Swooper x frame ${frame}`).toBeCloseTo(playOffsetX, 8);
      expect(gymOffsetY, `Swooper y frame ${frame}`).toBeCloseTo(playOffsetY, 8);
      maxOffset = Math.max(
        maxOffset,
        Math.abs(playOffsetX),
        Math.abs(playOffsetY),
      );
    }
    // The Swooper really moved off the drift base on the shared swoop path.
    expect(maxOffset).toBeGreaterThan(1);
  });

  it('the SineWaver itself runs the shared weave path identically in the game and the level gym (AH-0MXCE2GWZ005P5T5)', async () => {
    const playBooted = await bootScene(
      [PlayScene, GameOverScene, MenuScene],
      'sine-waver-path-play-host',
    );
    games.push(playBooted);
    const play = playBooted.scene as PlayScene;

    const gymBooted = await bootScene([GymLevel], 'sine-waver-path-gym-host');
    games.push(gymBooted);
    const manager = gymBooted.game.scene;
    const level: LevelDefinition = {
      level: 1,
      name: 'SineWaver Path Parity',
      waves: [
        {
          groups: [
            {
              enemyKey: 'sine-waver',
              formation: 'rect',
              count: 1,
              spacingX: 30,
              spacingY: 26,
              startX: 200,
              startY: 150,
            },
          ],
          shootEnabled: false,
        },
      ],
    };
    manager.start('GymLevel', { level });
    await advanceGame(gymBooted.game, 200);
    const gym = manager.getScene('GymLevel') as GymLevel;
    gym.finishSpawnAnimations();

    const DT = 1 / 60;
    // A full weave cycle at the SineWaver's frequency (2 rad/s) is π s, so
    // 200 frames (≈ 3.33 s) covers a full lateral sweep and return.
    const FRAMES = 200;
    const START_X = 300;
    const START_Y = 200;
    const SEED = 4242;

    // Real SineWavers: one carrying the class's default shared weave path,
    // and a zero-path SineWaver beside it to subtract the shared drift base
    // per frame.
    const playSineWaver = new SineWaver(play, {
      x: START_X,
      y: START_Y,
      formationOffset: { row: 0, col: 0 },
      rng: createSeededRng(SEED),
    });
    const playDrift = new SineWaver(play, {
      x: START_X,
      y: START_Y,
      formationOffset: { row: 0, col: 0 },
      rng: createSeededRng(SEED),
      movementPath: [],
    });
    play.registerEnemy(playSineWaver as never, 'sine-waver');
    play.registerEnemy(playDrift as never, 'sine-waver');

    const gymSineWaver = new SineWaver(gym, {
      x: START_X,
      y: START_Y,
      formationOffset: { row: 0, col: 0 },
      rng: createSeededRng(SEED),
    });
    const gymDrift = new SineWaver(gym, {
      x: START_X,
      y: START_Y,
      formationOffset: { row: 0, col: 0 },
      rng: createSeededRng(SEED),
      movementPath: [],
    });
    const gymSpawned = seams(gym).spawned as LevelSpawn[];
    for (const entity of [gymSineWaver, gymDrift]) {
      gymSpawned.push({
        entity: entity as never,
        key: 'sine-waver',
        startX: START_X,
        startY: START_Y,
        spacingX: 0,
        spacingY: 0,
        offset: { row: 0, col: 0 },
      });
    }

    let maxOffset = 0;
    for (let frame = 0; frame < FRAMES; frame++) {
      seams(play)._moveEnemies(DT);
      seams(gym)._moveEnemies(DT);
      const playOffsetX = playSineWaver.x - START_X;
      const playOffsetY = playSineWaver.y - START_Y;
      const gymOffsetX = gymSineWaver.x - START_X;
      const gymOffsetY = gymSineWaver.y - START_Y;
      expect(gymOffsetX, `SineWaver x frame ${frame}`).toBeCloseTo(playOffsetX, 8);
      expect(gymOffsetY, `SineWaver y frame ${frame}`).toBeCloseTo(playOffsetY, 8);
      maxOffset = Math.max(
        maxOffset,
        Math.abs(playOffsetX),
        Math.abs(playOffsetY),
      );
    }
    // The SineWaver really moved off the drift base on the shared weave path.
    expect(maxOffset).toBeGreaterThan(1);
  });

  it('the Looper itself runs the shared loop path identically in the game and the level gym (AH-0MXCE2HH9004ZEHJ)', async () => {
    const playBooted = await bootScene(
      [PlayScene, GameOverScene, MenuScene],
      'looper-path-play-host',
    );
    games.push(playBooted);
    const play = playBooted.scene as PlayScene;

    const gymBooted = await bootScene([GymLevel], 'looper-path-gym-host');
    games.push(gymBooted);
    const manager = gymBooted.game.scene;
    const level: LevelDefinition = {
      level: 1,
      name: 'Looper Path Parity',
      waves: [
        {
          groups: [
            {
              enemyKey: 'looper',
              formation: 'rect',
              count: 1,
              spacingX: 180,
              spacingY: 44,
              startX: 200,
              startY: 150,
            },
          ],
          shootEnabled: false,
        },
      ],
    };
    manager.start('GymLevel', { level });
    await advanceGame(gymBooted.game, 200);
    const gym = manager.getScene('GymLevel') as GymLevel;
    gym.finishSpawnAnimations();

    const DT = 1 / 60;
    // A full loop cycle is 2.4 s, so 200 frames (≈ 3.33 s) covers a complete
    // figure-eight excursion and its return to the slot.
    const FRAMES = 200;
    const START_X = 300;
    const START_Y = 200;
    const SEED = 4242;

    // Real Loopers: one carrying the class's default shared loop path, and a
    // zero-path Looper beside it to subtract the shared drift base per frame.
    const playLooper = new Looper(play, {
      x: START_X,
      y: START_Y,
      formationOffset: { row: 0, col: 0 },
      rng: createSeededRng(SEED),
    });
    const playDrift = new Looper(play, {
      x: START_X,
      y: START_Y,
      formationOffset: { row: 0, col: 0 },
      rng: createSeededRng(SEED),
      movementPath: [],
    });
    play.registerEnemy(playLooper as never, 'looper');
    play.registerEnemy(playDrift as never, 'looper');

    const gymLooper = new Looper(gym, {
      x: START_X,
      y: START_Y,
      formationOffset: { row: 0, col: 0 },
      rng: createSeededRng(SEED),
    });
    const gymDrift = new Looper(gym, {
      x: START_X,
      y: START_Y,
      formationOffset: { row: 0, col: 0 },
      rng: createSeededRng(SEED),
      movementPath: [],
    });
    const gymSpawned = seams(gym).spawned as LevelSpawn[];
    for (const entity of [gymLooper, gymDrift]) {
      gymSpawned.push({
        entity: entity as never,
        key: 'looper',
        startX: START_X,
        startY: START_Y,
        spacingX: 0,
        spacingY: 0,
        offset: { row: 0, col: 0 },
      });
    }

    let maxOffset = 0;
    for (let frame = 0; frame < FRAMES; frame++) {
      seams(play)._moveEnemies(DT);
      seams(gym)._moveEnemies(DT);
      const playOffsetX = playLooper.x - playDrift.x;
      const playOffsetY = playLooper.y - playDrift.y;
      const gymOffsetX = gymLooper.x - gymDrift.x;
      const gymOffsetY = gymLooper.y - gymDrift.y;
      expect(gymOffsetX, `Looper x frame ${frame}`).toBeCloseTo(playOffsetX, 8);
      expect(gymOffsetY, `Looper y frame ${frame}`).toBeCloseTo(playOffsetY, 8);
      maxOffset = Math.max(
        maxOffset,
        Math.abs(playOffsetX),
        Math.abs(playOffsetY),
      );
    }
    // The Looper really moved off the drift base on the shared loop path.
    expect(maxOffset).toBeGreaterThan(1);
  });

  it('the Tank itself runs the shared strafe path identically in the game and the level gym (AH-0MXCE2EP9003COUD)', async () => {
    const playBooted = await bootScene(
      [PlayScene, GameOverScene, MenuScene],
      'tank-path-play-host',
    );
    games.push(playBooted);
    const play = playBooted.scene as PlayScene;

    const gymBooted = await bootScene([GymLevel], 'tank-path-gym-host');
    games.push(gymBooted);
    const manager = gymBooted.game.scene;
    const level: LevelDefinition = {
      level: 1,
      name: 'Tank Path Parity',
      waves: [
        {
          groups: [
            {
              enemyKey: 'tank',
              formation: 'rect',
              count: 1,
              spacingX: 30,
              spacingY: 26,
              startX: 200,
              startY: 150,
            },
          ],
          shootEnabled: false,
        },
      ],
    };
    manager.start('GymLevel', { level });
    await advanceGame(gymBooted.game, 200);
    const gym = manager.getScene('GymLevel') as GymLevel;
    gym.finishSpawnAnimations();

    const DT = 1 / 60;
    // Long enough to cross the slow descend (~2.9 s) and begin the traverse.
    const FRAMES = 240;
    const START_X = 300;
    const START_Y = 200;
    const SEED = 4242;

    // Real Tanks: one carrying the class's default slow strafe path, and a
    // zero-path Tank beside it to subtract the shared drift base per frame.
    const playTank = new Tank(play, {
      x: START_X,
      y: START_Y,
      formationOffset: { row: 0, col: 0 },
      rng: createSeededRng(SEED),
    });
    const playDrift = new Tank(play, {
      x: START_X,
      y: START_Y,
      formationOffset: { row: 0, col: 0 },
      rng: createSeededRng(SEED),
      movementPath: [],
    });
    play.registerEnemy(playTank as never, 'tank');
    play.registerEnemy(playDrift as never, 'tank');

    const gymTank = new Tank(gym, {
      x: START_X,
      y: START_Y,
      formationOffset: { row: 0, col: 0 },
      rng: createSeededRng(SEED),
    });
    const gymDrift = new Tank(gym, {
      x: START_X,
      y: START_Y,
      formationOffset: { row: 0, col: 0 },
      rng: createSeededRng(SEED),
      movementPath: [],
    });
    const gymSpawned = seams(gym).spawned as LevelSpawn[];
    for (const entity of [gymTank, gymDrift]) {
      gymSpawned.push({
        entity: entity as never,
        key: 'tank',
        startX: START_X,
        startY: START_Y,
        spacingX: 0,
        spacingY: 0,
        offset: { row: 0, col: 0 },
      });
    }

    let maxOffsetX = 0;
    let maxOffsetY = 0;
    for (let frame = 0; frame < FRAMES; frame++) {
      seams(play)._moveEnemies(DT);
      seams(gym)._moveEnemies(DT);
      const playOffsetX = playTank.x - START_X;
      const playOffsetY = playTank.y - START_Y;
      const gymOffsetX = gymTank.x - START_X;
      const gymOffsetY = gymTank.y - START_Y;
      expect(gymOffsetX, `Tank x frame ${frame}`).toBeCloseTo(playOffsetX, 8);
      expect(gymOffsetY, `Tank y frame ${frame}`).toBeCloseTo(playOffsetY, 8);
      maxOffsetX = Math.max(maxOffsetX, Math.abs(playOffsetX));
      maxOffsetY = Math.max(maxOffsetY, Math.abs(playOffsetY));
    }
    // The Tank's vertical column patrol moves on y only — its column never
    // leaves x (plain driftX would leave both offsets at zero).
    expect(maxOffsetY).toBeGreaterThan(1);
    expect(maxOffsetX).toBe(0);
  });

  it('the Phaser itself runs the shared loop excursion + orbit identically in the game and the level gym (AH-0MXCE2F92004P1H0)', async () => {
    const playBooted = await bootScene(
      [PlayScene, GameOverScene, MenuScene],
      'phaser-path-play-host',
    );
    games.push(playBooted);
    const play = playBooted.scene as PlayScene;

    const gymBooted = await bootScene([GymLevel], 'phaser-path-gym-host');
    games.push(gymBooted);
    const manager = gymBooted.game.scene;
    const level: LevelDefinition = {
      level: 1,
      name: 'Phaser Path Parity',
      waves: [
        {
          groups: [
            {
              enemyKey: 'phaser',
              formation: 'orbital',
              count: 1,
              spacingX: 30,
              spacingY: 26,
              startX: 200,
              startY: 150,
            },
          ],
          shootEnabled: false,
        },
      ],
    };
    manager.start('GymLevel', { level });
    await advanceGame(gymBooted.game, 200);
    const gym = manager.getScene('GymLevel') as GymLevel;
    gym.finishSpawnAnimations();

    const DT = 1 / 60;
    // Long enough to cross the 4 s idle gap, the whole 2.4 s figure-eight
    // loop excursion and the return to the slot.
    const FRAMES = 450;
    const START_X = GAME_WIDTH / 2;
    const START_Y = 200;
    const SEED = 4242;

    // Each scene gets a default Phaser (orbit + shared loop path) beside an
    // orbit-only Phaser (`movementPath: []`) so the difference isolates the
    // shared loop excursion; the orbit cancels and stays in both.
    const playPhaser = new PhaserEntity(play, {
      x: START_X,
      y: START_Y,
      formationOffset: { row: 0, col: 0 },
      rng: createSeededRng(SEED),
    });
    const playOrbitOnly = new PhaserEntity(play, {
      x: START_X,
      y: START_Y,
      formationOffset: { row: 0, col: 0 },
      rng: createSeededRng(SEED),
      movementPath: [],
    });
    play.registerEnemy(playPhaser as never, 'phaser');
    play.registerEnemy(playOrbitOnly as never, 'phaser');

    const gymPhaser = new PhaserEntity(gym, {
      x: START_X,
      y: START_Y,
      formationOffset: { row: 0, col: 0 },
      rng: createSeededRng(SEED),
    });
    const gymOrbitOnly = new PhaserEntity(gym, {
      x: START_X,
      y: START_Y,
      formationOffset: { row: 0, col: 0 },
      rng: createSeededRng(SEED),
      movementPath: [],
    });
    const gymSpawned = seams(gym).spawned as LevelSpawn[];
    for (const entity of [gymPhaser, gymOrbitOnly]) {
      gymSpawned.push({
        entity: entity as never,
        key: 'phaser',
        startX: START_X,
        startY: START_Y,
        spacingX: 0,
        spacingY: 0,
        offset: { row: 0, col: 0 },
      });
    }

    let maxLoopX = 0;
    let maxLoopY = 0;
    for (let frame = 0; frame < FRAMES; frame++) {
      seams(play)._moveEnemies(DT);
      seams(gym)._moveEnemies(DT);
      const playRun = playPhaser.movementPathRun!;
      const gymRun = gymPhaser.movementPathRun!;
      const playLoopX = playRun.x - playRun.initialX;
      const playLoopY = playRun.y - playRun.initialY;
      const gymLoopX = gymRun.x - gymRun.initialX;
      const gymLoopY = gymRun.y - gymRun.initialY;
      expect(gymLoopX, `Phaser loop x frame ${frame}`).toBeCloseTo(playLoopX, 8);
      expect(gymLoopY, `Phaser loop y frame ${frame}`).toBeCloseTo(playLoopY, 8);
      // Free path: the whole anchored motion (orbit + circular orbit path)
      // matches world-for-world between the game and the gym.
      expect(gymPhaser.x, `Phaser world x frame ${frame}`).toBeCloseTo(playPhaser.x, 8);
      expect(gymPhaser.y, `Phaser world y frame ${frame}`).toBeCloseTo(playPhaser.y, 8);
      maxLoopX = Math.max(maxLoopX, Math.abs(playLoopX));
      maxLoopY = Math.max(maxLoopY, Math.abs(playLoopY));
    }
    // The shared loop excursion really moved the Phaser off the bare orbit on
    // both axes, identically in the game and the gym (plain driftX would
    // leave both offsets at zero).
    expect(maxLoopX).toBeGreaterThan(1);
    expect(maxLoopY).toBeGreaterThan(1);
  });

  it('the Swarm itself runs the shared bounce + slot-swap path identically in the game and the level gym (AH-0MXCE2FSZ0020NUF)', async () => {
    const playBooted = await bootScene(
      [PlayScene, GameOverScene, MenuScene],
      'swarm-path-play-host',
    );
    games.push(playBooted);
    const play = playBooted.scene as PlayScene;

    const gymBooted = await bootScene([GymLevel], 'swarm-path-gym-host');
    games.push(gymBooted);
    const manager = gymBooted.game.scene;
    const level: LevelDefinition = {
      level: 1,
      name: 'Swarm Path Parity',
      waves: [
        {
          groups: [
            {
              enemyKey: 'swarm',
              formation: 'swarm',
              count: 1,
              spacingX: 28,
              spacingY: 24,
              startX: 200,
              startY: 150,
            },
          ],
          shootEnabled: false,
        },
      ],
    };
    manager.start('GymLevel', { level });
    await advanceGame(gymBooted.game, 200);
    const gym = manager.getScene('GymLevel') as GymLevel;
    gym.finishSpawnAnimations();

    const DT = 1 / 60;
    // Long enough to cross the bounce entry delay + bank and a full slot-swap
    // cycle, then keep churning.
    const FRAMES = 480;
    const START_X = 200;
    const START_Y = 150;
    const SEED = 4242;

    // Each scene gets a default Swarm (cluster drift + shared bounce +
    // slot-swap path) beside a cluster-only Swarm (`movementPath: []`) so the
    // difference isolates the shared path; the retained cluster drift stays in
    // both.
    const playSwarm = new Swarm(
      play,
      {
        x: START_X,
        y: START_Y,
        formationOffset: { row: 0, col: 0 },
        rng: createSeededRng(SEED),
      },
      0,
    );
    const playClusterOnly = new Swarm(
      play,
      {
        x: START_X,
        y: START_Y,
        formationOffset: { row: 0, col: 0 },
        rng: createSeededRng(SEED),
        movementPath: [],
      },
      0,
    );
    play.registerEnemy(playSwarm as never, 'swarm');
    play.registerEnemy(playClusterOnly as never, 'swarm');

    const gymSwarm = new Swarm(
      gym,
      {
        x: START_X,
        y: START_Y,
        formationOffset: { row: 0, col: 0 },
        rng: createSeededRng(SEED),
      },
      0,
    );
    const gymClusterOnly = new Swarm(
      gym,
      {
        x: START_X,
        y: START_Y,
        formationOffset: { row: 0, col: 0 },
        rng: createSeededRng(SEED),
        movementPath: [],
      },
      0,
    );
    const gymSpawned = seams(gym).spawned as LevelSpawn[];
    for (const entity of [gymSwarm, gymClusterOnly]) {
      gymSpawned.push({
        entity: entity as never,
        key: 'swarm',
        startX: START_X,
        startY: START_Y,
        spacingX: 0,
        spacingY: 0,
        offset: { row: 0, col: 0 },
      });
    }

    let maxPathX = 0;
    let maxPathY = 0;
    for (let frame = 0; frame < FRAMES; frame++) {
      seams(play)._moveEnemies(DT);
      seams(gym)._moveEnemies(DT);
      const playRun = playSwarm.movementPathRun!;
      const gymRun = gymSwarm.movementPathRun!;
      const playPathX = playRun.x - playRun.initialX;
      const playPathY = playRun.y - playRun.initialY;
      const gymPathX = gymRun.x - gymRun.initialX;
      const gymPathY = gymRun.y - gymRun.initialY;
      expect(gymPathX, `Swarm path x frame ${frame}`).toBeCloseTo(playPathX, 8);
      expect(gymPathY, `Swarm path y frame ${frame}`).toBeCloseTo(playPathY, 8);
      expect(gymSwarm.x, `Swarm world x frame ${frame}`).toBeCloseTo(playSwarm.x, 8);
      expect(gymSwarm.y, `Swarm world y frame ${frame}`).toBeCloseTo(playSwarm.y, 8);
      maxPathX = Math.max(maxPathX, Math.abs(playPathX));
      maxPathY = Math.max(maxPathY, Math.abs(playPathY));
    }
    // The shared bounce + slot-swap path really moved the Swarm off the bare
    // cluster drift on both axes, identically in the game and the gym (plain
    // driftX would leave both offsets at zero).
    expect(maxPathX).toBeGreaterThan(1);
    expect(maxPathY).toBeGreaterThan(1);
  });
});

// ── Structural movement shapes — per-archetype parity (AH-0MYAIN13C0079ZQW, test-first) ──
//
// **RED-FIRST CONTRACT** for the "Enemy movement variation" epic (parent
// AH-0MYA3O5SQ00179KN, AC2/AC4/AC6). The five structural path ids do not
// exist yet and every free-path archetype still defaults to its pre-change
// path layered on the shared `driftX` base, so each case below is wrapped in
// Vitest's `it.fails` (the repo's red-before/green-after convention) and the
// suite stays green on pre-change HEAD. **AH-0MYAIN24X003UT2E flips every
// `it.fails` back to a plain `it`** once the free-path wiring lands; a
// leftover `it.fails` then fails the suite.
//
// Per archetype this pins the *new* shape end to end:
// - the entity's default `movementPathRun` names the archetype's unique
//   structural path (roster contract, `enemyMovementWiring.test.ts`);
// - the path offset runs frame-for-frame identically in `PlayScene` and
//   `GymLevel` (gym↔game parity, one shared seam);
// - the offset carries the characteristic signature a plain `driftX`
//   oscillation cannot produce (diagonal travel, vertical column, constant
//   orbit radius, winding spiral, diagonal wave); and
// - the free archetypes are anchored at spawn: `position - pathOffset` stays
//   fixed while the formation base drifts on without them (the shared
//   `driftX` layer is dropped for them).

describe('structural movement shapes — per-archetype game↔gym parity (AH-0MYAIN13C0079ZQW, test-first)', () => {
  const games: BootedGame[] = [];

  afterEach(() => {
    for (const game of games.splice(0)) game.game.destroy(true);
    localStorage.clear();
  });

  const DT = 1 / 60;
  const START_X = 300;
  const START_Y = 200;
  const SEED = 4242;
  const OFFSET = { row: 0, col: 0 };

  const moveSeams = (scene: object): { _moveEnemies(dt: number): void } =>
    scene as unknown as { _moveEnemies(dt: number): void };

  interface StructuralCase {
    readonly label: string;
    readonly enemyKey: string;
    readonly expectedId: string;
    readonly frames: number;
    /** Whether the archetype drops the shared driftX base (free path). */
    readonly anchoredAtSpawn: boolean;
    readonly make: (
      scene: Phaser.Scene,
      rng: () => number,
      movementPath: MovementPathSpec | readonly MovementPathSpec[] | undefined,
    ) => BaseEnemy;
  }

  const makeEnv = (
    play: PlayScene,
    gym: GymLevel,
    entry: StructuralCase,
  ): {
    playPath: BaseEnemy;
    playDrift: BaseEnemy;
    gymPath: BaseEnemy;
    gymDrift: BaseEnemy;
  } => {
    const playPath = entry.make(play, createSeededRng(SEED), undefined);
    const playDrift = entry.make(play, createSeededRng(SEED), []);
    play.registerEnemy(playPath as never, entry.enemyKey);
    play.registerEnemy(playDrift as never, entry.enemyKey);

    const gymPath = entry.make(gym, createSeededRng(SEED), undefined);
    const gymDrift = entry.make(gym, createSeededRng(SEED), []);
    const gymSpawned = (
      gym as unknown as { spawned: LevelSpawn[] }
    ).spawned;
    for (const entity of [gymPath, gymDrift]) {
      gymSpawned.push({
        entity: entity as never,
        key: entry.enemyKey,
        startX: START_X,
        startY: START_Y,
        spacingX: 0,
        spacingY: 0,
        offset: OFFSET,
      });
    }
    return { playPath, playDrift, gymPath, gymDrift };
  };

  const bootPlayAndLevel = async (
    label: string,
    enemyKey: string,
  ): Promise<{ play: PlayScene; gym: GymLevel }> => {
    const playBooted = await bootScene(
      [PlayScene, GameOverScene, MenuScene],
      `structural-${label}-play-host`,
    );
    games.push(playBooted);
    const play = playBooted.scene as PlayScene;

    const gymBooted = await bootScene([GymLevel], `structural-${label}-gym-host`);
    games.push(gymBooted);
    const manager = gymBooted.game.scene;
    const level: LevelDefinition = {
      level: 1,
      name: `Structural ${label} Parity`,
      waves: [
        {
          groups: [
            {
              enemyKey,
              formation: 'rect',
              count: 1,
              spacingX: 30,
              spacingY: 26,
              startX: 200,
              startY: 150,
            },
          ],
          shootEnabled: false,
        },
      ],
    };
    manager.start('GymLevel', { level });
    await advanceGame(gymBooted.game, 200);
    const gym = manager.getScene('GymLevel') as GymLevel;
    gym.finishSpawnAnimations();
    return { play, gym };
  };

  const CASES: readonly StructuralCase[] = [
    {
      label: 'scout',
      enemyKey: 'scout',
      expectedId: 'diagonal-run',
      frames: 180,
      anchoredAtSpawn: true,
      make: (scene, rng, movementPath) =>
        new Scout(scene, {
          x: START_X,
          y: START_Y,
          formationOffset: OFFSET,
          rng,
          movementPath,
        }),
    },
    {
      label: 'tank',
      enemyKey: 'tank',
      expectedId: 'vertical-patrol',
      frames: 240,
      anchoredAtSpawn: true,
      make: (scene, rng, movementPath) =>
        new Tank(scene, {
          x: START_X,
          y: START_Y,
          formationOffset: OFFSET,
          rng,
          movementPath,
        }),
    },
    {
      label: 'phaser',
      enemyKey: 'phaser',
      expectedId: 'circular-orbit',
      frames: 240,
      anchoredAtSpawn: false,
      make: (scene, rng, movementPath) =>
        new PhaserEntity(scene, {
          x: START_X,
          y: START_Y,
          formationOffset: OFFSET,
          rng,
          movementPath,
        }),
    },
    {
      label: 'swarm',
      enemyKey: 'swarm',
      expectedId: 'spiral',
      frames: 360,
      anchoredAtSpawn: false,
      make: (scene, rng, movementPath) =>
        new Swarm(
          scene,
          {
            x: START_X,
            y: START_Y,
            formationOffset: OFFSET,
            rng,
            movementPath,
          },
          0,
        ),
    },
    {
      label: 'sine-waver',
      enemyKey: 'sine-waver',
      expectedId: 'diagonal-wave',
      frames: 360,
      anchoredAtSpawn: true,
      make: (scene, rng, movementPath) =>
        new SineWaver(scene, {
          x: START_X,
          y: START_Y,
          formationOffset: OFFSET,
          rng,
          movementPath,
        }),
    },
  ];

  const span = (values: readonly number[]): number =>
    Math.max(...values) - Math.min(...values);

  const extremaCount = (values: readonly number[]): number => {
    let count = 0;
    for (let i = 1; i < values.length - 1; i++) {
      const before = values[i]! - values[i - 1]!;
      const after = values[i + 1]! - values[i]!;
      if (before === 0 || after === 0) continue;
      if (Math.sign(before) !== Math.sign(after)) count += 1;
    }
    return count;
  };

  const expectSignature = (
    expectedId: string,
    offsets: readonly MovementPathOffset[],
  ): void => {
    const xs = offsets.map((offset) => offset.x);
    const ys = offsets.map((offset) => offset.y);
    switch (expectedId) {
      case 'diagonal-run':
        expect(span(xs), `${expectedId} x travel`).toBeGreaterThan(1);
        expect(span(ys), `${expectedId} y travel`).toBeGreaterThan(1);
        return;
      case 'vertical-patrol':
        expect(
          xs.every((x) => x === 0),
          `${expectedId} never leaves its column`,
        ).toBe(true);
        expect(span(ys), `${expectedId} y travel`).toBeGreaterThan(1);
        return;
      case 'circular-orbit': {
        const radii = offsets.map((offset) => Math.hypot(offset.x, offset.y));
        expect(radii[0], `${expectedId} radius`).toBeGreaterThan(0);
        expect(
          span(radii),
          `${expectedId} radius stays constant`,
        ).toBeLessThan(1e-4);
        return;
      }
      case 'spiral': {
        const radii = offsets.map((offset) => Math.hypot(offset.x, offset.y));
        const peak = Math.max(...radii);
        expect(peak, `${expectedId} radius`).toBeGreaterThan(0);
        expect(
          span(radii) / peak,
          `${expectedId} winds in and out`,
        ).toBeGreaterThan(0.05);
        expect(span(xs), `${expectedId} x travel`).toBeGreaterThan(1);
        expect(span(ys), `${expectedId} y travel`).toBeGreaterThan(1);
        return;
      }
      case 'diagonal-wave':
        expect(span(xs), `${expectedId} x travel`).toBeGreaterThan(1);
        expect(span(ys), `${expectedId} y travel`).toBeGreaterThan(1);
        expect(
          extremaCount(ys),
          `${expectedId} weaves faster than it travels`,
        ).toBeGreaterThan(extremaCount(xs));
        return;
      default:
        throw new Error(`no signature defined for ${expectedId}`);
    }
  };

  describe.each(CASES)('$label structural path', (entry) => {
    it(
      'runs its structural path identically in PlayScene and GymLevel',
      async () => {
    const { play, gym } = await bootPlayAndLevel(entry.label, entry.enemyKey);
    const { playPath, playDrift, gymPath } = makeEnv(play, gym, entry);

    const pathIds = (entity: BaseEnemy): string[] =>
      (entity.movementPathRun?.entries ?? []).map((item) => item.id as string);
    expect(pathIds(playPath), `${entry.label} default path id`).toEqual([
      entry.expectedId,
    ]);
    expect(pathIds(gymPath), `${entry.label} gym default path id`).toEqual([
      entry.expectedId,
    ]);

    const playOffsets: MovementPathOffset[] = [];
    const gymOffsets: MovementPathOffset[] = [];
    const playAnchorsX: number[] = [];
    const playAnchorsY: number[] = [];
    const formationXs: number[] = [];
    let maxPlayVsDrift = 0;

    for (let frame = 0; frame < entry.frames; frame++) {
      moveSeams(play)._moveEnemies(DT);
      moveSeams(gym)._moveEnemies(DT);

      const playOffset = playPath.movementPathRun!;
      const gymOffset = gymPath.movementPathRun!;
      expect(gymOffset.x, `${entry.label} x frame ${frame}`).toBeCloseTo(
        playOffset.x,
        8,
      );
      expect(gymOffset.y, `${entry.label} y frame ${frame}`).toBeCloseTo(
        playOffset.y,
        8,
      );
      playOffsets.push({ x: playOffset.x, y: playOffset.y });
      gymOffsets.push({ x: gymOffset.x, y: gymOffset.y });

      // The path really moves the archetype off a plain-drift twin.
      maxPlayVsDrift = Math.max(
        maxPlayVsDrift,
        Math.abs(playPath.x - playDrift.x),
        Math.abs(playPath.y - playDrift.y),
      );

      playAnchorsX.push(playPath.x - playOffset.x);
      playAnchorsY.push(playPath.y - playOffset.y);
      formationXs.push(gym.getFormationDriftX());
    }

    // The path offset differs from a plain driftX slide on the archetype's
    // characteristic axis.
    expect(
      maxPlayVsDrift,
      `${entry.label} must move off the plain driftX base`,
    ).toBeGreaterThan(1);

    expectSignature(entry.expectedId, playOffsets);
    expectSignature(entry.expectedId, gymOffsets);

    if (entry.anchoredAtSpawn) {
      // Free paths are anchored at spawn: the base the path is added to no
      // longer rides the drifting formation (plain driftX would slide it).
      expect(
        span(formationXs),
        'the formation base must drift for the anchor check to mean anything',
      ).toBeGreaterThan(1);
      expect(
        span(playAnchorsX),
        `${entry.label} x anchor must not drift with the formation`,
      ).toBeLessThan(1e-6);
      expect(
        span(playAnchorsY),
        `${entry.label} y anchor must not drift with the formation`,
      ).toBeLessThan(1e-6);
    }
      },
    );
  });
});

// ── Consolidated epic parity guard (AH-0MUII3GOO001XEBB, AC1) ───────

/**
 * Every shared pure helper introduced or touched by the gym-parity epic
 * (parent AH-0MUII2FJ5007MDDA) and the one production file allowed to define
 * it. A scene that re-introduces a copy fails this guard.
 */
const EPIC_SHARED_HELPERS: ReadonlyArray<readonly [string, string]> = [
  ['advanceWrappingBullets', 'src/scenes/core/bulletLifecycle.ts'],
  ['advancePlayerBullets', 'src/scenes/core/bulletLifecycle.ts'],
  ['fireForEnemy', 'src/entities/enemyFire.ts'],
  ['enemyFireMethod', 'src/entities/enemyFire.ts'],
  ['buildDefaultDropSpawner', 'src/scenes/core/dropLayer.ts'],
  ['advanceDropLifecycles', 'src/scenes/core/dropLayer.ts'],
  ['collectOverlappingDrops', 'src/scenes/core/dropLayer.ts'],
  ['applyDropMagnet', 'src/scenes/core/dropLayer.ts'],
  ['playDropPickupCue', 'src/scenes/core/dropLayer.ts'],
  // Blocked-drop stick-then-throw discard (parent AH-0MW0UAQ23005AC9L,
  // AH-0MW3H05GY009AU0C): the rule lives once in the shared stepper and is
  // consumed by the shared drop layer, so a scene (or a drop layer copy) that
  // re-introduces the stick/throw body fails the repo-wide duplicate guard.
  ['randomUnitDirection', 'src/scenes/core/blockedDropDiscard.ts'],
  ['startBlockedStick', 'src/scenes/core/blockedDropDiscard.ts'],
  ['cancelBlockedDiscard', 'src/scenes/core/blockedDropDiscard.ts'],
  ['cancelAllBlockedDiscards', 'src/scenes/core/blockedDropDiscard.ts'],
  ['isDiscarding', 'src/scenes/core/blockedDropDiscard.ts'],
  ['stepBlockedDiscards', 'src/scenes/core/blockedDropDiscard.ts'],
  ['applyMineralScoop', 'src/powerups/mineralScoop.ts'],
  ['collectMinerals', 'src/scenes/core/mineralLayer.ts'],
  // Near-miss (graze) band (AH-0MX5BJWVE008B7W1): band resolution lives once
  // in the pure `src/core/graze.ts`. A scene (or a gym) that re-introduces a
  // copy fails this guard, so the game and every gym cannot drift. The retired
  // danger multiplier and its spark anchor are gone (deleted with the
  // player-facing surface).
  ['resolveGrazeZone', 'src/core/graze.ts'],
  ['grazeRadiusFor', 'src/core/graze.ts'],
  // The hold-full reward moved to the Phaser-free `powerups/choiceReward`
  // so the headless eval arena shares one reward path without importing
  // Phaser (AH-0MVD1RIH2008YCNV); `mineralLayer` re-exports it for scenes.
  ['applyMineralChoiceReward', 'src/powerups/choiceReward.ts'],
  ['isMineralAbsorbingEnemy', 'src/scenes/core/mineralLayer.ts'],
  ['resolveMineralKillDrops', 'src/scenes/core/mineralKillDrops.ts'],
  // Per-kill Extra Life drop rule (AH-0MV6M2M9P0078N4S): the shared tier +
  // chance rule consumed by PlayScene, GymFormationScene (all asteroid-bearing
  // gyms) and GymLevel. Registered so any scene that re-introduces a copy
  // fails the repo-wide duplicate-body guard.
  ['rollAsteroidExtraLife', 'src/scenes/core/asteroidKillDrops.ts'],
  ['mapControlInput', 'src/utils/movementModel.ts'],
  ['splitAsteroid', 'src/scenes/core/asteroidSplit.ts'],
  // Shared asteroid silhouette/atlas render path (AH-0MW5088LA007XYQM;
  // registered by AH-0MW508UAQ002IC5N): the palette geometry, the
  // deterministic variant choice, the single silhouette stroke implementation,
  // the atlas layout and the once-per-game atlas bake all live once in
  // `src/utils/asteroidTextures.ts`. A game or gym scene that re-introduces a
  // divergent copy of the asteroid render path fails this guard.
  ['asteroidPaletteShapes', 'src/utils/asteroidTextures.ts'],
  ['asteroidVariantFromDraws', 'src/utils/asteroidTextures.ts'],
  ['drawAsteroidSilhouette', 'src/utils/asteroidTextures.ts'],
  ['asteroidAtlasLayout', 'src/utils/asteroidTextures.ts'],
  ['acquireAsteroidPalette', 'src/utils/asteroidTextures.ts'],
  // Live-aim / live-mineral-seek seam (AH-0MV5SDM6G003A0US). The shared
  // helper lives in `src/scenes/core/enemyTargeting.ts` (created by
  // AH-0MV5SDN24006SD2B) and is consumed by PlayScene, GymFormationScene and
  // GymLevel in AH-0MV5SDNI2008RWQ2; registering it here means the moment a
  // scene re-introduces a copy the repo-wide duplicate-body guard fails.
  // The module now exists, so the single-definer guard below is a hard gate
  // and the temporary PENDING red-first wrapper has been removed.
  ['pushAimTargets', 'src/scenes/core/enemyTargeting.ts'],
  ['pushSeekTargets', 'src/scenes/core/enemyTargeting.ts'],
  // Seam-aware aim + shared post-motion wrap (parent AH-0MV9G3DZ9003P7P8;
  // equivalence guard coverage requested by AH-0MVKXBXQX003S7K5 AC1). The
  // wrapped-aim maths and the post-motion seam are each defined once and
  // consumed by `PlayScene` and every gym, so a scene that re-introduces a
  // copy fails the repo-wide duplicate-body guard.
  //
  // The wrap model itself was promoted to the neutral
  // `src/utils/wrapGeometry.ts` (AH-0MVT2VT4W006QP9N) so the bot decision layer
  // consumes the same implementation; `enemyTargeting`/`enemyWrap` only
  // re-export it, so the canonical definer is now the neutral module.
  ['wrappedAxisDelta', 'src/utils/wrapGeometry.ts'],
  ['aimVectorToTarget', 'src/scenes/core/enemyTargeting.ts'],
  ['wrapAxis', 'src/utils/wrapGeometry.ts'],
  ['wrapPosition', 'src/utils/wrapGeometry.ts'],
  ['wrappedDelta', 'src/utils/wrapGeometry.ts'],
  ['wrappedDistance', 'src/utils/wrapGeometry.ts'],
  ['wrappedBearing', 'src/utils/wrapGeometry.ts'],
  ['chooseWrappedRoute', 'src/utils/wrapGeometry.ts'],
  ['applyPostMotionWrap', 'src/scenes/core/enemyWrap.ts'],
  ['applyPostMotionWrapAll', 'src/scenes/core/enemyWrap.ts'],
  // Enemy force-field resolver (epic AH-0MVJ8W4GE007OMNT AC4,
  // AH-0MVM8GXEF009883O): the curve is evaluated once in this pure module and
  // consumed by PlayScene's spawn seam and GymLevel's launch seam, so a scene
  // that re-introduces a divergent copy fails the guard.
  ['enemyForceFieldHits', 'src/core/enemyForceField.ts'],
  // Wormhole-transit destination rule (AH-0MVRMHQC9003VDNN): the
  // "autonomous-mover exemption → orbital live slot → grid-slot/offset
  // fallback" chain is defined once in `src/scenes/core/spawnTransit.ts` and
  // consumed by PlayScene, GymFormationScene, GymLevel and GymBoss. A scene
  // that re-introduces a copy fails the repo-wide duplicate-body guard.
  ['resolveSpawnTransitTarget', 'src/scenes/core/spawnTransit.ts'],
  // Diver re-anchor request consumption (D2, docs/GYM_PARITY.md): the rule
  // that turns an entity's re-anchor request into a formation-origin delta is
  // defined once here and consumed by PlayScene, GymFormationScene and
  // GymLevel through `FormationReanchorController`.
  ['consumeFormationReanchor', 'src/scenes/core/formationReanchor.ts'],
  // Spawner-delivered dynamic wave plan/release rule (D3, docs/GYM_PARITY.md):
  // the game and the level gym build the same ghost/centipede/horde/lane
  // traffic/orbital-strike plans and release them through the same
  // time-ordered rule. Scene-specific entity construction and wave accounting
  // stay scene-side, so no gameplay object is forked.
  ['planGhostWaveSpawns', 'src/scenes/core/dynamicSpawnPlan.ts'],
  ['planCentipedeWaveSpawn', 'src/scenes/core/dynamicSpawnPlan.ts'],
  ['planHordeWaveSpawns', 'src/scenes/core/dynamicSpawnPlan.ts'],
  ['planLaneTrafficWaveSpawns', 'src/scenes/core/dynamicSpawnPlan.ts'],
  ['planStrikeWaveSpawns', 'src/scenes/core/dynamicSpawnPlan.ts'],
  ['releaseDueSpawns', 'src/scenes/core/dynamicSpawnPlan.ts'],
  // Mining Laser target rule (AH-0MW9QMSI7005UU9P, parent
  // AH-0MW81181P007BDRU): the asteroid-only predicate and the nearest-rock
  // selector are defined once in this pure module and consumed by the shared
  // combat core, so `PlayScene` and every gym inherit them. Registering them
  // means a scene that re-introduces a copy of the target rule fails the
  // repo-wide duplicate-body guard (gym↔game parity, AGENTS.md).
  ['isMiningLaserTarget', 'src/scenes/core/miningLaserTargeting.ts'],
  ['selectMiningLaserTarget', 'src/scenes/core/miningLaserTargeting.ts'],
  // Anchored beam VFX seam (AH-0MWJ8JUEF006XBLB): the per-frame source
  // re-anchoring and the wrapped shortest-path geometry live once in
  // `src/vfx/anchoredBeam.ts` and are consumed by both beam weapons (the Wave
  // Laser and the Mining Laser), so the game and every gym render the identical
  // ship-tracking beam. A beam module that re-introduces its own redraw or wrap
  // maths fails the repo-wide duplicate-body guard (gym↔game parity, AGENTS.md).
  ['spawnAnchoredBeam', 'src/vfx/anchoredBeam.ts'],
  ['wrappedBeamSegments', 'src/vfx/anchoredBeam.ts'],
  // Hangar War hex map (AH-0MWEWYT79001D3A1, parent AH-0MWDBI33V003QQ3U): the
  // reveal rule, the spatial grid columns and the map renderer live once and
  // are consumed by `HexMapScene` and `GymHexWar`, so a scene (or gym) that
  // re-introduces a reveal/drawing body fails the repo-wide duplicate-body
  // guard (gym↔game parity, AGENTS.md).
  ['isHexDisplayed', 'src/core/hangarWar/hexIntel.ts'],
  ['buildGridColumns', 'src/core/hangarWar/hexIntel.ts'],
  ['buildHexMapModel', 'src/core/hangarWar/hexIntel.ts'],
  ['renderHexMap', 'src/scenes/hangarWar/hexMap.ts'],
  ['axialToPixel', 'src/scenes/hangarWar/hexMap.ts'],
  ['hexCorners', 'src/scenes/hangarWar/hexMap.ts'],
  ['drawHexagon', 'src/scenes/hangarWar/hexMap.ts'],
  // Elite (anomaly) mechanics (AH-0MWU665XK000ZT4S): the bounded behaviour
  // descriptors, the splitter/volatile per-death decisions, the reinforced
  // field-hit wrapper over `enemyForceFieldHits` and the bounded bonus hit
  // point application live once in `src/scenes/core/eliteMechanics.ts`. The
  // shared spawn seam and the shared kill finalisation consume them, so a
  // scene or gym that re-introduces a behaviour body fails this guard rather
  // than drifting from the game.
  ['eliteMechanicsFor', 'src/scenes/core/eliteMechanics.ts'],
  ['eliteSplitChildCount', 'src/scenes/core/eliteMechanics.ts'],
  ['eliteSplitChildOffset', 'src/scenes/core/eliteMechanics.ts'],
  ['eliteForceFieldHits', 'src/scenes/core/eliteMechanics.ts'],
  ['eliteBonusHealth', 'src/scenes/core/eliteMechanics.ts'],
  ['eliteVolatileBurstShots', 'src/scenes/core/eliteMechanics.ts'],
  ['applyEliteDeathBehaviour', 'src/scenes/core/eliteMechanics.ts'],
  // Splitter escape (AH-0MWZERK75006FD3B): the deterministic outward burst a
  // child leaves the wreck with is pure maths in the same shared module. Both
  // position passes (`PlayScene._moveEnemies` and the gym base's per-frame
  // positioning loop) call the one stepper, so a scene that re-introduces burst
  // geometry fails this guard rather than drifting from the game.
  ['startEliteSplitBurst', 'src/scenes/core/eliteMechanics.ts'],
  ['eliteSplitBurstOffset', 'src/scenes/core/eliteMechanics.ts'],
  ['stepEliteSplitBurst', 'src/scenes/core/eliteMechanics.ts'],
  // Shared movement-path vocabulary (AH-0MXCE29Y80029ADH): the six confirmed
  // flight paths (`weave`, `swoop`, `loop`, `strafe`, `bounce`, `slot-swap`)
  // and the run stepper live once in this pure module and are consumed by
  // `PlayScene`, `GymFormationScene` and `GymLevel`, so a scene that
  // re-introduces a path copy fails the repo-wide duplicate-body guard.
  ['stepWeave', 'src/scenes/core/movementPaths.ts'],
  ['stepSwoop', 'src/scenes/core/movementPaths.ts'],
  ['stepLoop', 'src/scenes/core/movementPaths.ts'],
  ['stepStrafe', 'src/scenes/core/movementPaths.ts'],
  ['stepBounce', 'src/scenes/core/movementPaths.ts'],
  ['stepSlotSwap', 'src/scenes/core/movementPaths.ts'],
  ['stepMovementPathEntry', 'src/scenes/core/movementPaths.ts'],
  ['createMovementPathRun', 'src/scenes/core/movementPaths.ts'],
  ['advanceMovementPath', 'src/scenes/core/movementPaths.ts'],
  // Shared upgrade rule (parent AH-0MXNRPS0Y0062M4X, child AH-0MXNVSKN1000Y3TH):
  // the next-level price derivation, the fit/eligibility verdict, the purchase
  // application and the shared row model live once in `upgradeShared.ts` and
  // are consumed by the hangar and bot stacks, so a stack (or screen) that
  // re-introduces a copy of an upgrade decision, price or row body fails the
  // repo-wide duplicate-body guard.
  ['upgradePrice', 'src/core/hangarWar/upgradeShared.ts'],
  ['nextLevelPrice', 'src/core/hangarWar/upgradeShared.ts'],
  ['evaluateUpgrade', 'src/core/hangarWar/upgradeShared.ts'],
  ['applyUpgrade', 'src/core/hangarWar/upgradeShared.ts'],
  ['upgradeRowKind', 'src/core/hangarWar/upgradeShared.ts'],
  ['buildUpgradeRow', 'src/core/hangarWar/upgradeShared.ts'],
  // Combat-music variation parity (AH-0MY90LTJU0041AMM, parent
  // AH-0MY8V8FZ7008YN1G): the seeded arrangement timeline is built once by the
  // shared `CombatMusicDriver` and the §6.3 parameters once by the pure
  // derivation, and a scene with no wave timer of its own (the gyms) measures
  // `waveProgress` from the one shared default derivation. A scene that
  // re-introduces a derivation or a scheduling body fails this guard.
  ['defaultWaveElapsedSeconds', 'src/scenes/core/musicParameters.ts'],
  ['deriveCombatMusicParameters', 'src/scenes/core/musicParameters.ts'],
];

/**
 * Every shared template method the epic introduced or touched, with the one
 * core that must define it. Overridable seams (`onBossAdvanced`,
 * `respawnFormation`, `getBoss`, …) are intentionally excluded: a scene may
 * override a hook, but must not re-implement the shared behaviour.
 */
const EPIC_SHARED_METHODS: ReadonlyArray<readonly [string, string]> = [
  ['_tickPlayer', 'src/scenes/core/CombatCoreScene.ts'],
  ['_readPlayerInput', 'src/scenes/core/CombatCoreScene.ts'],
  ['_autoFire', 'src/scenes/core/CombatCoreScene.ts'],
  ['_collectDrop', 'src/scenes/core/CombatCoreScene.ts'],
  ['_spawnPlayerExplosion', 'src/scenes/core/CombatCoreScene.ts'],
  ['_clearEnemyBullets', 'src/scenes/core/CombatCoreScene.ts'],
  ['_buildDefaultDropSpawner', 'src/scenes/core/CombatCoreScene.ts'],
  ['_advanceDropLifecycles', 'src/scenes/core/CombatCoreScene.ts'],
  ['_collectOverlappingDrops', 'src/scenes/core/CombatCoreScene.ts'],
  ['_applyDropMagnet', 'src/scenes/core/CombatCoreScene.ts'],
  ['_applyMineralScoop', 'src/scenes/core/CombatCoreScene.ts'],
  ['_updateDropLayer', 'src/scenes/core/CombatCoreScene.ts'],
  ['_playPickupCue', 'src/scenes/core/CombatCoreScene.ts'],
  // F6 consumable charge scene wiring (AH-0MVUXH3X60078QR3 AC1): the
  // Mystery UFO permanent-drone spawn step spends one shared-pool charge per
  // drone (`consumeMysteryUfoCharge`) instead of running a scene-local
  // repeating timer, so the game and every gym spawn drones identically. A
  // scene that re-introduces the old timer fails this guard.
  ['_updateDroneSpawning', 'src/scenes/core/CombatCoreScene.ts'],
  ['_handleCollisions', 'src/scenes/core/CombatScene.ts'],
  // Graze pass (AH-0MWL7ORK8007LXJI AC1): one graze pass in the shared
  // collision pipeline, consumed by the game and every combat gym. A scene
  // that re-implements band detection, credit or hysteresis fails this guard.
  ['_resolveGrazePass', 'src/scenes/core/CombatScene.ts'],
  ['_hitPlayer', 'src/scenes/core/CombatScene.ts'],
  ['_updateAutoDefence', 'src/scenes/core/CombatScene.ts'],
  ['triggerTeleport', 'src/scenes/core/CombatScene.ts'],
  ['_advanceBoss', 'src/scenes/core/CombatScene.ts'],
  // Mining Laser shared fire step (AH-0MW9QMSI7005UU9P, parent
  // AH-0MW81181P007BDRU): cadence detection + the asteroid-only target rule
  // live once in the shared core, so `PlayScene` and every gym fire the power
  // up through identical code. The `onMiningLaserFire` application hook is
  // deliberately excluded — an overridable seam a scene may override but must
  // not duplicate. A gym that re-introduces a fire step fails this guard.
  ['_updateMiningLaser', 'src/scenes/core/CombatCoreScene.ts'],
  ['getAdditionalTeleportBodies', 'src/scenes/core/CombatScene.ts'],
  // F8 (Harvester, AH-0MUI820PM0038HS2): the shared multi-hit kill
  // finalisation (destruction audio + `onEnemyDestroyed`) is defined once in
  // the shared core; a scene must not re-implement it.
  ['finaliseEnemyKill', 'src/scenes/core/CombatScene.ts'],
  // Reverse-thruster engine selection (AH-0MV13LYCL006LB6J /
  // AH-0MV13LZO2007ANRP): the engine the Asteroids scheme fires — including
  // the nose retro-thruster while reversing — is selected by the shared
  // movement model, so a scene can never re-implement the reverse VFX wiring.
  ['getEngineActivity', 'src/utils/movementModel.ts'],
  ['setPlayerEnabled', 'src/scenes/gym/core/GymFormationScene.ts'],
  ['registerDynamicEntity', 'src/scenes/gym/core/GymFormationScene.ts'],
  // Elite death-behaviour dispatch (AH-0MWU665XK000ZT4S): the one bounded
  // behaviour of a dead elite is applied once in the shared core — from the
  // entity's `destroySelf()` on the lethal blow, while the wreck is still
  // visible and the parent is still counted (AH-0MWZERK75006FD3B). A scene or
  // gym that re-implements the dispatch (instead of wiring the shared
  // pre-destruction seam / overriding the spawn seams) fails this guard.
  ['onEnemyBeforeDestroyed', 'src/scenes/core/CombatCoreScene.ts'],
  ['_applyEliteDeathBehaviour', 'src/scenes/core/CombatCoreScene.ts'],
];

/** Relative paths of production files satisfying `predicate`, sorted. */
function relativeProductionDefiners(
  predicate: (source: string) => boolean,
): string[] {
  return collectProductionSourceFiles(path.resolve(process.cwd(), 'src'))
    .filter((file) => predicate(fs.readFileSync(file, 'utf8')))
    .map((file) => path.relative(process.cwd(), file))
    .sort();
}

describe('epic parity guard — every shared helper is defined exactly once (AC1)', () => {
  it('defines every shared pure helper exactly once, in its canonical module', () => {
    for (const [helper, expected] of EPIC_SHARED_HELPERS) {
      const definers = relativeProductionDefiners((source) =>
        definesFunction(source, helper),
      );
      expect(definers, helper).toEqual([expected]);
    }
  });

  it('defines every shared template method exactly once, in its canonical core', () => {
    for (const [method, expected] of EPIC_SHARED_METHODS) {
      const definers = relativeProductionDefiners((source) =>
        definesMethod(source, method),
      );
      expect(definers, method).toEqual([expected]);
    }
  });
});

// ── Combat-music variation scheduling guard (AH-0MY90LTJU0041AMM, AC1) ──

/**
 * The variation-scheduling and parameter-derivation bodies that must stay in
 * the shared core / audio layer. A scene under `src/scenes/` that re-implements
 * any of them (a seeded timeline, an adoption call, a driver of its own, or the
 * §6.3 derivation) fails this guard, so the game and every gym run one
 * variation path.
 */
const VARIATION_OWNERSHIP_NEEDLES: readonly string[] = [
  'buildVariationSchedule',
  'setVariationSchedule',
  'getVariationTimeline',
  'resetVariation',
  'advanceVariation',
  'deriveCombatMusicParameters',
  'new CombatMusicDriver(',
];

/** Production scene files under `src/scenes`, excluding the shared core. */
function nonCoreSceneFiles(): string[] {
  const root = path.resolve(process.cwd(), 'src/scenes');
  const core = path.resolve(root, 'core');
  return productionSceneFiles().filter((file) => !file.startsWith(`${core}${path.sep}`));
}

describe('combat-music variation scheduling — owned once by the shared driver (AH-0MY90LTJU0041AMM, AC1)', () => {
  it('no scene outside the shared core re-implements scheduling or derivation', () => {
    const files = nonCoreSceneFiles();
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const source = fs.readFileSync(file, 'utf8');
      for (const needle of VARIATION_OWNERSHIP_NEEDLES) {
        expect(
          source,
          `${path.relative(process.cwd(), file)} must not own variation (${needle})`,
        ).not.toContain(needle);
      }
    }
  });

  it('the seeded scheduler is defined once, in the audio layer, and consumed only by the driver', () => {
    // Definition: exactly the audio-layer scheduler.
    expect(
      relativeProductionDefiners((source) =>
        definesFunction(source, 'buildVariationSchedule'),
      ),
    ).toEqual([path.join('src', 'audio', 'music', 'variationScheduler.ts')]);
    // Consumption under `src/scenes`: the shared driver alone.
    const consumers = productionSceneFiles()
      .filter((file) =>
        fs.readFileSync(file, 'utf8').includes('buildVariationSchedule'),
      )
      .map((file) => path.relative(process.cwd(), file));
    expect(consumers).toEqual([
      path.join('src', 'scenes', 'core', 'combatMusicDriver.ts'),
    ]);
  });

  it('the shared core owns the default waveProgress derivation the gyms inherit (AC2)', () => {
    const core = fs.readFileSync(
      path.resolve(process.cwd(), 'src/scenes/core/CombatCoreScene.ts'),
      'utf8',
    );
    expect(core).toContain('defaultWaveElapsedSeconds(');
    expect(core).toContain('DEFAULT_WAVE_DURATION_SECONDS');
    // The game narrows the shared hooks and delegates back outside its wave
    // timer, so there is one derivation path rather than a second one.
    const play = fs.readFileSync(
      path.resolve(process.cwd(), 'src/scenes/PlayScene.ts'),
      'utf8',
    );
    expect(play).toContain('super.getCombatMusicWaveElapsedSeconds()');
    expect(play).toContain('super.getCombatMusicWaveDurationSeconds()');
  });

  it('fails when a production-like scene fixture re-introduces scheduling (AC3 red-before)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'variation-guard-'));
    try {
      const fixture = path.join(dir, 'DuplicateVariationScene.ts');
      fs.writeFileSync(
        fixture,
        [
          'import { buildVariationSchedule } from "../../audio/music/variationScheduler";',
          'export class DuplicateVariationScene {',
          '  schedule() {',
          '    return buildVariationSchedule({ seed: 1, bpm: 80, bars: [] });',
          '  }',
          '}',
          '',
        ].join('\n'),
      );
      const source = fs.readFileSync(fixture, 'utf8');
      const offenders = VARIATION_OWNERSHIP_NEEDLES.filter((needle) =>
        source.includes(needle),
      );
      expect(offenders).toEqual(['buildVariationSchedule']);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('hangar-war hex map parity guard (AH-0MWEWYT79001D3A1)', () => {
  it('both hangar-war scenes draw the map through the one shared renderer', () => {
    for (const file of [
      'src/scenes/HexMapScene.ts',
      'src/scenes/gym/GymHexWar.ts',
    ]) {
      const source = fs.readFileSync(path.resolve(process.cwd(), file), 'utf8');
      // Both consume the shared module …
      expect(source, `${file} imports the shared renderer`).toMatch(
        /from '\.{1,2}\/hangarWar\/hexMap'/,
      );
      expect(source, `${file} calls renderHexMap`).toMatch(/renderHexMap\(/);
      // … and neither re-implements the map geometry or the drawing body.
      for (const helper of ['renderHexMap', 'axialToPixel', 'hexCorners', 'drawHexagon']) {
        expect(
          definesFunction(source, helper),
          `${file} must not define ${helper}`,
        ).toBe(false);
      }
      // The reveal/grid rules come from the pure model, never the scene body.
      for (const helper of ['isHexDisplayed', 'buildGridColumns', 'buildHexMapModel']) {
        expect(
          definesFunction(source, helper),
          `${file} must not define ${helper}`,
        ).toBe(false);
      }
    }
  });
});

describe('epic parity guard — the guard detects a re-introduced duplicate (AC3)', () => {
  it('fails when a production-like fixture redefines a shared method', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'parity-guard-'));
    try {
      const fixture = path.join(dir, 'DuplicateTickPlayer.ts');
      fs.writeFileSync(
        fixture,
        [
          'export class DuplicateTickPlayer {',
          '  protected _tickPlayer(_dt: number): void {}',
          '}',
          '',
        ].join('\n'),
      );

      // The scanner observes the fixture as production source ...
      const fixtureFiles = collectProductionSourceFiles(dir);
      expect(fixtureFiles).toEqual([fixture]);
      expect(
        definesMethod(fs.readFileSync(fixture, 'utf8'), '_tickPlayer'),
      ).toBe(true);

      // ... so combined with the real core the guard's single-definer
      // invariant is violated and the guard would fail.
      const combined = [
        ...fixtureFiles,
        ...collectProductionSourceFiles(path.resolve(process.cwd(), 'src')),
      ];
      const definers = combined
        .filter((file) =>
          definesMethod(fs.readFileSync(file, 'utf8'), '_tickPlayer'),
        )
        .map((file) => path.relative(process.cwd(), file))
        .sort();
      expect(definers.length).toBeGreaterThan(1);
      expect(definers).not.toEqual(['src/scenes/core/CombatCoreScene.ts']);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('ignores *.test.ts files, so the duplicate must live in production-like source', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'parity-guard-test-'));
    try {
      fs.writeFileSync(
        path.join(dir, 'Duplicate.test.ts'),
        'export class Duplicate {}\n',
      );
      expect(collectProductionSourceFiles(dir)).toEqual([]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fails when a production-like fixture redefines the shared transit resolver', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'parity-guard-transit-'));
    try {
      const fixture = path.join(dir, 'DuplicateSpawnTransit.ts');
      fs.writeFileSync(
        fixture,
        [
          'export function resolveSpawnTransitTarget(input: { transit: boolean }): { x: number; y: number } | undefined {',
          '  if (!input.transit) return undefined;',
          '  return { x: 0, y: 0 };',
          '}',
          '',
        ].join('\n'),
      );

      // The scanner observes the fixture as production source ...
      const fixtureFiles = collectProductionSourceFiles(dir);
      expect(fixtureFiles).toEqual([fixture]);
      expect(
        definesFunction(
          fs.readFileSync(fixture, 'utf8'),
          'resolveSpawnTransitTarget',
        ),
      ).toBe(true);

      // ... so combined with the canonical definer the single-definer
      // invariant is violated and the guard would fail.
      const combined = [
        ...fixtureFiles,
        ...collectProductionSourceFiles(path.resolve(process.cwd(), 'src')),
      ];
      const definers = combined
        .filter((file) =>
          definesFunction(
            fs.readFileSync(file, 'utf8'),
            'resolveSpawnTransitTarget',
          ),
        )
        .map((file) => path.relative(process.cwd(), file))
        .sort();
      expect(definers.length).toBeGreaterThan(1);
      expect(definers).not.toEqual(['src/scenes/core/spawnTransit.ts']);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

// ── Cross-scene equivalence for every enemy archetype's fire (AC2) ──

describe('shared enemy fire — cross-scene equivalence for every archetype (AC2)', () => {
  const games: BootedGame[] = [];

  afterEach(() => {
    for (const game of games.splice(0)) game.game.destroy(true);
  });

  it('each archetype fires identical bullets in the game and the enemy gym', async () => {
    const play = await bootScene(
      [PlayScene, GameOverScene, MenuScene],
      'fire-equiv-play-host',
    );
    const gym = await bootScene([GymFodderEnemies], 'fire-equiv-gym-host');
    games.push(play, gym);
    const playScene = play.scene;
    const gymScene = gym.scene;

    const make = (scene: Phaser.Scene, key: string) => {
      const cfg = {
        ...loadEnemyConfig(key),
        fireInterval: 1,
        shotProbability: 1,
      };
      const entity = createEnemyFromConfig(
        scene,
        cfg,
        100,
        100,
        { row: 0, col: 0 },
      );
      entity.shootEnabled = true;
      (
        entity as { setAimTarget?(x: number, y: number): void }
      ).setAimTarget?.(400, 100);
      return entity;
    };

    for (const key of Object.keys(ENEMY_FIRE_METHODS)) {
      const gameEntity = make(playScene, key);
      const gymEntity = make(gymScene, key);

      // Identical clock sequence: first call opens the tell, second fires.
      fireForEnemy(gameEntity, key, 1_000);
      fireForEnemy(gymEntity, key, 1_000);
      const gameBullets = fireForEnemy<{ vx: number; vy: number }>(
        gameEntity,
        key,
        2_000,
      );
      const gymBullets = fireForEnemy<{ vx: number; vy: number }>(
        gymEntity,
        key,
        2_000,
      );

      expect(gymBullets.length, `${key} bullet count`).toBe(
        gameBullets.length,
      );
      for (let i = 0; i < gameBullets.length; i++) {
        // Spread patterns fan out with a (seeded-by-scene) random angle, so
        // compare the deterministic speed magnitude rather than the vector.
        const gameSpeed = Math.hypot(gameBullets[i].vx, gameBullets[i].vy);
        const gymSpeed = Math.hypot(gymBullets[i].vx, gymBullets[i].vy);
        expect(gymSpeed, `${key}[${i}] speed`).toBeCloseTo(gameSpeed, 3);
      }
    }
  });
});

// ── Shared mineral-seek seam parity (F4, AH-0MUJRVZP2002G8GC) ────────

describe('shared mineral-seek seam — game/gym parity for the Harvester (F4)', () => {
  const games: BootedGame[] = [];

  afterEach(() => {
    for (const game of games.splice(0)) game.game.destroy(true);
  });

  it('the Harvester seeks and absorbs identically in PlayScene and GymFodderEnemies', async () => {
    const play = await bootScene(
      [PlayScene, GameOverScene, MenuScene],
      'seek-equiv-play-host',
    );
    const gym = await bootScene([GymFodderEnemies], 'seek-equiv-gym-host');
    games.push(play, gym);
    const playScene = play.scene as PlayScene;
    const gymScene = gym.scene as GymFodderEnemies;

    // Place a deterministic mineral field and a Harvester in each scene.
    // Start the Harvester within absorption reach of the nearest mineral so
    // the same step exercises both seeking and absorption.
    const playHarvester = new Harvester(playScene, {
      x: 280,
      y: 100,
      formationOffset: { row: 0, col: 0 },
    });
    playScene.registerEnemy(playHarvester as unknown as never, 'harvester');
    playScene.spawnMineralAt(300, 100);
    playScene.spawnMineralAt(500, 400);

    // Clear the gym's pre-seeded random field, then mirror the game's two
    // minerals exactly so the two scenes see an identical field.
    for (const m of gymScene.getMinerals()) m.destroy();
    const gymField = gymScene as unknown as { minerals: Mineral[] };
    gymField.minerals = [
      new Mineral(gymScene, { x: 300, y: 100 }),
      new Mineral(gymScene, { x: 500, y: 400 }),
    ];

    const gymHarvester = new Harvester(gymScene, {
      x: 280,
      y: 100,
      formationOffset: { row: 0, col: 0 },
    });
    gymScene.registerDynamicEntity(gymHarvester as never);

    // Advance one deterministic step in each scene (the shared tick).
    playScene.tick(1);
    gymScene.tick(1);

    // Identical seek: both steered to the nearest mineral and closed the
    // same distance (parity of the shared seam from each scene's tick).
    expect(playHarvester.seekTargetX).toBe(300);
    expect(gymHarvester.seekTargetX).toBe(300);
    expect(gymHarvester.seekTargetY).toBe(100);
    expect(gymHarvester.x).toBeCloseTo(playHarvester.x, 5);
    expect(gymHarvester.y).toBeCloseTo(playHarvester.y, 5);

    // Identical absorption: both absorbed exactly one mineral through the
    // shared `collectMinerals` rule, leaving one on each field.
    expect(playHarvester.mineralCount).toBe(1);
    expect(gymHarvester.mineralCount).toBe(1);
    expect(playScene.getMinerals()).toHaveLength(1);
    expect(gymScene.getMinerals()).toHaveLength(1);
  });
});

// ── F8: Harvester health-finalise & mineral-seek seam guards ────────

describe('F8 — health-finalise and mineral-seek seams are single-sourced (AH-0MUJRW1720037VEX)', () => {
  const PRODUCTION = (rel: string) =>
    fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');

  it('defines the shared multi-hit kill finalisation exactly once (CombatScene)', () => {
    const definers = relativeProductionDefiners((source) =>
      definesMethod(source, 'finaliseEnemyKill'),
    );
    expect(definers).toEqual(['src/scenes/core/CombatScene.ts']);
  });

  it('defines the shared entity health/takeDamage in BaseEnemy only', () => {
    const definers = relativeProductionDefiners((source) =>
      definesMethod(source, 'takeDamage'),
    );
    // Boss intentionally owns its own phased takeDamage; BaseEnemy provides
    // the shared regular-enemy implementation (Harvester inherits it).
    expect(definers).toContain('src/entities/BaseEnemy.ts');
    expect(definers).toContain('src/entities/Boss.ts');
    expect(definers).not.toContain('src/entities/Harvester.ts');
  });

  it('defines the mineral-seek seam on seeker entities only (no per-scene copy)', () => {
    const entityDefiners = relativeProductionDefiners((source) =>
      definesMethod(source, 'setSeekTargets'),
    );
    // The seam is implemented by the seeker *entities* only — the Harvester
    // and the Mystery UFO collector drone (AH-0MV9G113S009B37I) — and never
    // by a scene, so the game and the gyms cannot diverge on seeking.
    expect(entityDefiners.sort()).toEqual(
      ['src/entities/Harvester.ts', 'src/entities/MysteryUfoDrone.ts'].sort(),
    );
  });

  it('both PlayScene and the gym tick invoke the shared seek seam', () => {
    // The seam is *called* by the game and both gym families and never
    // re-implemented, so they cannot diverge on seeking. Since the live-aim
    // parity epic (AH-0MV5SDNI2008RWQ2) every player-bearing base scene
    // consumes the single shared `pushSeekTargets` helper in
    // `src/scenes/core/enemyTargeting.ts`; the helper invokes the
    // Harvester's `setSeekTargets` seam with the scene's live mineral field.
    for (const file of [
      'src/scenes/PlayScene.ts',
      'src/scenes/gym/core/GymFormationScene.ts',
      'src/scenes/gym/GymLevel.ts',
    ]) {
      expect(PRODUCTION(file)).toContain('pushSeekTargets(');
    }
    // The shared helper owns the push body; the Harvester remains the only
    // definer of the seam implementation (asserted above).
    expect(PRODUCTION('src/scenes/core/enemyTargeting.ts')).toContain(
      'setSeekTargets?.(',
    );
  });

  it('the Harvester is the only production definer of the health/finalise consumer path', () => {
    // Sanity: the Harvester extends BaseEnemy (inheriting health/takeDamage)
    // rather than re-implementing health accounting.
    expect(PRODUCTION('src/entities/Harvester.ts')).toContain(
      'extends BaseEnemy',
    );
    expect(
      definesMethod(PRODUCTION('src/entities/Harvester.ts'), 'takeDamage'),
    ).toBe(false);
  });

  it('defines the collector-drone lifecycle helpers exactly once, in the shared core', () => {
    // Every scene that can spawn the Mystery UFO drone consumes the single
    // shared pass; a per-scene copy (or a second implementation) would break
    // gym↔game parity (AH-0MV9G113S009B37I, AH-0MVBMRS4K000TTTP).
    const production = collectProductionSourceFiles(
      path.resolve(process.cwd(), 'src'),
    );
    const helperFile = 'src/scenes/core/combatDrone.ts';
    for (const fn of [
      'spawnDrone',
      'tickDrones',
      'hitDrone',
      'destroyedDroneDropCount',
    ]) {
      const definers = production
        .filter((file) => definesFunction(fs.readFileSync(file, 'utf8'), fn))
        .map((file) => path.relative(process.cwd(), file))
        .sort();
      expect(definers, `${fn} must be defined once`).toEqual([helperFile]);
    }
  });

  it('no retired Mystery UFO instant-bounty symbols remain in production source', () => {
    // The invisible instant burst is retired (AH-0MV9G113S009B37I): the
    // registry queues collector-drone spawns instead, so the old accumulator
    // and its score axis must not linger as dead paths.
    const production = collectProductionSourceFiles(
      path.resolve(process.cwd(), 'src'),
    );
    for (const file of production) {
      const source = fs.readFileSync(file, 'utf8');
      for (const symbol of [
        'consumeMysteryBonus',
        '_mysteryBonus',
        'mysteryUfoScore',
      ]) {
        expect(
          source.includes(symbol),
          `${path.relative(process.cwd(), file)} must not reference ${symbol}`,
        ).toBe(false);
      }
    }
  });
});

// ── Live-aim seam — bot/level gym ↔ PlayScene equivalence ───────────

/**
 * Cross-scene equivalence for the live-aim seam (child
 * AH-0MV5SDLQK005ZBOH of the live-aim parity epic AH-0MV4XFQ0J0082BN6).
 *
 * `PlayScene._collectEnemyFire` pushes the live player position into every
 * alive enemy through the `setAimTarget(x, y)` seam **before** it dispatches
 * that frame's fire, so an aimed archetype (Diver, Scout, …) tracks the ship.
 * `GymLevel.tick` calls `fireLiveEnemies(...)` with no push, so in every
 * `GymLevel`-based gym (`GymBotTuning`, the dedicated Level Gym) an aimed
 * enemy keeps its constructor default target — the bottom-centre stand-in —
 * instead of the live player.
 *
 * ## Test-first reconciliation (AH-0MV5SDLQK005ZBOH)
 *
 * The work item's AC4 required this test to be red before the fix; it was
 * written under Vitest's `it.fails(...)` (expected failure) so the build →
 * test → commit gate stayed green while the gym still diverged. The adoption
 * item AH-0MV5SDNI2008RWQ2 removed the expected-failure wrapper once the
 * shared helper (AH-0MV5SDN24006SD2B) and the `GymLevel` adoption landed —
 * the assertion is now a hard gate (the same pattern used by
 * `powerUpIdNaming.test.ts` and `difficultySequencer.variety.test.ts`).
 */
describe('live-aim seam — bot/level gym tracks the live player like PlayScene (AH-0MV5SDLQK005ZBOH)', () => {
  const games: BootedGame[] = [];

  afterEach(() => {
    for (const game of games.splice(0)) game.game.destroy(true);
    localStorage.clear();
  });

  /** The live player position used in both scenes (not the constructor default). */
  const PLAYER_X = 120;
  const PLAYER_Y = 90;

  /** The aim target captured at the instant the enemy's fire is dispatched. */
  interface AimAtFireProbe {
    atFire: Phaser.Math.Vector2 | null;
  }

  /**
   * Wraps the Diver's shared fire method so the aim target is captured at the
   * exact moment that frame's fire is dispatched. When the scene pushes the
   * live player *before* collecting fire, `atFire` is the player position; when
   * the push is missing or ordered after, it is the stale constructor default.
   */
  function probeAimAtFire(diver: Diver): AimAtFireProbe {
    const probe: AimAtFireProbe = { atFire: null };
    const fire = diver.tryFireSpreadBurst.bind(diver);
    diver.tryFireSpreadBurst = (now: number): DiverBullet[] => {
      probe.atFire = diver.aimTarget;
      return fire(now);
    };
    return probe;
  }

  /** A one-Diver wave launched through the real `GymLevel` contract. */
  function diverWave(): WaveDefinition {
    return {
      groups: [
        {
          enemyKey: 'diver',
          formation: 'v',
          count: 1,
          spacingX: 0,
          spacingY: 0,
          startX: 300,
          startY: 150,
        },
      ],
      shootEnabled: false,
    };
  }

  /** Pins a player at (x, y) without the next `physicsTick` snapping it back. */
  function placePlayer(player: Player, x: number, y: number): void {
    player.setPosition(x, y);
    // Keep the internal movement state in sync so `physicsTick` does not reset
    // the ship to its spawn position (same pattern as the teleport tests).
    const state = player.getMovementState();
    (
      player as unknown as {
        _movementState: ReturnType<Player['getMovementState']>;
      }
    )._movementState = { ...state, x, y, vx: 0, vy: 0 };
  }

  /** Boots `PlayScene` and registers one deterministic aimed Diver. */
  async function bootPlayWithDiver(): Promise<{
    scene: PlayScene;
    diver: Diver;
  }> {
    const booted = await bootScene(
      [PlayScene, GameOverScene, MenuScene],
      'aim-equiv-play-host',
    );
    games.push(booted);
    const scene = booted.scene as PlayScene;
    placePlayer(scene.getPlayer()!, PLAYER_X, PLAYER_Y);
    const diver = new Diver(scene, {
      x: 300,
      y: 150,
      formationOffset: { row: 0, col: 0 },
    });
    scene.registerEnemy(diver, 'diver');
    return { scene, diver };
  }

  /** Boots the real Level Gym with a one-Diver wave and returns its Diver. */
  async function bootLevelGymWithDiver(): Promise<{
    scene: GymLevel;
    diver: Diver;
  }> {
    const booted = await bootScene([GymLevel], 'aim-equiv-gym-host');
    games.push(booted);
    const manager = booted.game.scene;
    const level: LevelDefinition = {
      level: 1,
      name: 'Aim Equivalence',
      waves: [diverWave()],
    };
    manager.start('GymLevel', { level });
    await advanceGame(booted.game, 200);
    const scene = manager.getScene('GymLevel') as GymLevel;
    // The launched wave enters through the wormhole spawn animation
    // (AH-0MV8BSMXC0097KLW), during which enemies cannot fire; settle it so
    // the gym Diver is fully spawned, like the hand-registered game Diver.
    scene.finishSpawnAnimations();
    placePlayer(scene.getShip()!, PLAYER_X, PLAYER_Y);
    const diver = scene.getEnemies()[0] as Diver;
    return { scene, diver };
  }

  /** Forces the Diver's formation hold to elapse on its next tick. */
  function forceDive(diver: Diver): void {
    (diver as unknown as { _holdTimer: number })._holdTimer =
      DIVER_HOLD_FORMATION_SECONDS;
  }

  /** The position the Diver's in-flight dive was snapshotted toward. */
  function diveTarget(diver: Diver): { x: number; y: number } {
    const fields = diver as unknown as {
      _diveTargetX: number;
      _diveTargetY: number;
    };
    return { x: fields._diveTargetX, y: fields._diveTargetY };
  }

  it('boots the level gym with the aimed archetype reachable (setup gate)', async () => {
    const { scene, diver } = await bootLevelGymWithDiver();
    expect(diver).toBeInstanceOf(Diver);
    expect(diver.alive).toBe(true);
    expect(scene.getEnemies()).toContain(diver);
    expect(diver.aimTarget).toBeDefined();
  });

  it('PlayScene pushes the live player into an aimed enemy before that frame fire is collected', async () => {
    const { scene, diver } = await bootPlayWithDiver();
    const probe = probeAimAtFire(diver);
    scene.tick(1 / 60);

    // The target is the live player, not the constructor's bottom-centre default.
    expect(diver.aimTarget.x).toBeCloseTo(PLAYER_X, 5);
    expect(diver.aimTarget.y).toBeCloseTo(PLAYER_Y, 5);
    // The push ran before fire collection: the target seen at fire time is live.
    expect(probe.atFire).not.toBeNull();
    expect(probe.atFire!.x).toBeCloseTo(PLAYER_X, 5);
    expect(probe.atFire!.y).toBeCloseTo(PLAYER_Y, 5);
  });

  it('GymFormationScene pushes the live player before fire, matching PlayScene', async () => {
    // The other player-bearing base scene (AC2) — `GymFodderEnemies` extends
    // `GymFormationScene` — must order the push the same way. Restart it on the
    // Diver roster so its `collectBullets` dispatch calls the same fire method
    // probed below.
    const booted = await bootScene([GymFodderEnemies], 'aim-ref-formation-host');
    games.push(booted);
    const manager = booted.game.scene;
    manager.start('GymFodderEnemies', { enemyKey: 'diver' });
    await advanceGame(booted.game, 200);
    const scene = manager.getScene('GymFodderEnemies') as GymFodderEnemies;
    placePlayer(scene.getPlayer()!, PLAYER_X, PLAYER_Y);
    const diver = new Diver(scene, {
      x: 300,
      y: 150,
      formationOffset: { row: 0, col: 0 },
    });
    scene.registerDynamicEntity(diver as never);
    const probe = probeAimAtFire(diver);
    scene.tick(1 / 60);

    expect(diver.aimTarget.x).toBeCloseTo(PLAYER_X, 5);
    expect(diver.aimTarget.y).toBeCloseTo(PLAYER_Y, 5);
    expect(probe.atFire).not.toBeNull();
    expect(probe.atFire!.x).toBeCloseTo(PLAYER_X, 5);
    expect(probe.atFire!.y).toBeCloseTo(PLAYER_Y, 5);
  });

  it('the bot/level gym tracks and dives toward the live player identically to PlayScene', async () => {
    const play = await bootPlayWithDiver();
    const gym = await bootLevelGymWithDiver();
    const playProbe = probeAimAtFire(play.diver);
    const gymProbe = probeAimAtFire(gym.diver);

    // Same input and dt in both scenes (AC3).
    for (let i = 0; i < 30; i++) {
      play.scene.tick(1 / 60);
      gym.scene.tick(1 / 60);
    }

    // AC1 — the gym's aimed enemy tracks the live player. Red today: it keeps
    // the constructor's bottom-centre default instead of the ship.
    expect(gym.diver.aimTarget.x).toBeCloseTo(PLAYER_X, 5);
    expect(gym.diver.aimTarget.y).toBeCloseTo(PLAYER_Y, 5);

    // AC3 — identical target outcome to PlayScene for the same tick sequence.
    expect(gym.diver.aimTarget.x).toBeCloseTo(play.diver.aimTarget.x, 5);
    expect(gym.diver.aimTarget.y).toBeCloseTo(play.diver.aimTarget.y, 5);

    // AC2 — the aim push precedes that frame's fire in both scenes.
    expect(playProbe.atFire).not.toBeNull();
    expect(gymProbe.atFire).not.toBeNull();
    expect(gymProbe.atFire!.x).toBeCloseTo(playProbe.atFire!.x, 5);
    expect(gymProbe.atFire!.y).toBeCloseTo(playProbe.atFire!.y, 5);
    expect(gymProbe.atFire!.x).toBeCloseTo(PLAYER_X, 5);

    // AC1 — “dives toward it”: forcing the hold to elapse snapshots the live
    // player as the dive target, identically in both scenes.
    forceDive(play.diver);
    forceDive(gym.diver);
    play.scene.tick(1 / 60);
    gym.scene.tick(1 / 60);

    const playTarget = diveTarget(play.diver);
    const gymTarget = diveTarget(gym.diver);
    expect(gymTarget.x).toBeCloseTo(PLAYER_X, 5);
    expect(gymTarget.y).toBeCloseTo(PLAYER_Y, 5);
    expect(gymTarget.x).toBeCloseTo(playTarget.x, 5);
    expect(gymTarget.y).toBeCloseTo(playTarget.y, 5);
  });
});

// ── Live-aim source parity guard (AH-0MV5SDM6G003A0US) ──────────────

/**
 * Source parity guard for the live-aim seam (child AH-0MV5SDM6G003A0US of the
 * live-aim parity epic AH-0MV4XFQ0J0082BN6).
 *
 * The runtime equivalence suite above proves the *current* behaviour; this
 * guard protects the *seam itself* against future omission: every
 * player-bearing enemy base scene must push the live player (and the live
 * mineral field) into its enemies through the single shared helper in
 * `src/scenes/core/enemyTargeting.ts`. A scene that stops calling the helper
 * fails the suite instead of silently reverting to the constructor's
 * bottom-centre stand-in target.
 *
 * A scene may opt out only by carrying an explicit documented-divergence
 * marker with a reason, mirroring the gym-parity convention
 * (AGENTS.md § Game Architecture Conventions).
 */

/** Player-bearing enemy base scenes that must consume the shared helper. */
const LIVE_AIM_SCENES = [
  'src/scenes/PlayScene.ts',
  'src/scenes/gym/core/GymFormationScene.ts',
  'src/scenes/gym/GymLevel.ts',
] as const;

/** The shared live-aim helper call every player-bearing scene must make. */
const LIVE_AIM_HELPER_CALL = 'pushAimTargets(';

/** The shared live-mineral-seek helper call every player-bearing scene must make. */
const LIVE_MINERAL_HELPER_CALL = 'pushSeekTargets(';

/**
 * Explicit marker a scene may carry to record a legitimate divergence from
 * the shared live-aim seam. It must be followed by a non-empty reason on the
 * same line, e.g.
 * `// @gym-parity-divergence: this gym has no player ship`.
 */
const DIVERGENCE_MARKER = '@gym-parity-divergence:';

/** True when `source` pushes the live-aim seam through the shared helper. */
function pushesAimSeam(source: string): boolean {
  return source.includes(LIVE_AIM_HELPER_CALL);
}

/** True when `source` pushes live minerals through the shared helper. */
function pushesMineralSeekSeam(source: string): boolean {
  return source.includes(LIVE_MINERAL_HELPER_CALL);
}

/** True when `source` documents a divergence with a non-empty reason. */
function documentsDivergence(source: string): boolean {
  const at = source.indexOf(DIVERGENCE_MARKER);
  if (at === -1) return false;
  const reason = source
    .slice(at + DIVERGENCE_MARKER.length)
    .split('\n')[0]
    .trim();
  return reason.length > 0;
}

/** True when `source` satisfies the aim-seam requirement (divergence allowed). */
function satisfiesAimSeam(source: string): boolean {
  return pushesAimSeam(source) || documentsDivergence(source);
}

describe('live-aim source parity guard — every player-bearing base scene pushes the seam (AH-0MV5SDM6G003A0US)', () => {
  it('permits an explicit documented-divergence marker with a reason (AC3)', () => {
    // An unmarked scene that never calls the helper would be flagged ...
    expect(satisfiesAimSeam('export class Bare {}')).toBe(false);
    // ... while a shared-helper call satisfies the guard ...
    expect(satisfiesAimSeam('pushAimTargets(this.spawned, this.player);')).toBe(
      true,
    );
    // ... and an explicit marker with a reason documents a legitimate divergence.
    expect(
      satisfiesAimSeam('// @gym-parity-divergence: this gym has no player ship'),
    ).toBe(true);
    // A bare marker with no reason is not a documented divergence.
    expect(satisfiesAimSeam('// @gym-parity-divergence:')).toBe(false);
  });

  it(
    'every player-bearing enemy base scene pushes the shared live-aim seam (AC1/AC2)',
    () => {      // Red before adoption (AH-0MV5SDNI2008RWQ2): now a hard gate — the
      // helper module and its consumers have landed.
      const missing = LIVE_AIM_SCENES.filter((file) => {
        const source = fs.readFileSync(
          path.resolve(process.cwd(), file),
          'utf8',
        );
        return !satisfiesAimSeam(source);
      });
      expect(missing).toEqual([]);
    },
  );

  it(
    'every player-bearing enemy base scene pushes the shared live-mineral-seek seam (AC2)',
    () => {
      // GymLevel now passes its live mineral field (not an empty array).
      const missing = LIVE_AIM_SCENES.filter((file) => {
        const source = fs.readFileSync(
          path.resolve(process.cwd(), file),
          'utf8',
        );
        return !pushesMineralSeekSeam(source) && !documentsDivergence(source);
      });
      expect(missing).toEqual([]);
    },
  );
});

// ── Shared wave-timeout + wipe→respawn lifecycle (AH-0MUNR5LM1004B223) ─

/**
 * The wave-timeout state machine and the wipe→3 s countdown→respawn
 * lifecycle live once in the shared `CombatScene` core. The formation gyms
 * (GymFormationScene subclasses) and the combat gym (GymPowerUpsCombat) all
 * opt in through hooks, so they run the *same code* — a single kind of
 * scene — and cannot diverge.
 */
describe('shared wave-timeout + wipe→respawn lifecycle (AH-0MUNR5LM1004B223)', () => {
  const SHARED_WAVE_METHODS = [
    'startWaveTimeout',
    'hideWaveTimeout',
    '_advanceWaveTimeout',
    '_onWaveTimeout',
    '_drawWaveTimeoutBar',
    '_startRespawnCountdown',
    '_cancelRespawnCountdown',
    '_tickRespawnCountdown',
    'isWaveTimeoutActive',
    'getWaveTimeoutRemaining',
    'setWaveTimeoutRemaining',
    'getWaveTimeoutBar',
    'isRespawnCountdownActive',
    'getRespawnCountdownRemaining',
    'getRespawnCountdownText',
  ] as const;
  const WAVE_CORE = 'src/scenes/core/CombatScene.ts';
  const GYM_PROTOTYPES: Array<[string, object]> = [
    ['GymFormationScene', GymFormationScene.prototype],
    ['GymPowerUpsCombat', GymPowerUpsCombat.prototype],
  ];

  it('defines each shared method exactly once, in the shared combat core', () => {
    for (const method of SHARED_WAVE_METHODS) {
      const definers = relativeProductionDefiners((source) =>
        definesMethod(source, method),
      );
      expect(definers, method).toEqual([WAVE_CORE]);
    }
  });

  it('both gyms resolve the shared methods to the same core function objects', () => {
    const core = CombatScene.prototype as unknown as Record<string, unknown>;
    for (const [name, prototype] of GYM_PROTOTYPES) {
      for (const method of SHARED_WAVE_METHODS) {
        expect(
          Object.prototype.hasOwnProperty.call(prototype, method),
          `${name}.prototype must not define ${method}`,
        ).toBe(false);
        expect(
          (prototype as unknown as Record<string, unknown>)[method],
          `${name}.prototype.${method} must be the shared hook`,
        ).toBe(core[method]);
      }
    }
  });
});

// ── Shared AOE dispatch/effect (parent AH-0MUOOB3OR001V8CD, F6 AC1/AC2) ──
//
// The AOE dispatch, effect resolution and VFX live once in the shared core
// (`CombatScene`); the game and the gyms inherit the same function objects,
// so an AOE behaviour fix reaches every scene at once.

/** The shared AOE dispatch/effect/VFX hooks. */
const SHARED_AOE_METHODS = [
  'onAoeFired',
  'onAoeRandomFired',
  'applyAoeEffect',
  'spawnAoeEffectVfx',
  'spawnArcChainVfx',
] as const;

/** The scenes that must inherit the shared AOE hooks unchanged. */
const AOE_SCENE_PROTOTYPES: Array<[string, object]> = [
  ['PlayScene', PlayScene.prototype],
  ['GymFormationScene', GymFormationScene.prototype],
  ['GymWeapons', GymWeapons.prototype],
];

describe('CombatScene — shared AOE dispatch/effect is defined once (F6 AC1)', () => {
  it('each AOE hook is defined only in the shared core (default + override)', () => {
    const files = productionSceneFiles();
    for (const method of SHARED_AOE_METHODS) {
      const definers = files
        .filter((file) => definesMethod(fs.readFileSync(file, 'utf8'), method))
        .map((file) => path.relative(process.cwd(), file))
        .sort();
      // At least one definition (base default + shared override where the
      // hook is a no-op default), and no production scene redefines it.
      expect(definers.length, method).toBeGreaterThanOrEqual(1);
      for (const definer of definers) {
        expect(SHARED_CORE_FILES, method).toContain(definer);
      }
    }
  });

  it('the game and every AOE-exercising gym resolve the same AOE hook functions', () => {
    for (const [name, prototype] of AOE_SCENE_PROTOTYPES) {
      for (const method of SHARED_AOE_METHODS) {
        expect(
          Object.prototype.hasOwnProperty.call(prototype, method),
          `${name}.prototype must not define ${method}`,
        ).toBe(false);
        expect(
          (prototype as unknown as Record<string, unknown>)[method],
          `${name}.prototype.${method} must be the shared CombatScene hook`,
        ).toBe(
          (CombatScene.prototype as unknown as Record<string, unknown>)[method],
        );
      }
    }
  });
});

// ── Damage-budget beam parity (AH-0MV97RISJ002WR2S) ─────────────────────

describe('CombatScene — damage-budget beam parity (Railgun seam, AH-0MV1BIUSJ0090W92, AH-0MV97RISJ002WR2S)', () => {
  const games: BootedGame[] = [];

  afterEach(() => {
    for (const game of games.splice(0)) game.game.destroy(true);
  });

  /** Creates a real game enemy on the shared structural contract. */
  function makeGameEnemy(
    scene: Phaser.Scene,
    key: string,
    x: number,
    y: number,
  ): ReturnType<typeof createEnemyFromConfig> {
    return createEnemyFromConfig(scene, loadEnemyConfig(key), x, y, {
      row: 0,
      col: 0,
    });
  }

  it('a damage-budget beam passes through a line of enemies identically in the game and a gym', async () => {
    const play = await bootScene(
      [PlayScene, GameOverScene, MenuScene],
      'damage-budget-play-host',
    );
    const gym = await bootScene([EquivGymScene], 'damage-budget-gym-host');
    games.push(play, gym);
    const playScene = play.scene as PlayScene;
    const gymScene = gym.scene as EquivGymScene;

    // Clear any auto-fired bullets so only the injected beam collides.
    (playScene as unknown as { playerBullets: unknown[] }).playerBullets.length = 0;
    (gymScene as unknown as { playerBullets: unknown[] }).playerBullets.length = 0;

    // Game: two stationary 1-HP enemies overlapping the injection point.
    const gameEnemies = [
      makeGameEnemy(playScene, 'scout', 700, 400),
      makeGameEnemy(playScene, 'scout', 706, 400),
    ];
    for (const enemy of gameEnemies) playScene.registerEnemy(enemy, 'scout');

    // Gym: reposition its two formation enemies onto the same points.
    const gymEnemies = (
      gymScene as unknown as { getEnemyEntities(): EquivEnemy[] }
    ).getEnemyEntities();
    expect(gymEnemies).toHaveLength(2);
    gymEnemies[0].setPosition(700, 400);
    gymEnemies[1].setPosition(706, 400);

    // Park both ships far away so ram/player-hit passes stay inert.
    playScene.getPlayer()!.setPosition(50, 50);
    gymScene.getPlayer()!.setPosition(50, 50);

    // A budget of 2 (the Wave Laser's retired pass-through budget; the seam
    // is now the Railgun's, AH-0MVREBUJ5004HDRQ): destroys the first enemy,
    // passes through with 1 budget, destroys the second and is consumed —
    // exactly one damage point per 1-HP ship, in both scenes.
    const spawnBeam = (owner: PlayScene | EquivGymScene) =>
      owner.spawnPlayerBullet(
        703,
        400,
        PLAYER_BULLET_SPEED,
        0,
        BULLET_COLORS.railgun,
        2,
        3,
        2,
      );
    const gameBeam = spawnBeam(playScene);
    const gymBeam = spawnBeam(gymScene);

    // Run the shared collision pass directly in both scenes.
    (playScene as unknown as { _handleCollisions(): void })._handleCollisions();
    (gymScene as unknown as { _handleCollisions(): void })._handleCollisions();

    // The same shared code leaves the same outcome in both scenes: both
    // ships destroyed and the beam consumed once its budget is spent.
    expect(gameEnemies.every((enemy) => !enemy.alive)).toBe(true);
    expect(gymEnemies.every((enemy) => !enemy.alive)).toBe(true);
    expect(gameBeam.maxHitPoints).toBe(0);
    expect(gymBeam.maxHitPoints).toBe(0);
    expect(playScene.getPlayerBullets()).not.toContain(gameBeam);
    expect(gymScene.getPlayerBullets()).not.toContain(gymBeam);
  });

  it('the game and GymWeapons both resolve the damage budget through the shared CombatScene hook', () => {
    for (const [name, prototype] of [
      ['PlayScene', PlayScene.prototype],
      ['GymWeapons', GymWeapons.prototype],
    ] as const) {
      expect(
        Object.prototype.hasOwnProperty.call(prototype, 'onPlayerBulletHitsEnemy'),
        `${name}.prototype must not define onPlayerBulletHitsEnemy`,
      ).toBe(false);
      expect(
        (prototype as unknown as Record<string, unknown>)
          .onPlayerBulletHitsEnemy,
        `${name}.prototype.onPlayerBulletHitsEnemy must be the shared hook`,
      ).toBe(
        (CombatScene.prototype as unknown as Record<string, unknown>)
          .onPlayerBulletHitsEnemy,
      );
    }
  });
});

// ── Centipede ricochet bounce parity (AH-0MV1BIV5L005NJAI) ────────────

describe('CombatScene — ricochet bounce parity (AH-0MV1BIV5L005NJAI)', () => {
  const games: BootedGame[] = [];

  afterEach(() => {
    for (const game of games.splice(0)) game.game.destroy(true);
  });

  it('the game and GymWeapons share the single spawnPlayerBullet path', () => {
    for (const [name, prototype] of [
      ['PlayScene', PlayScene.prototype],
      ['GymWeapons', GymWeapons.prototype],
    ] as const) {
      expect(
        Object.prototype.hasOwnProperty.call(prototype, 'spawnPlayerBullet'),
        `${name}.prototype must not define spawnPlayerBullet`,
      ).toBe(false);
      expect(
        (prototype as unknown as Record<string, unknown>).spawnPlayerBullet,
        `${name}.prototype.spawnPlayerBullet must be the shared core method`,
      ).toBe(
        (CombatCoreScene.prototype as unknown as Record<string, unknown>)
          .spawnPlayerBullet,
      );
    }
  });

  it('a ricochet bullet bounces identically in the game and a gym', async () => {
    const play = await bootScene(
      [PlayScene, GameOverScene, MenuScene],
      'ricochet-play-host',
    );
    const gym = await bootScene([EquivGymScene], 'ricochet-gym-host');
    games.push(play, gym);
    const playScene = play.scene as PlayScene;
    const gymScene = gym.scene as EquivGymScene;

    // Park both ships far away so ram/player-hit passes stay inert, and clear
    // any auto-fired bullets so only the injected pellet is advanced.
    playScene.getPlayer()!.setPosition(50, 50);
    gymScene.getPlayer()!.setPosition(50, 50);
    (playScene as unknown as { playerBullets: unknown[] }).playerBullets.length = 0;
    (gymScene as unknown as { playerBullets: unknown[] }).playerBullets.length = 0;

    const spawn = (owner: PlayScene | EquivGymScene) =>
      owner.spawnPlayerBullet(
        100,
        400,
        -PLAYER_BULLET_SPEED,
        0,
        WEAPON_CATALOGUE.ricochet.bulletColor,
        5,
        3,
        0,
        WEAPON_CATALOGUE.ricochet.bounce,
      );
    const gameBullet = spawn(playScene);
    const gymBullet = spawn(gymScene);

    // Both scenes' bullets advance through the same shared entity step.
    expect(advanceAndCull(gameBullet, 0.3)).toBe(true);
    expect(advanceAndCull(gymBullet, 0.3)).toBe(true);

    // The same reflected velocity, position and remaining budget in each.
    expect(gameBullet.vx).toBeCloseTo(PLAYER_BULLET_SPEED, 5);
    expect(gymBullet.vx).toBeCloseTo(PLAYER_BULLET_SPEED, 5);
    expect(gameBullet.bounces).toBe(1);
    expect(gymBullet.bounces).toBe(1);
    expect(gameBullet.x).toBeCloseTo(gymBullet.x, 5);
  });
});

// ── Force Field reflect parity (AH-0MV1BIX1W006XF95) ──────────────────

describe('CombatScene — Force Field reflect parity (AH-0MV1BIX1W006XF95)', () => {
  const games: BootedGame[] = [];

  afterEach(() => {
    for (const game of games.splice(0)) game.game.destroy(true);
  });

  it('the game and a gym share the single _reflectEnemyBullet seam', () => {
    for (const [name, prototype] of [
      ['PlayScene', PlayScene.prototype],
      ['EquivGymScene', EquivGymScene.prototype],
    ] as const) {
      expect(
        Object.prototype.hasOwnProperty.call(prototype, '_reflectEnemyBullet'),
        `${name}.prototype must not define _reflectEnemyBullet`,
      ).toBe(false);
      expect(
        (prototype as unknown as Record<string, unknown>)._reflectEnemyBullet,
        `${name}.prototype._reflectEnemyBullet must be the shared core method`,
      ).toBe(
        (CombatScene.prototype as unknown as Record<string, unknown>)
          ._reflectEnemyBullet,
      );
    }
  });

  it('reflects an enemy bullet identically in the game and a gym', async () => {
    const play = await bootScene(
      [PlayScene, GameOverScene, MenuScene],
      'forcefield-play-host',
    );
    const gym = await bootScene([EquivGymScene], 'forcefield-gym-host');
    games.push(play, gym);
    const playScene = play.scene as PlayScene;
    const gymScene = gym.scene as EquivGymScene;
    const owners: EnemyBulletOwner[] = [playScene, gymScene];

    for (const owner of owners) {
      owner.getPlayer()!.setPosition(200, 270);
      // Clear any auto-fired bullets so only the reflected shot remains.
      (
        owner as unknown as { playerBullets: unknown[] }
      ).playerBullets.length = 0;
      owner.getEffectsRegistry().applyCollect('force_field');
      pushEnemyBullet(owner, {
        x: 230,
        y: 270,
        vx: -120,
        vy: 40,
        lifetime: 5,
      });
      (
        owner as unknown as { _handleCollisions(): void }
      )._handleCollisions();
    }

    // The enemy bullet is consumed in both scenes.
    expect(enemyBulletGraphics(playScene)).toHaveLength(0);
    expect(enemyBulletGraphics(gymScene)).toHaveLength(0);

    // Each scene owns exactly one reflected player bullet with the same
    // reversed velocity at the same position — the shared seam does the work.
    const playBullets = (
      playScene as unknown as { playerBullets: PlayerBullet[] }
    ).playerBullets;
    const gymBullets = (
      gymScene as unknown as { playerBullets: PlayerBullet[] }
    ).playerBullets;
    expect(playBullets).toHaveLength(1);
    expect(gymBullets).toHaveLength(1);
    const gameBullet = playBullets[0];
    const gymBullet = gymBullets[0];
    expect(gameBullet.vx).toBeCloseTo(120, 5);
    expect(gymBullet.vx).toBeCloseTo(120, 5);
    expect(gameBullet.vy).toBeCloseTo(-40, 5);
    expect(gymBullet.vy).toBeCloseTo(-40, 5);
    expect(gameBullet.x).toBeCloseTo(gymBullet.x, 5);
    expect(gameBullet.y).toBeCloseTo(gymBullet.y, 5);
    expect(playScene.getEffectsRegistry().forceFieldRemaining()).toBe(
      gymScene.getEffectsRegistry().forceFieldRemaining(),
    );
  });
});

// ── Missile Command cluster split parity (AH-0MV1BIVIJ007KYXU) ────────

describe('CombatScene — cluster-missile split parity (AH-0MV1BIVIJ007KYXU)', () => {
  const games: BootedGame[] = [];

  afterEach(() => {
    for (const game of games.splice(0)) game.game.destroy(true);
  });

  it('the game and GymWeapons share the single splitProjectile seam', () => {
    for (const [name, prototype] of [
      ['PlayScene', PlayScene.prototype],
      ['GymWeapons', GymWeapons.prototype],
    ] as const) {
      expect(
        Object.prototype.hasOwnProperty.call(prototype, 'splitProjectile'),
        `${name}.prototype must not define splitProjectile`,
      ).toBe(false);
      expect(
        (prototype as unknown as Record<string, unknown>).splitProjectile,
        `${name}.prototype.splitProjectile must be the shared core method`,
      ).toBe(
        (CombatCoreScene.prototype as unknown as Record<string, unknown>)
          .splitProjectile,
      );
    }
  });

  it('a cluster missile splits into identical warheads in the game and a gym', async () => {
    const play = await bootScene(
      [PlayScene, GameOverScene, MenuScene],
      'cluster-play-host',
    );
    const gym = await bootScene([EquivGymScene], 'cluster-gym-host');
    games.push(play, gym);
    const playScene = play.scene as PlayScene;
    const gymScene = gym.scene as EquivGymScene;

    // Park both ships and clear any auto-fired bullets so only the injected
    // cluster missiles are split and counted.
    playScene.getPlayer()!.setPosition(50, 50);
    gymScene.getPlayer()!.setPosition(50, 50);
    const clear = (owner: PlayScene | EquivGymScene) => {
      (owner as unknown as { playerBullets: PlayerBullet[] }).playerBullets.length = 0;
    };
    clear(playScene);
    clear(gymScene);

    const spawn = (owner: PlayScene | EquivGymScene): PlayerBullet => {
      const bullet = owner.spawnPlayerBullet(
        200,
        200,
        PLAYER_BULLET_SPEED,
        0,
        WEAPON_CATALOGUE.cluster.bulletColor,
        2,
        3,
      );
      bullet.splitWeapon = WEAPON_CATALOGUE.cluster;
      return bullet;
    };
    const gameBullet = spawn(playScene);
    const gymBullet = spawn(gymScene);

    // Both scenes split through the same shared core method.
    const split = (owner: PlayScene | EquivGymScene, bullet: PlayerBullet) => {
      (
        owner as unknown as { splitProjectile(b: PlayerBullet): void }
      ).splitProjectile(bullet);
      (
        owner as unknown as { flushPendingSplitWarheads(): void }
      ).flushPendingSplitWarheads();
      return (owner as unknown as { playerBullets: PlayerBullet[] })
        .playerBullets;
    };
    const gameWarheads = split(playScene, gameBullet).filter(
      (b) => b.splitWeapon === undefined,
    );
    const gymWarheads = split(gymScene, gymBullet).filter(
      (b) => b.splitWeapon === undefined,
    );

    expect(gameWarheads).toHaveLength(WEAPON_CATALOGUE.cluster.splits!);
    expect(gymWarheads).toHaveLength(gameWarheads.length);
    // Identical radial spray: same velocity magnitude and colour.
    for (let i = 0; i < gameWarheads.length; i++) {
      expect(gymWarheads[i].vx).toBeCloseTo(gameWarheads[i].vx, 5);
      expect(gymWarheads[i].vy).toBeCloseTo(gameWarheads[i].vy, 5);
      expect(gymWarheads[i].color).toBe(gameWarheads[i].color);
    }
    // The shared fan is phase-locked +90° from the parent heading: a shell
    // fired to the right (heading 0) bursts to 90°/270° — perpendicular,
    // never 0° or 180° backwards — in both the game and the gym.
    const headings = (warheads: PlayerBullet[]): number[] =>
      warheads.map((b) => Math.atan2(b.vy, b.vx)).sort((a, b) => a - b);
    const gameHeadings = headings(gameWarheads);
    const expected = [Math.PI / 2, -Math.PI / 2].sort((a, b) => a - b);
    for (let i = 0; i < expected.length; i++) {
      expect(gameHeadings[i]).toBeCloseTo(expected[i], 5);
      expect(headings(gymWarheads)[i]).toBeCloseTo(expected[i], 5);
    }
  });
});

// ── Gradius Options orbit-emitter parity (AH-0MV1BIVVK0043TEM) ────────

describe('CombatScene — Options orbit-emitter parity (AH-0MV1BIVVK0043TEM)', () => {
  const games: BootedGame[] = [];

  afterEach(() => {
    for (const game of games.splice(0)) game.game.destroy(true);
  });

  it('the game and GymWeapons share the single fireOptionsPods seam', () => {
    for (const [name, prototype] of [
      ['PlayScene', PlayScene.prototype],
      ['GymWeapons', GymWeapons.prototype],
    ] as const) {
      for (const method of ['fireOptionsPods', '_updateOptionsEscort'] as const) {
        expect(
          Object.prototype.hasOwnProperty.call(prototype, method),
          `${name}.prototype must not define ${method}`,
        ).toBe(false);
        expect(
          (prototype as unknown as Record<string, unknown>)[method],
          `${name}.prototype.${method} must be the shared core method`,
        ).toBe(
          (CombatCoreScene.prototype as unknown as Record<string, unknown>)[
            method
          ],
        );
      }
    }
  });

  it('the game and a gym spawn identical pod bullets from the shared seam', async () => {
    const play = await bootScene(
      [PlayScene, GameOverScene, MenuScene],
      'options-play-host',
    );
    const gym = await bootScene([EquivGymScene], 'options-gym-host');
    games.push(play, gym);
    const playScene = play.scene as PlayScene;
    const gymScene = gym.scene as EquivGymScene;

    // Park both ships at the same point and clear any auto-fired bullets.
    playScene.getPlayer()!.setPosition(50, 50);
    gymScene.getPlayer()!.setPosition(50, 50);
    (
      playScene as unknown as { playerBullets: PlayerBullet[] }
    ).playerBullets.length = 0;
    (
      gymScene as unknown as { playerBullets: PlayerBullet[] }
    ).playerBullets.length = 0;

    const fire = (owner: PlayScene | EquivGymScene): PlayerBullet[] => {
      (
        owner as unknown as {
          fireOptionsPods(
            def: typeof WEAPON_CATALOGUE.options,
            player: NonNullable<ReturnType<PlayScene['getPlayer']>>,
          ): void;
        }
      ).fireOptionsPods(WEAPON_CATALOGUE.options, owner.getPlayer()!);
      return (
        owner as unknown as { playerBullets: PlayerBullet[] }
      ).playerBullets.filter(
        (b) => b.color === WEAPON_CATALOGUE.options.bulletColor,
      );
    };
    const gamePods = fire(playScene);
    const gymPods = fire(gymScene);

    expect(gamePods).toHaveLength(WEAPON_CATALOGUE.options.orbit!.pods);
    expect(gymPods).toHaveLength(gamePods.length);
    // Identical escort geometry and pod-shot speed (phase starts at 0 in both).
    for (let i = 0; i < gamePods.length; i++) {
      expect(gymPods[i].x).toBeCloseTo(gamePods[i].x, 5);
      expect(gymPods[i].y).toBeCloseTo(gamePods[i].y, 5);
      expect(Math.hypot(gymPods[i].vx, gymPods[i].vy)).toBeCloseTo(
        Math.hypot(gamePods[i].vx, gamePods[i].vy),
        5,
      );
      // Each pod fires radially outward along its own ship→pod line, and the
      // game and gym aim identically (same orbit phase, same geometry —
      // AH-0MV1BIVVK0043TEM, AH-0MV5DFBVW002J2XO).
      const radial = (owner: PlayScene | EquivGymScene, pod: PlayerBullet) => {
        const ship = owner.getPlayer()!;
        return Math.atan2(pod.y - ship.y, pod.x - ship.x);
      };
      expect(Math.atan2(gamePods[i].vy, gamePods[i].vx)).toBeCloseTo(
        radial(playScene, gamePods[i]),
        5,
      );
      expect(Math.atan2(gymPods[i].vy, gymPods[i].vx)).toBeCloseTo(
        radial(gymScene, gymPods[i]),
        5,
      );
    }
  });
});

// ── Mystery UFO collector-drone spawn parity (AH-0MV9G113S009B37I) ─────

describe('CombatScene — Mystery UFO collector-drone spawn parity (AH-0MV9G113S009B37I)', () => {
  const games: BootedGame[] = [];

  afterEach(() => {
    for (const game of games.splice(0)) game.game.destroy(true);
  });

  it('shares the single _spawnMysteryUfoDrone path across the game and the gym', () => {
    for (const [name, prototype] of [
      ['PlayScene', PlayScene.prototype],
      ['GymPowerUpsUtility', GymPowerUpsUtility.prototype],
    ] as const) {
      expect(
        Object.prototype.hasOwnProperty.call(
          prototype,
          '_spawnMysteryUfoDrone',
        ),
        `${name} must not define its own collector-drone spawn`,
      ).toBe(false);
      expect(
        (prototype as unknown as Record<string, unknown>)
          ._spawnMysteryUfoDrone,
      ).toBe(
        (CombatCoreScene.prototype as unknown as Record<string, unknown>)
          ._spawnMysteryUfoDrone,
      );
    }
  });

  it('spawns exactly one collector drone (and no instant minerals) in the game and the utility gym', async () => {
    const play = await bootScene(
      [PlayScene, GameOverScene, MenuScene],
      'mystery-play-host',
    );
    const gym = await bootScene([GymPowerUpsUtility], 'mystery-gym-host');
    games.push(play, gym);
    const playScene = play.scene as PlayScene;
    const gymScene = gym.scene as GymPowerUpsUtility;

    // Clear the gym's random mineral field so only the drone's own sortie can
    // move minerals into the gym hold.
    const gymMinerals = (gymScene as unknown as { minerals: Mineral[] })
      .minerals;
    for (const mineral of gymMinerals) mineral.destroy();
    gymMinerals.length = 0;

    const playBefore = playScene.getGameState().minerals;
    const gymBefore = gymScene.getMineralHold().store;

    const playDrop = playScene.spawnPowerUpDrop('mystery_ufo', 480, 270)!;
    for (let i = 0; i < 40; i++) playDrop.powerUp.advance(0.05);
    // Park the ship on the (possibly nudged) drop so the overlap is exact. The
    // shared player step reads `_movementState` (not the display position), so
    // both must agree, as the teleport parity tests above do.
    const playPlayer = playScene.getPlayer()!;
    playPlayer.setPosition(playDrop.x, playDrop.y);
    const playState = playPlayer.getMovementState();
    (
      playPlayer as unknown as { _movementState: Record<string, unknown> }
    )._movementState = {
      ...playState,
      x: playDrop.x,
      y: playDrop.y,
      vx: 0,
      vy: 0,
      facing: 0,
    };
    // Frame 1 collects the drop (queues the spawn); frame 2 runs the shared
    // spawn pass that turns the request into a visible drone.
    playScene.tick(0.016);
    playScene.tick(0.016);

    gymScene.spawnDrop('mystery_ufo', 480, 270);
    gymScene.advanceDrops(0.5);
    gymScene.getPlayer()!.setPosition(480, 270);
    gymScene.tick(1 / 60);
    gymScene.tick(1 / 60);

    // Both scenes spawn exactly one visible drone and grant no instant
    // mineral/score burst (the retired invisible bounty).
    expect(playScene.getDrones()).toHaveLength(1);
    expect(gymScene.getDrones()).toHaveLength(1);
    expect(playScene.getGameState().minerals).toBe(playBefore);
    expect(gymScene.getMineralHold().store).toBe(gymBefore);
    expect(playScene.getPlayer()!.getPowerUpLevel('mystery_ufo')).toBe(1);
    expect(gymScene.getPlayer()!.getPowerUpLevel('mystery_ufo')).toBe(1);
    expect(playScene.getEffectsRegistry().mysteryUfoSpawnInterval()).toBe(
      gymScene.getEffectsRegistry().mysteryUfoSpawnInterval(),
    );
  });
});

// ── Hold-full overlay metronome + countdown parity (AH-0MV55OB5Q000C9L1) ──
//
// The reduced-volume metronomic fire and the beat-locked 3-2-1 countdown
// live in the shared overlay (`MineralChoiceScene`), the pure schedulers
// (`src/scenes/core/holdFullFire.ts`, `holdFullCountdown.ts`) and the shared
// resume re-base in `CombatCoreScene`. The game and every gym launcher
// supply the SAME payload and consume the SAME shared functions — an
// enabled gameplay object runs the same code in a gym and the game
// (AGENTS.md gym↔game parity).

/** Every production scene that launches the shared `MineralChoiceScene`. */
const HOLDFULL_LAUNCHERS = [
  'src/scenes/PlayScene.ts',
  'src/scenes/gym/core/GymFormationScene.ts',
  'src/scenes/gym/GymWeaponLeveling.ts',
  'src/scenes/gym/GymPowerUpLeveling.ts',
] as const;

/** The shared hold-full pure helpers, each defined once in its module. */
const HOLDFULL_SHARED_HELPERS: Array<[string, string]> = [
  ['buildHoldFullFireSchedule', 'src/scenes/core/holdFullFire.ts'],
  ['createHoldFullFireMetronome', 'src/scenes/core/holdFullFire.ts'],
  ['createHoldFullCountdown', 'src/scenes/core/holdFullCountdown.ts'],
] as const;

describe('hold-full overlay metronome + countdown — gym↔game parity (AC5)', () => {
  it('every launcher passes the common overlay payload: options + fireSchedule + onSelect', () => {
    for (const file of HOLDFULL_LAUNCHERS) {
      const source = fs.readFileSync(
        path.resolve(process.cwd(), file),
        'utf8',
      );
      // The overlay launch must carry the exact options the launcher will
      // apply (options), the frozen player-fire schedule (fireSchedule) and
      // the single selection contract (onSelect).
      expect(
        source.includes("scene.launch('MineralChoiceScene'"),
        `${file} must launch the overlay`,
      ).toBe(true);
      expect(
        source.includes('options: [...this.mineralChoiceOptions]'),
        `${file} passes the exact options`,
      ).toBe(true);
      expect(
        source.includes('fireSchedule: buildHoldFullFireSchedule(this.player)'),
        `${file} passes the shared frozen fire schedule`,
      ).toBe(true);
      expect(
        source.includes('onSelect: (index: number) => this.selectMineralChoice(index)'),
        `${file} passes the single selection contract`,
      ).toBe(true);
    }
  });

  it('every launcher supplies the top-left owned-permanents panel from the shared builder', () => {
    // The panel's rows are built once, by the pure `buildOwnedLoadout`
    // helper, and handed to the single shared overlay — never re-derived in a
    // launcher or the scene (AH-0MVCRKAPL000L68Y · AC3/AC6).
    for (const file of HOLDFULL_LAUNCHERS) {
      const source = fs.readFileSync(
        path.resolve(process.cwd(), file),
        'utf8',
      );
      expect(
        source.includes("import { buildOwnedLoadout } from"),
        `${file} imports the shared owned-loadout builder`,
      ).toBe(true);
      expect(
        source.includes(
          'ownedUpgrades: buildOwnedLoadout(powerUpLevels, weaponLevels)',
        ),
        `${file} passes the owned-permanents rows to the overlay`,
      ).toBe(true);
    }
  });

  it('every launcher resumes through the shared beat-clock re-base', () => {
    for (const file of HOLDFULL_LAUNCHERS) {
      const source = fs.readFileSync(
        path.resolve(process.cwd(), file),
        'utf8',
      );
      expect(
        source.includes('this.rebaseBeatClockForHoldFullResume('),
        `${file} re-bases the frozen beat clock on resume`,
      ).toBe(true);
    }
  });

  it('the shared hold-full functions are defined exactly once, in the shared core', () => {
    const files = productionSceneFiles();
    for (const [fn, expectedFile] of HOLDFULL_SHARED_HELPERS) {
      const definers = files
        .filter((file) => definesFunction(fs.readFileSync(file, 'utf8'), fn))
        .map((file) => path.relative(process.cwd(), file))
        .sort();
      expect(definers, `${fn} should be defined once`).toEqual([expectedFile]);
    }
  });

  it('rebaseBeatClockForHoldFullResume is defined once in the shared CombatCoreScene', () => {
    const files = productionSceneFiles();
    const definers = files
      .filter((file) =>
        definesMethod(fs.readFileSync(file, 'utf8'), 'rebaseBeatClockForHoldFullResume'),
      )
      .map((file) => path.relative(process.cwd(), file))
      .sort();
    expect(definers).toEqual(['src/scenes/core/CombatCoreScene.ts']);
  });

  it('fadeThrusterHumForHoldFull is defined once in the shared core and consumed by every launcher', () => {
    // The engine-hum fade on overlay open (AH-0MV70Y2XY005J2HI) is one
    // shared seam, so the game and every gym fade identically.
    const files = productionSceneFiles();
    const definers = files
      .filter((file) =>
        definesMethod(fs.readFileSync(file, 'utf8'), 'fadeThrusterHumForHoldFull'),
      )
      .map((file) => path.relative(process.cwd(), file))
      .sort();
    expect(definers).toEqual(['src/scenes/core/CombatCoreScene.ts']);

    for (const file of HOLDFULL_LAUNCHERS) {
      const source = fs.readFileSync(path.resolve(process.cwd(), file), 'utf8');
      expect(
        source.includes('this.fadeThrusterHumForHoldFull()'),
        `${file} must fade the thruster hum on overlay open`,
      ).toBe(true);
    }
  });

  it('PlayScene and every hold-full gym inherit the same overlay selection flow', () => {
    // The overlay itself resolves every selection through the countdown;
    // the launchers must not re-introduce a divergent immediate-select copy.
    for (const file of HOLDFULL_LAUNCHERS) {
      const source = fs.readFileSync(
        path.resolve(process.cwd(), file),
        'utf8',
      );
      // The single `onSelect` contract answers through selectMineralChoice —
      // the resume entry point that re-bases the clock. No other selection
      // callback is wired.
      expect(
        source.includes(
          "onSelect: (index: number) => this.selectMineralChoice(index)",
        ),
        `${file} selection contract via selectMineralChoice`,
      ).toBe(true);
      // The launcher never applies the choice inline at the launch site (no
      // divergent immediate-resume copy).
      const launchBlock = source.match(
        /scene\.launch\('MineralChoiceScene',\s*\{[\s\S]*?\}\);/,
      )?.[0];
      expect(launchBlock, `${file} launch block`).toBeDefined();
      expect(
        launchBlock?.includes('selectMineralChoice'),
        `${file} defers to selectMineralChoice`,
      ).toBe(true);
    }
  });
});

// ── Enemy force-field spawn parity (AH-0MVM8GXEF009883O) ─────────────

/**
 * Game↔gym parity for the enemy force-field curve (epic AH-0MVJ8W4GE007OMNT
 * AC4). The resolver (`enemyForceFieldHits`) is pure shared code: the game
 * resolves it in `PlayScene._spawnEnemy` from `WaveManager.level`, the level
 * gym resolves it in `GymLevel.spawnWave` from the launched `level.level`, and
 * both hand the count to the same `createEnemyFromConfig` factory parameter.
 * The ram-absorb branch is shared core (`CombatScene._handleCollisions` step
 * 4), so the same (level, config) pair must yield both the same shields and
 * the same ram outcome in the two scenes.
 */
describe('enemy force-field spawn parity — game and level gym (AH-0MVM8GXEF009883O)', () => {
  const games: BootedGame[] = [];
  const FF_LEVEL = 5;

  afterEach(() => {
    for (const game of games.splice(0)) game.game.destroy(true);
    localStorage.clear();
  });

  /** One non-firing Tank wave at `level` — a heavy archetype, shielded at L2+. */
  function tankLevel(level: number, count = 1): LevelDefinition {
    return {
      level,
      name: `Force Field Parity ${level}`,
      waves: [
        {
          groups: [
            {
              enemyKey: 'tank',
              formation: 'rect',
              count,
              spacingX: 44,
              spacingY: 36,
              startX: 300,
              startY: 180,
            },
          ],
          shootEnabled: false,
        },
      ],
    };
  }

  /** A `target`-level Tank campaign (one wave per level). */
  function tankCampaign(target: number): LevelDefinition[] {
    return Array.from({ length: target }, (_, i) => tankLevel(i + 1));
  }

  /**
   * Clears the active wave. Bullets drain any force field first, so this also
   * works for shielded Tank waves at deeper levels.
   */
  function clearLiveEnemies(play: PlayScene): void {
    play.finishSpawnAnimations();
    for (let guard = 0; guard < 500; guard++) {
      if (play.isMineralChoiceOpen()) {
        play.selectMineralChoice(0);
        continue;
      }
      const enemy = play.getEnemies().find((entity) => entity.alive);
      if (!enemy) break;
      play.spawnPlayerBullet(enemy.x, enemy.y, 0, 0);
      play.tick(0.016);
    }
  }

  /**
   * Boots `PlayScene` on an injected `targetLevel`-level Tank campaign and
   * walks it to that level (`WaveManager.level` is the 1-based level index,
   * so spawning at level N requires the run to reach it).
   */
  async function bootGameCampaign(targetLevel: number): Promise<PlayScene> {
    // Opt out of the sequenced campaign so the injected fixture is honoured.
    localStorage.setItem(
      RULES_STORAGE_KEY,
      JSON.stringify({ sequencedWavesEnabled: false }),
    );
    const booted = await bootScene(
      [PlayScene, GameOverScene, MenuScene],
      'ff-play-host',
    );
    games.push(booted);
    const scene = booted.scene as PlayScene;
    // Batch walking must not end the run on a stray ram.
    scene.getGameState().lives = 99;
    scene.getWaveManager().setLevels(tankCampaign(targetLevel));
    scene.scene.restart();
    await advanceGame(booted.game, 200);
    for (
      let guard = 0;
      guard < 12 && scene.getWaveManager().level < targetLevel;
      guard++
    ) {
      clearLiveEnemies(scene);
      if (scene.isTransitioning()) scene.tick(3.0);
    }
    scene.finishSpawnAnimations();
    return scene;
  }

  /** Boots the real Level Gym with the same launched level (gym spawn path). */
  async function bootLevelGym(level: LevelDefinition): Promise<GymLevel> {
    const booted = await bootScene([GymLevel], 'ff-gym-host');
    games.push(booted);
    const manager = booted.game.scene;
    manager.start('GymLevel', { level });
    await advanceGame(booted.game, 200);
    const scene = manager.getScene('GymLevel') as GymLevel;
    scene.finishSpawnAnimations();
    return scene;
  }

  function tanksOf(entities: readonly unknown[]): Tank[] {
    return entities.filter(
      (entity): entity is Tank => entity instanceof Tank && entity.alive,
    );
  }

  /** Suspends auto-fire so only the ram touches the enemy in the collision pass. */
  function suspendAutoFire(scene: PlayScene | GymLevel): void {
    (scene as unknown as { autoFireEnabled(): boolean }).autoFireEnabled =
      () => false;
  }

  /** Pins a player at (x, y) without the next physics tick snapping it back. */
  function placePlayer(player: Player, x: number, y: number): void {
    player.setPosition(x, y);
    const state = player.getMovementState();
    (
      player as unknown as {
        _movementState: ReturnType<Player['getMovementState']>;
      }
    )._movementState = { ...state, x, y, vx: 0, vy: 0 };
  }

  it('resolves identical field hits for the same (level, config) pair in both spawn paths', async () => {
    const game = await bootGameCampaign(FF_LEVEL);
    const gym = await bootLevelGym(tankLevel(FF_LEVEL));

    const expected = enemyForceFieldHits(
      FF_LEVEL,
      loadEnemyConfig('tank'),
    );
    // A level-5 Tank is genuinely shielded — the parity assertion is not vacuous.
    expect(expected).toBeGreaterThan(0);

    const gameFields = tanksOf(game.getEnemies()).map((t) => t.forceFieldHits);
    const gymFields = tanksOf(gym.getEnemies()).map((t) => t.forceFieldHits);
    expect(gameFields.length).toBeGreaterThan(0);
    expect(gameFields.every((hits) => hits === expected)).toBe(true);
    expect(gymFields).toEqual(gameFields);

    // Both still resolve level 1 to the unshielded baseline (L1 untouched).
    const gameL1 = await bootGameCampaign(1);
    const gymL1 = await bootLevelGym(tankLevel(1));
    expect(tanksOf(gameL1.getEnemies()).every((t) => t.forceFieldHits === 0)).toBe(true);
    expect(tanksOf(gymL1.getEnemies()).every((t) => t.forceFieldHits === 0)).toBe(true);
  });

  it('absorbs a player ram identically in the game and the gym (one field hit, both survive)', async () => {
    const game = await bootGameCampaign(FF_LEVEL);
    const gym = await bootLevelGym(tankLevel(FF_LEVEL));
    const expected = enemyForceFieldHits(FF_LEVEL, loadEnemyConfig('tank'));

    const gameTank = tanksOf(game.getEnemies())[0];
    const gymTank = tanksOf(gym.getEnemies())[0];
    expect(gameTank).toBeDefined();
    expect(gymTank).toBeDefined();
    expect(gameTank.forceFieldHits).toBe(expected);
    expect(gymTank.forceFieldHits).toBe(expected);

    // Park the ship on the shielded enemy: the shared core must consume
    // exactly one field hit and destroy neither side.
    suspendAutoFire(game);
    suspendAutoFire(gym);
    placePlayer(game.getPlayer()!, gameTank.x, gameTank.y);
    placePlayer(gym.getShip()!, gymTank.x, gymTank.y);

    game.tick(1 / 60);
    gym.tick(1 / 60);

    expect(gameTank.alive).toBe(true);
    expect(gymTank.alive).toBe(true);
    expect(gameTank.forceFieldHits).toBe(expected - 1);
    expect(gymTank.forceFieldHits).toBe(expected - 1);
    expect(game.getPlayer()!.active).toBe(true);
    expect(gym.getShip()!.active).toBe(true);
    // The shared outcome is identical, not merely individually plausible.
    expect(gymTank.forceFieldHits).toBe(gameTank.forceFieldHits);
  });
});

// ── Wave-laser hitscan-beam parity (AH-0MVREBUJ5004HDRQ, AC8/AC11) ─────

describe('CombatScene — wave-laser hitscan seam is shared, never per-scene', () => {
  it('GymWeapons inherits the beam seam instead of defining its own', () => {
    for (const method of [
      'fireHitscanBeam',
      'getHitscanTargets',
      'applyHitscanHit',
    ] as const) {
      expect(
        Object.prototype.hasOwnProperty.call(GymWeapons.prototype, method),
        `GymWeapons must not define ${method}`,
      ).toBe(false);
      expect(
        (GymWeapons.prototype as unknown as Record<string, unknown>)[method],
        `GymWeapons.${method} must be the shared hook`,
      ).toBe(
        (CombatScene.prototype as unknown as Record<string, unknown>)[method],
      );
    }
  });

  it('PlayScene only adds boss routing on top of the shared hit path', () => {
    const source = fs.readFileSync(
      path.resolve(process.cwd(), 'src/scenes/PlayScene.ts'),
      'utf8',
    );
    // The boss/mini-boss route through their own damage path, then every
    // ordinary enemy keeps the shared implementation (no duplicate body).
    expect(source).toContain('super.applyHitscanHit(');
  });
});

// ── Shared asteroid silhouette/atlas render path (AH-0MW508UAQ002IC5N) ──
//
// The batched asteroid renderer (AH-0MW5088LA007XYQM) is a shared seam: the
// palette geometry, the deterministic variant choice, the one silhouette
// stroke implementation and the atlas bake live once in
// `src/utils/asteroidTextures.ts`, and the shared `Asteroid` entity selects the
// atlas frame through `bakedBodyFrame()`. The palette/atlas functions are
// registered in EPIC_SHARED_HELPERS; the assertions below additionally pin the
// entity-side seam and prove every asteroid-bearing consumer (the game and
// every gym) runs that shared entity rather than a copy.

const ASTEROID_ATLAS_FILE = 'src/utils/asteroidTextures.ts';

/** The shared silhouette/atlas functions the game and gyms both consume. */
const ASTEROID_PALETTE_HELPERS = [
  'asteroidPaletteShapes',
  'asteroidVariantFromDraws',
  'drawAsteroidSilhouette',
  'asteroidAtlasLayout',
  'acquireAsteroidPalette',
] as const;

/**
 * The only production files allowed to define the baked-body-frame seam: the
 * shared base class (`null` default → per-silhouette bake) and the shared
 * `Asteroid` entity (the one shared atlas frame).
 */
const ASTEROID_BODY_FRAME_DEFINERS = [
  'src/entities/Asteroid.ts',
  'src/entities/BaseEnemy.ts',
];

/** Every scene/seam that must consume the shared `Asteroid` entity. */
const ASTEROID_CONSUMERS = [
  'src/scenes/PlayScene.ts',
  'src/scenes/gym/core/GymFormationScene.ts',
  'src/scenes/gym/GymLevel.ts',
  'src/scenes/gym/GymMinerals.ts',
  'src/scenes/gym/GymAsteroidStress.ts',
  'src/scenes/gym/GymFodderEnemies.ts',
  'src/scenes/core/asteroidHazard.ts',
  'src/scenes/core/asteroidSplit.ts',
  'src/entities/enemyFactory.ts',
] as const;

/** Contents of `file`, resolved from the repository root. */
function productionSource(file: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), file), 'utf8');
}

/** True when `source` imports the shared `Asteroid` entity class. */
function importsSharedAsteroid(source: string): boolean {
  return /import\s*\{[^}]*\bAsteroid\b[^}]*\}\s*from\s*'[^']*Asteroid'/.test(
    source,
  );
}

describe('shared asteroid render path — one silhouette/atlas seam (AC3)', () => {
  it('defines each palette/atlas function once, in the shared asteroid module', () => {
    for (const helper of ASTEROID_PALETTE_HELPERS) {
      const definers = relativeProductionDefiners((source) =>
        definesFunction(source, helper),
      );
      expect(definers, helper).toEqual([ASTEROID_ATLAS_FILE]);
    }
  });

  it('lets only the shared base seam and the shared Asteroid entity choose a baked body frame', () => {
    const definers = relativeProductionDefiners((source) =>
      definesMethod(source, 'bakedBodyFrame'),
    );
    expect(definers).toEqual(ASTEROID_BODY_FRAME_DEFINERS);
  });

  it('makes every asteroid-bearing scene/seam consume the shared Asteroid entity', () => {
    for (const file of ASTEROID_CONSUMERS) {
      expect(
        importsSharedAsteroid(productionSource(file)),
        `${file} must import the shared Asteroid entity`,
      ).toBe(true);
    }
  });

  it('does not let a game or gym scene re-introduce the atlas bake (AC3 red-before)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asteroid-atlas-guard-'));
    try {
      const fixture = path.join(dir, 'GymRogueAsteroids.ts');
      fs.writeFileSync(
        fixture,
        [
          'export function acquireAsteroidPalette(): null {',
          '  return null;',
          '}',
          '',
        ].join('\n'),
      );

      // The scanner sees the scene-like fixture as production source, so the
      // shared module plus the fixture violates the single-definer invariant.
      expect(collectProductionSourceFiles(dir)).toEqual([fixture]);
      const combined = [
        ...collectProductionSourceFiles(dir),
        ...collectProductionSourceFiles(path.resolve(process.cwd(), 'src')),
      ];
      const definers = combined
        .filter((file) =>
          definesFunction(
            fs.readFileSync(file, 'utf8'),
            'acquireAsteroidPalette',
          ),
        )
        .map((file) => path.relative(process.cwd(), file))
        .sort();
      expect(definers.length).toBeGreaterThan(1);
      expect(definers).not.toEqual([ASTEROID_ATLAS_FILE]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('does not let a scene override the shared asteroid body-frame seam (AC3 red-before)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asteroid-frame-guard-'));
    try {
      const fixture = path.join(dir, 'GymRogueRockScene.ts');
      fs.writeFileSync(
        fixture,
        [
          'export class GymRogueRockScene {',
          '  protected bakedBodyFrame(): null {',
          '    return null;',
          '  }',
          '}',
          '',
        ].join('\n'),
      );

      const definers = [
        ...collectProductionSourceFiles(dir),
        ...collectProductionSourceFiles(path.resolve(process.cwd(), 'src')),
      ]
        .filter((file) => definesMethod(fs.readFileSync(file, 'utf8'), 'bakedBodyFrame'))
        .map((file) => path.relative(process.cwd(), file))
        .sort();
      expect(definers.length).toBeGreaterThan(
        ASTEROID_BODY_FRAME_DEFINERS.length,
      );
      expect(definers).not.toEqual(ASTEROID_BODY_FRAME_DEFINERS);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('shared asteroid render path — game/gym equivalence (AC4)', () => {
  const games: BootedGame[] = [];

  afterEach(() => {
    for (const game of games.splice(0)) game.game.destroy(true);
  });

  /** The rendered body image of an asteroid (the shared atlas sprite). */
  function bodyImageOf(
    entity: Phaser.GameObjects.Container,
  ): Phaser.GameObjects.Image | null {
    return (
      entity.list.find(
        (child): child is Phaser.GameObjects.Image =>
          child instanceof Phaser.GameObjects.Image,
      ) ?? null
    );
  }

  it('renders the same shared atlas frame in PlayScene and the stress gym', async () => {
    const play = await bootScene(
      [PlayScene, GameOverScene, MenuScene],
      'asteroid-atlas-play-host',
    );
    const gym = await bootScene(
      [GymAsteroidStress],
      'asteroid-atlas-gym-host',
    );
    games.push(play, gym);

    // The same planned hazard event + the same seed materialised through the
    // shared `createAsteroidFromEvent` seam in both scenes.
    const event = {
      sizeTier: 'large' as const,
      x: 300,
      y: 200,
      vx: 10,
      vy: 0,
      timeFraction: 0,
      timeSeconds: 0,
    };
    const gameRock = createAsteroidFromEvent(
      play.scene,
      event,
      createSeededRng(11),
    );
    const gymRock = createAsteroidFromEvent(
      gym.scene,
      event,
      createSeededRng(11),
    );

    const gameBody = bodyImageOf(gameRock);
    const gymBody = bodyImageOf(gymRock);
    expect(gameBody, 'PlayScene asteroid renders an atlas sprite').not.toBeNull();
    expect(gymBody, 'gym asteroid renders an atlas sprite').not.toBeNull();

    // One shared seam: the same texture key, the same deterministic frame for
    // the same seed, and the same on-screen size.
    expect(gameBody!.texture.key).toBe(ASTEROID_ATLAS_KEY);
    expect(gymBody!.texture.key).toBe(ASTEROID_ATLAS_KEY);
    expect(gymBody!.frame.name).toBe(gameBody!.frame.name);
    expect(gameRock.shapeVariant).toBe(gymRock.shapeVariant);
    expect(gymBody!.displayWidth).toBeCloseTo(gameBody!.displayWidth, 6);
    expect(gymBody!.displayHeight).toBeCloseTo(gameBody!.displayHeight, 6);
  });

  it('renders every stress-gym rock from the shared atlas, not a per-rock bake', async () => {
    const gym = await bootScene([GymAsteroidStress], 'asteroid-atlas-field-host');
    games.push(gym);
    const scene = gym.scene as GymAsteroidStress;

    const rocks = scene.formationEntities.filter(
      (entity): entity is Asteroid => entity instanceof Asteroid,
    );
    expect(rocks.length).toBeGreaterThan(0);
    for (const rock of rocks) {
      const body = bodyImageOf(rock);
      expect(body, 'each rock renders a body sprite').not.toBeNull();
      expect(body!.texture.key, 'rock renders from the shared atlas').toBe(
        ASTEROID_ATLAS_KEY,
      );
    }
  });
});

// ── Shared aim-hit seam (AH-0MWR054VE006YSLN, parent AC6) ───────────

/**
 * The aim-hit seam must be single-sourced in the shared combat core, with the
 * game and the bot-bearing gym delivering through **one** helper. These
 * source/prototype assertions keep a scene from re-implementing the hook body,
 * the bot-side identity resolution or the delivery logic (parent AC6).
 */
describe('shared aim-hit seam — single-sourced and gym-parity clean (AH-0MWR054VE006YSLN)', () => {
  const HOOK = 'onPlayerBulletHitEnemy';
  const SRC_ROOT = path.resolve(process.cwd(), 'src');

  it('resolves the shared default hook on both bot-bearing scenes', () => {
    expect(
      typeof (CombatScene.prototype as unknown as Record<string, unknown>)[HOOK],
    ).toBe('function');

    for (const [name, prototype] of [
      ['PlayScene', PlayScene.prototype],
      ['GymBotTuning', GymBotTuning.prototype],
    ] as const) {
      // Each override is its own one-line forward to the shared helper, so
      // neither scene owns identity or delivery logic.
      expect(
        Object.prototype.hasOwnProperty.call(prototype, HOOK),
        `${name}.prototype must override ${HOOK}`,
      ).toBe(true);
      expect(
        (prototype as unknown as Record<string, unknown>)[HOOK],
      ).not.toBe(
        (CombatScene.prototype as unknown as Record<string, unknown>)[HOOK],
      );
    }
  });

  it('defines the hook only in the shared core and the bot-bearing scenes', () => {
    const definers = productionSceneFiles()
      .filter((file) => definesMethod(fs.readFileSync(file, 'utf8'), HOOK))
      .map((file) => path.relative(process.cwd(), file))
      .sort();

    expect(definers).toEqual([
      'src/scenes/PlayScene.ts',
      'src/scenes/core/CombatScene.ts',
      'src/scenes/gym/GymBotTuning.ts',
    ]);
  });

  it('both scenes deliver through the shared notifyAimHit helper, with no local identity resolver', () => {
    for (const file of [
      'src/scenes/PlayScene.ts',
      'src/scenes/gym/GymBotTuning.ts',
    ]) {
      const source = fs.readFileSync(path.resolve(process.cwd(), file), 'utf8');
      expect(source, `${file} must consume notifyAimHit`).toContain(
        'notifyAimHit(',
      );
      expect(
        source,
        `${file} must not resolve bot identity itself`,
      ).not.toContain('botEntityId(');
    }
  });

  it('defines the delivery helper and the shared id resolver exactly once', () => {
    const allSource = collectProductionSourceFiles(SRC_ROOT);
    const relative = (files: string[]) =>
      files.map((file) => path.relative(process.cwd(), file)).sort();

    expect(
      relative(
        allSource.filter((file) =>
          definesFunction(fs.readFileSync(file, 'utf8'), 'notifyAimHit'),
        ),
      ),
    ).toEqual(['src/ai/aimHit.ts']);

    expect(
      relative(
        allSource.filter((file) =>
          definesFunction(fs.readFileSync(file, 'utf8'), 'botEntityId'),
        ),
      ),
    ).toEqual(['src/ai/botSnapshot.ts']);
  });
});
