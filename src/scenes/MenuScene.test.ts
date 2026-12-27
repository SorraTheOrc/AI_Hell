/**
 * Unit tests for the Main Menu scene (AH-0MU72YVFR005VB2N — child 2).
 *
 * Covers:
 * - MenuScene boots as an active scene with the neon title.
 * - The **Play Game** button navigates to PlayScene (Level 1 start).
 * - The **Gym Scene Index** button navigates to the GymIndex dev scene
 *   and is clearly marked as a dev tool.
 * - The Play button initialises the Phaser Audio context (Web Audio
 *   autoplay policy compliance, GDD §6.7) via `resumeAudioContext`.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Phaser from 'phaser';

import packageJson from '../../package.json';
import { advanceGame, bootScene, BootedGame } from '../test/gameHarness';
import { addEntry } from '../core/Leaderboard';
import { GAME_HEIGHT } from '../core/constants';
import { GAME_VERSION } from '../core/version';
import { LEVEL_COUNT } from '../waves/Formations';
import {
  CHECKPOINT_STORAGE_KEY,
  CHECKPOINT_VERSION,
  hasCheckpoint,
  saveCheckpoint,
} from '../core/checkpointStore';
import { GITHUB_REPO_URL, GITHUB_LOGO_TEXTURE_KEY, HANGAR_WAR_LABEL, MenuScene, hangarWarFlagLabel, resumeAudioContext } from './MenuScene';
import * as effects from '../audio/effects';
import { DEFAULT_SETTINGS, saveSettings } from '../core/settingsStore';
import { RecordingSfxProvider } from '../test/audioTestDouble';
import { PlayScene } from './PlayScene';
import { PauseScene } from './PauseScene';
import { SettingsScene } from './SettingsScene';
import { GameOverScene } from './GameOverScene';
import { LeaderboardScene } from './LeaderboardScene';
import { GymIndex } from './GymIndex';
import { HANGAR_SCENE_KEY, HangarScene } from './HangarScene';
import { HEX_MAP_SCENE_KEY, HexMapScene } from './HexMapScene';
import {
  FEATURE_FLAGS_STORAGE_KEY,
  loadFeatureFlags,
  resetFeatureFlags,
  setHangarWarEnabled,
} from '../core/featureFlags';

/** Finds an on-screen text by label. */
function findText(scene: Phaser.Scene, label: string): Phaser.GameObjects.Text {
  const found = scene.children.list.find(
    (child): child is Phaser.GameObjects.Text =>
      child instanceof Phaser.GameObjects.Text && child.text === label,
  );
  expect(found, `text "${label}" not found`).toBeDefined();
  return found!;
}

/** Finds an on-screen image by texture key (AH-0MV1BI9I70048V7M). */
function findImage(
  scene: Phaser.Scene,
  textureKey: string,
): Phaser.GameObjects.Image {
  const found = scene.children.list.find(
    (child): child is Phaser.GameObjects.Image =>
      child instanceof Phaser.GameObjects.Image &&
      child.texture.key === textureKey,
  );
  expect(found, `image "${textureKey}" not found`).toBeDefined();
  return found!;
}

describe('MenuScene — main menu (AH-0MU72YVFR005VB2N)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
  });

  async function bootMenu(): Promise<MenuScene> {
    booted = await bootScene([MenuScene, PlayScene, GameOverScene, GymIndex]);
    return booted!.scene as MenuScene;
  }

  it('AC1 — boots as an active scene and renders the neon title + subtitle', async () => {
    const scene = await bootMenu();
    expect(scene.sys.isActive()).toBe(true);
    expect(findText(scene, 'AI HELL')).toBeDefined();
    expect(findText(scene, `Defeat ${LEVEL_COUNT} levels then the Central AI`)).toBeDefined();
  });

  it('AC1/AC2 — boot applies the persisted SFX volume and mute', async () => {
    const recording = new RecordingSfxProvider();
    effects.setSfxSoundProvider(recording);
    try {
      saveSettings({ ...DEFAULT_SETTINGS, sfxVolume: 0.3, sfxMuted: true });

      await bootMenu();

      // `MenuScene.create()` runs `installGameAudio`, which applies the stored
      // settings through the shared seam before any cue can play
      // (AH-0MX59DO6L001HH5E).
      expect(recording.volumes).toContain(0.3);
      expect(recording.mutes).toContain(true);
    } finally {
      effects._resetAudioContextForTests();
      window.localStorage.clear();
    }
  });

  it('AC1 — renders a Play Game button and a Gym Scene Index (dev) button', async () => {
    const scene = await bootMenu();
    const play = findText(scene, '▶  Skirmish');
    const dev = findText(scene, '⚙  Gym Scene Index (dev)');
    // Both are interactive click targets.
    expect(play.input?.enabled).toBe(true);
    expect(dev.input?.enabled).toBe(true);
  });

  it('AC4 — Gym Index button is clearly marked as a dev tool', async () => {
    const scene = await bootMenu();
    const dev = findText(scene, '⚙  Gym Scene Index (dev)');
    expect(dev.text).toMatch(/\(dev\)/i);
  });

  it('AC1+N — clicking Play Game starts PlayScene (Level 1)', async () => {
    const scene = await bootMenu();
    expect(booted!.game.scene.isActive('PlayScene')).toBe(false);

    findText(scene, '▶  Skirmish').emit('pointerdown');
    await advanceGame(booted!.game, 350);

    expect(booted!.game.scene.isActive('PlayScene')).toBe(true);
    expect(booted!.game.scene.isActive('MenuScene')).toBe(false);
  });

  it('AC1 — clicking Gym Scene Index navigates to GymIndex', async () => {
    const scene = await bootMenu();
    expect(booted!.game.scene.isActive('GymIndex')).toBe(false);

    findText(scene, '⚙  Gym Scene Index (dev)').emit('pointerdown');
    await advanceGame(booted!.game, 350);

    expect(booted!.game.scene.isActive('GymIndex')).toBe(true);
    expect(booted!.game.scene.isActive('MenuScene')).toBe(false);
  });

  it('AC3+AC5 — clicking Play Game resumes a suspended audio context', async () => {
    const scene = await bootMenu();

    const resume = vi.fn();
    // Replace the scene's sound manager with a suspended-context stub.
    Object.defineProperty(scene, 'sound', {
      value: {
        context: { state: 'suspended', resume },
      },
      configurable: true,
    });

    findText(scene, '▶  Skirmish').emit('pointerdown');
    await advanceGame(booted!.game, 350);

    // Audio context initialised on the user gesture…
    expect(resume).toHaveBeenCalledOnce();
    // …and the game scene started.
    expect(booted!.game.scene.isActive('PlayScene')).toBe(true);
  });

  it('AC3+AC5 — Play Game does not resume an already-running audio context', async () => {
    const scene = await bootMenu();

    const resume = vi.fn();
    Object.defineProperty(scene, 'sound', {
      value: { context: { state: 'running', resume } },
      configurable: true,
    });

    findText(scene, '▶  Skirmish').emit('pointerdown');
    await advanceGame(booted!.game, 350);

    expect(resume).not.toHaveBeenCalled();
    expect(booted!.game.scene.isActive('PlayScene')).toBe(true);
  });
});

describe('MenuScene — Hangar War entry (AH-0MVUXC2DD003HN0I)', () => {
  let booted: BootedGame | null = null;

  // These tests describe the shipped entry when the feature flag is ON
  // (AH-0MVZ0VGGQ0032KDP). The flag ships ON (AH-0MVZ4S9ZU004GXUM) and is
  // enabled explicitly here so the suite never depends on the default.
  beforeEach(() => {
    setHangarWarEnabled(true);
  });

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    window.localStorage.clear();
  });

  async function bootMenu(): Promise<MenuScene> {
    booted = await bootScene([MenuScene, PlayScene, HangarScene, GameOverScene, GymIndex]);
    return booted!.scene as MenuScene;
  }

  it('AC1 — renders an interactive Hangar War control', async () => {
    const scene = await bootMenu();
    const entry = findText(scene, '🛠  Hangar War');
    expect(entry.input?.enabled).toBe(true);
  });

  it('AC1 — clicking Hangar War opens the hangar screen', async () => {
    const scene = await bootMenu();
    expect(booted!.game.scene.isActive(HANGAR_SCENE_KEY)).toBe(false);

    findText(scene, '🛠  Hangar War').emit('pointerdown');
    await advanceGame(booted!.game, 350);

    expect(booted!.game.scene.isActive(HANGAR_SCENE_KEY)).toBe(true);
    expect(booted!.game.scene.isActive('MenuScene')).toBe(false);
  });

  it('AC4 — Enter on the focused Hangar War control opens the hangar screen', async () => {
    const scene = await bootMenu();
    scene.input.keyboard!.emit('keydown', {
      key: 'Tab',
      repeat: false,
      preventDefault: () => {},
    } as KeyboardEvent);
    expect(scene.getFocusedLabel()).toBe('🛠  Hangar War');

    scene.input.keyboard!.emit('keydown', {
      key: 'Enter',
      repeat: false,
      preventDefault: () => {},
    } as KeyboardEvent);
    await advanceGame(booted!.game, 350);

    expect(booted!.game.scene.isActive(HANGAR_SCENE_KEY)).toBe(true);
  });

  it('AC1/AC3 — Play Game still starts the arcade campaign and Continue still resumes it', async () => {
    // An arcade checkpoint exists; opening the hangar must not clear it, and
    // Play Game must keep its own shipped semantics (clears it on New Game).
    saveCheckpoint({
      version: CHECKPOINT_VERSION,
      level: 4,
      wave: 1,
      lives: 2,
      score: 9876,
      minerals: 3,
      mineralHoldCapacity: 5,
      weaponLevels: [],
      powerUpLevels: [],
      runSeed: 4242,
      savedAt: '2026-10-30T00:00:00.000Z',
    });
    const scene = await bootMenu();
    expect(findText(scene, '⏵  Continue Skirmish — Level 4')).toBeDefined();

    findText(scene, '🛠  Hangar War').emit('pointerdown');
    await advanceGame(booted!.game, 350);
    // Opening the hangar (and the deployment path it owns) leaves the arcade
    // checkpoint intact, so Continue still belongs to the arcade run.
    expect(hasCheckpoint()).toBe(true);

    booted!.game.scene.getScene(HANGAR_SCENE_KEY).scene.start('MenuScene');
    await advanceGame(booted!.game, 350);
    const menu = booted!.game.scene.getScene('MenuScene') as MenuScene;
    expect(findText(menu, '⏵  Continue Skirmish — Level 4')).toBeDefined();

    findText(menu, '▶  Skirmish').emit('pointerdown');
    await advanceGame(booted!.game, 350);
    expect(hasCheckpoint()).toBe(false);
    const play = booted!.game.scene.getScene('PlayScene') as PlayScene;
    expect(play.getWaveManager().level).toBe(1);
    expect(play.isHangarWarRun()).toBe(false);
  });
});

describe('MenuScene — Hangar War feature flag (AH-0MVZ0VGGQ0032KDP)', () => {
  let booted: BootedGame | null = null;

  beforeEach(() => {
    // Start every test from a clean persisted record. The flag's default is ON
    // (AH-0MVZ4S9ZU004GXUM); the tests that describe the disabled state store an
    // explicit `false` (the kill switch).
    resetFeatureFlags();
  });

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    window.localStorage.clear();
  });

  async function bootMenu(): Promise<MenuScene> {
    booted = await bootScene([
      MenuScene,
      PlayScene,
      HangarScene,
      HexMapScene,
      GameOverScene,
      GymIndex,
    ]);
    return booted!.scene as MenuScene;
  }

  function pressKey(scene: MenuScene, event: Partial<KeyboardEvent>): void {
    scene.input.keyboard!.emit('keydown', {
      repeat: false,
      preventDefault: () => {},
      ...event,
    } as KeyboardEvent);
  }

  it('AC2 — with the flag OFF (the kill switch) the Hangar War control is not rendered', async () => {
    setHangarWarEnabled(false);
    const scene = await bootMenu();
    expect(scene.isHangarWarEnabled()).toBe(false);
    const hangarWar = scene.children.list.find(
      (child): child is Phaser.GameObjects.Text =>
        child instanceof Phaser.GameObjects.Text && child.text === HANGAR_WAR_LABEL,
    );
    expect(hangarWar).toBeUndefined();
  });

  it('AC2 — with the flag OFF the focus cycle skips Hangar War and keeps the remaining order', async () => {
    setHangarWarEnabled(false);
    const scene = await bootMenu();
    expect(scene.getFocusedLabel()).toBe('▶  Skirmish');

    for (const expected of [
      '👁  Watch Demo',
      '⚙  Settings',
      '🏆  Leaderboard',
      'GitHub',
      '⚙  Gym Scene Index (dev)',
      '▶  Skirmish',
    ]) {
      pressKey(scene, { key: 'Tab' });
      expect(scene.getFocusedLabel()).toBe(expected);
    }
  });

  it('AC2 — Play Game, Continue and Watch Demo behave exactly as before with the flag OFF', async () => {
    setHangarWarEnabled(false);
    saveCheckpoint({
      version: CHECKPOINT_VERSION,
      level: 3,
      wave: 1,
      lives: 2,
      score: 1234,
      minerals: 1,
      mineralHoldCapacity: 5,
      weaponLevels: [],
      powerUpLevels: [],
      runSeed: 77,
      savedAt: '2026-11-02T00:00:00.000Z',
    });
    const scene = await bootMenu();

    // Continue is still the default focus and Play Game / Watch Demo remain.
    expect(scene.getFocusedLabel()).toBe('⏵  Continue Skirmish — Level 3');
    expect(findText(scene, '▶  Skirmish')).toBeDefined();
    expect(findText(scene, '👁  Watch Demo')).toBeDefined();

    findText(scene, '▶  Skirmish').emit('pointerdown');
    await advanceGame(booted!.game, 350);
    expect(booted!.game.scene.isActive('PlayScene')).toBe(true);
    // Play Game keeps its shipped New Game semantics.
    expect(hasCheckpoint()).toBe(false);
  });

  it('AC3 — with the flag OFF the idle attract only ever starts the arcade demo', async () => {
    setHangarWarEnabled(false);
    const scene = await bootMenu();

    // Two attract cycles: even with the flag OFF, neither may reach the hex map.
    scene.scheduleAttractTimer(60);
    await advanceGame(booted!.game, 250);
    expect(booted!.game.scene.isActive('PlayScene')).toBe(true);
    expect(booted!.game.scene.isActive(HEX_MAP_SCENE_KEY)).toBe(false);
    expect((booted!.game.scene.getScene('PlayScene') as PlayScene).isDemoMode()).toBe(true);

    booted!.game.scene.getScene('PlayScene').scene.start('MenuScene', { demo: false });
    await advanceGame(booted!.game, 100);
    const menu = booted!.game.scene.getScene('MenuScene') as MenuScene;
    menu.scheduleAttractTimer(60);
    await advanceGame(booted!.game, 250);

    expect(booted!.game.scene.isActive('HexMapScene')).toBe(false);
    expect(booted!.game.scene.isActive('PlayScene')).toBe(true);
    expect((booted!.game.scene.getScene('PlayScene') as PlayScene).isDemoMode()).toBe(true);
  });

  it('AC1 — the shipped default (no stored flag) renders the entry', async () => {
    // AH-0MVZ4S9ZU004GXUM AC1: the flow now works, so the shipped default is
    // ON and a fresh profile reaches the Hangar War from the menu.
    window.localStorage.removeItem(FEATURE_FLAGS_STORAGE_KEY);
    const scene = await bootMenu();
    expect(scene.isHangarWarEnabled()).toBe(true);
    expect(findText(scene, HANGAR_WAR_LABEL)).toBeDefined();
  });

  it('AC1/AC4 — with the flag ON the entry is rendered and opens the hangar screen', async () => {
    setHangarWarEnabled(true);
    const scene = await bootMenu();
    expect(scene.isHangarWarEnabled()).toBe(true);

    findText(scene, HANGAR_WAR_LABEL).emit('pointerdown');
    await advanceGame(booted!.game, 350);
    expect(booted!.game.scene.isActive(HANGAR_SCENE_KEY)).toBe(true);
  });

  it('AC3 — with the flag ON the attract alternation reaches the Hangar War traversal', async () => {
    setHangarWarEnabled(true);
    const scene = await bootMenu();

    // First idle cycle: arcade demo (odd index).
    scene.scheduleAttractTimer(60);
    await advanceGame(booted!.game, 250);
    expect(booted!.game.scene.isActive('PlayScene')).toBe(true);

    // Second idle cycle: the Hangar War traversal (even index).
    booted!.game.scene.getScene('PlayScene').scene.start('MenuScene', { demo: false });
    await advanceGame(booted!.game, 100);
    const menu = booted!.game.scene.getScene('MenuScene') as MenuScene;
    menu.scheduleAttractTimer(60);
    await advanceGame(booted!.game, 250);

    expect(booted!.game.scene.isActive(HEX_MAP_SCENE_KEY)).toBe(true);
  });

  it('AC4 — the dev enable surface is present in a dev build and flips the flag', async () => {
    const scene = await bootMenu();
    // The flag ships ON, so the toggle starts in its ON state.
    const toggle = findText(scene, hangarWarFlagLabel(true));
    expect(toggle.input?.enabled).toBe(true);

    toggle.emit('pointerdown');
    await advanceGame(booted!.game, 200);

    // The menu restarts with the flag OFF (the kill switch), so the gated entry
    // is now absent.
    const menu = booted!.game.scene.getScene('MenuScene') as MenuScene;
    expect(menu.isHangarWarEnabled()).toBe(false);
    expect(loadFeatureFlags().hangarWar).toBe(false);
    expect(
      menu.children.list.find(
        (child): child is Phaser.GameObjects.Text =>
          child instanceof Phaser.GameObjects.Text &&
          child.text === HANGAR_WAR_LABEL,
      ),
    ).toBeUndefined();
  });
});

describe('resumeAudioContext (GDD §6.7 autoplay policy)', () => {
  it('resumes a suspended context and returns true', () => {
    const resume = vi.fn();
    const sound = {
      context: { state: 'suspended', resume },
    } as unknown as Phaser.Sound.BaseSoundManager;
    expect(resumeAudioContext(sound)).toBe(true);
    expect(resume).toHaveBeenCalledOnce();
  });

  it('is a no-op (returns false) when the context is running', () => {
    const resume = vi.fn();
    const sound = {
      context: { state: 'running', resume },
    } as unknown as Phaser.Sound.BaseSoundManager;
    expect(resumeAudioContext(sound)).toBe(false);
    expect(resume).not.toHaveBeenCalled();
  });

  it('is a no-op (returns false) when no WebAudio context exists', () => {
    const sound = {} as unknown as Phaser.Sound.BaseSoundManager;
    expect(resumeAudioContext(sound)).toBe(false);
  });

  it('is a no-op (returns false) when resume is not a function', () => {
    const sound = {
      context: { state: 'suspended', resume: 'nope' },
    } as unknown as Phaser.Sound.BaseSoundManager;
    expect(resumeAudioContext(sound)).toBe(false);
  });
});
describe('MenuScene — Settings button (AH-0MUA8BLMA003U18N)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    window.localStorage.clear();
  });

  async function bootMenu(): Promise<MenuScene> {
    booted = await bootScene([
      MenuScene,
      PlayScene,
      PauseScene,
      SettingsScene,
      GameOverScene,
      GymIndex,
    ]);
    return booted!.scene as MenuScene;
  }

  it('AC1 — renders an interactive Settings button', async () => {
    const scene = await bootMenu();
    const settings = findText(scene, '⚙  Settings');
    expect(settings.input?.enabled).toBe(true);
  });

  it('AC1 — activating Settings opens SettingsScene', async () => {
    const scene = await bootMenu();
    expect(booted!.game.scene.isActive('SettingsScene')).toBe(false);

    findText(scene, '⚙  Settings').emit('pointerdown');
    await advanceGame(booted!.game, 200);

    expect(booted!.game.scene.isActive('SettingsScene')).toBe(true);
    expect(booted!.game.scene.isActive('MenuScene')).toBe(false);
  });

  it('AC2 — Back from menu-opened settings returns to MenuScene', async () => {
    const scene = await bootMenu();
    findText(scene, '⚙  Settings').emit('pointerdown');
    await advanceGame(booted!.game, 200);

    const settings = booted!.game.scene.getScene('SettingsScene') as SettingsScene;
    settings.goBack();
    await advanceGame(booted!.game, 200);

    expect(booted!.game.scene.isActive('MenuScene')).toBe(true);
    expect(booted!.game.scene.isActive('SettingsScene')).toBe(false);
  });

  it('AC3 — entering settings resumes a suspended audio context', async () => {
    const scene = await bootMenu();
    const resume = vi.fn();
    Object.defineProperty(scene, 'sound', {
      value: { context: { state: 'suspended', resume } },
      configurable: true,
    });

    findText(scene, '⚙  Settings').emit('pointerdown');
    await advanceGame(booted!.game, 200);

    expect(resume).toHaveBeenCalledOnce();
    expect(booted!.game.scene.isActive('SettingsScene')).toBe(true);
  });
});

describe('MenuScene — keyboard-only navigation (AH-0MU9LKQEP008LCX9-C2)', () => {
  let booted: BootedGame | null = null;

  // The focus cycle includes the Hangar War control, so the feature flag is
  // enabled for these shipped-menu assertions (AH-0MVZ0VGGQ0032KDP).
  beforeEach(() => {
    setHangarWarEnabled(true);
  });

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    window.localStorage.clear();
  });

  async function bootMenu(): Promise<MenuScene> {
    booted = await bootScene([
      MenuScene,
      PlayScene,
      PauseScene,
      SettingsScene,
      GameOverScene,
      GymIndex,
    ]);
    return booted!.scene as MenuScene;
  }

  /** Dispatches a keydown through the scene keyboard plugin (as a user would). */
  function pressKey(scene: MenuScene, event: Partial<KeyboardEvent>): void {
    scene.input.keyboard!.emit('keydown', {
      repeat: false,
      preventDefault: () => {},
      ...event,
    } as KeyboardEvent);
  }

  it('AC1 — Play Game is focused by default with a visible highlight', async () => {
    const scene = await bootMenu();
    expect(scene.getFocusedLabel()).toBe('▶  Skirmish');
    const play = findText(scene, '▶  Skirmish');
    // Focus highlight applies a white stroke border.
    expect(play.style.stroke).toBeTruthy();
  });

  it('AC2/AC5 — Tab cycles focus: Play → Hangar War → Watch Demo → Settings → Leaderboard → GitHub → Gym Index → Play (wrap)', async () => {
    const scene = await bootMenu();
    expect(scene.getFocusedLabel()).toBe('▶  Skirmish');

    pressKey(scene, { key: 'Tab' });
    expect(scene.getFocusedLabel()).toBe('🛠  Hangar War');

    pressKey(scene, { key: 'Tab' });
    expect(scene.getFocusedLabel()).toBe('👁  Watch Demo');

    pressKey(scene, { key: 'Tab' });
    expect(scene.getFocusedLabel()).toBe('⚙  Settings');

    pressKey(scene, { key: 'Tab' });
    expect(scene.getFocusedLabel()).toBe('🏆  Leaderboard');

    pressKey(scene, { key: 'Tab' });
    expect(scene.getFocusedLabel()).toBe('GitHub');

    pressKey(scene, { key: 'Tab' });
    expect(scene.getFocusedLabel()).toBe('⚙  Gym Scene Index (dev)');

    pressKey(scene, { key: 'Tab' });
    expect(scene.getFocusedLabel()).toBe('▶  Skirmish');
  });

  it('AC3 — ArrowDown cycles in the same order and wraps', async () => {
    const scene = await bootMenu();
    expect(scene.getFocusedLabel()).toBe('▶  Skirmish');

    pressKey(scene, { key: 'ArrowDown' });
    expect(scene.getFocusedLabel()).toBe('🛠  Hangar War');

    pressKey(scene, { key: 'ArrowDown' });
    expect(scene.getFocusedLabel()).toBe('👁  Watch Demo');

    pressKey(scene, { key: 'ArrowDown' });
    expect(scene.getFocusedLabel()).toBe('⚙  Settings');

    pressKey(scene, { key: 'ArrowDown' });
    expect(scene.getFocusedLabel()).toBe('🏆  Leaderboard');

    pressKey(scene, { key: 'ArrowDown' });
    expect(scene.getFocusedLabel()).toBe('GitHub');

    pressKey(scene, { key: 'ArrowDown' });
    expect(scene.getFocusedLabel()).toBe('⚙  Gym Scene Index (dev)');

    pressKey(scene, { key: 'ArrowDown' });
    expect(scene.getFocusedLabel()).toBe('▶  Skirmish');
  });

  it('AC2 — Shift+Tab cycles focus backward with wrap', async () => {
    const scene = await bootMenu();
    pressKey(scene, { key: 'Tab', shiftKey: true });
    expect(scene.getFocusedLabel()).toBe('⚙  Gym Scene Index (dev)');

    pressKey(scene, { key: 'Tab', shiftKey: true });
    expect(scene.getFocusedLabel()).toBe('GitHub');

    pressKey(scene, { key: 'Tab', shiftKey: true });
    expect(scene.getFocusedLabel()).toBe('🏆  Leaderboard');

    pressKey(scene, { key: 'Tab', shiftKey: true });
    expect(scene.getFocusedLabel()).toBe('⚙  Settings');
  });

  it('AC4 — Enter on focused Play Game starts PlayScene with audio resume', async () => {
    const scene = await bootMenu();
    const resume = vi.fn();
    Object.defineProperty(scene, 'sound', {
      value: { context: { state: 'suspended', resume } },
      configurable: true,
    });

    expect(scene.getFocusedLabel()).toBe('▶  Skirmish');
    pressKey(scene, { key: 'Enter' });
    await advanceGame(booted!.game, 350);

    expect(resume).toHaveBeenCalledOnce();
    expect(booted!.game.scene.isActive('PlayScene')).toBe(true);
    expect(booted!.game.scene.isActive('MenuScene')).toBe(false);
  });

  it('AC4 — Space on focused Play Game starts PlayScene', async () => {
    const scene = await bootMenu();
    pressKey(scene, { key: ' ' });
    await advanceGame(booted!.game, 350);

    expect(booted!.game.scene.isActive('PlayScene')).toBe(true);
  });

  it('AC5 — Enter on focused Settings opens SettingsScene', async () => {
    const scene = await bootMenu();
    pressKey(scene, { key: 'Tab' }); // Hangar War
    pressKey(scene, { key: 'Tab' }); // Watch Demo
    pressKey(scene, { key: 'Tab' }); // Settings
    expect(scene.getFocusedLabel()).toBe('⚙  Settings');

    pressKey(scene, { key: 'Enter' });
    await advanceGame(booted!.game, 200);

    expect(booted!.game.scene.isActive('SettingsScene')).toBe(true);
    expect(booted!.game.scene.isActive('MenuScene')).toBe(false);
  });

  it('AC6 — Enter on focused Gym Scene Index opens GymIndex', async () => {
    const scene = await bootMenu();
    pressKey(scene, { key: 'Tab' });
    pressKey(scene, { key: 'Tab' });
    pressKey(scene, { key: 'Tab' });
    pressKey(scene, { key: 'Tab' });
    pressKey(scene, { key: 'Tab' });
    pressKey(scene, { key: 'Tab' });
    expect(scene.getFocusedLabel()).toBe('⚙  Gym Scene Index (dev)');

    pressKey(scene, { key: ' ' });
    await advanceGame(booted!.game, 200);

    expect(booted!.game.scene.isActive('GymIndex')).toBe(true);
    expect(booted!.game.scene.isActive('MenuScene')).toBe(false);
  });

  it('AC7 — pointerdown still navigates (regression preserved)', async () => {
    const scene = await bootMenu();
    findText(scene, '▶  Skirmish').emit('pointerdown');
    await advanceGame(booted!.game, 350);
    expect(booted!.game.scene.isActive('PlayScene')).toBe(true);
  });
});

describe('MenuScene — leaderboard access (AH-0MUD9ZNZJ001P7RF)', () => {
  let booted: BootedGame | null = null;

  // The Tab route to Leaderboard passes the Hangar War control, so the
  // feature flag is enabled for these assertions (AH-0MVZ0VGGQ0032KDP).
  beforeEach(() => {
    setHangarWarEnabled(true);
  });

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    window.localStorage.clear();
  });

  async function bootMenu(): Promise<MenuScene> {
    booted = await bootScene([
      MenuScene,
      PlayScene,
      PauseScene,
      SettingsScene,
      GameOverScene,
      LeaderboardScene,
      GymIndex,
    ]);
    return booted!.scene as MenuScene;
  }

  function pressKey(scene: MenuScene, event: Partial<KeyboardEvent>): void {
    scene.input.keyboard!.emit('keydown', {
      repeat: false,
      preventDefault: () => {},
      ...event,
    } as KeyboardEvent);
  }

  /** Rendered leaderboard rows from the active LeaderboardScene. */
  function leaderboardRows(): Phaser.GameObjects.Text[] {
    const scene = booted!.game.scene.getScene('LeaderboardScene');
    return (scene.children.list as Phaser.GameObjects.Text[]).filter(
      (c) => c instanceof Phaser.GameObjects.Text && /^ *#\d+/.test(c.text),
    );
  }

  it('AC1 — exposes an interactive Leaderboard control', async () => {
    const scene = await bootMenu();
    const leaderboard = findText(scene, '🏆  Leaderboard');
    expect(leaderboard.input?.enabled).toBe(true);
  });

  it('AC2 — clicking Leaderboard opens the full ranked table', async () => {
    for (const [initials, score] of [
      ['AAA', 100],
      ['BBB', 900],
      ['CCC', 500],
    ] as const) {
      addEntry(initials, score);
    }

    const scene = await bootMenu();
    findText(scene, '🏆  Leaderboard').emit('pointerdown');
    await advanceGame(booted!.game, 350);

    expect(booted!.game.scene.isActive('LeaderboardScene')).toBe(true);
    expect(booted!.game.scene.isActive('MenuScene')).toBe(false);

    const rows = leaderboardRows();
    expect(rows).toHaveLength(3);
    expect(rows[0].text).toContain('BBB');
    expect(rows[1].text).toContain('CCC');
    expect(rows[2].text).toContain('AAA');
    for (const row of rows) {
      expect(row.text).toMatch(/^ *#\d+ {2}[A-Z]{3} +\d+ +\d{4}-\d{2}-\d{2}$/);
    }
  });

  it('AC2 — keyboard: Tab to Leaderboard then Enter opens it', async () => {
    const scene = await bootMenu();
    pressKey(scene, { key: 'Tab' }); // Hangar War
    pressKey(scene, { key: 'Tab' }); // Watch Demo
    pressKey(scene, { key: 'Tab' }); // Settings
    pressKey(scene, { key: 'Tab' }); // Leaderboard
    expect(scene.getFocusedLabel()).toBe('🏆  Leaderboard');

    pressKey(scene, { key: 'Enter' });
    await advanceGame(booted!.game, 350);

    expect(booted!.game.scene.isActive('LeaderboardScene')).toBe(true);
  });

  it('AC3 — returning from the leaderboard restores the menu with Play focused', async () => {
    const scene = await bootMenu();
    findText(scene, '🏆  Leaderboard').emit('pointerdown');
    await advanceGame(booted!.game, 350);

    const leaderboard = booted!.game.scene.getScene('LeaderboardScene') as LeaderboardScene;
    leaderboard.returnToMenu();
    await advanceGame(booted!.game, 350);

    expect(booted!.game.scene.isActive('MenuScene')).toBe(true);
    expect((booted!.game.scene.getScene('MenuScene') as MenuScene).getFocusedLabel()).toBe(
      '▶  Skirmish',
    );
  });
});

describe('MenuScene — attract/demo entry (AH-0MUX4966Z0009P9Q)', () => {
  let booted: BootedGame | null = null;

  // Focus-order and attract assertions here assume the shipped full menu, so
  // the Hangar War feature flag is enabled (AH-0MVZ0VGGQ0032KDP).
  beforeEach(() => {
    setHangarWarEnabled(true);
  });

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    window.localStorage.clear();
  });

  async function bootMenu(): Promise<MenuScene> {
    booted = await bootScene([MenuScene, PlayScene, GameOverScene, GymIndex]);
    return booted!.scene as MenuScene;
  }

  function pressKey(scene: MenuScene, event: Partial<KeyboardEvent>): void {
    scene.input.keyboard!.emit('keydown', {
      repeat: false,
      preventDefault: () => {},
      ...event,
    } as KeyboardEvent);
  }

  it('AC1 — renders an interactive Watch Demo control', async () => {
    const scene = await bootMenu();
    const demo = findText(scene, '👁  Watch Demo');
    expect(demo.input?.enabled).toBe(true);
  });

  it('AC2 — activating Watch Demo starts PlayScene in demo mode', async () => {
    await bootMenu();
    findText(booted!.scene, '👁  Watch Demo').emit('pointerdown');
    await advanceGame(booted!.game, 350);

    expect(booted!.game.scene.isActive('PlayScene')).toBe(true);
    const play = booted!.game.scene.getScene('PlayScene') as PlayScene;
    expect(play.isDemoMode()).toBe(true);
  });

  it('AC2 — Enter on the focused Watch Demo control starts the demo', async () => {
    const scene = await bootMenu();
    pressKey(scene, { key: 'Tab' }); // Hangar War
    pressKey(scene, { key: 'Tab' }); // Watch Demo
    expect(scene.getFocusedLabel()).toBe('👁  Watch Demo');
    pressKey(scene, { key: 'Enter' });
    await advanceGame(booted!.game, 350);

    expect(booted!.game.scene.isActive('PlayScene')).toBe(true);
    expect((booted!.game.scene.getScene('PlayScene') as PlayScene).isDemoMode()).toBe(true);
  });

  it('AC1 — the idle-attract timer starts the demo after the delay', async () => {
    const scene = await bootMenu();
    scene.scheduleAttractTimer(60);
    await advanceGame(booted!.game, 250);

    expect(booted!.game.scene.isActive('PlayScene')).toBe(true);
    expect((booted!.game.scene.getScene('PlayScene') as PlayScene).isDemoMode()).toBe(true);
  });

  it('AC4 — any input resets the idle-attract timer', async () => {
    const scene = await bootMenu();
    scene.scheduleAttractTimer(300);
    await advanceGame(booted!.game, 50);
    // A keypress restarts the countdown…
    pressKey(scene, { key: 'Tab' });
    // …so 200 ms after the original deadline the menu is still waiting.
    await advanceGame(booted!.game, 200);
    expect(booted!.game.scene.isActive('MenuScene')).toBe(true);
    // …and the demo starts shortly after the reset delay.
    await advanceGame(booted!.game, 250);
    expect(booted!.game.scene.isActive('PlayScene')).toBe(true);
  });

  it('AC4 — the idle-attract timer is cleared on shutdown (never fires off-menu)', async () => {
    const scene = await bootMenu();
    scene.scheduleAttractTimer(60);
    // Leave the menu normally before the timer elapses.
    findText(scene, '▶  Skirmish').emit('pointerdown');
    await advanceGame(booted!.game, 350);

    expect(booted!.game.scene.isActive('PlayScene')).toBe(true);
    expect((booted!.game.scene.getScene('PlayScene') as PlayScene).isDemoMode()).toBe(false);
  });

  it('AC3 — pressing a control during the demo takes over as normal play', async () => {
    await bootMenu();
    findText(booted!.scene, '👁  Watch Demo').emit('pointerdown');
    await advanceGame(booted!.game, 350);

    const play = booted!.game.scene.getScene('PlayScene') as PlayScene;
    expect(play.isDemoMode()).toBe(true);

    play.input.keyboard!.emit('keydown', {
      key: 'ArrowLeft',
      repeat: false,
      preventDefault: () => {},
    } as KeyboardEvent);

    // Take-over leaves the run in place — only the input source changes.
    expect(play.isDemoMode()).toBe(false);
  });

  it('AC1 — a non-movement key during the demo returns to the main menu', async () => {
    await bootMenu();
    findText(booted!.scene, '👁  Watch Demo').emit('pointerdown');
    await advanceGame(booted!.game, 350);

    const play = booted!.game.scene.getScene('PlayScene') as PlayScene;
    expect(play.isDemoMode()).toBe(true);

    play.input.keyboard!.emit('keydown', {
      key: 'Enter',
      repeat: false,
      preventDefault: () => {},
    } as KeyboardEvent);

    // Any non-movement key returns to the main menu (scene transition is async).
    await advanceGame(booted!.game, 80);
    expect(booted!.game.scene.isActive('MenuScene')).toBe(true);
    expect(booted!.game.scene.isActive('PlayScene')).toBe(false);
  });

  it('AC1 — ESC during the demo returns to the live menu (not pause), cancelling the restart', async () => {
    await bootMenu();
    findText(booted!.scene, '👁  Watch Demo').emit('pointerdown');
    await advanceGame(booted!.game, 350);

    const play = booted!.game.scene.getScene('PlayScene') as PlayScene;
    expect(play.isDemoMode()).toBe(true);

    play.input.keyboard!.emit('keydown', {
      key: 'Escape',
      repeat: false,
      preventDefault: () => {},
    } as KeyboardEvent);
    await advanceGame(booted!.game, 350);

    // The player's exit wins: a *live* menu, not a pending auto-restart.
    expect(booted!.game.scene.isActive('MenuScene')).toBe(true);
    const menu = booted!.game.scene.getScene('MenuScene') as MenuScene;
    expect(menu.getFocusedLabel()).toBeTruthy();
    expect(booted!.game.scene.isActive('PlayScene')).toBe(false);
    expect(booted!.game.scene.isActive('GameOverScene')).toBe(false);

    // Well inside the 15 s idle-attract timeout: nothing restarts the demo on
    // its own — leaving the run cancelled the demo-defeat restart
    // (AH-0MXHE4KNA003G020).
    await advanceGame(booted!.game, 2_000);
    expect(booted!.game.scene.isActive('MenuScene')).toBe(true);
    expect(booted!.game.scene.isActive('PlayScene')).toBe(false);
    expect(booted!.game.scene.isActive('GameOverScene')).toBe(false);
  });

  // ── Explicit start-data contract (AH-0MUY4881P007FJ8R) ──────────
  //
  // Phaser only rewrites `settings.data` for a *truthy* `data`, so a
  // no-argument normal start after a demo reuses the stale `{ demo: true }`
  // payload. Every normal Play Game entry point must therefore pass an
  // explicit non-demo payload.

  it('AC2 — the Play Game pointer handler passes an explicit non-demo payload', async () => {
    const scene = await bootMenu();
    const startSpy = vi.spyOn(scene.scene, 'start');

    findText(scene, '▶  Skirmish').emit('pointerdown');

    expect(startSpy).toHaveBeenCalledWith('PlayScene', { demo: false });
    startSpy.mockRestore();
  });

  it('AC2 — Enter on the focused Play Game control passes an explicit non-demo payload', async () => {
    const scene = await bootMenu();
    const startSpy = vi.spyOn(scene.scene, 'start');

    pressKey(scene, { key: 'Enter' });

    expect(startSpy).toHaveBeenCalledWith('PlayScene', { demo: false });
    startSpy.mockRestore();
  });
});

describe('MenuScene — GitHub link (AH-0MUZI83EO003WVTG)', () => {
  let booted: BootedGame | null = null;

  // The Tab order assertions include the Hangar War control, so the feature
  // flag is enabled for these shipped-menu tests (AH-0MVZ0VGGQ0032KDP).
  beforeEach(() => {
    setHangarWarEnabled(true);
  });

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    window.localStorage.clear();
  });

  async function bootMenu(): Promise<MenuScene> {
    booted = await bootScene([
      MenuScene,
      PlayScene,
      PauseScene,
      SettingsScene,
      GameOverScene,
      LeaderboardScene,
      GymIndex,
    ]);
    return booted!.scene as MenuScene;
  }

  /**
   * Dispatches a keydown through the scene keyboard plugin. The
   * `FocusManager.attachKeyboard` wiring routes this to
   * `FocusManager.handleKey`, so this exercises the same keyboard
   * activation path a player uses (AC5c).
   */
  function pressKey(scene: MenuScene, event: Partial<KeyboardEvent>): void {
    scene.input.keyboard!.emit('keydown', {
      repeat: false,
      preventDefault: () => {},
      ...event,
    } as KeyboardEvent);
  }

  it('AC1 — renders the official GitHub mark next to an interactive "GitHub" link in the bottom-left corner', async () => {
    const scene = await bootMenu();

    // The official logo asset is genuinely registered through the image
    // loader (AH-0MV1BI9I70048V7M AC1) — not a placeholder emoji.
    expect(scene.textures.exists(GITHUB_LOGO_TEXTURE_KEY)).toBe(true);

    const link = findText(scene, 'GitHub');

    // Interactive click target.
    expect(link.input?.enabled).toBe(true);
    // Bottom-left footer, sitting above the version label. It is offset up
    // from the canvas edge to leave room for the version text beneath it
    // (AH-0MUZM9053008YXOZ).
    expect(link.x).toBe(16);
    expect(link.y).toBe(GAME_HEIGHT - 36);
    // Shares the neon-cyan menu palette.
    expect(link.style.color).toBe('#00ffff');

    // The official logo image renders alongside the label: an Image under the
    // official-mark texture key, tinted to the menu palette, sitting in the
    // label's left padding zone just above the anchor (logo + label read as
    // one link).
    const logo = findImage(scene, GITHUB_LOGO_TEXTURE_KEY);
    expect(logo.texture.key).toBe(GITHUB_LOGO_TEXTURE_KEY);
    expect(logo.x).toBe(16 + 9);
    // Vertically centred on the label's padded box (metric-independent).
    expect(logo.y).toBe(link.y - link.height / 2);
    expect(logo.tintTopLeft).toBe(0x00ffff);

    // AC1 — the placeholder octopus emoji is gone from the menu.
    const octopus = scene.children.list.filter(
      (c) =>
        c instanceof Phaser.GameObjects.Text && c.text.includes('🐙'),
    );
    expect(octopus).toHaveLength(0);
  });

  it('AC3 — the combined hit target covers the logo region', async () => {
    const scene = await bootMenu();
    const logo = findImage(scene, GITHUB_LOGO_TEXTURE_KEY);
    const link = findText(scene, 'GitHub');

    // Real hit-test through the input plugin at the logo's screen position:
    // the interactive text (whose padded hit area spans the logo zone) must
    // be the object under the pointer there — clicking the logo is clicking
    // the link.
    const pointer = scene.input.mousePointer;
    pointer.position.set(logo.x, logo.y);
    if (typeof pointer.updateWorldPoint === 'function') {
      pointer.updateWorldPoint(scene.cameras.main);
    }
    const hits = scene.input.hitTestPointer(pointer);
    expect(hits).toContain(link);
  });

  it('AC2 — pointer-down opens the repository in a new tab', async () => {
    const scene = await bootMenu();
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);

    findText(scene, 'GitHub').emit('pointerdown');

    expect(openSpy).toHaveBeenCalledWith(
      GITHUB_REPO_URL,
      '_blank',
      'noopener,noreferrer',
    );
    openSpy.mockRestore();
  });

  it('AC3 — pointerover highlights link + logo in #88ffff and pointerout restores the menu colour', async () => {
    const scene = await bootMenu();
    const link = findText(scene, 'GitHub');
    const logo = findImage(scene, GITHUB_LOGO_TEXTURE_KEY);

    link.emit('pointerover');
    expect(link.style.color).toBe('#88ffff');
    expect(logo.tintTopLeft).toBe(0x88ffff);

    link.emit('pointerout');
    expect(link.style.color).toBe('#00ffff');
    expect(logo.tintTopLeft).toBe(0x00ffff);
  });

  it('AC3 — GitHub sits between Leaderboard and Gym Scene Index in the Tab order', async () => {
    const scene = await bootMenu();
    pressKey(scene, { key: 'Tab' }); // Hangar War
    pressKey(scene, { key: 'Tab' }); // Watch Demo
    pressKey(scene, { key: 'Tab' }); // Settings
    pressKey(scene, { key: 'Tab' }); // Leaderboard
    expect(scene.getFocusedLabel()).toBe('🏆  Leaderboard');

    pressKey(scene, { key: 'Tab' });
    expect(scene.getFocusedLabel()).toBe('GitHub');

    pressKey(scene, { key: 'Tab' });
    expect(scene.getFocusedLabel()).toBe('⚙  Gym Scene Index (dev)');
  });

  it('AC3+AC5 — Enter on the focused GitHub link opens the repository', async () => {
    const scene = await bootMenu();
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);

    pressKey(scene, { key: 'Tab' }); // Hangar War
    pressKey(scene, { key: 'Tab' }); // Watch Demo
    pressKey(scene, { key: 'Tab' }); // Settings
    pressKey(scene, { key: 'Tab' }); // Leaderboard
    pressKey(scene, { key: 'Tab' }); // GitHub
    expect(scene.getFocusedLabel()).toBe('GitHub');

    pressKey(scene, { key: 'Enter' });

    expect(openSpy).toHaveBeenCalledWith(
      GITHUB_REPO_URL,
      '_blank',
      'noopener,noreferrer',
    );
    openSpy.mockRestore();
  });

  it('AC3+AC5 — Space on the focused GitHub link opens the repository', async () => {
    const scene = await bootMenu();
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);

    pressKey(scene, { key: 'Tab' });
    pressKey(scene, { key: 'Tab' });
    pressKey(scene, { key: 'Tab' });
    pressKey(scene, { key: 'Tab' });
    pressKey(scene, { key: 'Tab' });
    expect(scene.getFocusedLabel()).toBe('GitHub');

    pressKey(scene, { key: ' ' });

    expect(openSpy).toHaveBeenCalledWith(
      GITHUB_REPO_URL,
      '_blank',
      'noopener,noreferrer',
    );
    openSpy.mockRestore();
  });

  it('AC4 — GITHUB_REPO_URL is re-exported from MenuScene and points at the repo', () => {
    expect(GITHUB_REPO_URL).toBe('https://github.com/SorraTheOrc/AI_Hell');
  });
});

describe('MenuScene — version label (AH-0MUZM9053008YXOZ)', () => {
  let booted: BootedGame | null = null;

  // The "Tab cycle unchanged" assertion counts the shipped menu controls,
  // including Hangar War, so the feature flag is enabled here
  // (AH-0MVZ0VGGQ0032KDP).
  beforeEach(() => {
    setHangarWarEnabled(true);
  });

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    window.localStorage.clear();
  });

  async function bootMenu(): Promise<MenuScene> {
    booted = await bootScene([
      MenuScene,
      PlayScene,
      PauseScene,
      SettingsScene,
      GameOverScene,
      LeaderboardScene,
      GymIndex,
    ]);
    return booted!.scene as MenuScene;
  }

  function pressKey(scene: MenuScene, event: Partial<KeyboardEvent>): void {
    scene.input.keyboard!.emit('keydown', {
      repeat: false,
      preventDefault: () => {},
      ...event,
    } as KeyboardEvent);
  }

  it('AC1+AC2 — renders the package.json version, prefixed with v', async () => {
    const scene = await bootMenu();
    // The single source of truth is package.json…
    expect(GAME_VERSION).toBe(`v${packageJson.version}`);
    // …and that exact string is what is rendered.
    const version = findText(scene, `v${packageJson.version}`);
    expect(version.text).toBe(GAME_VERSION);
  });

  it('AC1 — muted, small, monospace footer metadata', async () => {
    const scene = await bootMenu();
    const version = findText(scene, GAME_VERSION);

    expect(version.style.fontFamily).toContain('monospace');
    // Small relative to the 16 px GitHub footer link.
    expect(Number.parseInt(String(version.style.fontSize), 10)).toBeLessThan(16);
    // Muted (not the neon menu colour), so it reads as metadata.
    expect(version.style.color).not.toBe('#00ffff');
  });

  it('AC1 — anchored in the bottom-left, beneath the GitHub link', async () => {
    const scene = await bootMenu();
    const version = findText(scene, GAME_VERSION);
    const github = findText(scene, 'GitHub');

    expect(version.x).toBe(16);
    expect(version.originX).toBe(0);
    expect(version.originY).toBe(1);
    // Bottom-left: lower half of the canvas, anchored to its bottom edge.
    expect(version.y).toBeGreaterThanOrEqual(GAME_HEIGHT / 2);
    expect(version.y).toBeLessThanOrEqual(GAME_HEIGHT);

    // GitHub's origin is (0, 1), so `github.y` is its bottom edge; the
    // version anchor sits below it and its (possibly stubbed) top must not
    // intrude into the GitHub box.
    expect(version.y).toBeGreaterThan(github.y);
    const versionTop =
      version.y - (Number.isFinite(version.height) ? version.height : 0);
    expect(versionTop).toBeGreaterThanOrEqual(github.y);
  });

  it('AC3 — display-only: not interactive and never focused (Tab cycle unchanged)', async () => {
    const scene = await bootMenu();
    const version = findText(scene, GAME_VERSION);

    // No input handlers, so it is never clickable.
    expect(version.input).toBeNull();

    // Cycling focus visits the seven controls and never the version label.
    const focused = new Set<string>();
    for (let i = 0; i < 7; i += 1) {
      pressKey(scene, { key: 'Tab' });
      focused.add(scene.getFocusedLabel());
    }
    expect(focused.has(GAME_VERSION)).toBe(false);
    expect(focused.size).toBe(7);
    // Wraps back to the default control, preserving keyboard parity (GDD §2.1).
    expect(scene.getFocusedLabel()).toBe('▶  Skirmish');
  });
});

describe('MenuScene — checkpoint Continue (AH-0MVCRBTNF000DK51)', () => {
  let booted: BootedGame | null = null;

  // The focus-cycle assertions include the Hangar War control, so the feature
  // flag is enabled for these shipped-menu tests (AH-0MVZ0VGGQ0032KDP).
  beforeEach(() => {
    setHangarWarEnabled(true);
  });

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    localStorage.removeItem(CHECKPOINT_STORAGE_KEY);
  });

  /** Seeds a resumable checkpoint at the given level. */
  function seedCheckpoint(level = 4): void {
    localStorage.setItem(
      CHECKPOINT_STORAGE_KEY,
      JSON.stringify({
        version: CHECKPOINT_VERSION,
        level,
        wave: 1,
        lives: 2,
        score: 9876,
        minerals: 3,
        weaponLevels: [{ id: 'spread', level: 2 }],
        powerUpLevels: [{ id: 'shield', level: 1 }],
        runSeed: 4242,
        savedAt: '2026-10-20T00:00:00.000Z',
      }),
    );
  }

  async function bootMenu(): Promise<MenuScene> {
    booted = await bootScene([MenuScene, PlayScene, GameOverScene, GymIndex]);
    return booted!.scene as MenuScene;
  }

  /** Dispatches a keydown through the scene keyboard plugin (as a user would). */
  function pressKey(scene: MenuScene, event: Partial<KeyboardEvent>): void {
    scene.input.keyboard!.emit('keydown', {
      repeat: false,
      preventDefault: () => {},
      ...event,
    } as KeyboardEvent);
  }

  it('AC3 — Continue is hidden when no checkpoint exists', async () => {
    const scene = await bootMenu();
    const continueButton = scene.children.list.find(
      (child) =>
        child instanceof Phaser.GameObjects.Text &&
        child.text.startsWith('⏵  Continue'),
    );
    expect(continueButton).toBeUndefined();
  });

  it('AC3 — Continue is offered when a checkpoint exists', async () => {
    seedCheckpoint(4);
    const scene = await bootMenu();
    const continueButton = scene.children.list.find(
      (child): child is Phaser.GameObjects.Text =>
        child instanceof Phaser.GameObjects.Text &&
        child.text.startsWith('⏵  Continue'),
    );
    expect(continueButton).toBeDefined();
    expect(continueButton!.text).toContain('Level 4');
  });

  it('AC3/AC4 — Continue resumes the run at the saved level with its stats', async () => {
    seedCheckpoint(4);
    const scene = await bootMenu();

    scene.children.list
      .find(
        (child): child is Phaser.GameObjects.Text =>
          child instanceof Phaser.GameObjects.Text &&
          child.text.startsWith('⏵  Continue'),
      )!
      .emit('pointerdown');
    await advanceGame(booted!.game, 500);

    expect(booted!.game.scene.isActive('PlayScene')).toBe(true);
    const play = booted!.game.scene.getScene('PlayScene') as PlayScene;
    expect(play.getWaveManager().level).toBe(4);
    expect(play.getWaveManager().waveNumber).toBe(1);
    expect(play.getGameState().lives).toBe(2);
    expect(play.getGameState().score).toBe(9876);
    expect(play.getGameState().minerals).toBe(3);
    expect(play.getRunSeed()).toBe(4242);
    expect(
      play
        .getPlayer()!
        .getWeaponLevels()
        .some((entry) => entry.id === 'spread' && entry.level === 2),
    ).toBe(true);
  });

  it('AC4 — a New Game clears the checkpoint', async () => {
    seedCheckpoint(4);
    const scene = await bootMenu();
    findText(scene, '▶  Skirmish').emit('pointerdown');
    await advanceGame(booted!.game, 350);

    expect(hasCheckpoint()).toBe(false);
    const play = booted!.game.scene.getScene('PlayScene') as PlayScene;
    expect(play.getWaveManager().level).toBe(1);
  });

  // ── Keyboard reachability (AH-0MVSHH20J003YXDN AC1–AC3) ────────

  it('AC1 — Continue is focused by default with a visible highlight', async () => {
    seedCheckpoint(4);
    const scene = await bootMenu();
    expect(scene.getFocusedLabel()).toBe('⏵  Continue Skirmish — Level 4');
    const continueButton = findText(scene, '⏵  Continue Skirmish — Level 4');
    // Focus highlight applies a white stroke border (FocusManager pattern),
    // matching the established behaviour for the default control.
    expect(continueButton.style.stroke).toBeTruthy();
    // The previously-default control is present but not focused.
    expect(findText(scene, '▶  Skirmish').style.strokeThickness).toBe(0);
  });

  it('AC2 — Tab cycles the checkpoint menu in visual order and wraps', async () => {
    seedCheckpoint(4);
    const scene = await bootMenu();
    expect(scene.getFocusedLabel()).toBe('⏵  Continue Skirmish — Level 4');

    // Visual order: Continue sits above Play Game, then the original cycle
    // (including the GitHub footer link), wrapping back to Continue.
    for (const expected of [
      '▶  Skirmish',
      '🛠  Hangar War',
      '👁  Watch Demo',
      '⚙  Settings',
      '🏆  Leaderboard',
      'GitHub',
      '⚙  Gym Scene Index (dev)',
      '⏵  Continue Skirmish — Level 4',
    ]) {
      pressKey(scene, { key: 'Tab' });
      expect(scene.getFocusedLabel()).toBe(expected);
    }
  });

  it('AC2 — Arrow keys cycle the checkpoint menu; ArrowUp from the dev button lands on GitHub', async () => {
    seedCheckpoint(4);
    const scene = await bootMenu();
    expect(scene.getFocusedLabel()).toBe('⏵  Continue Skirmish — Level 4');

    // ArrowDown walks the whole menu forward and wraps back to Continue.
    for (const expected of [
      '▶  Skirmish',
      '🛠  Hangar War',
      '👁  Watch Demo',
      '⚙  Settings',
      '🏆  Leaderboard',
      'GitHub',
      '⚙  Gym Scene Index (dev)',
      '⏵  Continue Skirmish — Level 4',
    ]) {
      pressKey(scene, { key: 'ArrowDown' });
      expect(scene.getFocusedLabel()).toBe(expected);
    }

    // ArrowUp from Continue wraps to the dev button; stepping back from the
    // dev button lands on GitHub — never skipping (AC2 wrap guarantee).
    pressKey(scene, { key: 'ArrowUp' });
    expect(scene.getFocusedLabel()).toBe('⚙  Gym Scene Index (dev)');
    pressKey(scene, { key: 'ArrowUp' });
    expect(scene.getFocusedLabel()).toBe('GitHub');
    pressKey(scene, { key: 'ArrowUp' });
    expect(scene.getFocusedLabel()).toBe('🏆  Leaderboard');
  });

  it('AC3 — Enter on focused Continue resumes the saved run with its stats', async () => {
    seedCheckpoint(4);
    const scene = await bootMenu();

    expect(scene.getFocusedLabel()).toBe('⏵  Continue Skirmish — Level 4');
    pressKey(scene, { key: 'Enter' });

    // Activation does not move focus; the resume transition is processed on
    // the next game step, so Continue is still focused synchronously.
    expect(scene.getFocusedLabel()).toBe('⏵  Continue Skirmish — Level 4');
    await advanceGame(booted!.game, 500);

    // Identical to the pointerdown resume path (existing AC3/AC4 assertions).
    expect(booted!.game.scene.isActive('PlayScene')).toBe(true);
    const play = booted!.game.scene.getScene('PlayScene') as PlayScene;
    expect(play.getWaveManager().level).toBe(4);
    expect(play.getWaveManager().waveNumber).toBe(1);
    expect(play.getGameState().lives).toBe(2);
    expect(play.getGameState().score).toBe(9876);
    expect(play.getGameState().minerals).toBe(3);
    expect(play.getRunSeed()).toBe(4242);
    expect(
      play
        .getPlayer()!
        .getWeaponLevels()
        .some((entry) => entry.id === 'spread' && entry.level === 2),
    ).toBe(true);
  });
});
