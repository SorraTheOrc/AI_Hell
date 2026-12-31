/**
 * Settings screen music controls tests (AH-0MVMH34700084SGM AC3).
 *
 * Proves music volume/mute are editable on the Settings screen, persisted in
 * `ai_hell_settings`, restored across reload, and routed independently of the
 * SFX volume/mute settings.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import { advanceGame, bootScene, type BootedGame } from '../test/gameHarness';
import {
  lastGainValue,
  RecordingAudioContext,
} from '../test/audioTestDouble';
import { DEFAULT_SETTINGS, loadSettings, saveSettings } from '../core/settingsStore';
import { MenuScene } from './MenuScene';
import { PauseScene } from './PauseScene';
import { SettingsScene } from './SettingsScene';
import { MusicPlayer, setActiveMusicPlayer } from '../audio/music/musicPlayer';
import { createBeatClock } from '../utils/beat';

const fakeBuffer = { duration: 48 } as AudioBuffer;

describe('SettingsScene — independent music volume and mute (AH-0MVMH34700084SGM AC3)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    setActiveMusicPlayer(null);
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  async function bootSettings(origin = 'PauseScene'): Promise<SettingsScene> {
    booted = await bootScene([SettingsScene, PauseScene, MenuScene]);
    booted!.game.scene.start('SettingsScene', { origin });
    await advanceGame(booted!.game, 150);
    return booted!.game.scene.getScene('SettingsScene') as SettingsScene;
  }

  it('defaults to the chapter Music 70 % slider and unmuted', async () => {
    const scene = await bootSettings();
    expect(scene.getMusicVolume()).toBe(0.7);
    expect(scene.isMusicMuted()).toBe(false);
    expect(scene.getSfxVolume()).toBe(DEFAULT_SETTINGS.sfxVolume);
    expect(scene.isSfxMuted()).toBe(DEFAULT_SETTINGS.sfxMuted);
  });

  it('persists music volume without changing SFX volume', async () => {
    const scene = await bootSettings();

    scene.setMusicVolume(0.35);

    expect(scene.getMusicVolume()).toBe(0.35);
    expect(loadSettings().musicVolume).toBe(0.35);
    expect(loadSettings().sfxVolume).toBe(DEFAULT_SETTINGS.sfxVolume);
    expect(loadSettings().musicMuted).toBe(false);
  });

  it('persists music mute without muting SFX, preserving the music volume', async () => {
    const scene = await bootSettings();
    scene.setMusicVolume(0.45);

    scene.setMusicMuted(true);

    expect(scene.isMusicMuted()).toBe(true);
    expect(loadSettings().musicMuted).toBe(true);
    expect(loadSettings().musicVolume).toBe(0.45);
    expect(loadSettings().sfxMuted).toBe(DEFAULT_SETTINGS.sfxMuted);
  });

  it('changing SFX settings leaves music settings untouched', async () => {
    const scene = await bootSettings();
    scene.setMusicVolume(0.4);
    scene.setMusicMuted(true);

    scene.setVolume(0.2);
    scene.setMuted(false);

    const settings = loadSettings();
    expect(settings.sfxVolume).toBe(0.2);
    expect(settings.sfxMuted).toBe(false);
    expect(settings.musicVolume).toBe(0.4);
    expect(settings.musicMuted).toBe(true);
  });

  it('clamps music volume to the slider range', async () => {
    const scene = await bootSettings();
    scene.setMusicVolume(2.5);
    expect(scene.getMusicVolume()).toBe(1);
    scene.setMusicVolume(-1);
    expect(scene.getMusicVolume()).toBe(0);
  });

  it('restores persisted music volume and mute across a simulated reload', async () => {
    saveSettings({ ...DEFAULT_SETTINGS, musicVolume: 0.25, musicMuted: true });
    const scene = await bootSettings();
    expect(scene.getMusicVolume()).toBe(0.25);
    expect(scene.isMusicMuted()).toBe(true);

    scene.setMusicVolume(0.6);
    scene.setMusicMuted(false);

    booted!.game.destroy(true);
    booted = null;
    const scene2 = await bootSettings();
    expect(scene2.getMusicVolume()).toBe(0.6);
    expect(scene2.isMusicMuted()).toBe(false);
  });

  it('exposes the music controls in the focus order after the telemetry rows', async () => {
    const scene = await bootSettings();
    const labels = scene.getControlLabels();
    expect(labels).toContain('musicVolume');
    expect(labels).toContain('musicMute');
    expect(labels.indexOf('musicVolume')).toBeGreaterThan(labels.indexOf('mute'));
    expect(labels.indexOf('musicMute')).toBeGreaterThan(labels.indexOf('musicVolume'));
  });

  it('applies live music changes to the active player gain only', async () => {
    const recording = new RecordingAudioContext();
    const player = new MusicPlayer({
      clock: createBeatClock({ bpm: 80 }),
      getAudioContext: () => recording as unknown as AudioContext,
      loadBuffer: async () => fakeBuffer,
    });
    setActiveMusicPlayer(player);
    player.unlock();
    player.requestState('MENU_ATTRACT');
    await player.update(0);
    const musicGain = recording.gains[recording.gains.length - 1];

    const scene = await bootSettings();
    scene.setMusicVolume(0.33);
    expect(player.getVolume()).toBe(0.33);
    expect(lastGainValue(musicGain)).toBe(0.33);

    scene.setMusicMuted(true);
    expect(player.isMuted()).toBe(true);
    expect(lastGainValue(musicGain)).toBe(0);
  });
});
