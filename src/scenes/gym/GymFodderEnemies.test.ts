/**
 * AH-0MTHG5B83007W4W4 — Single reusable enemy gym scene (GymFodderEnemies).
 *
 * Happy-dom boot per seed (count/spacing), corruption fallback, and
 * discoverability via the gym index glob. Wipe → 3s countdown → respawn
 * (AH-0MTFXKA5Q003LBH5) is core-library owned — smoke-tested here to prove
 * every enemyKey inherits it without per-scene code.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Phaser from 'phaser';

import { getSpawnState, type SpawnAnimatable, type SpawnState } from '../../vfx/wormholeSpawn';

import * as effectsModule from '../../audio/effects';
import { bootScene, type BootedGame } from '../../test/gameHarness';
import { DEFAULT_ENEMY_CONFIGS } from '../../core/enemyConfig';
import { loadEnemyConfig, resetConfigStore, seedConfigStore } from '../../core/configStore';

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
    saveShipConfig: vi.fn(
      async (config: Parameters<typeof actual.saveShipConfig>[0]) => {
        actual.seedConfigStore(actual.loadAllEnemyConfigs(), config);
        return { ok: true };
      },
    ),
  };
});
import { POWER_UP_DROP_SIZE, SHIP_SIZE, GAME_WIDTH, GAME_HEIGHT, MINERAL_SIZE } from '../../core/constants';
import { loadRules, saveRules } from '../../core/rules';
import { GymFodderEnemies, GYM_FODDER_ENEMIES_DEFAULT_KEY, GYM_FODDER_ENEMIES_BOSS_KEY, GYM_FODDER_ENEMIES_CENTIPEDE_KEY, GYM_FODDER_ENEMIES_CENTIPEDE_LABEL, ENEMY_DIFFICULTY_ID, ENEMY_SELECT_ID, ENEMY_TOGGLE_PLAYER_ID, ENEMY_CONFIG_BODY_ID, normaliseSpawnRanges, SPAWN_RANGE_FIELDS } from './GymFodderEnemies';
import { WAVE_TIME_LIMIT_SECONDS } from '../core/waveTimeout';
import type { FormationSceneBullet } from './core/GymFormationScene';
import { enemyDifficulty } from '../../core/enemyDifficulty';
import { Asteroid } from '../../entities/Asteroid';
import { Ghost } from '../../entities/Ghost';
import { Grunt } from '../../entities/Grunt';
import { LaneTraffic } from '../../entities/LaneTraffic';
import { Raider } from '../../entities/Raider';
import { PHASER_ORBITAL_RADIUS, PhaserEntity } from '../../entities/Phaser';
import { Harvester } from '../../entities/Harvester';
import { OrbitalStrike } from '../../entities/OrbitalStrike';
import { isFreeMovementPathRun, type MovementPathRun } from '../core/movementPaths';
import { TANK_COLOR } from '../../entities/Tank';
import { BACK_TO_INDEX_LABEL } from '../../utils/gymNavigation';
import { resolveEnemyBulletVisual } from '../../utils/bulletVisuals';
import { bulletTextureKey } from '../../utils/bulletTextures';
import { SWARM_BURST_INTERVAL } from '../../entities/Swarm';
import type { Player } from '../../entities/Player';
import { Centipede } from '../../entities/Centipede';
import { Scout } from '../../entities/Scout';
import { Diver } from '../../entities/Diver';
import { enemyFireMethod, fireForEnemy } from '../../entities/enemyFire';
import {
  COORDINATED_STAGGER_MS,
  LASER_TELL_MS,
  RADIAL_RING_ROTATION_STEP_RAD,
} from '../../entities/enemyWeapons';
import { BULLET_ACCELERATE_ID } from '../core/bulletMovement';
import { createEnemyFromConfig } from '../../entities/enemyFactory';
import { CentipedeChain } from '../core/centipedeChain';
import { CENTIPEDE_SEGMENT_COUNT } from '../../waves/CentipedeSpawner';

// GymIndex discovery helper (glob) — verify GymFodderEnemies is listed without extra registration.
import { discoverGymScenes, loadGymSceneModules } from '../../utils/gymDiscovery';
import { RoundRobinSpawner, WeightedRandomSpawner } from '../../powerups/spawner';
import { RandomAvoidingPlacement, type PowerUpPlacement } from '../../powerups/placement';
import type { DropId, PowerUpId } from '../../powerups/types';
import type { PowerUpSpawner } from '../../powerups/spawner';
import {
  createSeededRng,
  isClearOfBodies,
  stubBody,
} from '../../test/powerUpTestFixtures';

function findButton(scene: Phaser.Scene, label: string): Phaser.GameObjects.Text {
  const found = scene.children.list.find(
    (c): c is Phaser.GameObjects.Text => c instanceof Phaser.GameObjects.Text && c.text === label,
  );
  expect(found, `button "${label}" not found`).toBeDefined();
  return found!;
}

// Phaser Graphics command ids (src/gameobjects/graphics/Commands.js).
const LINE_STYLE = 6;
const STROKE_PATH = 9;

/**
 * Effective body stroke colour of an enemy, read from the body Graphics
 * command buffer: the colour of the LINE_STYLE queued before the first
 * stroked path. Returns null when the body is stroked with no explicit
 * style — the pre-fix Tank bug, where the colour leaked from Phaser's
 * module-global renderer stroke tint (AH-0MTVYBL2L0085G6G).
 */
function bodyStrokeColor(entity: Phaser.GameObjects.GameObject): number | null {
  // The drawn silhouette layers (the bake source of the rendered body sprite,
  // AH-0MW2IRYAH0055WCN) — never the empty explosion/force-field layers.
  const layers =
    (entity as unknown as { bodyLayers?: Phaser.GameObjects.Graphics[] })
      .bodyLayers ?? [];
  const body = layers.find((layer) => layer.commandBuffer.includes(STROKE_PATH));
  if (!body) return null;
  const buf = body.commandBuffer as number[];
  const firstStroke = buf.indexOf(STROKE_PATH);
  for (let i = firstStroke - 1; i >= 0; i--) {
    if (buf[i] === LINE_STYLE) return buf[i + 2];
  }
  return null;
}

describe('GymFodderEnemies — single reusable enemy gym', () => {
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
    document.getElementById('enemy-gym-panel')?.remove();
    // Also remove any GymPlayer panel leakage if overlapping test runs
    document.getElementById('gym-config-panel')?.remove();
  });

  async function bootWithKey(enemyKey?: string): Promise<GymFodderEnemies> {
    // Boot via a one-off wrapper so init({ enemyKey }) is invoked before create().
    // Direct bootScene([GymFodderEnemies]) would default to scout; wrapper lets us
    // exercise per-seed formation without changing the harness.
    const key = enemyKey ?? GYM_FODDER_ENEMIES_DEFAULT_KEY;
    class Wrapper extends GymFodderEnemies {
      override init(_data?: { enemyKey?: string }): void {
        super.init({ enemyKey: key });
      }
    }
    // Give wrapper a unique Phaser key to avoid collisions across loops.
    Object.defineProperty(Wrapper, 'name', { value: `Wrapper_${key}` });
    booted = await bootScene([Wrapper as unknown as typeof Phaser.Scene]);
    return booted.scene as unknown as GymFodderEnemies;
  }

  it('boots with default key (scout) when no init data is provided', async () => {
    booted = await bootScene([GymFodderEnemies]);
    const scene = booted.scene as GymFodderEnemies;
    expect(scene.sys.isActive()).toBe(true);
    expect(scene.activeEnemyKey).toBe(GYM_FODDER_ENEMIES_DEFAULT_KEY);
    expect(scene.formationEntities.length).toBe(DEFAULT_ENEMY_CONFIGS.scout.count);
  });

  it.each(Object.keys(DEFAULT_ENEMY_CONFIGS))('spawns correct count for seed "%s"', async (key) => {
    const scene = await bootWithKey(key);
    const expected = DEFAULT_ENEMY_CONFIGS[key].count;
    expect(scene.formationEntities.length).toBe(expected);
    expect(scene.aliveCount).toBe(expected);
  });

  it.each(['ghost-chase', 'ghost-ambush', 'ghost-flank', 'ghost-wander'] as const)(
    'Pac-Man ghost "%s" renders, roams and never fires (gym parity)',
    async (key) => {
      const scene = await bootWithKey(key);
      expect(scene.formationEntities).toHaveLength(1);
      const ghost = scene.formationEntities[0] as unknown as Ghost;
      expect(ghost).toBeInstanceOf(Ghost);
      expect(ghost.archetype).toBe(key);
      expect(ghost.shootEnabled).toBe(false);
      expect(ghost.effectiveShotPattern).toBe('none');
      expect(scene.children.list).toContain(ghost);
      // The shared steering policy moves the ghost over time (roamer).
      const startX = ghost.x;
      const startY = ghost.y;
      scene.tick(0.5);
      expect(ghost.x !== startX || ghost.y !== startY).toBe(true);
      scene.tick(30);
      expect(ghost.x).toBeGreaterThanOrEqual(0);
      expect(ghost.x).toBeLessThanOrEqual(GAME_WIDTH);
      expect(ghost.y).toBeGreaterThanOrEqual(0);
      expect(ghost.y).toBeLessThanOrEqual(GAME_HEIGHT);
    },
  );

  it('Robotron grunt horde renders, homes and never fires (gym parity, AH-0MV01EKTL001NRE6)', async () => {
    const scene = await bootWithKey('grunt');
    expect(scene.formationEntities).toHaveLength(DEFAULT_ENEMY_CONFIGS.grunt.count);
    const grunt = scene.formationEntities[0] as unknown as Grunt;
    expect(grunt).toBeInstanceOf(Grunt);
    expect(grunt.archetype).toBe('grunt');
    expect(grunt.shootEnabled).toBe(false);
    expect(grunt.effectiveShotPattern).toBe('none');
    expect(scene.children.list).toContain(grunt);
    // The shared bounded-steering policy moves the grunt over time (homing).
    const startX = grunt.x;
    const startY = grunt.y;
    scene.tick(0.5);
    expect(grunt.x !== startX || grunt.y !== startY).toBe(true);
    scene.tick(30);
    expect(grunt.x).toBeGreaterThanOrEqual(0);
    expect(grunt.x).toBeLessThanOrEqual(GAME_WIDTH);
    expect(grunt.y).toBeGreaterThanOrEqual(0);
    expect(grunt.y).toBeLessThanOrEqual(GAME_HEIGHT);
  });

  it('Defender raider patrols, commits and stays in bounds in the gym (gym parity, AH-0MV01EM7U0033W7L)', async () => {
    const scene = await bootWithKey('raider');
    expect(scene.formationEntities).toHaveLength(DEFAULT_ENEMY_CONFIGS.raider.count);
    const raider = scene.formationEntities[0] as unknown as Raider;
    expect(raider).toBeInstanceOf(Raider);
    expect(raider.archetype).toBe('raider');
    expect(raider.shootEnabled).toBe(false);
    expect(raider.effectiveShotPattern).toBe('aimed');
    expect(scene.children.list).toContain(raider);

    // The shared patrol/attack state machine moves the raider.
    const startX = raider.x;
    const startY = raider.y;
    scene.tick(0.5);
    expect(raider.x !== startX || raider.y !== startY).toBe(true);
    // Long run stays inside the play area (the arena wrap keeps it reachable);
    // the gym player is within commit range, so it commits to attack runs.
    scene.tick(30);
    expect(raider.x).toBeGreaterThanOrEqual(0);
    expect(raider.x).toBeLessThanOrEqual(GAME_WIDTH);
    expect(raider.y).toBeGreaterThanOrEqual(0);
    expect(raider.y).toBeLessThanOrEqual(GAME_HEIGHT);
    // SHOOT is off by default, so the level fire rule produces no bullets.
    expect(scene.activeBullets).toHaveLength(0);
  });

  it('Missile Command orbital strike telegraphs ≥500 ms and never fires (gym parity, AH-0MV01ENX00055CG1)', async () => {
    const scene = await bootWithKey('orbital-strike');
    expect(scene.activeEnemyKey).toBe('orbital-strike');
    expect(scene.formationEntities).toHaveLength(1);

    const strike = scene.formationEntities[0] as unknown as OrbitalStrike;
    expect(strike).toBeInstanceOf(OrbitalStrike);
    expect(strike.archetype).toBe('orbital-strike');
    // The shared entity runs the same code in the gym and the game.
    expect(strike.tellDuration).toBeGreaterThanOrEqual(500);
    // A strike is a world hazard, not a firing ship: the fire dispatch
    // resolves it to `tryFireNone` (asserted in enemyFire.test.ts), and
    // SHOOT is off by default so `activeBullets` stays empty.
    expect(strike.shootEnabled).toBe(false);
    expect(scene.activeBullets).toHaveLength(0);
    // The seed entity has no target of its own (the game's spawner calls
    // `initStrike`), so in the gym it sits on its formation slot until a
    // telegraph is armed.
    expect(strike.phase).toBe('telegraph');
    expect(strike.archetype).toBe('orbital-strike');
  });

  it('Frogger lane traffic crosses the arena, never fires and stays in bounds (gym parity, AH-0MV01EPM40008N8T)', async () => {
    const scene = await bootWithKey('lane-traffic');
    expect(scene.activeEnemyKey).toBe('lane-traffic');
    expect(scene.formationEntities).toHaveLength(
      DEFAULT_ENEMY_CONFIGS['lane-traffic'].count,
    );
    const traffic = scene.formationEntities[0] as unknown as LaneTraffic;
    expect(traffic).toBeInstanceOf(LaneTraffic);
    expect(traffic.archetype).toBe('lane-traffic');
    // The shared entity runs the same code in the gym and the game.
    expect(traffic.shootEnabled).toBe(false);
    expect(traffic.effectiveShotPattern).toBe('none');
    expect(scene.children.list).toContain(traffic);

    // The shared `updatePosition` seam moves the lane member horizontally and
    // leaves its lane y fixed; SHOOT is off by default so no bullets appear.
    const startX = traffic.x;
    const startY = traffic.y;
    scene.tick(0.5);
    expect(traffic.x).not.toBe(startX);
    expect(traffic.y).toBeCloseTo(startY, 5);
    // Long run wraps at the edges — always reachable inside the play area and
    // never frozen offscreen.
    scene.tick(30);
    expect(traffic.x).toBeGreaterThanOrEqual(0);
    expect(traffic.x).toBeLessThanOrEqual(GAME_WIDTH);
    expect(traffic.y).toBeCloseTo(startY, 5);
    expect(scene.activeBullets).toHaveLength(0);
  });

  it('F5 — the Harvester spawns, renders and is a no-fire roamer', async () => {
    const scene = await bootWithKey('harvester');
    expect(scene.activeEnemyKey).toBe('harvester');
    expect(scene.formationEntities).toHaveLength(1);

    const h = scene.formationEntities[0] as unknown as Harvester;
    expect(h).toBeInstanceOf(Harvester);
    expect(h.shootEnabled).toBe(false);
    expect(h.effectiveShotPattern).toBe('none');
    // Renders: on the scene display list.
    expect(scene.children.list).toContain(h);
    // The seeded Harvester carries the data-driven five-hit health from the
    // config pipeline (it may already have taken player fire during the boot
    // delay, so assert the configured maximum, not the current value).
    expect(DEFAULT_ENEMY_CONFIGS.harvester.health).toBe(5);

    // Five-hit destruction through the shared multi-hit path on a fresh
    // entity (the seeded one may already be engaged by the gym player).
    const fresh = new Harvester(scene, {
      x: 700,
      y: 500,
      formationOffset: { row: 0, col: 0 },
    });
    for (let hit = 1; hit <= 4; hit++) {
      expect(fresh.alive).toBe(true);
      expect(fresh.health).toBe(5 - hit + 1);
      fresh.takeDamage();
    }
    expect(fresh.alive).toBe(true);
    fresh.takeDamage();
    expect(fresh.alive).toBe(false);
    fresh.destroy(true);
  });

  it.each(Object.keys(DEFAULT_ENEMY_CONFIGS))('respects spacing/start/drift for seed "%s"', async (key) => {
    const scene = await bootWithKey(key);
    const cfg = DEFAULT_ENEMY_CONFIGS[key];
    // Spacing / drift / start are wired from EnemyConfig; spot-check via
    // formation base position. formationX drifts during bootDelay (~150ms)
    // so allow driftSpeed*0.3s tolerance.
    expect(scene.formationX).toBeGreaterThanOrEqual(cfg.startX - 1);
    expect(scene.formationX).toBeLessThanOrEqual(cfg.startX + cfg.driftSpeed * 0.3 + 2);
    expect(scene.formationY).toBeCloseTo(cfg.startY, 0);

    // The roaming Asteroid is a non-formation enemy: its position is driven
    // by its own constant-velocity updatePosition (straight-line drift +
    // wrap + rotation), not by a formation slot. The Harvester is likewise a
    // self-propelled roamer (mineral seek), the Pac-Man ghosts self-steer and
    // the Missile Command orbital strike is a non-blocking world hazard that
    // sits on the formation slot until its telegraph fires. They still spawn
    // near their configured start with a small boot-delay drift budget.
    if (
      key === 'asteroid' ||
      key === 'harvester' ||
      key === 'orbital-strike' ||
      key.startsWith('ghost-')
    ) {
      const e = scene.formationEntities[0];
      expect(Math.abs(e.x - cfg.startX)).toBeLessThan(40);
      expect(Math.abs(e.y - cfg.startY)).toBeLessThan(40);
      return;
    }

    // The Defender raider owns its own patrol/attack motion (it can commit
    // and wrap during the boot delay), so it is not on a formation slot. Its
    // invariant is that it stays inside the play area.
    if (key === 'raider') {
      const e = scene.formationEntities[0];
      expect(e.x).toBeGreaterThanOrEqual(0);
      expect(e.x).toBeLessThanOrEqual(GAME_WIDTH);
      expect(e.y).toBeGreaterThanOrEqual(0);
      expect(e.y).toBeLessThanOrEqual(GAME_HEIGHT);
      return;
    }

    // Lane traffic is a self-propelled hazard (its own `updatePosition` seam;
    // the shared formation positioning is a no-op), so it is not on a
    // formation slot. Its invariant is that every member stays reachable
    // inside the play area.
    if (key === 'lane-traffic') {
      for (const e of scene.formationEntities) {
        expect(e.x).toBeGreaterThanOrEqual(0);
        expect(e.x).toBeLessThanOrEqual(GAME_WIDTH);
        expect(e.y).toBeGreaterThanOrEqual(0);
        expect(e.y).toBeLessThanOrEqual(GAME_HEIGHT);
      }
      return;
    }

    // For non-orbital/swarm kinds, each entity sits on its slot plus its own
    // motion layer (a Scout rides the shared weave + swoop movement path,
    // AH-0MXCE2E58004JS1U, subtracted below). Phaser orbits around the base
    // (spacing unused) and Swarm weaves (±30% spacing), so only assert slot
    // fidelity for v/diver/rect/single.
    // (AH-0MV8BSMXC0097KLW) The fresh formation is mid-transit from the
    // wormhole, so complete the spawn animation first — slot fidelity is
    // asserted at the post-transit resting position, then a settle tick lets
    // the base-driven pass re-place entities on the live (drifted) base.
    scene.finishSpawnAnimations();
    scene.tick(0.016);
    if (cfg.formationKind === 'v' || cfg.formationKind === 'diver' || cfg.formationKind === 'rect' || cfg.formationKind === 'single') {
      // Each entity sits on its slot plus its live movement-path displacement.
      // A free path (AH-0MYAIN24X003UT2E) measures displacement from its seeded
      // t = 0 phase and anchors at the spawn base; a tethered path keeps the
      // live drifting formation base. Both leave `position - displacement -
      // slot offset` equal to one shared (spawn or live) formation base.
      const firstRun = (scene.formationEntities[0] as unknown as {
        movementPathRun?: MovementPathRun;
      }).movementPathRun;
      const freeFormation = isFreeMovementPathRun(firstRun);
      const bases = scene.formationEntities.map((e) => {
        const { row, col } = (e as unknown as { offset: { row: number; col: number } }).offset;
        const run = (e as unknown as {
          movementPathRun?: MovementPathRun;
        }).movementPathRun;
        const free = isFreeMovementPathRun(run);
        const pathX = run ? (free ? run.x - run.initialX : run.x) : 0;
        const pathY = run ? (free ? run.y - run.initialY : run.y) : 0;
        return {
          x: e.x - pathX - col * cfg.spacingX,
          y: e.y - pathY - row * cfg.spacingY,
        };
      });
      if (freeFormation) {
        // Free paths share the spawn portal base across the formation.
        for (const base of bases) {
          expect(base.x).toBeCloseTo(bases[0]!.x, 6);
          expect(base.y).toBeCloseTo(bases[0]!.y, 6);
        }
        expect(bases[0]!.x).toBeGreaterThanOrEqual(cfg.startX - 1);
        expect(bases[0]!.x).toBeLessThanOrEqual(
          cfg.startX + cfg.driftSpeed * 0.3 + 2,
        );
        expect(bases[0]!.y).toBeCloseTo(cfg.startY, 0);
      } else {
        // Tethered paths rest on the live drifting formation base (plus any
        // per-entity movement component wiggle, within 3 px).
        for (const base of bases) {
          expect(Math.abs(base.x - scene.formationX)).toBeLessThanOrEqual(3);
          expect(base.y).toBeCloseTo(scene.formationY, 0);
        }
      }
    } else {
      // Orbital/swarm: just confirm entities are near the formation (within a screen-width band)
      for (const e of scene.formationEntities) {
        expect(Math.abs(e.x - scene.formationX)).toBeLessThan(400);
        expect(Math.abs(e.y - scene.formationY)).toBeLessThan(400);
      }
    }
  });

  it('Phasers transit from the wormhole straight to their orbital slots (gym parity, AH-0MVEXVME1004SIIS)', async () => {
    const scene = await bootWithKey('phaser');
    // Grow the group past four so the no-coincident-slot regression is
    // pinned through the shared spawn path (phase_i = i × 2π / 12).
    const countInput = document.querySelector<HTMLInputElement>(
      'input[data-config="count"]',
    )!;
    countInput.value = '12';
    countInput.dispatchEvent(new Event('input', { bubbles: true }));
    (document.getElementById('enemy-gym-respawn') as HTMLButtonElement).click();

    const phasers = scene.formationEntities.filter(
      (e): e is PhaserEntity => e instanceof PhaserEntity,
    );
    expect(phasers).toHaveLength(12);

    // While still emerging the transit destination already targets the live
    // orbital slots — every point on the ring around the formation base and
    // none coincident (no line then snap).
    const dests = phasers.map((p) =>
      getSpawnState(p as unknown as SpawnAnimatable)?.destFn?.(),
    );
    expect(dests.every((d) => d !== undefined)).toBe(true);
    for (const d of dests) {
      expect(Math.hypot(d!.x - scene.formationX, d!.y - scene.formationY)).toBeCloseTo(
        PHASER_ORBITAL_RADIUS,
        3,
      );
    }
    const keys = dests.map((d) => `${d!.x.toFixed(4)},${d!.y.toFixed(4)}`);
    expect(new Set(keys).size).toBe(12);

    // When the spawn window ends the Phasers settle onto those same slots
    // with no visible position jump (≤ 1 px orbit step).
    scene.finishSpawnAnimations();
    const settled = phasers.map((p) => ({ x: p.x, y: p.y }));
    scene.tick(0.001);
    const after = scene.formationEntities.filter(
      (e): e is PhaserEntity => e instanceof PhaserEntity,
    );
    for (let i = 0; i < after.length; i++) {
      expect(
        Math.hypot(after[i].x - settled[i].x, after[i].y - settled[i].y),
      ).toBeLessThanOrEqual(1);
    }
  });

  it('marches as a rigid block via the shared policy: steps, reverses and drops', async () => {
    // Space Invaders archetype (AH-0MV01EDZS0005R20). Disable the player so
    // the block's alive count (and therefore its cadence) stays at full
    // strength for the deterministic step assertions.
    const scene = await bootWithKey('march');
    document.getElementById(ENEMY_TOGGLE_PLAYER_ID)!.click();

    const cfg = DEFAULT_ENEMY_CONFIGS.march;
    const step = cfg.marchStep ?? 20;
    const drop = cfg.marchDrop ?? 14;
    const startX = scene.formationX;
    const startY = scene.formationY;

    // marchStep / driftSpeed = 1 s per step at full strength.
    scene.tick(1.0);
    expect(scene.formationX).toBeCloseTo(startX + step, 5);
    expect(scene.formationY).toBeCloseTo(startY, 5);

    // Keep stepping until the block hits the right edge, reverses and drops.
    let dropped = false;
    for (let i = 0; i < 60 && !dropped; i++) {
      scene.tick(1.0);
      dropped = scene.formationY > startY;
    }
    expect(dropped).toBe(true);
    expect(scene.formationY).toBeCloseTo(startY + drop, 5);
  });

  it('uses displayName-derived hint/status and player component', async () => {
    const scene = await bootWithKey('scout');
    // Status line contains the displayName lowercased
    const status = (scene as unknown as { statusText: Phaser.GameObjects.Text }).statusText;
    expect(status.text.toLowerCase()).toContain('scout');
    // Hint contains the formationKind
    const hint = scene.children.list.find(
      (c): c is Phaser.GameObjects.Text =>
        c instanceof Phaser.GameObjects.Text && c.text.includes('formation (config-driven)'),
    );
    expect(hint).toBeDefined();
    expect(scene.getPlayer()).not.toBeNull();
    expect(findButton(scene, 'EXPLODE')).toBeDefined();
    expect(findButton(scene, BACK_TO_INDEX_LABEL)).toBeDefined();
  });

  it('boots without throwing when the registry has no entry for the key (seed fallback)', async () => {
    // Empty registry → loadEnemyConfig falls back to the seed defaults.
    resetConfigStore();
    const scene = await bootWithKey('scout');
    expect(scene.formationEntities.length).toBe(DEFAULT_ENEMY_CONFIGS.scout.count);
    expect(scene.aliveCount).toBe(DEFAULT_ENEMY_CONFIGS.scout.count);
  });

  it('boots without throwing when storage is empty (seed defaults)', async () => {
    // localStorage already cleared in beforeEach
    const scene = await bootWithKey('tank');
    expect(scene.formationEntities.length).toBe(DEFAULT_ENEMY_CONFIGS.tank.count);
  });

  it('custom Save As key falls back to Scout entity but uses custom count/spacing', async () => {
    const custom = {
      ...DEFAULT_ENEMY_CONFIGS.scout,
      key: 'my-boss',
      displayName: 'My Boss',
      count: 3,
      spacingX: 40,
      spacingY: 40,
    };
    seedConfigStore([...Object.values(DEFAULT_ENEMY_CONFIGS), custom]);
    const scene = await bootWithKey('my-boss');
    expect(scene.formationEntities.length).toBe(3);
    // Unknown key → Scout fallback, so entities are alive and shootEnabled toggles
    expect(scene.aliveCount).toBe(3);
  });

  it('EXPLODE reduces aliveCount and is harmless when empty (wipe → countdown starts on next tick)', async () => {
    const scene = await bootWithKey('scout');
    const btn = findButton(scene, 'EXPLODE');
    const initial = scene.aliveCount;
    btn.emit('pointerdown');
    expect(scene.aliveCount).toBe(initial - 1);
    for (let i = initial - 1; i > 0; i--) btn.emit('pointerdown');
    expect(scene.aliveCount).toBe(0);
    expect(() => btn.emit('pointerdown')).not.toThrow();
    expect(scene.aliveCount).toBe(0);
  });

  // ── Wipe → 3s countdown → respawn smoke (AH-0MTFXKA5Q003LBH5) ─
  // Core-library owned in GymFormationScene — one parameterized smoke across
  // every enemyKey proves the inheritance with no per-scene duplication.
  it.each(Object.keys(DEFAULT_ENEMY_CONFIGS))(
    'wipe → 3s countdown → respawn inherited for seed "%s" (no per-scene code)',
    async (key) => {
      const scene = await bootWithKey(key);
      const count = scene.formationEntities.length;
      expect(scene.isRespawnCountdownActive()).toBe(false);

      // Destroy every enemy (1 HP each).
      for (const e of scene.formationEntities) e.destroySelf();
      expect(scene.aliveCount).toBe(0);

      // Countdown starts on the next tick, visible centred text.
      scene.tick(0.016);
      expect(scene.isRespawnCountdownActive()).toBe(true);
      expect(scene.getRespawnCountdownText()).not.toBeNull();
      expect(scene.getRespawnCountdownText()!.visible).toBe(true);
      expect(scene.getRespawnCountdownText()!.text).toMatch(/Respawning in 3/);

      // Fast-forward exactly 3 s → formation respawns, countdown hidden.
      const spawnSound = vi.spyOn(effectsModule, 'playSpawnSound');
      const callsBefore = spawnSound.mock.calls.length;
      scene.tick(1.0);
      scene.tick(1.0);
      scene.tick(1.0);
      expect(scene.isRespawnCountdownActive()).toBe(false);
      expect(scene.aliveCount).toBe(count);
      expect(scene.formationEntities.every((e) => e.alive)).toBe(true);
      expect(scene.getRespawnCountdownText()!.visible).toBe(false);
      expect(spawnSound.mock.calls.length).toBeGreaterThan(callsBefore);
    },
  );

  // ── Wave-timeout: every enemy key except the boss (AH-0MUNR5LM1004B223) ─
  it.each(Object.keys(DEFAULT_ENEMY_CONFIGS))(
    'wave-timeout is active for enemy key "%s" except the boss',
    async (key) => {
      const scene = await bootWithKey(key);
      if (key === GYM_FODDER_ENEMIES_BOSS_KEY) {
        expect(scene.isWaveTimeoutActive()).toBe(false);
        expect(scene.getWaveTimeoutRemaining()).toBe(0);
      } else {
        expect(scene.isWaveTimeoutActive()).toBe(true);
        // Boot consumes a few real-time frames, so assert the window
        // rather than an exact remainder.
        expect(scene.getWaveTimeoutRemaining()).toBeGreaterThan(0);
        expect(scene.getWaveTimeoutRemaining()).toBeLessThanOrEqual(
          WAVE_TIME_LIMIT_SECONDS,
        );
      }
    },
  );

  it('is discoverable by GymIndex via import.meta.glob (no extra registration)', async () => {
    const entries = discoverGymScenes(loadGymSceneModules());
    const found = entries.find((e) => e.key === 'GymFodderEnemies');
    expect(found, 'GymFodderEnemies not discovered by glob').toBeDefined();
    expect(found!.label.toLowerCase()).toContain('enemies');
  });

  // ── Editor panel (AH-0MTHG5BIB006PP0P) ──────────────────────────

  it('renders the editor panel with sliders/selects/colour and Save/Save As controls queryable by DOM', async () => {
    await bootWithKey('scout');
    const panel = document.getElementById('enemy-gym-panel');
    expect(panel, 'enemy-gym-panel missing').not.toBeNull();
    expect(panel!.querySelector('input[data-config="driftSpeed"]')).not.toBeNull();
    expect(panel!.querySelector('input[data-config="spacingX"]')).not.toBeNull();
    expect(panel!.querySelector('input[data-config="count"]')).not.toBeNull();
    expect(panel!.querySelector('input[data-config="fireInterval"]')).not.toBeNull();
    expect(panel!.querySelector('input[data-config="bulletSpeed"]')).not.toBeNull();
    expect(panel!.querySelector('select[data-config="formationKind"]')).not.toBeNull();
    expect(panel!.querySelector('select[data-config="shotPattern"]')).not.toBeNull();
    expect(panel!.querySelector('select[data-config="movementClass"]')).not.toBeNull();
    expect(panel!.querySelector('select[data-config="attackClass"]')).not.toBeNull();
    expect(panel!.querySelector('input[data-config="color"]')).not.toBeNull();
    expect(document.getElementById('enemy-gym-save')).not.toBeNull();
    expect(document.getElementById('enemy-gym-save-as')).not.toBeNull();
    expect(document.getElementById('enemy-gym-save-as-input')).not.toBeNull();
    expect(document.getElementById('enemy-gym-save-status')).not.toBeNull();
  });

  it('exposes the wrapAware checkbox seeded from the active config and edits it live (AH-0MVKXBQVT000B2WL)', async () => {
    // `scout` is wrap-aware by default.
    const scout = await bootWithKey('scout');
    const checkbox = document.querySelector<HTMLInputElement>(
      'input[type="checkbox"][data-config="wrapAware"]',
    );
    expect(checkbox, 'wrapAware checkbox missing').not.toBeNull();
    expect(checkbox!.checked).toBe(true);

    checkbox!.checked = false;
    checkbox!.dispatchEvent(new Event('change', { bubbles: true }));
    expect(scout.currentConfig.wrapAware).toBe(false);
  });

  it('seeds the wrapAware checkbox from a classic non-aware archetype (AH-0MVKXBQVT000B2WL)', async () => {
    // The Space Invaders `march` archetype opts out of seam-awareness.
    const march = await bootWithKey('march');
    const checkbox = document.querySelector<HTMLInputElement>(
      'input[type="checkbox"][data-config="wrapAware"]',
    );
    expect(checkbox, 'wrapAware checkbox missing').not.toBeNull();
    expect(checkbox!.checked).toBe(false);
    expect(march.currentConfig.wrapAware).toBe(false);
  });

  it('surfaces the homing-horde tuning sliders for the grunt archetype (AH-0MV01EKTL001NRE6)', async () => {
    const scene = await bootWithKey('grunt');
    const panel = document.getElementById('enemy-gym-panel')!;
    const groupSlider = panel.querySelector<HTMLInputElement>('input[data-config="hordeGroupSize"]');
    const cadenceSlider = panel.querySelector<HTMLInputElement>('input[data-config="hordeSpawnInterval"]');
    expect(groupSlider, 'hordeGroupSize slider missing').not.toBeNull();
    expect(cadenceSlider, 'hordeSpawnInterval slider missing').not.toBeNull();
    // Seeded from the active (data-driven) grunt config.
    expect(Number(groupSlider!.value)).toBe(scene.currentConfig.hordeGroupSize);
    expect(Number(cadenceSlider!.value)).toBeCloseTo(scene.currentConfig.hordeSpawnInterval!, 5);
    // Live edit updates the in-memory config (no Save required).
    groupSlider!.value = '6';
    groupSlider!.dispatchEvent(new Event('input', { bubbles: true }));
    expect(scene.currentConfig.hordeGroupSize).toBe(6);
  });

  it('exposes movementClass / attackClass selects seeded from the active config (AH-0MV29NWI1007NKN7)', async () => {
    const scene = await bootWithKey('ghost-chase');
    const panel = document.getElementById('enemy-gym-panel')!;
    const movement = panel.querySelector<HTMLSelectElement>('select[data-config="movementClass"]');
    const attack = panel.querySelector<HTMLSelectElement>('select[data-config="attackClass"]');
    expect(movement, 'movementClass select missing').not.toBeNull();
    expect(attack, 'attackClass select missing').not.toBeNull();

    expect(Array.from(movement!.options).map((o) => o.value)).toEqual([
      'formation', 'diver', 'chaser', 'patroller', 'roamer',
    ]);
    expect(Array.from(attack!.options).map((o) => o.value)).toEqual([
      'contact', 'projectile', 'beam', 'area',
    ]);
    // Seeded from the active ghost-chase config.
    expect(movement!.value).toBe('chaser');
    expect(attack!.value).toBe('contact');

    // Live change updates the in-memory config (no Save required).
    movement!.value = 'roamer';
    movement!.dispatchEvent(new Event('change', { bubbles: true }));
    attack!.value = 'area';
    attack!.dispatchEvent(new Event('change', { bubbles: true }));
    expect(scene.currentConfig.movementClass).toBe('roamer');
    expect(scene.currentConfig.attackClass).toBe('area');
  });

  it('Save persists the classification pair through the CSV path (AH-0MV29NWI1007NKN7)', async () => {
    const { loadEnemyConfig: lec } = await import('../../core/enemyConfig');
    await bootWithKey('scout');
    const movement = document.querySelector<HTMLSelectElement>('select[data-config="movementClass"]')!;
    const attack = document.querySelector<HTMLSelectElement>('select[data-config="attackClass"]')!;
    movement.value = 'patroller';
    movement.dispatchEvent(new Event('change', { bubbles: true }));
    attack.value = 'beam';
    attack.dispatchEvent(new Event('change', { bubbles: true }));
    (document.getElementById('enemy-gym-save') as HTMLButtonElement).click();
    await vi.waitFor(() =>
      expect(document.getElementById('enemy-gym-save-status')!.textContent).toContain('Saved'),
    );
    expect(lec('scout').movementClass).toBe('patroller');
    expect(lec('scout').attackClass).toBe('beam');
  });

  it('renders a collapsible header and toggles the panel body (AH-0MUDYFMUX007Q0W3)', async () => {
    await bootWithKey('scout');
    const panel = document.getElementById('enemy-gym-panel')!;
    const toggle = panel.querySelector<HTMLButtonElement>('.gym-panel-toggle');
    expect(toggle, 'collapse toggle missing').not.toBeNull();
    expect(toggle!.textContent).toContain('AI Config');

    const body = panel.querySelector('.gym-panel-body');
    expect(body, 'panel body missing').not.toBeNull();
    expect(toggle!.getAttribute('aria-controls')).toBe(body!.id);
    expect(panel.getAttribute('data-collapsed')).toBe('false');
    expect(toggle!.getAttribute('aria-expanded')).toBe('true');

    toggle!.click();
    expect(panel.getAttribute('data-collapsed')).toBe('true');
    expect(toggle!.getAttribute('aria-expanded')).toBe('false');

    toggle!.click();
    expect(panel.getAttribute('data-collapsed')).toBe('false');
    expect(toggle!.getAttribute('aria-expanded')).toBe('true');
  });

  it('AC — the editor panel carries the shared .gym-panel class for bottom-left anchoring (AH-0MUAYB7O4009LWBF)', async () => {
    await bootWithKey('scout');
    const panel = document.getElementById('enemy-gym-panel');
    expect(panel, 'enemy-gym-panel missing').not.toBeNull();
    expect(panel!.className).toContain('gym-panel');
  });

  it('panel input live-updates in-memory config and is observable via currentConfig', async () => {
    const scene = await bootWithKey('scout');
    const input = document.querySelector<HTMLInputElement>('input[data-config="driftSpeed"]')!;
    const before = scene.currentConfig.driftSpeed;
    input.value = String(before + 20);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(scene.currentConfig.driftSpeed).toBe(before + 20);
  });

  // ── Live difficulty readout (AH-0MTZWZ7MC002B01K, AC5) ─────────

  it('renders a live difficulty readout matching the library score for the active config', async () => {
    const scene = await bootWithKey('scout');
    const el = document.getElementById(ENEMY_DIFFICULTY_ID);
    expect(el, 'difficulty readout missing').not.toBeNull();
    const expected = enemyDifficulty(scene.currentConfig).score.toFixed(1);
    expect(el!.textContent).toBe(`${expected} / 100`);
  });

  it('updates the difficulty readout when a slider changes the archetype', async () => {
    const scene = await bootWithKey('scout');
    const el = document.getElementById(ENEMY_DIFFICULTY_ID)!;
    const before = el.textContent ?? '';

    // Raising driftSpeed (a difficulty factor) must update the readout and
    // must not decrease the computed score.
    const input = document.querySelector<HTMLInputElement>('input[data-config="driftSpeed"]')!;
    input.value = '200';
    input.dispatchEvent(new Event('input', { bubbles: true }));

    const after = el.textContent ?? '';
    expect(after).not.toBe(before);
    expect(after).toBe(`${enemyDifficulty(scene.currentConfig).score.toFixed(1)} / 100`);
  });

  it('updates the difficulty readout when the shot pattern select changes', async () => {
    const scene = await bootWithKey('scout');
    const el = document.getElementById(ENEMY_DIFFICULTY_ID)!;
    const before = el.textContent ?? '';

    const select = document.querySelector<HTMLSelectElement>('select[data-config="shotPattern"]')!;
    select.value = 'radial';
    select.dispatchEvent(new Event('change', { bubbles: true }));

    expect(el.textContent).not.toBe(before);
    expect(el.textContent).toBe(`${enemyDifficulty(scene.currentConfig).score.toFixed(1)} / 100`);
  });

  // ── shotProbability slider (AH-0MU0F1T2H003B4K0, AC6) ──────────

  it('renders a shotProbability slider immediately after fireInterval with a 0–1 fraction range', async () => {
    await bootWithKey('scout');
    const panel = document.getElementById('enemy-gym-panel')!;
    const slider = panel.querySelector<HTMLInputElement>('input[data-config="shotProbability"]');
    expect(slider, 'shotProbability slider missing').not.toBeNull();
    expect(slider!.min).toBe('0');
    expect(slider!.max).toBe('1');
    expect(Number(slider!.step)).toBe(0.05);

    // DOM order: fireInterval then shotProbability then bulletSpeed.
    const configInputs = [...panel.querySelectorAll<HTMLInputElement>('input[data-config]')]
      .map((el) => el.dataset['config']);
    expect(configInputs.indexOf('shotProbability')).toBe(configInputs.indexOf('fireInterval') + 1);
  });

  it('seeds the shotProbability slider from the active config (swarm 0.25, others 1.0)', async () => {
    await bootWithKey('swarm');
    const swarmSlider = document.querySelector<HTMLInputElement>('input[data-config="shotProbability"]')!;
    expect(Number(swarmSlider.value)).toBe(0.25);

    // Tear the swarm boot down before booting the scout harness.
    booted?.game.destroy(true);
    booted = null;

    const scene = await bootWithKey('scout');
    expect(scene.currentConfig.shotProbability).toBe(1.0);
    const scoutSlider = document.querySelector<HTMLInputElement>('input[data-config="shotProbability"]')!;
    expect(Number(scoutSlider.value)).toBe(1.0);
  });

  it('live-applies shotProbability to the spawned entities without a respawn', async () => {
    const scene = await bootWithKey('swarm');
    const slider = document.querySelector<HTMLInputElement>('input[data-config="shotProbability"]')!;
    slider.value = '0.05';
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    expect(scene.currentConfig.shotProbability).toBe(0.05);
    for (const e of scene.formationEntities) {
      expect((e as unknown as { _shotProbability: number })._shotProbability).toBe(0.05);
    }
  });

  it('Save round-trips shotProbability through the CSV store', async () => {
    const { loadEnemyConfig: lec } = await import('../../core/enemyConfig');
    const scene = await bootWithKey('swarm');
    const slider = document.querySelector<HTMLInputElement>('input[data-config="shotProbability"]')!;
    slider.value = '0.3';
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    (document.getElementById('enemy-gym-save') as HTMLButtonElement).click();
    expect(scene.currentConfig.shotProbability).toBe(0.3);
    await vi.waitFor(() => expect(lec('swarm').shotProbability).toBeCloseTo(0.3, 5));
  });

  it('Save As round-trips shotProbability into the new custom enemy', async () => {
    const { loadEnemyConfig: lec } = await import('../../core/enemyConfig');
    await bootWithKey('scout');
    const slider = document.querySelector<HTMLInputElement>('input[data-config="shotProbability"]')!;
    slider.value = '0.45';
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    (document.getElementById('enemy-gym-save-as-input') as HTMLInputElement).value = 'Prob Enemy';
    (document.getElementById('enemy-gym-save-as') as HTMLButtonElement).click();
    await vi.waitFor(() => expect(lec('prob-enemy').shotProbability).toBeCloseTo(0.45, 5));
  });

  // ── bulletLifetime slider (AH-0MUDYTPMC002GLEJ, AC1/AC2) ────────

  it('renders a bulletLifetime slider immediately after bulletSpeed with the documented 0.1–5.0 s range', async () => {
    await bootWithKey('scout');
    const panel = document.getElementById('enemy-gym-panel')!;
    const slider = panel.querySelector<HTMLInputElement>('input[data-config="bulletLifetime"]');
    expect(slider, 'bulletLifetime slider missing').not.toBeNull();
    expect(Number(slider!.min)).toBe(0.1);
    expect(Number(slider!.max)).toBe(5.0);
    expect(Number(slider!.step)).toBe(0.1);

    // DOM order: bulletSpeed then bulletLifetime then burstCount.
    const configInputs = [...panel.querySelectorAll<HTMLInputElement>('input[data-config]')]
      .map((el) => el.dataset['config']);
    expect(configInputs.indexOf('bulletLifetime')).toBe(configInputs.indexOf('bulletSpeed') + 1);
    expect(configInputs.indexOf('bulletLifetime')).toBe(configInputs.indexOf('burstCount') - 1);
  });

  it('seeds the bulletLifetime slider from the active config (scout 1.5, tank 2.0)', async () => {
    await bootWithKey('tank');
    const tankSlider = document.querySelector<HTMLInputElement>('input[data-config="bulletLifetime"]')!;
    expect(Number(tankSlider.value)).toBe(DEFAULT_ENEMY_CONFIGS.tank.bulletLifetime);

    // Tear the tank boot down before booting the scout harness.
    booted?.game.destroy(true);
    booted = null;

    const scene = await bootWithKey('scout');
    expect(scene.currentConfig.bulletLifetime).toBe(DEFAULT_ENEMY_CONFIGS.scout.bulletLifetime);
    const scoutSlider = document.querySelector<HTMLInputElement>('input[data-config="bulletLifetime"]')!;
    expect(Number(scoutSlider.value)).toBe(DEFAULT_ENEMY_CONFIGS.scout.bulletLifetime);
  });

  it('updates currentConfig and the live difficulty readout when bulletLifetime changes', async () => {
    const scene = await bootWithKey('scout');
    const el = document.getElementById(ENEMY_DIFFICULTY_ID)!;
    const before = el.textContent ?? '';

    const slider = document.querySelector<HTMLInputElement>('input[data-config="bulletLifetime"]')!;
    slider.value = '5.0';
    slider.dispatchEvent(new Event('input', { bubbles: true }));

    expect(scene.currentConfig.bulletLifetime).toBeCloseTo(5.0, 5);
    const after = el.textContent ?? '';
    // A longer TTL is a positive difficulty factor, so the readout must move
    // and must still match the library score for the live config.
    expect(after).not.toBe(before);
    expect(after).toBe(`${enemyDifficulty(scene.currentConfig).score.toFixed(1)} / 100`);
  });

  it('live-applies bulletLifetime to the spawned entities without a respawn', async () => {
    const scene = await bootWithKey('scout');
    const slider = document.querySelector<HTMLInputElement>('input[data-config="bulletLifetime"]')!;
    slider.value = '4.5';
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    expect(scene.currentConfig.bulletLifetime).toBeCloseTo(4.5, 5);
    for (const e of scene.formationEntities) {
      expect((e as unknown as { _bulletLifetime: number })._bulletLifetime).toBeCloseTo(4.5, 5);
    }
  });

  it('Save round-trips bulletLifetime through the CSV store', async () => {
    const { loadEnemyConfig: lec } = await import('../../core/enemyConfig');
    const scene = await bootWithKey('tank');
    const slider = document.querySelector<HTMLInputElement>('input[data-config="bulletLifetime"]')!;
    slider.value = '3.3';
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    (document.getElementById('enemy-gym-save') as HTMLButtonElement).click();
    expect(scene.currentConfig.bulletLifetime).toBeCloseTo(3.3, 5);
    await vi.waitFor(() => expect(lec('tank').bulletLifetime).toBeCloseTo(3.3, 5));
  });

  it('Save As round-trips bulletLifetime into the new custom enemy', async () => {
    const { loadEnemyConfig: lec } = await import('../../core/enemyConfig');
    await bootWithKey('scout');
    const slider = document.querySelector<HTMLInputElement>('input[data-config="bulletLifetime"]')!;
    slider.value = '2.7';
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    (document.getElementById('enemy-gym-save-as-input') as HTMLInputElement).value = 'TTL Enemy';
    (document.getElementById('enemy-gym-save-as') as HTMLButtonElement).click();
    await vi.waitFor(() => expect(lec('ttl-enemy').bulletLifetime).toBeCloseTo(2.7, 5));
  });

  it('Save overwrites the active config and round-trips via loadEnemyConfig', async () => {
    const { loadEnemyConfig: lec } = await import('../../core/enemyConfig');
    await bootWithKey('scout');
    const input = document.querySelector<HTMLInputElement>('input[data-config="spacingX"]')!;
    input.value = '55';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    (document.getElementById('enemy-gym-save') as HTMLButtonElement).click();
    await vi.waitFor(() =>
      expect(document.getElementById('enemy-gym-save-status')!.textContent).toContain('Saved'),
    );
    expect(lec('scout').spacingX).toBe(55);
  });

  it('Save As creates a new entry and is discoverable; round-trip holds', async () => {
    const { loadEnemyConfig: lec2, listEnemyConfigKeys: lkeys } = await import('../../core/enemyConfig');
    const scene = await bootWithKey('scout');
    (document.getElementById('enemy-gym-save-as-input') as HTMLInputElement).value = 'My New Enemy';
    (document.getElementById('enemy-gym-save-as') as HTMLButtonElement).click();
    await vi.waitFor(() =>
      expect(document.getElementById('enemy-gym-save-status')!.textContent).toContain('my-new-enemy'),
    );
    expect(lkeys()).toContain('my-new-enemy');
    expect(lec2('my-new-enemy').displayName).toBe('My New Enemy');
    expect(scene.activeEnemyKey).toBe('my-new-enemy');
    expect(lec2('my-new-enemy').spacingX).toBe(scene.currentConfig.spacingX);
  });

  it('Save As validates empty name and shows an error without creating a file', async () => {
    const { listEnemyConfigKeys: lkeys2 } = await import('../../core/enemyConfig');
    await bootWithKey('scout');
    const before = lkeys2().slice();
    (document.getElementById('enemy-gym-save-as-input') as HTMLInputElement).value = '   ';
    (document.getElementById('enemy-gym-save-as') as HTMLButtonElement).click();
    expect(document.getElementById('enemy-gym-save-status')!.textContent!.toLowerCase()).toContain('must not be empty');
    expect(lkeys2()).toEqual(before);
  });

  it('Save As validates duplicate key and shows an error without overwriting', async () => {
    const { loadEnemyConfig: lec3 } = await import('../../core/enemyConfig');
    await bootWithKey('scout');
    const original = lec3('scout');
    (document.getElementById('enemy-gym-save-as-input') as HTMLInputElement).value = 'scout';
    (document.getElementById('enemy-gym-save-as') as HTMLButtonElement).click();
    expect(document.getElementById('enemy-gym-save-status')!.textContent!.toLowerCase()).toContain('already exists');
    expect(lec3('scout')).toEqual(original);
  });

  it('SHUTDOWN removes the panel from the DOM (no leakage)', async () => {
    const scene = await bootWithKey('scout');
    expect(document.getElementById('enemy-gym-panel')).not.toBeNull();
    scene.events.emit(Phaser.Scenes.Events.SHUTDOWN);
    expect(document.getElementById('enemy-gym-panel')).toBeNull();
  });

  // ── Respawn + Player toggle ──────────────────────────────────

  it('renders Respawn (green) and Player toggle buttons in the panel', async () => {
    await bootWithKey('scout');
    const respawn = document.getElementById('enemy-gym-respawn') as HTMLButtonElement | null;
    const toggle = document.getElementById('enemy-gym-toggle-player') as HTMLButtonElement | null;
    expect(respawn, 'enemy-gym-respawn missing').not.toBeNull();
    expect(toggle, 'enemy-gym-toggle-player missing').not.toBeNull();
    expect(respawn!.textContent.toLowerCase()).toContain('respawn');
    expect(toggle!.textContent.toLowerCase()).toContain('player');
  });

  it('Respawn clears existing enemies and spawns a fresh formation at start', async () => {
    const scene = await bootWithKey('scout');
    const beforeIds = scene.formationEntities.slice();
    // Explode one so the formation is no longer at full strength
    findButton(scene, 'EXPLODE').emit('pointerdown');
    expect(scene.aliveCount).toBe(beforeIds.length - 1);
    (document.getElementById('enemy-gym-respawn') as HTMLButtonElement).click();
    expect(scene.aliveCount).toBe(beforeIds.length);
    expect(scene.formationEntities.length).toBe(beforeIds.length);
    // New objects, not the old instances
    for (const e of beforeIds) expect(scene.formationEntities).not.toContain(e);
    expect(scene.formationX).toBeCloseTo(scene.currentConfig.startX, 0);
    expect(scene.formationY).toBeCloseTo(scene.currentConfig.startY, 0);
  });

  it('Respawn honors live slider values (count/spacing) without requiring Save', async () => {
    const scene = await bootWithKey('scout');
    const beforeCount = scene.formationEntities.length;
    const countInput = document.querySelector<HTMLInputElement>('input[data-config="count"]')!;
    countInput.value = String(beforeCount + 2);
    countInput.dispatchEvent(new Event('input', { bubbles: true }));
    expect(scene.currentConfig.count).toBe(beforeCount + 2);
    (document.getElementById('enemy-gym-respawn') as HTMLButtonElement).click();
    expect(scene.formationEntities.length).toBe(beforeCount + 2);
    expect(scene.aliveCount).toBe(beforeCount + 2);
  });

  it('Player toggle hides the player and clears its bullets; toggling again restores it', async () => {
    const scene = await bootWithKey('scout');
    expect(scene.getPlayer()).not.toBeNull();
    expect(scene.isPlayerEnabled).toBe(true);
    (document.getElementById('enemy-gym-toggle-player') as HTMLButtonElement).click();
    expect(scene.getPlayer()).toBeNull();
    expect(scene.isPlayerEnabled).toBe(false);
    expect(document.getElementById('enemy-gym-toggle-player')!.textContent!.toLowerCase()).toContain('off');
    expect(scene.getPlayerBullets().length).toBe(0);
    (document.getElementById('enemy-gym-toggle-player') as HTMLButtonElement).click();
    expect(scene.getPlayer()).not.toBeNull();
    expect(scene.isPlayerEnabled).toBe(true);
    expect(document.getElementById('enemy-gym-toggle-player')!.textContent!.toLowerCase()).toContain('on');
  });

  // ── Tank body colour invariance (AH-0MTVYBL2L0085G6G) ────────────
  // The first-rendered tank used to inherit Phaser's module-global
  // leftover stroke tint (its explicit lineStyle was wiped by clear()),
  // so its colour changed with thrust input and the "wrong" tank moved
  // to the next alive one on destruction. These assertions read the actual
  // queued stroke from the body Graphics command buffer.
  describe('tank body colour is invariant to thrust input and destruction order (AH-0MTVYBL2L0085G6G)', () => {
    it('AC1/AC2/AC3 — every alive tank keeps TANK_COLOR across thrust frames and after destroying the first alive tank', async () => {
      const scene = await bootWithKey('tank');
      const expected = DEFAULT_ENEMY_CONFIGS.tank.color;
      expect(expected).toBe(TANK_COLOR);

      const assertAllAliveAreTankColoured = () => {
        for (const e of scene.formationEntities) {
          if (!e.alive) continue;
          expect(bodyStrokeColor(e)).toBe(expected);
        }
      };

      // AC1 — all alive tanks carry an explicit tank stroke before any input.
      expect(scene.aliveCount).toBeGreaterThan(0);
      assertAllAliveAreTankColoured();

      // AC1 — hold thrust (both control schemes receive the same key map;
      // arrows are the canonical bindings here) and advance frames. The
      // player's flame redraw is exactly what used to perturb the first
      // tank's inherited stroke tint. The tank stroke must not move.
      const cursors = scene.getCursors()!;
      expect(cursors).toBeDefined();
      cursors.right.isDown = true;
      for (let i = 0; i < 10; i++) {
        scene.tick(1 / 60);
        assertAllAliveAreTankColoured();
      }
      cursors.right.isDown = false;
      for (let i = 0; i < 10; i++) {
        scene.tick(1 / 60);
        assertAllAliveAreTankColoured();
      }

      // AC2 — destroying the first alive tank (top-left, row-major spawn
      // order) must not hand a stale colour to the next alive tank. Repeat
      // for the next two alive in spawn order.
      for (let n = 0; n < 3; n++) {
        const victim = scene.formationEntities.find((e) => e.alive);
        if (!victim) break;
        victim.destroySelf();
        expect(victim.alive).toBe(false);
        scene.tick(1 / 60);
        expect(scene.aliveCount).toBeGreaterThan(0);
        assertAllAliveAreTankColoured();
      }
    });
  });

  // ── Swarm AC3 — aimed burst hits player (AH-0MTFTJ01K000JG4I) ─────
  // Retired GymSwarm AC3 (epic AH-0MTFPDKDU006QUDC, one-off flake under
  // full-suite parallel load) preserved in the config-driven gym after
  // the 5bbaa2d GymFodderEnemies merge. Mirrors the GymScout AC2 poll idiom
  // (commit e48b046): the swarm uses the same deterministic tick +
  // frozen scene.time.now seam as the scout. The retired single-volley
  // form relied on one burst's random spread (±0.15 rad per bullet) —
  // ~12% of volleys all-miss at full-suite load — so this contract
  // polls with bounded quarter-interval clock steps until a burst lands.
  describe('swarm — AC3 a player bullet destroys a swarm member; a swarm burst hitting the player respawns it (AH-0MTFTJ01K000JG4I)', () => {
    it('a player bullet destroys one swarm member and a subsequent aimed swarm burst hits the player (hits → respawn + invulnerability + sound)', async () => {
      const scene = await bootWithKey('swarm');
      // Complete the wormhole spawn animation so members are collidable.
      scene.finishSpawnAnimations();
      scene.tick(0.001);
      const player = scene.getPlayer()!;
      expect(player).not.toBeNull();

      // Park a player bullet on the first swarm member — destroyed + bullet consumed.
      // Use the live world position so the overlap is deterministic (hit radius 20 + 3 = 23 px).
      const victim = scene.formationEntities[0] as unknown as {
        alive: boolean;
        bodyVisible: boolean;
        x: number;
        y: number;
        forceFieldHits?: number;
      };
      expect(victim.alive).toBe(true);
      const countBefore = scene.aliveCount;
      // A swarm member is shield-eligible in the gym (forceFieldStartLevel 4,
      // direct hits from forceFieldStartHits — the documented formation-gym
      // divergence, AH-0MVM8GXEF009883O), so drain its field before the kill.
      const fieldHits = victim.forceFieldHits ?? 0;
      const pbs: ReturnType<typeof scene.spawnPlayerBullet>[] = [];
      for (let i = 0; i <= fieldHits; i++) {
        pbs.push(scene.spawnPlayerBullet(victim.x, victim.y, 0, 0));
      }
      scene.tick(0.05);
      expect(victim.alive).toBe(false);
      expect(scene.aliveCount).toBe(countBefore - 1);
      expect(victim.bodyVisible).toBe(false);
      for (const pb of pbs) expect(scene.getPlayerBullets()).not.toContain(pb);

      // Remaining members fire bursts aimed at the live player. Each burst
      // applies an independent random spread (±0.15 rad per bullet), so a
      // single volley can all-miss the ship entirely (measured ~12% of volleys
      // at full-suite load). Never rely on one volley's luck: poll with bounded
      // quarter-interval clock steps so the swarm re-fires fresh aimed volleys
      // until one lands (mirrors the GymScout AC2 poll idiom, commit e48b046).
      vi.spyOn(effectsModule, 'playPlayerDestructionSound');
      scene.toggleShooting();
      // Free-path Swarms hover at their spawn anchor instead of sliding
      // toward the ship, so park the ship beside a live shooter: aimed bursts
      // then reach within their lifetime and the hit path is still exercised.
      const shooter = scene.formationEntities.find(
        (e) => e !== (victim as unknown) && (e as unknown as { alive: boolean }).alive,
      ) as unknown as { x: number; y: number };
      const parked = { x: shooter.x, y: shooter.y + 30 };
      player.setPosition(parked.x, parked.y);
      const parkedState = player.getMovementState();
      (player as unknown as { _movementState: typeof parkedState })._movementState =
        { ...parkedState, x: parked.x, y: parked.y, vx: 0, vy: 0 };
      const hitsBefore = scene.getPlayerHitCount();
      for (let i = 0; i < 160 && scene.getPlayerHitCount() === hitsBefore; i++) {
        scene.time.now += SWARM_BURST_INTERVAL / 4;
        scene.tick(0.05);
      }

      expect(scene.getPlayerHitCount()).toBeGreaterThan(0);
      // `respawnInPlace` leaves the ship where it was hit, now invulnerable.
      expect(player.x).toBeCloseTo(parked.x, 5);
      expect(player.y).toBeCloseTo(parked.y, 5);
      expect(scene.isPlayerInvulnerable()).toBe(true);
      expect(effectsModule.playPlayerDestructionSound).toHaveBeenCalled();
    });
  });

  describe('stop/restart of the SAME registered instance — gym-index vector (AH-0MTPLHLZ3006MOC4)', () => {
    it('AC1/AC2 — repeated scene.start across enemy keys never crashes and never doubles entities', async () => {
      // Boot the real registered GymFodderEnemies instance (no per-key wrapper).
      booted = await bootScene([GymFodderEnemies]);
      const manager = booted.game.scene;
      const sameInstance = booted.scene as GymFodderEnemies;
      expect(sameInstance.activeEnemyKey).toBe(GYM_FODDER_ENEMIES_DEFAULT_KEY);

      // Cycle through several enemy keys via the real scene manager — the
      // exact gym-index restart vector (scene.start on the same registered
      // key stops + restarts the SAME instance).  Before the fix, each
      // restart pushed a fresh formation on top of the stale destroyed
      // entities from the previous run, so tick() dereferenced their
      // undefined `scene` and crashed.
      const cycle = ['tank', 'swarm', 'diver', 'phaser', 'scout'];
      for (const key of cycle) {
        expect(() => manager.start('GymFodderEnemies', { enemyKey: key })).not.toThrow();

        const scene = manager.getScene('GymFodderEnemies') as GymFodderEnemies;
        // The restart must reuse the SAME scene instance (the leak vector).
        expect(scene).toBe(sameInstance);
        expect(scene.activeEnemyKey).toBe(key);
        // AC2 — exactly the freshly spawned count: no leftover references
        // from the previous run (no doubling), all alive.
        const expected = DEFAULT_ENEMY_CONFIGS[key].count;
        expect(scene.formationEntities.length).toBe(expected);
        expect(scene.aliveCount).toBe(expected);
        // AC1 — the restarted scene ticks without touching stale entities.
        expect(() => scene.tick(0.016)).not.toThrow();
        expect(scene.aliveCount).toBe(expected);
      }
    });
  });

  // ── AC1: count slider max (AH-0MTV8Q1LV001KOA5) ──────────────────

  it('AC1 — count slider max is 200', async () => {
    await bootWithKey('scout');
    const countInput = document.querySelector<HTMLInputElement>(
      'input[data-config="count"]',
    )!;
    expect(countInput.max).toBe('200');
    expect(countInput.min).toBe('1');
    expect(countInput.step).toBe('1');
  });

  // ── Spawn-range sliders (AH-0MUKCLXLW0032R67, AC3) ──────────────

  it('renders the four spawn-range sliders with canvas bounds and step 1 (AC3a/AC3b)', async () => {
    await bootWithKey('scout');
    const panel = document.getElementById('enemy-gym-panel')!;
    const bounds: Array<[string, string]> = [
      ['startXMin', String(GAME_WIDTH)],
      ['startXMax', String(GAME_WIDTH)],
      ['startYMin', String(GAME_HEIGHT)],
      ['startYMax', String(GAME_HEIGHT)],
    ];
    for (const [field, max] of bounds) {
      const slider = panel.querySelector<HTMLInputElement>(`input[data-config="${field}"]`);
      expect(slider, `${field} slider missing`).not.toBeNull();
      expect(slider!.min).toBe('0');
      expect(slider!.max).toBe(max);
      expect(Number(slider!.step)).toBe(1);
    }
    // AC3e — the legacy scalar sliders remain.
    expect(panel.querySelector('input[data-config="startX"]')).not.toBeNull();
    expect(panel.querySelector('input[data-config="startY"]')).not.toBeNull();
  });

  it('seeds the range sliders from the active config (min = max = scalar)', async () => {
    await bootWithKey('scout');
    const min = document.querySelector<HTMLInputElement>('input[data-config="startXMin"]')!;
    const max = document.querySelector<HTMLInputElement>('input[data-config="startXMax"]')!;
    expect(Number(min.value)).toBe(DEFAULT_ENEMY_CONFIGS.scout.startX);
    expect(Number(max.value)).toBe(DEFAULT_ENEMY_CONFIGS.scout.startX);
  });

  it('enforces min <= max by reordering a reversed range (AC3c)', async () => {
    const scene = await bootWithKey('scout');
    const minInput = document.querySelector<HTMLInputElement>('input[data-config="startXMin"]')!;
    const maxInput = document.querySelector<HTMLInputElement>('input[data-config="startXMax"]')!;
    minInput.value = '500';
    maxInput.value = '100';
    minInput.dispatchEvent(new Event('input', { bubbles: true }));
    expect(scene.currentConfig.startXMin).toBe(100);
    expect(scene.currentConfig.startXMax).toBe(500);
    // The panel mirrors the ordered band after normalisation.
    expect(Number(minInput.value)).toBe(100);
    expect(Number(maxInput.value)).toBe(500);
  });

  it('editing the scalar startX collapses the range to that point (AC3e)', async () => {
    const scene = await bootWithKey('scout');
    const startX = document.querySelector<HTMLInputElement>('input[data-config="startX"]')!;
    startX.value = '300';
    startX.dispatchEvent(new Event('input', { bubbles: true }));
    expect(scene.currentConfig.startX).toBe(300);
    expect(scene.currentConfig.startXMin).toBe(300);
    expect(scene.currentConfig.startXMax).toBe(300);
  });

  it('range fields are part of the editable slider set', () => {
    expect([...SPAWN_RANGE_FIELDS]).toEqual(['startXMin', 'startXMax', 'startYMin', 'startYMax']);
  });
});

describe('GymFodderEnemies — in-panel enemy selector (AH-0MV13G5EV008D41E)', () => {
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
    Object.defineProperty(Wrapper, 'name', { value: `SelectorWrapper_${key}` });
    booted = await bootScene([Wrapper as unknown as typeof Phaser.Scene]);
    return booted.scene as unknown as GymFodderEnemies;
  }

  function enemySelect(): HTMLSelectElement {
    const select = document.getElementById(ENEMY_SELECT_ID);
    expect(select, 'enemy selector missing').not.toBeNull();
    return select as HTMLSelectElement;
  }

  function selectEnemy(select: HTMLSelectElement, key: string): void {
    select.value = key;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }

  it('AC — renders exactly one enemy <select> listing every non-boss config key plus the Centipede option, with the active key selected', async () => {
    const scene = await bootWithKey('scout');
    const panel = document.getElementById('enemy-gym-panel')!;
    // Exactly one enemy selector (id-scoped; formationKind/shotPattern have
    // their own data-config selects but no enemy id).
    expect(panel.querySelectorAll(`#${ENEMY_SELECT_ID}`)).toHaveLength(1);

    const select = enemySelect();
    const optionKeys = Array.from(select.options).map((o) => o.value);
    const expectedKeys = Object.keys(DEFAULT_ENEMY_CONFIGS).filter(
      (k) => k !== GYM_FODDER_ENEMIES_BOSS_KEY,
    );
    // Every discoverable non-boss config plus the dedicated Centipede chain
    // archetype (AH-0MV4ZOIZR0086T66).
    expect([...optionKeys].sort()).toEqual(
      [...expectedKeys, GYM_FODDER_ENEMIES_CENTIPEDE_KEY].sort(),
    );
    // The boss archetype is deliberately excluded.
    expect(optionKeys).not.toContain(GYM_FODDER_ENEMIES_BOSS_KEY);
    // The Centipede option carries the expected label.
    const centipedeOption = Array.from(select.options).find(
      (o) => o.value === GYM_FODDER_ENEMIES_CENTIPEDE_KEY,
    );
    expect(centipedeOption, 'Centipede option missing').toBeDefined();
    expect(centipedeOption!.textContent).toBe(GYM_FODDER_ENEMIES_CENTIPEDE_LABEL);
    // Seeded from the scene's active key.
    expect(select.value).toBe('scout');
    expect(scene.activeEnemyKey).toBe('scout');
  });

  it('AC — selecting Centipede runs the shared linked chain and hides the config-tuning controls (AH-0MV4ZOIZR0086T66)', async () => {
    const scene = await bootWithKey('scout');
    const select = enemySelect();
    const configBody = document.getElementById(ENEMY_CONFIG_BODY_ID);
    expect(configBody, 'config body missing').not.toBeNull();
    // A config archetype shows the tuning controls.
    expect(configBody!.style.display).not.toBe('none');

    selectEnemy(select, GYM_FODDER_ENEMIES_CENTIPEDE_KEY);

    // The active archetype is the Centipede and the shared chain replaced the
    // config formation — one `Centipede` segment per chain link.
    expect(scene.activeEnemyKey).toBe(GYM_FODDER_ENEMIES_CENTIPEDE_KEY);
    expect(scene.currentConfig.key).toBe(GYM_FODDER_ENEMIES_CENTIPEDE_KEY);
    expect(scene.formationEntities).toHaveLength(CENTIPEDE_SEGMENT_COUNT);
    expect(scene.formationEntities.every((e) => e instanceof Centipede)).toBe(true);
    expect(scene.centipedeChain).toBeInstanceOf(CentipedeChain);
    expect(scene.centipedeChain!.aliveCount()).toBe(CENTIPEDE_SEGMENT_COUNT);
    expect(scene.centipedeChain!.subChainCount()).toBe(1);
    // A fixed (non-config) archetype hides the tuning controls.
    expect(configBody!.style.display).toBe('none');

    // Switching back to a config archetype restores the tuning controls and
    // the config-driven formation.
    selectEnemy(select, 'swarm');
    expect(scene.activeEnemyKey).toBe('swarm');
    expect(configBody!.style.display).not.toBe('none');
    expect(scene.formationEntities).toHaveLength(DEFAULT_ENEMY_CONFIGS.swarm.count);
    expect(scene.formationEntities.some((e) => e instanceof Centipede)).toBe(false);
  });

  it('AC — seeds the selection from a deep-linked init({ enemyKey })', async () => {
    const scene = await bootWithKey('swarm');
    expect(enemySelect().value).toBe('swarm');
    expect(scene.activeEnemyKey).toBe('swarm');
  });

  it('AC — a Save As key appears in the selector after re-boot (discovery-driven, no hard-coded list)', async () => {
    seedConfigStore([
      ...Object.values(DEFAULT_ENEMY_CONFIGS),
      { ...DEFAULT_ENEMY_CONFIGS.scout, key: 'zzz-custom', displayName: 'Zzz Custom' },
    ]);
    await bootWithKey('scout');
    const select = enemySelect();
    const custom = Array.from(select.options).find((o) => o.value === 'zzz-custom');
    expect(custom, 'Save As key missing from selector').toBeDefined();
    expect(custom!.textContent).toBe('Zzz Custom');
  });

  it('AC — selection change rebuilds the scene for two different keys, destroying old entities and player bullets', async () => {
    const scene = await bootWithKey('scout');
    const select = enemySelect();

    const scoutEntities = scene.formationEntities.slice();
    expect(scoutEntities.length).toBe(DEFAULT_ENEMY_CONFIGS.scout.count);
    const staleBullet = scene.spawnPlayerBullet(50, 50, 0, 0);
    expect(scene.getPlayerBullets()).toContain(staleBullet);

    // scout → swarm (different count/geometry).
    selectEnemy(select, 'swarm');
    expect(scene.activeEnemyKey).toBe('swarm');
    const swarmEntities = scene.formationEntities;
    expect(swarmEntities.length).toBe(DEFAULT_ENEMY_CONFIGS.swarm.count);
    for (const old of scoutEntities) expect(swarmEntities).not.toContain(old);
    // Player bullets are cleared and the stale reference is no longer live.
    expect(scene.getPlayerBullets()).not.toContain(staleBullet);
    expect(scene.getPlayerBullets()).toHaveLength(0);
    expect(scene.currentConfig.key).toBe('swarm');

    // swarm → tank (a second key, exercising the rebuild again).
    selectEnemy(select, 'tank');
    expect(scene.activeEnemyKey).toBe('tank');
    const tankEntities = scene.formationEntities;
    expect(tankEntities.length).toBe(DEFAULT_ENEMY_CONFIGS.tank.count);
    for (const old of swarmEntities) expect(tankEntities).not.toContain(old);
    expect(scene.currentConfig.key).toBe('tank');
  });

  it('AC — panel resync: every control reloads from the new config and later edits apply to the new key', async () => {
    const scene = await bootWithKey('scout');
    const panel = document.getElementById('enemy-gym-panel')!;
    const spacingInput = panel.querySelector<HTMLInputElement>('input[data-config="spacingX"]')!;

    // Unsaved edit against the previous (scout) enemy.
    spacingInput.value = '33';
    spacingInput.dispatchEvent(new Event('input', { bubbles: true }));
    expect(scene.currentConfig.spacingX).toBe(33);

    // Selecting tank reloads the control from tank's persisted config,
    // discarding the unsaved scout edit.
    selectEnemy(enemySelect(), 'tank');
    expect(Number(spacingInput.value)).toBe(DEFAULT_ENEMY_CONFIGS.tank.spacingX);
    expect(scene.currentConfig.spacingX).toBe(DEFAULT_ENEMY_CONFIGS.tank.spacingX);

    // The formation-kind select and difficulty readout resync too.
    const formationSelect = panel.querySelector<HTMLSelectElement>(
      'select[data-config="formationKind"]',
    )!;
    expect(formationSelect.value).toBe(DEFAULT_ENEMY_CONFIGS.tank.formationKind);
    expect(document.getElementById(ENEMY_DIFFICULTY_ID)!.textContent).toBe(
      `${enemyDifficulty(scene.currentConfig).score.toFixed(1)} / 100`,
    );

    // A subsequent edit now applies to the newly selected enemy.
    spacingInput.value = '60';
    spacingInput.dispatchEvent(new Event('input', { bubbles: true }));
    expect(scene.currentConfig.key).toBe('tank');
    expect(scene.currentConfig.spacingX).toBe(60);
  });

  it('AC — selecting a Save As archetype spawns it (fodder dropdown is discovery-driven)', async () => {
    seedConfigStore([
      ...Object.values(DEFAULT_ENEMY_CONFIGS),
      { ...DEFAULT_ENEMY_CONFIGS.swarm, key: 'zzz-custom', displayName: 'Zzz Custom' },
    ]);
    const scene = await bootWithKey('scout');
    selectEnemy(enemySelect(), 'zzz-custom');
    expect(scene.activeEnemyKey).toBe('zzz-custom');
    expect(scene.currentConfig.key).toBe('zzz-custom');
    expect(scene.formationEntities.length).toBe(DEFAULT_ENEMY_CONFIGS.swarm.count);
  });
});

describe('GymFodderEnemies — power-up spawning layer (AH-0MU44M9CA007GBTZ)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
  });

  const INTERVAL = 15;

  /** Boots GymFodderEnemies with a deterministic, short-interval power-up layer. */
  function makeScene(enemyKey: string): typeof Phaser.Scene {
    class PowerUpGymFodderEnemies extends GymFodderEnemies {
      override init(): void {
        super.init({ enemyKey });
        this.config.powerUps = {
          spawner: new RoundRobinSpawner<PowerUpId>(['shield', 'bomb', 'phase_shift', 'teleport']),
          placement: new RandomAvoidingPlacement({ rng: createSeededRng(1) }),
          spawnInterval: INTERVAL,
        };
      }
    }
    Object.defineProperty(PowerUpGymFodderEnemies, 'name', {
      value: `PowerUpGymFodderEnemies_${enemyKey}`,
    });
    return PowerUpGymFodderEnemies as unknown as typeof Phaser.Scene;
  }

  /** Asserts the current drop is clear of every live enemy and the player. */
  function expectDropClear(scene: GymFodderEnemies): void {
    const drop = scene.getPowerUpDrops()[0];
    expect(drop).toBeDefined();
    const bodies = scene.formationEntities
      .filter((enemy) => enemy.alive)
      .map((enemy) => stubBody(enemy.x, enemy.y, enemy.getHitRadius()));
    const player = scene.getPlayer();
    if (player) bodies.push(stubBody(player.x, player.y, SHIP_SIZE / 2));
    expect(
      isClearOfBodies(stubBody(drop.x, drop.y, POWER_UP_DROP_SIZE), bodies),
    ).toBe(true);
  }

  it('AC1/AC3 — spawns one drop at a time and avoids enemies/player (scout)', async () => {
    booted = await bootScene([makeScene(GYM_FODDER_ENEMIES_DEFAULT_KEY)]);
    const scene = booted.scene as unknown as GymFodderEnemies;

    expect(scene.isPowerUpLayerEnabled()).toBe(true);
    expect(scene.getPowerUpSpawnCount()).toBe(1);

    for (let cycle = 0; cycle < 3; cycle += 1) {
      scene.tick(INTERVAL);
      expect(scene.getPowerUpDrops()).toHaveLength(1);
      expectDropClear(scene);
    }
  });

  it.each(Object.keys(DEFAULT_ENEMY_CONFIGS))(
    'AC1/AC3 — spawns and avoids overlap for every archetype ("%s")',
    async (key) => {
      booted = await bootScene([makeScene(key)]);
      const scene = booted.scene as unknown as GymFodderEnemies;

      expect(scene.isPowerUpLayerEnabled()).toBe(true);
      scene.tick(INTERVAL);
      expectDropClear(scene);
    },
  );
});

describe('GymFodderEnemies — weapon drops (AH-0MU3VOQKH005YOBH)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
  });

  /** Boots GymFodderEnemies whose spawner yields weapon drops (at the player). */
  function makeWeaponScene(
    enemyKey: string,
    spawner: PowerUpSpawner<DropId>,
    placementPowerUps: PowerUpPlacement = {
      place: (context) => ({ x: context.player.x, y: context.player.y }),
    },
  ): typeof Phaser.Scene {
    class WeaponGymFodderEnemies extends GymFodderEnemies {
      override init(): void {
        super.init({ enemyKey });
        this.config.powerUps = {
          spawner,
          placement: placementPowerUps,
          spawnInterval: 1000,
        };
      }
    }
    Object.defineProperty(WeaponGymFodderEnemies, 'name', {
      value: `WeaponGymFodderEnemies_${enemyKey}`,
    });
    return WeaponGymFodderEnemies as unknown as typeof Phaser.Scene;
  }

  it('AC4 — a weapon drop is collectible and equips the weapon in the registry', async () => {
    booted = await bootScene([
      makeWeaponScene(
        GYM_FODDER_ENEMIES_DEFAULT_KEY,
        new WeightedRandomSpawner<DropId>(['rapid'], createSeededRng(1)),
      ),
    ]);
    const scene = booted.scene as unknown as GymFodderEnemies;

    // The boot loop advances the drop past the 3% threshold, so the
    // 'rapid' drop spawned on the ship is collected and equipped.
    expect(scene.getEffectsRegistry().hasWeapon('rapid')).toBe(true);
    expect(scene.getPowerUpDrops()).toHaveLength(0);
  });

  it.each(Object.keys(DEFAULT_ENEMY_CONFIGS))(
    'AC3 — spawns a weapon drop avoiding enemies for archetype "%s"',
    async (key) => {
      booted = await bootScene([
        makeWeaponScene(
          key,
          new WeightedRandomSpawner<DropId>(
            ['spread', 'dual', 'rapid'],
            createSeededRng(2),
          ),
          // Place away from the player so the drop survives to be asserted.
          new RandomAvoidingPlacement({ rng: createSeededRng(3) }),
        ),
      ]);
      const scene = booted.scene as unknown as GymFodderEnemies;

      const drop = scene.getPowerUpDrops()[0];
      expect(drop).toBeDefined();
      expect(drop.weaponDropId).toBeDefined();
      const bodies = scene.formationEntities
        .filter((enemy) => enemy.alive)
        .map((enemy) => stubBody(enemy.x, enemy.y, enemy.getHitRadius()));
      const player = scene.getPlayer();
      if (player) bodies.push(stubBody(player.x, player.y, SHIP_SIZE / 2));
      expect(
        isClearOfBodies(stubBody(drop.x, drop.y, POWER_UP_DROP_SIZE), bodies),
      ).toBe(true);
    },
  );

  it('AC4 — the Reset drop preserves equipped weapons', async () => {
    booted = await bootScene([
      makeWeaponScene(
        GYM_FODDER_ENEMIES_DEFAULT_KEY,
        new WeightedRandomSpawner<DropId>(['spread'], createSeededRng(1)),
      ),
    ]);
    const scene = booted.scene as unknown as GymFodderEnemies;
    const registry = scene.getEffectsRegistry();
    const player = scene.getPlayer()!;

    scene.spawnPowerUpDrop('spread', player.x, player.y);
    scene.spawnPowerUpDrop('dual', player.x, player.y);
    scene.tick(0.1);
    expect(registry.activeWeapons()).toHaveLength(2);

    scene.spawnPowerUpDrop('reset', player.x, player.y);
    scene.tick(0.1);

    // Reset drop no longer clears weapons — spread and dual are preserved.
    expect(registry.activeWeapons()).toHaveLength(2);
  });
});

describe('GymFodderEnemies — power-up collection and HUD (AH-0MU44M9NQ0006613)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
  });

  /** Boots GymFodderEnemies whose first drop lands on the ship and is a Extra Life. */
  function makeCollectScene(enemyKey: string): typeof Phaser.Scene {
    const atPlayer: PowerUpPlacement = {
      place: (context) => ({ x: context.player.x, y: context.player.y }),
    };
    class CollectGymFodderEnemies extends GymFodderEnemies {
      override init(): void {
        super.init({ enemyKey });
        this.config.powerUps = {
          spawner: new RoundRobinSpawner<PowerUpId>(['extra_life']),
          placement: atPlayer,
          spawnInterval: 1000,
        };
      }
    }
    Object.defineProperty(CollectGymFodderEnemies, 'name', {
      value: `CollectGymFodderEnemies_${enemyKey}`,
    });
    return CollectGymFodderEnemies as unknown as typeof Phaser.Scene;
  }

  it('AC2/AC5 — a drop collected on the ship applies its effect and the HUD renders', async () => {
    booted = await bootScene([makeCollectScene(GYM_FODDER_ENEMIES_DEFAULT_KEY)]);
    const scene = booted.scene as unknown as GymFodderEnemies;

    // The boot loop advances the drop past the 3% threshold, so the Extra Life
    // spawned on the ship is collected: lives go 3 → 4 and the HUD is shown.
    expect(scene.getHUD()).not.toBeNull();
    expect(scene.getEffectsRegistry().lives()).toBe(4);
    expect(scene.getPowerUpDrops()).toHaveLength(0);
  });
});

describe('GymFodderEnemies — live spawn-interval control (AH-0MU44M9Z0007ZGPI)', () => {
  let booted: BootedGame | null = null;

  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    document.getElementById('enemy-gym-panel')?.remove();
  });

  function getSlider(): HTMLInputElement {
    const slider = document.querySelector<HTMLInputElement>(
      '#power-up-spawn-interval',
    );
    expect(slider, 'spawn-interval slider missing').not.toBeNull();
    return slider!;
  }

  it('AC1/AC3 — slider is present and seeded from the rules config', async () => {
    saveRules({ ...loadRules(), powerUpSpawnInterval: 7 });

    booted = await bootScene([GymFodderEnemies]);
    const scene = booted.scene as GymFodderEnemies;

    expect(getSlider().value).toBe('7');
    expect(scene.getPowerUpSpawnInterval()).toBe(7);
  });

  it('AC2/AC4 — changing the slider applies live and persists across a reboot', async () => {
    booted = await bootScene([GymFodderEnemies]);
    const scene = booted.scene as GymFodderEnemies;

    const slider = getSlider();
    slider.value = '4';
    slider.dispatchEvent(new Event('input', { bubbles: true }));

    expect(scene.getPowerUpSpawnInterval()).toBe(4);
    expect(loadRules().powerUpSpawnInterval).toBe(4);

    // Reboot the scene: the value is restored from the rules config.
    booted.game.destroy(true);
    booted = null;
    booted = await bootScene([GymFodderEnemies]);
    const rested = booted.scene as GymFodderEnemies;

    expect(rested.getPowerUpSpawnInterval()).toBe(4);
    expect(getSlider().value).toBe('4');
  });

  it('AC5 — SHUTDOWN removes the spawn-interval panel from the DOM', async () => {
    booted = await bootScene([GymFodderEnemies]);
    const scene = booted.scene as GymFodderEnemies;

    expect(document.getElementById('enemy-gym-panel')).not.toBeNull();
    scene.events.emit(Phaser.Scenes.Events.SHUTDOWN);
    expect(document.getElementById('enemy-gym-panel')).toBeNull();
  });
});

describe('GymFodderEnemies — asteroid support (AH-0MU8BZ2ZM004J47F)', () => {
  let booted: BootedGame | null = null;

  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    localStorage.clear();
    document.getElementById('enemy-gym-panel')?.remove();
  });

  async function bootAsteroidGym(): Promise<GymFodderEnemies> {
    const key = 'asteroid';
    class Wrapper extends GymFodderEnemies {
      override init(_data?: { enemyKey?: string }): void {
        super.init({ enemyKey: key });
      }
    }
    Object.defineProperty(Wrapper, 'name', { value: 'Wrapper_asteroid_gym_test' });
    booted = await bootScene([Wrapper as unknown as typeof Phaser.Scene]);
    return booted.scene as unknown as GymFodderEnemies;
  }

  function liveAsteroids(scene: GymFodderEnemies): Asteroid[] {
    return scene.formationEntities.filter(
      (e): e is Asteroid => e instanceof Asteroid && e.alive,
    );
  }

  it('asteroid is selectable in the gym — spawns as a large tier enemy', async () => {
    const scene = await bootAsteroidGym();

    const asteroids = liveAsteroids(scene);
    expect(asteroids.length).toBe(1);
    expect(asteroids[0].getSizeTier()).toBe('large');
    expect(asteroids[0].alive).toBe(true);
    expect(scene.activeEnemyKey).toBe('asteroid');
  });

  it('asteroid renders correctly — procedural neon grey body visible', async () => {
    const scene = await bootAsteroidGym();
    const asteroid = liveAsteroids(scene)[0];

    // The body is drawn (a stroked path) and tinted with the grey palette.
    expect(bodyStrokeColor(asteroid as unknown as Phaser.GameObjects.GameObject)).toBe(0x888888);
  });

  it('asteroids rotate and drift independently in the gym (no formation drift)', async () => {
    const scene = await bootAsteroidGym();
    const asteroid = liveAsteroids(scene)[0];
    const startX = asteroid.x;
    const startY = asteroid.y;
    const vx = asteroid.vx;
    const vy = asteroid.vy;
    const rotBefore = asteroid.rotation;

    scene.tick(0.5);

    expect(asteroid.alive).toBe(true);
    // Independent straight-line constant velocity — NOT formation drift
    // (the asteroid config's driftSpeed is 0, so baseX never moves).
    expect(asteroid.x - startX).toBeCloseTo(vx * 0.5, 4);
    expect(asteroid.y - startY).toBeCloseTo(vy * 0.5, 4);
    // Continuous rotation is applied.
    expect(asteroid.rotation - rotBefore).toBeCloseTo(asteroid.rotationSpeed * 0.5, 3);
  });

  it('EXPLODE on the large asteroid spawns exactly 2 medium children (split chain)', async () => {
    const scene = await bootAsteroidGym();
    expect(scene.aliveCount).toBe(1);

    // Explode the (only) large asteroid.
    scene.explodeRandom();
    let asteroids = liveAsteroids(scene);
    expect(scene.aliveCount).toBe(2);
    expect(asteroids.length).toBe(2);
    expect(asteroids.every((a) => a.getSizeTier() === 'medium')).toBe(true);

    // Child directions differ from each other by >= pi/3.
    const a1 = Math.atan2(asteroids[0].vy, asteroids[0].vx);
    const a2 = Math.atan2(asteroids[1].vy, asteroids[1].vx);
    const delta = Math.abs(a1 - a2);
    const wrapped = Math.min(delta, Math.PI * 2 - delta);
    expect(wrapped).toBeGreaterThanOrEqual(Math.PI / 3 - 0.01);

    // Explode until the whole chain is cleared (2 mediums -> 4 smalls) —
    // the wipe only starts once EVERY split child is destroyed.
    let guard = 0;
    while (scene.aliveCount > 0 && guard++ < 20) {
      scene.explodeRandom();
    }
    expect(scene.aliveCount).toBe(0);
    expect(guard).toBeLessThanOrEqual(7); // 1 large + 2 medium + 4 small = 7 detonations
    // Wipe -> respawn countdown starts on the next tick, then 3 s later a
    // fresh large asteroid returns (mirrors the core wipe idiom above).
    scene.tick(0.016);
    expect(scene.isRespawnCountdownActive()).toBe(true);
    scene.tick(3.5);
    const respawned = liveAsteroids(scene);
    expect(respawned.length).toBe(1);
    expect(respawned[0].getSizeTier()).toBe('large');
  });

  it('a player bullet destroying the asteroid spawns split children', async () => {
    const scene = await bootAsteroidGym();
    scene.finishSpawnAnimations();
    scene.tick(0.001);
    const asteroid = liveAsteroids(scene)[0];

    const pb = scene.spawnPlayerBullet(asteroid.x, asteroid.y, 0, 0);
    scene.tick(0.05);

    // Bullet consumed, parent destroyed, 2 medium children take its place.
    expect(asteroid.alive).toBe(false);
    expect(scene.getPlayerBullets()).not.toContain(pb);
    const children = liveAsteroids(scene);
    expect(children.length).toBe(2);
    expect(children.every((c) => c.getSizeTier() === 'medium')).toBe(true);

    // Split again via bullet on one medium -> 2 smalls.
    const medium = children[0];
    scene.spawnPlayerBullet(medium.x, medium.y, 0, 0);
    scene.tick(0.05);
    const afterMedium = liveAsteroids(scene);
    expect(
      afterMedium.filter((a) => a.getSizeTier() === 'small').length,
    ).toBe(2);
    expect(
      afterMedium.filter((a) => a.getSizeTier() === 'medium').length,
    ).toBe(1);
  });

  it('a destroyed small asteroid drops two minerals at its position (AC1)', async () => {
    const scene = await bootAsteroidGym();
    scene.finishSpawnAnimations();
    scene.tick(0.001);
    const clearBullets = (): void => {
      (
        scene as unknown as { playerBullets: unknown[] }
      ).playerBullets.length = 0;
    };

    // Empty the seeded field so the count delta is unambiguous.
    for (const mineral of scene.getMinerals()) mineral.handleOverlap('player');
    scene.tick(0.016);
    expect(scene.getMinerals()).toHaveLength(0);

    // Split large → medium → small.
    const large = liveAsteroids(scene)[0];
    clearBullets();
    scene.spawnPlayerBullet(large.x, large.y, 0, 0);
    scene.tick(0.016);
    const medium = liveAsteroids(scene).find(
      (a) => a.getSizeTier() === 'medium',
    )!;
    clearBullets();
    scene.spawnPlayerBullet(medium.x, medium.y, 0, 0);
    scene.tick(0.016);
    const small = liveAsteroids(scene).find(
      (a) => a.getSizeTier() === 'small',
    )!;
    // Remove every other live asteroid so the bullet can only hit the target
    // (siblings spawn on top of each other in the split chain).
    for (const other of liveAsteroids(scene)) {
      if (other !== small) other.destroySelf();
    }
    const sx = small.x;
    const sy = small.y;

    clearBullets();
    scene.spawnPlayerBullet(small.x, small.y, 0, 0);
    scene.tick(0.016);

    const minerals = scene.getMinerals();
    // Doubled by `MINERAL_DROP_MULTIPLIER` (parent AH-0MWB9LCED004K67Y).
    expect(minerals).toHaveLength(2);
    // The drops sit at the death site; the asteroid advances one tick before
    // the collision resolves, so allow for that single-tick drift (the pair is
    // offset symmetrically by only MINERAL_SIZE from the wreck).
    for (const mineral of minerals) {
      expect(
        Math.hypot(mineral.x - sx, mineral.y - sy),
      ).toBeLessThanOrEqual(2 + MINERAL_SIZE);
    }
  });

  it('asteroids never fire in the gym even when SHOOT is toggled on', async () => {
    const scene = await bootAsteroidGym();
    const before = scene.activeBullets.length;

    scene.toggleShooting(); // SHOOT: ON
    for (let i = 0; i < 5; i++) scene.tick(0.1);

    // No enemy bullets ever produced; the toggle cannot arm asteroids.
    expect(scene.activeBullets.length).toBe(before);
    for (const asteroid of liveAsteroids(scene)) {
      expect(asteroid.shootEnabled).toBe(false);
    }
  });
});

/**
 * Regression for AH-0MUHM66ES0027QQV on the real reusable enemy gym route:
 * the Diver is an `enemyKey` routed to `GymFodderEnemies`, which inherits the
 * (previously missing) Shield/Phase Shift hit-gating. These tests prove the effects gate
 * a hit on the real scene, not just the stub base.
 */
describe('GymFodderEnemies — P3 shield / P6 phase hit-gating on the real diver route (AH-0MUHM66ES0027QQV)', () => {
  let booted: BootedGame | null = null;

  beforeEach(() => {
    localStorage.clear();
    resetConfigStore();
    seedConfigStore(Object.values(DEFAULT_ENEMY_CONFIGS));
  });

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    localStorage.clear();
    document.getElementById('enemy-gym-panel')?.remove();
  });

  /** Boots the real GymFodderEnemies diver route with a deterministic power-up layer
   *  whose next drop lands on the ship. */
  function makeGatedScene(enemyKey: string, id: PowerUpId): typeof Phaser.Scene {
    class GatedGymFodderEnemies extends GymFodderEnemies {
      override init(): void {
        super.init({ enemyKey });
        this.config.powerUps = {
          spawner: new RoundRobinSpawner<PowerUpId>([id]),
          placement: { place: (context) => ({ x: context.player.x, y: context.player.y }) },
          spawnInterval: 1000,
        };
      }
    }
    Object.defineProperty(GatedGymFodderEnemies, 'name', {
      value: `GatedGymFodderEnemies_${enemyKey}_${id}`,
    });
    return GatedGymFodderEnemies as unknown as typeof Phaser.Scene;
  }

  /** Parks a stationary enemy bullet on the player's current position. */
  function placeEnemyBulletOnPlayer(scene: GymFodderEnemies): FormationSceneBullet {
    const player = scene.getPlayer()!;
    // Bullets are cached-texture sprites (AH-0MW2DAY2L004QSKF).
    const graphics = scene.add.image(player.x, player.y, '__DEFAULT');
    const bullet: FormationSceneBullet = {
      graphics,
      vx: 0,
      vy: 0,
      lifetime: 999,
      elapsed: 0,
    };
    (scene as unknown as { bullets: FormationSceneBullet[] }).bullets.push(bullet);
    return bullet;
  }

  it('AC1 — collecting P6 in the diver gym phases the player through an enemy bullet', async () => {
    booted = await bootScene([makeGatedScene('diver', 'phase_shift')]);
    const scene = booted.scene as unknown as GymFodderEnemies;
    const player = scene.getPlayer()!;
    vi.spyOn(player, 'tryFire').mockReturnValue([]);

    // The booted heavy weight drop sits on the ship and is collected on tick,
    // storing an auto-activation charge; the danger feed triggers the phase.
    scene.tick(0.05);
    expect(scene.getEffectsRegistry().phaseCharges()).toBe(1);
    expect(scene.getEffectsRegistry().updateDanger(true, 0.05)).toBe('phase_shift');
    expect(scene.getEffectsRegistry().isPhased).toBe(true);

    placeEnemyBulletOnPlayer(scene);
    scene.tick(0.05);

    expect(scene.getPlayerHitCount()).toBe(0);
    expect(scene.isPlayerInvulnerable()).toBe(false);
  });

  it('AC2 — collecting P3 in the diver gym absorbs the next enemy bullet', async () => {
    booted = await bootScene([makeGatedScene('diver', 'shield')]);
    const scene = booted.scene as unknown as GymFodderEnemies;
    const player = scene.getPlayer()!;
    vi.spyOn(player, 'tryFire').mockReturnValue([]);

    scene.tick(0.05);
    expect(scene.getEffectsRegistry().isShielded).toBe(true);

    placeEnemyBulletOnPlayer(scene);
    scene.tick(0.05);

    expect(scene.getPlayerHitCount()).toBe(0);
    expect(scene.getEffectsRegistry().isShielded).toBe(false);
    expect(scene.isPlayerInvulnerable()).toBe(true);
  });
});

/**
 * AH-0MVV0WOKU001W2TU AC7 — the real gym route that hosts the Diver
 * (`GymFodderEnemies` with `enemyKey: 'diver'`) renders its shards through the
 * **shared** `shard` primitive, not a divergent copy.
 *
 * The strengthened shard geometry itself (two-pass spine, 2 px rim, enlarged
 * glint) is pinned by `src/utils/bulletVisuals.test.ts`, including the
 * assertion that both consumers draw the same shared primitive. Here the gym
 * route is pinned to that primitive: the fired bullets come from
 * `resolveEnemyBulletVisual('diver')` and use the cached `shard` texture with
 * its in-flight shimmer animation — so the gym cannot drift from the game
 * (AGENTS.md gym↔game parity, AH-0MW2DAY2L004QSKF).
 */
describe('GymFodderEnemies — Diver shards use the shared shard visually (AH-0MVV0WOKU001W2TU)', () => {
  let booted: BootedGame | null = null;

  beforeEach(() => {
    localStorage.clear();
    resetConfigStore();
    seedConfigStore(Object.values(DEFAULT_ENEMY_CONFIGS));
  });

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    localStorage.clear();
    document.getElementById('enemy-gym-panel')?.remove();
  });

  it('fires the shared shard identity through the gym fire dispatcher', async () => {
    // The shipped Diver now carries `minefield`; pin this shard-identity test
    // to the still-registered `spread` weapon with its shard tuning.
    resetConfigStore();
    seedConfigStore(
      Object.values(DEFAULT_ENEMY_CONFIGS).map((config) =>
        config.key === 'diver'
          ? {
              ...config,
              weaponId: 'spread',
              bulletColor: 0xffee88,
              bulletSize: 3,
              burstCount: 4,
            }
          : config,
      ),
    );
    class DiverShardGym extends GymFodderEnemies {
      override init(): void {
        super.init({ enemyKey: 'diver' });
      }
    }
    Object.defineProperty(DiverShardGym, 'name', { value: 'DiverShardGym' });
    booted = await bootScene([DiverShardGym as unknown as typeof Phaser.Scene]);
    const scene = booted.scene as unknown as GymFodderEnemies;
    const diver = scene.formationEntities[0] as unknown as Diver;
    diver.shootEnabled = true;

    // The gym's `collectBullets` reaches exactly this method for the `diver`
    // archetype through the shared `fireForEnemy` dispatcher.
    expect(enemyFireMethod('diver')).toBe('tryFireSpreadBurst');
    const bullets = diver.tryFireSpreadBurst(1_000_000);
    expect(bullets).toHaveLength(4);

    const visual = resolveEnemyBulletVisual('diver');
    const expectedKey = bulletTextureKey({
      shape: visual.shape,
      color: visual.color,
      radius: 3,
      length: visual.length,
      rimColor: visual.rimColor,
      thickness: visual.thickness,
      alpha: visual.alpha,
      tail: visual.tail,
      flame: undefined,
    });

    for (const bullet of bullets) {
      expect(bullet.graphics.texture.key).toBe(expectedKey);
      // The shard's sweeping glint is animated by the cached-texture sprite,
      // never by a per-frame redraw.
      expect(bullet.redraw).toBeTypeOf('function');
      expect(bullet.color).toBe(0xffee88);
    }
  });
});

describe('GymFodderEnemies — minefield coverage (AH-0MXCCKHYY004C4PR)', () => {
  let booted: BootedGame | null = null;

  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    resetConfigStore();
    seedConfigStore(
      Object.values(DEFAULT_ENEMY_CONFIGS).map((config) =>
        config.key === 'diver'
          ? {
              ...config,
              weaponId: 'minefield',
              fireInterval: 1,
              burstCount: 3,
              shotProbability: 1,
              bulletColor: 0xff5544,
              bulletSize: 5,
            }
          : config,
      ),
    );
  });

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    localStorage.clear();
    document.getElementById('enemy-gym-panel')?.remove();
  });

  it('routes the shipped Diver minefield through the shared dispatcher and lifecycle', async () => {
    class MinefieldDiverGym extends GymFodderEnemies {
      override init(): void {
        super.init({ enemyKey: 'diver' });
      }
    }
    Object.defineProperty(MinefieldDiverGym, 'name', {
      value: 'MinefieldDiverGym',
    });
    booted = await bootScene([
      MinefieldDiverGym as unknown as typeof Phaser.Scene,
    ]);
    const scene = booted.scene as unknown as GymFodderEnemies;
    // Complete the wormhole entry so the spawn gate lets the Diver fire.
    scene.finishSpawnAnimations();
    const diver = scene.formationEntities[0] as unknown as Diver;
    diver.shootEnabled = true;

    expect(enemyFireMethod('diver')).toBe('tryFireMinefield');
    const NOW = 1_000_000;
    expect(fireForEnemy(diver, 'diver', NOW)).toHaveLength(0);
    const mines = fireForEnemy<
      FormationSceneBullet & {
        behaviour?: import('../core/bulletBehaviour').BulletBehaviourHandle;
        color?: number;
      }
    >(diver, 'diver', NOW + 600);

    expect(mines).toHaveLength(3);
    for (const mine of mines) {
      expect(mine.behaviour?.kind).toBe('mine');
      expect(mine.behaviour?.armed).toBe(false);
      expect(mine.behaviour?.armDelayMs).toBeGreaterThanOrEqual(500);
    }
  });
});

describe('GymFodderEnemies — seeker missile coverage (AH-0MXCCKIO3004O9HA)', () => {
  let booted: BootedGame | null = null;

  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    resetConfigStore();
    seedConfigStore(
      Object.values(DEFAULT_ENEMY_CONFIGS).map((config) =>
        config.key === 'raider'
          ? {
              ...config,
              weaponId: 'seeker',
              fireInterval: 1,
              shotProbability: 1,
              bulletSpeed: 150,
              bulletColor: 0xffb347,
              bulletSize: 5,
            }
          : config,
      ),
    );
  });

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    localStorage.clear();
    document.getElementById('enemy-gym-panel')?.remove();
  });

  it('routes the shipped Raider seeker through the shared dispatcher and lifecycle', async () => {
    class SeekerRaiderGym extends GymFodderEnemies {
      override init(): void {
        super.init({ enemyKey: 'raider' });
      }
    }
    Object.defineProperty(SeekerRaiderGym, 'name', {
      value: 'SeekerRaiderGym',
    });
    booted = await bootScene([
      SeekerRaiderGym as unknown as typeof Phaser.Scene,
    ]);
    const scene = booted.scene as unknown as GymFodderEnemies;
    scene.finishSpawnAnimations();
    const raider = scene.formationEntities[0] as unknown as Raider;
    raider.shootEnabled = true;
    raider.setAimTarget(300, 300);
    raider.applyFormationPosition(0, 0, 0.1, 0, 0);
    expect(raider.mode).toBe('attack');

    expect(enemyFireMethod('raider')).toBe('tryFireSeeker');
    const NOW = 1_000_000;
    expect(fireForEnemy(raider, 'raider', NOW)).toHaveLength(0);
    const missiles = fireForEnemy<
      FormationSceneBullet & {
        behaviour?: import('../core/bulletBehaviour').BulletBehaviourHandle;
        color?: number;
        vx: number;
        vy: number;
      }
    >(raider, 'raider', NOW + 600);

    expect(missiles).toHaveLength(1);
    const missile = missiles[0];
    expect(missile.behaviour?.kind).toBe('homing');
    expect(missile.behaviour?.turnRate).toBeGreaterThan(0);

    // The gym's shared lifecycle steers it toward the live player target.
    raider.shootEnabled = false;
    const player = scene.getPlayer()!;
    missile.graphics.setPosition(player.x + 120, player.y);
    missile.vx = 150;
    missile.vy = 0;
    missile.behaviour!.heading = 0;
    (scene as unknown as { bullets: FormationSceneBullet[] }).bullets.push(
      missile,
    );
    scene.tick(0.1);
    expect(Math.abs(missile.vy)).toBeGreaterThan(0);
  });
});

describe('GymFodderEnemies — laser beam coverage (AH-0MXCCKJD8007AVNT)', () => {
  let booted: BootedGame | null = null;

  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    resetConfigStore();
    seedConfigStore(
      Object.values(DEFAULT_ENEMY_CONFIGS).map((config) =>
        config.key === 'phaser'
          ? {
              ...config,
              weaponId: 'laser',
              fireInterval: 1,
              shotProbability: 1,
              bulletColor: 0x9b5cff,
              bulletSize: 5,
            }
          : config,
      ),
    );
  });

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    localStorage.clear();
    document.getElementById('enemy-gym-panel')?.remove();
  });

  it('routes the shipped Phaser laser through the shared dispatcher, hazard lifecycle and collision pass', async () => {
    class LaserPhaserGym extends GymFodderEnemies {
      override init(): void {
        super.init({ enemyKey: 'phaser' });
      }
    }
    Object.defineProperty(LaserPhaserGym, 'name', {
      value: 'LaserPhaserGym',
    });
    booted = await bootScene([
      LaserPhaserGym as unknown as typeof Phaser.Scene,
    ]);
    const scene = booted.scene as unknown as GymFodderEnemies;
    scene.finishSpawnAnimations();
    const phaser = scene.formationEntities[0] as unknown as PhaserEntity;
    const player = scene.getPlayer()!;
    phaser.shootEnabled = true;
    phaser.setAimTarget(player.x, player.y);

    expect(enemyFireMethod('phaser')).toBe('tryFireLaser');
    const NOW = 1_000_000;
    const lasers = fireForEnemy<
      FormationSceneBullet & {
        beamHazard?: {
          originX: number;
          originY: number;
          endX: number;
          endY: number;
          angle: number;
          live: boolean;
          expired: boolean;
          hitConsumed: boolean;
        };
      }
    >(phaser, 'phaser', NOW);

    expect(lasers).toHaveLength(1);
    const laser = lasers[0];
    const hazard = laser.beamHazard!;
    expect(hazard).toBeDefined();
    expect(hazard.originX).toBeCloseTo(phaser.x, 3);
    expect(hazard.originY).toBeCloseTo(phaser.y, 3);
    const fixedEndX = hazard.endX;
    const fixedEndY = hazard.endY;

    // The gym's shared lifecycle steps the same hazard clock to live.
    phaser.shootEnabled = false;
    (scene as unknown as { bullets: FormationSceneBullet[] }).bullets.push(
      laser,
    );
    const hitsOf = (): number =>
      (scene as unknown as { playerHitCount: number }).playerHitCount;
    const hitsBefore = hitsOf();
    scene.tick(LASER_TELL_MS / 1000 - 0.1);
    expect(hazard.live).toBe(false);
    expect(hitsOf()).toBe(hitsBefore);
    // The source tracks the orbiting Phaser while the destination stays fixed.
    expect(hazard.originX).toBeCloseTo(phaser.x, 3);
    expect(hazard.originY).toBeCloseTo(phaser.y, 3);
    expect(hazard.endX).toBe(fixedEndX);
    expect(hazard.endY).toBe(fixedEndY);

    scene.tick(0.15);
    expect(hazard.live).toBe(true);
    // The beam is live, but the shared 0.4 s contact dwell has only just begun.
    expect(hazard.hitConsumed).toBe(false);
    expect(hitsOf()).toBe(hitsBefore);

    // Stand on the live tracked segment for the shared collision pass. The
    // free-path Phaser orbits much faster than the old slow ring (its
    // circular-orbit path adds 160 px/s of tangential motion), so re-place
    // the ship on the current segment each frame to keep it inside the 16 px
    // corridor while the dwell accumulates.
    const laneT = 0.45;
    const placeOnLane = (): void => {
      const px = hazard.originX + (hazard.endX - hazard.originX) * laneT;
      const py = hazard.originY + (hazard.endY - hazard.originY) * laneT;
      player.setPosition(px, py);
      const state = player.getMovementState();
      (player as unknown as { _movementState: typeof state })._movementState = {
        ...state,
        x: px,
        y: py,
        vx: 0,
        vy: 0,
      };
    };
    placeOnLane();
    scene.tick(0.05);
    expect(hazard.hitConsumed).toBe(false);
    // Holding the ship on the lane for the full dwell lands one hit.
    for (let frame = 0; frame < 10 && !hazard.hitConsumed; frame += 1) {
      placeOnLane();
      scene.tick(0.05);
    }
    expect(hazard.hitConsumed).toBe(true);
    expect(hitsOf()).toBe(hitsBefore + 1);

    scene.tick(0.1);
    expect(hitsOf()).toBe(hitsBefore + 1);

    scene.tick(0.4);
    expect(hazard.expired).toBe(true);
    const liveBullets = (scene as unknown as { bullets: FormationSceneBullet[] })
      .bullets;
    expect(liveBullets).not.toContain(laser);
  });
});

describe('GymFodderEnemies — existing-weapon variety pass (AH-0MXCCKK16008EMUC)', () => {
  let booted: BootedGame | null = null;
  const NOW = 1_000_000;

  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    resetConfigStore();
    seedConfigStore(
      Object.values(DEFAULT_ENEMY_CONFIGS).map((config) =>
        config.key === 'swarm'
          ? {
              ...config,
              fireInterval: 1500,
              burstCount: 3,
              shotProbability: 1,
            }
          : config,
      ),
    );
  });

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    localStorage.clear();
    document.getElementById('enemy-gym-panel')?.remove();
  });

  async function bootGymFor(enemyKey: string): Promise<GymFodderEnemies> {
    class VarietyGym extends GymFodderEnemies {
      override init(): void {
        super.init({ enemyKey });
      }
    }
    Object.defineProperty(VarietyGym, 'name', {
      value: `VarietyGym_${enemyKey.replace(/[^a-z]/g, '')}`,
    });
    booted = await bootScene([VarietyGym as unknown as typeof Phaser.Scene]);
    const scene = booted.scene as unknown as GymFodderEnemies;
    scene.finishSpawnAnimations();
    return scene;
  }

  it('exercises the Scout accelerating shot, Tank spiral and Swarm stagger through the gym fire seam', async () => {
    // Scout accelerating pellet through the shared dispatcher + lifecycle.
    const scoutScene = await bootGymFor('scout');
    const scout = scoutScene.formationEntities[0] as unknown as Scout;
    scout.shootEnabled = true;
    const player = scoutScene.getPlayer()!;
    scout.setAimTarget(player.x, player.y);
    expect(fireForEnemy(scout, 'scout', NOW)).toHaveLength(0);
    const [pellet] = fireForEnemy<
      FormationSceneBullet & {
        movement?: { componentId: string; state: Record<string, unknown> };
      }
    >(scout, 'scout', NOW + 600);
    expect(pellet.movement?.componentId).toBe(BULLET_ACCELERATE_ID);
    const launchSpeed = pellet.movement?.state['speed'] as number;
    (scoutScene as unknown as { bullets: FormationSceneBullet[] }).bullets.push(
      pellet,
    );
    scoutScene.tick(0.25);
    expect(pellet.movement?.state['speed'] as number).toBeGreaterThan(
      launchSpeed,
    );
    (booted as BootedGame | null)?.game.destroy(true);
    booted = null;

    // Tank spiral ring through the shared dispatcher.
    const tankScene = await bootGymFor('tank');
    const tank = tankScene.formationEntities[0] as unknown as {
      shootEnabled: boolean;
      tryFireRadialBurst(now: number): FormationSceneBullet[];
    };
    tank.shootEnabled = true;
    const firstRing = fireForEnemy<FormationSceneBullet & { vx: number; vy: number }>(
      tank,
      'tank',
      NOW,
    );
    const secondRing = fireForEnemy<FormationSceneBullet & { vx: number; vy: number }>(
      tank,
      'tank',
      NOW + 2437.5,
    );
    const ringSize = DEFAULT_ENEMY_CONFIGS.tank.burstCount;
    expect(firstRing).toHaveLength(ringSize);
    expect(secondRing).toHaveLength(ringSize);
    expect(Math.atan2(secondRing[0].vy, secondRing[0].vx)).toBeCloseTo(
      RADIAL_RING_ROTATION_STEP_RAD,
      6,
    );
    (booted as BootedGame | null)?.game.destroy(true);
    booted = null;

    // Swarm staggered coordinated burst through the shared dispatcher.
    const swarmScene = await bootGymFor('swarm');
    const swarm = swarmScene.formationEntities[0] as unknown as {
      shootEnabled: boolean;
      setAimTarget(x: number, y: number): void;
    };
    swarm.shootEnabled = true;
    const swarmPlayer = swarmScene.getPlayer()!;
    swarm.setAimTarget(swarmPlayer.x, swarmPlayer.y);
    const fleck1 = fireForEnemy<
      FormationSceneBullet & { vx: number; vy: number }
    >(swarm, 'swarm', NOW);
    const fleck2 = fireForEnemy<
      FormationSceneBullet & { vx: number; vy: number }
    >(swarm, 'swarm', NOW + COORDINATED_STAGGER_MS);
    const fleck3 = fireForEnemy<
      FormationSceneBullet & { vx: number; vy: number }
    >(swarm, 'swarm', NOW + 2 * COORDINATED_STAGGER_MS);
    expect([fleck1.length, fleck2.length, fleck3.length]).toEqual([1, 1, 1]);
    expect(Math.atan2(fleck1[0].vy, fleck1[0].vx)).not.toBeCloseTo(
      Math.atan2(fleck3[0].vy, fleck3[0].vx),
      6,
    );
    (swarmScene as unknown as { bullets: FormationSceneBullet[] }).bullets.push(
      fleck1[0],
    );
    swarmScene.tick(0.05);
    expect(swarmScene.activeBullets).toContain(fleck1[0]);
  });
});

describe('GymFodderEnemies — restart/teardown parity (AH-0MUII3FYN0072QRT, gap 10)', () => {
  let booted: BootedGame | null = null;

  beforeEach(() => {
    document.body.innerHTML = '<div id="game-container"></div>';
  });

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    document.body.innerHTML = '';
  });

  it('AC1 — a real scene.start restart of the same instance clears every applied effect', async () => {
    booted = await bootScene([GymFodderEnemies]);
    const manager = booted.game.scene;
    const scene = booted.scene as GymFodderEnemies;
    const registry = scene.getEffectsRegistry();

    registry.applyCollect('magnet', true);
    registry.applyCollect('shield', true);
    registry.applyWeapon('dual', true);
    expect(registry.magnetStacks()).toBe(1);
    expect(registry.isShielded).toBe(true);
    expect(registry.activeWeapons()).toHaveLength(1);

    // The exact gym-index restart vector: scene.start on the same key
    // stops and restarts the SAME registered instance.
    manager.start('GymFodderEnemies', { enemyKey: 'scout' });

    const restarted = manager.getScene('GymFodderEnemies') as GymFodderEnemies;
    expect(restarted).toBe(scene);
    expect(restarted.getEffectsRegistry()).toBe(registry);
    expect(registry.activeEffects()).toHaveLength(0);
    expect(registry.activeWeapons()).toHaveLength(0);
    expect(registry.magnetStacks()).toBe(0);
    expect(registry.isShielded).toBe(false);
    expect(() => restarted.tick(0.016)).not.toThrow();
  });
});

describe('normaliseSpawnRanges (AH-0MUKCLXLW0032R67, AC3c/AC3d)', () => {
  it('clamps out-of-bounds bounds to the canvas', () => {
    const config = normaliseSpawnRanges({
      ...DEFAULT_ENEMY_CONFIGS.scout,
      startXMin: -50,
      startXMax: 99999,
      startYMin: -10,
      startYMax: 99999,
    });
    expect(config.startXMin).toBe(0);
    expect(config.startXMax).toBe(GAME_WIDTH);
    expect(config.startYMin).toBe(0);
    expect(config.startYMax).toBe(GAME_HEIGHT);
  });

  it('reorders a reversed range so min <= max', () => {
    const config = normaliseSpawnRanges({
      ...DEFAULT_ENEMY_CONFIGS.scout,
      startXMin: 700,
      startXMax: 200,
      startYMin: 400,
      startYMax: 100,
    });
    expect(config).toMatchObject({ startXMin: 200, startXMax: 700, startYMin: 100, startYMax: 400 });
  });

  it('falls back to the scalar start when a bound is absent or NaN', () => {
    const config = normaliseSpawnRanges({
      ...DEFAULT_ENEMY_CONFIGS.scout,
      startX: 123,
      startXMin: undefined,
      startXMax: Number.NaN,
      startY: 234,
      startYMin: undefined,
      startYMax: undefined,
    });
    expect(config).toMatchObject({ startXMin: 123, startXMax: 123, startYMin: 234, startYMax: 234 });
  });
});

describe('GymFodderEnemies — wormhole spawn animation parity (AH-0MURBER4L00821RR AC5)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    localStorage.clear();
  });

  async function bootGym(): Promise<GymFodderEnemies> {
    class Wrapper extends GymFodderEnemies {
      override init(_data?: { enemyKey?: string }): void {
        super.init({ enemyKey: 'scout' });
      }
    }
    Object.defineProperty(Wrapper, 'name', { value: 'Wrapper_scout_gym_spawn_test' });
    booted = await bootScene([Wrapper as unknown as typeof Phaser.Scene]);
    return booted.scene as unknown as GymFodderEnemies;
  }

  it('AC5 — opens the fresh portal at the formation base through the shared placement helper (gym parity, AH-0MV8BR9Y70079TKC)', async () => {
    const PORTAL_BASE_X = 240;
    const PORTAL_BASE_Y = 120;
    class PinnedBaseWrapper extends GymFodderEnemies {
      override init(_data?: { enemyKey?: string }): void {
        super.init({ enemyKey: 'scout' });
      }
      // Pin the base so the assertion cannot race the per-frame drift that
      // starts as soon as the scene boots.
      protected override _resolveFormationBase(): void {
        super._resolveFormationBase();
        this.formationBaseX = PORTAL_BASE_X;
        this.formationBaseY = PORTAL_BASE_Y;
      }
    }
    Object.defineProperty(PinnedBaseWrapper, 'name', {
      value: 'Wrapper_scout_gym_portal_test',
    });
    booted = await bootScene([PinnedBaseWrapper as unknown as typeof Phaser.Scene]);
    const scene = booted.scene as unknown as GymFodderEnemies;

    // With no player ship the shared `placeWavePortal` returns the anchor
    // unchanged, so the wormhole sits exactly on the formation base — the
    // same code path `PlayScene` uses, keeping gym behaviour unchanged.
    const handle = (
      scene as unknown as {
        _wormhole: { handle: { container: Phaser.GameObjects.Container } | null };
      }
    )._wormhole.handle;
    expect(handle).not.toBeNull();
    expect(handle!.container.x).toBe(PORTAL_BASE_X);
    expect(handle!.container.y).toBe(PORTAL_BASE_Y);
    expect(scene.isWormholeOpen()).toBe(true);
  });

  /** True when the spawn state records a transit (dest differs from origin). */
  function stateIsMover(state: SpawnState | null): boolean {
    return (
      !!state && (state.originX !== state.destX || state.originY !== state.destY)
    );
  }
  it('spawns enemies at 1 pixel, marked spawning, and grows them to full size', async () => {
    const scene = await bootGym();
    const entities = scene.formationEntities.filter(
      (e) => (e as unknown as { alive: boolean }).alive,
    );
    expect(entities.length).toBeGreaterThan(0);

    // Freshly booted: every entity is spawning at 1 px.
    for (const entity of entities) {
      const e = entity as unknown as { scaleX: number; isSpawning: boolean };
      expect(e.isSpawning).toBe(true);
      expect(e.scaleX).toBeCloseTo(0.01, 5);
    }

    // The scene test seam completes the sequence deterministically.
    scene.finishSpawnAnimations();
    for (const entity of entities) {
      const e = entity as unknown as { scaleX: number; isSpawning: boolean };
      expect(e.isSpawning).toBe(false);
      expect(e.scaleX).toBeCloseTo(1, 5);
    }
  });

  it('protects spawning enemies from player bullets', async () => {
    const scene = await bootGym();
    const victim = scene.formationEntities.find(
      (e) => (e as unknown as { alive: boolean }).alive,
    )! as unknown as { alive: boolean; x: number; y: number; isSpawning: boolean };
    const before = scene.aliveCount;

    scene.spawnPlayerBullet(victim.x, victim.y, 0, 0);
    scene.tick(0.016);

    expect(victim.isSpawning).toBe(true);
    expect(victim.alive).toBe(true);
    expect(scene.aliveCount).toBe(before);
  });

  it('a wipe→respawn while the wormhole is live re-opens one for the fresh formation (AH-0MV9KHLV8006GMX6)', async () => {
    const scene = await bootGym();
    // The initial formation enters through a live wormhole.
    expect(scene.isWormholeOpen()).toBe(true);

    // Wipe the formation mid-spawn (still growing) — the wipe→respawn
    // countdown begins on the next tick.
    for (const e of scene.formationEntities) e.destroySelf();
    scene.tick(0.016);
    expect(scene.isRespawnCountdownActive()).toBe(true);

    // Fast-forward past the 3 s countdown: the respawned formation must enter
    // through a fresh wormhole (single-live controller re-opens it) with
    // every entity growing from 1 px — parity with PlayScene.spawnWave().
    scene.tick(1.0);
    scene.tick(1.0);
    scene.tick(1.0);
    expect(scene.isRespawnCountdownActive()).toBe(false);
    expect(scene.isWormholeOpen()).toBe(true);
    for (const entity of scene.formationEntities) {
      const e = entity as unknown as { scaleX: number; isSpawning: boolean };
      expect(e.isSpawning).toBe(true);
      expect(e.scaleX).toBeCloseTo(0.01, 5);
    }
  });

  it('AH-0MV8BSMXC0097KLW — formation enemies begin at the wormhole base and arrive at their slots (game↔gym parity)', async () => {
    const scene = await bootGym();
    const entities = scene.formationEntities.filter(
      (e) => (e as unknown as { alive: boolean }).alive,
    );
    expect(entities.length).toBeGreaterThan(0);

    // Every entity emerges from the formation base, where the wormhole opens
    // (mirrors PlayScene: enemies emerge from the wave wormhole — AC1).
    let movers = 0;
    for (const entity of entities) {
      const state = getSpawnState(entity as unknown as SpawnAnimatable);
      expect(state).not.toBeNull();
      // Emerges from the base (wormhole): within a band of the live base far
      // inside the nearest slot (the base drifts a few px during boot).
      expect(
        Math.abs(
          (entity as unknown as { x: number }).x - scene.formationX,
        ),
      ).toBeLessThan(10);
      expect(
        Math.abs(
          (entity as unknown as { y: number }).y - scene.formationY,
        ),
      ).toBeLessThan(10);
      if (stateIsMover(getSpawnState(entity as unknown as SpawnAnimatable))) {
        movers += 1;
      }
    }
    expect(movers).toBeGreaterThan(0);

    // Partway through the grow phase every entity is still spawning and the
    // movers have begun to travel away from the base.
    const origins = entities.map((e) => ({
      x: (e as unknown as { x: number }).x,
      y: (e as unknown as { y: number }).y,
    }));
    scene.tick(1.2);
    entities.forEach((entity, i) => {
      expect(
        getSpawnState(entity as unknown as SpawnAnimatable),
        'still in transit',
      ).not.toBeNull();
      if (
        stateIsMover(getSpawnState(entity as unknown as SpawnAnimatable))
      ) {
        expect(
          Math.abs((entity as unknown as { x: number }).x - origins[i].x) +
            Math.abs((entity as unknown as { y: number }).y - origins[i].y),
        ).toBeGreaterThan(1);
      }
    });

    // Completing the spawn animation lands every entity on its configured
    // slot plus its live movement-path displacement. The Scout is a free-path
    // archetype (AH-0MYAIN24X003UT2E): its anchor is the spawn portal base
    // captured above, not the drifting live formation base.
    scene.finishSpawnAnimations();
    scene.tick(0.016);
    const cfg = DEFAULT_ENEMY_CONFIGS.scout;
    const spawnBase = origins[0]!;
    for (const entity of entities) {
      const { row, col } = (entity as unknown as {
        offset: { row: number; col: number };
      }).offset;
      const run = (entity as unknown as {
        movementPathRun?: MovementPathRun;
      }).movementPathRun;
      const pathX = run ? run.x - run.initialX : 0;
      const pathY = run ? run.y - run.initialY : 0;
      expect(
        Math.abs(
          (entity as unknown as { x: number }).x -
            pathX -
            (spawnBase.x + col * cfg.spacingX),
        ),
      ).toBeLessThanOrEqual(3);
      expect(
        Math.abs(
          (entity as unknown as { y: number }).y -
            pathY -
            (spawnBase.y + row * cfg.spacingY),
        ),
      ).toBeLessThanOrEqual(3);
      expect((entity as unknown as { isSpawning: boolean }).isSpawning).toBe(
        false,
      );
    }
  });

  it('AH-0MV8BSMXC0097KLW — gym spawn protection holds while enemies are in transit (parity)', async () => {
    const scene = await bootGym();
    const victim = scene.formationEntities.find((entity) => {
      if (!(entity as unknown as { alive: boolean }).alive) return false;
      const state = getSpawnState(entity as unknown as SpawnAnimatable);
      return (
        !!state &&
        (state.originX !== state.destX || state.originY !== state.destY)
      );
    })! as unknown as {
      alive: boolean;
      x: number;
      y: number;
      isSpawning: boolean;
      shootEnabled: boolean;
    };
    expect(victim).toBeDefined();
    const aliveBefore = scene.aliveCount;

    // Advance into the transit window (still protected, still mid-flight).
    scene.tick(1.2);
    expect(victim.isSpawning).toBe(true);
    const state = getSpawnState(victim as unknown as SpawnAnimatable);
    expect(state).not.toBeNull();
    expect(
      Math.abs(victim.x - state!.originX) + Math.abs(victim.y - state!.originY),
    ).toBeGreaterThan(1);

    // Player bullets pass through a transiting enemy.
    scene.spawnPlayerBullet(victim.x, victim.y, 0, 0);
    scene.tick(0.016);
    expect(victim.alive).toBe(true);
    expect(scene.aliveCount).toBe(aliveBefore);

    // A transiting enemy cannot shoot.
    victim.shootEnabled = true;
    scene.tick(0.1);
    expect(scene.activeBullets).toHaveLength(0);

    // Once transit completes the entity becomes vulnerable, as in the game.
    scene.finishSpawnAnimations();
    scene.tick(0.001); // settle the slot/wiggle position before aiming
    // A shield-eligible archetype (scout, forceFieldStartLevel 3) spawned by
    // the formation gym carries its direct start-hit field
    // (AH-0MVM8GXEF009883O), so drain it before asserting the kill.
    const victimFieldHits = (victim as unknown as { forceFieldHits?: number })
      .forceFieldHits ?? 0;
    for (let i = 0; i <= victimFieldHits; i++) {
      scene.spawnPlayerBullet(victim.x, victim.y, 0, 0);
    }
    scene.tick(0.016);
    expect(victim.alive).toBe(false);
  });
});

// ── Force-field editor controls (AH-0MVM8GXEF009883O, AC4) ──────────

/**
 * The formation gym has **no campaign context**, so its force-field controls
 * set the spawned field hits DIRECTLY from `forceFieldStartHits` instead of
 * evaluating the level curve (`enemyForceFieldHits`) — the documented
 * divergence the work item and the gym panel copy record (and which the
 * shipped campaign never uses; the game and level gym always resolve the
 * curve).
 */
describe('GymFodderEnemies — force-field editor controls (AH-0MVM8GXEF009883O)', () => {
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
    document.getElementById('enemy-gym-panel')?.remove();
    document.getElementById('gym-config-panel')?.remove();
  });

  async function bootTank(): Promise<GymFodderEnemies> {
    class Wrapper extends GymFodderEnemies {
      override init(_data?: { enemyKey?: string }): void {
        super.init({ enemyKey: 'tank' });
      }
    }
    Object.defineProperty(Wrapper, 'name', { value: 'Wrapper_ff_tank' });
    booted = await bootScene([Wrapper as unknown as typeof Phaser.Scene]);
    return booted.scene as unknown as GymFodderEnemies;
  }

  /** The live formation entities' force-field surface. */
  function shieldOf(entity: unknown): { forceFieldHits: number; hasForceField: boolean } {
    return entity as unknown as { forceFieldHits: number; hasForceField: boolean };
  }

  it('gains force-field sliders and the documented divergence copy in the panel', async () => {
    await bootTank();
    const panel = document.getElementById('enemy-gym-panel')!;

    const startLevel = panel.querySelector<HTMLInputElement>(
      'input[data-config="forceFieldStartLevel"]',
    );
    const startHits = panel.querySelector<HTMLInputElement>(
      'input[data-config="forceFieldStartHits"]',
    );
    const maxHits = panel.querySelector<HTMLInputElement>(
      'input[data-config="forceFieldMaxHits"]',
    );
    expect(startLevel, 'forceFieldStartLevel slider missing').not.toBeNull();
    expect(startHits, 'forceFieldStartHits slider missing').not.toBeNull();
    expect(maxHits, 'forceFieldMaxHits slider missing').not.toBeNull();

    // The divergence is documented in the gym panel copy.
    const note = panel.querySelector<HTMLElement>('#enemy-gym-force-field-note');
    expect(note, 'force-field divergence copy missing').not.toBeNull();
    expect(note!.textContent!.toLowerCase()).toContain('direct');
    expect(note!.textContent!.toLowerCase()).toContain('curve');
  });

  it('spawns a field with the chosen hit count directly (bypassing the level curve)', async () => {
    const scene = await bootTank();

    // A formation-gym Tank has no campaign level; setting the start-hits
    // slider to 3 forces a 3-hit field on, even though a level-1 campaign
    // resolution would be 0.
    const slider = document.querySelector<HTMLInputElement>(
      'input[data-config="forceFieldStartHits"]',
    )!;
    slider.value = '3';
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    expect(scene.currentConfig.forceFieldStartHits).toBe(3);

    (document.getElementById('enemy-gym-respawn') as HTMLButtonElement).click();

    const entities = scene.formationEntities;
    expect(entities.length).toBeGreaterThan(0);
    for (const entity of entities) {
      expect(shieldOf(entity).forceFieldHits).toBe(3);
      expect(shieldOf(entity).hasForceField).toBe(true);
    }
  });

  it('returns to unshielded when the direct hits slider is 0', async () => {
    const scene = await bootTank();
    const slider = document.querySelector<HTMLInputElement>(
      'input[data-config="forceFieldStartHits"]',
    )!;
    slider.value = '0';
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    (document.getElementById('enemy-gym-respawn') as HTMLButtonElement).click();

    for (const entity of scene.formationEntities) {
      expect(shieldOf(entity).forceFieldHits).toBe(0);
      expect(shieldOf(entity).hasForceField).toBe(false);
    }
  });
});

describe('GymFodderEnemies — capture setup enemy selection (AH-0MVNW8VNN004FFK1)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    document.getElementById('enemy-gym-panel')?.remove();
  });

  it('selects the roster from a setup `enemy` key (director launch)', () => {
    return (async () => {
      booted = await bootScene([GymFodderEnemies]);
      const manager = booted.game.scene;
      // The director forwards the normalised setup as scene-start data, which
      // names the formation enemy `enemy` (not the legacy `enemyKey`).
      expect(() =>
        manager.start('GymFodderEnemies', { enemy: 'tank' }),
      ).not.toThrow();
      const scene = manager.getScene('GymFodderEnemies') as GymFodderEnemies;
      expect(scene.activeEnemyKey).toBe('tank');
    })();
  });
});

// ── Wrap-aware behaviour hosted by the fodder gym (AH-0MVKXBXQX003S7K5) ─

/**
 * The fodder gym hosts wrap-aware archetypes (the Scout and every aimed
 * archetype sharing its fire seam) and the classic non-aware exclusions. The
 * shared seams are exercised through this gym's own `tick` and fire
 * dispatcher (parent AH-0MV9G3DZ9003P7P8; AC2/AC3 of the parity test item).
 */
describe('GymFodderEnemies — wrap behaviour it hosts (AH-0MVKXBXQX003S7K5)', () => {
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
    document.getElementById('enemy-gym-panel')?.remove();
  });

  async function bootWithKey(enemyKey?: string): Promise<GymFodderEnemies> {
    const key = enemyKey ?? GYM_FODDER_ENEMIES_DEFAULT_KEY;
    class Wrapper extends GymFodderEnemies {
      override init(_data?: { enemyKey?: string }): void {
        super.init({ enemyKey: key });
      }
    }
    Object.defineProperty(Wrapper, 'name', { value: `Wrapper_${key}` });
    booted = await bootScene([Wrapper as unknown as typeof Phaser.Scene]);
    return booted.scene as unknown as GymFodderEnemies;
  }

  /** Pins the gym player at (x, y) without the next `physicsTick` snapping it back. */
  function placePlayer(player: Player, x: number, y: number): void {
    player.setPosition(x, y);
    const state = player.getMovementState();
    (
      player as unknown as {
        _movementState: ReturnType<Player['getMovementState']>;
      }
    )._movementState = { ...state, x, y, vx: 0, vy: 0 };
  }

  it('fires a wrap-aware aimed shot across the seam at the live player', async () => {
    const scene = await bootWithKey('scout');
    // Freshly booted entities are still in the wormhole spawn animation, and a
    // spawning enemy cannot fire (`fireForEnemy` returns no bullets). Complete
    // the sequence deterministically before aiming.
    scene.finishSpawnAnimations();
    const scout = scene.formationEntities[0] as unknown as Scout;
    expect(scout.wrapAware).toBe(true);

    // Place the live player on the far side of the horizontal seam so the
    // wrap-around route to the ship is shorter than the direct line.
    const player = scene.getPlayer()!;
    const targetX = scout.x < GAME_WIDTH / 2 ? GAME_WIDTH - 60 : 60;
    placePlayer(player, targetX, scout.y);

    // The scene pushes the live player into the aimed enemy before fire.
    // (Shooting is off, so this tick only pushes the aim; it cannot fire.)
    scene.tick(0);
    expect(scout.aimTarget.x).toBeCloseTo(targetX, 5);
    expect(scout.aimTarget.y).toBeCloseTo(scout.y, 5);

    // Fire through the shared dispatcher with a controlled clock. The seeded
    // Scout's clock is the Phaser scene clock (epoch-based), so reset its fire
    // state first — the disabled→enabled hop clears a boot-time tell — then
    // drive a fresh tell (first call) → shot (second call) with a synthetic
    // clock above the 1.2 s interval.
    scout.shootEnabled = false;
    scene.tick(0);
    scout.shootEnabled = true;
    fireForEnemy(scout, 'scout', 10_000);
    const [bullet] = fireForEnemy<{ vx: number; vy: number }>(
      scout,
      'scout',
      11_000,
    );
    expect(bullet).toBeDefined();

    // The direct line points toward the player; the seam route is the
    // opposite way — assert the launch takes the shorter wrapped route.
    const directDx = targetX - scout.x;
    expect(Math.abs(directDx)).toBeGreaterThan(GAME_WIDTH / 2);
    expect(Math.sign(bullet.vx)).toBe(-Math.sign(directDx));
    expect(Math.abs(bullet.vx)).toBeCloseTo(
      DEFAULT_ENEMY_CONFIGS.scout.bulletSpeed,
      5,
    );
    expect(Math.abs(bullet.vy)).toBeCloseTo(0, 5);
  });

  it('keeps the direct aim for a non-wrap-aware archetype across the same seam', async () => {
    const scene = await bootWithKey('scout');
    const march = createEnemyFromConfig(
      scene,
      { ...loadEnemyConfig('march'), fireInterval: 1, shotProbability: 1 },
      700,
      300,
      { row: 0, col: 0 },
    );
    expect(march.wrapAware).toBe(false);
    march.shootEnabled = true;
    (march as { setAimTarget?(x: number, y: number): void }).setAimTarget?.(
      60,
      300,
    );

    fireForEnemy(march, 'march', 1_000);
    const [bullet] = fireForEnemy<{ vx: number; vy: number }>(
      march,
      'march',
      2_000,
    );
    expect(bullet).toBeDefined();
    // Non-aware: the direct aim toward the player (leftwards) is kept, so the
    // bullet points toward the ship rather than across the seam.
    expect(bullet.vx).toBeLessThan(0);
    expect(bullet.vy).toBeCloseTo(0, 5);
  });

  it('wraps a roster entity whose slot crosses the seam and leaves the classic exclusion in place', async () => {
    const scene = await bootWithKey('scout');

    // A slot 40 columns to the right of the drifting formation base sits far
    // over the right edge — inside, the shared post-motion seam relocates it.
    const COL = 40;
    const aware = new Scout(scene, {
      x: 0,
      y: 100,
      formationOffset: { row: 0, col: COL },
    });
    scene.registerDynamicEntity(aware);
    const exclusion = createEnemyFromConfig(
      scene,
      loadEnemyConfig('march'),
      0,
      100,
      { row: 0, col: COL },
    );
    scene.registerDynamicEntity(exclusion);

    const slotX = scene.formationX + COL * DEFAULT_ENEMY_CONFIGS.scout.spacingX;
    expect(slotX, 'setup gate: the slot is over the seam').toBeGreaterThan(
      GAME_WIDTH,
    );

    scene.tick(0);

    // The wrap-aware body was carried back onto the playfield ...
    expect(aware.x).toBeGreaterThanOrEqual(0);
    expect(aware.x).toBeLessThan(GAME_WIDTH);
    // ... while the classic exclusion keeps its over-edge (bounded) slot.
    expect(exclusion.x).toBeGreaterThan(GAME_WIDTH);
  });
});
