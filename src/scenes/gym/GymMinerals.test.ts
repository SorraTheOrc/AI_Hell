/**
 * GymMinerals tests (AH-0MUBVGI62004ED9Q).
 *
 * Covers the asteroids-only mineral gym launching from the index convention
 * and the 100-mineral seeding applied to the gym scenes.
 */

import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import Phaser from 'phaser';

import { advanceGame, type BootedGame, createReusableBoot } from '../../test/gameHarness';
import * as effectsModule from '../../audio/effects';
import { GYM_MINERALS_HINT, GymMinerals } from './GymMinerals';
import { GymFodderEnemies } from './GymFodderEnemies';
import { MineralChoiceScene } from '../MineralChoiceScene';
import { HOLD_FULL_COUNTDOWN_DURATION_MS } from '../core/holdFullCountdown';
import { discoverGymScenes } from '../../utils/gymDiscovery';
import type { ChoiceContext, ChoiceOption } from '../../powerups/choice';
import type { FormationSceneBullet } from './core/GymFormationScene';
import { Asteroid } from '../../entities/Asteroid';
import { DEFAULT_MINERAL_HOLD_CAPACITY } from '../../core/rules';
import { POWER_UP_LIFECYCLE_TOTAL_LIFETIME } from '../../powerups/PowerUp';
import { MINERAL_REDROP_SCATTER_RADIUS, TELEPORT_TUNNEL_DURATION_SECONDS } from '../../core/constants';
import { RULES_SCHEMA_VERSION, RULES_STORAGE_KEY } from '../../core/rules';
import { WAVE_TIME_LIMIT_SECONDS } from '../core/waveTimeout';
import { DEFAULT_BPM, beatPeriodMs } from '../../utils/beat';

/**
 * One Phaser game shell per file, rebooted into a fresh scene instance per
 * test (AH-0MVF6VZG9000AN6E). Constructing/destroying a `Phaser.Game` per test
 * dominated this suite's boot cost; every `reuse.boot()` still creates new
 * scene instances, so per-test state isolation is unchanged.
 */
const reuse = createReusableBoot();
afterAll(() => reuse.dispose());

/** Live asteroid entities of the given tier in a mineral gym. */
function liveAsteroids(scene: GymMinerals): Asteroid[] {
  return scene.formationEntities.filter(
    (e): e is Asteroid => e instanceof Asteroid && e.alive,
  );
}

/** Empties the player-bullet list so only the test's bullet can hit a target. */
function clearPlayerBullets(scene: GymMinerals): void {
  (scene as unknown as { playerBullets: unknown[] }).playerBullets.length = 0;
}

/** Every live Extra Life drop (the per-kill roll's output). */
function extraLifeDrops(scene: GymMinerals) {
  return scene.getPowerUpDrops().filter((drop) => drop.dropId === 'extra_life');
}

/** Removes every live mineral from the field (via the public collect seam). */
function clearMinerals(scene: GymMinerals): void {
  for (const mineral of scene.getMinerals()) mineral.handleOverlap('player');
  scene.tick(0.016);
}

describe('GymMinerals', () => {
  let booted: BootedGame | null = null;

  it('seeds 100 random minerals on create', async () => {
    booted = await reuse.boot([GymMinerals, MineralChoiceScene]);
    const scene = booted.scene as GymMinerals;

    expect(scene.getSeededMineralCount()).toBe(100);
    // The field starts densely populated (some may be collected by the
    // running demo loop before the assertion).
    expect(scene.getMinerals().length).toBeGreaterThan(80);
    expect(scene.getMineralHold()).toBeGreaterThanOrEqual(0);
    expect(scene.getMineralCapacity()).toBe(DEFAULT_MINERAL_HOLD_CAPACITY);
    expect(scene.getMineralCapacity()).toBe(5);
  });

  it('shows the mineral hold bar on the HUD', async () => {
    booted = await reuse.boot([GymMinerals, MineralChoiceScene]);
    const scene = booted.scene as GymMinerals;

    const bar = scene.getHUD()?.getMineralBarState();
    expect(bar?.visible).toBe(true);
    expect(bar?.total).toBeGreaterThan(0);
    expect(bar?.filled).toBeGreaterThanOrEqual(0);
    expect(bar?.filled).toBeLessThanOrEqual(bar!.total);
    // The bar reflects the same authoritative hold the gym tracks.
    expect(scene.getHUD()?.getMineralStoreValue().capacity).toBe(
      scene.getMineralCapacity(),
    );
  });

  it('the player collects an overlapping mineral into the hold', async () => {
    booted = await reuse.boot([GymMinerals, MineralChoiceScene]);
    const scene = booted.scene as GymMinerals;
    const player = scene.getPlayer()!;
    const mineral = scene.getMinerals()[0];

    mineral.setPosition(player.x, player.y);
    scene.tick(0.016);

    expect(scene.getMineralHold()).toBeGreaterThanOrEqual(1);
  });

  it('AC5 — the shared P10 scoop pulls an in-range mineral toward the ship', async () => {
    booted = await reuse.boot([GymMinerals, MineralChoiceScene]);
    const scene = booted.scene as GymMinerals;
    const player = scene.getPlayer()!;
    const registry = scene.getEffectsRegistry();
    // Two permanent scoop stacks → radius 1×20×(1+0.5×2) = 40 px.
    registry.applyCollect('mineral_scoop', true);
    registry.applyCollect('mineral_scoop', true);

    const mineral = scene.getMinerals()[0];
    mineral.setPosition(player.x + 30, player.y);
    const before = mineral.x;
    scene.tick(0.1); // ~12 px of pull at MAGNET_ATTRACTION_SPEED

    expect(mineral.x).toBeLessThan(before);
    expect(mineral.x).toBeCloseTo(player.x + 30 - 12, 0);
  });

  it('P6 phase blocks mineral collection and resumes on expiry (Q7)', async () => {
    booted = await reuse.boot([GymMinerals, MineralChoiceScene]);
    const scene = booted.scene as GymMinerals;
    const player = scene.getPlayer()!;
    const mineral = scene.getMinerals()[0];

    // Park the mineral on the ship and phase the player.
    mineral.setPosition(player.x, player.y);
    const holdBefore = scene.getMineralHold();
    scene.getEffectsRegistry().applyPhaseShift();
    scene.tick(0.016);

    // While phased the mineral is not collected and stays on the field.
    expect(scene.getMineralHold()).toBe(holdBefore);
    expect(scene.getMinerals()).toContain(mineral);

    // Advance past the 1.5 s phase: collection resumes immediately.
    for (let i = 0; i < 100; i += 1) scene.tick(0.016);
    expect(scene.getMineralHold()).toBeGreaterThan(holdBefore);
  });

  it('is discovered by the gym index as "Minerals"', () => {
    const entries = discoverGymScenes({
      '/src/scenes/gym/GymMinerals.ts': { GymMinerals },
    });
    expect(entries.map((e) => e.key)).toContain('GymMinerals');
    expect(entries.map((e) => e.label)).toContain('Minerals');
  });

  it('existing gym scenes are seeded with 100 minerals too', async () => {
    booted = await reuse.boot([GymFodderEnemies, MineralChoiceScene]);
    const scene = booted.scene as GymFodderEnemies;

    expect(scene.getSeededMineralCount()).toBe(100);
    expect(scene.getMinerals().length).toBeGreaterThan(80);
  });

  it('a destroyed small asteroid drops two minerals near its position (AC1)', async () => {
    booted = await reuse.boot([GymMinerals, MineralChoiceScene]);
    const scene = booted.scene as GymMinerals;
    // Complete the wormhole spawn animation so the asteroids are collidable.
    scene.finishSpawnAnimations();
    scene.tick(0.001);
    clearMinerals(scene);
    expect(scene.getMinerals()).toHaveLength(0);

    // Large → no direct drop (it splits into two mediums instead).
    const large = liveAsteroids(scene).find(
      (a) => a.getSizeTier() === 'large',
    )!;
    clearPlayerBullets(scene);
    scene.spawnPlayerBullet(large.x, large.y, 0, 0);
    scene.tick(0.016);
    expect(scene.getMinerals()).toHaveLength(0);

    // Medium → no direct drop either (it splits into two smalls).
    const medium = liveAsteroids(scene).find(
      (a) => a.getSizeTier() === 'medium',
    )!;
    clearPlayerBullets(scene);
    scene.spawnPlayerBullet(medium.x, medium.y, 0, 0);
    scene.tick(0.016);
    expect(scene.getMinerals()).toHaveLength(0);

    // Small → two minerals scattered at the death position (doubled by
    // `MINERAL_DROP_MULTIPLIER`, parent AH-0MWB9LCED004K67Y).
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
    clearPlayerBullets(scene);
    scene.spawnPlayerBullet(small.x, small.y, 0, 0);
    scene.tick(0.016);

    const minerals = scene.getMinerals();
    expect(minerals).toHaveLength(2);
    // The drops are scattered at the death site; the asteroid advances one
    // tick before the collision resolves, so allow for that drift plus the
    // shared scatter radius.
    for (const mineral of minerals) {
      expect(
        Math.hypot(mineral.x - sx, mineral.y - sy),
      ).toBeLessThanOrEqual(2 + MINERAL_REDROP_SCATTER_RADIUS);
    }
  });

  it('AC4/AC5 — a small-asteroid kill spawns one extra_life drop alongside the cadence layer', async () => {
    // Stamped with the current schema version: the v5 migration resets the
    // asteroid roll to its off (0) default for older configs.
    localStorage.setItem(
      RULES_STORAGE_KEY,
      JSON.stringify({
        version: RULES_SCHEMA_VERSION,
        asteroidExtraLifeDropChance: 1,
      }),
    );
    booted = await reuse.boot([GymMinerals, MineralChoiceScene]);
    const scene = booted.scene as GymMinerals;
    scene.finishSpawnAnimations();
    scene.tick(0.001);
    // 0.99 fails the generic pool (none here anyway) and passes the forced 1.0
    // Extra Life roll.
    scene.setSceneRng(() => 0.99);
    clearMinerals(scene);
    // The cadence layer's only source is the Mining Laser (AH-0MW9QMSI7005UU9P),
    // so nothing else appears on its own.
    expect(
      scene.getPowerUpDrops().every((drop) => drop.dropId === 'mining_laser'),
    ).toBe(true);
    expect(extraLifeDrops(scene)).toHaveLength(0);

    // Split down to a small asteroid; large/medium never roll the Extra Life.
    const large = liveAsteroids(scene).find((a) => a.getSizeTier() === 'large')!;
    clearPlayerBullets(scene);
    scene.spawnPlayerBullet(large.x, large.y, 0, 0);
    scene.tick(0.016);
    expect(extraLifeDrops(scene)).toHaveLength(0);

    const medium = liveAsteroids(scene).find(
      (a) => a.getSizeTier() === 'medium',
    )!;
    clearPlayerBullets(scene);
    scene.spawnPlayerBullet(medium.x, medium.y, 0, 0);
    scene.tick(0.016);
    expect(extraLifeDrops(scene)).toHaveLength(0);

    const small = liveAsteroids(scene).find((a) => a.getSizeTier() === 'small')!;
    // Remove every other live asteroid so the bullet can only hit the target
    // (siblings spawn on top of each other in the split chain).
    for (const other of liveAsteroids(scene)) {
      if (other !== small) other.destroySelf();
    }
    const sx = small.x;
    const sy = small.y;
    clearPlayerBullets(scene);
    scene.spawnPlayerBullet(small.x, small.y, 0, 0);
    scene.tick(0.016);

    const drops = extraLifeDrops(scene);
    expect(drops).toHaveLength(1);
    // The drop is at the death site (single-tick drift allowed).
    expect(Math.hypot(drops[0].x - sx, drops[0].y - sy)).toBeLessThanOrEqual(2);
  });

  it('AC3 — at the shipped default a small-asteroid kill never drops an Extra Life (AH-0MW3MLTY3005MIXR)', async () => {
    // No stored rules ⇒ the shipped asteroid roll default (0, off). The
    // minerals gym runs the same shared `rollAsteroidExtraLife` rule through
    // `GymFormationScene`, so the kill must leave no Extra Life behind.
    window.localStorage.clear();
    booted = await reuse.boot([GymMinerals, MineralChoiceScene]);
    const scene = booted.scene as GymMinerals;
    scene.finishSpawnAnimations();
    scene.tick(0.001);
    // 0.99 fails the generic pool and would pass any non-zero forced roll.
    scene.setSceneRng(() => 0.99);
    clearMinerals(scene);
    expect(extraLifeDrops(scene)).toHaveLength(0);

    // Split a large rock, then a medium one, down to the terminal small tier
    // (a fresh gym seeds no small asteroids). Neither split tier rolls the
    // Extra Life, and the pinned RNG fails the generic pool.
    const large = liveAsteroids(scene).find((a) => a.getSizeTier() === 'large')!;
    clearPlayerBullets(scene);
    scene.spawnPlayerBullet(large.x, large.y, 0, 0);
    scene.tick(0.016);

    const medium = liveAsteroids(scene).find(
      (a) => a.getSizeTier() === 'medium',
    )!;
    clearPlayerBullets(scene);
    scene.spawnPlayerBullet(medium.x, medium.y, 0, 0);
    scene.tick(0.016);

    const small = liveAsteroids(scene).find((a) => a.getSizeTier() === 'small')!;
    for (const other of liveAsteroids(scene)) {
      if (other !== small) other.destroySelf();
    }
    clearPlayerBullets(scene);
    scene.spawnPlayerBullet(small.x, small.y, 0, 0);
    scene.tick(0.016);

    expect(small.alive).toBe(false);
    expect(extraLifeDrops(scene)).toHaveLength(0);
  });
});

/**
 * Hold-full choice → Teleport teleport and Shield/Phase Shift hit-gating in the minerals gym
 * (AH-0MUHMXWGC0058BO4 · AC1/AC2/AC3/AC4).
 *
 * The minerals gym omits the opt-in field power-up layer, so it is the
 * regression surface for "rewards granted by the hold-full choice must
 * actually work".
 */
describe('GymMinerals — hold-full rewards are functional', () => {
  let booted: BootedGame | null = null;

  /** Clears the seeded minerals so a stationary player never fills the hold. */
  function clearMinerals(scene: GymMinerals): void {
    (scene as unknown as { minerals: unknown[] }).minerals.length = 0;
  }

  /** Parks `count` stationary enemy bullets on the player's current position. */
  function placeEnemyBulletsOnPlayer(scene: GymMinerals, count = 1): void {
    const player = scene.getPlayer()!;
    for (let i = 0; i < count; i += 1) {
      // Bullets are cached-texture sprites (AH-0MW2DAY2L004QSKF).
      const graphics = scene.add.image(player.x, player.y, '__DEFAULT');
      (scene as unknown as { bullets: FormationSceneBullet[] }).bullets.push({
        graphics,
        vx: 0,
        vy: 0,
        lifetime: 999,
        elapsed: 0,
      });
    }
  }

  /** Grants one effect through the hold-full choice path. */
  function grantViaChoice(scene: GymMinerals, option: ChoiceOption): void {
    scene.setMineralChoiceStrategy({ choose: () => [option] });
    scene.openMineralChoice();
    scene.selectMineralChoice(0);
  }

  async function bootMinerals(): Promise<GymMinerals> {
    booted = await reuse.boot([GymMinerals, MineralChoiceScene]);
    const scene = booted.scene as GymMinerals;
    clearMinerals(scene);
    // A stationary ship must not auto-fire a bullet that could intercept the
    // parked enemy bullet before it reaches the player.
    vi.spyOn(scene.getPlayer()!, 'tryFire').mockReturnValue([]);
    return scene;
  }

  it('the hold-full choice displays and applies the same option (AC1)', async () => {
    const scene = await bootMinerals();
    const offered: ChoiceOption[] = [
      { id: 'dual', name: 'Dual Shot', kind: 'weapon' },
      { id: 'speed_boost', name: 'Speed Boost', kind: 'powerup' },
      { id: 'magnet', name: 'Magnet', kind: 'powerup' },
    ];
    scene.setMineralChoiceStrategy({ choose: () => offered });
    const drawn = scene.openMineralChoice();

    await advanceGame(booted!.game, 80);
    const overlay = booted!.game.scene.getScene(
      'MineralChoiceScene',
    ) as MineralChoiceScene;
    expect(overlay.getOptions()).toEqual(drawn);

    // The countdown defers the choice: apply it by completing the countdown.
    overlay.select(0);
    overlay.update(0, HOLD_FULL_COUNTDOWN_DURATION_MS);
    expect(scene.getPlayer()!.hasWeapon('dual')).toBe(true);
  });

  it('opening the hold-full overlay fades the gym player thruster hum out (AH-0MV70Y2XY005J2HI)', async () => {
    const scene = await bootMinerals();
    const fade = vi.spyOn(effectsModule, 'updateThrusterSound');

    scene.openMineralChoice();

    // The gym launcher consumes the same shared fade seam as PlayScene, so
    // the engine hum fades out identically (gym↔game parity).
    expect(fade.mock.calls.some((args) => args[0] === 0)).toBe(true);
    fade.mockRestore();
  });

  it('the hold-full choice receives the player permanent weapon levels (AC1/AC2)', async () => {
    const scene = await bootMinerals();
    const player = scene.getPlayer()!;
    // Permanent grants only: a field pickup's temporary level is not priced.
    player.equipWeapon('spread', true);
    player.equipWeapon('spread', true);
    player.equipWeapon('rapid', true);

    let captured: ChoiceContext | undefined;
    scene.setMineralChoiceStrategy({
      choose: (_count, _rng, context) => {
        captured = context;
        return [{ id: 'spread', name: 'Spread Shot', kind: 'weapon' }];
      },
    });
    scene.openMineralChoice();

    expect(captured?.weaponLevels).toEqual([
      { id: 'spread', level: 2 },
      { id: 'rapid', level: 1 },
    ]);
  });

  it('the hold-full overlay lists the gym permanent loadout (AH-0MVCRKAPL000L68Y)', async () => {
    const scene = await bootMinerals();
    const player = scene.getPlayer()!;
    player.equipWeapon('spread', true);
    player.collectPowerUp('shield', true);
    // A temporary field pickup must not reach the panel.
    player.collectPowerUp('bomb');

    scene.openMineralChoice();
    await advanceGame(booted!.game, 80);
    const overlay = booted!.game.scene.getScene(
      'MineralChoiceScene',
    ) as MineralChoiceScene;

    expect(overlay.getOwnedUpgradeLines()).toEqual([
      'Spread Shot Lv.1',
      'Shield Lv.1',
    ]);
  });

  it('AC2 — P7 granted by the choice auto-teleports on danger and grants P6', async () => {
    const scene = await bootMinerals();
    const player = scene.getPlayer()!;
    grantViaChoice(scene, { id: 'teleport', name: 'Teleport', kind: 'powerup' });

    const registry = scene.getEffectsRegistry();
    expect(registry.hasTeleport()).toBe(true);

    // Move off the grid-centre fallback so the safe-spot search must pick a
    // genuinely different landing position. `respawn` syncs the internal
    // movement state so the next tick keeps the ship here.
    player.respawn(300, 400);
    const beforeX = player.x;
    const beforeY = player.y;

    // Three parked threats within DANGER_RADIUS → the shared danger feed
    // spends the ready Teleport warp and warps — no key input.
    placeEnemyBulletsOnPlayer(scene, 3);
    scene.tick(0.016);

    expect(registry.hasTeleport()).toBe(false);
    expect(registry.isPhased).toBe(true);
    // Sequenced seam: complete the transit so the ship lands (parent
    // AH-0MWW50H0B002U6XU, slice AH-0MWWDJ6HO006UUVE).
    (
      scene as unknown as { _tickTeleportSequence(dt: number): void }
    )._tickTeleportSequence(TELEPORT_TUNNEL_DURATION_SECONDS + 0.1);
    expect(Math.hypot(player.x - beforeX, player.y - beforeY)).toBeGreaterThan(0);
  });

  it('AC3 — P6 Protects against enemy bullets in the minerals gym', async () => {
    const scene = await bootMinerals();
    grantViaChoice(scene, { id: 'phase_shift', name: 'Phase Shift', kind: 'powerup' });

    const registry = scene.getEffectsRegistry();
    expect(registry.updateDanger(true, 0.016)).toBe('phase_shift');
    expect(registry.isPhased).toBe(true);

    placeEnemyBulletsOnPlayer(scene);
    scene.tick(0.05);

    expect(scene.getPlayerHitCount()).toBe(0);
    expect(scene.isPlayerInvulnerable()).toBe(false);
  });

  it('AC3 — P6 phase also passes the player through enemy bodies', async () => {
    const scene = await bootMinerals();
    grantViaChoice(scene, { id: 'phase_shift', name: 'Phase Shift', kind: 'powerup' });
    expect(scene.getEffectsRegistry().updateDanger(true, 0.016)).toBe('phase_shift');
    expect(scene.getEffectsRegistry().isPhased).toBe(true);

    const target = scene.formationEntities.find((e) => e.alive)!;
    const player = scene.getPlayer()!;
    player.setPosition(target.x, target.y);
    scene.tick(0.016);

    expect(scene.getPlayerHitCount()).toBe(0);
    expect(target.alive).toBe(true);
  });

  it('AC4 — P3 absorbs the first hit, then the next hit registers', async () => {
    const scene = await bootMinerals();
    grantViaChoice(scene, { id: 'shield', name: 'Shield', kind: 'powerup' });

    const registry = scene.getEffectsRegistry();
    expect(registry.isShielded).toBe(true);

    placeEnemyBulletsOnPlayer(scene);
    scene.tick(0.05);
    expect(scene.getPlayerHitCount()).toBe(0);
    expect(registry.isShielded).toBe(false);
    expect(scene.isPlayerInvulnerable()).toBe(true);

    // Wait out the invulnerability window, then the next hit lands.
    for (let i = 0; i < 20; i += 1) scene.tick(0.2); // 4 s
    expect(scene.isPlayerInvulnerable()).toBe(false);

    placeEnemyBulletsOnPlayer(scene);
    scene.tick(0.05);
    expect(scene.getPlayerHitCount()).toBe(1);
  });
});

describe('GymMinerals — restart/teardown parity (AH-0MUII3FYN0072QRT, gap 10)', () => {
  let booted: BootedGame | null = null;

  async function bootMinerals(): Promise<GymMinerals> {
    booted = await reuse.boot([GymMinerals, MineralChoiceScene]);
    return booted.scene as GymMinerals;
  }

  it('AC1 — a same-instance stop/restart clears permanent effects granted via the hold-full choice', async () => {
    const scene = await bootMinerals();
    const registry = scene.getEffectsRegistry();

    // The minerals gym's only field drop is the mining laser, so a permanent
    // effect granted the way the hold-full choice does is the exact
    // stale-registry vector from gap 10: apply it, then stop/restart the same
    // instance.
    registry.applyCollect('magnet', true);
    registry.applyWeapon('spread', true);
    registry.applyCollect('teleport');
    expect(registry.magnetStacks()).toBe(1);
    expect(registry.activeWeapons()).toHaveLength(1);
    expect(registry.hasTeleport()).toBe(true);

    scene.events.emit(Phaser.Scenes.Events.SHUTDOWN);
    expect(registry.magnetStacks()).toBe(0);
    expect(registry.activeWeapons()).toHaveLength(0);
    expect(registry.hasTeleport()).toBe(false);

    expect(() => scene.create()).not.toThrow();
    expect(scene.getEffectsRegistry()).toBe(registry);
    expect(registry.activeEffects()).toHaveLength(0);
    expect(registry.activeWeapons()).toHaveLength(0);
    expect(registry.magnetStacks()).toBe(0);
    expect(registry.hasTeleport()).toBe(false);
    // The mineral layer is re-seeded cleanly on the restart.
    expect(scene.getSeededMineralCount()).toBe(100);
  });
});

describe('GymMinerals — shared wave-timeout (AH-0MUNR5LM1004B223)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function boot(): Promise<GymMinerals> {
    booted = await reuse.boot([GymMinerals, MineralChoiceScene]);
    return booted.scene as GymMinerals;
  }

  it('AC1 — the minerals gym arms the shared wave-timeout on create', async () => {
    const scene = await boot();

    expect(scene.isWaveTimeoutActive()).toBe(true);
    expect(scene.getWaveTimeoutRemaining()).toBeGreaterThan(0);
    expect(scene.getWaveTimeoutRemaining()).toBeLessThanOrEqual(
      WAVE_TIME_LIMIT_SECONDS,
    );
  });

  it('AC2 — asteroids survive the timeout silently and the formation refreshes', async () => {
    const scene = await boot();
    const initial = liveAsteroids(scene);
    const before = initial.length;
    expect(before).toBeGreaterThan(0);

    scene.setWaveTimeoutRemaining(0.05);
    scene.tick(0.1);

    // Nothing detonates: the retired major-explosion cue never plays, and the
    // asteroids persist (carry-over, AH-0MUNS3ZQ1002DJ9S). The player's
    // continuous auto-fire may destroy some during the countdown, so assert
    // the field is not wiped by the timeout rather than tracking identities.
    expect(liveAsteroids(scene).length).toBeGreaterThan(0);
    expect(scene.isWaveTimeoutActive()).toBe(false);
    expect(scene.isRespawnCountdownActive()).toBe(true);

    // The shared 3 s countdown refreshes the field with a fresh formation
    // alongside the survivors and restarts the window.
    scene.tick(1);
    scene.tick(1);
    scene.tick(1);
    expect(scene.isRespawnCountdownActive()).toBe(false);
    expect(liveAsteroids(scene).length).toBeGreaterThanOrEqual(before);
    expect(scene.isWaveTimeoutActive()).toBe(true);
  });

  it('AC2 — a visible timer bar shows while the timeout counts down', async () => {
    const scene = await boot();
    scene.tick(0.016);

    expect(scene.getWaveTimeoutBar()?.visible).toBe(true);
  });
});

// ── Mining Laser gym coverage (AH-0MW9QMSI7005UU9P) ───────────────────
//
// The asteroid gym is the natural observation scene for the Mining Laser
// (parent AH-0MW81181P007BDRU): it opts into the existing shared drop layer
// with a **mining-laser-only** deterministic spawner, so a QA observer can
// watch the shipped fire step chew rocks, retarget across a split chain and
// pay minerals into the field. No fire, target or cadence code lives here —
// every shot is the shared `CombatCoreScene._updateMiningLaser` step resolving
// through the shared `CombatScene.onMiningLaserFire` damage/beam seam.

describe('GymMinerals — Mining Laser coverage (AH-0MW9QMSI7005UU9P)', () => {
  let booted: BootedGame | null = null;

  /** One simulation frame (seconds) — the deterministic harness step. */
  const FRAME = 1 / 60;

  async function boot(): Promise<GymMinerals> {
    booted = await reuse.boot([GymMinerals, MineralChoiceScene]);
    return booted.scene as GymMinerals;
  }

  afterEach(() => {
    vi.restoreAllMocks();
    booted = null;
  });

  /**
   * Advances the gym frame-by-frame, clearing the player's cannon bullets
   * before each step. The ship auto-fires continuously, so without this the
   * cannon — not the Mining Laser — would destroy the seeded rocks and the
   * assertions could not attribute a kill to the shared laser step. One
   * frame of bullet travel (~8 px) can never reach a rock >100 px away.
   */
  function tickWithoutPlayerBullets(scene: GymMinerals, seconds: number): void {
    const frames = Math.ceil(seconds / FRAME);
    for (let i = 0; i < frames; i += 1) {
      clearPlayerBullets(scene);
      scene.tick(FRAME);
    }
  }

  /** Live asteroid nearest the ship (plain distance — the ship is central). */
  function nearestAsteroid(scene: GymMinerals): Asteroid {
    const player = scene.getPlayer()!;
    const live = liveAsteroids(scene);
    expect(live.length).toBeGreaterThan(0);
    return live.reduce((best, rock) => {
      const d = (rock.x - player.x) ** 2 + (rock.y - player.y) ** 2;
      const bd = (best.x - player.x) ** 2 + (best.y - player.y) ** 2;
      return d < bd ? rock : best;
    });
  }

  /** Grows a freshly spawned drop to full scale (the shared collect gate). */
  function growDrop(drop: { powerUp: { advance(dt: number): void } }): void {
    for (let i = 0; i < 20; i += 1) drop.powerUp.advance(0.05);
  }

  /**
   * Despawns every field drop already on screen, so the cadence windows below
   * measure only the grants the test makes itself.
   *
   * The gym places one mining-laser drop at create (AC1). Its placement clears
   * the ship by only `POWER_UP_DROP_SIZE` (16 px) while the ship's pickup radius
   * is the 1.4× aura bubble plus the hull (32.4 px at full scale), so the boot
   * drop can sit **inside the pickup bubble** and mature — then be collected —
   * *during* the window measured here. Collecting a mining laser resets the
   * shared cadence timer to zero on purpose (`PowerUpEffects.updateMiningLaser`
   * makes the first shot due immediately), which fabricates an extra shot
   * inside the interval and flaked AC3 against full-suite timing
   * (AH-0MWRTPX0V007MXY6). Driving the lifecycle past its total lifetime
   * despawns the drop through the shared layer instead of collecting it.
   */
  function clearFieldDrops(scene: GymMinerals): void {
    for (const fieldDrop of scene.getPowerUpDrops()) {
      fieldDrop.powerUp.advance(POWER_UP_LIFECYCLE_TOTAL_LIFETIME);
    }
    tickWithoutPlayerBullets(scene, FRAME);
  }

  it('AC1 — opts into the shared drop layer with a mining-laser-only spawner', async () => {
    const scene = await boot();

    expect(scene.isPowerUpLayerEnabled()).toBe(true);
    const drops = scene.getPowerUpDrops();
    expect(drops.length).toBeGreaterThanOrEqual(1);
    // Deterministic single-kind source: every spawn is the Mining Laser.
    expect(drops[0].id).toBe('mining_laser');

    // The hint names the kind so the gym is self-describing.
    expect(GYM_MINERALS_HINT).toMatch(/Mining Laser/);
  });

  it('AC2 — collecting the field drop grants the shared laser and cuts the nearest asteroid', async () => {
    const scene = await boot();
    const player = scene.getPlayer()!;
    // No boot-placed drop may mature into a second, unplanned collection.
    clearFieldDrops(scene);

    // The nearest rock before the pickup: this shot's target through the
    // shared asteroid-only selector.
    const target = nearestAsteroid(scene);

    const drop = scene.spawnPowerUpDrop(
      'mining_laser',
      player.x,
      player.y,
    );
    expect(drop).not.toBeNull();
    growDrop(drop!); // full scale, so the shared 3 % gate is satisfied
    tickWithoutPlayerBullets(scene, FRAME); // hull overlap → shared collect path

    const registry = scene.getEffectsRegistry();
    expect(registry.isMiningLaserActive()).toBe(true);
    expect(target.alive).toBe(true);

    // The first due shot fires from the shared step (no banked/latched shot).
    tickWithoutPlayerBullets(scene, FRAME);
    expect(target.alive).toBe(false);
    // A large rock splits through the shared `splitAsteroid` seam, so the
    // live field grows by one net rock.
    expect(liveAsteroids(scene).length).toBe(4);
  });

  it('AC3 — cadence comes from the shared level store, not the gym', async () => {
    const scene = await boot();
    const player = scene.getPlayer()!;
    const registry = scene.getEffectsRegistry();
    // The shared fire step is observed through its own cue (the same seam AC5
    // uses), so "one shot per cadence tick" is asserted directly rather than
    // inferred from the field population.
    const fireCue = vi.spyOn(effectsModule, 'playMiningLaserFireSound');

    // Start from a field with no live drop: a boot-placed drop maturing inside
    // the pickup window would reset the shared cadence timer mid-test and
    // fabricate a shot (see `clearFieldDrops`).
    clearFieldDrops(scene);
    expect(
      scene.getPowerUpDrops(),
      'the cadence window must start from a field with no live drop',
    ).toHaveLength(0);

    const drop = scene.spawnPowerUpDrop('mining_laser', player.x, player.y)!;
    growDrop(drop);
    tickWithoutPlayerBullets(scene, FRAME); // collect (shot not yet due)
    expect(registry.isMiningLaserActive()).toBe(true);
    expect(
      fireCue,
      'the collection frame must not fire: the shared cadence starts at zero',
    ).not.toHaveBeenCalled();

    // The level-0 rung plays one onset per beat (E(4, 16)), so the first
    // onset gap after the opening shot is one beat of the shared lattice.
    expect(registry.miningLaserOnsetPattern().onsets).toEqual([0, 4, 8, 12]);
    const interval = beatPeriodMs(DEFAULT_BPM) / 1000;
    expect(Number.isFinite(interval)).toBe(true);
    expect(interval).toBeGreaterThan(0);

    // First shot: the nearest rock dies immediately on collection.
    tickWithoutPlayerBullets(scene, FRAME);
    expect(
      fireCue,
      'exactly one shared fire step per cadence tick',
    ).toHaveBeenCalledTimes(1);
    const afterFirstShot = scene.aliveCount;
    expect(
      afterFirstShot,
      'the first shot should destroy one seeded large rock and split it into two mediums',
    ).toBe(4);

    // No second shot before the shared interval elapses…
    tickWithoutPlayerBullets(scene, interval * 0.5);
    expect(
      fireCue,
      'no second shared fire step may land before half the interval elapses',
    ).toHaveBeenCalledTimes(1);
    expect(
      scene.aliveCount,
      'no second shot may land before half the shared level-store interval elapses',
    ).toBe(afterFirstShot);

    // …and the next due tick lands exactly on that interval.
    tickWithoutPlayerBullets(scene, interval * 0.5 + FRAME);
    expect(
      fireCue,
      'exactly one more shared fire step must land on the elapsed interval',
    ).toHaveBeenCalledTimes(2);
    expect(
      scene.aliveCount,
      'a shot must land once the shared level-store interval has elapsed',
    ).toBeGreaterThan(afterFirstShot);
  });

  it('AC4 — retargets across the split chain and pays minerals through the shared layer', async () => {
    const scene = await boot();
    const registry = scene.getEffectsRegistry();
    // No boot-placed drop may mature into a second, unplanned collection.
    clearFieldDrops(scene);
    // A permanent grant keeps the laser firing past the field pickup's 10 s
    // temporary window, so the whole 1 + 2 + 4 split chain is observed. The
    // ownership path is the same shared level store / registry seam.
    registry.applyCollect('mining_laser', true);
    expect(registry.isMiningLaserActive()).toBe(true);

    const mineralsBefore = scene.getMinerals().length;

    // Opening shot: a large rock splits into two live children (retarget
    // material) rather than vanishing without a trace.
    tickWithoutPlayerBullets(scene, FRAME);
    expect(scene.aliveCount).toBe(4);

    // Ride the shared cadence until the field is cleared (21 destroys:
    // 3 large → 6 medium → 12 small). Every shot retargets through the shared
    // selector, so a destroyed target never costs a wasted shot.
    for (let i = 0; i < 60 * 30 && scene.aliveCount > 0; i += 1) {
      clearPlayerBullets(scene);
      scene.tick(FRAME);
    }
    expect(scene.aliveCount).toBe(0);

    // Only the small rocks pay minerals (two each) — the shared kill-drop rule.
    expect(scene.getMinerals().length).toBeGreaterThanOrEqual(
      mineralsBefore + 12,
    );
  });

  it('AC5 — stays silent when the field holds no live asteroid', async () => {
    const scene = await boot();
    const cue = vi.spyOn(effectsModule, 'playMiningLaserFireSound');

    // Clear the field first (a direct destroy bypasses the kill seams, so no
    // split children or mineral drops are produced).
    for (const rock of liveAsteroids(scene)) rock.destroySelf();
    scene.tick(FRAME);
    expect(scene.aliveCount).toBe(0);

    scene.getEffectsRegistry().applyCollect('mining_laser', true);
    const mineralsBefore = scene.getMinerals().length;

    // Several shared cadence intervals elapse with nothing to mine.
    tickWithoutPlayerBullets(scene, 2);

    expect(cue).not.toHaveBeenCalled();
    expect(scene.aliveCount).toBe(0);
    expect(scene.getMinerals().length).toBe(mineralsBefore);
  });
});
