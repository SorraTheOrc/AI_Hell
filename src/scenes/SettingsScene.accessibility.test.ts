/**
 * Settings screen accessibility controls tests (AH-0MVMH3MP20008CZ8 AC2–AC4).
 *
 * Proves the §8 reduced-range option is editable, applied live, persisted
 * across reloads and restored by Reset to defaults alongside the independent
 * music/SFX volume and mute settings.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import { advanceGame, bootScene, type BootedGame } from '../test/gameHarness';
import { RecordingAudioContext } from '../test/audioTestDouble';
import {
  DEFAULT_SETTINGS,
  loadSettings,
  saveSettings,
} from '../core/settingsStore';
import { MenuScene } from './MenuScene';
import { PauseScene } from './PauseScene';
import { SettingsScene } from './SettingsScene';
import {
  MusicPlayer,
  getActiveMusicPlayer,
  setActiveMusicPlayer,
} from '../audio/music/musicPlayer';
import { createBeatClock } from '../utils/beat';

const fakeBuffer = { duration: 48 } as AudioBuffer;

describe('SettingsScene — accessibility controls (AH-0MVMH3MP20008CZ8 AC2–AC4)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    setActiveMusicPlayer(null);
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  async function bootSettings(): Promise<SettingsScene> {
    booted = await bootScene([SettingsScene, PauseScene, MenuScene]);
    booted!.game.scene.start('SettingsScene', { origin: 'PauseScene' });
    await advanceGame(booted!.game, 150);
    return booted!.game.scene.getScene('SettingsScene') as SettingsScene;
  }

  async function makeActivePlayer(
    recording: RecordingAudioContext,
    overrides: Partial<ConstructorParameters<typeof MusicPlayer>[0]> = {},
  ): Promise<MusicPlayer> {
    const player = new MusicPlayer({
      clock: createBeatClock({ bpm: 80 }),
      getAudioContext: () => recording as unknown as AudioContext,
      loadBuffer: async () => fakeBuffer,
      ...overrides,
    });
    setActiveMusicPlayer(player);
    player.unlock();
    player.requestState('MENU_ATTRACT');
    await player.update(0);
    return player;
  }

  it('defaults the reduced-range option off and exposes it in the focus order', async () => {
    const scene = await bootSettings();
    expect(scene.isReducedRange()).toBe(false);
    const labels = scene.getControlLabels();
    expect(labels).toContain('reducedRange');
    expect(labels.indexOf('reducedRange')).toBeGreaterThan(
      labels.indexOf('musicMute'),
    );
  });

  it('persists the reduced-range toggle and restores it across a reload', async () => {
    const scene = await bootSettings();
    scene.setReducedRange(true);
    expect(loadSettings().reducedRange).toBe(true);
    // Independent of the volume/mute fields.
    expect(loadSettings().musicVolume).toBe(DEFAULT_SETTINGS.musicVolume);
    expect(loadSettings().musicMuted).toBe(DEFAULT_SETTINGS.musicMuted);

    booted!.game.destroy(true);
    booted = null;
    const reloaded = await bootSettings();
    expect(reloaded.isReducedRange()).toBe(true);
  });

  it('toggles the option from the keyboard when focused', async () => {
    const scene = await bootSettings();
    const labels = scene.getControlLabels();
    const steps = labels.indexOf('reducedRange');
    for (let i = 0; i < steps; i += 1) {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
      await advanceGame(booted!.game, 20);
    }
    expect(scene.getFocusedLabel()).toBe('reducedRange');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await advanceGame(booted!.game, 20);
    expect(scene.isReducedRange()).toBe(true);
    expect(loadSettings().reducedRange).toBe(true);
  });

  it('applies the reduced-range filter live to the active music player', async () => {
    const recording = new RecordingAudioContext();
    const player = await makeActivePlayer(recording);

    const scene = await bootSettings();
    scene.setReducedRange(true);

    expect(player.isReducedRange()).toBe(true);
    expect(recording.filters.some((f) => f.type === 'highshelf')).toBe(true);

    scene.setReducedRange(false);
    expect(player.isReducedRange()).toBe(false);
    expect(player.isMuted()).toBe(false);
  });

  it('applies persisted music settings (including reduced range) on entry', async () => {
    const recording = new RecordingAudioContext();
    const player = await makeActivePlayer(recording);
    expect(player.isReducedRange()).toBe(false);
    saveSettings({ ...DEFAULT_SETTINGS, reducedRange: true });

    await bootSettings();

    expect(player.isReducedRange()).toBe(true);
    expect(recording.filters.some((f) => f.type === 'highshelf')).toBe(true);
  });

  it('Reset to defaults restores audio, music, reduced-range and control defaults', async () => {
    const recording = new RecordingAudioContext();
    const player = await makeActivePlayer(recording);
    const scene = await bootSettings();

    scene.setVolume(0.2);
    scene.setMuted(true);
    scene.setMusicVolume(0.35);
    scene.setMusicMuted(true);
    scene.setReducedRange(true);
    scene.rebind('moveUp', 'i');
    scene.setControlScheme('fourDirectional');

    scene.resetToDefaults();

    const restored = loadSettings();
    expect(restored).toEqual(DEFAULT_SETTINGS);
    expect(scene.getControlLabels()).toContain('reset');
    expect(scene.getSfxVolume()).toBe(DEFAULT_SETTINGS.sfxVolume);
    expect(scene.isSfxMuted()).toBe(DEFAULT_SETTINGS.sfxMuted);
    expect(scene.getMusicVolume()).toBe(DEFAULT_SETTINGS.musicVolume);
    expect(scene.isMusicMuted()).toBe(DEFAULT_SETTINGS.musicMuted);
    expect(scene.isReducedRange()).toBe(DEFAULT_SETTINGS.reducedRange);
    expect(scene.getControlScheme()).toBe(DEFAULT_SETTINGS.controlScheme);
    expect(player.getVolume()).toBe(DEFAULT_SETTINGS.musicVolume);
    expect(player.isMuted()).toBe(DEFAULT_SETTINGS.musicMuted);
    expect(player.isReducedRange()).toBe(DEFAULT_SETTINGS.reducedRange);
    // The adopted player is still the active live-settings target.
    expect(getActiveMusicPlayer()).toBe(player);
  });
});
