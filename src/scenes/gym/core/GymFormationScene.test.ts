import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as effectsModule from '../../../audio/effects';
import * as explosionModule from '../../../vfx/explosionParticles';
import * as collectAnimationModule from '../../../powerups/collectAnimation';
import Phaser from 'phaser';

import { advanceGame, BootedGame, createReusableBoot } from '../../../test/gameHarness';
import {
  GAME_HEIGHT,
  GAME_WIDTH,
  MINERAL_COLOR,
  MINERAL_DEPOSIT_COLOR,
  MINERAL_DEPOSIT_THRESHOLD,
  MINERAL_DEPOSIT_VALUE,
  MINERAL_DROP_MULTIPLIER,
  MINERAL_REDROP_SCATTER_RADIUS,
  MINERAL_SALVAGE_COLOR,
  POWER_UP_DROP_SIZE,
  SHIP_COLOR,
  TELEPORT_TUNNEL_DURATION_SECONDS,
} from '../../../core/constants';
import {
  PLAYER_BULLET_RADIUS,
  PLAYER_BULLET_SPEED,
  SHIP_SIZE,
} from '../../../core/constants';
import { Player } from '../../../entities/Player';
import { BaseEnemy } from '../../../entities/BaseEnemy';
import { BACK_TO_INDEX_LABEL } from '../../../utils/gymNavigation';
import {
  FormationOffset,
  type FormationReanchorRequest,
} from '../../../utils/formations';
import { FORMATION_GLIDE_SECONDS } from '../../core/formationGlide';
import {
  EnemyFormationConfig,
  FormationSceneBullet,
  FormationSceneEntity,
  GymFormationScene,
  type PowerUpLayerConfig,
} from './GymFormationScene';
import { RoundRobinSpawner, WeightedRandomSpawner } from '../../../powerups/spawner';
import {
  RandomAvoidingPlacement,
  type PowerUpPlacement,
} from '../../../powerups/placement';
import {
  isWeaponDrop,
  WEAPON_DROP_IDS,
  type DropId,
  type PowerUpId,
} from '../../../powerups/types';
import {
  createSeededRng,
  isClearOfBodies,
  stubBody,
} from '../../../test/powerUpTestFixtures';
import { DEFAULT_CONFIG } from '../../../core/config';
import { seedConfigStore } from '../../../core/configStore';
import { PHASE_GHOST_ALPHA } from '../../core/CombatEffectVisuals';

/**
 * One Phaser game shell per file, rebooted into a fresh scene instance per
 * test (AH-0MVF6VZG9000AN6E). Constructing/destroying a `Phaser.Game` per test
 * dominated this suite's boot cost; every `reuse.boot()` still creates new
 * scene instances, so per-test state isolation is unchanged.
 */
const reuse = createReusableBoot();
afterAll(() => reuse.dispose());

// These scene tests drive the fourDirectional control scheme; the app
// default is now Asteroids, so seed the scheme explicitly for the suite.
beforeEach(() => {
  seedConfigStore([], { ...DEFAULT_CONFIG, controlScheme: 'fourDirectional' });
});

/** Minimal entity the base class drives (mirrors the real enemy contract). */
class StubEnemy extends Phaser.GameObjects.Container implements FormationSceneEntity {
  alive = true;
  shootEnabled = false;
  readonly offset: FormationOffset;
  /** Explosion scale recorded on the last `destroySelf()` (timeout tests). */
  lastDestroyScale: number | null = null;
  private readonly _hitRadius: number;

  constructor(
    scene: Phaser.Scene,
    offset: FormationOffset,
    hitRadius = 10,
  ) {
    super(scene, 0, 0);
    this.offset = offset;
    this._hitRadius = hitRadius;
  }

  destroySelf(scale = 1): void {
    this.alive = false;
    this.lastDestroyScale = scale;
  }

  getHitRadius(): number {
    return this._hitRadius;
  }

  applyFormationPosition(
    baseX: number,
    baseY: number,
    _dt: number,
    spacingX: number,
    spacingY: number,
  ): void {
    this.setPosition(
      baseX + this.offset.col * spacingX,
      baseY + this.offset.row * spacingY,
    );
  }
}

/** A bullet the base class advances and expires by lifetime. */
class StubBullet implements FormationSceneBullet {
  readonly graphics: Phaser.GameObjects.Image;
  vx: number;
  vy: number;
  lifetime: number;
  elapsed = 0;

  constructor(scene: Phaser.Scene, vx = 0, vy = 0, lifetime = 3.0) {
    // Bullets are cached-texture sprites (AH-0MW2DAY2L004QSKF).
    this.graphics = scene.add.image(0, 0, '__DEFAULT');
    this.vx = vx;
    this.vy = vy;
    this.lifetime = lifetime;
  }
}

/** Stub that implements the optional live-aim seam and records every push. */
class AimStubEnemy extends StubEnemy {
  aimCalls: Array<{ x: number; y: number }> = [];

  setAimTarget(x: number, y: number): void {
    this.aimCalls.push({ x, y });
  }
}

/**
 * Stub that implements the optional re-anchor seam (mirrors the Diver). A
 * test can post a request, which the scene consumes exactly once on the next
 * `tick()`.
 */
class ReanchorStubEnemy extends StubEnemy {
  private pending: FormationReanchorRequest | null = null;

  requestReanchor(request: FormationReanchorRequest): void {
    this.pending = request;
  }

  consumeFormationReanchor(): FormationReanchorRequest | null {
    const request = this.pending;
    this.pending = null;
    return request;
  }
}

/** Multi-hit stub (mirrors the Harvester) for the shared finalise path (F2). */
class ToughStubEnemy extends StubEnemy {
  private _health: number;
  damageCalls = 0;

  constructor(scene: Phaser.Scene, offset: FormationOffset, hitRadius = 10, health = 3) {
    super(scene, offset, hitRadius);
    this._health = health;
  }

  takeDamage(): number {
    if (!this.alive) return 0;
    this.damageCalls += 1;
    this._health -= 1;
    if (this._health <= 0) {
      this._health = 0;
      this.destroySelf();
    }
    return this._health;
  }

  get health(): number {
    return this._health;
  }
}

const FORMATION_COUNT = 6;
const SPACING_X = 26;
const SPACING_Y = 22;
const DRIFT_SPEED = 40;
const START_X = GAME_WIDTH * 0.25;
const START_Y = GAME_HEIGHT * 0.5;

/** Deterministic V-shaped offsets so geometry assertions stay predictable. */
function vOffsets(count: number): FormationOffset[] {
  const offsets: FormationOffset[] = [];
  let remaining = count;
  let row = 0;
  while (remaining > 0) {
    const rowWidth = Math.min(remaining, row + 1);
    const startCol = -row;
    for (let col = 0; col < rowWidth; col++) {
      offsets.push({ row, col: startCol + col * 2 });
    }
    remaining -= rowWidth;
    row += 1;
  }
  return offsets;
}

/** Builds a config-less scene class (harness instantiates with `new`). */
function makeStubScene(
  collect: (enemy: StubEnemy, now: number) => StubBullet[] = () => [],
  player?: { x: number; y: number },
  collision?: { entityHitRadius?: number; bulletHitRadius?: number },
  entityType: typeof StubEnemy = StubEnemy,
  powerUps?: PowerUpLayerConfig,
  timeoutDuration?: number,
  spacing: { x: number; y: number } = { x: SPACING_X, y: SPACING_Y },
): new () => GymFormationScene<StubEnemy, StubBullet> {
  const config: EnemyFormationConfig<StubEnemy, StubBullet> = {
    sceneKey: player ? 'StubFormationWithPlayer' : 'StubFormation',
    count: FORMATION_COUNT,
    spacingX: spacing.x,
    spacingY: spacing.y,
    driftSpeed: DRIFT_SPEED,
    startX: START_X,
    startY: START_Y,
    statusLabel: 'stubs',
    hintText: 'stub gym — formation demo',
    player,
    entityHitRadius: collision?.entityHitRadius,
    bulletHitRadius: collision?.bulletHitRadius,
    powerUps,
    timeoutDuration,
    buildOffsets: vOffsets,
    createEntity: (scene, x, y, offset) => {
      const hitRadius = collision?.entityHitRadius ?? 10;
      const enemy = new entityType(scene, offset, hitRadius);
      enemy.setPosition(x, y);
      return enemy;
    },
    collectBullets: collect,
  };
  return class StubFormationScene extends GymFormationScene<StubEnemy, StubBullet> {
    constructor() {
      super(config);
    }
  };
}

type BootedScene = GymFormationScene<StubEnemy, StubBullet>;

describe('GymFormationScene — shared gym formation-scene base class', () => {
  let booted: BootedGame | null = null;

  async function bootGym(
    collect: (enemy: StubEnemy, now: number) => StubBullet[] = () => [],
    player?: { x: number; y: number },
  ): Promise<BootedScene> {
    booted = await reuse.boot([makeStubScene(collect, player)]);
    return booted!.scene as BootedScene;
  }

  it('AC1 — spawns the configured formation count and adds every entity to the display list', async () => {
    const scene = await bootGym();

    expect(scene.sys.isActive()).toBe(true);
    expect(scene.formationEntities.length).toBe(FORMATION_COUNT);
    expect(scene.aliveCount).toBe(FORMATION_COUNT);

    // Without add.existing the entities would never render (project
    // convention regression — see GymScout.ts).
    const allOnDisplayList = scene.formationEntities.every((e) =>
      scene.children.list.includes(e),
    );
    expect(allOnDisplayList).toBe(true);
  });

  it('AC1 — positions each entity from the formation base + its own offset', async () => {
    const scene = await bootGym();
    const offsets = vOffsets(FORMATION_COUNT);

    for (const [index, entity] of scene.formationEntities.entries()) {
      const { row, col } = offsets[index];
      expect(entity.x).toBeCloseTo(scene.formationX + col * SPACING_X, 5);
      expect(entity.y).toBeCloseTo(scene.formationY + row * SPACING_Y, 5);
    }
  });

  it('AC1 — shows the EXPLODE/SHOOT buttons, status line, hint, and shared ← INDEX button', async () => {
    const scene = await bootGym();

    const labels = scene.children.list
      .filter((c) => c instanceof Phaser.GameObjects.Text)
      .map((t) => (t as Phaser.GameObjects.Text).text);
    expect(labels).toContain('EXPLODE');
    expect(labels).toContain('SHOOT: OFF');
    expect(labels).toContain(`SCORE: n/a — stubs: ${FORMATION_COUNT}`);
    expect(labels).toContain('stub gym — formation demo');
    expect(labels).toContain(BACK_TO_INDEX_LABEL);
  });

  it('AC — places EXPLODE/SHOOT and the status line in the bottom-right, clear of the bottom-left panels (AH-0MUAYB7O4009LWBF)', async () => {
    const scene = await bootGym();

    const textOf = (label: string) =>
      scene.children.list.find(
        (c): c is Phaser.GameObjects.Text =>
          c instanceof Phaser.GameObjects.Text && c.text === label,
      )!;

    const explode = textOf('EXPLODE');
    const shoot = textOf('SHOOT: OFF');
    const status = scene.children.list.find(
      (c): c is Phaser.GameObjects.Text =>
        c instanceof Phaser.GameObjects.Text && c.text.startsWith('SCORE: n/a'),
    )!;
    const hint = textOf('stub gym — formation demo');

    // In-canvas controls live in the bottom quarter, on the right half of
    // the canvas so they remain interactive alongside the bottom-left
    // anchored editor panels.
    for (const control of [explode, shoot, status]) {
      expect(control.y).toBeGreaterThan(GAME_HEIGHT / 2);
      expect(control.x).toBeGreaterThan(GAME_WIDTH / 2);
    }

    // The status line is right-aligned so it cannot overflow the canvas edge.
    expect(status.originX).toBe(1);

    // The hint line stays centred — horizontally clear of the left-anchored
    // panels and the right-anchored controls.
    expect(hint.originX).toBeCloseTo(0.5, 5);
    expect(hint.x).toBeCloseTo(GAME_WIDTH / 2, 5);
  });

  it('AC1 — formation advances at the configured drift speed', async () => {
    const scene = await bootGym();
    const game = scene.game;
    // Drive 0.35 s of simulated time in fixed 60 Hz steps instead of waiting
    // on wall-clock frames: the drift is time-based, so a slow host (or
    // coverage instrumentation) previously advanced less than the asserted
    // 0.25 s worth and failed spuriously (parent AH-0MVF3BESP005ZDAV).
    game.loop.stop();
    const baseBefore = scene.formationX;

    let simTime = performance.now();
    const stepMs = 1000 / 60;
    for (let i = 0; i < Math.ceil(350 / stepMs); i += 1) {
      simTime += stepMs;
      game.step(simTime, stepMs);
    }

    const baseAfter = scene.formationX;
    expect(baseAfter).toBeGreaterThan(baseBefore);
    expect(baseAfter - baseBefore).toBeGreaterThan(DRIFT_SPEED * 0.25);
  });

  it('AC1 — EXPLODE destroys one random alive entity; no-op once none remain', async () => {
    const scene = await bootGym();
    const explode = scene.children.list.find(
      (c): c is Phaser.GameObjects.Text =>
        c instanceof Phaser.GameObjects.Text && c.text === 'EXPLODE',
    );
    expect(explode).toBeDefined();

    explode!.emit('pointerdown');
    expect(scene.aliveCount).toBe(FORMATION_COUNT - 1);

    for (let remaining = FORMATION_COUNT - 1; remaining > 0; remaining--) {
      explode!.emit('pointerdown');
      expect(scene.aliveCount).toBe(remaining - 1);
    }
    expect(() => explode!.emit('pointerdown')).not.toThrow();
    expect(scene.aliveCount).toBe(0);
  });

  it('AC — entities WITHOUT the destruction-audio hook keep the shared sound exactly once (backward compatible)', async () => {
    const scene = await bootGym();
    const destroySound = vi.spyOn(effectsModule, 'playDestructionSound');
    const diverSound = vi.spyOn(effectsModule, 'playDiverDestructionSound');

    // StubEnemy omits `playDestructionAudio?()` — the base scene must
    // fall back to the shared sound (once per destruction, no change for
    // Scout/Tank/Swarm/Phaser).
    const explode = scene.children.list.find(
      (c): c is Phaser.GameObjects.Text =>
        c instanceof Phaser.GameObjects.Text && c.text === 'EXPLODE',
    );
    explode!.emit('pointerdown');
    expect(scene.aliveCount).toBe(FORMATION_COUNT - 1);
    expect(destroySound).toHaveBeenCalledTimes(1);
    expect(diverSound).not.toHaveBeenCalled();
  });

  it('AC1 — SHOOT toggle propagates to every entity and updates the button label', async () => {
    const scene = await bootGym();
    const shoot = scene.children.list.find(
      (c): c is Phaser.GameObjects.Text =>
        c instanceof Phaser.GameObjects.Text && c.text === 'SHOOT: OFF',
    );
    expect(shoot).toBeDefined();

    shoot!.emit('pointerdown');
    expect(scene.shootingEnabled).toBe(true);
    expect(scene.formationEntities.every((e) => e.shootEnabled)).toBe(true);
    expect(
      scene.children.list.some(
        (c): c is Phaser.GameObjects.Text =>
          c instanceof Phaser.GameObjects.Text && c.text === 'SHOOT: ON',
      ),
    ).toBe(true);

    shoot!.emit('pointerdown');
    expect(scene.shootingEnabled).toBe(false);
    expect(scene.formationEntities.every((e) => !e.shootEnabled)).toBe(true);
  });

  it('AC3 — collects bullets from the fire callback and advances them each frame', async () => {
    const scene = await bootGym((enemy) => [
      new StubBullet(enemy.scene, 0, 60),
    ]);

    await advanceGame(booted!.game, 250);
    expect(scene.activeBullets.length).toBeGreaterThan(0);

    const first = scene.activeBullets[0];
    const xBefore = first.graphics.x;
    const yBefore = first.graphics.y;
    await advanceGame(booted!.game, 150);
    const moved = scene.activeBullets.find((b) => b.graphics === first.graphics);
    // The bullet the base class owns moves downward each frame (vy > 0).
    expect(moved).toBeDefined();
    expect(moved!.graphics.x).toBe(xBefore);
    expect(moved!.graphics.y).toBeGreaterThan(yBefore);
  });

  it('AC2/AC3 — wraps bullets across the screen edges and expires them by lifetime', async () => {
    // Gate firing like the real enemies (interval-based): one fast bullet
    // per 500ms with a very short lifetime (0.1s).
    let lastFire = 0;
    const scene = await bootGym((enemy, now) => {
      if (now - lastFire < 500) return [];
      lastFire = now;
      return [new StubBullet(enemy.scene, 0, 2000, 0.1)]; // fast, short-lived
    });

    await advanceGame(booted!.game, 300);
    // The bullet wraps across the screen edges while alive and is removed
    // only once its lifetime (0.1s) elapses — never by off-screen position.
    expect(scene.activeBullets.length).toBe(0);
  });
});

describe('GymFormationScene — player spawn (core scene AC1)', () => {
  let booted: BootedGame | null = null;

  async function bootGym(
    collect: (enemy: StubEnemy, now: number) => StubBullet[] = () => [],
  ): Promise<BootedScene> {
    booted = await reuse.boot([makeStubScene(collect)]);
    return booted!.scene as BootedScene;
  }

  it('spawns the configured Player entity and adds it to the display list', async () => {
    booted = await reuse.boot([
      makeStubScene(() => [], { x: 200, y: 300 }),
    ]);
    const scene = booted!.scene as BootedScene;

    const player = scene.getPlayer();
    expect(player).toBeInstanceOf(Player);
    expect(player).not.toBeNull();
    // The player is part of the scene (display list) so it renders.
    expect(scene.children.list).toContain(player!);
    expect(player!.x).toBeCloseTo(200, 5);
    expect(player!.y).toBeCloseTo(300, 5);
  });

  it('spawns no player when the config omits `player` (backward compatible)', async () => {
    const scene = await bootGym();
    expect(scene.getPlayer()).toBeNull();
    // Existing formation behaviour is untouched.
    expect(scene.formationEntities.length).toBe(FORMATION_COUNT);
  });

  it('instantiates the player in create() while the formation is also present', async () => {
    booted = await reuse.boot([
      makeStubScene(() => [], { x: 480, y: 480 }),
    ]);
    const scene = booted!.scene as BootedScene;
    expect(scene.getPlayer()).toBeInstanceOf(Player);
    // The formation is unaffected by the player's presence.
    expect(scene.formationEntities.length).toBe(FORMATION_COUNT);
  });
});

describe('GymFormationScene — player keyboard input (core scene AC2)', () => {
  let booted: BootedGame | null = null;

  async function bootWithPlayer(): Promise<BootedScene> {
    booted = await reuse.boot([
      makeStubScene(() => [], { x: 480, y: 270 }),
    ]);
    return booted!.scene as BootedScene;
  }

  it('binds the arrow keys (cursors) to the player', async () => {
    const scene = await bootWithPlayer();
    const player = scene.getPlayer()!;
    const yBefore = player.y;
    const xBefore = player.x;

    // Hold the up arrow key: the scene maps cursors → player thrust.
    scene.getCursors()!.up.isDown = true;
    scene.tick(0.25);

    expect(player.y).toBeLessThan(yBefore); // moved up
    expect(player.x).toBe(xBefore);
    scene.getCursors()!.up.isDown = false;
  });

  it('binds the WASD keys to the player', async () => {
    const scene = await bootWithPlayer();
    const player = scene.getPlayer()!;
    const xBefore = player.x;
    const yBefore = player.y;

    // Hold the D key (WASD → right).
    scene.getWasd()!.D.isDown = true;
    scene.tick(0.25);

    expect(player.x).toBeGreaterThan(xBefore);
    expect(player.y).toBe(yBefore);
    scene.getWasd()!.D.isDown = false;
  });

  it('drives movement in the direction of travel while a key is held', async () => {
    const scene = await bootWithPlayer();
    const player = scene.getPlayer()!;
    const xBefore = player.x;

    scene.getCursors()!.right.isDown = true;
    for (let i = 0; i < 4; i++) scene.tick(0.25);
    expect(player.x - xBefore).toBeGreaterThan(40);
    scene.getCursors()!.right.isDown = false;
  });
});

describe('GymFormationScene — scheme-aware input routing (parent AC1/AC2/AC3)', () => {
  let booted: BootedGame | null = null;

  async function bootWithPlayer(): Promise<BootedScene> {
    booted = await reuse.boot([
      makeStubScene(() => [], { x: 480, y: 270 }),
    ]);
    return booted!.scene as BootedScene;
  }

  /** Re-installs a fresh AsteroidsModel with facing reset to 0. */
  function resetToAsteroids(player: Player): void {
    player.setScheme('fourDirectional');
    player.setScheme('asteroids');
  }

  it('asteroids: Up arrow / W = forward thrust — the ship moves in its facing direction, never upward (regression: asteroids player never receives 4-directional input)', async () => {
    const scene = await bootWithPlayer();
    const player = scene.getPlayer()!;
    player.setScheme('asteroids');
    player.setPosition(480, 270);
    const x0 = player.x;
    const y0 = player.y;

    // Up arrow → forward. Facing starts at 0 (right), so forward thrust
    // moves the ship rightward — never upward (a 4-directional-shape input
    // would be ignored entirely by the AsteroidsModel).
    scene.getCursors()!.up.isDown = true;
    scene.tick(0.25);
    scene.getCursors()!.up.isDown = false;
    expect(player.x).toBeGreaterThan(x0); // forward thrust applied
    expect(player.y).toBeCloseTo(y0, 5); // NOT upward — no 4-directional shape

    // W key → forward as well (WASD path).
    const x1 = player.x;
    scene.getWasd()!.W.isDown = true;
    scene.tick(0.25);
    scene.getWasd()!.W.isDown = false;
    expect(player.x).toBeGreaterThan(x1);
    expect(player.y).toBeCloseTo(y0, 5);
  });

  it('asteroids: A/Left = turnLeft — the ship rotates counter-clockwise', async () => {
    const scene = await bootWithPlayer();
    const player = scene.getPlayer()!;
    player.setScheme('asteroids');
    expect(player.getHeading()).toBe(0);

    // WASD path: A → turnLeft. With the spin-up ramp (12 rad/s² to a 3 rad/s
    // cap) the angular velocity reaches 3 rad/s at t=0.25s, so a 0.25s turn
    // rotates 0.375 rad CCW (wraps to 2π−0.375).
    scene.getWasd()!.A.isDown = true;
    scene.tick(0.25);
    scene.getWasd()!.A.isDown = false;
    expect(player.getHeading()).toBeCloseTo(2 * Math.PI - 0.375, 3);

    // Arrow path: Left → turnLeft as well.
    resetToAsteroids(player);
    scene.getCursors()!.left.isDown = true;
    scene.tick(0.25);
    scene.getCursors()!.left.isDown = false;
    expect(player.getHeading()).toBeCloseTo(2 * Math.PI - 0.375, 3);
  });

  it('asteroids: D/Right = turnRight — the ship rotates clockwise (AH-0MTFORPJ2003RWWQ)', async () => {
    const scene = await bootWithPlayer();
    const player = scene.getPlayer()!;
    player.setScheme('asteroids');
    expect(player.getHeading()).toBe(0);

    // WASD path: D → turnRight (+0.375 rad after the 0.25s ramp).
    scene.getWasd()!.D.isDown = true;
    scene.tick(0.25);
    scene.getWasd()!.D.isDown = false;
    expect(player.getHeading()).toBeCloseTo(0.375, 3);

    // Arrow path: Right → turnRight as well.
    resetToAsteroids(player);
    scene.getCursors()!.right.isDown = true;
    scene.tick(0.25);
    scene.getCursors()!.right.isDown = false;
    expect(player.getHeading()).toBeCloseTo(0.375, 3);
  });

  it('routes input by the player scheme at read time — the same held Up arrow maps differently per scheme (AC2/AC3)', async () => {
    const scene = await bootWithPlayer();
    const player = scene.getPlayer()!;
    player.setPosition(480, 270);

    // Asteroids: Up arrow = forward → thrust in the facing direction (right).
    player.setScheme('asteroids');
    const x0 = player.x;
    scene.getCursors()!.up.isDown = true;
    scene.tick(0.25);
    scene.getCursors()!.up.isDown = false;
    expect(player.x).toBeGreaterThan(x0);
    expect(player.y).toBeCloseTo(270, 5);

    // 4-directional: the same Up arrow moves the ship up (backward compatible).
    player.setScheme('fourDirectional');
    const y1 = player.y;
    scene.getCursors()!.up.isDown = true;
    scene.tick(0.25);
    scene.getCursors()!.up.isDown = false;
    expect(player.y).toBeLessThan(y1);
  });
});

describe('GymFormationScene — player auto-fire (core scene AC3)', () => {
  let booted: BootedGame | null = null;

  async function bootWithPlayer(): Promise<BootedScene> {
    booted = await reuse.boot([
      makeStubScene(() => [], { x: 480, y: 270 }),
    ]);
    return booted!.scene as BootedScene;
  }

  it('auto-fires bullets in the direction of travel', async () => {
    const scene = await bootWithPlayer();
    const player = scene.getPlayer()!;
    player.setPosition(480, 270);

    // Move right to establish a heading, then keep firing while moving.
    scene.getCursors()!.right.isDown = true;
    scene.tick(0.5);

    const bullets = scene.getPlayerBullets();
    expect(bullets.length).toBeGreaterThan(0);
    // Fired in direction of travel (right → positive vx).
    expect(bullets.every((b) => b.vx > 0)).toBe(true);
    expect(bullets.every((b) => Math.abs(b.vy) < 1)).toBe(true);
    scene.getCursors()!.right.isDown = false;
  });

  it('fires in the direction of upward travel (vy < 0)', async () => {
    const scene = await bootWithPlayer();
    const player = scene.getPlayer()!;
    player.setPosition(480, 270);

    const before = scene.getPlayerBullets();
    scene.getCursors()!.up.isDown = true;
    scene.tick(0.5);

    const after = scene.getPlayerBullets();
    const fresh = after.filter((b) => !before.includes(b));
    expect(fresh.length).toBeGreaterThan(0);
    expect(fresh.every((b) => b.vy < 0)).toBe(true);
    scene.getCursors()!.up.isDown = false;
  });

  it('respects the weapon fire rate (no new bullets before the cooldown elapses)', async () => {
    const scene = await bootWithPlayer();
    const player = scene.getPlayer()!;
    player.setPosition(480, 270);

    const before = scene.getPlayerBullets().length;
    scene.getCursors()!.right.isDown = true;
    scene.tick(0.05); // well under the cannon cooldown
    expect(scene.getPlayerBullets()).toHaveLength(before);

    scene.tick(0.4); // past the cooldown → fires
    expect(scene.getPlayerBullets().length).toBeGreaterThan(before);
    scene.getCursors()!.right.isDown = false;
  });

  it('uses the shared player-bullet contract (PlayerBullet graphics, PLAYER_BULLET_SPEED)', async () => {
    const scene = await bootWithPlayer();
    const player = scene.getPlayer()!;
    player.setPosition(480, 270);

    scene.getCursors()!.right.isDown = true;
    scene.tick(0.5);

    const playerBullets = scene.getPlayerBullets();
    expect(playerBullets.length).toBeGreaterThan(0);
    for (const bullet of playerBullets) {
      expect(bullet.radius).toBe(PLAYER_BULLET_RADIUS);
      expect(Math.hypot(bullet.vx, bullet.vy)).toBeCloseTo(
        PLAYER_BULLET_SPEED,
        5,
      );
      expect(scene.children.list).toContain(bullet);
    }
    scene.getCursors()!.right.isDown = false;
  });

  it('wraps player bullets across the seam and expires them by lifetime', async () => {
    const scene = await bootWithPlayer();
    const player = scene.getPlayer()!;
    player.setPosition(940, 270);

    scene.getCursors()!.right.isDown = true;
    scene.tick(0.5);
    const bullets = scene.getPlayerBullets();
    expect(bullets.length).toBeGreaterThan(0);
    // The bullet has crossed the right edge and wrapped back on-screen at
    // x < GAME_WIDTH (it is not culled for leaving the screen).
    for (const b of bullets) {
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.x).toBeLessThan(GAME_WIDTH);
    }

    // Cannon lifetime (1.5s) elapses over the 4.5s of ticks below → all gone
    // (removed by lifetime, never by off-screen position).
    scene.tick(4.0);
    expect(scene.getPlayerBullets()).toHaveLength(0);
    scene.getCursors()!.right.isDown = false;
  });

  it('AC3 — the gym onWeaponFired hook is a no-op (no game shoot cue)', async () => {
    const fireSound = vi.spyOn(effectsModule, 'playWeaponFireSound');
    const scene = await bootWithPlayer();
    const player = scene.getPlayer()!;
    player.setPosition(480, 270);
    vi.clearAllMocks();

    scene.getCursors()!.right.isDown = true;
    scene.tick(0.5);
    scene.getCursors()!.right.isDown = false;

    // The shared _autoFire fired bullets but the gym hook stays silent.
    expect(scene.getPlayerBullets().length).toBeGreaterThan(0);
    expect(fireSound).not.toHaveBeenCalled();
  });
});

describe('GymFormationScene — collision detection and player hit/respawn (core scene AC1–AC5)', () => {
  let booted: BootedGame | null = null;

  /** Player spawn far from the formation so auto-fire bullets never
   *  interfere with collision assertions (bullets fly right/off-screen,
   *  away from the formation at x ≈ 240–360). */
  const PLAYER_SPAWN = { x: 480, y: 270 };

  /**
   * Boots a scene with a one-shot enemy-bullet "parking" collect: only
   * when `armed` is set does the collect emit a single stationary bullet
   * at `parkAt`. All tests below run entirely synchronously (no
   * real-time waits), so bullet placement is fully deterministic.
   */
  async function bootParked(
    collide?: { entityHitRadius?: number; bulletHitRadius?: number },
  ): Promise<{
    scene: BootedScene;
    parkAt: { x: number; y: number };
    armed: () => void;
    parked: () => StubBullet | null;
  }> {
    let armedFlag = false;
    let parkedBullet: StubBullet | null = null;
    const parkAt = { x: 0, y: 0 };

    const collect = (enemy: StubEnemy): StubBullet[] => {
      if (!armedFlag) return [];
      armedFlag = false; // one-shot
      const b = new StubBullet(enemy.scene, 0, 0);
      b.graphics.setPosition(parkAt.x, parkAt.y);
      parkedBullet = b;
      return [b];
    };

    booted = await reuse.boot([
      makeStubScene(collect, PLAYER_SPAWN, collide),
    ]);
    const scene = booted!.scene as BootedScene;
    return {
      scene,
      parkAt,
      armed: () => {
        armedFlag = true;
      },
      parked: () => parkedBullet,
    };
  }

  it('AH-0MWWDSB0B000XH7R — Chrono slows only bullets inside the ship-centred field (every formation gym inherits it)', async () => {
    const { scene } = await bootParked();
    const registry = scene.getEffectsRegistry();
    const player = scene.getPlayer()!;
    // Park the ship: membership is measured from the player each frame.
    player.setPosition(480, 270);
    // Drop the formation's own stream so only the probes are measured.
    (scene as unknown as { bullets: StubBullet[] }).bullets.length = 0;

    const push = (x: number, y: number): StubBullet => {
      const bullet = new StubBullet(scene, 100, 0, 10);
      bullet.graphics.setPosition(x, y);
      (scene as unknown as { bullets: StubBullet[] }).bullets.push(bullet);
      return bullet;
    };
    const advance = (dt: number): void =>
      (
        scene as unknown as { _advanceEnemyBullets(dt: number): void }
      )._advanceEnemyBullets(dt);

    registry.applyCollect('chrono', true);
    expect(registry.enemyBulletTimeScale()).toBeCloseTo(0.75, 5);
    expect(Math.round(registry.chronoFieldRadius())).toBe(150);

    const inside = push(480 + 100, 270);
    const outside = push(480 + 400, 270);
    const onBoundary = push(480 + 150, 270);
    advance(0.5);
    expect(inside.graphics.x).toBeCloseTo(480 + 100 + 37.5, 5);
    expect(outside.graphics.x).toBeCloseTo(480 + 400 + 50, 5);
    // Inclusive boundary: exactly on the radius is inside.
    expect(onBoundary.graphics.x).toBeCloseTo(480 + 150 + 37.5, 5);

    // Per-frame re-evaluation: leaving the field is normal on that frame.
    inside.graphics.setPosition(480 + 400, 270);
    const beforeLeave = inside.graphics.x;
    advance(0.5);
    expect(inside.graphics.x - beforeLeave).toBeCloseTo(50, 5);
  });

  it('AC1 — a player bullet overlapping an enemy destroys it via destroySelf and is consumed', async () => {
    const { scene } = await bootParked();
    const target = scene.formationEntities[0];
    expect(target.alive).toBe(true);

    const pb = scene.spawnPlayerBullet(target.x, target.y, 0, 0);
    scene.tick(0.05); // formation drifts ~2 px — well inside hit radius

    // The enemy dies via the standard destroySelf/explosion path and the
    // bullet is consumed (not left in flight).
    expect(target.alive).toBe(false);
    expect(scene.aliveCount).toBe(FORMATION_COUNT - 1);
    expect(scene.getPlayerBullets()).not.toContain(pb);
  });

  it('AC — player-bullet destruction WITHOUT the hook falls back to the shared sound (backward compatible)', async () => {
    const { scene } = await bootParked();
    const destroySound = vi.spyOn(effectsModule, 'playDestructionSound');
    const diverSound = vi.spyOn(effectsModule, 'playDiverDestructionSound');
    // This describe block has no clearAllMocks in afterEach, so the same
    // module mocks accumulate across tests — measure the delta instead.
    const sharedBefore = vi.mocked(destroySound).mock.calls.length;
    const diverBefore = vi.mocked(diverSound).mock.calls.length;
    const target = scene.formationEntities[0];

    scene.spawnPlayerBullet(target.x, target.y, 0, 0);
    scene.tick(0.05);

    expect(target.alive).toBe(false);
    expect(vi.mocked(destroySound).mock.calls.length).toBe(sharedBefore + 1);
    expect(vi.mocked(diverSound).mock.calls.length).toBe(diverBefore);
  });

  it('AC1 — bullets that miss an enemy stay in flight (no false positives)', async () => {
    const { scene } = await bootParked();
    const target = scene.formationEntities[0];

    // Spawn a bullet with zero velocity, but offset it horizontally so it
    // never reaches the enemy (hit radius 20 + bullet radius 3 = 23 px).
    const pb = scene.spawnPlayerBullet(target.x - 60, target.y, 0, 0);
    for (let i = 0; i < 5; i++) scene.tick(0.05);

    expect(target.alive).toBe(true);
    expect(scene.aliveCount).toBe(FORMATION_COUNT);
    expect(scene.getPlayerBullets()).toContain(pb);
  });

  it('AC2 — a player bullet destroys an enemy bullet (both consumed)', async () => {
    const { scene, parkAt, armed, parked } = await bootParked();
    // Far from both the formation (x ≈ 240+) and the player (920, 30).
    parkAt.x = 120;
    parkAt.y = 100;

    const pb = scene.spawnPlayerBullet(parkAt.x, parkAt.y, 0, 0);
    armed();
    scene.tick(0.05);

    expect(parked()).not.toBeNull();
    expect(scene.activeBullets).not.toContain(parked());
    expect(scene.getPlayerBullets()).not.toContain(pb);
    // The player is nowhere near the exchange: no player hit.
    expect(scene.getPlayerHitCount()).toBe(0);
    expect(scene.aliveCount).toBe(FORMATION_COUNT);
  });

  it('AC5 — interception plays the dedicated bullet-impact cue from the shared path', async () => {
    const cue = vi.spyOn(effectsModule, 'playBulletDestructionSound');
    const { scene, parkAt, armed, parked } = await bootParked();
    parkAt.x = 120;
    parkAt.y = 100;

    const pb = scene.spawnPlayerBullet(parkAt.x, parkAt.y, 0, 0);
    armed();
    scene.tick(0.05);

    expect(parked()).not.toBeNull();
    expect(cue).toHaveBeenCalledTimes(1);
    expect(scene.getPlayerBullets()).not.toContain(pb);
  });

  it('AC5 — hit test uses the summed radii boundary (rA + rB, inclusive <=)', async () => {
    const { scene } = await bootParked({ entityHitRadius: 10 });
    const target = scene.formationEntities[0];

    // 10 (entity) + 3 (PLAYER_BULLET_RADIUS) = 13 px. Ensure no formation
    // drift (>0.04 px at dt=0.001) flips the boundary case.
    // 10 (entity) + 3 (PLAYER_BULLET_RADIUS) = 13 px. The enemy drifts
    // 0.04 px right during dt=0.001, so a bullet exactly 13 px left sits
    // at 13.04 (a clean miss); 12.9 px lands at 12.94 — just inside.
    const outside = scene.spawnPlayerBullet(target.x - 13, target.y, 0, 0);
    scene.tick(0.001);
    expect(target.alive).toBe(true); // outside
    expect(scene.getPlayerBullets()).toContain(outside);

    const inside = scene.spawnPlayerBullet(target.x - 12.9, target.y, 0, 0);
    scene.tick(0.001);
    expect(target.alive).toBe(false); // inside (inclusive <= boundary)
    expect(scene.getPlayerBullets()).not.toContain(inside);
  });

  it('AC5 — hit test uses Euclidean distance (hypot), not rectilinear', async () => {
    const { scene } = await bootParked({ entityHitRadius: 10 });
    const target = scene.formationEntities[0];

    // (±9, ±9) → hypot ≈ 12.73 ≤ 13 → hits, while a rectilinear check
    // (|dx|+|dy| = 18) would wrongly report a miss.
    const diag = scene.spawnPlayerBullet(
      target.x - 9,
      target.y - 9,
      0,
      0,
    );
    scene.tick(0.001);
    expect(target.alive).toBe(false);
    expect(scene.getPlayerBullets()).not.toContain(diag);
  });

  it('AC5 — bullets just outside the summed radii do not hit', async () => {
    const { scene } = await bootParked({ entityHitRadius: 10 });
    const target = scene.formationEntities[0];

    // (±14, ±14) → hypot ≈ 19.8 > 13 → miss.
    const outside = scene.spawnPlayerBullet(
      target.x - 14,
      target.y - 14,
      0,
      0,
    );
    for (let i = 0; i < 5; i++) scene.tick(0.001);
    expect(target.alive).toBe(true);
    expect(scene.getPlayerBullets()).toContain(outside);
  });

  it('AC3 — an enemy bullet hitting the player triggers explosion VFX/SFX + in-place respawn + invulnerability blink', async () => {
    const deathSound = vi.spyOn(effectsModule, 'playPlayerDestructionSound');
    const { scene, parkAt, armed } = await bootParked();
    const player = scene.getPlayer()!;

    // Move the player away from spawn so respawn in-place is observable.
    // We use a single tick with cursors pressed, then park the bullet
    // and tick again — all in a controlled way.
    const cursors = scene.getCursors()!;
    cursors.down.isDown = true;
    cursors.right.isDown = true;
    for (let i = 0; i < 20; i++) scene.tick(0.1);
    cursors.down.isDown = false;
    cursors.right.isDown = false;
    // Decay residual velocity so the player is stationary.
    for (let i = 0; i < 20; i++) scene.tick(0.05);

    // Park an enemy bullet at the player's current position.
    const preHitX = player.x;
    const preHitY = player.y;
    const preHitState = player.getMovementState();
    const preHitFacing = preHitState.facing ?? 0;
    parkAt.x = preHitX;
    parkAt.y = preHitY;
    const callsBefore = vi.mocked(deathSound).mock.calls.length;
    armed();
    scene.tick(0.05);

    // Hit: VFX/SFX fired, hit counter incremented, respawned in-place.
    expect(scene.getPlayerHitCount()).toBe(1);
    expect(scene.getPlayerDeathEffects().length).toBeGreaterThan(0);
    expect(vi.mocked(deathSound).mock.calls.length).toBeGreaterThan(
      callsBefore,
    );
    // AC1: player is at the SAME position (not relocated to spawn).
    // Small drift during tick(0.05) from friction/physics is acceptable.
    expect(Math.abs(player.x - preHitX)).toBeLessThan(3);
    expect(Math.abs(player.y - preHitY)).toBeLessThan(3);
    // AC3: facing preserved exactly.
    const postState = player.getMovementState();
    expect(postState.facing).toBe(preHitFacing);
    // AC3: velocity zeroed.
    expect(postState.vx).toBe(0);
    expect(postState.vy).toBe(0);
    expect(scene.isPlayerInvulnerable()).toBe(true);
    expect(scene.getPlayerInvulnerableRemaining()).toBeGreaterThan(0);

    // Blink: after 0.11s of invulnerability the alpha is < 1 (hidden
    // phase of the blink), then back to fully visible.
    scene.tick(0.11);
    expect(player.alpha).toBeLessThan(1);
    scene.tick(0.11);
    expect(player.alpha).toBe(1);
  });

  it('AC4 — invulnerability prevents a second hit, then expires; the player is never destroyed and the score never changes', async () => {
    const { scene, parkAt, armed } = await bootParked();
    const player = scene.getPlayer()!;
    // Player auto-fire is unrelated to this invulnerability test; disable it
    // so wrapped player bullets cannot incidentally destroy formation enemies
    // (AH-0MU960UTE001PTV0 — bullets now wrap rather than culling off-screen).
    vi.spyOn(player, 'tryFire').mockReturnValue([]);

    const statusLabels = (): string[] =>
      scene.children.list
        .filter((c) => c instanceof Phaser.GameObjects.Text)
        .map((t) => (t as Phaser.GameObjects.Text).text);
    const labelsBefore = statusLabels();
    const enemiesBefore = scene.aliveCount;

    // First hit: parked bullet directly on the spawn position.
    parkAt.x = PLAYER_SPAWN.x;
    parkAt.y = PLAYER_SPAWN.y;
    const preHitX = player.x;
    const preHitY = player.y;
    armed();
    scene.tick(0.05);
    expect(scene.getPlayerHitCount()).toBe(1);
    expect(scene.isPlayerInvulnerable()).toBe(true);

    // AC1: player stays at hit position (in-place respawn).
    expect(Math.abs(player.x - preHitX)).toBeLessThan(3);
    expect(Math.abs(player.y - preHitY)).toBeLessThan(3);

    // Same-spot bullet while invulnerable: no second hit — the bullet is
    // left in flight, untouched.
    armed();
    scene.tick(0.05);
    expect(scene.getPlayerHitCount()).toBe(1);
    expect(scene.isPlayerInvulnerable()).toBe(true);

    // Wait out the invulnerability window (pure tick time). Once it
    // expires the parked bullet from above hits again — exactly one more
    // hit (the new invulnerability window re-engages and the consumed
    // bullet is gone, so no third hit).
    for (let i = 0; i < 20; i++) scene.tick(0.2); // 4s total
    expect(scene.getPlayerHitCount()).toBe(2);
    expect(scene.getPlayerInvulnerableRemaining()).toBe(0); // window expired again

    // Infinite respawns: the player object is never destroyed, the ship
    // is at the last hit position, and the HUD/score line never changes.
    expect(scene.getPlayer()).not.toBeNull();
    expect(player.x).toBe(preHitX);
    expect(player.y).toBe(preHitY);
    expect(player.alpha).toBe(1);
    expect(statusLabels()).toEqual(labelsBefore);
    // Respawn/invulnerability never spawns or removes enemies. Wrapped
    // auto-fire bullets (fired during scene boot, before the spy above) may
    // legitimately destroy formation enemies now that bullets wrap across
    // the seam instead of culling off-screen (AH-0MU960UTE001PTV0).
    expect(scene.aliveCount).toBeLessThanOrEqual(enemiesBefore);
  });
});

describe('GymFormationScene — enemy live aim tracking (parent AC1–AC3)', () => {
  let booted: BootedGame | null = null;

  // Upper-area spawn, far from the bottom-centre stand-in.
  const PLAYER_AIM_SPAWN = { x: 700, y: 120 };

  async function bootGym(
    player?: { x: number; y: number },
  ): Promise<BootedScene> {
    booted = await reuse.boot([
      makeStubScene(() => [], player, undefined, AimStubEnemy),
    ]);
    return booted!.scene as BootedScene;
  }

  it('AC1 — pushes the LIVE player position to every entity each frame (not the bottom-centre stand-in)', async () => {
    const scene = await bootGym(PLAYER_AIM_SPAWN);
    const player = scene.getPlayer()!;
    const entities = scene.formationEntities as unknown as AimStubEnemy[];

    // Boot ticks may already have pushed the spawn position; reset the
    // ledger so only our deterministic ticks count.
    for (const e of entities) e.aimCalls = [];

    // Player rests at spawn: the aim pushed this frame is the player's
    // live position (top-right), never the bottom-centre stand-in.
    scene.tick(0.25);
    const expected = { x: PLAYER_AIM_SPAWN.x, y: PLAYER_AIM_SPAWN.y };
    expect(player.x).toBeCloseTo(expected.x, 5);
    expect(player.y).toBeCloseTo(expected.y, 5);
    for (const e of entities) {
      expect(e.aimCalls).toHaveLength(1);
      expect(e.aimCalls[0]).toEqual(expected);
    }
    expect(expected).not.toEqual({ x: GAME_WIDTH / 2, y: GAME_HEIGHT - 40 });
  });

  it('AC2 — tracks the player after live movement (aim updated each frame)', async () => {
    const scene = await bootGym(PLAYER_AIM_SPAWN);
    const player = scene.getPlayer()!;
    const entities = scene.formationEntities as unknown as AimStubEnemy[];
    for (const e of entities) e.aimCalls = [];

    // Hold course and fly for several frames — the aim must follow the
    // player's changing world position frame by frame.
    scene.getCursors()!.right.isDown = true;
    const seen: Array<{ x: number; y: number }> = [];
    for (let i = 0; i < 4; i++) {
      seen.push({ x: player.x, y: player.y });
      scene.tick(0.25);
    }
    scene.getCursors()!.right.isDown = false;

    expect(player.x).toBeGreaterThan(PLAYER_AIM_SPAWN.x + 10); // really moved
    for (const e of entities) {
      expect(e.aimCalls).toHaveLength(4);
      for (let i = 0; i < 4; i++) {
        expect(e.aimCalls[i]).toEqual(seen[i]);
      }
    }
  });

  it('AC3 — relocation between frames is picked up on the next tick (live position each frame)', async () => {
    const scene = await bootGym(PLAYER_AIM_SPAWN);
    const player = scene.getPlayer()!;
    const entities = scene.formationEntities as unknown as AimStubEnemy[];
    for (const e of entities) e.aimCalls = [];

    // Deterministic teleport-style relocation (respawn seam); the aim
    // must reflect the new position on the very next frame.
    player.respawn(300, 450);
    scene.tick(0.25);
    for (const e of entities) {
      expect(e.aimCalls.at(-1)).toEqual({ x: 300, y: 450 });
    }
  });

  it('AC6 — backward compatible: no player means no aim push at all', async () => {
    const scene = await bootGym();
    const entities = scene.formationEntities as unknown as AimStubEnemy[];
    for (const e of entities) e.aimCalls = [];

    scene.tick(0.25);
    scene.tick(0.25);
    for (const e of entities) expect(e.aimCalls).toEqual([]);
    // The scene still ticks normally without a player.
    expect(scene.aliveCount).toBe(FORMATION_COUNT);
  });

  it('AC6 — a plain entity without the seam never breaks the tick when a player IS present', async () => {
    booted = await reuse.boot([makeStubScene(() => [], PLAYER_AIM_SPAWN)]);
    const scene = booted!.scene as BootedScene;
    expect(scene.getPlayer()).not.toBeNull();
    expect(() => scene.tick(0.25)).not.toThrow();
    expect(scene.aliveCount).toBe(FORMATION_COUNT);
  });
});

describe('GymFormationScene — wipe detection, 3s countdown and respawn (AH-0MTFXKA5Q003LBH5)', () => {
  let booted: BootedGame | null = null;

  async function bootGym(
    player?: { x: number; y: number },
  ): Promise<BootedScene> {
    booted = await reuse.boot([makeStubScene(() => [], player)]);
    return booted!.scene as BootedScene;
  }

  function killAll(scene: BootedScene): void {
    for (const e of scene.formationEntities) e.destroySelf();
  }

  it('AC1 — when aliveCount transitions to 0 the scene enters the respawn countdown within one tick', async () => {
    const scene = await bootGym();
    expect(scene.isRespawnCountdownActive()).toBe(false);
    expect(scene.aliveCount).toBe(FORMATION_COUNT);

    killAll(scene);
    expect(scene.aliveCount).toBe(0);
    // Wipe is only observed on the next tick (collision tick creates the
    // aliveCount === 0 state, the following tick starts the countdown).
    expect(scene.isRespawnCountdownActive()).toBe(false);
    scene.tick(0.016);
    expect(scene.isRespawnCountdownActive()).toBe(true);
    expect(scene.getRespawnCountdownRemaining()).toBeGreaterThan(2.9);
    expect(scene.getRespawnCountdownRemaining()).toBeLessThanOrEqual(3);
  });

  it('AC1 — countdown overlay text is visible and centred while active', async () => {
    const scene = await bootGym();
    killAll(scene);
    scene.tick(0.016);

    const overlay = scene.getRespawnCountdownText();
    expect(overlay).not.toBeNull();
    expect(overlay!.visible).toBe(true);
    expect(overlay!.text).toMatch(/Respawning in 3/);
    expect(overlay!.x).toBeCloseTo(GAME_WIDTH / 2, 5);
    expect(overlay!.y).toBeCloseTo(GAME_HEIGHT / 2, 5);
  });

  it('AC2 — countdown ticks once per second: 3 → 2 → 1 over wall-clock seconds', async () => {
    const scene = await bootGym();
    killAll(scene);
    scene.tick(0.016);
    expect(scene.getRespawnCountdownText()!.text).toMatch(/Respawning in 3/);

    scene.tick(1.0);
    expect(scene.isRespawnCountdownActive()).toBe(true);
    expect(scene.getRespawnCountdownRemaining()).toBeCloseTo(2, 1);
    expect(scene.getRespawnCountdownText()!.text).toMatch(/Respawning in 2/);

    scene.tick(1.0);
    expect(scene.getRespawnCountdownRemaining()).toBeCloseTo(1, 1);
    expect(scene.getRespawnCountdownText()!.text).toMatch(/Respawning in 1/);
  });

  it('AC2 — after exactly 3 seconds the formation respawns and the countdown is removed', async () => {
    const scene = await bootGym();
    const offsetsBefore = vOffsets(FORMATION_COUNT);
    killAll(scene);
    scene.tick(0.016); // start countdown

    // Advance to just before expiry — still counting down.
    scene.tick(1.0);
    scene.tick(1.0);
    expect(scene.isRespawnCountdownActive()).toBe(true);
    expect(scene.aliveCount).toBe(0);

    const spawnSound = vi.spyOn(effectsModule, 'playSpawnSound');
    const callsBefore = spawnSound.mock.calls.length;
    scene.tick(1.0); // expiry → respawn

    expect(scene.isRespawnCountdownActive()).toBe(false);
    expect(scene.getRespawnCountdownRemaining()).toBe(0);
    expect(scene.aliveCount).toBe(FORMATION_COUNT);
    expect(scene.formationEntities.every((e) => e.alive)).toBe(true);
    // Countdown overlay hidden (not destroyed, so a second wipe can reuse it).
    expect(scene.getRespawnCountdownText()!.visible).toBe(false);
    expect(spawnSound.mock.calls.length).toBeGreaterThan(callsBefore);

    // Formation reset to startX/startY-derived positions.
    expect(scene.formationX).toBeCloseTo(START_X, 5);
    expect(scene.formationY).toBeCloseTo(START_Y, 5);
    for (const [i, entity] of scene.formationEntities.entries()) {
      const { row, col } = offsetsBefore[i];
      expect(entity.x).toBeCloseTo(START_X + col * SPACING_X, 5);
      expect(entity.y).toBeCloseTo(START_Y + row * SPACING_Y, 5);
    }
  });

  it('AC4 — enemy bullets in flight are cleared on respawn; player bullets persist', async () => {
    // Stationary enemy bullet via collect, parked at a known spot.
    let armed = false;
    const collect = (enemy: StubEnemy): StubBullet[] => {
      if (!armed) return [];
      armed = false;
      const b = new StubBullet(enemy.scene, 0, 0);
      b.graphics.setPosition(10, 10);
      return [b];
    };
    booted = await reuse.boot([
      makeStubScene(collect, { x: 480, y: 270 }),
    ]);
    const scene = booted!.scene as BootedScene;

    // Arm one enemy bullet before the wipe, then kill the formation.
    armed = true;
    scene.tick(0.016);
    expect(scene.activeBullets.length).toBe(1);
    const enemyBullet = scene.activeBullets[0];

    killAll(scene);
    scene.tick(0.016); // start countdown
    // Park a player bullet far from the formation so it never collides.
    // A long lifetime (10s) keeps it alive across the 3s respawn countdown
    // while still exercising the lifetime-based (not off-screen) cull.
    const pb = scene.spawnPlayerBullet(900, 500, 0, 0, 0x00ffff, 10);
    expect(scene.getPlayerBullets()).toContain(pb);

    // Fast-forward past the 3s countdown.
    scene.tick(1.0);
    scene.tick(1.0);
    scene.tick(1.0);

    expect(scene.activeBullets.length).toBe(0);
    expect(scene.activeBullets).not.toContain(enemyBullet);
    // Player bullet survives the respawn.
    expect(scene.getPlayerBullets()).toContain(pb);
  });

  it('AC5 — shootEnabled state carries over across the respawn', async () => {
    const scene = await bootGym();
    // Enable shooting before the wipe.
    const shoot = scene.children.list.find(
      (c): c is Phaser.GameObjects.Text =>
        c instanceof Phaser.GameObjects.Text && c.text === 'SHOOT: OFF',
    )!;
    shoot.emit('pointerdown');
    expect(scene.shootingEnabled).toBe(true);

    killAll(scene);
    scene.tick(0.016);
    scene.tick(1.0);
    scene.tick(1.0);
    scene.tick(1.0);

    expect(scene.shootingEnabled).toBe(true);
    expect(scene.formationEntities.every((e) => e.shootEnabled)).toBe(true);
    // Button label still reflects ON.
    expect(
      scene.children.list.some(
        (c): c is Phaser.GameObjects.Text =>
          c instanceof Phaser.GameObjects.Text && c.text === 'SHOOT: ON',
      ),
    ).toBe(true);
  });

  it('AC5 — OFF shooting also carries over (no surprise toggle)', async () => {
    const scene = await bootGym();
    expect(scene.shootingEnabled).toBe(false);
    killAll(scene);
    scene.tick(0.016);
    scene.tick(1.0);
    scene.tick(1.0);
    scene.tick(1.0);
    expect(scene.shootingEnabled).toBe(false);
    expect(scene.formationEntities.every((e) => !e.shootEnabled)).toBe(true);
  });

  it('countdown restarts correctly if the scene is torn down mid-countdown (no crash or stale state)', async () => {
    const scene = await bootGym();
    killAll(scene);
    scene.tick(0.016);
    scene.tick(1.0);
    expect(scene.isRespawnCountdownActive()).toBe(true);

    // Simulate the Phaser SHUTDOWN that the scene listens for — it must
    // cancel the countdown without throwing, so a re-boot starts clean.
    scene.events.emit(Phaser.Scenes.Events.SHUTDOWN);
    expect(scene.isRespawnCountdownActive()).toBe(false);
    expect(scene.getRespawnCountdownRemaining()).toBe(0);

    // Destroy and re-boot a fresh scene — no stale countdown.
    booted = await reuse.boot([makeStubScene(() => [], undefined)]);
    const fresh = booted!.scene as BootedScene;
    expect(fresh.isRespawnCountdownActive()).toBe(false);
    expect(fresh.aliveCount).toBe(FORMATION_COUNT);
  });

  it('no countdown starts while enemies remain alive', async () => {
    const scene = await bootGym();
    // Kill all but one.
    for (let i = 0; i < FORMATION_COUNT - 1; i++) {
      scene.formationEntities[i].destroySelf();
    }
    expect(scene.aliveCount).toBe(1);
    scene.tick(0.5);
    expect(scene.isRespawnCountdownActive()).toBe(false);
    scene.tick(0.5);
    expect(scene.isRespawnCountdownActive()).toBe(false);
  });

  it('wipe → respawn loop is repeatable: a second wipe after respawn starts a fresh countdown', async () => {
    const scene = await bootGym();
    // First wipe → respawn.
    killAll(scene);
    scene.tick(0.016);
    scene.tick(1.0);
    scene.tick(1.0);
    scene.tick(1.0);
    expect(scene.aliveCount).toBe(FORMATION_COUNT);

    // Second wipe of the fresh formation.
    killAll(scene);
    expect(scene.aliveCount).toBe(0);
    expect(scene.isRespawnCountdownActive()).toBe(false);
    scene.tick(0.016);
    expect(scene.isRespawnCountdownActive()).toBe(true);
    scene.tick(1.0);
    scene.tick(1.0);
    scene.tick(1.0);
    expect(scene.aliveCount).toBe(FORMATION_COUNT);
    expect(scene.isRespawnCountdownActive()).toBe(false);
  });
});

describe('GymFormationScene — opt-in wave-timeout (AH-0MUNR5LM1004B223)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function bootWithTimeout(duration: number): Promise<BootedScene> {
    booted = await reuse.boot([
      makeStubScene(() => [], undefined, undefined, StubEnemy, undefined, duration),
    ]);
    return booted!.scene as BootedScene;
  }

  it('AC1 — an enabled timeout starts active and counts down from the configured duration', async () => {
    const scene = await bootWithTimeout(5);

    expect(scene.isWaveTimeoutActive()).toBe(true);
    expect(scene.getWaveTimeoutRemaining()).toBeGreaterThan(0);
    expect(scene.getWaveTimeoutRemaining()).toBeLessThanOrEqual(5);

    // Deterministic remainder, then an explicit tick.
    scene.setWaveTimeoutRemaining(5);
    scene.tick(2);
    expect(scene.getWaveTimeoutRemaining()).toBeCloseTo(3, 5);
  });

  it('AC1 — a missing duration leaves the timeout inactive (boss/non-enemy gyms opt out)', async () => {
    booted = await reuse.boot([makeStubScene(() => [])]);
    const scene = booted!.scene as BootedScene;

    expect(scene.isWaveTimeoutActive()).toBe(false);
    expect(scene.getWaveTimeoutRemaining()).toBe(0);
    // Opt-out scenes never allocate the bar.
    expect(scene.getWaveTimeoutBar()).toBeNull();
  });

  it('AC2/AC4 — expiry keeps every survivor (no detonation), then starts the respawn countdown', async () => {
    const scene = await bootWithTimeout(1);
    const survivors = scene.formationEntities;

    scene.setWaveTimeoutRemaining(0.05);
    scene.tick(0.1);

    // No survivor is detonated: the retired major-explosion cue never plays
    // (carry-over, AH-0MUNS3ZQ1002DJ9S).
    expect(scene.aliveCount).toBe(FORMATION_COUNT);
    for (const entity of survivors) expect(entity.alive).toBe(true);

    // The timeout is spent and the shared wipe→respawn countdown began.
    expect(scene.isWaveTimeoutActive()).toBe(false);
    expect(scene.isRespawnCountdownActive()).toBe(true);
  });

  it('AC2 — the formation respawns after the timeout countdown and the timer restarts', async () => {
    const scene = await bootWithTimeout(1);

    scene.setWaveTimeoutRemaining(0.05);
    scene.tick(0.1); // timeout → 3 s countdown
    expect(scene.isRespawnCountdownActive()).toBe(true);

    scene.tick(1.0);
    scene.tick(1.0);
    scene.tick(1.0); // countdown → respawn

    // The original survivors persist alongside a fresh formation, so both
    // must be cleared (AH-0MUNS3ZQ1002DJ9S).
    expect(scene.aliveCount).toBe(FORMATION_COUNT * 2);
    expect(scene.isRespawnCountdownActive()).toBe(false);
    expect(scene.isWaveTimeoutActive()).toBe(true);
    expect(scene.getWaveTimeoutRemaining()).toBeCloseTo(1, 5);
  });

  it('AC2 — the timeout is paused while the wipe→respawn countdown is active', async () => {
    const scene = await bootWithTimeout(1);

    // Wipe manually before the timeout window elapses.
    for (const entity of scene.formationEntities) entity.destroySelf();
    scene.tick(0.016);
    expect(scene.isRespawnCountdownActive()).toBe(true);

    // Ticking far past the timeout window must not detonate again.
    scene.tick(2);
    expect(scene.isRespawnCountdownActive()).toBe(true);
    expect(scene.aliveCount).toBe(0);
  });

  it('AC2 — a visible timer bar shows while the timeout counts down', async () => {
    const scene = await bootWithTimeout(3);
    scene.tick(0.016);

    expect(scene.getWaveTimeoutBar()?.visible).toBe(true);
  });

  it('AC3 — survivors and the fresh formation must both be cleared to advance (carry-over)', async () => {
    const scene = await bootWithTimeout(1);
    const survivorsBefore = [...scene.formationEntities];
    expect(survivorsBefore).toHaveLength(FORMATION_COUNT);

    // Time out → countdown → a fresh formation spawns alongside survivors.
    scene.setWaveTimeoutRemaining(0.05);
    scene.tick(0.1);
    scene.tick(1);
    scene.tick(1);
    scene.tick(1);
    expect(scene.isRespawnCountdownActive()).toBe(false);

    const survivorSet = new Set(survivorsBefore);
    const fresh = scene.formationEntities.filter((e) => !survivorSet.has(e));
    expect(fresh).toHaveLength(FORMATION_COUNT);
    expect(scene.aliveCount).toBe(FORMATION_COUNT * 2);
    // AC5 — the fresh formation is a complete formation: every entity is
    // alive, on the display list, and positioned at the configured geometry.
    expect(fresh.every((e) => e.alive)).toBe(true);
    expect(fresh.every((e) => scene.children.list.includes(e))).toBe(true);
    const offsets = vOffsets(FORMATION_COUNT);
    for (const [index, entity] of fresh.entries()) {
      const { row, col } = offsets[index];
      expect(entity.x).toBeCloseTo(scene.formationX + col * SPACING_X, 5);
      expect(entity.y).toBeCloseTo(scene.formationY + row * SPACING_Y, 5);
    }

    // Destroy only the fresh formation: no wipe yet (survivors remain).
    for (const entity of fresh) entity.destroySelf();
    scene.tick(0.016);
    expect(scene.isRespawnCountdownActive()).toBe(false);
    expect(scene.aliveCount).toBe(FORMATION_COUNT);

    // Destroy the survivors too — the formation is now fully wiped and the
    // wipe→respawn countdown starts again.
    for (const entity of survivorsBefore) entity.destroySelf();
    scene.tick(0.016);
    expect(scene.isRespawnCountdownActive()).toBe(true);
    expect(scene.aliveCount).toBe(0);
  });

  it('AC4 — a disabled timeout never detonates the formation', async () => {
    booted = await reuse.boot([makeStubScene(() => [])]);
    const scene = booted!.scene as BootedScene;

    scene.tick(120);

    expect(scene.aliveCount).toBe(FORMATION_COUNT);
  });
});

describe('GymFormationScene — stop/restart of the same instance clears stale entities (AH-0MTPLHLZ3006MOC4)', () => {
  let booted: BootedGame | null = null;

  async function bootGym(): Promise<BootedScene> {
    booted = await reuse.boot([makeStubScene(() => [])]);
    return booted!.scene as BootedScene;
  }

  it('AC4 — emitting SHUTDOWN clears entities/bullets/playerBullets so a second create() starts clean (no crash, no doubling)', async () => {
    const scene = await bootGym();
    expect(scene.formationEntities.length).toBe(FORMATION_COUNT);

    // Simulate the Phaser stop: DisplayList.shutdown destroys children and
    // sets their `scene` to undefined; the scene's own SHUTDOWN hook then
    // clears the bookkeeping arrays (the fix under test).
    scene.events.emit(Phaser.Scenes.Events.SHUTDOWN);

    // After the SHUTDOWN teardown the arrays are empty — a later restart
    // (same instance) will push only the fresh formation.
    expect(scene.formationEntities).toHaveLength(0);
    expect(scene.activeBullets).toHaveLength(0);
    expect(scene.getPlayerBullets()).toHaveLength(0);

    // Re-run create() on the SAME instance (the gym-index restart vector).
    // This must spawn exactly FORMATION_COUNT fresh entities and the tick
    // must not iterate stale destroyed objects.
    expect(() => scene.create()).not.toThrow();
    expect(scene.formationEntities).toHaveLength(FORMATION_COUNT);
    expect(scene.aliveCount).toBe(FORMATION_COUNT);
    expect(() => scene.tick(0.016)).not.toThrow();
    expect(scene.aliveCount).toBe(FORMATION_COUNT);
  });

  it('AC4 — with a player: SHUTDOWN teardown nulls the player and clears player bullets; restart spawns a fresh ship', async () => {
    booted = await reuse.boot([
      makeStubScene(() => [], { x: 480, y: 270 }),
    ]);
    const scene = booted!.scene as BootedScene;
    expect(scene.getPlayer()).not.toBeNull();

    // Fire an extra player bullet (boot may already have auto-fired some).
    scene.spawnPlayerBullet(100, 100, 0, 100);
    expect(scene.getPlayerBullets().length).toBeGreaterThan(0);

    scene.events.emit(Phaser.Scenes.Events.SHUTDOWN);
    expect(scene.getPlayer()).toBeNull();
    expect(scene.getPlayerBullets()).toHaveLength(0);
    expect(scene.formationEntities).toHaveLength(0);

    expect(() => scene.create()).not.toThrow();
    expect(scene.getPlayer()).not.toBeNull();
    expect(scene.formationEntities).toHaveLength(FORMATION_COUNT);
    expect(() => scene.tick(0.016)).not.toThrow();
  });

  it('AC4 — SHUTDOWN mid-countdown drops the stale overlay reference; a same-instance restart re-creates a working overlay', async () => {
    const scene = await bootGym();

    // Enter a wipe → countdown cycle so an overlay text exists on the display list.
    for (const e of scene.formationEntities) e.destroySelf();
    scene.tick(0.016);
    expect(scene.isRespawnCountdownActive()).toBe(true);
    expect(scene.getRespawnCountdownText()).not.toBeNull();

    // Tear down mid-countdown (the gym-index restart vector).
    scene.events.emit(Phaser.Scenes.Events.SHUTDOWN);
    expect(scene.isRespawnCountdownActive()).toBe(false);
    // The stale overlay object (destroyed with the display list) must no
    // longer be referenced, so the next respawn builds a fresh one.
    expect(scene.getRespawnCountdownText()).toBeNull();

    // Restart the SAME instance: a fresh wipe → countdown cycle creates a
    // brand-new visible overlay on the new display list (no stale text reuse).
    scene.create();
    expect(scene.formationEntities).toHaveLength(FORMATION_COUNT);
    for (const e of scene.formationEntities) e.destroySelf();
    scene.tick(0.016);
    expect(scene.isRespawnCountdownActive()).toBe(true);
    const overlay = scene.getRespawnCountdownText();
    expect(overlay).not.toBeNull();
    expect(overlay!.visible).toBe(true);
    expect(() => scene.tick(1.0)).not.toThrow();
  });
});

describe('GymFormationScene — player-vs-enemy-body collision (AH-0MTV7JOLU006W8PT)', () => {
  let booted: BootedGame | null = null;

  const PLAYER_SPAWN = { x: 480, y: 270 };

  async function bootWithPlayer(
    spacing?: { x: number; y: number },
  ): Promise<BootedScene> {
    booted = await reuse.boot([
      makeStubScene(
        () => [],
        PLAYER_SPAWN,
        undefined,
        undefined,
        undefined,
        undefined,
        spacing,
      ),
    ]);
    return booted!.scene as BootedScene;
  }

  /** Wide spacing keeps formation neighbours outside the shared death-blast
   *  radius so collision tests isolate the rammed entity's own behaviour. */
  const WIDE_SPACING = { x: 220, y: 220 };

  /** Helper: position the player at an entity's post-tick coordinates
   *  and sync the internal physics state so `tick()` doesn't reset it.
   *  During tick the formation base drifts right by `DRIFT_SPEED * dt`.
   */
  function placePlayerAtEntity(
    scene: BootedScene,
    entity: FormationSceneEntity,
    spacing: { x: number; y: number } = { x: SPACING_X, y: SPACING_Y },
  ): void {
    const player = scene.getPlayer()!;
    const postTickX = scene.formationX + DRIFT_SPEED * 0.05
      + entity.offset.col * spacing.x;
    const postTickY = scene.formationY + entity.offset.row * spacing.y;
    player.setPosition(postTickX, postTickY);
    (player as any)._movementState = {
      x: postTickX,
      y: postTickY,
      vx: 0,
      vy: 0,
      facing: 0,
    };
  }

  it('AC1 — when player overlaps an enemy entity, the enemy is destroyed via destroySelf()', async () => {
    const scene = await bootWithPlayer(WIDE_SPACING);
    const target = scene.formationEntities[0];

    expect(target.alive).toBe(true);

    // Position the player at the entity's post-tick location and sync physics state.
    placePlayerAtEntity(scene, target, WIDE_SPACING);
    scene.tick(0.05);

    expect(target.alive).toBe(false);
    expect(scene.aliveCount).toBe(FORMATION_COUNT - 1);
  });

  it('AC1 — the dedicated player-death cue plays on player-vs-enemy collision', async () => {
    const deathSound = vi.spyOn(effectsModule, 'playPlayerDestructionSound');
    const scene = await bootWithPlayer();
    const target = scene.formationEntities[0];

    const callsBefore = vi.mocked(deathSound).mock.calls.length;
    placePlayerAtEntity(scene, target);
    scene.tick(0.05);

    expect(vi.mocked(deathSound).mock.calls.length).toBe(callsBefore + 1);
  });

  it('AC2 — the player is treated as "hit": explosion VFX/SFX + respawn + invulnerability', async () => {
    const deathSound = vi.spyOn(effectsModule, 'playPlayerDestructionSound');
    const spawnSpy = vi.spyOn(explosionModule, 'spawnExplosionParticles');
    const scene = await bootWithPlayer();
    const shakeSpy = vi
      .spyOn(scene.cameras.main, 'shake')
      .mockImplementation(() => scene.cameras.main as never);
    const target = scene.formationEntities[0];

    const callsBefore = vi.mocked(deathSound).mock.calls.length;
    placePlayerAtEntity(scene, target);
    const hitX = scene.getPlayer()!.x;
    const hitY = scene.getPlayer()!.y;
    scene.tick(0.05);

    // Hit counter incremented.
    expect(scene.getPlayerHitCount()).toBe(1);
    // Composed player-death juice spawned (dedicated cue + particles + layers).
    expect(scene.getPlayerDeathEffects().length).toBeGreaterThan(0);
    // Dedicated player cue played exactly once (no generic cue).
    expect(vi.mocked(deathSound).mock.calls.length).toBe(callsBefore + 1);
    // The player burst is spawned through the shared particle helper with
    // the ship colour/size and the 'player' pattern assignment (AC2).
    expect(spawnSpy).toHaveBeenCalledTimes(1);
    const playerCall = spawnSpy.mock.calls[0];
    expect(playerCall).toBeDefined();
    expect(playerCall[0]).toBe(scene);
    expect(playerCall[1]).toBeCloseTo(hitX, 0);
    expect(playerCall[2]).toBeCloseTo(hitY, 0);
    expect(playerCall[3]).toBe(SHIP_COLOR);
    expect(playerCall[4]).toBe(SHIP_SIZE);
    expect(playerCall[5]?.patterns).toEqual(['radial', 'ring']);
    expect(playerCall[5]?.registry).toBeDefined();
    // Player respawned in-place (same position and facing).
    expect(scene.getPlayer()!.x).toBeCloseTo(hitX, 0);
    expect(scene.getPlayer()!.y).toBeCloseTo(hitY, 0);
    // Invulnerability window engaged.
    expect(scene.isPlayerInvulnerable()).toBe(true);
    expect(scene.getPlayerInvulnerableRemaining()).toBeGreaterThan(0);
    // Screen shake fired exactly once by the composed helper.
    expect(shakeSpy).toHaveBeenCalledTimes(1);
  });

  it('F9 — applyPlayerHit plays only the dedicated cue and registers juice (no generic cue)', async () => {
    vi.restoreAllMocks();
    const scene = await bootWithPlayer();
    const player = scene.getPlayer()!;
    const deathSound = vi.spyOn(effectsModule, 'playPlayerDestructionSound');
    const genericSound = vi.spyOn(effectsModule, 'playDestructionSound');
    const spawnSpy = vi.spyOn(explosionModule, 'spawnExplosionParticles');
    const shakeSpy = vi
      .spyOn(scene.cameras.main, 'shake')
      .mockImplementation(() => scene.cameras.main as never);

    // Drive the shared VFX/respawn method directly so no enemy destruction
    // can add an unrelated generic cue to the assertion.
    (scene as unknown as { applyPlayerHit(p: Player): void }).applyPlayerHit(player);

    expect(deathSound).toHaveBeenCalledTimes(1);
    expect(genericSound).not.toHaveBeenCalled();
    expect(spawnSpy).toHaveBeenCalledTimes(1);
    expect(shakeSpy).toHaveBeenCalledTimes(1);
    expect(scene.getPlayerDeathEffects().length).toBeGreaterThan(0);
  });

  it('AC4 — SHUTDOWN destroys active player particle Graphics; restart leaks none', async () => {
    const scene = await bootWithPlayer();
    const target = scene.formationEntities[0];

    placePlayerAtEntity(scene, target);
    scene.tick(0.05);

    // A player juice burst is active and registered for teardown.
    const active = scene.getPlayerDeathEffects();
    expect(active.length).toBeGreaterThan(0);

    // Simulate the Phaser stop/restart vector.
    scene.events.emit(Phaser.Scenes.Events.SHUTDOWN);
    expect(scene.getPlayerDeathEffects()).toHaveLength(0);

    // Restarting the same instance must not throw and must start clean.
    expect(() => scene.create()).not.toThrow();
    expect(scene.getPlayerDeathEffects()).toHaveLength(0);
    expect(() => scene.tick(0.016)).not.toThrow();
  });

  it('AC2 — player-vs-enemy collision while invulnerable does not trigger another hit', async () => {
    const scene = await bootWithPlayer();
    const target = scene.formationEntities[1];

    // Directly set the invulnerability window so the player-vs-enemy-body
    // collision below is ignored. (Enemy-bullet → player collision would
    // also work, but the stub has no enemy fire.)
    (scene as any).invulnerable = 1.0;
    (scene as any).blinkPhase = 0;

    // Now push the player into a different enemy — should be ignored due to invulnerability.
    placePlayerAtEntity(scene, target);
    const hitCountBefore = scene.getPlayerHitCount();
    const aliveBefore = scene.aliveCount;
    scene.tick(0.05);

    expect(scene.getPlayerHitCount()).toBe(hitCountBefore);
    expect(scene.aliveCount).toBe(aliveBefore); // enemy NOT destroyed
    expect(target.alive).toBe(true);
  });

  it('AC3 — collision uses the entity hit radius from getHitRadius()', async () => {
    // Use a custom (small) entity hit radius via getHitRadius().
    const smallRadius = 5;
    booted = await reuse.boot([
      makeStubScene(() => [], PLAYER_SPAWN, { entityHitRadius: smallRadius }),
    ]);
    const scene = booted!.scene as BootedScene;
    const target = scene.formationEntities[0];

    const playerHull = SHIP_SIZE / 2;
    const dist = playerHull + smallRadius;
    const entityBaseX = scene.formationX + DRIFT_SPEED * 0.05 + target.offset.col * SPACING_X;

    // ── Tick 1: player just outside the collision radius ──────────
    placePlayerAtEntity(scene, target);
    const player = scene.getPlayer()!;
    player.x = entityBaseX - dist - 1;
    (player as any)._movementState.x = entityBaseX - dist - 1;
    scene.tick(0.05);
    expect(target.alive).toBe(true);

    // ── Tick 2: player just inside ────────────────────────────────
    // The entity drifts one more tick (another 2 px), so shift the
    // player right by that amount to stay just inside.
    player.x = entityBaseX + DRIFT_SPEED * 0.05 - dist + 1;
    (player as any)._movementState.x = entityBaseX + DRIFT_SPEED * 0.05 - dist + 1;
    scene.tick(0.05);
    expect(target.alive).toBe(false);
  });

  it('AC4 — playerHitCount increments on each collision', async () => {
    const scene = await bootWithPlayer(WIDE_SPACING);

    // Player starts at spawn — hit count is zero.
    expect(scene.getPlayerHitCount()).toBe(0);

    // Push into first enemy.
    const e1 = scene.formationEntities[0];
    placePlayerAtEntity(scene, e1, WIDE_SPACING);
    scene.tick(0.05);
    expect(scene.getPlayerHitCount()).toBe(1);

    // Clear the invulnerability window set by the first hit so the
    // second collision is not silently skipped.
    (scene as any).invulnerable = 0;

    // Push into second enemy.
    const e2 = scene.formationEntities[1];
    placePlayerAtEntity(scene, e2, WIDE_SPACING);
    scene.tick(0.05);
    expect(scene.getPlayerHitCount()).toBe(2);
  });

  it('AC — player misses enemy when not overlapping (no false positives)', async () => {
    const scene = await bootWithPlayer();
    const target = scene.formationEntities[0];

    const aliveBefore = target.alive;
    // Position player far outside the hit radius.
    const entityBaseX = scene.formationX + DRIFT_SPEED * 0.05 + target.offset.col * SPACING_X;
    const player = scene.getPlayer()!;
    player.x = entityBaseX - 100;
    (player as any)._movementState.x = entityBaseX - 100;
    scene.tick(0.05);

    expect(target.alive).toBe(aliveBefore);
    expect(scene.aliveCount).toBe(FORMATION_COUNT);
    expect(scene.getPlayerHitCount()).toBe(0);
  });
});

describe('GymFormationScene — power-up layer (AH-0MU44M9CA007GBTZ)', () => {
  let booted: BootedGame | null = null;

  const INTERVAL = 15;

  /** Deterministic layer: round-robin IDs, seeded placement, short interval. */
  function deterministicLayer(): PowerUpLayerConfig {
    return {
      spawner: new RoundRobinSpawner<PowerUpId>(['shield', 'bomb', 'phase_shift', 'teleport']),
      placement: new RandomAvoidingPlacement({ rng: createSeededRng(1) }),
      spawnInterval: INTERVAL,
    };
  }

  async function bootWithLayer(powerUps: PowerUpLayerConfig): Promise<BootedScene> {
    booted = await reuse.boot([
      makeStubScene(() => [], { x: 480, y: 270 }, undefined, StubEnemy, powerUps),
    ]);
    return booted.scene as BootedScene;
  }

  it('AC1 — is disabled by default (no drops without a config block)', async () => {
    booted = await reuse.boot([makeStubScene(() => [], { x: 480, y: 270 })]);
    const scene = booted.scene as BootedScene;

    expect(scene.isPowerUpLayerEnabled()).toBe(false);
    expect(scene.getPowerUpDrops()).toHaveLength(0);
    scene.tick(INTERVAL * 2);
    expect(scene.getPowerUpSpawnCount()).toBe(0);
  });

  it('AC1 — spawns exactly one drop immediately when enabled', async () => {
    const scene = await bootWithLayer(deterministicLayer());

    expect(scene.isPowerUpLayerEnabled()).toBe(true);
    expect(scene.getPowerUpDrops()).toHaveLength(1);
    expect(scene.getPowerUpSpawnCount()).toBe(1);
  });

  it('AC1 — keeps one drop at a time and re-spawns on the configured interval', async () => {
    const scene = await bootWithLayer(deterministicLayer());
    expect(scene.getPowerUpSpawnCount()).toBe(1);

    scene.tick(INTERVAL);
    expect(scene.getPowerUpDrops()).toHaveLength(1);
    expect(scene.getPowerUpSpawnCount()).toBe(2);

    scene.tick(INTERVAL);
    expect(scene.getPowerUpDrops()).toHaveLength(1);
    expect(scene.getPowerUpSpawnCount()).toBe(3);
  });

  it('AC1 — never exposes more than one drop when ticked in small steps', async () => {
    const scene = await bootWithLayer(deterministicLayer());

    for (let i = 0; i < 300; i += 1) {
      scene.tick(0.1); // 30 s total — several spawn cycles
      expect(scene.getPowerUpDrops().length).toBeLessThanOrEqual(1);
    }
  });

  it('AC2 — selects the spawn ID through the injected PowerUpSpawner', async () => {
    const scene = await bootWithLayer(deterministicLayer());

    const ids = [scene.getPowerUpDrops()[0].id];
    for (let i = 0; i < 3; i += 1) {
      scene.tick(INTERVAL);
      ids.push(scene.getPowerUpDrops()[0].id);
    }

    expect(ids).toEqual(['shield', 'bomb', 'phase_shift', 'teleport']);
  });

  it('AC3 — positions the drop through the injected placement strategy', async () => {
    const fixed: PowerUpPlacement = { place: () => ({ x: 123, y: 45 }) };
    const scene = await bootWithLayer({
      spawner: new RoundRobinSpawner<PowerUpId>(['shield']),
      placement: fixed,
      spawnInterval: INTERVAL,
    });

    const drop = scene.getPowerUpDrops()[0];
    expect(drop.x).toBe(123);
    expect(drop.y).toBe(45);
    expect(drop.graphics.x).toBe(123);
    expect(drop.graphics.y).toBe(45);
  });

  it('AC3 — never places a drop on a live enemy or the player', async () => {
    const scene = await bootWithLayer(deterministicLayer());

    // Tick to a fresh spawn each cycle so the enemy positions are final
    // for the frame in which the drop was placed.
    for (let cycle = 0; cycle < 4; cycle += 1) {
      scene.tick(INTERVAL);
      const drop = scene.getPowerUpDrops()[0];
      const bodies = scene.formationEntities
        .filter((enemy) => enemy.alive)
        .map((enemy) => stubBody(enemy.x, enemy.y, enemy.getHitRadius()));
      const player = scene.getPlayer();
      if (player) bodies.push(stubBody(player.x, player.y, SHIP_SIZE / 2));

      expect(
        isClearOfBodies(stubBody(drop.x, drop.y, POWER_UP_DROP_SIZE), bodies),
      ).toBe(true);
    }
  });

  it('AC6 — applies a live interval change via setPowerUpSpawnInterval', async () => {
    const scene = await bootWithLayer({
      ...deterministicLayer(),
      spawnInterval: 1000,
    });
    expect(scene.getPowerUpSpawnInterval()).toBe(1000);

    scene.setPowerUpSpawnInterval(5);
    expect(scene.getPowerUpSpawnInterval()).toBe(5);

    const before = scene.getPowerUpSpawnCount();
    scene.tick(20); // despawns the current drop and triggers the next spawn
    expect(scene.getPowerUpSpawnCount()).toBe(before + 1);
  });
});

describe('GymFormationScene — power-up collection, effects and HUD (AH-0MU44M9NQ0006613)', () => {
  let booted: BootedGame | null = null;

  // Long interval so cadence spawns never interfere with the assertions.
  const INTERVAL = 1000;
  const CLEAR: PowerUpPlacement = { place: () => ({ x: 10, y: 10 }) };

  async function boot(
    powerUps: PowerUpLayerConfig,
    collect: (enemy: StubEnemy, now: number) => StubBullet[] = () => [],
  ): Promise<BootedScene> {
    booted = await reuse.boot([
      makeStubScene(collect, { x: 480, y: 270 }, undefined, StubEnemy, powerUps),
    ]);
    return booted.scene as BootedScene;
  }

  function layer(id: PowerUpId, placement: PowerUpPlacement): PowerUpLayerConfig {
    return {
      spawner: new RoundRobinSpawner<PowerUpId>([id]),
      placement,
      spawnInterval: INTERVAL,
    };
  }

  it('AC1 — fly-over collection is gated at 3% scale and hull overlap', async () => {
    const scene = await boot(layer('shield', CLEAR));
    const player = scene.getPlayer()!;
    const drop = scene.spawnPowerUpDrop('shield', player.x, player.y)!;

    // Scale 0: on the ship but below the 3% collection threshold.
    expect(drop.powerUp.canCollect()).toBe(false);
    scene.tick(0.01); // 2% — still below the threshold
    expect(drop.powerUp.canCollect()).toBe(false);
    expect(scene.getPowerUpDrops()).toContain(drop);

    scene.tick(0.1); // 22% — collectible and overlapping the hull
    expect(scene.getPowerUpDrops()).not.toContain(drop);
  });

  it('AH-0MTVYCM2N002NKE4 — a drop whose hull touches the visible bubble (31 px) is collected', async () => {
    const scene = await boot(layer('shield', CLEAR));
    scene.getPlayer()!.setPosition(480, 270);

    // Full-scale boundary: hull 10 + bubble 16 × 1.4 = 32.4 px.
    const drop = scene.spawnPowerUpDrop('shield', 480 + 31, 270)!;
    for (let i = 0; i < 40; i++) drop.powerUp.advance(0.05); // full scale
    scene.tick(0.016);

    expect(scene.getPowerUpDrops()).not.toContain(drop);
    expect(scene.getEffectsRegistry().isShielded).toBe(true);
  });

  it('AH-0MTVYCM2N002NKE4 — a drop just beyond the bubble boundary (34 px) is not collected', async () => {
    const scene = await boot(layer('shield', CLEAR));
    scene.getPlayer()!.setPosition(480, 270);

    const drop = scene.spawnPowerUpDrop('shield', 480 + 34, 270)!; // 34 px > 32.4 px
    for (let i = 0; i < 40; i++) drop.powerUp.advance(0.05); // full scale
    scene.tick(0.016);

    expect(scene.getPowerUpDrops()).toContain(drop);
    expect(scene.getEffectsRegistry().isShielded).toBe(false);
  });

  it('AC2 — collecting applies the effect through the shared EffectsRegistry', async () => {
    const scene = await boot(layer('magnet', CLEAR));
    const player = scene.getPlayer()!;
    expect(scene.getEffectsRegistry().magnetEffectStacks()).toBe(0);

    scene.spawnPowerUpDrop('magnet', player.x, player.y);
    scene.tick(0.1);

    // Field pickup is now timed: 1 effective stack (one-stack radius).
    expect(scene.getEffectsRegistry().magnetEffectStacks()).toBe(1);
  });

  it('AH-0MVJ8YKR70096C6T — the shared lime thorns aura is drawn while the field is armed', async () => {
    const scene = await boot(layer('thorns', CLEAR));
    const player = scene.getPlayer()!;
    expect(scene.isThornsAuraVisible()).toBe(false);

    scene.spawnPowerUpDrop('thorns', player.x, player.y);
    scene.tick(0.1);
    expect(scene.getEffectsRegistry().thornsRemaining()).toBeGreaterThan(0);
    expect(scene.isThornsAuraVisible()).toBe(true);

    // Spend the budget: the aura clears through the same shared helper.
    while (scene.getEffectsRegistry().thornsRemaining() > 0) {
      scene.getEffectsRegistry().tryConsumeThornsRam();
    }
    scene.tick(0.1);
    expect(scene.isThornsAuraVisible()).toBe(false);
  });

  it('AH-0MWWDSBSY0025AE6 — the Chrono ring is drawn only while the window is active', async () => {
    const scene = await boot(layer('chrono', CLEAR));
    const registry = scene.getEffectsRegistry();

    scene.tick(0.01);
    expect(scene.isChronoFieldRingVisible()).toBe(false);

    registry.applyCollect('chrono');
    const ttl = registry.remaining('chrono') ?? 0;
    expect(ttl).toBeGreaterThan(0);
    scene.tick(0.01);
    expect(scene.isChronoFieldRingVisible()).toBe(true);

    // The shared tick retires the window; the ring clears on that frame.
    scene.tick(ttl + 0.01);
    expect(registry.isActive('chrono')).toBe(false);
    expect(scene.isChronoFieldRingVisible()).toBe(false);
  });

  it('AH-0MWWDSBSY0025AE6 — the Chrono ring sits beneath gameplay, never takes input, and reuses one Graphics', async () => {
    const scene = await boot(layer('chrono', CLEAR));
    const player = scene.getPlayer()!;
    const ring = scene.getChronoFieldRing()!;

    // Ground-level field boundary: beneath the ship (depth 0) and bullets (3).
    expect(ring.depth).toBeLessThan(player.depth);
    expect(ring.depth).toBeLessThan(0);
    expect(ring.input).toBeNull();

    // Per-frame drawing reuses the one scene-owned Graphics (no allocation).
    scene.getEffectsRegistry().applyCollect('chrono');
    scene.tick(0.01);
    expect(scene.getChronoFieldRing()).toBe(ring);
    scene.tick(0.01);
    expect(scene.getChronoFieldRing()).toBe(ring);
  });

  it('AH-0MWWDSBSY0025AE6 — the Chrono ring is torn down on scene shutdown', async () => {
    const scene = await boot(layer('chrono', CLEAR));
    scene.getEffectsRegistry().applyCollect('chrono');
    scene.tick(0.01);
    expect(scene.isChronoFieldRingVisible()).toBe(true);

    scene.events.emit(Phaser.Scenes.Events.SHUTDOWN);
    expect(scene.isChronoFieldRingVisible()).toBe(false);
    expect(scene.getChronoFieldRing()).toBeNull();
  });

  it('AC4 — P5 applies a fire-rate boost only, leaving movement unchanged (gym parity)', async () => {
    const scene = await boot(layer('speed_boost', CLEAR));
    const player = scene.getPlayer()!;

    // Baseline: no Speed Boost, normal fire rate and movement.
    scene.tick(0.1);
    const baseThrust = player.getMovementConfig().thrust;
    const baseMaxSpeed = player.getMovementConfig().maxSpeed;
    expect(player.getFireRateMultiplier()).toBe(1);

    // Collect Speed Boost on the ship.
    scene.spawnPowerUpDrop('speed_boost', player.x, player.y);
    scene.tick(0.1);
    expect(scene.getEffectsRegistry().fireRateMultiplier()).toBe(1.5);

    // The player section runs before drop collection each tick, so the
    // fire-rate boost lands on the following tick. Movement never budges.
    scene.tick(0.1);
    expect(player.getFireRateMultiplier()).toBe(1.5);
    expect(player.getMovementConfig().thrust).toBeCloseTo(baseThrust);
    expect(player.getMovementConfig().maxSpeed).toBeCloseTo(baseMaxSpeed);

    // Expires after 10 s → fire rate returns to normal; movement was never
    // touched.
    for (let i = 0; i < 110; i++) scene.tick(0.1); // ~11 s
    expect(scene.getEffectsRegistry().isActive('speed_boost')).toBe(false);
    scene.tick(0.1);
    expect(player.getFireRateMultiplier()).toBe(1);
    expect(player.getMovementConfig().thrust).toBeCloseTo(baseThrust);
    expect(player.getMovementConfig().maxSpeed).toBeCloseTo(baseMaxSpeed);
  });

  it('AC3 — renders the standalone HUD with lives counter and active-effect rows', async () => {
    const scene = await boot(layer('magnet', CLEAR));
    const hud = scene.getHUD();
    expect(hud).not.toBeNull();
    expect(hud!.getLivesLabel()).toBe('Lives: 3');

    const player = scene.getPlayer()!;
    scene.spawnPowerUpDrop('magnet', player.x, player.y);
    scene.tick(0.1);
    hud!.refresh();

    expect(hud!.getRows().some((row) => row.id === 'magnet')).toBe(true);
  });

  it('AC4 — P8 updates the lives counter', async () => {
    const scene = await boot(layer('extra_life', CLEAR));
    const player = scene.getPlayer()!;
    expect(scene.getEffectsRegistry().lives()).toBe(3);

    scene.spawnPowerUpDrop('extra_life', player.x, player.y);
    scene.tick(0.1);

    expect(scene.getEffectsRegistry().lives()).toBe(4);
  });

  it('AC4 — P9 permanent stacks capped at five', async () => {
    // Field pickups no longer stack; permanent stacks require the upgrade path.
    // Test the permanent path directly on the registry.
    const scene = await boot(layer('magnet', CLEAR));
    const reg = scene.getEffectsRegistry();
    for (let i = 0; i < 8; i += 1) {
      reg.applyCollect('magnet', true);
    }

    expect(reg.magnetStacks()).toBe(5);
    expect(reg.magnetEffectStacks()).toBe(5);
  });

  it('AC4 — P4 clears in-range enemy bullets without damaging enemies', async () => {
    // Spawn bullets on the ship (480, 270) so they sit inside the base
    // 120 px bomb range for the ranged clear.
    const collect = (enemy: StubEnemy) => {
      const bullet = new StubBullet(enemy.scene);
      bullet.graphics.setPosition(480, 270);
      return [bullet];
    };
    const scene = await boot(layer('bomb', CLEAR), collect);

    // Let the formation produce a batch of on-screen enemy bullets.
    scene.tick(0.05);
    expect(scene.activeBullets.length).toBeGreaterThan(0);
    const aliveBefore = scene.aliveCount;

    // Collect a Bomb on the ship — the bomb clears in-range bullets.
    const player = scene.getPlayer()!;
    const drop = scene.spawnPowerUpDrop('bomb', player.x, player.y)!;
    for (let i = 0; i < 40; i++) drop.powerUp.advance(0.05); // full scale
    scene.tick(0.05); // collection queues the pulse
    scene.tick(0.05); // the shared bomb step fires it

    expect(scene.activeBullets).toHaveLength(0);
    expect(scene.aliveCount).toBe(aliveBefore);
  });

  it('AC4 — P7 teleport spends the ready warp, moves the ship and grants P6', async () => {
    const scene = await boot(layer('teleport', CLEAR));
    const player = scene.getPlayer()!;

    // Collect a Teleport to gain the single ready warp.
    scene.spawnPowerUpDrop('teleport', player.x, player.y);
    scene.tick(0.1);

    const registry = scene.getEffectsRegistry();
    expect(registry.hasTeleport()).toBe(true);

    // Move the ship off the grid-centre fallback so the safe-spot search
    // must pick a genuinely different landing position.
    player.setPosition(300, 400);
    const beforeX = player.x;
    const beforeY = player.y;
    expect(scene.triggerTeleport()).toBe(true);

    expect(registry.hasTeleport()).toBe(false);
    expect(registry.isPhased).toBe(true);
    // Sequenced seam: the ship lands when the transit completes, not on the
    // trigger frame (parent AH-0MWW50H0B002U6XU, slice AH-0MWWDJ6HO006UUVE).
    (
      scene as unknown as { _tickTeleportSequence(dt: number): void }
    )._tickTeleportSequence(TELEPORT_TUNNEL_DURATION_SECONDS + 0.1);
    expect(Math.hypot(player.x - beforeX, player.y - beforeY)).toBeGreaterThan(0);
    expect(player.x).toBeGreaterThanOrEqual(0);
    expect(player.x).toBeLessThanOrEqual(GAME_WIDTH);
    expect(player.y).toBeGreaterThanOrEqual(0);
    expect(player.y).toBeLessThanOrEqual(GAME_HEIGHT);
  });
});

describe('GymFormationScene — weapon drops in the combat power-up layer (AH-0MU3VOQKH005YOBH)', () => {
  let booted: BootedGame | null = null;

  const INTERVAL = 1000;
  const CLEAR: PowerUpPlacement = { place: () => ({ x: 10, y: 10 }) };

  async function boot(powerUps: PowerUpLayerConfig): Promise<BootedScene> {
    booted = await reuse.boot([
      makeStubScene(() => [], { x: 480, y: 270 }, undefined, StubEnemy, powerUps),
    ]);
    return booted.scene as BootedScene;
  }

  /** A placement that drops the next drop straight on the ship. */
  function atPlayer(): PowerUpPlacement {
    return { place: (context) => ({ x: context.player.x, y: context.player.y }) };
  }

  it('AC — the default spawner includes every weapon drop in its pool', async () => {
    // No injected spawner: the scene builds the default weighted-random
    // spawner from the rules weights, which must now include weapon IDs.
    const scene = await boot({
      placement: new RandomAvoidingPlacement({ rng: createSeededRng(7) }),
      rng: createSeededRng(42),
      spawnInterval: 1,
    });

    const seen = new Set<DropId>();
    // Drive many spawn cycles through the default spawner. Each tick
    // (> 12.5 s) despawns the current drop and spawns the next.
    for (let i = 0; i < 400; i += 1) {
      scene.tick(13);
      const drop = scene.getPowerUpDrops()[0];
      if (drop) seen.add(drop.dropId);
    }

    // Every weapon drop ID must be reachable from the default pool.
    for (const weaponId of WEAPON_DROP_IDS) {
      expect(seen.has(weaponId)).toBe(true);
    }
    // Power-up IDs remain in the pool.
    expect([...seen].some((id) => !isWeaponDrop(id))).toBe(true);
  });

  it('AC — a weapon drop is rendered with the weapon icon and carries weaponDropId', async () => {
    const scene = await boot({
      spawner: new RoundRobinSpawner<DropId>(['spread']),
      placement: CLEAR,
      spawnInterval: INTERVAL,
    });

    const drop = scene.getPowerUpDrops()[0];
    expect(drop).toBeDefined();
    expect(drop.dropId).toBe('spread');
    expect(drop.weaponDropId).toBe('spread');
    expect(isWeaponDrop(drop.dropId)).toBe(true);
  });

  it('AC — collecting a weapon drop equips it through the shared EffectsRegistry', async () => {
    const scene = await boot({
      spawner: new RoundRobinSpawner<DropId>(['spread']),
      placement: atPlayer(),
      spawnInterval: INTERVAL,
    });
    const player = scene.getPlayer()!;

    // Spawn a deterministic weapon drop on the ship and collect it.
    scene.spawnPowerUpDrop('dual', player.x, player.y);
    scene.tick(0.1);

    const registry = scene.getEffectsRegistry();
    expect(registry.hasWeapon('dual')).toBe(true);
    expect(registry.activeWeapons().map((w) => w.weaponId)).toContain('dual');
    // The player ship's active set is updated so the weapon actually fires.
    expect(player.hasWeapon('dual')).toBe(true);
  });

  it('AC — an equipped weapon expires in both the registry and on the ship after 10 s', async () => {
    const scene = await boot({
      spawner: new RoundRobinSpawner<DropId>(['spread']),
      placement: atPlayer(),
      spawnInterval: 1000,
    });
    const player = scene.getPlayer()!;
    const registry = scene.getEffectsRegistry();

    scene.spawnPowerUpDrop('spread', player.x, player.y);
    scene.tick(0.1);
    expect(registry.hasWeapon('spread')).toBe(true);
    expect(player.hasWeapon('spread')).toBe(true);

    // Advance past the 10 s weapon duration.
    scene.tick(10.1);
    expect(registry.hasWeapon('spread')).toBe(false);
    expect(player.hasWeapon('spread')).toBe(false);
  });

  it('AC — the Reset drop preserves every active weapon', async () => {
    const scene = await boot({
      spawner: new RoundRobinSpawner<DropId>(['spread']),
      placement: atPlayer(),
      spawnInterval: INTERVAL,
    });
    const player = scene.getPlayer()!;
    const registry = scene.getEffectsRegistry();

    scene.spawnPowerUpDrop('spread', player.x, player.y);
    scene.spawnPowerUpDrop('rapid', player.x, player.y);
    scene.tick(0.1);
    expect(registry.activeWeapons()).toHaveLength(2);
    expect(player.hasWeapon('spread')).toBe(true);
    expect(player.hasWeapon('rapid')).toBe(true);

    scene.spawnPowerUpDrop('reset', player.x, player.y);
    scene.tick(0.1);

    // Reset drop no longer clears weapons — spread and rapid are preserved.
    expect(registry.activeWeapons()).toHaveLength(2);
    expect(player.hasWeapon('spread')).toBe(true);
    expect(player.hasWeapon('rapid')).toBe(true);
    });

    it('AC — weapon drops are positioned through the placement strategy (never on bodies)', async () => {
    const scene = await boot({
      spawner: new WeightedRandomSpawner<DropId>(
        [...WEAPON_DROP_IDS, 'shield'],
        createSeededRng(3),
      ),
      placement: new RandomAvoidingPlacement({ rng: createSeededRng(1) }),
      spawnInterval: INTERVAL,
    });

    for (let cycle = 0; cycle < 6; cycle += 1) {
      scene.tick(INTERVAL);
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
  });

  it('AC — the HUD renders active weapon rows alongside power-up rows', async () => {
    const scene = await boot({
      spawner: new RoundRobinSpawner<DropId>(['spread']),
      placement: atPlayer(),
      spawnInterval: INTERVAL,
    });
    const player = scene.getPlayer()!;
    const hud = scene.getHUD();
    expect(hud).not.toBeNull();

    scene.spawnPowerUpDrop('spread', player.x, player.y);
    scene.tick(0.1);
    hud!.refresh();

    expect(
      (
        hud as unknown as {
          list: Phaser.GameObjects.GameObject[];
        }
      ).list.some(
        (c) =>
          c instanceof Phaser.GameObjects.Text &&
          c.text.startsWith('Weapon: spread'),
      ),
    ).toBe(true);
  });

  it('AC — the HUD shows a weapon level once the weapon is upgraded', async () => {
    const scene = await boot({
      spawner: new RoundRobinSpawner<DropId>(['spread']),
      placement: atPlayer(),
      spawnInterval: INTERVAL,
    });
    const player = scene.getPlayer()!;
    const hud = scene.getHUD()!;

    scene.getEffectsRegistry().applyWeapon('spread');
    // The boot-time drop may already have granted level 1; one more
    // collection guarantees an upgrade (level ≥ 2).
    player.equipWeapon('spread');
    const level = player.getWeaponLevel('spread');
    expect(level).toBeGreaterThanOrEqual(2);
    hud.refresh();

    const texts = (
      hud as unknown as { list: Phaser.GameObjects.GameObject[] }
    ).list
      .filter((c): c is Phaser.GameObjects.Text => c instanceof Phaser.GameObjects.Text)
      .map((c) => c.text);
    expect(texts).toContain(`Weapon: spread Lvl ${level}`);
  });
});

describe('GymFormationScene — collection absorb VFX + pop SFX (AH-0MUBYXRFT005Y30S)', () => {
  let booted: BootedGame | null = null;

  const INTERVAL = 1000;
  const CLEAR: PowerUpPlacement = { place: () => ({ x: 10, y: 10 }) };

  async function boot(powerUps: PowerUpLayerConfig): Promise<BootedScene> {
    booted = await reuse.boot([
      makeStubScene(() => [], { x: 480, y: 270 }, undefined, StubEnemy, powerUps),
    ]);
    return booted.scene as BootedScene;
  }

  function layer(id: PowerUpId): PowerUpLayerConfig {
    return {
      spawner: new RoundRobinSpawner<PowerUpId>([id]),
      placement: CLEAR,
      spawnInterval: INTERVAL,
    };
  }

  it('collection starts the absorb animation and keeps the Graphics alive', async () => {
    const spawnSpy = vi.spyOn(collectAnimationModule, 'spawnCollectAnimation');
    const scene = await boot(layer('magnet'));
    const player = scene.getPlayer()!;
    const drop = scene.spawnPowerUpDrop('magnet', player.x, player.y)!;

    scene.tick(0.1);

    expect(spawnSpy).toHaveBeenCalledTimes(1);
    expect(scene.getPowerUpDrops()).not.toContain(drop);
    expect(scene.getCollectAnimations()).toHaveLength(1);
    expect(drop.graphics.active).toBe(true);
  });

  it('the absorb animation completes and destroys the drop Graphics', async () => {
    const scene = await boot(layer('magnet'));
    const player = scene.getPlayer()!;
    const drop = scene.spawnPowerUpDrop('magnet', player.x, player.y)!;

    scene.tick(0.1);
    expect(scene.getCollectAnimations()).toHaveLength(1);

    // Advance well past the ≤ 0.3 s absorb duration.
    for (let i = 0; i < 10; i++) scene.tick(0.05);

    expect(scene.getCollectAnimations()).toHaveLength(0);
    expect(drop.graphics.active).toBe(false);
  });

  it('collection plays the generic pop SFX exactly once (no re-collect)', async () => {
    const popSound = vi.spyOn(effectsModule, 'playPowerUpCollectPopSound');
    const scene = await boot(layer('magnet'));
    vi.clearAllMocks();
    const player = scene.getPlayer()!;
    scene.spawnPowerUpDrop('magnet', player.x, player.y);

    scene.tick(0.1);
    expect(popSound).toHaveBeenCalledTimes(1);

    for (let i = 0; i < 4; i++) scene.tick(0.05);
    expect(popSound).toHaveBeenCalledTimes(1);
  });
});

/**
 * Regression for the parent bug AH-0MUHM66ES0027QQV: the enemy gym
 * (`GymFormationScene`, base of `GymFodderEnemies`/`GymBoss`/`GymMinerals`)
 * recorded Shield/Phase Shift in the shared `EffectsRegistry` but never consulted it in
 * the shared hit path, so the player still took hits. These tests pin the
 * expected enemy-gym behaviour and are the red-to-green proof for the
 * shared-gating fix.
 */
describe('GymFormationScene — P3 shield / P6 phase hit-gating (AH-0MUHM66ES0027QQV)', () => {
  let booted: BootedGame | null = null;

  const PLAYER_SPAWN = { x: 480, y: 270 };
  const INTERVAL = 1000;
  const CLEAR: PowerUpPlacement = { place: () => ({ x: 10, y: 10 }) };

  /**
   * Boots a stub formation scene with the player + power-up layer enabled
   * and a one-shot parked enemy bullet, so a registered hit can be placed
   * deterministically on the ship (mirrors the collision suite's
   * `bootParked`). Auto-fire is disabled so a freshly spawned player bullet
   * cannot intercept the parked enemy bullet in the shared bullet-vs-bullet
   * pass before it reaches the player.
   */
  async function bootGated(id: PowerUpId): Promise<{
    scene: BootedScene;
    parkAt: { x: number; y: number };
    armed: () => void;
  }> {
    let armedFlag = false;
    const parkAt = { x: 0, y: 0 };

    const collect = (enemy: StubEnemy): StubBullet[] => {
      if (!armedFlag) return [];
      armedFlag = false; // one-shot
      const bullet = new StubBullet(enemy.scene, 0, 0, 999);
      bullet.graphics.setPosition(parkAt.x, parkAt.y);
      return [bullet];
    };

    const powerUps: PowerUpLayerConfig = {
      spawner: new RoundRobinSpawner<PowerUpId>([id]),
      placement: CLEAR,
      spawnInterval: INTERVAL,
    };
    booted = await reuse.boot([
      makeStubScene(collect, PLAYER_SPAWN, undefined, StubEnemy, powerUps),
    ]);
    const scene = booted.scene as BootedScene;
    vi.spyOn(scene.getPlayer()!, 'tryFire').mockReturnValue([]);
    return {
      scene,
      parkAt,
      armed: () => {
        armedFlag = true;
      },
    };
  }

  /** Drops a power-up on the ship and ticks once so it is collected. */
  function collectOnShip(scene: BootedScene, id: PowerUpId): void {
    const player = scene.getPlayer()!;
    scene.spawnPowerUpDrop(id, player.x, player.y);
    scene.tick(0.1);
  }

  /** Parks the player on an entity's post-tick position (formation drift aware). */
  function placePlayerAtEntity(scene: BootedScene, entity: FormationSceneEntity): void {
    const player = scene.getPlayer()!;
    const postTickX =
      scene.formationX + DRIFT_SPEED * 0.05 + entity.offset.col * SPACING_X;
    const postTickY = scene.formationY + entity.offset.row * SPACING_Y;
    player.setPosition(postTickX, postTickY);
    (player as unknown as { _movementState: unknown })._movementState = {
      x: postTickX,
      y: postTickY,
      vx: 0,
      vy: 0,
      facing: 0,
    };
  }

  it('AC1 — P6 phase shift makes the gym player immune to enemy bullets; the next hit lands after it expires', async () => {
    const { scene, parkAt, armed } = await bootGated('phase_shift');
    const player = scene.getPlayer()!;

    collectOnShip(scene, 'phase_shift');
    expect(scene.getEffectsRegistry().updateDanger(true, 0.05)).toBe('phase_shift');
    expect(scene.getEffectsRegistry().isPhased).toBe(true);
    expect(scene.getPlayerHitCount()).toBe(0);

    // An enemy bullet parked on the ship is ignored while phased.
    parkAt.x = player.x;
    parkAt.y = player.y;
    armed();
    scene.tick(0.05);
    expect(scene.getPlayerHitCount()).toBe(0);
    expect(scene.isPlayerInvulnerable()).toBe(false);

    // The parked bullet is long-lived and still live. Wait out the 1.5 s
    // phase window; the same bullet then lands normally.
    for (let i = 0; i < 20; i += 1) scene.tick(0.1); // 2 s
    expect(scene.getEffectsRegistry().isPhased).toBe(false);
    expect(scene.getPlayerHitCount()).toBe(1);
    expect(scene.isPlayerInvulnerable()).toBe(true);
  });

  it('AC1 — P6 phase shift also blocks enemy body contact in the gym', async () => {
    const { scene } = await bootGated('phase_shift');
    collectOnShip(scene, 'phase_shift');
    expect(scene.getEffectsRegistry().updateDanger(true, 0.05)).toBe('phase_shift');
    expect(scene.getEffectsRegistry().isPhased).toBe(true);

    const target = scene.formationEntities[0];
    placePlayerAtEntity(scene, target);
    scene.tick(0.05);

    // No hit and the enemy survives — the player passed straight through.
    expect(scene.getPlayerHitCount()).toBe(0);
    expect(target.alive).toBe(true);
    expect(scene.aliveCount).toBe(FORMATION_COUNT);
  });

  it('AC2 — P3 shield absorbs exactly one hit in the gym; the next hit lands after the invulnerability window', async () => {
    const { scene, parkAt, armed } = await bootGated('shield');
    const player = scene.getPlayer()!;

    collectOnShip(scene, 'shield');
    expect(scene.getEffectsRegistry().isShielded).toBe(true);

    // First hit: absorbed — no hit counted, shield consumed, the post-hit
    // invulnerability window starts.
    parkAt.x = player.x;
    parkAt.y = player.y;
    armed();
    scene.tick(0.05);
    expect(scene.getPlayerHitCount()).toBe(0);
    expect(scene.getEffectsRegistry().isShielded).toBe(false);
    expect(scene.isPlayerInvulnerable()).toBe(true);

    // Wait out the invulnerability window, then the following hit lands.
    for (let i = 0; i < 20; i += 1) scene.tick(0.2); // 4 s
    expect(scene.isPlayerInvulnerable()).toBe(false);

    parkAt.x = player.x;
    parkAt.y = player.y;
    armed();
    scene.tick(0.05);
    expect(scene.getPlayerHitCount()).toBe(1);
  });

  it('AC4 — P3 shield renders the shared bubble in the gym and clears it when the shield pops', async () => {
    const { scene, parkAt, armed } = await bootGated('shield');
    const player = scene.getPlayer()!;

    expect(scene.isShieldBubbleVisible()).toBe(false);

    collectOnShip(scene, 'shield');
    expect(scene.getEffectsRegistry().isShielded).toBe(true);
    expect(scene.isShieldBubbleVisible()).toBe(true);

    // Absorbing the hit pops the shield and clears the bubble.
    parkAt.x = player.x;
    parkAt.y = player.y;
    armed();
    scene.tick(0.05);
    expect(scene.getEffectsRegistry().isShielded).toBe(false);
    expect(scene.isShieldBubbleVisible()).toBe(false);
  });

  it('AC4 — P6 applies the shared phase-ghost alpha and restores it on expiry', async () => {
    const { scene } = await bootGated('phase_shift');
    const player = scene.getPlayer()!;

    collectOnShip(scene, 'phase_shift');
    scene.getEffectsRegistry().updateDanger(true, 0.05);
    expect(scene.getEffectsRegistry().isPhased).toBe(true);
    // The shared visuals pass applies the ghost alpha on the next tick.
    scene.tick(0.016);
    expect(scene.isPhaseGhostActive()).toBe(true);
    expect(player.alpha).toBeCloseTo(PHASE_GHOST_ALPHA);

    // Expiry (1.5 s phase duration) restores full alpha.
    for (let i = 0; i < 20; i += 1) scene.tick(0.1); // 2 s
    expect(scene.isPhaseGhostActive()).toBe(false);
    expect(player.alpha).toBe(1);
  });

  it('AC4 — the shared visual update is safe when the scene has no player', async () => {
    const powerUps: PowerUpLayerConfig = {
      spawner: new RoundRobinSpawner<PowerUpId>(['shield']),
      placement: CLEAR,
      spawnInterval: INTERVAL,
    };
    booted = await reuse.boot([
      makeStubScene(() => [], undefined, undefined, StubEnemy, powerUps),
    ]);
    const scene = booted.scene as BootedScene;

    expect(scene.getPlayer()).toBeNull();
    expect(() => scene.tick(0.1)).not.toThrow();
    expect(scene.isShieldBubbleVisible()).toBe(false);
  });
});

// ── Shared mineral kill-drop wiring (AH-0MUHMT5JC004WRSB, AC2) ──────

/**
 * Non-asteroid gym entity backed by the real mineral-absorbing `BaseEnemy`,
 * so the gym test exercises the production re-drop rule (never a re-impl).
 */
class MineralTestEnemy extends BaseEnemy implements FormationSceneEntity {
  constructor(scene: Phaser.Scene, offset: FormationOffset) {
    super(scene, 0, 0, { formationOffset: offset, size: 16, color: 0x00ff00 });
  }

  protected getExplosionPatternName(): string {
    return 'scout';
  }

  protected _drawBody(): void {
    // No body needed for the kill-drop contract.
  }

  applyFormationPosition(
    baseX: number,
    baseY: number,
    _dt: number,
    spacingX: number,
    spacingY: number,
  ): void {
    this.setPosition(
      baseX + this.offset.col * spacingX,
      baseY + this.offset.row * spacingY,
    );
  }
}

const MINERAL_GYM_CONFIG: EnemyFormationConfig<MineralTestEnemy, StubBullet> = {
  sceneKey: 'MineralKillDropGym',
  count: 1,
  spacingX: 20,
  spacingY: 20,
  driftSpeed: 0,
  startX: GAME_WIDTH * 0.25,
  startY: GAME_HEIGHT * 0.5,
  statusLabel: 'mineral',
  hintText: 'mineral kill-drop test gym',
  buildOffsets: () => [{ row: 0, col: 0 }],
  createEntity: (scene, x, y, offset) => {
    const enemy = new MineralTestEnemy(scene, offset);
    enemy.setPosition(x, y);
    return enemy;
  },
  collectBullets: () => [],
};

class MineralKillDropGym extends GymFormationScene<
  MineralTestEnemy,
  StubBullet
> {
  constructor() {
    super(MINERAL_GYM_CONFIG);
  }
}

describe('GymFormationScene — shared mineral kill-drop wiring (AC1/AC2)', () => {
  let booted: BootedGame | null = null;

  async function bootMineralGym(): Promise<MineralKillDropGym> {
    booted = await reuse.boot([MineralKillDropGym]);
    return booted.scene as MineralKillDropGym;
  }

  /** Empties the seeded field without involving a player. */
  function clearField(scene: MineralKillDropGym): void {
    for (const mineral of scene.getMinerals()) mineral.handleOverlap('player');
    scene.tick(0.016);
  }

  it('a non-asteroid enemy re-drops the shared rule output on destruction (AC2)', async () => {
    const scene = await bootMineralGym();
    const enemy = scene.formationEntities[0];
    clearField(scene);
    expect(scene.getMinerals()).toHaveLength(0);

    // Below `MINERAL_DEPOSIT_THRESHOLD` after doubling so the ordinary
    // scatter applies: 2 absorbed → 2 × round(2 + bonus) = 4 or 6.
    for (let i = 0; i < 2; i += 1) enemy.collectMineral();
    const collected = enemy.mineralCount;
    expect(collected).toBe(2);

    // Inject a deterministic RNG for the re-drop, then destroy the enemy
    // through the EXPLODE path (which bypasses `onEnemyDestroyed`).
    scene.setSceneRng(createSeededRng(5));
    const expected = enemy.mineralRedropCount(createSeededRng(5));
    expect(expected).toBeGreaterThan(0);

    const ex = enemy.x;
    const ey = enemy.y;
    scene.explodeRandom();

    const minerals = scene.getMinerals();
    expect(minerals).toHaveLength(expected);
    for (const mineral of minerals) {
      expect(
        Math.hypot(mineral.x - ex, mineral.y - ey),
      ).toBeLessThanOrEqual(MINERAL_REDROP_SCATTER_RADIUS);
    }
  });

  it('a wreck resolving at least the threshold leaves one red deposit (AH-0MVJ79739008396I)', async () => {
    const scene = await bootMineralGym();
    const enemy = scene.formationEntities[0];
    clearField(scene);
    // Zero the tally so the precondition is deterministic (the boot loop can
    // let the lone enemy absorb a seeded mineral before `clearField`).
    (enemy as unknown as { _mineralCount: number })._mineralCount = 0;

    // Five absorbed → 2 × round(5 + 0.25) = 10 = the threshold.
    for (
      let i = 0;
      i < MINERAL_DEPOSIT_THRESHOLD / MINERAL_DROP_MULTIPLIER;
      i += 1
    )
      enemy.collectMineral();
    expect(enemy.mineralRedropCount(() => 0)).toBe(MINERAL_DEPOSIT_THRESHOLD);

    // rng() = 0 keeps the resolved count at exactly the threshold.
    scene.setSceneRng(() => 0);
    const ex = enemy.x;
    const ey = enemy.y;
    scene.explodeRandom();

    const minerals = scene.getMinerals();
    // The deposit replaces the whole payout: one dot, no gold scatter.
    expect(minerals).toHaveLength(1);
    expect(minerals[0].color).toBe(MINERAL_DEPOSIT_COLOR);
    expect(minerals[0].value).toBe(MINERAL_DEPOSIT_VALUE);
    expect(minerals[0].x).toBe(ex);
    expect(minerals[0].y).toBe(ey);
  });

  it('an active Salvage bonus folds into the deposit threshold and suppresses the orange scatter (AC7)', async () => {
    const scene = await bootMineralGym();
    const enemy = scene.formationEntities[0];
    clearField(scene);

    // Deterministic base tally (the boot loop can leave a stray absorption).
    (enemy as unknown as { _mineralCount: number })._mineralCount = 0;

    const registry = scene.getEffectsRegistry();
    for (let i = 0; i < 8; i += 1) registry.applyCollect('salvage', true);
    const bonus = registry.salvageBonusMinerals();
    expect(bonus).toBeGreaterThan(0);

    // The base tally only reaches the threshold with the bounty's help.
    // Doubling means fewer absorbed minerals are needed: pick the smallest
    // count whose doubled re-drop plus the bonus reaches the threshold.
    const absorbed = Math.max(
      0,
      Math.ceil(
        (MINERAL_DEPOSIT_THRESHOLD - bonus) / MINERAL_DROP_MULTIPLIER,
      ),
    );
    for (let i = 0; i < absorbed; i += 1) enemy.collectMineral();
    scene.setSceneRng(() => 0);

    scene.explodeRandom();

    const minerals = scene.getMinerals();
    expect(minerals).toHaveLength(1);
    expect(minerals[0].color).toBe(MINERAL_DEPOSIT_COLOR);
    expect(minerals[0].value).toBe(MINERAL_DEPOSIT_VALUE);
    // Exactly one payout shape: no orange bounty dots alongside the deposit.
    expect(minerals.some((m) => m.color === MINERAL_SALVAGE_COLOR)).toBe(false);
    expect(minerals.some((m) => m.color === MINERAL_COLOR)).toBe(false);
  });

  it('an enemy that absorbed nothing may occasionally drop a mineral (AC2)', async () => {
    const scene = await bootMineralGym();
    const enemy = scene.formationEntities[0];
    clearField(scene);
    // The ~150 ms boot loop can let the lone enemy absorb a seeded mineral
    // before `clearField` runs. `clearField` only collects the remaining
    // field, so the enemy could still hold 1–2 minerals; the shared additive
    // re-drop rule then returns ≥ 1 and this "absorbed nothing" case failed
    // intermittently (AH-0MUNVTUJ2002E62V). Zero the tally so the
    // precondition is explicit and deterministic.
    (
      enemy as unknown as { _mineralCount: number }
    )._mineralCount = 0;
    expect(enemy.mineralCount).toBe(0);

    scene.explodeRandom();

    // Doubled: 2 × round(0 + bonus) is 0 or 2 — never one mineral.
    const minerals = scene.getMinerals();
    expect([0, 2]).toContain(minerals.length);
  });

  it('Salvage bonus drops render orange while ordinary drops stay gold (AH-0MVJ72I8O0009T09)', async () => {
    const scene = await bootMineralGym();
    const enemy = scene.formationEntities[0];
    clearField(scene);
    // Pin the base re-drop out of the way so the colour split is unambiguous.
    (
      enemy as unknown as { _mineralCount: number }
    )._mineralCount = 0;

    // Level Salvage up (permanent, so the window never expires mid-test).
    const registry = scene.getEffectsRegistry();
    for (let i = 0; i < 8; i += 1) registry.applyCollect('salvage', true);
    const bonus = registry.salvageBonusMinerals();
    expect(bonus).toBeGreaterThanOrEqual(3);

    const ex = enemy.x;
    const ey = enemy.y;
    scene.explodeRandom();

    const minerals = scene.getMinerals();
    const orange = minerals.filter((m) => m.color === MINERAL_SALVAGE_COLOR);
    // The gym pays out exactly the same bounty as the game, in the same colour.
    expect(orange).toHaveLength(bonus);
    // Everything else on the field is still the ordinary gold.
    expect(minerals.filter((m) => m.color !== MINERAL_SALVAGE_COLOR)).toEqual(
      minerals.filter((m) => m.color === MINERAL_COLOR),
    );
    for (const drop of orange) {
      expect(
        Math.hypot(drop.x - ex, drop.y - ey),
      ).toBeLessThanOrEqual(MINERAL_REDROP_SCATTER_RADIUS);
    }
  });

  it('no Salvage window means no orange mineral on a gym kill (AH-0MVJ72I8O0009T09)', async () => {
    const scene = await bootMineralGym();
    clearField(scene);

    expect(scene.getEffectsRegistry().salvageBonusMinerals()).toBe(0);
    scene.explodeRandom();

    expect(
      scene.getMinerals().some((m) => m.color === MINERAL_SALVAGE_COLOR),
    ).toBe(false);
  });
});

describe('GymFormationScene — Diver attack-end re-anchor (AH-0MUAYB957002EMYV)', () => {
  let booted: BootedGame | null = null;

  async function bootReanchorGym(): Promise<GymFormationScene<StubEnemy, StubBullet>> {
    booted = await reuse.boot([
      makeStubScene(() => [], undefined, undefined, ReanchorStubEnemy),
    ]);
    return booted.scene as GymFormationScene<StubEnemy, StubBullet>;
  }

  /** The stub entities, typed with the re-anchor seam. */
  function entities(
    scene: GymFormationScene<StubEnemy, StubBullet>,
  ): ReanchorStubEnemy[] {
    return scene.formationEntities as ReanchorStubEnemy[];
  }

  it('AC1 — the formation base advances unconditionally (a pending request never freezes the drift)', async () => {
    const scene = await bootReanchorGym();
    const [first] = entities(scene);
    first.requestReanchor({ offset: { ...first.offset }, x: 500, y: 300 });

    const before = scene.formationX;
    scene.tick(0.5);
    const after = scene.formationX;
    expect(after).not.toBe(before);

    // The next tick keeps drifting at the configured rate — no lingering hold.
    scene.tick(0.5);
    expect(scene.formationX).toBeCloseTo(after + DRIFT_SPEED * 0.5, 5);
  });

  it('AC1/AC2/AC3 — re-anchors the Diver group so the requester lands on the attack end, then every Diver eases to its new slot', async () => {
    const scene = await bootReanchorGym();
    const all = entities(scene);
    const requester = all[2];

    const attackEnd = { x: 517, y: 121 };
    requester.requestReanchor({
      offset: { ...requester.offset },
      x: attackEnd.x,
      y: attackEnd.y,
    });

    // The re-anchor frame: the Diver-group origin re-bases so the requester's
    // slot coincides with the attack end.
    scene.tick(0.25);
    expect(scene.diverFormationX + requester.offset.col * SPACING_X).toBeCloseTo(attackEnd.x, 5);
    expect(scene.diverFormationY + requester.offset.row * SPACING_Y).toBeCloseTo(attackEnd.y, 5);

    // At 0.25 s (< glide duration) the rendered position is still gliding:
    // it has not yet snapped to the re-anchored slot.
    expect(requester.x).not.toBeCloseTo(
      scene.diverFormationX + requester.offset.col * SPACING_X,
      5,
    );

    // On completion every Diver sits exactly on its live (drifted) slot — the
    // Diver group's relative offsets are preserved.
    scene.tick(FORMATION_GLIDE_SECONDS);
    for (const entity of all) {
      expect(entity.x).toBeCloseTo(scene.diverFormationX + entity.offset.col * SPACING_X, 5);
      expect(entity.y).toBeCloseTo(scene.diverFormationY + entity.offset.row * SPACING_Y, 5);
    }
  });

  it('AC3 — the re-anchor follows the requested position, not a fixed screen point', async () => {
    const scene = await bootReanchorGym();
    const [requester] = entities(scene);

    const first = { x: 300, y: 120 };
    requester.requestReanchor({
      offset: { ...requester.offset },
      x: first.x,
      y: first.y,
    });
    scene.tick(0.25);
    expect(scene.diverFormationX + requester.offset.col * SPACING_X).toBeCloseTo(first.x, 5);
    expect(scene.diverFormationY + requester.offset.row * SPACING_Y).toBeCloseTo(first.y, 5);
    // Let the first glide finish before re-requesting, so the second request
    // starts from a settled formation.
    scene.tick(FORMATION_GLIDE_SECONDS);

    // A second request at a different position re-anchors there instead.
    const second = { x: 640, y: 90 };
    requester.requestReanchor({
      offset: { ...requester.offset },
      x: second.x,
      y: second.y,
    });
    scene.tick(0.25);
    expect(scene.diverFormationX + requester.offset.col * SPACING_X).toBeCloseTo(second.x, 5);
    expect(scene.diverFormationY + requester.offset.row * SPACING_Y).toBeCloseTo(second.y, 5);
  });

  it('AC1 — the glide eases: the first frame is strictly between the pre-anchor position and the final slot', async () => {
    const scene = await bootReanchorGym();
    const [requester] = entities(scene);
    const from = { x: requester.x, y: requester.y };

    requester.requestReanchor({ offset: { ...requester.offset }, x: 500, y: 300 });

    // First frame of the glide (dt < duration): the entity has moved toward
    // the slot but has not reached it (strictly between old and new).
    scene.tick(0.1);
    const slotX = scene.diverFormationX + requester.offset.col * SPACING_X;
    const slotY = scene.diverFormationY + requester.offset.row * SPACING_Y;
    expect(requester.x).toBeGreaterThan(Math.min(from.x, slotX));
    expect(requester.x).toBeLessThan(Math.max(from.x, slotX));
    expect(requester.y).toBeGreaterThan(Math.min(from.y, slotY));
    expect(requester.y).toBeLessThan(Math.max(from.y, slotY));
    expect(requester.x).not.toBeCloseTo(slotX, 5);

    // Completion: exactly on the live slot after the glide duration.
    scene.tick(FORMATION_GLIDE_SECONDS);
    expect(requester.x).toBeCloseTo(scene.diverFormationX + requester.offset.col * SPACING_X, 5);
    expect(requester.y).toBeCloseTo(scene.diverFormationY + requester.offset.row * SPACING_Y, 5);
  });

  it('AC4 — the glide tracks the live (drifting) slot, not the re-anchor-time snapshot', async () => {
    const scene = await bootReanchorGym();
    const [requester] = entities(scene);

    requester.requestReanchor({ offset: { ...requester.offset }, x: 500, y: 300 });

    // First frame begins the glide; snapshot the re-anchor-time slot.
    scene.tick(0.05);
    const snapshotX = scene.diverFormationX + requester.offset.col * SPACING_X;

    // Finish the glide across several small frames while the base drifts.
    for (let i = 0; i < 5; i++) scene.tick(0.1);

    const driftedSlotX = scene.diverFormationX + requester.offset.col * SPACING_X;
    // The base drifted after the snapshot, so the landing follows the drifted
    // slot rather than the stale snapshot.
    expect(driftedSlotX).toBeGreaterThan(snapshotX);
    expect(requester.x).toBeCloseTo(driftedSlotX, 5);
  });

  it('AC4 — a formation with no request drifts exactly as before', async () => {
    const scene = await bootReanchorGym();
    const before = scene.formationX;
    scene.tick(0.5);
    expect(scene.formationX).toBeCloseTo(before + DRIFT_SPEED * 0.5, 5);
  });

  it('AC6 — no-Diver control: a formation without the re-anchor seam drifts exactly as before', async () => {
    // A true no-Diver control: none of the entities exposes the re-anchor
    // seam, so there is nothing that could request a re-anchor. The drift
    // must advance at exactly the configured rate and the vertical base must
    // stay pinned — no re-anchor is applied anywhere.
    booted = await reuse.boot([makeStubScene(() => [])]);
    const scene = booted.scene as GymFormationScene<StubEnemy, StubBullet>;
    const all = scene.formationEntities as StubEnemy[];
    expect(all.length).toBeGreaterThan(0);
    for (const entity of all) {
      expect(
        (entity as unknown as { consumeFormationReanchor?: unknown })
          .consumeFormationReanchor,
      ).toBeUndefined();
    }

    const beforeX = scene.formationX;
    const beforeY = scene.formationY;
    scene.tick(0.5);

    // The base advances at exactly the configured drift rate; the vertical
    // base is untouched by any re-anchor.
    expect(scene.formationX).toBeCloseTo(beforeX + DRIFT_SPEED * 0.5, 5);
    expect(scene.formationY).toBeCloseTo(beforeY, 5);

    // Every unit sits on its drifted slot — no shift beyond the drift.
    for (const entity of all) {
      expect(entity.x).toBeCloseTo(
        scene.formationX + entity.offset.col * SPACING_X,
        5,
      );
      expect(entity.y).toBeCloseTo(
        scene.formationY + entity.offset.row * SPACING_Y,
        5,
      );
    }
  });

  async function bootMixedReanchorGym(): Promise<GymFormationScene<StubEnemy, StubBullet>> {
    // A mixed formation: only the first slot exposes the re-anchor seam
    // (mirrors a Diver among non-Diver enemies).
    const config: EnemyFormationConfig<StubEnemy, StubBullet> = {
      sceneKey: 'MixedReanchorStubFormation',
      count: FORMATION_COUNT,
      spacingX: SPACING_X,
      spacingY: SPACING_Y,
      driftSpeed: DRIFT_SPEED,
      startX: START_X,
      startY: START_Y,
      statusLabel: 'mixed',
      hintText: 'mixed stub gym',
      buildOffsets: vOffsets,
      createEntity: (scene, x, y, offset) => {
        const enemy =
          offset.row === 0 && offset.col === 0
            ? new ReanchorStubEnemy(scene, offset)
            : new StubEnemy(scene, offset);
        enemy.setPosition(x, y);
        return enemy;
      },
      collectBullets: () => [],
    };
    const Mixed = class extends GymFormationScene<StubEnemy, StubBullet> {
      constructor() {
        super(config);
      }
    };
    booted = await reuse.boot([Mixed]);
    return booted.scene as GymFormationScene<StubEnemy, StubBullet>;
  }

  it('AC5 — only re-anchor-capable (Diver) entities move; all other enemies stay put', async () => {
    const scene = await bootMixedReanchorGym();
    const all = scene.formationEntities as StubEnemy[];
    const requester = all[0] as ReanchorStubEnemy;

    const before = all.map((e) => ({ x: e.x, y: e.y }));
    const attackEnd = { x: requester.x + 180, y: requester.y + 90 };
    requester.requestReanchor({
      offset: { ...requester.offset },
      x: attackEnd.x,
      y: attackEnd.y,
    });

    scene.tick(0.1);

    // Non-Divers are untouched by the re-anchor: on the first frame they only
    // keep drifting on X at the configured rate, and their Y is unchanged.
    const driftDx = DRIFT_SPEED * 0.1;
    for (let i = 1; i < all.length; i++) {
      expect(all[i].x).toBeCloseTo(before[i].x + driftDx, 5);
      expect(all[i].y).toBeCloseTo(before[i].y, 5);
    }

    // The requester glides: at 0.1 s (< glide duration) it is strictly between
    // its pre-anchor position and the attack end on both axes.
    expect(requester.x).toBeGreaterThan(Math.min(before[0].x, attackEnd.x));
    expect(requester.x).toBeLessThan(Math.max(before[0].x, attackEnd.x));
    expect(requester.y).toBeGreaterThan(Math.min(before[0].y, attackEnd.y));
    expect(requester.y).toBeLessThan(Math.max(before[0].y, attackEnd.y));

    // On completion the requester is exactly on its re-anchored slot...
    scene.tick(FORMATION_GLIDE_SECONDS);
    expect(requester.x).toBeCloseTo(
      scene.diverFormationX + requester.offset.col * SPACING_X,
      5,
    );
    expect(requester.y).toBeCloseTo(
      scene.diverFormationY + requester.offset.row * SPACING_Y,
      5,
    );

    // ...and the non-Divers keep only their own drift — never the Diver delta.
    const totalDriftDx = DRIFT_SPEED * (0.1 + FORMATION_GLIDE_SECONDS);
    for (let i = 1; i < all.length; i++) {
      expect(all[i].x).toBeCloseTo(before[i].x + totalDriftDx, 4);
      expect(all[i].y).toBeCloseTo(before[i].y, 5);
    }
  });
});

describe('GymFormationScene — restart/teardown parity (AH-0MUII3FYN0072QRT, gap 10)', () => {
  let booted: BootedGame | null = null;

  async function bootWithPlayer(): Promise<BootedScene> {
    booted = await reuse.boot([
      makeStubScene(() => [], { x: 480, y: 270 }),
    ]);
    return booted!.scene as BootedScene;
  }

  it('AC1 — a same-instance stop/restart clears every applied effect (no stale permanent effects)', async () => {
    const scene = await bootWithPlayer();
    const registry = scene.getEffectsRegistry();

    // Apply one of every category the registry can hold — all permanent so
    // a timer expiry could never be mistaken for the reset under test.
    registry.applyCollect('magnet', true); // permanent magnet stack
    registry.applyCollect('speed_boost', true); // permanent speed boost
    registry.applyWeapon('spread', true); // permanent weapon
    registry.applyCollect('teleport'); // teleport readiness (single-use)

    expect(registry.magnetStacks()).toBe(1);
    expect(registry.isActive('speed_boost')).toBe(true);
    expect(registry.activeWeapons()).toHaveLength(1);
    expect(registry.hasTeleport()).toBe(true);

    // The gym-index restart vector: stop (SHUTDOWN teardown) then create()
    // on the SAME scene instance.
    scene.events.emit(Phaser.Scenes.Events.SHUTDOWN);
    expect(registry.activeEffects()).toHaveLength(0);
    expect(registry.activeWeapons()).toHaveLength(0);
    expect(registry.magnetStacks()).toBe(0);
    expect(registry.hasTeleport()).toBe(false);

    // Apply again before restart so this also proves `create()` resets the
    // registry, not only `SHUTDOWN`.
    registry.applyCollect('magnet', true);
    expect(registry.magnetStacks()).toBe(1);

    expect(() => scene.create()).not.toThrow();
    const restarted = scene.getEffectsRegistry();
    // The gym keeps one registry instance and clears it — no reallocation.
    expect(restarted).toBe(registry);
    expect(restarted.activeEffects()).toHaveLength(0);
    expect(restarted.activeWeapons()).toHaveLength(0);
    expect(restarted.magnetStacks()).toBe(0);
    expect(restarted.hasTeleport()).toBe(false);
    expect(restarted.isShielded).toBe(false);
    expect(restarted.isPhased).toBe(false);
    expect(restarted.lives()).toBe(3);
  });

  it('AC1 — a power-up-enabled gym restart keeps its HUD bound to the same, freshly-reset registry', async () => {
    booted = await reuse.boot([
      makeStubScene(() => [], { x: 480, y: 270 }, undefined, StubEnemy, {}),
    ]);
    const scene = booted!.scene as BootedScene;
    const registry = scene.getEffectsRegistry();
    expect(scene.isPowerUpLayerEnabled()).toBe(true);

    registry.applyCollect('shield', true);
    expect(registry.isShielded).toBe(true);

    scene.events.emit(Phaser.Scenes.Events.SHUTDOWN);
    expect(() => scene.create()).not.toThrow();

    expect(scene.getEffectsRegistry()).toBe(registry);
    expect(registry.isShielded).toBe(false);
    expect(scene.getHUD()).not.toBeNull();
  });

  it('AC2 — teardown clears every scene-owned object category (no leaks)', async () => {
    const scene = await bootWithPlayer();
    const player = scene.getPlayer()!;

    // Populate every tracked family: player bullets, minerals, player
    // explosions and composed player-death juice.
    scene.spawnPlayerBullet(1, 1, 0, 0);
    scene.seedMinerals(3);
    (scene as unknown as { _spawnPlayerExplosion(x: number, y: number): void })
      ._spawnPlayerExplosion(player.x, player.y);
    (scene as unknown as { applyPlayerHit(p: Player): void }).applyPlayerHit(
      player,
    );

    expect(scene.getPlayerBullets().length).toBeGreaterThan(0);
    expect(scene.getMinerals().length).toBeGreaterThan(0);
    expect(scene.getPlayerExplosions().length).toBeGreaterThan(0);
    expect(scene.getPlayerDeathEffects().length).toBeGreaterThan(0);

    scene.events.emit(Phaser.Scenes.Events.SHUTDOWN);

    expect(scene.formationEntities).toHaveLength(0);
    expect(scene.activeBullets).toHaveLength(0);
    expect(scene.getPlayerBullets()).toHaveLength(0);
    expect(scene.getPowerUpDrops()).toHaveLength(0);
    expect(scene.getCollectAnimations()).toHaveLength(0);
    expect(scene.getMinerals()).toHaveLength(0);
    expect(scene.getPlayerExplosions()).toHaveLength(0);
    expect(scene.getPlayerDeathEffects()).toHaveLength(0);
    expect(scene.getPlayer()).toBeNull();
    expect(scene.getHUD()).toBeNull();
    expect(scene.getShieldBubbleGraphics()).toBeNull();

    // A restart of the same instance must not throw and must be clean.
    expect(() => scene.create()).not.toThrow();
    expect(scene.formationEntities).toHaveLength(FORMATION_COUNT);
    expect(scene.getPlayerBullets()).toHaveLength(0);
    expect(() => scene.tick(0.016)).not.toThrow();
  });
});

describe('GymFormationScene — shared multi-hit kill finalisation (F2)', () => {
  let booted: BootedGame | null = null;
  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function bootTough(): Promise<BootedScene> {
    booted = await reuse.boot([
      makeStubScene(() => [], { x: 480, y: 270 }, undefined, ToughStubEnemy as typeof StubEnemy),
    ]);
    return booted!.scene as BootedScene;
  }

  it('F2 — a non-lethal hit leaves the entity alive with no destruction sound', async () => {
    const scene = await bootTough();
    const destroySound = vi.spyOn(effectsModule, 'playDestructionSound');
    // This file accumulates module mocks across tests, so measure the delta.
    const before = vi.mocked(destroySound).mock.calls.length;
    const target = scene.formationEntities[0] as unknown as ToughStubEnemy;

    scene.spawnPlayerBullet(target.x, target.y, 0, 0);
    scene.tick(0.05);

    expect(target.alive).toBe(true);
    expect(target.health).toBe(2);
    expect(target.damageCalls).toBe(1);
    expect(vi.mocked(destroySound).mock.calls.length).toBe(before);
  });

  it('F2 — the killing blow finalises exactly once through the shared gym path', async () => {
    const scene = await bootTough();
    const destroySound = vi.spyOn(effectsModule, 'playDestructionSound');
    const before = vi.mocked(destroySound).mock.calls.length;
    const target = scene.formationEntities[0] as unknown as ToughStubEnemy;

    // Two non-lethal hits, then the lethal third.
    for (let hit = 1; hit <= 2; hit++) {
      scene.spawnPlayerBullet(target.x, target.y, 0, 0);
      scene.tick(0.05);
      expect(target.alive).toBe(true);
      expect(vi.mocked(destroySound).mock.calls.length).toBe(before);
    }

    scene.spawnPlayerBullet(target.x, target.y, 0, 0);
    scene.tick(0.05);

    expect(target.alive).toBe(false);
    expect(scene.aliveCount).toBe(FORMATION_COUNT - 1);
    expect(vi.mocked(destroySound).mock.calls.length).toBe(before + 1);

    // A further bullet into the same (now dead) slot must not re-finalise.
    scene.spawnPlayerBullet(target.x, target.y, 0, 0);
    scene.tick(0.05);
    expect(vi.mocked(destroySound).mock.calls.length).toBe(before + 1);
  });
});

// ── Shared post-motion edge wrap (AH-0MVKXBXQX003S7K5) ───────────────

/**
 * The shared base gym is where the game and every gym run the post-motion
 * wrap (parent AH-0MV9G3DZ9003P7P8 AC3; AH-0MVKXBWDY008R0YH). These tests
 * exercise the seam through the base scene's own `tick`, with a selectable
 * (wrap-aware) body and a classic non-aware body in the same formation, so
 * the gated behaviour is asserted — not assumed.
 */
describe('GymFormationScene — shared post-motion edge wrap', () => {
  /** Stub carrying the resolved seam-awareness flag the shared seam reads. */
  class WrapStubEnemy extends StubEnemy {
    readonly wrapAware: boolean;

    constructor(
      scene: Phaser.Scene,
      offset: FormationOffset,
      wrapAware: boolean,
    ) {
      super(scene, offset);
      this.wrapAware = wrapAware;
    }
  }

  /** One edge overshoot, with the base position that puts the slots over it. */
  const EDGE_CASES = [
    {
      edge: 'right',
      startX: GAME_WIDTH + 25,
      startY: 100,
      expected: { x: 25, y: 100 },
    },
    {
      edge: 'top',
      startX: 200,
      startY: -25,
      expected: { x: 200, y: GAME_HEIGHT - 25 },
    },
  ] as const;

  function bootWrapScene(startX: number, startY: number) {
    const config: EnemyFormationConfig<WrapStubEnemy, StubBullet> = {
      sceneKey: 'WrapSeamGymScene',
      count: 2,
      spacingX: 0,
      spacingY: 0,
      driftSpeed: 0,
      startX,
      startY,
      statusLabel: 'wrap',
      hintText: 'wrap seam demo',
      buildOffsets: () => [
        { row: 0, col: 0 }, // wrap-aware
        { row: 1, col: 0 }, // classic non-aware exclusion
      ],
      createEntity: (scene, x, y, offset) => {
        const enemy = new WrapStubEnemy(scene, offset, offset.row === 0);
        enemy.setPosition(x, y);
        return enemy;
      },
      collectBullets: () => [],
    };
    return class WrapSeamGymScene extends GymFormationScene<
      WrapStubEnemy,
      StubBullet
    > {
      constructor() {
        super(config);
      }
    };
  }

  it.each(EDGE_CASES)(
    'wraps the selected body across the $edge edge and leaves the non-aware body in place',
    async ({ startX, startY, expected }) => {
      const booted = await reuse.boot([bootWrapScene(startX, startY)]);
      const scene = booted.scene as GymFormationScene<
        WrapStubEnemy,
        StubBullet
      >;
      const [aware, unaware] = scene.formationEntities;

      // Setup gate: the same geometry, one selectable and one excluded body.
      expect(aware.wrapAware).toBe(true);
      expect(unaware.wrapAware).toBe(false);

      scene.tick(0);

      // The aware body is carried across the seam to the opposite edge ...
      expect(aware.x).toBeCloseTo(expected.x, 6);
      expect(aware.y).toBeCloseTo(expected.y, 6);
      // ... while the non-aware body keeps its over-edge (bounded) slot.
      expect(unaware.x).toBeCloseTo(startX, 6);
      expect(unaware.y).toBeCloseTo(startY, 6);
    },
  );
});
