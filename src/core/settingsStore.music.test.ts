/**
 * settingsStore music-field tests (AH-0MVMH34700084SGM AC3).
 *
 * Proves `musicVolume`/`musicMuted` are first-class persisted settings with
 * explicit coercion/fallback for legacy and corrupt records, independent of
 * the SFX volume/mute fields.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_SETTINGS,
  loadSettings,
  resolveMusicVolume,
  saveSettings,
  type SettingsRecord,
} from './settingsStore';

function mockLocalStorage(map: Record<string, string>): void {
  const store = {
    getItem: vi.fn((key: string) => map[key] ?? null),
    setItem: vi.fn((key: string, value: string) => {
      map[key] = value;
    }),
    removeItem: vi.fn((key: string) => {
      delete map[key];
    }),
    clear: vi.fn(() => {
      Object.keys(map).forEach((key) => delete map[key]);
    }),
  };
  // @ts-expect-error — partial override is sufficient for our purposes
  window.localStorage = store;
}

describe('settingsStore — music volume and mute (AH-0MVMH34700084SGM AC3)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('defaults to 70 % music volume, unmuted, independent of SFX defaults', () => {
    expect(DEFAULT_SETTINGS.musicVolume).toBe(0.7);
    expect(DEFAULT_SETTINGS.musicMuted).toBe(false);
    expect(DEFAULT_SETTINGS.sfxVolume).toBe(1);
    expect(DEFAULT_SETTINGS.sfxMuted).toBe(false);
  });

  it('round-trips music volume and mute independently of SFX', () => {
    mockLocalStorage({});
    const custom: SettingsRecord = {
      ...DEFAULT_SETTINGS,
      sfxVolume: 0.8,
      sfxMuted: false,
      musicVolume: 0.55,
      musicMuted: true,
    };
    saveSettings(custom);
    const loaded = loadSettings();
    expect(loaded.musicVolume).toBe(0.55);
    expect(loaded.musicMuted).toBe(true);
    expect(loaded.sfxVolume).toBe(0.8);
    expect(loaded.sfxMuted).toBe(false);
  });

  it('resolves a legacy record without music fields to the defaults', () => {
    mockLocalStorage({
      ai_hell_settings: JSON.stringify({ sfxVolume: 0.4, sfxMuted: true }),
    });
    const loaded = loadSettings();
    expect(loaded.musicVolume).toBe(0.7);
    expect(loaded.musicMuted).toBe(false);
    // Existing SFX fields are preserved.
    expect(loaded.sfxVolume).toBe(0.4);
    expect(loaded.sfxMuted).toBe(true);
  });

  it('coerces corrupt music fields back to safe defaults', () => {
    for (const bad of ['loud', null, {}, [], Number.NaN, Infinity]) {
      mockLocalStorage({
        ai_hell_settings: JSON.stringify({
          musicVolume: bad,
          musicMuted: 'yes',
        }),
      });
      const loaded = loadSettings();
      expect(loaded.musicVolume).toBe(0.7);
      expect(loaded.musicMuted).toBe(false);
    }
  });

  it('clamps out-of-range stored volume to [0, 1]', () => {
    expect(resolveMusicVolume(-2)).toBe(0);
    expect(resolveMusicVolume(3)).toBe(1);
    expect(resolveMusicVolume(0.42)).toBe(0.42);
    expect(resolveMusicVolume(undefined)).toBe(0.7);
  });
});
