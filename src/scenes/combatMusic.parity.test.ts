/**
 * Gym↔game combat-music parity tests (AH-0MVMH3B84007LT7Q AC4, AC5).
 *
 * Proves `PlayScene` and the formation gyms drive the identical wave-combat
 * music state through shared core code (`CombatCoreScene` + the shared driver),
 * with no per-scene copy: both request WAVE_COMBAT at wave start, both advance
 * the same state machine on their shared beat clock, and neither constructs a
 * music player or duplicates the transition logic.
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
import { GymSineWaver } from './gym/GymSineWaver';
import type { MusicPlayer } from '../audio/music/musicPlayer';

const read = (relative: string): string =>
  fs.readFileSync(path.resolve(process.cwd(), relative), 'utf8');

interface SceneMusicSnapshot {
  stems: ReturnType<MusicPlayer['getCombatStems']>;
  state: MusicPlayer['state'];
  requestedState: MusicPlayer['requestedState'];
  /** Bar boundary queued for a MENU_ATTRACT request made mid-run. */
  pendingToAmbientMs: number | null;
  clockNow: number;
}

function snapshotSceneMusic(scene: {
  getBeatClock(): { now(): number };
  getCombatMusicPlayer(): MusicPlayer | null;
}): SceneMusicSnapshot {
  const player = scene.getCombatMusicPlayer();
  expect(player).not.toBeNull();
  const snapshot: SceneMusicSnapshot = {
    stems: player!.getCombatStems(),
    state: player!.state,
    requestedState: player!.requestedState,
    pendingToAmbientMs: null,
    clockNow: scene.getBeatClock().now(),
  };
  // Queue a return to ambient mid-run so the pending boundary can be compared
  // against the shared beat clock on both sides.
  player!.requestState('MENU_ATTRACT');
  return { ...snapshot, pendingToAmbientMs: player!.pendingTransitionAtMs };
}

function expectedNextBarBoundary(
  clockNow: number,
  beatMs: number,
): number {
  const barMs = beatMs * 4;
  const remainder = ((clockNow % barMs) + barMs) % barMs;
  return clockNow - remainder + (remainder === 0 ? 0 : barMs);
}

function assertSceneUsesSharedCore(sceneSource: string): void {
  expect(sceneSource).toContain('this.notifyWaveStartForMusic()');
  expect(sceneSource).toContain('this.tickCombatMusic(');
  expect(sceneSource).not.toContain('new MusicPlayer(');
  expect(sceneSource).not.toContain('new CombatMusicDriver(');
}

describe('wave-combat music — gym/game parity (AH-0MVMH3B84007LT7Q AC4, AC5)', () => {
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
    localStorage.clear();
    document.body.innerHTML = '';
  });

  it('PlayScene spawnWave drives the shared driver into WAVE_COMBAT (AC1, AC4)', async () => {
    booted = await bootScene([PlayScene, MenuScene]);
    booted.game.loop.stop();
    const scene = booted.scene as PlayScene;

    const player = scene.getCombatMusicPlayer();
    expect(player).not.toBeNull();
    expect(player?.state).toBe('WAVE_COMBAT');
    expect(player?.requestedState).toBe('WAVE_COMBAT');
  });

  it('a formation gym wave start drives the identical state through the same shared core (AC4)', async () => {
    booted = await bootScene([GymSineWaver]);
    booted.game.loop.stop();
    const scene = booted.scene as GymSineWaver;

    const player = scene.getCombatMusicPlayer();
    expect(player).not.toBeNull();
    expect(player?.state).toBe('WAVE_COMBAT');
    expect(player?.requestedState).toBe('WAVE_COMBAT');
  });

  it('both scenes drive the identical state, stem stack and bar-boundary timing', async () => {
    // ── PlayScene ────────────────────────────────────────────────
    booted = await bootScene([PlayScene, MenuScene]);
    booted.game.loop.stop();
    const playScene = booted.scene as PlayScene;
    const beatMs = playScene.getBeatClock().periodMs;
    const playSnapshot = snapshotSceneMusic(playScene);
    booted.game.destroy(true);
    booted = null;

    // ── Gym (fresh game instance) ────────────────────────────────
    localStorage.setItem(
      RULES_STORAGE_KEY,
      JSON.stringify({ sequencedWavesEnabled: false }),
    );
    booted = await bootScene([GymSineWaver]);
    booted.game.loop.stop();
    const gymScene = booted.scene as GymSineWaver;
    const gymSnapshot = snapshotSceneMusic(gymScene);

    expect(playSnapshot.stems).toEqual(gymSnapshot.stems);
    expect(gymSnapshot.state).toBe(playSnapshot.state);
    expect(gymSnapshot.requestedState).toBe(playSnapshot.requestedState);
    expect(playSnapshot.state).toBe('WAVE_COMBAT');
    expect(playSnapshot.requestedState).toBe('WAVE_COMBAT');

    // Both pending transitions land on the next shared 4-beat bar boundary.
    for (const snapshot of [playSnapshot, gymSnapshot]) {
      expect(snapshot.clockNow).toBeGreaterThan(0);
      expect(snapshot.pendingToAmbientMs).toBe(
        expectedNextBarBoundary(snapshot.clockNow, beatMs),
      );
    }

    // Structural parity: one shared driver/core hook, no per-scene copy.
    const core = read('src/scenes/core/CombatCoreScene.ts');
    expect(core).toContain('new CombatMusicDriver({ clock: this.beatClock })');
    expect(core).toContain('notifyWaveStartForMusic()');
    expect(core).toContain('tickCombatMusic(');
    assertSceneUsesSharedCore(read('src/scenes/PlayScene.ts'));
    assertSceneUsesSharedCore(read('src/scenes/gym/core/GymFormationScene.ts'));
    assertSceneUsesSharedCore(read('src/scenes/gym/GymLevel.ts'));
  });

  it('a gym wave respawn re-requests WAVE_COMBAT at the next bar boundary (AC4)', async () => {
    booted = await bootScene([GymSineWaver]);
    booted.game.loop.stop();
    const scene = booted.scene as GymSineWaver;
    const player = scene.getCombatMusicPlayer()!;
    const clock = scene.getBeatClock();

    // Return to ambient at the next boundary.
    player.requestState('MENU_ATTRACT');
    const ambientAt = player.pendingTransitionAtMs;
    expect(ambientAt).not.toBeNull();
    for (let i = 0; i < 400 && player.state !== 'MENU_ATTRACT'; i += 1) {
      scene.tick(0.05);
    }
    expect(player.state).toBe('MENU_ATTRACT');

    // Trigger the real gym spawn seam (the shared _spawnFormation path).
    (scene as unknown as { respawnFormation(): void }).respawnFormation();
    expect(player.requestedState).toBe('WAVE_COMBAT');
    expect(player.state).toBe('MENU_ATTRACT');
    expect(player.pendingTransitionAtMs).not.toBeNull();

    for (let i = 0; i < 400 && player.state !== 'WAVE_COMBAT'; i += 1) {
      scene.tick(0.05);
    }
    expect(player.state).toBe('WAVE_COMBAT');
    expect(clock.now()).toBeGreaterThanOrEqual(ambientAt!);
  });
});
