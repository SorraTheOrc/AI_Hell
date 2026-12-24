/**
 * Unit tests for the read-only bot snapshot builder (AH-0MUX41LY0009V7JL).
 *
 * The builder is tested against lightweight structural stubs so no Phaser
 * scene is needed for the mapping/freeze assertions; a second suite boots a
 * real Phaser scene and runs entities through `createEnemyFromConfig` to
 * prove the archetype key flows from a live entity into the snapshot.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import Phaser from 'phaser';

import { bootScene, BootedGame } from '../test/gameHarness';
import { DEFAULT_ENEMY_CONFIGS } from '../core/enemyConfig';
import { createEnemyFromConfig } from '../entities/enemyFactory';
import {
  BOT_MINERAL_TYPE,
  buildBotSnapshot,
  livesBelowCap,
  type BotSnapshotScene,
} from './botSnapshot';
import {
  DEFAULT_THRUSTER_CONFIG,
  makeSnapshot,
  makeThrusterSnapshot,
} from './framework/testFixtures';

/** Builds a stub scene with inert defaults; override only what a test needs. */
function makeScene(overrides: Partial<BotSnapshotScene> = {}): BotSnapshotScene {
  return {
    getPlayer: () => null,
    getBoss: () => null,
    getBossPhase: () => 0,
    getEnemies: () => [],
    getEnemyBullets: () => [],
    getPlayerBullets: () => [],
    getDrops: () => [],
    getMinerals: () => [],
    getAliveCount: () => 0,
    getWaveState: () => ({ active: false, timeRemaining: 0, timeLimit: 30 }),
    getRunSeed: () => 0,
    getLives: () => 3,
    getLivesCap: () => 5,
    ...overrides,
  };
}

describe('buildBotSnapshot — field mapping (AC1–AC3)', () => {
  it('maps the player position and velocity from the movement state', () => {
    const scene = makeScene({
      getPlayer: () => ({
        x: 10,
        y: 20,
        getMovementState: () => ({ x: 10, y: 20, vx: 3, vy: -4 }),
      }),
    });

    const snapshot = buildBotSnapshot(scene);

    expect(snapshot.player).toEqual({ x: 10, y: 20, vx: 3, vy: -4 });
  });

  it('returns a null player when the scene has no ship', () => {
    expect(buildBotSnapshot(makeScene()).player).toBeNull();
  });

  it('carries the ship reverse-thruster enable flag (AH-0MV1J0OHP0072XA5)', () => {
    const enabled = makeScene({
      getPlayer: () => ({
        x: 0,
        y: 0,
        getMovementState: () => ({ x: 0, y: 0, vx: 0, vy: 0 }),
        isReverseEnabled: () => true,
      }),
    });
    const disabled = makeScene({
      getPlayer: () => ({
        x: 0,
        y: 0,
        getMovementState: () => ({ x: 0, y: 0, vx: 0, vy: 0 }),
        isReverseEnabled: () => false,
      }),
    });
    expect(buildBotSnapshot(enabled).reverseEnabled).toBe(true);
    expect(buildBotSnapshot(disabled).reverseEnabled).toBe(false);
    // A source without the accessor defaults to disabled (opt-in).
    expect(buildBotSnapshot(makeScene()).reverseEnabled).toBe(false);
  });

  it('maps each enemy position, alive flag and archetype', () => {
    const scout = { x: 100, y: 200, alive: true, archetype: 'scout' };
    const asteroid = { x: 300, y: 400, alive: false, archetype: 'asteroid' };
    const scene = makeScene({
      getEnemies: () => [scout, asteroid],
      getAliveCount: () => 1,
    });

    const snapshot = buildBotSnapshot(scene);

    expect(snapshot.enemies).toMatchObject([
      { x: 100, y: 200, alive: true, archetype: 'scout' },
      { x: 300, y: 400, alive: false, archetype: 'asteroid' },
    ]);
    expect(snapshot.aliveCount).toBe(1);
  });

  it('assigns a stable bot-side enemy id across snapshots (AH-0MVI4QDN90037DIN AC1)', () => {
    const scout = { x: 100, y: 200, alive: true, archetype: 'scout' };
    const asteroid = { x: 300, y: 400, alive: true, archetype: 'asteroid' };
    const scene = makeScene({ getEnemies: () => [scout, asteroid] });

    const first = buildBotSnapshot(scene);
    const second = buildBotSnapshot(scene);

    expect(typeof first.enemies[0].id).toBe('number');
    // Identity is stable for the same source entity and unique per entity.
    expect(second.enemies[0].id).toBe(first.enemies[0].id);
    expect(second.enemies[1].id).toBe(first.enemies[1].id);
    expect(first.enemies[0].id).not.toBe(first.enemies[1].id);
  });

  it('preserves an id the source already exposes', () => {
    const scene = makeScene({
      getEnemies: () => [
        { id: 4242, x: 100, y: 200, alive: true, archetype: 'scout' },
      ],
    });
    expect(buildBotSnapshot(scene).enemies[0].id).toBe(4242);
  });

  it('carries the fire-tell flag when the enemy source exposes it', () => {
    const scene = makeScene({
      getEnemies: () => [
        { x: 100, y: 200, alive: true, archetype: 'scout', isTelling: true },
        { x: 120, y: 220, alive: true, archetype: 'phaser', isTelling: false },
        { x: 300, y: 400, alive: true, archetype: 'diver' },
      ],
    });

    const snapshot = buildBotSnapshot(scene);

    expect(snapshot.enemies[0].isTelling).toBe(true);
    expect(snapshot.enemies[1].isTelling).toBe(false);
    expect(snapshot.enemies[2].isTelling).toBeUndefined();
  });

  it('maps enemy bullets from their graphics position plus velocity', () => {
    const scene = makeScene({
      getEnemyBullets: () => [
        { graphics: { x: 5, y: 6 }, vx: 7, vy: 8 },
        { graphics: { x: -1, y: -2 }, vx: -3, vy: -4 },
      ],
    });

    expect(buildBotSnapshot(scene).enemyBullets).toEqual([
      { x: 5, y: 6, vx: 7, vy: 8 },
      { x: -1, y: -2, vx: -3, vy: -4 },
    ]);
  });

  it('maps player bullets with position and velocity', () => {
    const scene = makeScene({
      getPlayerBullets: () => [{ x: 1, y: 2, vx: 0, vy: -300 }],
    });

    expect(buildBotSnapshot(scene).playerBullets).toEqual([
      { x: 1, y: 2, vx: 0, vy: -300 },
    ]);
  });

  it('maps each drop position and uses the drop id as its type', () => {
    const scene = makeScene({
      getDrops: () => [
        { x: 11, y: 22, dropId: 'shield' },
        { x: 33, y: 44, dropId: 'spread' },
      ],
    });

    expect(buildBotSnapshot(scene).drops).toEqual([
      { x: 11, y: 22, type: 'shield' },
      { x: 33, y: 44, type: 'spread' },
    ]);
  });

  it('maps each mineral position with the mineral discriminator', () => {
    const scene = makeScene({
      getMinerals: () => [
        { x: 9, y: 8 },
        { x: 7, y: 6 },
      ],
    });

    expect(buildBotSnapshot(scene).minerals).toEqual([
      { x: 9, y: 8, type: BOT_MINERAL_TYPE },
      { x: 7, y: 6, type: BOT_MINERAL_TYPE },
    ]);
  });

  it('maps the boss position, alive flag and phase from the scene', () => {
    const scene = makeScene({
      getBoss: () => ({ x: 400, y: 120, alive: true }),
      getBossPhase: () => 3,
    });

    expect(buildBotSnapshot(scene).boss).toEqual({
      x: 400,
      y: 120,
      alive: true,
      phase: 3,
    });
  });

  it('returns a null boss before the boss spawns', () => {
    expect(buildBotSnapshot(makeScene()).boss).toBeNull();
  });

  it('carries the run seed from the scene (AH-0MUY08V6W001SJJN AC4)', () => {
    const scene = makeScene({ getRunSeed: () => 0xdeadbeef });
    expect(buildBotSnapshot(scene).runSeed).toBe(0xdeadbeef);
  });

  it('maps the active wave timer state (AC14)', () => {
    const scene = makeScene({
      getWaveState: () => ({ active: true, timeRemaining: 12.5, timeLimit: 30 }),
    });
    expect(buildBotSnapshot(scene).wave).toEqual({
      active: true,
      timeRemaining: 12.5,
      timeLimit: 30,
    });
  });

  it('maps an inactive wave timer (between waves / boss) as inactive', () => {
    expect(buildBotSnapshot(makeScene()).wave).toEqual({
      active: false,
      timeRemaining: 0,
      timeLimit: 30,
    });
  });

  it('carries the spawn/growth flag additively (AH-0MX8U1UHA008Y0OQ)', () => {
    // A source that reports the spawn window produces it on the snapshot; a
    // source that does not keeps exactly the pre-change shape (asserted by the
    // two `toEqual` cases above, which omit the field).
    const spawning = makeScene({
      getWaveState: () => ({
        active: true,
        timeRemaining: 28,
        timeLimit: 30,
        spawning: true,
      }),
    });
    expect(buildBotSnapshot(spawning).wave).toEqual({
      active: true,
      timeRemaining: 28,
      timeLimit: 30,
      spawning: true,
    });
    const idle = makeScene({
      getWaveState: () => ({
        active: false,
        timeRemaining: 0,
        timeLimit: 30,
        spawning: false,
      }),
    });
    expect(buildBotSnapshot(idle).wave).toEqual({
      active: false,
      timeRemaining: 0,
      timeLimit: 30,
      spawning: false,
    });
  });

  it('maps the ship life count and cap (AH-0MV03GXZQ00801T4)', () => {
    const scene = makeScene({ getLives: () => 2, getLivesCap: () => 5 });
    const snapshot = buildBotSnapshot(scene);
    expect(snapshot.lives).toBe(2);
    expect(snapshot.livesCap).toBe(5);
    expect(livesBelowCap(snapshot)).toBe(true);
  });

  it('reports the ship as not below cap when lives equal the cap', () => {
    const snapshot = buildBotSnapshot(
      makeScene({ getLives: () => 5, getLivesCap: () => 5 }),
    );
    expect(livesBelowCap(snapshot)).toBe(false);
  });
});

describe('buildBotSnapshot — immutability (AC4)', () => {
  it('deep-freezes the snapshot, its arrays and its nested entries', () => {
    const scene = makeScene({
      getPlayer: () => ({
        x: 1,
        y: 2,
        getMovementState: () => ({ x: 1, y: 2, vx: 0, vy: 0 }),
      }),
      getBoss: () => ({ x: 3, y: 4, alive: true }),
      getBossPhase: () => 2,
      getEnemies: () => [{ x: 5, y: 6, alive: true, archetype: 'tank' }],
      getEnemyBullets: () => [{ graphics: { x: 7, y: 8 }, vx: 0, vy: 1 }],
      getPlayerBullets: () => [{ x: 9, y: 10, vx: 0, vy: -1 }],
      getDrops: () => [{ x: 11, y: 12, dropId: 'speed_boost' }],
      getMinerals: () => [{ x: 13, y: 14 }],
    });

    const snapshot = buildBotSnapshot(scene);

    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(snapshot.player)).toBe(true);
    expect(Object.isFrozen(snapshot.boss)).toBe(true);
    expect(Object.isFrozen(snapshot.enemies)).toBe(true);
    expect(Object.isFrozen(snapshot.enemies[0])).toBe(true);
    expect(Object.isFrozen(snapshot.enemyBullets)).toBe(true);
    expect(Object.isFrozen(snapshot.enemyBullets[0])).toBe(true);
    expect(Object.isFrozen(snapshot.playerBullets)).toBe(true);
    expect(Object.isFrozen(snapshot.playerBullets[0])).toBe(true);
    expect(Object.isFrozen(snapshot.drops[0])).toBe(true);
    expect(Object.isFrozen(snapshot.minerals[0])).toBe(true);
  });

  it('rejects mutation attempts on the frozen snapshot', () => {
    const snapshot = buildBotSnapshot(makeScene());
    expect(() => {
      (snapshot as { aliveCount: number }).aliveCount = 99;
    }).toThrow();
  });

  /**
   * The telemetry-only unfrozen variant (AH-0MW2DC20A007TAVY).
   *
   * The dev recorder builds a snapshot purely to copy it into the telemetry
   * state vector, which copies every field anyway — so freezing it was a
   * second full traversal of a graph that can hold thousands of entries, paid
   * once per recorded frame. `freeze: false` produces an identically shaped
   * tree without it.
   */
  it('builds an identically shaped snapshot without freezing when asked (freeze: false)', () => {
    // Stable entity objects: the bot-side `id` is allocated per source object,
    // so two builds only compare equal when they see the same sources.
    const enemy = { x: 5, y: 6, alive: true, archetype: 'tank' };
    const enemyBullet = { graphics: { x: 7, y: 8 }, vx: 0, vy: 1 };
    const playerBullet = { x: 9, y: 10, vx: 0, vy: -1 };
    const drop = { x: 11, y: 12, dropId: 'speed_boost' };
    const mineral = { x: 13, y: 14 };
    const playerSource = {
      x: 1,
      y: 2,
      getMovementState: () => ({ x: 1, y: 2, vx: 0, vy: 0 }),
    };
    const scene = makeScene({
      getPlayer: () => playerSource,
      getBoss: () => ({ x: 3, y: 4, alive: true }),
      getBossPhase: () => 2,
      getEnemies: () => [enemy],
      getEnemyBullets: () => [enemyBullet],
      getPlayerBullets: () => [playerBullet],
      getDrops: () => [drop],
      getMinerals: () => [mineral],
    });

    const unfrozen = buildBotSnapshot(scene, { freeze: false });

    // Same content as the frozen build — only the mutability differs.
    expect(unfrozen).toEqual(buildBotSnapshot(scene));
    expect(Object.isFrozen(unfrozen)).toBe(false);
    expect(Object.isFrozen(unfrozen.enemies)).toBe(false);
    expect(Object.isFrozen(unfrozen.enemies[0])).toBe(false);
    expect(Object.isFrozen(unfrozen.player)).toBe(false);
    expect(Object.isFrozen(unfrozen.playerBullets[0])).toBe(false);
    // It is a fresh tree, not a shared view of the scene's entities.
    expect(unfrozen.enemies[0]).not.toBe(enemy);
  });
});

/** Minimal scene that only hosts the entities built into it. */
class HarnessScene extends Phaser.Scene {
  constructor() {
    super('BotSnapshotHarness');
  }
}

describe('buildBotSnapshot — live entity archetypes (AC1/AC2)', () => {
  let booted: BootedGame | null = null;
  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    vi.clearAllMocks();
  });

  it('carries each created archetype key from the entity into the snapshot', async () => {
    booted = await bootScene([HarnessScene]);
    const scene = booted.scene;

    const keys = [
      'scout',
      'diver',
      'tank',
      'phaser',
      'swarm',
      'asteroid',
      'harvester',
    ] as const;

    const entities = keys.map((key) =>
      createEnemyFromConfig(
        scene,
        DEFAULT_ENEMY_CONFIGS[key],
        10,
        10,
        { row: 0, col: 0 },
      ),
    );

    const snapshot = buildBotSnapshot(
      makeScene({
        getEnemies: () => entities,
        getAliveCount: () => entities.filter((e) => e.alive).length,
      }),
    );

    expect(snapshot.enemies.map((e) => e.archetype)).toEqual([...keys]);
    expect(snapshot.enemies.every((e) => e.alive)).toBe(true);

    for (const entity of entities) entity.destroy(true);
  });
});

describe('buildBotSnapshot — enemy velocity seam (AH-0MV1DUSM2005HL98 AC2)', () => {
  it('carries enemy velocity when the source exposes a physics body', () => {
    const scene = makeScene({
      getEnemies: () => [
        { x: 100, y: 200, alive: true, archetype: 'asteroid', vx: 12, vy: -34 },
        { x: 300, y: 400, alive: true, archetype: 'lane-traffic', vx: -5, vy: 0 },
      ],
    });
    const snapshot = buildBotSnapshot(scene);
    expect(snapshot.enemies[0]).toMatchObject({ vx: 12, vy: -34 });
    expect(snapshot.enemies[1]).toMatchObject({ vx: -5, vy: 0 });
  });

  it('omits velocity for sources without a physics body and defaults to zero for lead', () => {
    const scene = makeScene({
      getEnemies: () => [{ x: 100, y: 200, alive: true, archetype: 'scout' }],
    });
    const enemyEntry = buildBotSnapshot(scene).enemies[0];
    expect(enemyEntry.vx).toBeUndefined();
    expect(enemyEntry.vy).toBeUndefined();
    // The lead consumer treats an absent velocity as stationary.
    expect(enemyEntry.vx ?? 0).toBe(0);
    expect(enemyEntry.vy ?? 0).toBe(0);
  });
});

// ── Live thruster config carried in the snapshot (AH-0MV85WFWD0029DL7) ──

describe('buildBotSnapshot — live thruster config (AH-0MV85WFWD0029DL7)', () => {
  const THRUSTER = {
    thrustAcceleration: 420,
    maxSpeed: 230,
    frictionDeceleration: 90,
    reverseEnabled: false,
    reverseAcceleration: 140,
    reverseMaxSpeed: 80,
  };

  it('carries the source thruster config on the snapshot player', () => {
    const scene = makeScene({
      getPlayer: () => ({
        x: 10,
        y: 20,
        getMovementState: () => ({ x: 10, y: 20, vx: 3, vy: -4 }),
        getThrusterConfig: () => THRUSTER,
      }),
    });

    expect(buildBotSnapshot(scene).player).toEqual({
      x: 10,
      y: 20,
      vx: 3,
      vy: -4,
      thruster: THRUSTER,
    });
  });

  it('omits the thruster field when the source does not expose the getter', () => {
    const scene = makeScene({
      getPlayer: () => ({
        x: 400,
        y: 300,
        getMovementState: () => ({ x: 400, y: 300, vx: 0, vy: 0 }),
      }),
    });

    const player = buildBotSnapshot(scene).player as {
      thruster?: unknown;
    };
    // The no-config shape is unchanged: movement fields only.
    expect(player).toEqual({ x: 400, y: 300, vx: 0, vy: 0 });
    expect(player.thruster).toBeUndefined();
  });

  it('deep-freezes the carried thruster config with the player', () => {
    const scene = makeScene({
      getPlayer: () => ({
        x: 0,
        y: 0,
        getMovementState: () => ({ x: 0, y: 0, vx: 0, vy: 0 }),
        getThrusterConfig: () => THRUSTER,
      }),
    });

    const snapshot = buildBotSnapshot(scene);
    expect(snapshot.player!.thruster).toEqual(THRUSTER);
    expect(Object.isFrozen(snapshot.player!.thruster)).toBe(true);
  });
});

// ── Live rotation config + shot speed in the snapshot (AH-0MWR04ZDU0005O8J) ──

describe('buildBotSnapshot — live aim physics (AH-0MWR04ZDU0005O8J AC2)', () => {
  const ROTATION = {
    rotationSpeed: 3.5,
    rotationAcceleration: 14,
    rotationDeceleration: 70,
  };

  it('carries the source rotation config and shot speed on the snapshot player', () => {
    const scene = makeScene({
      getPlayer: () => ({
        x: 10,
        y: 20,
        getMovementState: () => ({ x: 10, y: 20, vx: 3, vy: -4 }),
        getRotationConfig: () => ROTATION,
        getProjectileSpeed: () => 420,
      }),
    });

    expect(buildBotSnapshot(scene).player).toEqual({
      x: 10,
      y: 20,
      vx: 3,
      vy: -4,
      rotation: ROTATION,
      shotSpeed: 420,
    });
  });

  it('omits both fields when the source does not expose the getters', () => {
    const scene = makeScene({
      getPlayer: () => ({
        x: 400,
        y: 300,
        getMovementState: () => ({ x: 400, y: 300, vx: 0, vy: 0 }),
      }),
    });

    const player = buildBotSnapshot(scene).player as {
      rotation?: unknown;
      shotSpeed?: unknown;
    };
    // The no-config shape is unchanged: movement fields only (fallbacks hold).
    expect(player).toEqual({ x: 400, y: 300, vx: 0, vy: 0 });
    expect(player.rotation).toBeUndefined();
    expect(player.shotSpeed).toBeUndefined();
  });

  it('ignores a non-finite shot speed and keeps the fallback semantics', () => {
    const scene = makeScene({
      getPlayer: () => ({
        x: 0,
        y: 0,
        getMovementState: () => ({ x: 0, y: 0, vx: 0, vy: 0 }),
        getProjectileSpeed: () => Number.NaN,
      }),
    });

    expect(buildBotSnapshot(scene).player?.shotSpeed).toBeUndefined();
  });

  it('carries the source effective weapon range (fire discipline)', () => {
    const scene = makeScene({
      getPlayer: () => ({
        x: 0,
        y: 0,
        getMovementState: () => ({ x: 0, y: 0, vx: 0, vy: 0 }),
        getEffectiveWeaponRange: () => 262.5,
      }),
    });

    expect(buildBotSnapshot(scene).player?.weaponRange).toBe(262.5);
  });

  it('omits and rejects an absent or non-finite weapon range', () => {
    const withoutGetter = makeScene({
      getPlayer: () => ({
        x: 0,
        y: 0,
        getMovementState: () => ({ x: 0, y: 0, vx: 0, vy: 0 }),
      }),
    });
    expect(buildBotSnapshot(withoutGetter).player?.weaponRange).toBeUndefined();

    const nonFinite = makeScene({
      getPlayer: () => ({
        x: 0,
        y: 0,
        getMovementState: () => ({ x: 0, y: 0, vx: 0, vy: 0 }),
        getEffectiveWeaponRange: () => Number.NaN,
      }),
    });
    expect(buildBotSnapshot(nonFinite).player?.weaponRange).toBeUndefined();
  });

  it('deep-freezes the carried rotation config and shot speed', () => {
    const scene = makeScene({
      getPlayer: () => ({
        x: 0,
        y: 0,
        getMovementState: () => ({ x: 0, y: 0, vx: 0, vy: 0 }),
        getRotationConfig: () => ROTATION,
        getProjectileSpeed: () => 350,
      }),
    });

    const snapshot = buildBotSnapshot(scene);
    expect(snapshot.player!.rotation).toEqual(ROTATION);
    expect(Object.isFrozen(snapshot.player!.rotation)).toBe(true);
    expect(snapshot.player!.shotSpeed).toBe(350);
  });
});

// ── Per-weapon reach through the snapshot seam (AH-0MXLUFQ5C005ZID4) ──

describe('buildBotSnapshot — per-weapon reach seam', () => {
  const playerBase = {
    x: 0,
    y: 0,
    getMovementState: () => ({ x: 0, y: 0, vx: 0, vy: 0 }),
  };

  it('carries every active weapon reach alongside the scalar weaponRange', () => {
    const scene = makeScene({
      getPlayer: () => ({
        ...playerBase,
        getEffectiveWeaponRange: () => 400,
        getWeaponReaches: () => [400, 80],
      }),
    });

    const player = buildBotSnapshot(scene).player;
    expect(player?.weaponRange).toBe(400);
    expect(player?.weaponReaches).toEqual([400, 80]);
  });

  it('omits weaponReaches when the source does not expose the getter', () => {
    const scene = makeScene({
      getPlayer: () => ({
        ...playerBase,
        getEffectiveWeaponRange: () => 400,
      }),
    });

    const player = buildBotSnapshot(scene).player;
    expect(player).toEqual({
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      weaponRange: 400,
    });
    expect(player?.weaponReaches).toBeUndefined();
  });

  it('carries an empty weaponReaches array for an empty loadout', () => {
    const scene = makeScene({
      getPlayer: () => ({
        ...playerBase,
        getEffectiveWeaponRange: () => 0,
        getWeaponReaches: () => [],
      }),
    });

    const player = buildBotSnapshot(scene).player;
    expect(player?.weaponReaches).toEqual([]);
    expect(player?.weaponRange).toBe(0);
  });

  it('drops non-finite entries and deep-freezes a copy of the array', () => {
    const sourceReaches = [400, Number.NaN, 80, Number.POSITIVE_INFINITY];
    const scene = makeScene({
      getPlayer: () => ({
        ...playerBase,
        getWeaponReaches: () => sourceReaches,
      }),
    });

    const snapshot = buildBotSnapshot(scene);
    expect(snapshot.player?.weaponReaches).toEqual([400, 80]);
    expect(snapshot.player?.weaponReaches).not.toBe(sourceReaches);
    expect(Object.isFrozen(snapshot.player?.weaponReaches)).toBe(true);
    expect(sourceReaches).toHaveLength(4);
  });
});

// ── Thruster-config test harness (AH-0MV85WFHQ0016FTA) ─────────────

describe('thruster-config test harness (AH-0MV85WFHQ0016FTA)', () => {
  it('attaches an arbitrary thruster config to the snapshot player', () => {
    const snapshot = makeThrusterSnapshot(
      {
        thrustAcceleration: 999,
        maxSpeed: 777,
        frictionDeceleration: 42,
        reverseEnabled: false,
        reverseAcceleration: 13,
        reverseMaxSpeed: 7,
      },
      { player: { x: 10, y: 20, vx: 3, vy: -4 } },
    );

    expect(snapshot.player).toMatchObject({
      x: 10,
      y: 20,
      vx: 3,
      vy: -4,
      thruster: {
        thrustAcceleration: 999,
        maxSpeed: 777,
        frictionDeceleration: 42,
        reverseEnabled: false,
        reverseAcceleration: 13,
        reverseMaxSpeed: 7,
      },
    });
  });

  it('keeps a null player when the underlying snapshot has none', () => {
    const snapshot = makeThrusterSnapshot(DEFAULT_THRUSTER_CONFIG, {
      player: null,
    });
    expect(snapshot.player).toBeNull();
  });

  it('defaults the config fixture to the shipped ship values', () => {
    expect(DEFAULT_THRUSTER_CONFIG).toEqual({
      thrustAcceleration: 300,
      maxSpeed: 175,
      frictionDeceleration: 100,
      reverseEnabled: true,
      reverseAcceleration: 200,
      reverseMaxSpeed: 120,
    });
  });

  it('leaves the no-config snapshot player without a thruster field', () => {
    const player = makeSnapshot().player as { thruster?: unknown };
    expect(player).toEqual({ x: 400, y: 300, vx: 0, vy: 0 });
    expect(player.thruster).toBeUndefined();
  });
});

describe('buildBotSnapshot — enemy movement class (AH-0MWM0C6OW006G5SE)', () => {
  it('resolves every archetype to its movement class', () => {
    const scene = makeScene({
      getEnemies: () => [
        { x: 100, y: 200, alive: true, archetype: 'scout' },
        { x: 120, y: 220, alive: true, archetype: 'diver' },
        { x: 140, y: 240, alive: true, archetype: 'ghost-chase' },
        { x: 160, y: 260, alive: true, archetype: 'raider' },
        { x: 180, y: 280, alive: true, archetype: 'asteroid' },
      ],
    });

    expect(
      buildBotSnapshot(scene).enemies.map((entry) => entry.movementClass),
    ).toEqual(['formation', 'diver', 'chaser', 'patroller', 'roamer']);
  });

  it('falls back to roamer for an unknown archetype', () => {
    const scene = makeScene({
      getEnemies: () => [
        { x: 1, y: 2, alive: true, archetype: 'brand-new-archetype' },
      ],
    });

    expect(buildBotSnapshot(scene).enemies[0].movementClass).toBe('roamer');
  });

  it('honours a movement class the source already exposes', () => {
    const scene = makeScene({
      getEnemies: () => [
        {
          x: 1,
          y: 2,
          alive: true,
          archetype: 'gym-only-hazard',
          movementClass: 'diver',
        },
      ],
    });

    expect(buildBotSnapshot(scene).enemies[0].movementClass).toBe('diver');
  });

  it('keeps the stable id across ticks while adding movementClass', () => {
    const scout = { x: 100, y: 200, alive: true, archetype: 'scout' };
    const scene = makeScene({ getEnemies: () => [scout] });

    const first = buildBotSnapshot(scene);
    const second = buildBotSnapshot(scene);

    expect(typeof first.enemies[0].id).toBe('number');
    expect(second.enemies[0].id).toBe(first.enemies[0].id);
    expect(first.enemies[0].movementClass).toBe('formation');
    expect(second.enemies[0].movementClass).toBe('formation');
  });

});

// ── Boss attack awareness exposure (AH-0MX2HTNV3004IKEV · AC1/AC3/AC4) ──

describe('buildBotSnapshot — boss attack awareness (AH-0MX2HTNV3004IKEV)', () => {
  const player = {
    x: 480,
    y: 270,
    getMovementState: () => ({ x: 480, y: 270, vx: 0, vy: 0 }),
  };

  it('exposes the boss telegraph when the source tracks it (AC1)', () => {
    const scene = makeScene({
      getPlayer: () => player,
      getBoss: () => ({
        x: 680,
        y: 270,
        alive: true,
        isTelegraphing: () => true,
        getTelegraphRemainingMs: () => 420,
      }),
      getBossPhase: () => 2,
    });
    expect(buildBotSnapshot(scene).boss).toMatchObject({
      x: 680,
      y: 270,
      alive: true,
      phase: 2,
      telegraph: { active: true, remainingMs: 420 },
    });
  });

  it('exposes the pulse ring when the source carries one (AC3)', () => {
    const scene = makeScene({
      getPlayer: () => player,
      getBoss: () => ({
        x: 680,
        y: 270,
        alive: true,
        getPulseWaveState: () => ({
          radius: 120,
          speed: 300,
          harmful: false,
        }),
      }),
    });
    expect(buildBotSnapshot(scene).boss?.pulse).toEqual({
      x: 680,
      y: 270,
      radius: 120,
      speed: 300,
      harmful: false,
    });
  });

  it('omits the optional attack fields for a source that does not expose them (additive)', () => {
    const scene = makeScene({
      getBoss: () => ({ x: 680, y: 270, alive: true }),
      getBossPhase: () => 1,
    });
    const bossSnapshot = buildBotSnapshot(scene).boss;
    expect(bossSnapshot).toEqual({ x: 680, y: 270, alive: true, phase: 1 });
    expect(bossSnapshot).not.toHaveProperty('telegraph');
    expect(bossSnapshot).not.toHaveProperty('pulse');
  });

  it('carries the per-drop boss verdict when the scene resolves it (AC4)', () => {
    const scene = makeScene({
      getPlayer: () => player,
      getDrops: () => [
        { x: 500, y: 270, dropId: 'spread' },
        { x: 520, y: 270, dropId: 'shield' },
      ],
      getBossMatchupForDrop: (dropId) =>
        dropId === 'spread' ? 'strong' : 'neutral',
    });
    expect(buildBotSnapshot(scene).drops).toEqual([
      { x: 500, y: 270, type: 'spread', bossMatchup: 'strong' },
      { x: 520, y: 270, type: 'shield', bossMatchup: 'neutral' },
    ]);
  });

  it('omits the drop verdict entirely when the scene cannot resolve a matchup', () => {
    const scene = makeScene({
      getPlayer: () => player,
      getDrops: () => [{ x: 500, y: 270, dropId: 'spread' }],
    });
    const drop = buildBotSnapshot(scene).drops[0];
    expect(drop).toEqual({ x: 500, y: 270, type: 'spread' });
    expect(drop).not.toHaveProperty('bossMatchup');
  });
});
