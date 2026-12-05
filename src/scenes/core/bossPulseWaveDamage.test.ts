/**
 * Boss pulse-wave ring-front damage (AH-0MX35D7AI006ZMUA).
 *
 * The expanding pulse ring is an **opt-in, default-off** lethal capability:
 * when a boss design sets `pulseWave.harmful` it deals at most one hit per
 * wave as the ring front crosses the ship, routed through the shared
 * `_hitPlayer` seam (so shield / Phase Shift / invulnerability behave as for
 * any other projectile). A default (harmless) design never damages.
 *
 * These tests drive the shared `CombatScene._advanceBoss` path, so the game
 * and every gym inherit the behaviour by construction (gym↔game parity).
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import Phaser from 'phaser';

import { bootScene, BootedGame } from '../../test/gameHarness';
import { GAME_HEIGHT, GAME_WIDTH } from '../../core/constants';
import { Boss, type BossConfig } from '../../entities/Boss';
import { Player } from '../../entities/Player';
import { EffectsRegistry } from '../../powerups/effects';
import { PowerUp } from '../../powerups/PowerUp';
import {
  CombatDrop,
  CombatEnemyBullet,
  CombatEnemyEntity,
  CombatScene,
} from './CombatScene';

class NoopEnemy extends Phaser.GameObjects.Container implements CombatEnemyEntity {
  alive = true;
  destroySelf(): void {
    this.alive = false;
  }
  getHitRadius(): number {
    return 10;
  }
}

class NoopBullet implements CombatEnemyBullet {
  readonly graphics: Phaser.GameObjects.Image;
  vx = 0;
  vy = 0;
  constructor(scene: Phaser.Scene, x = 0, y = 0) {
    this.graphics = scene.add.image(x, y, '__DEFAULT');
  }
}

class NoopDrop implements CombatDrop {
  readonly dropId = 'speed_boost' as const;
  readonly powerUp = new PowerUp('speed_boost');
  x = 0;
  y = 0;
  readonly graphics: Phaser.GameObjects.Graphics;
  constructor(scene: Phaser.Scene) {
    this.graphics = scene.add.graphics();
  }
}

interface SceneWithPulseHarness {
  setBoss(boss: Boss | null): void;
  addPlayerAt(x: number, y: number): Player;
  runAdvanceBoss(dt: number): void;
  getHitCount(): number;
  getInvulnerable(): number;
}

class PulseHarnessScene
  extends CombatScene<NoopEnemy, NoopBullet, NoopDrop>
  implements SceneWithPulseHarness
{
  private boss: Boss | null = null;
  private player: Player | null = null;
  private bullets: NoopBullet[] = [];
  private readonly effects = new EffectsRegistry();

  constructor() {
    super({ key: 'BossPulseWaveDamageHarness' });
  }

  create(): void {
    this.cursors = this.input.keyboard?.createCursorKeys();
    this.wasd = this.input.keyboard?.addKeys('W,A,S,D') as never;
  }

  protected getPlayer(): Player | null {
    return this.player;
  }
  protected getBoss(): Boss | null {
    return this.boss;
  }
  protected getEffectsRegistry(): EffectsRegistry {
    return this.effects;
  }
  protected getEnemyEntities(): readonly NoopEnemy[] {
    return [];
  }
  protected getEnemyBullets(): readonly NoopBullet[] {
    return this.bullets;
  }
  protected setEnemyBullets(bullets: NoopBullet[]): void {
    this.bullets = bullets;
  }

  setBoss(boss: Boss | null): void {
    this.boss = boss;
  }

  addPlayerAt(x: number, y: number): Player {
    const player = new Player(this, { x, y });
    this.add.existing(player);
    this.player = player;
    return player;
  }

  runAdvanceBoss(dt: number): void {
    this._advanceBoss(dt);
  }

  getHitCount(): number {
    return this.playerHitCount;
  }

  getInvulnerable(): number {
    return this.invulnerable;
  }
}

function makeBoss(
  scene: Phaser.Scene,
  pulseWave?: { spawn?: boolean; harmful?: boolean },
): Boss {
  const config: BossConfig = {
    x: GAME_WIDTH / 2,
    y: GAME_HEIGHT / 2,
    formationOffset: { row: 0, col: 0 },
    shotProbability: 1,
    rng: () => 0,
    pulseWave,
  };
  const boss = new Boss(scene, config);
  scene.add.existing(boss);
  return boss;
}

describe('Boss pulse-wave ring-front damage (AH-0MX35D7AI006ZMUA)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    vi.clearAllMocks();
  });

  async function boot(): Promise<PulseHarnessScene> {
    booted = await bootScene([PulseHarnessScene]);
    return booted.scene as PulseHarnessScene;
  }

  /** Fire one Pulse volley and return the ring's starting radius. */
  function firePulse(boss: Boss): void {
    boss._simulateTelegraphElapsed();
    boss.tryFirePulseBullets(1_000_000);
  }

  /**
   * Advance `_advanceBoss` until the ring leaves range, returning the
   * number of frames run. Mirrors the real 60 fps tick.
   */
  function advanceUntilRingGone(scene: PulseHarnessScene, boss: Boss): number {
    for (let frame = 1; frame <= 400; frame++) {
      scene.runAdvanceBoss(1 / 60);
      if (!boss.getPulseWaveGraphics()) return frame;
    }
    return -1;
  }

  it('a harmful ring front crossing the ship deals exactly one hit per wave', async () => {
    const scene = await boot();
    const boss = makeBoss(scene, { harmful: true });
    scene.setBoss(boss);
    // Place the ship well outside the ring's starting radius (~30 px) so the
    // expanding front genuinely crosses it.
    scene.addPlayerAt(GAME_WIDTH / 2 + 140, GAME_HEIGHT / 2);

    firePulse(boss);
    expect(boss.getPulseWaveGraphics()).not.toBeNull();

    const frames = advanceUntilRingGone(scene, boss);
    expect(frames).toBeGreaterThan(0);

    // Exactly one hit across the whole wave, despite the front spending
    // several frames inside the collision band.
    expect(scene.getHitCount()).toBe(1);
  });

  it('a default (harmless) ring never damages the ship', async () => {
    const scene = await boot();
    const boss = makeBoss(scene); // default-off
    scene.setBoss(boss);
    scene.addPlayerAt(GAME_WIDTH / 2 + 140, GAME_HEIGHT / 2);

    firePulse(boss);

    const frames = advanceUntilRingGone(scene, boss);
    expect(frames).toBeGreaterThan(0);
    expect(scene.getHitCount()).toBe(0);
  });

  it('a suppressed ring (`spawn: false`) spawns nothing and deals no damage', async () => {
    const scene = await boot();
    const boss = makeBoss(scene, { spawn: false });
    scene.setBoss(boss);
    scene.addPlayerAt(GAME_WIDTH / 2 + 140, GAME_HEIGHT / 2);

    firePulse(boss);
    expect(boss.getPulseWaveGraphics()).toBeNull();

    for (let frame = 0; frame < 120; frame++) scene.runAdvanceBoss(1 / 60);
    expect(scene.getHitCount()).toBe(0);
  });

  it('the hit routes through the shared `_hitPlayer` seam (invulnerability starts)', async () => {
    const scene = await boot();
    const boss = makeBoss(scene, { harmful: true });
    scene.setBoss(boss);
    scene.addPlayerAt(GAME_WIDTH / 2 + 140, GAME_HEIGHT / 2);

    firePulse(boss);
    expect(scene.getInvulnerable()).toBe(0);

    advanceUntilRingGone(scene, boss);

    // The shared hit lifecycle started the standard invulnerability window,
    // proving the pulse hit ran through `_hitPlayer` → `onPlayerHit` →
    // `applyPlayerHit` like any other projectile.
    expect(scene.getHitCount()).toBe(1);
    expect(scene.getInvulnerable()).toBeGreaterThan(0);
  });

  it('an invulnerable ship is not hit by the ring front (dodge window)', async () => {
    const scene = await boot();
    const boss = makeBoss(scene, { harmful: true });
    scene.setBoss(boss);
    scene.addPlayerAt(GAME_WIDTH / 2 + 140, GAME_HEIGHT / 2);

    firePulse(boss);

    // Simulate a ship already inside the invulnerability window: the ring
    // front passes harmlessly (the gate mirrors the enemy-bullet pass).
    (scene as unknown as { invulnerable: number }).invulnerable = 2;

    advanceUntilRingGone(scene, boss);
    expect(scene.getHitCount()).toBe(0);
  });
});
