/**
 * Boss and low-health tension music parity tests
 * (AH-0MVMH3H0D0083NQT AC1, AC2, AC5).
 *
 * Proves `PlayScene` and the gyms drive the identical BOSS / ESCALATION /
 * stinger behaviour through the shared combat core (`CombatCoreScene` +
 * `CombatMusicDriver`), with no per-scene copy: boss spawn and boss phase
 * changes fire the same state and stingers in both, and the low-health
 * tension transition and restoration are driven by the shared player-lives
 * hook.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

import { bootScene, type BootedGame } from '../test/gameHarness';
import { DEFAULT_CONFIG } from '../core/config';
import { DEFAULT_ENEMY_CONFIGS } from '../core/enemyConfig';
import { resetConfigStore, seedConfigStore } from '../core/configStore';
import { RULES_STORAGE_KEY } from '../core/rules';
import { MenuScene } from './MenuScene';
import { PlayScene } from './PlayScene';
import { GymBoss } from './gym/GymBoss';
import { GymSineWaver } from './gym/GymSineWaver';
import type { MusicPlayer } from '../audio/music/musicPlayer';
import { setActiveMusicPlayer } from '../audio/music/musicPlayer';
import { BOSS_HIT_POINTS_PER_PHASE } from '../entities/Boss';

const read = (relative: string): string =>
  fs.readFileSync(path.resolve(process.cwd(), relative), 'utf8');

type MusicScene = {
  getBeatClock(): { now(): number; advance(ms: number): void };
  getCombatMusicPlayer(): MusicPlayer | null;
  tick(dtSeconds: number): void;
};

function playerOf(scene: unknown): MusicPlayer {
  const player = (scene as MusicScene).getCombatMusicPlayer();
  expect(player).not.toBeNull();
  return player!;
}

/** Ticks the scene in 50 ms steps until `predicate` holds (bounded). */
function tickUntil(scene: unknown, predicate: () => boolean): void {
  const s = scene as MusicScene;
  for (let i = 0; i < 400 && !predicate(); i += 1) s.tick(0.05);
}

/** Ticks the scene for at least `ms` of game time (clears suppression windows). */
function advanceMs(scene: unknown, ms: number): void {
  const s = scene as MusicScene;
  const target = s.getBeatClock().now() + ms;
  for (let i = 0; i < 400 && s.getBeatClock().now() < target; i += 1) {
    s.tick(0.05);
  }
}

/**
 * Isolates the player from enemy damage for the music-state windows this
 * file asserts (AH-0MY9ICR3S002164F flake): the wave keeps spawning
 * unseeded enemies, and a single ram or bullet hit costs a life and
 * re-triggers ESCALATION mid-assertion. Every damage pass (bullet, body
 * ram, beam hazard, pulse wave) is gated on the shared `invulnerable`
 * timer in `CombatScene`, so an oversized remaining window makes the ship
 * unhit-able without touching gameplay code. The explicit `_loseLife`
 * calls in these tests bypass invulnerability — but `_loseLife` restarts
 * the normal (short) window via `_startInvulnerability`, so re-arm after
 * each explicit life loss.
 */
function shieldFromEnemyDamage(scene: unknown): void {
  (scene as unknown as { invulnerable: number }).invulnerable = 1e9;
}

describe('boss and low-health music — gym/game parity (AC1, AC2, AC5)', () => {
  let booted: BootedGame | null = null;

  beforeEach(() => {
    resetConfigStore();
    seedConfigStore(Object.values(DEFAULT_ENEMY_CONFIGS), DEFAULT_CONFIG);
    localStorage.clear();
    localStorage.setItem(
      RULES_STORAGE_KEY,
      JSON.stringify({ sequencedWavesEnabled: false }),
    );
  });

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    // A destroyed game's scene teardown may not clear the session player in
    // the headless harness; reset the active-player registration so the next
    // test's driver never adopts a previous test's player.
    setActiveMusicPlayer(null);
    localStorage.clear();
    document.body.innerHTML = '';
  });

  it('PlayScene.spawnBoss requests BOSS and fires the immediate boss-arrival cut-in (AC1)', async () => {
    booted = await bootScene([PlayScene, MenuScene]);
    booted.game.loop.stop();
    const scene = booted.scene as PlayScene;
    const player = playerOf(scene);
    // Wave start fired its Wave Incoming stinger; advance past the 2 s window.
    expect(player.getLastStinger()?.id).toBe('wave-incoming');
    advanceMs(scene, 2200);

    (
      scene as unknown as {
        spawnBoss(options?: { spawnMinions?: boolean }): void;
      }
    ).spawnBoss({ spawnMinions: false });

    expect(player.requestedState).toBe('BOSS');
    const stinger = player.getLastStinger();
    expect(stinger?.id).toBe('boss-arrival');
    expect(stinger?.cutIn).toBe(true);

    tickUntil(scene, () => player.state === 'BOSS');
    expect(player.state).toBe('BOSS');
    expect(player.getBossPhase()).toBe(1);
  });

  it('PlayScene boss phase advances fire the boss-phase-shift stinger and extend the stack (AC1)', async () => {
    booted = await bootScene([PlayScene, MenuScene]);
    booted.game.loop.stop();
    const scene = booted.scene as PlayScene;
    const player = playerOf(scene);
    advanceMs(scene, 2200);

    (
      scene as unknown as {
        spawnBoss(options?: { initialHp?: number; spawnMinions?: boolean }): void;
      }
    ).spawnBoss({ initialHp: 100, spawnMinions: false });
    tickUntil(scene, () => player.state === 'BOSS');
    expect(player.state).toBe('BOSS');
    // Allow the boss-arrival stinger's 2 s suppression window to clear.
    advanceMs(scene, 2200);

    const boss = scene.getBoss()!;
    const applyHit = (
      scene as unknown as { _applyBossHit(): void }
    )._applyBossHit.bind(scene);
    for (let i = 0; i < 120 && boss.getPhaseNumber() === 1; i += 1) applyHit();

    expect(boss.getPhaseNumber()).toBe(2);
    expect(player.getLastStinger()?.id).toBe('boss-phase-shift');
    expect(player.getLastStinger()?.cutIn).toBe(false);
    expect(player.getBossPhase()).toBe(2);
    // Still BOSS: the phase change does not leave the boss state.
    expect(player.state).toBe('BOSS');
  });

  it('PlayScene low health enters ESCALATION and restoring a life returns to WAVE_COMBAT (AC2)', async () => {
    booted = await bootScene([PlayScene, MenuScene]);
    booted.game.loop.stop();
    const scene = booted.scene as PlayScene;
    const player = playerOf(scene);
    shieldFromEnemyDamage(scene);
    tickUntil(scene, () => player.state === 'WAVE_COMBAT');
    advanceMs(scene, 2200);

    const loseLife = (
      scene as unknown as { _loseLife(explodeShip?: boolean): void }
    )._loseLife.bind(scene);
    loseLife(false); // 3 → 2 lives: not low health yet
    shieldFromEnemyDamage(scene); // _loseLife restarted the short window
    expect(scene.getGameState().lives).toBe(2);
    expect(player.requestedState).toBe('WAVE_COMBAT');
    expect(player.getLastStinger()?.id).toBe('wave-incoming');

    loseLife(false); // 2 → 1 life: crosses into low health
    shieldFromEnemyDamage(scene); // _loseLife restarted the short window
    expect(scene.getGameState().lives).toBe(1);
    expect(player.requestedState).toBe('ESCALATION');
    expect(player.getLastStinger()?.id).toBe('last-life');
    tickUntil(scene, () => player.state === 'ESCALATION');
    expect(player.state).toBe('ESCALATION');

    // Restore a life via the real shared drop collection path (extra_life).
    const pl = scene.getPlayer()!;
    const drop = scene.spawnPowerUpDrop('extra_life', pl.x, pl.y)!;
    for (let i = 0; i < 40; i += 1) drop.powerUp.advance(0.05);
    pl.setPosition(drop.x, drop.y);
    scene.tick(0.016);
    expect(scene.getGameState().lives).toBe(2);
    expect(player.requestedState).toBe('WAVE_COMBAT');
    tickUntil(scene, () => player.state === 'WAVE_COMBAT');
    expect(player.state).toBe('WAVE_COMBAT');
  });

  it('a GymBoss spawn drives the identical BOSS state and boss-arrival cut-in (AC1, AC5)', async () => {
    booted = await bootScene([GymBoss]);
    booted.game.loop.stop();
    const scene = booted.scene as GymBoss;
    const player = playerOf(scene);

    tickUntil(scene, () => player.state === 'BOSS');
    expect(player.state).toBe('BOSS');
    // Boss Arrival (priority 1) wins over the coincident Wave Incoming (6), so
    // Wave Incoming never plays over the boss intro (§5.3).
    expect(player.getLastStinger()?.id).toBe('boss-arrival');
    expect(player.getLastStinger()?.cutIn).toBe(true);

    advanceMs(scene, 2200);
    const boss = scene.formationBoss;
    const phaseBefore = boss.getPhaseNumber();
    for (let i = 0; i < BOSS_HIT_POINTS_PER_PHASE; i += 1) scene.damageBoss();
    expect(boss.getPhaseNumber()).toBe(phaseBefore + 1);
    expect(player.getLastStinger()?.id).toBe('boss-phase-shift');
    expect(player.getBossPhase()).toBe(phaseBefore + 1);
    expect(player.state).toBe('BOSS');
  });

  it('PlayScene and a gym formation drive the identical low-health tension through the shared core (AC2, AC5)', async () => {
    // ── PlayScene ────────────────────────────────────────────────
    booted = await bootScene([PlayScene, MenuScene]);
    booted.game.loop.stop();
    const playScene = booted.scene as PlayScene;
    const playPlayer = playerOf(playScene);
    shieldFromEnemyDamage(playScene); // same flake class as the AC2 test above
    tickUntil(playScene, () => playPlayer.state === 'WAVE_COMBAT');
    advanceMs(playScene, 2200);
    (
      playScene as unknown as { notifyPlayerLivesForMusic(lives: number): void }
    ).notifyPlayerLivesForMusic(1);
    const playLow = {
      requested: playPlayer.requestedState,
      stinger: playPlayer.getLastStinger()?.id,
    };
    tickUntil(playScene, () => playPlayer.state === 'ESCALATION');
    const playLowState = playPlayer.state;
    (
      playScene as unknown as { notifyPlayerLivesForMusic(lives: number): void }
    ).notifyPlayerLivesForMusic(3);
    const playRestoredRequested = playPlayer.requestedState;
    tickUntil(playScene, () => playPlayer.state === 'WAVE_COMBAT');
    const playRestoredState = playPlayer.state;
    booted.game.destroy(true);
    booted = null;
    setActiveMusicPlayer(null);

    // ── Formation gym (fresh game instance) ──────────────────────
    localStorage.setItem(
      RULES_STORAGE_KEY,
      JSON.stringify({ sequencedWavesEnabled: false }),
    );
    booted = await bootScene([GymSineWaver]);
    booted.game.loop.stop();
    const gymScene = booted.scene as GymSineWaver;
    const gymPlayer = playerOf(gymScene);
    shieldFromEnemyDamage(gymScene); // same flake class as the AC2 test above
    tickUntil(gymScene, () => gymPlayer.state === 'WAVE_COMBAT');
    advanceMs(gymScene, 2200);
    (
      gymScene as unknown as { notifyPlayerLivesForMusic(lives: number): void }
    ).notifyPlayerLivesForMusic(1);
    const gymLow = {
      requested: gymPlayer.requestedState,
      stinger: gymPlayer.getLastStinger()?.id,
    };
    tickUntil(gymScene, () => gymPlayer.state === 'ESCALATION');
    const gymLowState = gymPlayer.state;
    (
      gymScene as unknown as { notifyPlayerLivesForMusic(lives: number): void }
    ).notifyPlayerLivesForMusic(3);
    const gymRestoredRequested = gymPlayer.requestedState;
    tickUntil(gymScene, () => gymPlayer.state === 'WAVE_COMBAT');
    const gymRestoredState = gymPlayer.state;

    expect(playLow).toEqual({ requested: 'ESCALATION', stinger: 'last-life' });
    expect(gymLow).toEqual(playLow);
    expect(playLowState).toBe('ESCALATION');
    expect(gymLowState).toBe('ESCALATION');
    expect(playRestoredRequested).toBe('WAVE_COMBAT');
    expect(gymRestoredRequested).toBe('WAVE_COMBAT');
    expect(playRestoredState).toBe('WAVE_COMBAT');
    expect(gymRestoredState).toBe('WAVE_COMBAT');
  });

  it('is structurally shared: core hooks only, no per-scene music player or driver (AC5)', () => {
    const core = read('src/scenes/core/CombatCoreScene.ts');
    expect(core).toContain('new CombatMusicDriver({ clock: this.beatClock })');
    for (const hook of [
      'notifyWaveStartForMusic()',
      'notifyBossSpawnForMusic()',
      'notifyBossPhaseShiftForMusic(',
      'notifyPlayerLivesForMusic(',
      'tickCombatMusic(',
    ]) {
      expect(core).toContain(hook);
    }
    // The shared drop collection notifies lives for extra_life.
    expect(core).toContain('this.notifyPlayerLivesForMusic(registry.lives())');

    const play = read('src/scenes/PlayScene.ts');
    expect(play).toContain('this.notifyBossSpawnForMusic()');
    expect(play).toContain('this.notifyBossPhaseShiftForMusic(');
    expect(play).toContain('this.notifyPlayerLivesForMusic(');
    expect(play).not.toContain('new MusicPlayer(');
    expect(play).not.toContain('new CombatMusicDriver(');

    const gymBoss = read('src/scenes/gym/GymBoss.ts');
    expect(gymBoss).toContain('this.notifyBossSpawnForMusic()');
    expect(gymBoss).toContain('this.notifyBossPhaseShiftForMusic(');
    expect(gymBoss).not.toContain('new MusicPlayer(');
    expect(gymBoss).not.toContain('new CombatMusicDriver(');

    const gymBase = read('src/scenes/gym/core/GymFormationScene.ts');
    expect(gymBase).toContain('this.notifyWaveStartForMusic()');
    expect(gymBase).toContain('this.tickCombatMusic(');
    expect(gymBase).not.toContain('new MusicPlayer(');
    expect(gymBase).not.toContain('new CombatMusicDriver(');
  });
});
