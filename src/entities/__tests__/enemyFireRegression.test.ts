/**
 * Golden regression baseline of the shipped enemy fire behaviours
 * (AH-0MXCCKFYW0019RNK, parent AH-0MXBYUK0W004CJVD AC1).
 *
 * GREEN today and stays green: this file captures the *current* observable
 * output of every shipped firing behaviour — aimed (Scout), spread (Diver),
 * radial (Tank), phaser radial (Phaser), swarm coordinated burst (Swarm) and
 * the four Boss phase patterns — through the shared `src/entities/enemyFire.ts`
 * entry point (and the Boss phase methods for the Boss). The values were
 * captured from the shipped code before the pluggable weapon layer exists, so
 * the layer must reproduce them exactly:
 *
 * - position (the bullet spawns at the entity position),
 * - velocity (vx/vy pinned from the shipped config + geometry),
 * - lifetime (the configured bullet lifetime),
 * - count (the configured burst count / pattern size), and
 * - bullet identity (fill colour + the shared baked-texture shape key).
 *
 * A later deliberate behaviour change (the variety pass) updates this golden
 * file in the same change; an accidental drift fails loudly here.
 */

import { afterEach, describe, expect, it } from 'vitest';
import Phaser from 'phaser';

import { bootScene, type BootedGame } from '../../test/gameHarness';
import { DEFAULT_ENEMY_CONFIGS } from '../../core/enemyConfig';
import { createEnemyFromConfig } from '../enemyFactory';
import { fireForEnemy } from '../enemyFire';
import { Boss } from '../Boss';

class HarnessScene extends Phaser.Scene {
  constructor() {
    super('EnemyFireRegressionHarness');
  }
}

/** A fired bullet's golden-observable shape (structural across all archetypes). */
interface GoldenBullet {
  readonly graphics: {
    readonly x: number;
    readonly y: number;
    readonly texture: { readonly key: string };
  };
  readonly vx: number;
  readonly vy: number;
  readonly lifetime: number;
  readonly elapsed: number;
  readonly color: number;
  readonly isPulseWave?: boolean;
}

/** The scriptable entity surface the shared dispatcher drives. */
interface FiringEntity {
  shootEnabled: boolean;
  setAimTarget(x: number, y: number): void;
}

const ENTITY_X = 240;
const ENTITY_Y = 200;
const NOW = 1_000_000;
const TELL_MS = 600;
const BOSS_X = 480;
const BOSS_Y = 200;

/** Asserts every bullet's common golden invariants (position, lifetime, elapsed). */
function expectGoldenPosition(
  bullets: readonly GoldenBullet[],
  x: number,
  y: number,
): void {
  for (const bullet of bullets) {
    expect(bullet.graphics.x).toBe(x);
    expect(bullet.graphics.y).toBe(y);
    expect(bullet.elapsed).toBe(0);
  }
}

/** Asserts each bullet's pinned (vx, vy), rounded to 6 decimals. */
function expectGoldenVelocities(
  bullets: readonly GoldenBullet[],
  expected: ReadonlyArray<readonly [number, number]>,
): void {
  expect(bullets).toHaveLength(expected.length);
  expected.forEach(([vx, vy], index) => {
    expect(bullets[index].vx, `bullet ${index} vx`).toBeCloseTo(vx, 6);
    expect(bullets[index].vy, `bullet ${index} vy`).toBeCloseTo(vy, 6);
  });
}

describe('golden enemy-fire regression baseline (AC1)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
  });

  async function makeScene(): Promise<Phaser.Scene> {
    booted = await bootScene([HarnessScene]);
    return booted.scene;
  }

  function spawn(
    scene: Phaser.Scene,
    key: 'scout' | 'diver' | 'tank' | 'phaser' | 'swarm',
    overrides: Record<string, unknown>,
  ): FiringEntity {
    return createEnemyFromConfig(
      scene,
      { ...DEFAULT_ENEMY_CONFIGS[key], ...overrides },
      ENTITY_X,
      ENTITY_Y,
      { row: 0, col: 0 },
      // Forced-success probability roll and deterministic swarm spread.
      () => 0,
    ) as unknown as FiringEntity;
  }

  it('golden aimed shot (Scout): one pellet, aimed at the live target after the 600 ms tell', async () => {
    const scene = await makeScene();
    const scout = spawn(scene, 'scout', {
      fireInterval: 1200,
      bulletSpeed: 90,
      bulletLifetime: 1.4,
      burstCount: 1,
      shotProbability: 0.45,
      bulletColor: 0xff4444,
      bulletSize: 3,
      wrapAware: true,
    });
    scout.shootEnabled = true;
    scout.setAimTarget(ENTITY_X, ENTITY_Y - 100); // straight up

    // The two-phase tell: first call starts it, no bullet yet.
    expect(fireForEnemy(scout, 'scout', NOW)).toHaveLength(0);
    const bullets = fireForEnemy(scout, 'scout', NOW + TELL_MS) as GoldenBullet[];

    expectGoldenVelocities(bullets, [[0, -90]]);
    expectGoldenPosition(bullets, ENTITY_X, ENTITY_Y);
    for (const bullet of bullets) {
      expect(bullet.lifetime).toBe(1.4);
      expect(bullet.color).toBe(0xff4444);
      // Scout pellet identity: pellet shape, bullet colour, size 3.
      expect(bullet.graphics.texture.key.startsWith('bullet-pellet-ff4444-3-')).toBe(
        true,
      );
    }
  });

  it('golden spread burst (Diver): four shards fanned ±15° downward', async () => {
    const scene = await makeScene();
    const diver = spawn(scene, 'diver', {
      // The shipped Diver now carries `minefield`; the golden spread weapon
      // stays registered and is pinned explicitly here.
      weaponId: 'spread',
      fireInterval: 1000,
      bulletSpeed: 110,
      bulletLifetime: 1.5,
      burstCount: 4,
      shotProbability: 1,
      bulletColor: 0xffee88,
      bulletSize: 3,
    });
    diver.shootEnabled = true;

    const bullets = fireForEnemy(diver, 'diver', NOW) as GoldenBullet[];

    expectGoldenVelocities(bullets, [
      [-28.470094961, 106.251840892],
      [-9.587131702, 109.58141679],
      [9.587131702, 109.58141679],
      [28.470094961, 106.251840892],
    ]);
    expectGoldenPosition(bullets, ENTITY_X, ENTITY_Y);
    for (const bullet of bullets) {
      expect(bullet.lifetime).toBe(1.5);
      expect(bullet.color).toBe(0xffee88);
      // Diver shard identity: shard shape, shard colour, size 3.
      expect(bullet.graphics.texture.key.startsWith('bullet-shard-ffee88-3-')).toBe(
        true,
      );
    }
  });

  it('golden radial burst (Tank): six shells evenly around the circle', async () => {
    const scene = await makeScene();
    const tank = spawn(scene, 'tank', {
      fireInterval: 2400,
      bulletSpeed: 75,
      bulletLifetime: 1.5,
      burstCount: 6,
      shotProbability: 0.3,
      bulletColor: 0xffaa00,
      bulletSize: 4,
    });
    tank.shootEnabled = true;

    const bullets = fireForEnemy(tank, 'tank', NOW) as GoldenBullet[];

    expectGoldenVelocities(bullets, [
      [75, 0],
      [37.5, 64.951905284],
      [-37.5, 64.951905284],
      [-75, 0],
      [-37.5, -64.951905284],
      [37.5, -64.951905284],
    ]);
    expectGoldenPosition(bullets, ENTITY_X, ENTITY_Y);
    for (const bullet of bullets) {
      expect(bullet.lifetime).toBe(1.5);
      expect(bullet.color).toBe(0xffaa00);
      // Tank heavy-shell identity: heavy-shell shape, shell colour, size 4.
      expect(
        bullet.graphics.texture.key.startsWith('bullet-heavy-shell-ffaa00-4-'),
      ).toBe(true);
    }
  });

  it('golden phaser radial (Phaser): eight bolts with one spoke aimed at the live target', async () => {
    const scene = await makeScene();
    const phaser = spawn(scene, 'phaser', {
      fireInterval: 2000,
      bulletSpeed: 90,
      bulletLifetime: 1.75,
      burstCount: 8,
      shotProbability: 1,
      bulletColor: 0xff4444,
      bulletSize: 3,
    });
    phaser.shootEnabled = true;
    phaser.setAimTarget(ENTITY_X, ENTITY_Y - 100); // straight up

    // The two-phase tell: first call starts it, no bullet yet.
    expect(fireForEnemy(phaser, 'phaser', NOW)).toHaveLength(0);
    const bullets = fireForEnemy(phaser, 'phaser', NOW + TELL_MS) as GoldenBullet[];

    expectGoldenVelocities(bullets, [
      [0, -90],
      [63.639610307, -63.639610307],
      [90, 0],
      [63.639610307, 63.639610307],
      [0, 90],
      [-63.639610307, 63.639610307],
      [-90, 0],
      [-63.639610307, -63.639610307],
    ]);
    expectGoldenPosition(bullets, ENTITY_X, ENTITY_Y);
    for (const bullet of bullets) {
      expect(bullet.lifetime).toBe(1.75);
      expect(bullet.color).toBe(0xff4444);
      // Phaser bolt identity: phaser-bolt shape, bolt colour, size 3.
      expect(
        bullet.graphics.texture.key.startsWith('bullet-phaser-bolt-ff4444-3-'),
      ).toBe(true);
    }
  });

  it('golden coordinated burst (Swarm): one fleck with the seeded −0.15 rad spread', async () => {
    const scene = await makeScene();
    const swarm = spawn(scene, 'swarm', {
      fireInterval: 900,
      bulletSpeed: 90,
      bulletLifetime: 1.5,
      burstCount: 1,
      shotProbability: 0.25,
      bulletColor: 0x00ccff,
      bulletSize: 3,
    });
    swarm.shootEnabled = true;

    const bullets = fireForEnemy(swarm, 'swarm', NOW) as GoldenBullet[];

    // arena centre (480, 500) from (240, 200), spread (0 − 0.5) × 0.3 = −0.15.
    expectGoldenVelocities(bullets, [[66.093477493, 61.087250985]]);
    expectGoldenPosition(bullets, ENTITY_X, ENTITY_Y);
    for (const bullet of bullets) {
      expect(bullet.lifetime).toBe(1.5);
      expect(bullet.color).toBe(0x00ccff);
      // Swarm fleck identity: fleck shape, fleck colour, size 3.
      expect(bullet.graphics.texture.key.startsWith('bullet-fleck-00ccff-3-')).toBe(
        true,
      );
    }
  });
});

describe('golden Boss phase-pattern regression baseline (AC1)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
  });

  async function makeBoss(initialPhase: number): Promise<{ scene: Phaser.Scene; boss: Boss }> {
    booted = await bootScene([HarnessScene]);
    const boss = new Boss(booted.scene, {
      x: BOSS_X,
      y: BOSS_Y,
      formationOffset: { row: 0, col: 0 },
      shotProbability: 1,
      rng: () => 0,
      initialPhase,
    });
    boss._simulateTelegraphElapsed();
    return { scene: booted.scene, boss };
  }

  type BossBullet = GoldenBullet & { readonly isPulseWave?: boolean };

  function projectiles(bullets: readonly BossBullet[]): BossBullet[] {
    return bullets.filter((bullet) => !bullet.isPulseWave);
  }

  it('golden Boss spread (phase 1): 7 pellets across the 108° arc at 80 px/s', async () => {
    const { scene, boss } = await makeBoss(1);
    expect(scene).toBeDefined();
    const bullets = boss.tryFireSpreadBullets(NOW) as BossBullet[];

    expect(bullets).toHaveLength(7);
    expectGoldenVelocities(bullets, [
      [-64.72135955, 47.022820183],
      [-47.022820183, 64.72135955],
      [-24.72135955, 76.084521304],
      [0, 80],
      [24.72135955, 76.084521304],
      [47.022820183, 64.72135955],
      [64.72135955, 47.022820183],
    ]);
    expectGoldenPosition(bullets, BOSS_X, BOSS_Y);
    for (const bullet of bullets) {
      expect(bullet.lifetime).toBe(2.0);
      expect(bullet.color).toBe(0xffffff);
      expect(
        bullet.graphics.texture.key.startsWith('bullet-boss-pellet-ffffff-4-'),
      ).toBe(true);
    }
  });

  it('golden Boss spiral (phase 2): 12 pellets evenly around the spiral at 80 px/s', async () => {
    const { boss } = await makeBoss(2);
    const bullets = boss.tryFireSpiralBullets(NOW) as BossBullet[];

    expect(bullets).toHaveLength(12);
    expectGoldenVelocities(bullets, [
      [80, 0],
      [69.282032303, 40],
      [40, 69.282032303],
      [0, 80],
      [-40, 69.282032303],
      [-69.282032303, 40],
      [-80, 0],
      [-69.282032303, -40],
      [-40, -69.282032303],
      [0, -80],
      [40, -69.282032303],
      [69.282032303, -40],
    ]);
    expectGoldenPosition(bullets, BOSS_X, BOSS_Y);
    for (const bullet of bullets) {
      expect(bullet.lifetime).toBe(2.0);
      expect(bullet.color).toBe(0xffffff);
      expect(
        bullet.graphics.texture.key.startsWith('bullet-spiral-pellet-ffffff-4-'),
      ).toBe(true);
    }
  });

  it('golden Boss pulse (phase 3): one pulse wave plus 3 aimed fan shots at 80 px/s', async () => {
    const { boss } = await makeBoss(3);
    const all = boss.tryFirePulseBullets(NOW) as BossBullet[];
    // 1 pulse wave + 3 aimed shots.
    expect(all).toHaveLength(4);
    expect(all.filter((bullet) => bullet.isPulseWave)).toHaveLength(1);

    const bullets = projectiles(all);
    // Aimed straight down (player stand-in at 480, 500) with a ±0.2 rad fan.
    expectGoldenVelocities(bullets, [
      [15.893546464, 78.405326225],
      [0, 80],
      [-15.893546464, 78.405326225],
    ]);
    expectGoldenPosition(bullets, BOSS_X, BOSS_Y);
    for (const bullet of bullets) {
      expect(bullet.lifetime).toBe(2.0);
      expect(bullet.color).toBe(0xffffff);
      expect(
        bullet.graphics.texture.key.startsWith('bullet-pulse-ring-ffffff-4-'),
      ).toBe(true);
    }
  });

  it('golden Boss desperation (phase 4): 5 spread + 8 spiral + 1 aimed at 128 px/s', async () => {
    const { boss } = await makeBoss(4);
    const all = boss.tryFireDesperationBullets(NOW) as BossBullet[];
    // 14 projectiles + 1 pulse wave.
    expect(all).toHaveLength(15);
    expect(all.filter((bullet) => bullet.isPulseWave)).toHaveLength(1);

    const bullets = projectiles(all);
    expectGoldenVelocities(bullets, [
      // Layer 1 — spread (5).
      [-90.509667992, 90.509667992],
      [-48.983479343, 118.256580161],
      [0, 128],
      [48.983479343, 118.256580161],
      [90.509667992, 90.509667992],
      // Layer 2 — spiral (8).
      [118.256580161, 48.983479343],
      [48.983479343, 118.256580161],
      [-48.983479343, 118.256580161],
      [-118.256580161, 48.983479343],
      [-118.256580161, -48.983479343],
      [-48.983479343, -118.256580161],
      [48.983479343, -118.256580161],
      [118.256580161, -48.983479343],
      // Layer 3 — aimed (1).
      [0, 128],
    ]);
    expectGoldenPosition(bullets, BOSS_X, BOSS_Y);
    for (const bullet of bullets) {
      expect(bullet.lifetime).toBe(2.0);
      expect(bullet.color).toBe(0xffdd66);
      expect(
        bullet.graphics.texture.key.startsWith('bullet-tracer-ffdd66-4-'),
      ).toBe(true);
    }
  });
});
