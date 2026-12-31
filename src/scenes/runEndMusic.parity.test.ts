/**
 * Run-end music coda parity tests (AH-0MVMH3MP20008CZ8 AC1).
 *
 * Proves the game (`PlayScene`) and the boss gym drive the identical run-end
 * music resolution through the shared core: RESOLVE is requested, the
 * terminal victory/defeat stinger fires, combat layers stop at the bar
 * boundary, and the game hands the still-advancing player to `GameOverScene`
 * so the coda plays over the result screen.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

import {
  advanceGame,
  bootScene,
  stepGameUntil,
  type BootedGame,
} from '../test/gameHarness';
import { DEFAULT_CONFIG } from '../core/config';
import { DEFAULT_ENEMY_CONFIGS } from '../core/enemyConfig';
import { resetConfigStore, seedConfigStore } from '../core/configStore';
import { RULES_STORAGE_KEY } from '../core/rules';
import { MenuScene } from './MenuScene';
import { PlayScene } from './PlayScene';
import { GameOverScene } from './GameOverScene';
import { GymBoss } from './gym/GymBoss';
import {
  getActiveMusicPlayer,
  setActiveMusicPlayer,
  type MusicPlayer,
} from '../audio/music/musicPlayer';
import { MENU_AMBIENT_STEM_URL } from '../audio/music/stemManifest';

const read = (relative: string): string =>
  fs.readFileSync(path.resolve(process.cwd(), relative), 'utf8');

type MusicScene = {
  getBeatClock(): { now(): number; advance(ms: number): void };
  getCombatMusicPlayer(): MusicPlayer | null;
  tick(dtSeconds: number): void;
};

function tickUntil(scene: unknown, predicate: () => boolean): void {
  const s = scene as MusicScene;
  for (let i = 0; i < 400 && !predicate(); i += 1) s.tick(0.05);
}

describe('run-end music coda — game and gym parity (AH-0MVMH3MP20008CZ8 AC1)', () => {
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
    setActiveMusicPlayer(null);
    localStorage.clear();
    document.body.innerHTML = '';
  });

  it('PlayScene defeat resolves to RESOLVE with the defeat cue despite an active wave stinger', async () => {
    booted = await bootScene([PlayScene, GameOverScene, MenuScene]);
    booted.game.loop.stop();
    const scene = booted.scene as PlayScene;
    const player = scene.getCombatMusicPlayer();
    expect(player).not.toBeNull();
    // Wave start fired Wave Incoming, so the 2 s suppression window is open.
    expect(player!.getLastStinger()?.id).toBe('wave-incoming');

    scene.getGameState().lives = 1;
    (scene as unknown as { onPlayerHit(): void }).onPlayerHit();

    expect(player!.requestedState).toBe('RESOLVE');
    expect(player!.getLastStinger()?.id).toBe('defeat');
    expect(player!.getDuckOffsetDb()).toBe(-18);

    // The run end hands the player to GameOverScene, which keeps it alive and
    // advancing the RESOLVE bed/stinger after PlayScene shuts down.
    stepGameUntil(
      booted.game,
      'defeat → GameOverScene',
      () => booted!.game.scene.isActive('GameOverScene'),
    );
    const over = booted.game.scene.getScene('GameOverScene') as GameOverScene;
    expect(over.getRunEndMusicPlayer()).toBe(player);
    expect(getActiveMusicPlayer()).toBe(player);

    await advanceGame(booted.game, 3200);
    expect(player!.state).toBe('RESOLVE');
    expect(player!.getCombatLayerTargets()).toEqual([]);

    // Leaving the result screen releases the player and clears the active
    // registration (no leaked voice into the menu / next run).
    over.scene.start('MenuScene');
    await advanceGame(booted.game, 80);
    expect(over.getRunEndMusicPlayer()).toBeNull();
    expect(getActiveMusicPlayer()).not.toBe(player);
  });

  it('PlayScene victory resolves to RESOLVE with the victory cue and ambient bed', async () => {
    booted = await bootScene([PlayScene, GameOverScene, MenuScene]);
    booted.game.loop.stop();
    const scene = booted.scene as PlayScene;
    const player = scene.getCombatMusicPlayer();
    expect(player).not.toBeNull();

    (scene as unknown as { _finishRun(won: boolean): void })._finishRun(true);

    expect(player!.requestedState).toBe('RESOLVE');
    expect(player!.getLastStinger()?.id).toBe('victory');

    stepGameUntil(
      booted.game,
      'victory → GameOverScene',
      () => booted!.game.scene.isActive('GameOverScene'),
    );
    const over = booted.game.scene.getScene('GameOverScene') as GameOverScene;
    expect(over.getRunEndMusicPlayer()).toBe(player);
    expect(over.getWon()).toBe(true);

    await advanceGame(booted.game, 3200);
    expect(player!.state).toBe('RESOLVE');
    expect(player!.getCombatLayerTargets()).toEqual([]);
    const playing = player!.getPlayingStemUrls();
    if (playing.length > 0) {
      expect(playing).toEqual([MENU_AMBIENT_STEM_URL]);
    }
  });

  it('GymBoss destroying the boss fires the identical victory cue/resolution through the shared core', async () => {
    booted = await bootScene([GymBoss]);
    booted.game.loop.stop();
    const scene = booted.scene as GymBoss;
    const player = scene.getCombatMusicPlayer();
    expect(player).not.toBeNull();

    tickUntil(scene, () => player!.state === 'BOSS');

    for (let i = 0; i < 600 && scene.formationBoss.alive; i += 1) {
      scene.damageBoss();
    }
    expect(scene.formationBoss.alive).toBe(false);

    expect(player!.requestedState).toBe('RESOLVE');
    expect(player!.getLastStinger()?.id).toBe('victory');

    tickUntil(scene, () => player!.state === 'RESOLVE');
    expect(player!.state).toBe('RESOLVE');
    expect(player!.getCombatLayerTargets()).toEqual([]);
  });

  it('GameOverScene started standalone does not create or adopt music (autoplay guard)', async () => {
    booted = await bootScene([GameOverScene]);
    booted.game.loop.stop();
    const over = booted.scene as GameOverScene;
    expect(over.getRunEndMusicPlayer()).toBeNull();
    expect(getActiveMusicPlayer()).toBeNull();
  });

  it('keeps the run-end resolution single-sourced in the shared core', () => {
    const core = read('src/scenes/core/CombatCoreScene.ts');
    const play = read('src/scenes/PlayScene.ts');
    const gymBoss = read('src/scenes/gym/GymBoss.ts');
    const gameOver = read('src/scenes/GameOverScene.ts');

    expect(core).toContain('notifyRunEndForMusic(won: boolean)');
    expect(core).toContain('detachCombatMusicForRunEnd()');
    expect(play).toContain('this.notifyRunEndForMusic(');
    expect(gymBoss).toContain('this.notifyRunEndForMusic(true)');
    expect(play).toContain('this._runEndSceneData(');
    expect(gameOver).toContain('getRunEndMusicPlayer()');
    expect(play).not.toContain('new CombatMusicDriver(');
    expect(gymBoss).not.toContain('new CombatMusicDriver(');
  });
});
