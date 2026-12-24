/**
 * Scene-level tests for the GymWeapons gym — weapon power-ups with
 * auto-fire, cumulative collection + timed expiry, round-robin
 * spawning, and Reset (GDD §2.3, §4.4; parent AC1–AC7).
 *
 * Covers:
 * - AC1: auto-discovery by gym index (key GymWeapons, label Weapons),
 *   ship presence, back button, auto-fire producing bullets
 * - AC2: cumulative collection (adds to active set) and reset to cannon
 * - AC3: round-robin lifecycle (Spread → Dual → Rapid → Reset, one drop
 *   at a time, 7 s lifetime), grow/shrink; all active weapons fire
 *   together at their own rates
 * - AC4: collection gating (≥ 3% scale), overlap detection
 * - AC5: shared timing (7 s lifetime, parameterised vs the 5 s non-combat gym);
 *   timed weapons expire silently after `WEAPON_TIMEOUT_MS` (10 s)
 * - AC7: scene boots via gameHarness, collection adds weapons cumulatively
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Phaser from 'phaser';

import { advanceGame, bootScene, BootedGame } from '../../test/gameHarness';
import { GymIndex } from '../GymIndex';
import { BACK_TO_INDEX_LABEL } from '../../utils/gymNavigation';
import { discoverGymScenes, loadGymSceneModules } from '../../utils/gymDiscovery';
import { Player } from '../../entities/Player';
import { PlayerBullet } from '../../entities/PlayerBullet';
import * as effectsModule from '../../audio/effects';
import * as collectAnimationModule from '../../powerups/collectAnimation';
import { GymWeapons } from './GymWeapons';
import { CombatCoreScene } from '../core/CombatCoreScene';
import * as hitscanBeamModule from '../../vfx/hitscanBeam';
import {
  drawnDestination,
  drawnSource,
  expectPoint,
} from '../../test/vfxProbe';
import { CombatScene } from '../core/CombatScene';
import { GAME_WIDTH } from '../../core/constants';
import { isOnGrid } from '../../utils/beat';
import { euclidPattern, isOnset } from '../../utils/euclid';
import {
  WEAPON_CATALOGUE,
  type WeaponId,
} from '../../utils/weapons';
import {
  getEvolvedWeaponDefinition,
  WEAPON_PAIRINGS,
} from '../../utils/weaponEvolutions';
import { HelpScene } from '../HelpScene';
import { HELP_BUTTON_LABEL, getHelpEntry } from '../../utils/gymHelp';

describe('GymWeapons AC1/AC3: gym index discovery', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
  });

  it('is auto-discovered from the gym folder with label Weapons', () => {
    const entries = discoverGymScenes(loadGymSceneModules());
    const entry = entries.find((e) => e.key === 'GymWeapons');
    expect(entry).toBeDefined();
    expect(entry!.label).toBe('Weapons');
  });

  it('is listed by the real gym index', async () => {
    booted = await bootScene([GymIndex]);
    const index = booted!.scene as GymIndex;
    expect(index.listedScenes.map((s) => s.key)).toContain('GymWeapons');
  });

  it('registers the scene so the index can start it', async () => {
    booted = await bootScene([GymIndex]);
    expect(booted!.game.scene.getScene('GymWeapons')).not.toBeNull();
  });
});

describe('GymWeapons AC1: scene boot, ship, back button', () => {
  let booted: BootedGame | null = null;

  beforeEach(() => {
    document.body.innerHTML = '<div id="game-container"></div>';
  });

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    document.body.innerHTML = '';
  });

  async function bootWeapons(): Promise<GymWeapons> {
    booted = await bootScene([GymWeapons]);
    return booted!.scene as GymWeapons;
  }

  it('boots as an active scene with the player ship on the display list', async () => {
    const scene = await bootWeapons();
    expect(scene.sys.isActive()).toBe(true);
    const player = scene.getPlayer();
    expect(player).toBeDefined();
    expect(player!.active).toBe(true);
  });

  it('renders the shared "← INDEX" back button (AC1)', async () => {
    const scene = await bootWeapons();
    const found = scene.children.list.find(
      (child): child is Phaser.GameObjects.Text =>
        child instanceof Phaser.GameObjects.Text &&
        child.text === BACK_TO_INDEX_LABEL,
    );
    expect(found).toBeDefined();
  });

  it('starts with exactly one drop on screen (AC3)', async () => {
    const scene = await bootWeapons();
    expect(scene.getDrops()).toHaveLength(1);
  });
});

describe('GymWeapons AC1/AC7: auto-fire produces bullets', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
  });

  async function bootWeapons(): Promise<GymWeapons> {
    booted = await bootScene([GymWeapons]);
    return booted!.scene as GymWeapons;
  }

  it('auto-fires the equipped weapon (cannon) in the heading direction', async () => {
    const scene = await bootWeapons();
    const player = scene.getPlayer()!;
    player.setPosition(480, 270);

    // Move right to establish a heading, then hold still.
    player.setInput({ up: false, down: false, left: false, right: true });
    player.physicsTick(0.5, scene.scale.width, scene.scale.height);

    // Advance past the cannon fire rate (375 ms — 2 shots per 80 BPM beat).
    scene.tick(0.5);

    const bullets = scene.getBullets();
    expect(bullets.length).toBeGreaterThan(0);
    // Cannon fires straight ahead → bullets fly rightward (positive vx).
    expect(bullets.every((b) => b.vx > 0)).toBe(true);
  });

  it('uses the single shared scene beat clock and fires on grid ticks (AC2/AC5)', async () => {
    const scene = await bootWeapons();
    const player = scene.getPlayer()!;
    player.setPosition(480, 270);

    scene.tick(0.5);

    // The gym's player shares the one scene-owned clock (no duplicate).
    expect(player.getBeatClock()).toBe(scene.getBeatClock());
    const shot = player.getLastShotTime('cannon');
    expect(shot).toBeDefined();
    // The shot is an exact onset of the cannon's Euclidean pattern
    // (AH-0MVYA1V8Z009SHMR), on the shared 16th-note lattice.
    const pattern = player.getFirePattern('cannon')!;
    expect(isOnGrid(shot!, pattern.stepMs, scene.getBeatClock().anchorMs)).toBe(
      true,
    );
    expect(
      isOnset(
        shot!,
        euclidPattern(pattern.k, pattern.n, pattern.rotation),
        pattern.stepMs,
        scene.getBeatClock().anchorMs,
      ),
    ).toBe(true);
  });

  it('the shared beat clock pauses with the gym (AC4)', async () => {
    const scene = await bootWeapons();
    scene.tick(0.5);
    const before = scene.getBeatClock().now();
    expect(before).toBeGreaterThan(0);

    // A paused scene's update is not called, so the clock holds its phase
    // while real animation frames elapse.
    scene.scene.pause();
    await advanceGame(booted!.game, 60);
    expect(scene.getBeatClock().now()).toBe(before);
  });

  it('real bullet spawns across frames land on grid ticks with multiple active weapons (AC2)', async () => {
    const scene = await bootWeapons();
    const player = scene.getPlayer()!;
    player.equipWeapon('spread');
    player.equipWeapon('rapid');

    // Deterministic shared grid anchored at t=0.
    scene.getBeatClock().reset();
    player.setBeatClock(scene.getBeatClock());

    const colorToWeapon = new Map<number, WeaponId>(
      (Object.keys(WEAPON_CATALOGUE) as WeaponId[]).map((id) => [
        WEAPON_CATALOGUE[id].bulletColor,
        id,
      ]),
    );
    const ticks: Record<WeaponId, number[]> = {
      cannon: [],
      spread: [],
      dual: [],
      rapid: [],
      wave_laser: [],
      ricochet: [],
      cluster: [],
      options: [],
      nova: [],
      mortar: [],
      arc: [],
      quake: [],
      depth_charge: [],
      rear_guard: [],
      broadside: [],
      railgun: [],
      shard_swarm: [],
      heavy_slug: [],
    };
    const original = scene.spawnPlayerBullet.bind(scene);
    vi.spyOn(scene, 'spawnPlayerBullet').mockImplementation(
      (x, y, vx, vy, color, lifetime) => {
        const weapon = colorToWeapon.get(color ?? 0);
        if (weapon) ticks[weapon].push(player.getLastShotTime(weapon)!);
        return original(x, y, vx, vy, color, lifetime);
      },
    );

    for (let i = 0; i < 120; i++) scene.tick(0.025); // 3000 ms at 25 ms
    vi.restoreAllMocks();

    const patterns: Partial<Record<WeaponId, ReturnType<Player['getFirePattern']>>> = {
      cannon: player.getFirePattern('cannon'),
      spread: player.getFirePattern('spread'),
      rapid: player.getFirePattern('rapid'),
    };

    for (const weapon of ['cannon', 'spread', 'rapid'] as WeaponId[]) {
      const pattern = patterns[weapon]!;
      const tile = euclidPattern(pattern.k, pattern.n, pattern.rotation);
      expect(ticks[weapon].length).toBeGreaterThan(0);
      for (const tick of ticks[weapon]) {
        // Every bullet lands on an onset of that weapon's pattern.
        expect(isOnGrid(tick, pattern.stepMs, 0)).toBe(true);
        expect(tick % pattern.stepMs).toBe(0);
        expect(isOnset(tick, tile, pattern.stepMs, 0)).toBe(true);
        expect(tick % 187.5).toBe(0); // all active weapons share the lattice
      }
    }
  });

  it('rapid weapon on top of the cannon produces more bullets over equal time (AC3)', async () => {
    // Rapid fires every 150 ms step (125 ms rate); cannon skips steps
    // (375 ms rate). Over 0.9 s rapid fires ~8 volleys, cannon ~3. With
    // the cumulative model the rapid scene fires cannon + rapid together,
    // so its bullet output is far higher than cannon alone.
    const scene = await bootWeapons();
    const player = scene.getPlayer()!;
    player.setPosition(480, 270);
    player.equipWeapon('rapid');
    player.setInput({ up: false, down: false, left: false, right: true });
    player.physicsTick(0.5, scene.scale.width, scene.scale.height);
    for (let i = 0; i < 6; i++) scene.tick(0.15);
    const rapidBullets = scene.getBullets().length;

    // Fresh scene with cannon for a fair comparison.
    booted?.game.destroy(true);
    booted = null;
    const scene2 = await bootWeapons();
    const player2 = scene2.getPlayer()!;
    player2.setPosition(480, 270);
    player2.setInput({ up: false, down: false, left: false, right: true });
    player2.physicsTick(0.5, scene2.scale.width, scene2.scale.height);
    for (let i = 0; i < 6; i++) scene2.tick(0.15);
    const cannonBullets = scene2.getBullets().length;

    expect(rapidBullets).toBeGreaterThan(cannonBullets);
  });

  it('bullets are removed once their lifetime elapses (wrap model, AH-0MU960UTE001PTV0)', async () => {
    const scene = await bootWeapons();
    const player = scene.getPlayer()!;
    player.setPosition(480, 270);
    player.setInput({ up: false, down: false, left: false, right: true });
    player.physicsTick(0.5, scene.scale.width, scene.scale.height);

    // Fire a volley (ship is stationary afterwards, no new shots).
    scene.tick(0.5);
    expect(scene.getBullets().length).toBeGreaterThan(0);

    // Advance bullets alone for 3 s — well past the cannon's 1.5 s
    // lifetime. Bullets wrap rather than culling off-screen, so they are
    // removed here purely by lifetime expiry.
    scene.advanceBullets(3);
    expect(scene.getBullets()).toHaveLength(0);
  });
});

describe('GymWeapons AC2: cumulative collection + reset', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
  });

  async function bootWeapons(): Promise<GymWeapons> {
    booted = await bootScene([GymWeapons]);
    return booted!.scene as GymWeapons;
  }

  it('starts equipped with cannon', async () => {
    const scene = await bootWeapons();
    expect(scene.getPlayer()!.getEquippedWeapon()).toBe('cannon');
  });

  it('collecting a weapon power-up adds it to the active set alongside the cannon (AC1)', async () => {
    const scene = await bootWeapons();
    const player = scene.getPlayer()!;
    player.setPosition(480, 270);

    // Grow a spread drop under the ship to full size, then collect it.
    scene.spawnDrop('spread', 480, 270);
    scene.advanceDrops(0.5);
    scene.collectOverlapping();

    // Cumulative: spread is ADDED — the cannon is never replaced (AC1).
    expect(player.getActiveWeapons()).toEqual(['cannon', 'spread']);

    // The 10 s timer is still running — many ticks later it remains active.
    for (let i = 0; i < 60; i++) {
      scene.tick(0.1); // 6 s total, inside the 10 s timeout
    }
    expect(player.getActiveWeapons()).toEqual(['cannon', 'spread']);
  });

  it('collecting multiple weapons makes the ship fire all patterns cumulatively (AC3)', async () => {
    const scene = await bootWeapons();
    const player = scene.getPlayer()!;
    player.setPosition(480, 270);

    // Collect spread, then dual — both stay active alongside the cannon.
    scene.spawnDrop('spread', 480, 270);
    scene.advanceDrops(0.5);
    scene.collectOverlapping();
    scene.spawnDrop('dual', 480, 270);
    scene.advanceDrops(0.5);
    scene.collectOverlapping();

    expect(player.getActiveWeapons()).toEqual(['cannon', 'spread', 'dual']);

    // One full fire cycle with all weapons ready: cannon (1 bullet) +
    // spread (3) + dual (2) = 6 fresh bullets, each in its weapon's colour.
    // The booted game loop can leave a stray cannon bullet on screen; advance
    // bullets alone until it expires (well past the 0.75 s player lifetime,
    // AH-0MUU131PU006O7ZD) so the assertion measures only this tick's volley.
    player.setInput({ up: false, down: false, left: false, right: true });
    player.physicsTick(0.5, scene.scale.width, scene.scale.height);
    scene.advanceBullets(1.0);
    expect(scene.getBullets()).toHaveLength(0);

    // Anchor the shared beat clock so this volley assertion is independent of
    // the legacy boot's phase: the real-time boot drains an unpredictable
    // number of rAF frames under full-suite parallel load, so a
    // one-shot-per-beat weapon (spread/dual, 750 ms) only lands its shot in a
    // fixed 0.6 s tick for some boot phases (AH-0MVF2H8ZY0002W7X). Reset and
    // re-attach the clock (the fire-cue precedent, AH-0MVF2HCPV003PQR4): every
    // active weapon re-schedules on the t=0 grid tick and fires in the single
    // tick below — no matter the boot phase.
    scene.getBeatClock().reset();
    player.setBeatClock(scene.getBeatClock());
    scene.tick(0.6);

    const bullets = scene.getBullets();
    expect(bullets.length).toBe(6);
    const colors = new Set(bullets.map((b) => b.color));
    expect(colors.has(0x00ffff)).toBe(true); // cannon cyan
    expect(colors.has(0xffaa00)).toBe(true); // spread orange
    expect(colors.has(0xff00ff)).toBe(true); // dual magenta
  });

  it('expired timed weapons are silently dropped and stop firing (AC5)', async () => {
    const scene = await bootWeapons();
    const player = scene.getPlayer()!;
    player.setPosition(480, 270);

    // Collect spread → active set is cannon + spread.
    scene.spawnDrop('spread', 480, 270);
    scene.advanceDrops(0.5);
    scene.collectOverlapping();
    expect(player.getActiveWeapons()).toEqual(['cannon', 'spread']);

    // 10 s of play later the timed weapon expires silently — no event,
    // it simply stops being active (AC5).
    scene.tick(10.1);
    expect(player.getActiveWeapons()).toEqual(['cannon']);

    // Auto-fire afterwards emits only the cannon's single straight volley.
    player.setInput({ up: false, down: false, left: false, right: true });
    player.physicsTick(0.5, scene.scale.width, scene.scale.height);
    const before = scene.getBullets().length;
    scene.tick(0.6);
    const bullets = scene.getBullets();
    expect(bullets.length - before).toBe(1); // cannon alone → 1 bullet
    expect(bullets.at(-1)!.color).toBe(0x00ffff); // cannon cyan only
  });

  it('the registry weapon row expires on the same scene tick as the ship (gym↔game parity)', async () => {
    const scene = await bootWeapons();
    const player = scene.getPlayer()!;
    player.setPosition(480, 270);
    const registry = scene.getEffectsRegistry();

    // A field pickup opens a temporary registry window, exactly as in the game.
    scene.spawnDrop('spread', 480, 270);
    scene.advanceDrops(0.5);
    scene.collectOverlapping();
    expect(
      registry.activeWeapons().map((weapon) => weapon.weaponId),
    ).toContain('spread');

    // The scene tick is the single timer owner: `EffectsRegistry.tick` removes
    // the row at the shared 10 s weapon timeout, in step with the ship's own
    // `tickWeaponTimers`. Before the parity fix the gym never ticked the
    // registry, so a stale row outlived the weapon (AH-0MVUGI5AS0084I1H).
    scene.tick(10.1);
    expect(
      registry.activeWeapons().map((weapon) => weapon.weaponId),
    ).not.toContain('spread');
    expect(player.hasWeapon('spread')).toBe(false);
  });

  it('collecting a Reset power-up preserves all timed weapons (AC4)', async () => {
    const scene = await bootWeapons();
    const player = scene.getPlayer()!;
    player.setPosition(480, 270);

    // Add two timed weapons first.
    scene.spawnDrop('spread', 480, 270);
    scene.advanceDrops(0.5);
    scene.collectOverlapping();
    scene.spawnDrop('dual', 480, 270);
    scene.advanceDrops(0.5);
    scene.collectOverlapping();
    expect(player.getActiveWeapons()).toEqual(['cannon', 'spread', 'dual']);

    // Collect a Reset drop — weapons are preserved (cannon is always permanent).
    scene.spawnDrop('reset', 480, 270);
    scene.advanceDrops(0.5);
    scene.collectOverlapping();
    // Reset drop no longer clears weapons — spread and dual are preserved.
    expect(player.getActiveWeapons()).toEqual(['cannon', 'spread', 'dual']);
    expect(player.getEquippedWeapon()).toBe('dual');
  });
});

describe('GymWeapons AC3: round-robin spawn order & lifecycle', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
  });

  async function bootWeapons(): Promise<GymWeapons> {
    booted = await bootScene([GymWeapons]);
    return booted!.scene as GymWeapons;
  }

  it('spawns exactly one drop at a time in round-robin order spread → … → arc → the five net-new weapons → reset', async () => {
    const scene = await bootWeapons();
    // First drop spawned in create().
    expect(scene.getDrops()).toHaveLength(1);
    expect(scene.getDrops()[0].weaponType).toBe('spread');

    // Cycle through the rest of the order (conventional, wave laser, ricochet,
    // cluster, options, AOE, the five net-new weapons, then Reset).
    for (const expected of [
      'dual',
      'rapid',
      'wave_laser',
      'ricochet',
      'cluster',
      'options',
      'nova',
      'mortar',
      'arc',
      'quake',
      'depth_charge',
      'rear_guard',
      'broadside',
      'railgun',
      'shard_swarm',
      'heavy_slug',
      'reset',
    ]) {
      scene.tick(7.1); // previous despawns (>7 s), next spawns
      const drops = scene.getDrops();
      expect(drops).toHaveLength(1); // one at a time (AC3)
      expect(drops[0].weaponType).toBe(expected);
    }

    // The next cycle wraps back around to spread.
    scene.tick(7.1);
    expect(scene.getDrops()[0].weaponType).toBe('spread');
  });

  it('drops grow from scale 0 to full size (grow window ~0.5 s)', async () => {
    const scene = await bootWeapons();
    const drop = scene.spawnDrop('spread', 480, 270);
    expect(drop.powerUp.currentScale).toBeCloseTo(0, 5);

    scene.advanceDrops(0.25);
    expect(drop.powerUp.currentScale).toBeCloseTo(0.5, 5);

    scene.advanceDrops(0.25);
    expect(drop.powerUp.currentScale).toBeCloseTo(1, 5);
  });

  it('drops shrink to nothing and despawn after their lifetime', async () => {
    const scene = await bootWeapons();
    const drop = scene.spawnDrop('spread', 480, 270);

    scene.advanceDrops(6.0); // grow + hold
    expect(drop.powerUp.state).not.toBe('despawned');
    scene.advanceDrops(0.51); // start shrinking
    expect(drop.powerUp.state).toBe('shrinking');
    scene.advanceDrops(0.51); // finish shrinking → despawned
    expect(drop.powerUp.state).toBe('despawned');
    expect(drop.powerUp.currentScale).toBe(0);
  });

  it('drops live for 7 seconds (WEAPON_DROP_LIFETIME)', async () => {
    const scene = await bootWeapons();
    const drop = scene.spawnDrop('spread', 480, 270);

    scene.advanceDrops(6.9);
    expect(drop.powerUp.state).not.toBe('despawned');

    scene.advanceDrops(0.1);
    expect(drop.powerUp.state).toBe('despawned');
  });
});

describe('GymWeapons AC4: collection gating', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
  });

  async function bootWeapons(): Promise<GymWeapons> {
    booted = await bootScene([GymWeapons]);
    return booted!.scene as GymWeapons;
  }

  it('does not collect a drop below the 3% scale threshold (AC4)', async () => {
    const scene = await bootWeapons();
    const player = scene.getPlayer()!;
    player.setPosition(480, 270);

    const drop = scene.spawnDrop('spread', 480, 270);
    scene.advanceDrops(0.01); // scale ≈ 2%, below the 3% threshold
    expect(drop.powerUp.currentScale).toBeCloseTo(0.02, 5);

    const before = scene.getDrops().length;
    scene.collectOverlapping();

    // Drop not collected, weapon not swapped.
    expect(scene.getDrops().length).toBeGreaterThanOrEqual(before);
    expect(player.getEquippedWeapon()).toBe('cannon');
  });

  it('collects a drop at/above the 3% scale threshold and applies its weapon (AC4)', async () => {
    const scene = await bootWeapons();
    const player = scene.getPlayer()!;
    player.setPosition(480, 270);

    scene.spawnDrop('dual', 480, 270);
    scene.advanceDrops(0.5); // full size → collectible

    const before = scene.getDrops().length;
    scene.collectOverlapping();

    expect(scene.getDrops().length).toBe(before - 1); // consumed
    expect(player.getEquippedWeapon()).toBe('dual');
  });

  it('collection does not pause or reset the next spawn cadence (AC4)', async () => {
    const scene = await bootWeapons();
    const player = scene.getPlayer()!;
    player.setPosition(480, 270);

    // Collect a drop early: place one under the ship, grow it, collect it.
    scene.spawnDrop('rapid', 480, 270);
    scene.advanceDrops(0.5);
    scene.collectOverlapping();
    expect(player.getEquippedWeapon()).toBe('rapid');

    // The schedule is unchanged: the second round-robin drop (dual) still
    // spawns at the 7 s mark (the boot spread drop, at y=100, has
    // despawned by then).
    scene.tick(7.0);
    const drops = scene.getDrops();
    expect(drops).toHaveLength(1);
    expect(drops[0].weaponType).toBe('dual');
  });
});

describe('GymWeapons AC5: shared parameterised timing (7 s vs 5 s)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
  });

  async function bootWeapons(): Promise<GymWeapons> {
    booted = await bootScene([GymWeapons]);
    return booted!.scene as GymWeapons;
  }

  it('uses the 7 s weapon lifetime, not the 5 s non-combat lifetime (AC5, AC7)', async () => {
    const scene = await bootWeapons();
    const drop = scene.spawnDrop('spread', 480, 270);

    // At 5 s (the non-combat gym's lifetime) the weapon drop is still at
    // full size (holding).
    scene.advanceDrops(5.0);
    expect(drop.powerUp.state).toBe('holding');
    expect(drop.powerUp.currentScale).toBe(1);

    // At 6.9 s: shrinking.
    scene.advanceDrops(1.9);
    expect(drop.powerUp.state).toBe('shrinking');

    // At 7.0 s: despawned.
    scene.advanceDrops(0.1);
    expect(drop.powerUp.state).toBe('despawned');
  });
});

describe('GymWeapons — scheme-aware input routing (parent AC1/AC2/AC3)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
  });

  async function bootWeapons(): Promise<GymWeapons> {
    booted = await bootScene([GymWeapons]);
    return booted!.scene as GymWeapons;
  }

  /** Re-installs a fresh AsteroidsModel with facing reset to 0. */
  function resetToAsteroids(player: Player): void {
    player.setScheme('fourDirectional');
    player.setScheme('asteroids');
  }

  it('asteroids: Up arrow / W = forward thrust — the ship moves in its facing direction, never upward (regression: asteroids player never receives 4-directional input)', async () => {
    const scene = await bootWeapons();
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

  it('asteroids: A/Left = turnLeft and D/Right = turnRight — the ship rotates (AH-0MTFORPJ2003RWWQ)', async () => {
    const scene = await bootWeapons();
    const player = scene.getPlayer()!;
    player.setScheme('asteroids');
    expect(player.getHeading()).toBe(0);

    // WASD path: A → turnLeft (CCW, wraps to 2π−0.375); D → turnRight (+0.375).
    // The spin-up ramp reaches the 3 rad/s cap at t=0.25s, so a 0.25s turn
    // rotates 0.375 rad (AH-0MUNS42NA000N41U).
    scene.getWasd()!.A.isDown = true;
    scene.tick(0.25);
    scene.getWasd()!.A.isDown = false;
    expect(player.getHeading()).toBeCloseTo(2 * Math.PI - 0.375, 3);

    resetToAsteroids(player);
    scene.getWasd()!.D.isDown = true;
    scene.tick(0.25);
    scene.getWasd()!.D.isDown = false;
    expect(player.getHeading()).toBeCloseTo(0.375, 3);

    // Arrow path: Left → turnLeft; Right → turnRight.
    resetToAsteroids(player);
    scene.getCursors()!.left.isDown = true;
    scene.tick(0.25);
    scene.getCursors()!.left.isDown = false;
    expect(player.getHeading()).toBeCloseTo(2 * Math.PI - 0.375, 3);

    resetToAsteroids(player);
    scene.getCursors()!.right.isDown = true;
    scene.tick(0.25);
    scene.getCursors()!.right.isDown = false;
    expect(player.getHeading()).toBeCloseTo(0.375, 3);
  });

  it('routes input by the player scheme at read time — the same held Up arrow maps differently per scheme (AC2/AC3)', async () => {
    const scene = await bootWeapons();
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

describe('GymWeapons AC2 — player shoot audio per equipped weapon (AC6b)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    vi.restoreAllMocks();
  });

  async function bootWeapons(): Promise<GymWeapons> {
    booted = await bootScene([GymWeapons]);
    return booted!.scene as GymWeapons;
  }

  /**
   * Fires exactly one volley of the given weapon from a stationary heading.
   *
   * The scene's shared beat clock is a real-time accumulator, so after the
   * legacy (wall-clock) boot its phase varies with how many rAF frames
   * happened to drain under full-suite parallel load. A weapon schedules its
   * first shot on the next 750 ms grid tick, so advancing a fixed 0.6 s tick
   * only reaches that tick for some boot phases — the dual cue test was
   * load-sensitive for exactly that reason (AH-0MVF2HCPV003PQR4).
   *
   * Reset the shared beat clock to 0 and re-schedule the player's weapons on
   * it (the PlayScene fire-cue precedent) so the equipped weapon's first shot
   * lands on the t=0 grid tick and fires in the short frame below regardless
   * of the boot phase. One short frame delivers exactly one volley.
   */
  function fireOnce(scene: GymWeapons, weapon: 'cannon' | 'spread' | 'dual' | 'rapid'): void {
    const player = scene.getPlayer()!;
    player.setPosition(480, 270);
    // Establish a heading (move right) without advancing the beat clock.
    player.setInput({ up: false, down: false, left: false, right: true });
    player.physicsTick(0.5, scene.scale.width, scene.scale.height);
    scene.getBeatClock().reset();
    player.setBeatClock(scene.getBeatClock());
    player.equipWeapon(weapon);
    scene.tick(0.05);
  }

  it('auto-firing the cannon plays the shared fire cue exactly once per shot', async () => {
    const fireSound = vi.spyOn(effectsModule, 'playWeaponFireSound');
    const scene = await bootWeapons();
    // Boot auto-fires the default cannon; clear so we assert only the
    // shots fired below.
    vi.clearAllMocks();

    fireOnce(scene, 'cannon');

    expect(fireSound).toHaveBeenCalledTimes(1);
    expect(fireSound).toHaveBeenCalledWith('cannon');
  });

  it('auto-firing the spread weapon plays its fire cue once per shot, not per bullet', async () => {
    const fireSound = vi.spyOn(effectsModule, 'playWeaponFireSound');
    const scene = await bootWeapons();
    vi.clearAllMocks();

    fireOnce(scene, 'spread');

    // Spread fires 3 bullets per shot but the cue plays once. With the
    // cumulative model the permanently-active cannon fires too, so both
    // the spread cue and the cannon cue play once per volley.
    expect(fireSound).toHaveBeenCalledTimes(2);
    expect(fireSound).toHaveBeenCalledWith('spread');
    expect(fireSound).toHaveBeenCalledWith('cannon');
  });

  it('auto-firing the dual weapon plays its fire cue once per shot, not per bullet', async () => {
    const fireSound = vi.spyOn(effectsModule, 'playWeaponFireSound');
    const scene = await bootWeapons();
    vi.clearAllMocks();

    fireOnce(scene, 'dual');

    // Dual fires 2 bullets per shot and the permanently-active cannon fires
    // too (cumulative model), but each weapon's cue plays exactly once per
    // volley — not once per bullet.
    expect(fireSound).toHaveBeenCalledTimes(2);
    expect(fireSound).toHaveBeenCalledWith('dual');
    expect(fireSound).toHaveBeenCalledWith('cannon');
  });

  it('auto-firing the rapid weapon plays its fire cue once per shot', async () => {
    const fireSound = vi.spyOn(effectsModule, 'playWeaponFireSound');
    const scene = await bootWeapons();
    vi.clearAllMocks();

    fireOnce(scene, 'rapid');

    // Rapid fires 6 shots per beat; one volley is one cue per firing weapon.
    expect(fireSound).toHaveBeenCalledTimes(2);
    expect(fireSound).toHaveBeenCalledWith('rapid');
    expect(fireSound).toHaveBeenCalledWith('cannon');
  });

  it('weapon pickup collection plays the unique per-weapon activation cue (AC6c)', async () => {
    const spreadPickup = vi.spyOn(effectsModule, 'playSpreadPickupSound');
    const dualPickup = vi.spyOn(effectsModule, 'playDualPickupSound');
    const rapidPickup = vi.spyOn(effectsModule, 'playRapidPickupSound');
    const resetPickup = vi.spyOn(effectsModule, 'playResetPickupSound');
    const scene = await bootWeapons();
    const player = scene.getPlayer()!;
    player.setPosition(480, 270);

    // Collect Spread.
    scene.spawnDrop('spread', 480, 270);
    scene.advanceDrops(0.5);
    scene.collectOverlapping();
    expect(spreadPickup).toHaveBeenCalledTimes(1);
    expect(dualPickup).not.toHaveBeenCalled();
    expect(rapidPickup).not.toHaveBeenCalled();
    expect(resetPickup).not.toHaveBeenCalled();

    // Collect Dual.
    scene.spawnDrop('dual', 480, 270);
    scene.advanceDrops(0.5);
    scene.collectOverlapping();
    expect(dualPickup).toHaveBeenCalledTimes(1);
    expect(spreadPickup).toHaveBeenCalledTimes(1); // unchanged

    // Collect Rapid.
    scene.spawnDrop('rapid', 480, 270);
    scene.advanceDrops(0.5);
    scene.collectOverlapping();
    expect(rapidPickup).toHaveBeenCalledTimes(1);

    // Collect Reset — plays the reset pickup cue, weapons preserved.
    scene.spawnDrop('reset', 480, 270);
    scene.advanceDrops(0.5);
    scene.collectOverlapping();
    expect(resetPickup).toHaveBeenCalledTimes(1);
    // Reset no longer changes equipped weapon — last weapon stays equipped.
    expect(player.getEquippedWeapon()).toBe('rapid');
  });
});

describe('GymWeapons — larger drops with glowing bubble (AH-0MTG5MGPZ00986B4)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
  });

  async function bootWeapons(): Promise<GymWeapons> {
    booted = await bootScene([GymWeapons]);
    return booted!.scene as GymWeapons;
  }

  it('AC2/AC4 — each weapon drop draws Graphics (bubble + icon) scaled with its lifecycle; despawn destroys them', async () => {
    const scene = await bootWeapons();
    const drop = scene.spawnDrop('spread', 480, 270);
    const graphics = drop.graphics;

    // Bubble+icon graphics created, on the display list, at scale 0.
    expect(graphics).toBeInstanceOf(Phaser.GameObjects.Graphics);
    expect(scene.children.list).toContain(graphics);
    expect(graphics.scaleX).toBeCloseTo(0, 5);

    // Grows with the lifecycle: after the 0.5 s grow window → full scale.
    scene.advanceDrops(0.5);
    expect(drop.powerUp.currentScale).toBeCloseTo(1, 5);
    expect(graphics.scaleX).toBeCloseTo(1, 5);

    // Shrinks and is destroyed when the drop despawns (7 s lifetime).
    scene.advanceDrops(6.6); // grow 0.5 + hold + shrink ⇒ despawned by 7.1 s
    expect(drop.powerUp.state).toBe('despawned');
    expect(graphics.active).toBe(false); // destroyed — removed from the scene
    expect(scene.children.list).not.toContain(graphics);
  });

  it('AC3 — a weapon drop whose hull touches the visible bubble (31 px) is collected', async () => {
    const scene = await bootWeapons();
    const player = scene.getPlayer()!;
    player.setPosition(480, 270);

    // Full-scale boundary: hull 10 + bubble 16 × 1.4 = 32.4 px. At 31 px the
    // ship hull touches the crisp bubble ring → collected.
    scene.spawnDrop('dual', 511, 270);
    scene.advanceDrops(0.5); // grow to full size
    scene.collectOverlapping();

    expect(player.getEquippedWeapon()).toBe('dual');
  });

  it('AC3 — a weapon drop just beyond the bubble boundary (34 px) is not collected', async () => {
    const scene = await bootWeapons();
    const player = scene.getPlayer()!;
    player.setPosition(480, 270);

    scene.spawnDrop('dual', 480 + 34, 270); // 34 px > 32.4 px bubble boundary
    scene.advanceDrops(0.5); // grow to full size (collectible but out of range)
    scene.collectOverlapping();

    expect(player.getEquippedWeapon()).toBe('cannon');
    expect(scene.getDrops().length).toBeGreaterThan(0); // drop still on field
  });
});

describe('GymWeapons — collection absorb VFX + pop SFX (AH-0MUBYXRT4002H3GY)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    vi.restoreAllMocks();
  });

  async function bootWeapons(): Promise<GymWeapons> {
    booted = await bootScene([GymWeapons]);
    return booted!.scene as GymWeapons;
  }

  it('collection starts the absorb animation and keeps the Graphics alive', async () => {
    const spawnSpy = vi.spyOn(collectAnimationModule, 'spawnCollectAnimation');
    const scene = await bootWeapons();
    const player = scene.getPlayer()!;
    player.setPosition(480, 270);
    const drop = scene.spawnDrop('spread', 480, 270);
    scene.advanceDrops(0.5);

    scene.collectOverlapping();

    expect(spawnSpy).toHaveBeenCalledTimes(1);
    expect(scene.getDrops()).not.toContain(drop);
    expect(scene.getCollectAnimations()).toHaveLength(1);
    expect(drop.graphics.active).toBe(true);
  });

  it('the absorb animation completes and destroys the drop Graphics', async () => {
    const scene = await bootWeapons();
    const player = scene.getPlayer()!;
    player.setPosition(480, 270);
    const drop = scene.spawnDrop('spread', 480, 270);
    scene.advanceDrops(0.5);
    scene.collectOverlapping();
    expect(scene.getCollectAnimations()).toHaveLength(1);

    // Advance well past the ≤ 0.3 s absorb duration.
    scene.tick(0.5);

    expect(scene.getCollectAnimations()).toHaveLength(0);
    expect(drop.graphics.active).toBe(false);
  });

  it('collection plays the generic pop SFX exactly once (no re-collect)', async () => {
    const popSound = vi.spyOn(effectsModule, 'playPowerUpCollectPopSound');
    const scene = await bootWeapons();
    const player = scene.getPlayer()!;
    player.setPosition(480, 270);
    scene.spawnDrop('spread', 480, 270);
    scene.advanceDrops(0.5);

    scene.collectOverlapping();
    expect(popSound).toHaveBeenCalledTimes(1);

    scene.tick(0.5);
    expect(popSound).toHaveBeenCalledTimes(1);
  });
});

describe('GymWeapons — help overlay (AH-0MUAYB67I002REOZ)', () => {
  let booted: BootedGame | null = null;
  const settle = () => advanceGame(booted!.game, 150);

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
  });

  async function bootHelp(): Promise<GymWeapons> {
    booted = await bootScene([GymWeapons, HelpScene]);
    return booted.scene as GymWeapons;
  }

  it('AC1 — renders a Help (?) button next to ← INDEX', async () => {
    const scene = await bootHelp();
    expect(scene.getHelpHandle()).not.toBeNull();
    expect(scene.getHelpHandle()!.button.text).toBe(HELP_BUTTON_LABEL);
  });

  it('AC1/AC2 — opening help pauses the gym and lists cannon + drop pool', async () => {
    const scene = await bootHelp();
    scene.getHelpHandle()!.openHelp();
    await settle();

    expect(booted!.game.scene.isPaused('GymWeapons')).toBe(true);
    const help = booted!.game.scene.getScene('HelpScene') as HelpScene;
    expect(help.getEntries().map((e) => e.id)).toEqual([
      'cannon',
      'spread',
      'dual',
      'rapid',
      'wave_laser',
      'ricochet',
      'cluster',
      'options',
      'nova',
      'mortar',
      'arc',
      'quake',
      'depth_charge',
      'rear_guard',
      'broadside',
      'railgun',
      'shard_swarm',
      'heavy_slug',
      'reset',
    ]);
  });

  it('AC4 — ? closes help and resumes the gym where it paused', async () => {
    const scene = await bootHelp();
    scene.getHelpHandle()!.openHelp();
    await settle();

    window.dispatchEvent(new KeyboardEvent('keydown', { key: '?' }));
    await settle();

    expect(booted!.game.scene.isActive('HelpScene')).toBe(false);
    expect(scene.sys.isActive()).toBe(true);
  });
});

// ── Parent AH-0MUDCT7EU0061OSZ: re-based on the narrower shared core ───

describe('GymWeapons — re-based on the shared CombatScene core', () => {
  it('extends the shared combat core (prototype identity)', () => {
    expect(Object.getPrototypeOf(GymWeapons.prototype)).toBe(
      CombatScene.prototype,
    );
    // The combat core itself extends the narrower shared base.
    expect(Object.getPrototypeOf(CombatScene.prototype)).toBe(
      CombatCoreScene.prototype,
    );
  });

  it('inherits auto-fire/collection/input instead of defining local copies', () => {
    for (const method of [
      '_autoFire',
      '_collectDrop',
      '_readPlayerInput',
      'spawnPlayerBullet',
    ] as const) {
      expect(
        Object.prototype.hasOwnProperty.call(
          GymWeapons.prototype,
          method,
        ),
      ).toBe(false);
      expect(
        (GymWeapons.prototype as unknown as Record<string, unknown>)[method],
      ).toBe(
        (CombatCoreScene.prototype as unknown as Record<string, unknown>)[
          method
        ],
      );
    }
  });

  it('manages its bullets through the shared playerBullets list (AC4)', async () => {
    const booted = await bootScene([GymWeapons]);
    const scene = booted.scene as GymWeapons;

    // The shared `spawnPlayerBullet` writes into the same list that the
    // gym exposes through `getBullets()` — no gym-local bullet list.
    const bullet = scene.spawnPlayerBullet(1, 2, 3, 4);
    expect(scene.getBullets()).toContain(bullet);
    const shared = (scene as unknown as { playerBullets: unknown[] })
      .playerBullets;
    expect(shared).toContain(bullet);

    booted.game.destroy(true);
  });
});

describe('GymWeapons — restart/teardown parity (AH-0MUII3FYN0072QRT, gap 10)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
  });

  async function bootWeapons(): Promise<GymWeapons> {
    booted = await bootScene([GymWeapons]);
    return booted.scene as GymWeapons;
  }

  it('AC1 — a same-instance stop/restart clears every applied effect', async () => {
    const scene = await bootWeapons();
    const registry = scene.getEffectsRegistry();

    registry.applyWeapon('spread', true);
    registry.applyCollect('magnet', true);
    registry.applyCollect('teleport');
    expect(registry.activeWeapons().length).toBeGreaterThan(0);
    expect(registry.magnetStacks()).toBe(1);
    expect(registry.hasTeleport()).toBe(true);

    scene.events.emit(Phaser.Scenes.Events.SHUTDOWN);
    expect(registry.activeWeapons()).toHaveLength(0);
    expect(registry.magnetStacks()).toBe(0);
    expect(registry.hasTeleport()).toBe(false);

    expect(() => scene.create()).not.toThrow();
    expect(scene.getEffectsRegistry()).toBe(registry);
    expect(scene.getEffectsRegistry().activeWeapons()).toHaveLength(0);
    expect(scene.getEffectsRegistry().magnetStacks()).toBe(0);
    expect(scene.getEffectsRegistry().hasTeleport()).toBe(false);
  });

  it('AC2 — teardown clears the ship, drops, bullets and animations', async () => {
    const scene = await bootWeapons();
    scene.spawnDrop('spread', 480, 270);
    scene.spawnPlayerBullet(1, 1, 0, 0);
    expect(scene.getDrops().length).toBeGreaterThan(0);

    scene.events.emit(Phaser.Scenes.Events.SHUTDOWN);

    expect(scene.getPlayer()).toBeNull();
    expect(scene.getDrops()).toHaveLength(0);
    expect(scene.getBullets()).toHaveLength(0);
    expect(scene.getCollectAnimations()).toHaveLength(0);

    expect(() => scene.create()).not.toThrow();
    expect(scene.getPlayer()).not.toBeNull();
    expect(scene.getBullets()).toHaveLength(0);
  });
});
describe('GymWeapons — AOE weapon demonstration (F6 AC1/AC3)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
  });

  async function bootAoe(): Promise<GymWeapons> {
    booted = await bootScene([GymWeapons]);
    return booted!.scene as GymWeapons;
  }

  it('spawns three inert practice targets so the AOE effects are visible', async () => {
    const scene = await bootAoe();
    expect(scene.getTargets()).toHaveLength(3);
    for (const target of scene.getTargets()) {
      expect(target.alive).toBe(true);
      expect(target.getHitRadius()).toBeGreaterThan(0);
    }
  });

  it('Nova resolves its ring against the practice targets through the shared core', async () => {
    const scene = await bootAoe();
    const player = scene.getPlayer()!;
    player.equipWeapon('nova');

    scene.tick(3.0); // Nova's 3000 ms beat cadence

    // The nearest (centre) target is within the halved Nova reach (45 px
    // radius + 14 px target radius); the upper two are ~70 px from the ship
    // (outside that reach) and survive.
    const targets = scene.getTargets();
    expect(targets[0].alive).toBe(false);
    expect(targets[1].alive).toBe(true);
    expect(targets[2].alive).toBe(true);
    // The shared Nova ring VFX was registered.
    expect(scene.getAoeEffects().length).toBeGreaterThanOrEqual(1);
  });

  it('Nova ring fires the baked impact cue through the shared AOE seam (parity, AH-0MV822BPT002GF17)', async () => {
    const scene = await bootAoe();
    const player = scene.getPlayer()!;
    player.equipWeapon('nova');
    const cue = vi.spyOn(effectsModule, 'playNovaImpactSound');

    scene.tick(3.0); // Nova's 3000 ms beat cadence

    // The gym consumes the same shared onFire AOE VFX seam as the game, so
    // the ring expansion plays the identical baked nova impact cue (parity).
    expect(cue).toHaveBeenCalledTimes(1);
    expect(scene.getAoeEffects().length).toBeGreaterThanOrEqual(1);
  });

  it('Mortar blast fires the baked impact cue through the shared AOE seam (parity, AH-0MV822C250051OVN)', async () => {
    const scene = await bootAoe();
    const player = scene.getPlayer()!;
    player.equipWeapon('mortar');
    const impactCue = vi.spyOn(effectsModule, 'playMortarImpactSound');

    scene.tick(1.5); // Mortar's 1500 ms beat cadence

    // The gym consumes the same shared onRandom AOE detonation seam as the
    // game, so the shell landing plays the identical baked mortar impact cue
    // (parity). The sampled blast may be off-screen, so no graphics assertion.
    expect(impactCue).toHaveBeenCalledTimes(1);
  });

  it('Arc chains between the practice targets through the shared core', async () => {
    const scene = await bootAoe();
    const player = scene.getPlayer()!;
    player.equipWeapon('arc');

    scene.tick(0.75); // Arc's 750 ms beat cadence

    // Nearest (centre) target plus the first chained neighbour (35 px away,
    // inside the shipped Arc chain reach). The third practice target sits
    // 50 px from the second hop — outside the Arc's trimmed 46 px reach — so
    // it survives (AH-0MVWAVKS0005P9VN).
    const targets = scene.getTargets();
    expect(targets[0].alive).toBe(false);
    expect(targets[1].alive).toBe(false);
    expect(targets[2].alive).toBe(true);
    expect(scene.getAoeEffects().length).toBeGreaterThanOrEqual(1);
  });

  it('Arc chain fires the baked impact cue through the shared chain seam (parity, AH-0MV822CE7004MQ14)', async () => {
    const scene = await bootAoe();
    const player = scene.getPlayer()!;
    player.equipWeapon('arc');
    const impactCue = vi.spyOn(effectsModule, 'playWeaponImpactCue');

    scene.tick(0.75); // Arc's 750 ms beat cadence

    // The gym consumes the same shared onFire chain seam as the game, so the
    // chaining bolt dispatches the identical baked arc impact cue the moment
    // it connects (parity). The bolt VFX (jagged lightning) must register too.
    expect(impactCue).toHaveBeenCalledWith('playArcImpactSound');
    expect(scene.getAoeEffects().length).toBeGreaterThanOrEqual(1);
  });

  it('Mortar detonates at a random point within range through the shared core', async () => {
    const scene = await bootAoe();
    const player = scene.getPlayer()!;
    player.equipWeapon('mortar');

    // The ship sits at the play-area centre, so every sampled detonation point
    // is on-screen and the shared blast VFX registers at fire time.
    scene.tick(1.5); // Mortar's 1500 ms beat cadence

    expect(scene.getAoeEffects().length).toBeGreaterThanOrEqual(1);
  });

  it('collects an AOE weapon drop through the shared collection path', async () => {
    const scene = await bootAoe();
    const player = scene.getPlayer()!;
    player.setPosition(480, 270);

    scene.spawnDrop('nova', 480, 270);
    scene.advanceDrops(0.5); // full size → collectible
    scene.collectOverlapping();

    expect(player.hasWeapon('nova')).toBe(true);
  });

  it('respawns the practice targets once the AOE weapons have cleared them', async () => {
    const scene = await bootAoe();
    for (const target of scene.getTargets()) target.destroySelf();
    expect(scene.getTargets().every((t) => !t.alive)).toBe(true);

    // Tick past the respawn delay so the cleared tripod comes back.
    scene.tick(2.5);

    expect(scene.getTargets()).toHaveLength(3);
    for (const target of scene.getTargets()) expect(target.alive).toBe(true);
  });

  it('inherits the AOE dispatch/VFX from the shared core (no gym-local copy)', () => {
    for (const method of [
      'onAoeFired',
      'onAoeRandomFired',
      'applyAoeEffect',
      'spawnAoeEffectVfx',
      'spawnArcChainVfx',
    ] as const) {
      expect(
        Object.prototype.hasOwnProperty.call(GymWeapons.prototype, method),
        `GymWeapons must not define ${method}`,
      ).toBe(false);
      expect(
        (GymWeapons.prototype as unknown as Record<string, unknown>)[method],
        `GymWeapons.${method} must be the shared CombatScene hook`,
      ).toBe(
        (CombatScene.prototype as unknown as Record<string, unknown>)[method],
      );
    }
  });
});

describe('GymWeapons — wave-laser hitscan beam (AH-0MVREBUJ5004HDRQ, AC1/AC2/AC3/AC4)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    vi.restoreAllMocks();
  });

  async function bootWeapons(): Promise<GymWeapons> {
    booted = await bootScene([GymWeapons]);
    return booted!.scene as GymWeapons;
  }

  /**
   * Fires exactly one wave-laser volley along the given heading from a fixed
   * muzzle position: the shared beat clock is reset so the shot lands on the
   * t=0 grid tick and the stationary heading is pinned so the beam direction
   * is deterministic.
   */
  function fireWaveLaser(
    scene: GymWeapons,
    muzzle: { x: number; y: number },
    headingRad: number,
  ): void {
    const player = scene.getPlayer()!;
    player.setDefaultHeading(headingRad);
    // The ship's authoritative position lives in its movement state, so move
    // it through the same bounded-drag seam the tractor beam uses (a plain
    // `setPosition` is overwritten by the next physics tick).
    const state = player.getMovementState();
    player.applyExternalDrag(muzzle.x - state.x, muzzle.y - state.y, 1);
    scene.getBeatClock().reset();
    player.setBeatClock(scene.getBeatClock());
    player.equipWeapon('wave_laser', true);
    scene.tick(0.05);
  }

  it('fires one red beam that stops at the first practice target (AC1/AC2)', async () => {
    const beamSpy = vi.spyOn(hitscanBeamModule, 'spawnHitscanBeam');
    const scene = await bootWeapons();
    // Pin the per-shot RNG draws so the (random, nearest-enemy-biased)
    // direction is deterministic: 0 gives the +x uniform candidate AND an
    // aimed roll that aims at the target straight to the right.
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const targets = scene.getTargets();
    // targets[1] (455,205) and targets[2] (505,205) are horizontally aligned;
    // the ship fires from the left of both.
    expect(targets[1].x).toBeCloseTo(455, 6);
    expect(targets[2].x).toBeCloseTo(505, 6);

    fireWaveLaser(scene, { x: 355, y: 205 }, 0);

    // Exactly one beam (no fan, no pair) and no travelling wave-laser bullet.
    expect(beamSpy).toHaveBeenCalledTimes(1);
    const [beamScene, segments, options] = beamSpy.mock.calls[0];
    expect(beamScene).toBeInstanceOf(GymWeapons);
    expect(options!.color).toBe(WEAPON_CATALOGUE.wave_laser.bulletColor);
    expect(options!.color).toBe(0xff0000);
    expect(options!.duration).toBeCloseTo(0.3, 6);
    // The beam is truncated at the first target it meets: the near target is
    // destroyed, the one behind it is untouched (1 damage, stops at intercept).
    expect(segments).toHaveLength(1);
    expect(targets[1].alive).toBe(false);
    expect(targets[2].alive).toBe(true);
    expect(
      scene.getBullets().filter((b) => b.color === 0xff0000),
    ).toHaveLength(0);
  });

  it('plays its sci-fi laser fire cue once per shot through the shared dispatcher (AC5)', async () => {
    const fireSound = vi.spyOn(effectsModule, 'playWeaponFireSound');
    const scene = await bootWeapons();
    vi.clearAllMocks();

    fireWaveLaser(scene, { x: 355, y: 205 }, 0);

    // One cue per shot, dispatched through the single shared
    // `playWeaponFireSound` seam (never a per-scene direct cue call). The
    // permanent cannon fires on the same grid tick, so count only the beam.
    expect(
      fireSound.mock.calls.filter(([id]) => id === 'wave_laser'),
    ).toHaveLength(1);
  });

  it('runs its short level-0 extent and wraps at the edge when nothing intercepts it (AC1/AC6)', async () => {
    const beamSpy = vi.spyOn(hitscanBeamModule, 'spawnHitscanBeam');
    const scene = await bootWeapons();
    // Pin the RNG so the uniform candidate is +x and no target attracts it.
    vi.spyOn(Math, 'random').mockReturnValue(0);
    // Clear the practice targets so the ray meets nothing.
    for (const target of scene.getTargets()) target.destroySelf();

    // Fire right from 40 px inside the right edge: the ray leaves the right
    // wall and re-enters from the left for the remaining 200 px.
    fireWaveLaser(scene, { x: GAME_WIDTH - 40, y: 400 }, 0);

    expect(beamSpy).toHaveBeenCalledTimes(1);
    const segments = beamSpy.mock.calls[0][1] as {
      x1: number;
      y1: number;
      x2: number;
      y2: number;
    }[];
    const total = segments.reduce(
      (sum, s) => sum + Math.hypot(s.x2 - s.x1, s.y2 - s.y1),
      0,
    );
    // A quarter of the old full-screen 960 px beam (AC1).
    expect(total).toBeCloseTo(240, 6);
    expect(segments.length).toBeGreaterThanOrEqual(2);
    expect(segments[0].x2).toBeCloseTo(GAME_WIDTH, 6);
    expect(segments[1].x1).toBeCloseTo(0, 6);
    expect(segments[1].x2).toBeCloseTo(200, 6);
  });

  it('fires in the RNG-drawn direction — uniform 360° with nothing alive (AC2)', async () => {
    const beamSpy = vi.spyOn(hitscanBeamModule, 'spawnHitscanBeam');
    const scene = await bootWeapons();
    // A quarter of a turn: straight down, i.e. NOT along the ship's heading.
    vi.spyOn(Math, 'random').mockReturnValue(0.25);
    for (const target of scene.getTargets()) target.destroySelf();

    fireWaveLaser(scene, { x: 400, y: 200 }, 0);

    expect(beamSpy).toHaveBeenCalledTimes(1);
    const segments = beamSpy.mock.calls[0][1] as {
      x1: number;
      y1: number;
      x2: number;
      y2: number;
    }[];
    expect(segments).toHaveLength(1);
    expect(segments[0].x1).toBeCloseTo(400, 6);
    expect(segments[0].y1).toBeCloseTo(200, 6);
    // 240 px down the uniform candidate ray, not 240 px along +x.
    expect(segments[0].x2).toBeCloseTo(400, 6);
    expect(segments[0].y2).toBeCloseTo(440, 6);
  });

  it('anchors the beam to the moving ship through the shared seam (AC5)', async () => {
    const beamSpy = vi.spyOn(hitscanBeamModule, 'spawnHitscanBeam');
    const scene = await bootWeapons();
    // Pin the per-shot RNG so the aimed shot runs along +x at the near target.
    vi.spyOn(Math, 'random').mockReturnValue(0);

    fireWaveLaser(scene, { x: 355, y: 205 }, 0);

    expect(beamSpy).toHaveBeenCalledTimes(1);
    const options = beamSpy.mock.calls[0][2]!;
    // The gym passes the same live anchor the game does — it cannot fork it.
    expect(typeof options.source).toBe('function');

    const beam = beamSpy.mock.results[0].value as Phaser.GameObjects.Graphics;
    const destination = drawnDestination(beam);
    expectPoint(drawnSource(beam), { x: 355, y: 205 });

    // Fly the ship on while the beam is alive: the source follows, the frozen
    // intercept point does not.
    scene.getPlayer()!.setPosition(395, 240);
    scene.events.emit('update', 0, 16);

    expectPoint(drawnSource(beam), { x: 395, y: 240 });
    expectPoint(drawnDestination(beam), destination);
  });
});

describe('GymWeapons — ricochet edge-bounce demonstration (AH-0MV1BIV5L005NJAI)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
  });

  async function bootWeapons(): Promise<GymWeapons> {
    booted = await bootScene([GymWeapons]);
    return booted!.scene as GymWeapons;
  }

  it('a ricochet bullet reflects off the arena wall and keeps travelling', async () => {
    const scene = await bootWeapons();
    scene.getPlayer()!.setPosition(50, 50);
    scene.advanceBullets(2);
    expect(scene.getBullets()).toHaveLength(0);

    const bullet = scene.spawnPlayerBullet(
      100,
      400,
      -350,
      0,
      WEAPON_CATALOGUE.ricochet.bulletColor,
      5,
      3,
      0,
      WEAPON_CATALOGUE.ricochet.bounce,
    );

    scene.tick(0.3); // 100 - 105 = -5 → reflects to +5

    expect(scene.getBullets()).toContain(bullet);
    expect(bullet.vx).toBeCloseTo(350, 5);
    expect(bullet.bounces).toBe(WEAPON_CATALOGUE.ricochet.bounce! - 1);
  });

  it('a ricochet bullet with no budget left expires at the wall instead of wrapping', async () => {
    const scene = await bootWeapons();
    scene.getPlayer()!.setPosition(50, 50);
    scene.advanceBullets(2);
    expect(scene.getBullets()).toHaveLength(0);

    const bullet = scene.spawnPlayerBullet(
      100,
      400,
      -350,
      0,
      WEAPON_CATALOGUE.ricochet.bulletColor,
      5,
      3,
      0,
      0,
    );

    scene.tick(0.3);

    expect(scene.getBullets()).not.toContain(bullet);
  });

  it('a wall bounce in the gym plays the shared ricochet impact cue (AH-0MV822AP1006W2F9 parity)', async () => {
    const scene = await bootWeapons();
    const cue = vi.spyOn(effectsModule, 'playWeaponImpactCue');
    const player = scene.getPlayer()!;
    player.setPosition(50, 50);
    player.equipWeapon('ricochet', true);
    player.setBeatClock(scene.getBeatClock());
    scene.getBeatClock().reset();
    player.setInput({ up: false, down: false, left: false, right: true });
    player.physicsTick(0.1, scene.scale.width, scene.scale.height);

    // Advance to the ricochet's first onset — the trimmed ladder plays
    // E(2, 16), one shot every two beats (1500 ms at 80 BPM,
    // AH-0MW23FEDK006BRHK) — then steer the spawned shot at the left wall.
    const findBullet = () =>
      scene
        .getBullets()
        .find((b) => b.color === WEAPON_CATALOGUE.ricochet.bulletColor);
    let bullet = findBullet();
    for (let i = 0; i < 240 && bullet === undefined; i++) {
      scene.tick(1 / 60);
      bullet = findBullet();
    }
    expect(bullet).toBeDefined();
    expect(typeof bullet!.onWallBounce).toBe('function');
    bullet!.x = 2;
    bullet!.vx = -350;
    bullet!.vy = 0;
    bullet!.bounces = 1;

    scene.tick(0.01); // crosses the wall → shared bounce feedback fires

    expect(cue).toHaveBeenCalledWith('playRicochetImpactSound');
  });
});

describe('GymWeapons — cluster-missile split demonstration (AH-0MV1BIVIJ007KYXU)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
  });

  async function bootWeapons(): Promise<GymWeapons> {
    booted = await bootScene([GymWeapons]);
    return booted!.scene as GymWeapons;
  }

  it('renders the Cluster Missile row from the shared catalogue (help entry)', () => {
    const entry = getHelpEntry('cluster');
    expect(entry.name).toBe('Cluster Missile');
    expect(entry.description).toBe(WEAPON_CATALOGUE.cluster.description);
  });

  it('a cluster missile fired in the gym splits into warheads via the shared seam', async () => {
    const scene = await bootWeapons();
    const player = scene.getPlayer()!;
    player.setPosition(50, 50);
    scene.advanceBullets(2);
    expect(scene.getBullets()).toHaveLength(0);

    // Aim a cluster missile at a practice target: the shared bullet-vs-enemy
    // pass splits it on impact (the same code the game runs).
    const target = scene.getTargets()[0];
    const missile = scene.spawnPlayerBullet(
      target.x,
      target.y,
      0,
      0,
      WEAPON_CATALOGUE.cluster.bulletColor,
      2,
      3,
    );
    missile.splitWeapon = WEAPON_CATALOGUE.cluster;

    // First tick: the missile impacts the target and queues its warheads.
    scene.tick(0.01);
    expect(missile.splitSpawned).toBe(true);

    // Second tick: the shared player step flushes the warheads into the live
    // bullet list, so the gym demonstrates the same split the game does.
    scene.tick(0.01);
    const warheads = scene
      .getBullets()
      .filter(
        (b) =>
          b.color === WEAPON_CATALOGUE.cluster.bulletColor &&
          b.splitWeapon === undefined,
      );
    expect(warheads.length).toBeGreaterThan(0);
    // Warheads render as small discs in the gym too (parity, AH-0MV822B1B0048UZT).
    for (const warhead of warheads) {
      expect(warhead.shape).toBe('disc');
    }
  });

  it('the cluster shell renders with its flame/trail/impact feel in the gym (AH-0MV822B1B0048UZT parity)', async () => {
    const scene = await bootWeapons();
    const player = scene.getPlayer()!;
    player.setPosition(50, 50);
    player.equipWeapon('cluster', true);
    player.setBeatClock(scene.getBeatClock());
    scene.getBeatClock().reset();
    player.setInput({ up: false, down: false, left: false, right: true });
    player.physicsTick(0.1, scene.scale.width, scene.scale.height);

    // Advance in small steps: the cluster missile fires every 1500 ms but
    // lives only 0.9 s, so step until the shell is in flight (a single large
    // tick would expire it before it can be inspected).
    let shell: PlayerBullet | undefined;
    for (let i = 0; i < 60; i++) {
      scene.tick(0.05);
      shell = scene
        .getBullets()
        .find((b) => b.color === WEAPON_CATALOGUE.cluster.bulletColor);
      if (shell) break;
    }
    expect(shell).toBeDefined();
    expect(shell!.shape).toBe('missile');
    expect(shell!.flame).toBeGreaterThan(0);
    expect(shell!.tail).toBeGreaterThan(0);
    expect(shell!.impactFx?.cue).toBe('playClusterImpactSound');
  });
});

describe('GymWeapons — weapon-evolution pairing parity (AH-0MWL7OWPF003E4TP, epic AC8)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
  });

  async function bootWeapons(): Promise<GymWeapons> {
    booted = await bootScene([GymWeapons]);
    return booted!.scene as GymWeapons;
  }

  /** Drives the inherited shared auto-fire once; returns the evolved weapon it fired. */
  function fireOnce(scene: GymWeapons, dt: number): string | null {
    (scene as unknown as { _autoFire(dt: number): void })._autoFire(dt);
    return scene.getPlayer()!.getEvolutionFired();
  }

  /** Anchors the player on the scene's reset clock with a stable heading. */
  function anchorPlayer(scene: GymWeapons): Player {
    const player = scene.getPlayer()!;
    player.setPosition(100, 100);
    player.setBeatClock(scene.getBeatClock());
    player.setInput({ up: false, down: false, left: false, right: true });
    player.physicsTick(0.1, scene.scale.width, scene.scale.height);
    return player;
  }

  it('fires every shipped pairing through the shared fire path (field tier)', async () => {
    const scene = await bootWeapons();
    const player = anchorPlayer(scene);

    for (const pairing of WEAPON_PAIRINGS) {
      scene.getBeatClock().reset();
      player.resetWeapon();
      scene.equipPairing(pairing);

      const active = player.getActiveEvolution();
      expect(active?.evolvedId).toBe(pairing.evolvedId);
      expect(active?.reason).toBe('field');
      expect([...active!.baseIds].sort()).toEqual([...pairing.baseIds].sort());

      // The shared `_autoFire` → `Player.tryFire` dispatch attributes the fused
      // shot, and the halves are suppressed while the fusion is live.
      expect(fireOnce(scene, 0.01)).toBe(pairing.evolvedId);

      // The fused projectile travelled through the shared spawn path with the
      // evolved weapon's colour and the primary half's base identity (AC11).
      const definition = getEvolvedWeaponDefinition(pairing.evolvedId);
      const evolvedBullets = scene
        .getBullets()
        .filter(
          (bullet) =>
            bullet.weaponId === pairing.baseIds[0] &&
            bullet.color === definition.colour,
        );
      expect(evolvedBullets.length).toBeGreaterThan(0);
    }
  });

  it('fires every shipped pairing through the shared fire path (owned tier)', async () => {
    const scene = await bootWeapons();
    const player = anchorPlayer(scene);

    for (const pairing of WEAPON_PAIRINGS) {
      scene.getBeatClock().reset();
      player.resetWeapon();
      scene.equipOwnedPairing(pairing);

      const active = player.getActiveEvolution();
      expect(active?.evolvedId).toBe(pairing.evolvedId);
      expect(active?.reason).toBe('owned');

      expect(fireOnce(scene, 0.01)).toBe(pairing.evolvedId);

      const definition = getEvolvedWeaponDefinition(pairing.evolvedId);
      const evolvedBullets = scene
        .getBullets()
        .filter(
          (bullet) =>
            bullet.weaponId === pairing.baseIds[0] &&
            bullet.color === definition.colour,
        );
      expect(evolvedBullets.length).toBeGreaterThan(0);
    }
  });
});

describe('GymWeapons — Gradius Options escort demonstration (AH-0MV1BIVVK0043TEM)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
  });

  async function bootWeapons(): Promise<GymWeapons> {
    booted = await bootScene([GymWeapons]);
    return booted!.scene as GymWeapons;
  }

  it('renders the Options row from the shared catalogue (help entry)', () => {
    const entry = getHelpEntry('options');
    expect(entry.name).toBe('Options');
    expect(entry.description).toBe(WEAPON_CATALOGUE.options.description);
  });

  it('fires orbiting pod bullets through the shared core auto-fire', async () => {
    const scene = await bootWeapons();
    const player = scene.getPlayer()!;
    player.setPosition(100, 100);
    player.equipWeapon('options', true);
    player.setBeatClock(scene.getBeatClock());
    scene.getBeatClock().reset();
    player.setInput({ up: false, down: false, left: false, right: true });
    player.physicsTick(0.1, scene.scale.width, scene.scale.height);

    // Drive the inherited shared auto-fire directly so the fired pods are
    // observable before the gym's bullet-advance culls short-lived bullets.
    // One shot every two beats on the trimmed E(2, 16) ladder
    // (AH-0MW23FEDK006BRHK): 1600 ms covers the first onset.
    (
      scene as unknown as { _autoFire(dt: number): void }
    )._autoFire(1.6);

    const pods = scene
      .getBullets()
      .filter((b) => b.color === WEAPON_CATALOGUE.options.bulletColor);
    expect(pods.length).toBe(
      player.getWeaponDef('options').orbit?.pods ?? 0,
    );
    // The gym's pod bullets carry the same visual identity as the game's
    // through the shared core (parity, AH-0MV822BDN008IYL6): the chevron
    // pod-dart family, pale-aqua rim, short fading trail and the baked
    // impact feedback the shared impact seam resolves on connect.
    for (const pod of pods) {
      expect(pod.shape).toBe('chevron');
      expect(pod.rimColor).toBe(WEAPON_CATALOGUE.options.bulletRim);
      expect(pod.tail).toBe(WEAPON_CATALOGUE.options.bulletTrail);
      expect(pod.impactFx?.cue).toBe('playOptionsImpactSound');
    }
  });
});
