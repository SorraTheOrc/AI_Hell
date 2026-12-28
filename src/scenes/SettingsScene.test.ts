/**
 * Scene tests for the Settings screen audio section
 * (AH-0MUA8BEUR006RWCI — child of the In-game menu epic
 * AH-0MU9LPZ0G0015292).
 *
 * Covers: initial values from persisted settings (defaults when unset),
 * slider change → live master volume + persistence, mute toggle restore
 * semantics, restore-on-reopen, and Back navigation to the origin scene.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import { advanceGame, bootScene, type BootedGame } from '../test/gameHarness';
import {
  CONTROL_SCHEMES,
  loadSettings,
  saveSettings,
  DEFAULT_BINDINGS,
  type SettingsRecord,
} from '../core/settingsStore';
import {
  loadTelemetryConsent,
  setTelemetryConsent,
} from '../core/telemetryConsentStore';
import { PauseScene } from './PauseScene';
import { MenuScene } from './MenuScene';
import { SettingsScene } from './SettingsScene';
import { playVolumeFeedback, setSfxMuted, setSfxVolume, applyPersistedAudioSettings } from '../audio/effects';

// Verify the scene actually drives the live master SFX plumbing.
vi.mock('../audio/effects', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../audio/effects')>();
  return {
    ...actual,
    applyPersistedAudioSettings: vi.fn(),
    setSfxVolume: vi.fn(),
    setSfxMuted: vi.fn(),
    playVolumeFeedback: vi.fn(),
  };
});

const applyPersistedAudioSettingsMock = vi.mocked(applyPersistedAudioSettings);
const setSfxVolumeMock = vi.mocked(setSfxVolume);
const setSfxMutedMock = vi.mocked(setSfxMuted);
const playVolumeFeedbackMock = vi.mocked(playVolumeFeedback);

function customSettings(partial: Partial<SettingsRecord>): SettingsRecord {
  return {
    sfxVolume: 1,
    sfxMuted: false,
    musicVolume: 0.7,
    musicMuted: false,
    reducedRange: false,
    bindings: { ...DEFAULT_BINDINGS },
    shareTelemetryDev: true,
    controlScheme: 'asteroids',
    ...partial,
  };
}

describe('SettingsScene — SFX volume slider + mute toggle (AH-0MUA8BEUR006RWCI)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    window.localStorage.clear();
    vi.clearAllMocks();
  });

  async function bootSettings(origin = 'PauseScene'): Promise<SettingsScene> {
    booted = await bootScene([SettingsScene, PauseScene, MenuScene]);
    booted!.game.scene.start('SettingsScene', { origin });
    await advanceGame(booted!.game, 150);
    return booted!.game.scene.getScene('SettingsScene') as SettingsScene;
  }

  // ── AC4 — initial values ────────────────────────────────────────

  it('AC4 — initialises from persisted settings (defaults when unset)', async () => {
    window.localStorage.clear();
    const scene = await bootSettings();
    expect(scene.getSfxVolume()).toBe(1);
    expect(scene.isSfxMuted()).toBe(false);
  });

  it('AC4 — initialises from saved non-default settings', async () => {
    window.localStorage.clear();
    saveSettings(customSettings({ sfxVolume: 0.35, sfxMuted: true }));
    const scene = await bootSettings();
    expect(scene.getSfxVolume()).toBe(0.35);
    expect(scene.isSfxMuted()).toBe(true);
  });

  it('AC5 — create applies audio settings through the shared boot seam', async () => {
    window.localStorage.clear();
    saveSettings(customSettings({ sfxVolume: 0.35, sfxMuted: true }));

    await bootSettings();

    // One shared helper with `installGameAudio` (boot), so Settings entry and
    // boot cannot drift (AH-0MX59DO6L001HH5E).
    expect(applyPersistedAudioSettingsMock).toHaveBeenCalled();
  });

  // ── AC1 — slider change → live volume + persistence ─────────────

  it('AC1 — setVolume applies the master SFX volume live and persists it', async () => {
    window.localStorage.clear();
    const scene = await bootSettings();

    scene.setVolume(0.4);

    expect(scene.getSfxVolume()).toBe(0.4);
    expect(setSfxVolumeMock).toHaveBeenCalledWith(0.4);
    expect(loadSettings().sfxVolume).toBe(0.4);
    // The persisted rest of the record is intact.
    expect(loadSettings().bindings).toEqual(DEFAULT_BINDINGS);
    expect(loadSettings().sfxMuted).toBe(false);
  });

  it('AC1 — volume clamps to the 0–1 slider range', async () => {
    const scene = await bootSettings();
    scene.setVolume(2.5);
    expect(scene.getSfxVolume()).toBe(1);
    expect(loadSettings().sfxVolume).toBe(1);

    scene.setVolume(-1);
    expect(scene.getSfxVolume()).toBe(0);
    expect(loadSettings().sfxVolume).toBe(0);
  });

  it('AC1 — keyboard left/right nudges the slider while it is focused', async () => {
    const scene = await bootSettings();
    expect(scene.getFocusedLabel()).toBe('volume');

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    // Starts at the default 1.0; nudging up clamps at 1.0.
    expect(scene.getSfxVolume()).toBe(1);

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    expect(scene.getSfxVolume()).toBe(1);

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
    expect(scene.getSfxVolume()).toBeCloseTo(0.95, 5);
  });

  // ── AC2 — mute toggle ───────────────────────────────────────────

  it('AC2 — muting silences live and preserves the persisted volume', async () => {
    const scene = await bootSettings();
    scene.setVolume(0.6);

    scene.setMuted(true);

    expect(scene.isSfxMuted()).toBe(true);
    expect(setSfxMutedMock).toHaveBeenCalledWith(true);
    // The volume is preserved while muted (persisted unchanged).
    expect(loadSettings().sfxVolume).toBe(0.6);
    expect(loadSettings().sfxMuted).toBe(true);
  });

  it('AC2 — un-muting restores the volume without losing it', async () => {
    const scene = await bootSettings();
    scene.setVolume(0.7);
    scene.setMuted(true);
    scene.setMuted(false);

    expect(scene.isSfxMuted()).toBe(false);
    expect(setSfxMutedMock).toHaveBeenLastCalledWith(false);
    expect(scene.getSfxVolume()).toBe(0.7);
    expect(loadSettings().sfxVolume).toBe(0.7);
    expect(loadSettings().sfxMuted).toBe(false);
  });

  // ── AC3 — persistence across reload ─────────────────────────────

  it('AC3 — a simulated reload restores volume and mute from storage', async () => {
    window.localStorage.clear();
    const scene = await bootSettings();
    scene.setVolume(0.25);
    scene.setMuted(true);

    // Destroy and re-open the scene ("page reload").
    booted!.game.destroy(true);
    booted = null;
    const scene2 = await bootSettings();
    expect(scene2.getSfxVolume()).toBe(0.25);
    expect(scene2.isSfxMuted()).toBe(true);
    expect(scene2.getSfxVolume()).not.toBe(1);
  });

  // ── Back navigation ─────────────────────────────────────────────

  it('returns to the origin scene via Back', async () => {
    const scene = await bootSettings();
    expect(booted!.game.scene.isActive('SettingsScene')).toBe(true);

    scene.goBack();
    await advanceGame(booted!.game, 150);

    expect(booted!.game.scene.isActive('SettingsScene')).toBe(false);
    expect(booted!.game.scene.isActive('PauseScene')).toBe(true);
  });

  it('respects a MenuScene origin for Back', async () => {
    const scene = await bootSettings('MenuScene');
    scene.goBack();
    await advanceGame(booted!.game, 150);

    expect(booted!.game.scene.isActive('MenuScene')).toBe(true);
    expect(booted!.game.scene.isActive('SettingsScene')).toBe(false);
  });
});
describe('SettingsScene — telemetry consent toggle (AH-0MUY08Y9P005ER7A)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    window.localStorage.clear();
    vi.clearAllMocks();
  });

  async function bootSettings(): Promise<SettingsScene> {
    booted = await bootScene([SettingsScene, PauseScene, MenuScene]);
    await advanceGame(booted!.game, 150);
    return booted!.game.scene.getScene('SettingsScene') as SettingsScene;
  }

  it('defaults telemetry off and undecided', async () => {
    const scene = await bootSettings();
    expect(scene.isTelemetryConsentGranted()).toBe(false);
    expect(scene.hasDecidedTelemetryConsent()).toBe(false);
  });

  it('toggling on grants consent and persists the decision', async () => {
    const scene = await bootSettings();

    const granted = scene.toggleTelemetryConsent();

    expect(granted).toBe(true);
    expect(scene.isTelemetryConsentGranted()).toBe(true);
    expect(scene.hasDecidedTelemetryConsent()).toBe(true);
    expect(loadTelemetryConsent()).toEqual({ granted: true, decided: true });
  });

  it('toggling off revokes consent but keeps the decision recorded', async () => {
    setTelemetryConsent(true);
    const scene = await bootSettings();
    expect(scene.isTelemetryConsentGranted()).toBe(true);

    const granted = scene.toggleTelemetryConsent();

    expect(granted).toBe(false);
    expect(loadTelemetryConsent()).toEqual({ granted: false, decided: true });
  });

  it('restores the persisted decision across a reload', async () => {
    const scene = await bootSettings();
    scene.toggleTelemetryConsent();

    booted!.game.destroy(true);
    booted = null;
    const scene2 = await bootSettings();

    expect(scene2.isTelemetryConsentGranted()).toBe(true);
    expect(scene2.hasDecidedTelemetryConsent()).toBe(true);
  });
});

describe('SettingsScene — dev telemetry sharing toggle (AH-0MVBMQZR50069QV3)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    window.localStorage.clear();
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  async function bootSettings(): Promise<SettingsScene> {
    booted = await bootScene([SettingsScene, PauseScene, MenuScene]);
    await advanceGame(booted!.game, 150);
    return booted!.game.scene.getScene('SettingsScene') as SettingsScene;
  }

  it('shows the dev-share row in a dev build', async () => {
    vi.stubEnv('DEV', true);
    const scene = await bootSettings();

    expect(scene.hasDevTelemetryToggle()).toBe(true);
    expect(scene.getControlLabels()).toContain('telemetryDev');
  });

  it('defaults to sharing with the dev server', async () => {
    vi.stubEnv('DEV', true);
    window.localStorage.clear();
    const scene = await bootSettings();

    expect(scene.isShareTelemetryDevEnabled()).toBe(true);
    expect(loadSettings().shareTelemetryDev).toBe(true);
  });

  it('toggling persists the opt-out and restores it on reload', async () => {
    vi.stubEnv('DEV', true);
    const scene = await bootSettings();

    expect(scene.toggleShareTelemetryDev()).toBe(false);
    expect(scene.isShareTelemetryDevEnabled()).toBe(false);
    expect(loadSettings().shareTelemetryDev).toBe(false);

    booted!.game.destroy(true);
    booted = null;
    const scene2 = await bootSettings();

    expect(scene2.isShareTelemetryDevEnabled()).toBe(false);
  });

  it('keyboard: Enter on the focused row flips and persists the value', async () => {
    vi.stubEnv('DEV', true);
    const scene = await bootSettings();

    // Focus order: volume → mute → telemetry → telemetryDev.
    for (let i = 0; i < 3; i++) {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
      await advanceGame(booted!.game, 20);
    }
    expect(scene.getFocusedLabel()).toBe('telemetryDev');

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await advanceGame(booted!.game, 20);

    expect(scene.isShareTelemetryDevEnabled()).toBe(false);
    expect(loadSettings().shareTelemetryDev).toBe(false);
  });

  it('keeps the preference when another setting changes', async () => {
    vi.stubEnv('DEV', true);
    const scene = await bootSettings();

    scene.toggleShareTelemetryDev();
    scene.setVolume(0.5);

    expect(loadSettings().shareTelemetryDev).toBe(false);
    expect(loadSettings().sfxVolume).toBe(0.5);
  });

  it('omits the row and keeps the value inert in a production build', async () => {
    vi.stubEnv('DEV', false);
    const scene = await bootSettings();

    expect(scene.hasDevTelemetryToggle()).toBe(false);
    expect(scene.getControlLabels()).not.toContain('telemetryDev');
    // Inert: neither the toggle nor a load-time write can change the stored
    // preference, and nothing in the scene acts on it.
    expect(scene.toggleShareTelemetryDev()).toBe(true);
    expect(scene.isShareTelemetryDevEnabled()).toBe(true);
    expect(loadSettings().shareTelemetryDev).toBe(true);
  });
});

describe('SettingsScene — key-binding remapping + reset (AH-0MUA8BGE0006UAU4)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    window.localStorage.clear();
    vi.clearAllMocks();
  });

  async function bootSettings(): Promise<SettingsScene> {
    booted = await bootScene([SettingsScene, PauseScene, MenuScene]);
    await advanceGame(booted!.game, 150);
    return booted!.game.scene.getScene('SettingsScene') as SettingsScene;
  }

  /** Moves focus from `volume` to a control label via ArrowDown. */
  async function focusLabel(label: string): Promise<void> {
    const labels = (
      booted!.game.scene.getScene('SettingsScene') as SettingsScene
    ).getControlLabels();
    const target = labels.indexOf(label);
    for (let i = 0; i < target; i++) {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
      await advanceGame(booted!.game, 20);
    }
  }

  // ── AC1 — action list ───────────────────────────────────────────

  it('AC1 — lists every remappable action with its current binding', async () => {
    const scene = await bootSettings();
    const bindings = scene.getBindings();
    for (const action of ['moveUp', 'moveDown', 'moveLeft', 'moveRight', 'pauseToggle'] as const) {
      expect(bindings[action]).toBe(DEFAULT_BINDINGS[action]);
    }
    // The rendered rows reflect the bindings.
    expect(scene.getBinding('moveUp')).toBe('w');
    expect(scene.getBinding('pauseToggle')).toBe('Escape');
  });

  // ── AC2 — rebind + persistence ──────────────────────────────────

  it('AC2 — rebinding updates the binding and persists it', async () => {
    const scene = await bootSettings();

    const conflict = scene.rebind('moveUp', 'i');

    expect(conflict).toBeNull();
    expect(scene.getBinding('moveUp')).toBe('i');
    expect(loadSettings().bindings.moveUp).toBe('i');
    // Other bindings are untouched.
    expect(loadSettings().bindings.moveDown).toBe('s');
  });

  it('AC2 — binding changes round-trip across a simulated reload', async () => {
    const scene = await bootSettings();
    scene.rebind('moveLeft', 'j');
    scene.rebind('moveRight', 'l');

    booted!.game.destroy(true);
    booted = null;
    const scene2 = await bootSettings();

    expect(scene2.getBinding('moveLeft')).toBe('j');
    expect(scene2.getBinding('moveRight')).toBe('l');
    expect(scene2.getBinding('moveUp')).toBe('w');
  });

  // ── AC3 — conflict warning ──────────────────────────────────────

  it('AC3 — rebinding onto another action key warns but still rebinds', async () => {
    const scene = await bootSettings();

    // moveRight's default is 'd'; rebind moveUp onto 'd'.
    const conflict = scene.rebind('moveUp', 'd');

    expect(conflict).toBe('moveRight');
    expect(scene.getBinding('moveUp')).toBe('d');
    // The warning names the row as it is displayed under the selected scheme
    // (AH-0MVI7LRCJ006Q8SA AC6): the shipped default is Asteroids, where the
    // move-right binding reads "Turn Right".
    expect(scene.getConflictMessage()).toContain('Turn Right');
    expect(loadSettings().bindings.moveUp).toBe('d');
  });

  // ── AC4 — reset ─────────────────────────────────────────────────

  it('AC4 — Reset to defaults restores and persists the default bindings', async () => {
    const scene = await bootSettings();
    scene.rebind('moveUp', 'i');
    scene.rebind('moveDown', 'k');
    expect(loadSettings().bindings.moveUp).toBe('i');

    scene.resetBindings();

    expect(scene.getBindings()).toEqual(DEFAULT_BINDINGS);
    expect(loadSettings().bindings).toEqual(DEFAULT_BINDINGS);
    // Any stale conflict warning is cleared.
    expect(scene.getConflictMessage()).toBe('');
  });

  // ── AC5 — keyboard operation ────────────────────────────────────

  it('AC5 — keyboard: Enter starts capture and the next key rebinds', async () => {
    const scene = await bootSettings();

    await focusLabel('moveUp');
    expect(scene.getFocusedLabel()).toBe('moveUp');

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await advanceGame(booted!.game, 30);
    expect(scene.isCapturing()).toBe('moveUp');

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'i' }));
    await advanceGame(booted!.game, 30);
    expect(scene.isCapturing()).toBeNull();
    expect(scene.getBinding('moveUp')).toBe('i');
    expect(loadSettings().bindings.moveUp).toBe('i');
  });

  it('AC5 — ESC cancels a pending rebind without changing the binding', async () => {
    const scene = await bootSettings();
    scene.beginCapturing('moveUp');

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await advanceGame(booted!.game, 30);

    expect(scene.isCapturing()).toBeNull();
    expect(scene.getBinding('moveUp')).toBe('w');
  });

  it('AC5 — modifier keys are ignored during capture', async () => {
    const scene = await bootSettings();
    scene.beginCapturing('moveUp');

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift' }));
    await advanceGame(booted!.game, 30);

    expect(scene.isCapturing()).toBe('moveUp');
    expect(scene.getBinding('moveUp')).toBe('w');
  });
});

// ── Volume-change feedback (AH-0MUADK77K008RBMB) ───────────────────
//
// AC1 — keyboard nudge plays one feedback blip per step
// AC2 — drag release plays exactly one blip; never during the drag,
//        and a stray pointer-up with no drag emits nothing

describe('SettingsScene — volume-change feedback (AH-0MUADK77K008RBMB)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    window.localStorage.clear();
    vi.clearAllMocks();
  });

  async function bootSettings(): Promise<SettingsScene> {
    booted = await bootScene([SettingsScene, PauseScene, MenuScene]);
    await advanceGame(booted!.game, 150);
    return booted!.game.scene.getScene('SettingsScene') as SettingsScene;
  }

  /** The slider track rectangle, for driving pointer interaction. */
  function sliderTrack(scene: SettingsScene): {
    emit: (event: string, payload?: unknown) => void;
  } {
    return (
      scene as unknown as {
        sliderTrack: { emit: (event: string, payload?: unknown) => void };
      }
    ).sliderTrack;
  }

  // ── AC1 — keyboard nudge ────────────────────────────────────────

  it('AC1 — each keyboard nudge plays feedback at the new volume', async () => {
    const scene = await bootSettings();
    expect(scene.getFocusedLabel()).toBe('volume');

    // Phaser batches DOM keydown events per frame, so dispatch then settle
    // before asserting (the established pattern in this suite).
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
    await advanceGame(booted!.game, 30);
    expect(playVolumeFeedbackMock).toHaveBeenLastCalledWith(0.95);

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
    await advanceGame(booted!.game, 30);
    expect(playVolumeFeedbackMock).toHaveBeenLastCalledWith(0.9);

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    await advanceGame(booted!.game, 30);
    expect(playVolumeFeedbackMock).toHaveBeenLastCalledWith(0.95);

    // One blip per nudge — three nudges, three feedback calls.
    expect(playVolumeFeedbackMock).toHaveBeenCalledTimes(3);
  });

  it('AC1 — setVolume() called directly (programmatic) does not emit feedback on its own', async () => {
    const scene = await bootSettings();
    scene.setVolume(0.4);
    // Feedback is emitted by the interaction paths, not by setVolume itself
    // (which also runs per pointer-move during a drag).
    expect(playVolumeFeedbackMock).not.toHaveBeenCalled();
  });

  // ── AC2 — drag release ──────────────────────────────────────────

  it('AC2 — a slider drag emits no feedback until release, then exactly one at the new volume', async () => {
    const scene = await bootSettings();
    const track = sliderTrack(scene);

    // Press on the far-left of the track → volume 0.00.
    track.emit('pointerdown', { x: 140 });
    expect(playVolumeFeedbackMock).not.toHaveBeenCalled();

    // Drag across the track — still no feedback.
    track.emit('pointermove', { x: 200 });
    track.emit('pointermove', { x: 250 });
    expect(playVolumeFeedbackMock).not.toHaveBeenCalled();

    // Release → exactly one blip for the final value (x=250 → 0.55).
    scene.input.emit('pointerup');
    expect(playVolumeFeedbackMock).toHaveBeenCalledTimes(1);
    expect(scene.getSfxVolume()).toBeCloseTo(0.55, 5);
    expect(playVolumeFeedbackMock).toHaveBeenLastCalledWith(0.55);
  });

  it('AC2 — a pointer-up that did not follow a drag emits no feedback', async () => {
    const scene = await bootSettings();

    // Stray pointer-up with no slider pointerdown.
    scene.input.emit('pointerup');
    scene.input.emit('pointerup');

    expect(playVolumeFeedbackMock).not.toHaveBeenCalled();
  });

  it('AC2 — a second pointer-up after release does not replay the feedback', async () => {
    const scene = await bootSettings();
    const track = sliderTrack(scene);

    track.emit('pointerdown', { x: 200 });
    scene.input.emit('pointerup');
    expect(playVolumeFeedbackMock).toHaveBeenCalledTimes(1);

    // A further pointer-up with no intervening drag adds nothing.
    scene.input.emit('pointerup');
    expect(playVolumeFeedbackMock).toHaveBeenCalledTimes(1);
  });
});

// ── Control scheme setting (AH-0MVI7LRCJ006Q8SA) ────────────────────
//
// AC1 — a Control Scheme row driven by the ControlScheme union options
// AC5 — reachable in the focus order, Left/Right + Enter/click operable,
//        the selected value announced in the row text
// AC6 — movement rows are relabelled per scheme over one shared binding set
//
// The scene-level coverage of AC1/AC5/AC6 lives here; the PlayScene half of
// this test item lives in `PlayScene.controlScheme.test.ts` so the settings
// UI and the scene-boot integration stay independently readable.

describe('SettingsScene — control scheme setting (AH-0MVI7LRCJ006Q8SA)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    window.localStorage.clear();
    vi.clearAllMocks();
  });

  async function bootSettings(): Promise<SettingsScene> {
    booted = await bootScene([SettingsScene, PauseScene, MenuScene]);
    await advanceGame(booted!.game, 150);
    return booted!.game.scene.getScene('SettingsScene') as SettingsScene;
  }

  /** Moves focus from `volume` to a control label via ArrowDown. */
  async function focusLabel(label: string): Promise<void> {
    const scene = booted!.game.scene.getScene('SettingsScene') as SettingsScene;
    const target = scene.getControlLabels().indexOf(label);
    expect(target).toBeGreaterThanOrEqual(0);
    for (let i = 0; i < target; i++) {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
      await advanceGame(booted!.game, 20);
    }
    expect(scene.getFocusedLabel()).toBe(label);
  }

  async function press(key: string): Promise<void> {
    window.dispatchEvent(new KeyboardEvent('keydown', { key }));
    await advanceGame(booted!.game, 20);
  }

  // ── AC1 — the control exists and is data-driven ─────────────────

  it('AC1 — the Controls section shows a Control Scheme row in the focus order', async () => {
    const scene = await bootSettings();

    const labels = scene.getControlLabels();
    expect(labels).toContain('controlScheme');
    // Sits in the Controls section, before the binding rows (not in Audio).
    expect(labels.indexOf('controlScheme')).toBeGreaterThan(labels.indexOf('mute'));
    expect(labels.indexOf('controlScheme')).toBeLessThan(labels.indexOf('moveUp'));
  });

  it('AC1 — the options are exactly the exported CONTROL_SCHEMES union list', async () => {
    const scene = await bootSettings();

    // Cycling once through as many steps as there are schemes returns to the
    // start: the row offers precisely the union-derived list, no more, no
    // fewer, and in the documented order.
    const start = scene.getControlScheme();
    const seen = [start];
    for (let i = 1; i < CONTROL_SCHEMES.length; i++) {
      seen.push(scene.nextControlScheme());
    }
    expect(seen).toEqual([...CONTROL_SCHEMES]);
    expect(scene.nextControlScheme()).toBe(start);
  });

  it('AC1 — the row announces the current value', async () => {
    const scene = await bootSettings();
    expect(scene.getControlScheme()).toBe('asteroids');
    expect(scene.getControlSchemeRowText()).toContain('Asteroids');

    scene.setControlScheme('fourDirectional');
    expect(scene.getControlSchemeRowText()).toContain('Four Directional');
  });

  // ── AC5 — keyboard + pointer operable ───────────────────────────

  it('AC5 — ArrowRight / ArrowLeft cycle and persist the scheme', async () => {
    const scene = await bootSettings();
    await focusLabel('controlScheme');

    await press('ArrowRight');
    expect(scene.getControlScheme()).toBe('fourDirectional');
    expect(loadSettings().controlScheme).toBe('fourDirectional');
    expect(scene.getControlSchemeRowText()).toContain('Four Directional');

    await press('ArrowLeft');
    expect(scene.getControlScheme()).toBe('asteroids');
    expect(loadSettings().controlScheme).toBe('asteroids');
  });

  it('AC5 — Enter activates the focused row and persists the change', async () => {
    const scene = await bootSettings();
    await focusLabel('controlScheme');

    await press('Enter');
    expect(scene.getControlScheme()).toBe('fourDirectional');
    expect(loadSettings().controlScheme).toBe('fourDirectional');
  });

  it('AC5 — a pointer click on the row activates and persists it', async () => {
    const scene = await bootSettings();

    scene.activateControlSchemeRow();

    expect(scene.getControlScheme()).toBe('fourDirectional');
    expect(loadSettings().controlScheme).toBe('fourDirectional');
  });

  it('AC5 — cycling wraps in both directions', async () => {
    const scene = await bootSettings();
    expect(scene.getControlScheme()).toBe(CONTROL_SCHEMES[0]);

    scene.cycleControlScheme(-1);
    expect(scene.getControlScheme()).toBe(
      CONTROL_SCHEMES[CONTROL_SCHEMES.length - 1],
    );

    scene.cycleControlScheme(1);
    expect(scene.getControlScheme()).toBe(CONTROL_SCHEMES[0]);
  });

  it('AC5 — the choice survives a reload', async () => {
    const scene = await bootSettings();
    scene.setControlScheme('fourDirectional');

    booted!.game.destroy(true);
    booted = null;
    const scene2 = await bootSettings();

    expect(scene2.getControlScheme()).toBe('fourDirectional');
  });

  it('AC5 — the other settings keep their values when the scheme changes', async () => {
    const scene = await bootSettings();
    scene.setVolume(0.35);
    scene.rebind('moveUp', 'i');

    scene.setControlScheme('fourDirectional');

    const stored = loadSettings();
    expect(stored.controlScheme).toBe('fourDirectional');
    expect(stored.sfxVolume).toBe(0.35);
    expect(stored.bindings.moveUp).toBe('i');
  });

  // ── AC6 — movement rows reflect the scheme ──────────────────────

  it('AC6 — Asteroids labels the movement rows Thrust / Turn Left / Turn Right / Reverse', async () => {
    const scene = await bootSettings();
    scene.setControlScheme('asteroids');

    expect(scene.getBindingRowText('moveUp')).toContain('Thrust');
    expect(scene.getBindingRowText('moveDown')).toContain('Reverse');
    expect(scene.getBindingRowText('moveLeft')).toContain('Turn Left');
    expect(scene.getBindingRowText('moveRight')).toContain('Turn Right');
  });

  it('AC6 — four-directional labels the movement rows Move Up / Down / Left / Right', async () => {
    const scene = await bootSettings();
    scene.setControlScheme('fourDirectional');

    expect(scene.getBindingRowText('moveUp')).toContain('Move Up');
    expect(scene.getBindingRowText('moveDown')).toContain('Move Down');
    expect(scene.getBindingRowText('moveLeft')).toContain('Move Left');
    expect(scene.getBindingRowText('moveRight')).toContain('Move Right');
  });

  it('AC6 — both schemes share one binding set (no per-scheme storage)', async () => {
    const scene = await bootSettings();

    scene.setControlScheme('asteroids');
    scene.rebind('moveUp', 'i');
    expect(scene.getBindingRowText('moveUp')).toContain('i');

    scene.setControlScheme('fourDirectional');
    // The same binding value is shown under the four-directional label.
    expect(scene.getBindingRowText('moveUp')).toContain('Move Up');
    expect(scene.getBindingRowText('moveUp')).toContain('i');
    expect(scene.getBinding('moveUp')).toBe('i');
    expect(loadSettings().bindings.moveUp).toBe('i');
    // A reload under either scheme sees the same single binding set.
    expect(Object.keys(loadSettings().bindings).sort()).toEqual(
      Object.keys(DEFAULT_BINDINGS).sort(),
    );
  });

  it('AC6 — the pause row keeps its label under both schemes', async () => {
    const scene = await bootSettings();
    scene.setControlScheme('asteroids');
    expect(scene.getBindingRowText('pauseToggle')).toContain('Pause');
    scene.setControlScheme('fourDirectional');
    expect(scene.getBindingRowText('pauseToggle')).toContain('Pause');
  });
});
