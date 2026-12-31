/**
 * Settings screen (GDD §6.6 `ai_hell_settings`, parent AH-0MU9LPZ0G0015292).
 *
 * Two sections:
 * - **Audio** — a labelled 0.0–1.0 SFX volume slider plus an SFX mute
 *   toggle. Changes apply live via the master-volume plumbing in
 *   `effects.ts` and persist to `ai_hell_settings`.
 * - **Controls** — every remappable action with its current binding, a
 *   press-a-key rebind flow, a conflict warning (permits the change but
 *   names the other action), and a "Reset to defaults" button. All
 *   changes persist to `ai_hell_settings.bindings`.
 *
 * Keyboard navigation is scene-local (same pattern as PauseScene): the
 * shared `FocusManager` is deferred to AH-0MU9LKQEP008LCX9. Up/down cycle
 * the controls, left/right adjust the slider when it is focused,
 * Enter/Space activate, ESC goes Back (or cancels a pending rebind).
 *
 * Entry points: PauseScene → origin 'PauseScene' (Back returns to the
 * pause menu); MenuScene → origin 'MenuScene' (Back returns to the menu).
 *
 * Dev builds additionally expose a dev-only "share telemetry with the dev
 * server" toggle (`AH-0MVBMQZR50069QV3`), read from and persisted to
 * `ai_hell_settings.shareTelemetryDev` (default on). The row is absent in a
 * production build, where the value is inert; the build question is asked via
 * the telemetry gate module (`isDevTelemetryBuild`) so no other module reads
 * the dev flag alongside telemetry code.
 */

import Phaser from 'phaser';

import { GAME_HEIGHT, GAME_WIDTH } from '../core/constants';
import {
  ACTION_NAMES,
  CONTROL_SCHEMES,
  DEFAULT_BINDINGS,
  DEFAULT_SETTINGS,
  findConflict,
  loadSettings,
  resolveBindings,
  saveSettings,
  type ActionName,
} from '../core/settingsStore';
import type { ControlScheme } from '../core/configTypes';
import {
  applyPersistedAudioSettings,
  playVolumeFeedback,
  setSfxMuted,
  setSfxVolume,
} from '../audio/effects';
import {
  applyPersistedMusicSettings,
  setMusicMuted as applyMusicMute,
  setMusicReducedRange as applyMusicReducedRange,
  setMusicVolume as applyMusicVolume,
} from '../audio/music/musicPlayer';
import {
  DEFAULT_TELEMETRY_CONSENT,
  loadTelemetryConsent,
  setTelemetryConsent,
} from '../core/telemetryConsentStore';
import { type TelemetryConsentState } from '../telemetry';
import { isDevTelemetryBuild } from '../telemetry/devMode';

/** Neon-cyan colour for the section heading (GDD §7.1). */
const SETTINGS_TEXT_COLOR = '#00ffff';
/** Colour of the focused control. */
const SETTINGS_FOCUS_COLOR = '#ffffff';
/** Colour of unfocused controls. */
const SETTINGS_DIM_COLOR = '#8899aa';
/** Amber colour for rebind-prompt / conflict-warning text. */
const SETTINGS_WARN_COLOR = '#ffaa00';
/** Slider track width (px). */
const SLIDER_WIDTH = 200;
/** Slider track height (px). */
const SLIDER_HEIGHT = 8;
/** Keyboard step for the slider (0.05 ≈ 5%). */
const SLIDER_KEY_STEP = 0.05;
/** Horizontal position of the audio column. */
const AUDIO_COL_X = 240;
/** Horizontal position of the controls column. */
const CONTROLS_COL_X = 720;
/** Vertical position of the first controls-section row. */
const CONTROLS_ROW_Y = 140;
/** Vertical spacing between controls-section rows. */
const CONTROLS_ROW_GAP = 30;
/** Music-control vertical positions (below the telemetry rows). */
const TELEMETRY_Y = 268;
const TELEMETRY_DEV_Y = 322;
const MUSIC_LABEL_Y = 352;
const MUSIC_TRACK_Y = 374;
const MUSIC_VALUE_Y = 396;
const MUSIC_MUTE_Y = 424;
const MUSIC_REDUCED_RANGE_Y = 458;

/** Human-readable names for each action (shown in the UI and warnings). */
const ACTION_DISPLAY_NAMES: Record<ActionName, string> = {
  moveUp: 'Move Up',
  moveDown: 'Move Down',
  moveLeft: 'Move Left',
  moveRight: 'Move Right',
  pauseToggle: 'Pause',
};

/**
 * Human-readable scheme names for the Control Scheme row. Exhaustive over the
 * `ControlScheme` union, so a scheme added to the union fails the build here
 * until it is named — but the *options* themselves come from the ordered
 * `CONTROL_SCHEMES` list, never from a per-scheme UI branch (AC1).
 */
const CONTROL_SCHEME_DISPLAY_NAMES: Record<ControlScheme, string> = {
  asteroids: 'Asteroids',
  fourDirectional: 'Four Directional',
};

/**
 * Movement-row labels per scheme (AC6). The same single binding set is shown
 * under whichever labels the selected scheme gives it — Asteroids reuses the
 * four movement bindings as Thrust / Turn Left / Turn Right / Reverse. Actions
 * absent from a scheme's map (e.g. `pauseToggle`) keep
 * {@link ACTION_DISPLAY_NAMES}.
 */
const MOVEMENT_ROW_LABELS: Record<
  ControlScheme,
  Partial<Record<ActionName, string>>
> = {
  asteroids: {
    moveUp: 'Thrust',
    moveDown: 'Reverse',
    moveLeft: 'Turn Left',
    moveRight: 'Turn Right',
  },
  fourDirectional: {
    moveUp: 'Move Up',
    moveDown: 'Move Down',
    moveLeft: 'Move Left',
    moveRight: 'Move Right',
  },
};

/**
 * The label for `action` under `scheme` — scheme-specific for the movement
 * rows, the shared display name otherwise (AC6).
 */
function actionLabel(action: ActionName, scheme: ControlScheme): string {
  return MOVEMENT_ROW_LABELS[scheme][action] ?? ACTION_DISPLAY_NAMES[action];
}

/** Keys that should not be captured as a binding. */
const NON_CAPTURABLE_KEYS = new Set([
  'Shift',
  'Control',
  'Alt',
  'Meta',
  'CapsLock',
  'Tab',
]);

/** Scene-data shape passed by the caller (`{ origin }`). */
interface SettingsSceneData {
  origin?: string;
}

/** A focusable control with optional per-key and activation handlers. */
interface SettingsControl {
  label: string;
  onLeft?: () => void;
  onRight?: () => void;
  activate?: () => void;
}

export class SettingsScene extends Phaser.Scene {
  private origin = 'PauseScene';

  private sfxVolume = DEFAULT_SETTINGS.sfxVolume;
  private sfxMuted = DEFAULT_SETTINGS.sfxMuted;
  private musicVolume = DEFAULT_SETTINGS.musicVolume;
  private musicMuted = DEFAULT_SETTINGS.musicMuted;
  /** §8 reduced-range audio option (high-shelf on the music bus). */
  private reducedRange = DEFAULT_SETTINGS.reducedRange;
  private bindings: Record<ActionName, string> = { ...DEFAULT_BINDINGS };
  private telemetryConsent: TelemetryConsentState = { ...DEFAULT_TELEMETRY_CONSENT };
  /** Dev-mode telemetry sharing (persisted in the settings record). */
  private shareTelemetryDev = DEFAULT_SETTINGS.shareTelemetryDev;
  /**
   * Per-player control scheme (persisted in the settings record,
   * `AH-0MVI7LRCJ006Q8SA`). The Control Scheme row lives below in the
   * Controls section.
   */
  private controlScheme = DEFAULT_SETTINGS.controlScheme;
  /** Whether this build exposes the dev-share toggle at all. */
  private devTelemetryAvailable = false;

  private controls: SettingsControl[] = [];
  private focusedIndex = 0;
  /** Focusable text objects keyed by control label (for focus styling). */
  private focusStyles = new Map<string, Phaser.GameObjects.Text>();

  private sliderTrack!: Phaser.GameObjects.Rectangle;
  private sliderHandle!: Phaser.GameObjects.Rectangle;
  private volumeText!: Phaser.GameObjects.Text;
  private muteText!: Phaser.GameObjects.Text;
  private musicSliderTrack!: Phaser.GameObjects.Rectangle;
  private musicSliderHandle!: Phaser.GameObjects.Rectangle;
  private musicVolumeText!: Phaser.GameObjects.Text;
  private musicMuteText!: Phaser.GameObjects.Text;
  private reducedRangeText!: Phaser.GameObjects.Text;
  private telemetryText!: Phaser.GameObjects.Text;
  /** Dev-only share toggle; `undefined` in a production build. */
  private devTelemetryText?: Phaser.GameObjects.Text;
  private backText!: Phaser.GameObjects.Text;
  private resetText!: Phaser.GameObjects.Text;
  private conflictText!: Phaser.GameObjects.Text;
  private captureText!: Phaser.GameObjects.Text;
  private bindingRows = new Map<ActionName, Phaser.GameObjects.Text>();
  /** The Control Scheme row text (Controls section, above the bindings). */
  private controlSchemeText!: Phaser.GameObjects.Text;
  private dragging: 'sfx' | 'music' | null = null;
  /** Action currently awaiting a key press, or null when not capturing. */
  private capturing: ActionName | null = null;

  /** Configured DOM key names for back / up / down (from the bindings). */
  private pauseKeyName = 'Escape';
  private upKeyName = 'w';
  private downKeyName = 's';

  constructor() {
    super('SettingsScene');
  }

  create(data?: SettingsSceneData): void {
    this.origin = data?.origin ?? 'PauseScene';

    // Restore persisted values (defaults when unset) and apply them live.
    const settings = loadSettings();
    this.sfxVolume = settings.sfxVolume;
    this.sfxMuted = settings.sfxMuted;
    this.musicVolume = settings.musicVolume;
    this.musicMuted = settings.musicMuted;
    this.reducedRange = settings.reducedRange;
    this.bindings = { ...settings.bindings };
    // Telemetry consent lives in its own store (AH-0MUY08Y9P005ER7A, AC1):
    // the toggle below can grant or revoke it, and it survives a settings
    // reset of audio/controls.
    this.telemetryConsent = loadTelemetryConsent();
    // Dev-mode telemetry sharing is a plain setting (default on); it only has
    // a UI row in a dev build and is inert elsewhere.
    this.shareTelemetryDev = settings.shareTelemetryDev;
    this.controlScheme = settings.controlScheme;
    this.devTelemetryAvailable = isDevTelemetryBuild();
    // Menu navigation honours the configured bindings (parent
    // AH-0MU9LPZ0G0015292): pause key = Back, move up/down = focus cycle.
    const configured = resolveBindings(settings.bindings);
    this.pauseKeyName = configured.pauseToggle;
    this.upKeyName = configured.moveUp;
    this.downKeyName = configured.moveDown;
    // Apply the persisted audio settings through the same shared seam boot
    // uses, so the live mixer cannot drift between the two entry points
    // (AH-0MX59DO6L001HH5E, AC3/AC5).
    applyPersistedAudioSettings();
    applyPersistedMusicSettings();

    // Reset per-instance state (create() can run again on scene restart).
    this.focusStyles = new Map();
    this.bindingRows = new Map();
    this.capturing = null;
    this.dragging = null;

    // Full-screen background.
    this.add.rectangle(0, 0, GAME_WIDTH, GAME_HEIGHT, 0x000000).setOrigin(0);
    this.add
      .text(GAME_WIDTH / 2, 44, 'SETTINGS', {
        fontFamily: 'monospace',
        fontSize: '32px',
        color: SETTINGS_TEXT_COLOR,
      })
      .setOrigin(0.5);

    this._buildAudioSection();
    this._buildTelemetrySection();
    this._buildControlsSection();
    this._buildBack();

    // Focus order: audio → each binding → reset → back.
    this.controls = [
      {
        label: 'volume',
        onLeft: () => this._nudgeVolume(-SLIDER_KEY_STEP),
        onRight: () => this._nudgeVolume(SLIDER_KEY_STEP),
      },
      { label: 'mute', activate: () => this._toggleMute() },
      { label: 'telemetry', activate: () => this.toggleTelemetryConsent() },
      ...(this.devTelemetryAvailable
        ? [{ label: 'telemetryDev', activate: () => this.toggleShareTelemetryDev() }]
        : []),
      // Music volume/mute — independent of SFX (AH-0MVMH34700084SGM AC3).
      {
        label: 'musicVolume',
        onLeft: () => this._nudgeMusicVolume(-SLIDER_KEY_STEP),
        onRight: () => this._nudgeMusicVolume(SLIDER_KEY_STEP),
      },
      { label: 'musicMute', activate: () => this._toggleMusicMute() },
      // §8 reduced-range accessibility option (AH-0MVMH3MP20008CZ8 AC2/AC3).
      { label: 'reducedRange', activate: () => this._toggleReducedRange() },
      // Control scheme (AH-0MVI7LRCJ006Q8SA): Left/Right and Enter/click all
      // advance the selection; the change persists immediately and applies to
      // the next ship spawn/run (never mid-run).
      {
        label: 'controlScheme',
        onLeft: () => this.cycleControlScheme(-1),
        onRight: () => this.cycleControlScheme(1),
        activate: () => this.cycleControlScheme(1),
      },
      ...ACTION_NAMES.map((action) => ({
        label: action,
        activate: () => this.beginCapturing(action),
      })),
      { label: 'reset', activate: () => this.resetBindings() },
      { label: 'back', activate: () => this.goBack() },
    ];

    this._drawSlider();
    this._drawMute();
    this._drawMusicSlider();
    this._drawMusicMute();
    this._drawReducedRange();
    this._drawTelemetry();
    this._drawControlScheme();
    this._drawBindings();
    this._setFocus(0);

    this._bindKeyboard();
  }

  // ── Audio section ───────────────────────────────────────────────

  private _buildAudioSection(): void {
    this.add
      .text(AUDIO_COL_X, 96, 'SFX Volume', {
        fontFamily: 'monospace',
        fontSize: '18px',
        color: SETTINGS_TEXT_COLOR,
      })
      .setOrigin(0.5);

    this.volumeText = this.add
      .text(AUDIO_COL_X, 168, '0.00', {
        fontFamily: 'monospace',
        fontSize: '18px',
        color: SETTINGS_DIM_COLOR,
      })
      .setOrigin(0.5);
    this.focusStyles.set('volume', this.volumeText);

    const trackY = 140;
    this.sliderTrack = this.add.rectangle(
      AUDIO_COL_X,
      trackY,
      SLIDER_WIDTH,
      SLIDER_HEIGHT,
      0x223344,
    );
    this.sliderTrack.setInteractive({ useHandCursor: true });
    this.sliderTrack.on('pointerdown', (pointer: { x: number }) => {
      this.dragging = 'sfx';
      this._sliderFromPointer(pointer.x);
    });
    this.sliderTrack.on('pointermove', (pointer: { x: number }) => {
      if (this.dragging === 'sfx') this._sliderFromPointer(pointer.x);
    });
    this.input.on('pointerup', () => {
      // Play feedback only when an SFX slider drag (or click) just ended — a
      // stray pointer-up elsewhere must not emit a volume tone (AC2).
      const wasDragging = this.dragging;
      this.dragging = null;
      if (wasDragging === 'sfx') playVolumeFeedback(this.sfxVolume);
    });

    this.sliderHandle = this.add.rectangle(AUDIO_COL_X, trackY, 10, 22, 0x00ffff);

    this.muteText = this.add
      .text(AUDIO_COL_X, 224, '', {
        fontFamily: 'monospace',
        fontSize: '20px',
        color: SETTINGS_DIM_COLOR,
        backgroundColor: '#111111',
        padding: { x: 14, y: 6 },
      })
      .setOrigin(0.5);
    this.muteText.setInteractive({ useHandCursor: true });
    this.muteText.on('pointerdown', () => this._toggleMute());
    this.focusStyles.set('mute', this.muteText);

    // ── Music controls (independent of SFX, AH-0MVMH34700084SGM AC3) ──
    this.add
      .text(AUDIO_COL_X, MUSIC_LABEL_Y, 'Music Volume', {
        fontFamily: 'monospace',
        fontSize: '15px',
        color: SETTINGS_TEXT_COLOR,
      })
      .setOrigin(0.5);

    this.musicVolumeText = this.add
      .text(AUDIO_COL_X, MUSIC_VALUE_Y, '0.00', {
        fontFamily: 'monospace',
        fontSize: '15px',
        color: SETTINGS_DIM_COLOR,
      })
      .setOrigin(0.5);
    this.focusStyles.set('musicVolume', this.musicVolumeText);

    this.musicSliderTrack = this.add.rectangle(
      AUDIO_COL_X,
      MUSIC_TRACK_Y,
      SLIDER_WIDTH,
      SLIDER_HEIGHT,
      0x223344,
    );
    this.musicSliderTrack.setInteractive({ useHandCursor: true });
    this.musicSliderTrack.on('pointerdown', (pointer: { x: number }) => {
      this.dragging = 'music';
      this._musicSliderFromPointer(pointer.x);
    });
    this.musicSliderTrack.on('pointermove', (pointer: { x: number }) => {
      if (this.dragging === 'music') this._musicSliderFromPointer(pointer.x);
    });

    this.musicSliderHandle = this.add.rectangle(
      AUDIO_COL_X,
      MUSIC_TRACK_Y,
      10,
      22,
      0x00ffff,
    );

    this.musicMuteText = this.add
      .text(AUDIO_COL_X, MUSIC_MUTE_Y, '', {
        fontFamily: 'monospace',
        fontSize: '16px',
        color: SETTINGS_DIM_COLOR,
        backgroundColor: '#111111',
        padding: { x: 12, y: 4 },
      })
      .setOrigin(0.5);
    this.musicMuteText.setInteractive({ useHandCursor: true });
    this.musicMuteText.on('pointerdown', () => this._toggleMusicMute());
    this.focusStyles.set('musicMute', this.musicMuteText);

    // ── Reduced-range audio toggle (Audio Design Chapter §8) ──────────
    this.reducedRangeText = this.add
      .text(AUDIO_COL_X, MUSIC_REDUCED_RANGE_Y, '', {
        fontFamily: 'monospace',
        fontSize: '15px',
        color: SETTINGS_DIM_COLOR,
        backgroundColor: '#111111',
        padding: { x: 10, y: 4 },
      })
      .setOrigin(0.5);
    this.reducedRangeText.setInteractive({ useHandCursor: true });
    this.reducedRangeText.on('pointerdown', () => this._toggleReducedRange());
    this.focusStyles.set('reducedRange', this.reducedRangeText);
  }

  // ── Telemetry consent section ───────────────────────────────────

  private _buildTelemetrySection(): void {
    this.telemetryText = this.add
      .text(AUDIO_COL_X, TELEMETRY_Y, '', {
        fontFamily: 'monospace',
        fontSize: '18px',
        color: SETTINGS_DIM_COLOR,
        backgroundColor: '#111111',
        padding: { x: 12, y: 6 },
      })
      .setOrigin(0.5);
    this.telemetryText.setInteractive({ useHandCursor: true });
    this.telemetryText.on('pointerdown', () => this.toggleTelemetryConsent());
    this.focusStyles.set('telemetry', this.telemetryText);

    // Dev-only row (absent from a production build): opt out of sharing the
    // run's telemetry with the dev server. `isDevTelemetryBuild()` keeps the
    // dev-flag decision inside the telemetry gate module.
    if (this.devTelemetryAvailable) {
      this.devTelemetryText = this.add
        .text(AUDIO_COL_X, TELEMETRY_DEV_Y, '', {
          fontFamily: 'monospace',
          fontSize: '15px',
          color: SETTINGS_DIM_COLOR,
          backgroundColor: '#111111',
          padding: { x: 12, y: 6 },
        })
        .setOrigin(0.5);
      this.devTelemetryText.setInteractive({ useHandCursor: true });
      this.devTelemetryText.on('pointerdown', () => this.toggleShareTelemetryDev());
      this.focusStyles.set('telemetryDev', this.devTelemetryText);
    }
  }

  // ── Controls (key bindings) section ─────────────────────────────

  private _buildControlsSection(): void {
    this.add
      .text(CONTROLS_COL_X, 96, 'Controls', {
        fontFamily: 'monospace',
        fontSize: '18px',
        color: SETTINGS_TEXT_COLOR,
      })
      .setOrigin(0.5);

    // Control Scheme row — the first Controls row, so the binding rows below
    // it read in the context of the selected scheme (AC1/AC5/AC6).
    this.controlSchemeText = this.add
      .text(CONTROLS_COL_X, CONTROLS_ROW_Y, '', {
        fontFamily: 'monospace',
        fontSize: '16px',
        color: SETTINGS_DIM_COLOR,
        backgroundColor: '#111111',
        padding: { x: 10, y: 4 },
      })
      .setOrigin(0.5);
    this.controlSchemeText.setInteractive({ useHandCursor: true });
    this.controlSchemeText.on('pointerdown', () => this.activateControlSchemeRow());
    this.focusStyles.set('controlScheme', this.controlSchemeText);

    ACTION_NAMES.forEach((action, i) => {
      const row = this.add
        .text(
          CONTROLS_COL_X,
          CONTROLS_ROW_Y + (i + 1) * CONTROLS_ROW_GAP,
          '',
          {
            fontFamily: 'monospace',
            fontSize: '15px',
            color: SETTINGS_DIM_COLOR,
            backgroundColor: '#111111',
            padding: { x: 8, y: 3 },
          },
        )
        .setOrigin(0.5);
      row.setInteractive({ useHandCursor: true });
      row.on('pointerdown', () => this.beginCapturing(action));
      this.bindingRows.set(action, row);
      this.focusStyles.set(action, row);
    });

    this.conflictText = this.add
      .text(GAME_WIDTH / 2, 344, '', {
        fontFamily: 'monospace',
        fontSize: '14px',
        color: SETTINGS_WARN_COLOR,
      })
      .setOrigin(0.5)
      .setVisible(false);

    this.captureText = this.add
      .text(GAME_WIDTH / 2, 344, '', {
        fontFamily: 'monospace',
        fontSize: '14px',
        color: SETTINGS_WARN_COLOR,
      })
      .setOrigin(0.5)
      .setVisible(false);

    this.resetText = this.add
      .text(CONTROLS_COL_X, 388, '↺  Reset to defaults', {
        fontFamily: 'monospace',
        fontSize: '16px',
        color: SETTINGS_DIM_COLOR,
        backgroundColor: '#111111',
        padding: { x: 12, y: 6 },
      })
      .setOrigin(0.5);
    this.resetText.setInteractive({ useHandCursor: true });
    this.resetText.on('pointerdown', () => this.resetToDefaults());
    this.focusStyles.set('reset', this.resetText);
  }

  private _buildBack(): void {
    this.backText = this.add
      .text(GAME_WIDTH / 2, 505, '←  Back', {
        fontFamily: 'monospace',
        fontSize: '18px',
        color: SETTINGS_DIM_COLOR,
        backgroundColor: '#111111',
        padding: { x: 14, y: 6 },
      })
      .setOrigin(0.5);
    this.backText.setInteractive({ useHandCursor: true });
    this.backText.on('pointerdown', () => this.goBack());
    this.focusStyles.set('back', this.backText);
  }

  // ── Value rendering ─────────────────────────────────────────────

  private _drawSlider(): void {
    const left = AUDIO_COL_X - SLIDER_WIDTH / 2;
    this.sliderHandle.x = left + this.sfxVolume * SLIDER_WIDTH;
    this.volumeText.text = this.sfxVolume.toFixed(2);
  }

  private _drawMute(): void {
    this.muteText.text = this.sfxMuted ? 'SFX: MUTED' : 'SFX: ON';
  }

  private _drawMusicSlider(): void {
    const left = AUDIO_COL_X - SLIDER_WIDTH / 2;
    this.musicSliderHandle.x = left + this.musicVolume * SLIDER_WIDTH;
    this.musicVolumeText.text = this.musicVolume.toFixed(2);
  }

  private _drawMusicMute(): void {
    this.musicMuteText.text = this.musicMuted ? 'MUSIC: MUTED' : 'MUSIC: ON';
  }

  private _drawReducedRange(): void {
    this.reducedRangeText.text = this.reducedRange
      ? 'Reduced-range audio: ON'
      : 'Reduced-range audio: OFF';
  }

  private _drawTelemetry(): void {
    this.telemetryText.text = this.telemetryConsent.granted
      ? 'Telemetry: ON'
      : 'Telemetry: OFF';
    if (this.devTelemetryText) {
      this.devTelemetryText.text = `Share with dev server: ${
        this.shareTelemetryDev ? 'ON' : 'OFF'
      }`;
    }
  }

  private _drawBindings(): void {
    for (const action of ACTION_NAMES) {
      const row = this.bindingRows.get(action);
      if (row) {
        row.text = `${actionLabel(action, this.controlScheme)} — ${this.bindings[action]}`;
      }
    }
  }

  private _drawControlScheme(): void {
    this.controlSchemeText.text = `Control Scheme: ${
      CONTROL_SCHEME_DISPLAY_NAMES[this.controlScheme]
    }  ◀ ▶`;
  }

  // ── Audio actions ───────────────────────────────────────────────

  /** Current SFX volume (0–1). */
  getSfxVolume(): number {
    return this.sfxVolume;
  }

  /** Whether SFX is muted. */
  isSfxMuted(): boolean {
    return this.sfxMuted;
  }

  /** Sets the SFX volume (clamped 0–1), applying it live and persisting. */
  setVolume(value: number): void {
    const clamped = Math.max(0, Math.min(1, value));
    this.sfxVolume = Math.round(clamped * 100) / 100;
    this._drawSlider();
    setSfxVolume(this.sfxVolume);
    this._persist();
  }

  /** Mutes/un-mutes SFX; the volume level is preserved. */
  setMuted(muted: boolean): void {
    this.sfxMuted = muted;
    this._drawMute();
    setSfxMuted(this.sfxMuted);
    this._persist();
  }

  /** Current music volume (0–1), independent of SFX. */
  getMusicVolume(): number {
    return this.musicVolume;
  }

  /** Whether music is muted, independent of SFX. */
  isMusicMuted(): boolean {
    return this.musicMuted;
  }

  /** Sets the music volume (clamped 0–1), applying it live and persisting. */
  setMusicVolume(value: number): void {
    const clamped = Math.max(0, Math.min(1, value));
    this.musicVolume = Math.round(clamped * 100) / 100;
    this._drawMusicSlider();
    applyMusicVolume(this.musicVolume);
    this._persist();
  }

  /** Mutes/un-mutes music; the volume level is preserved. */
  setMusicMuted(muted: boolean): void {
    this.musicMuted = muted;
    this._drawMusicMute();
    applyMusicMute(this.musicMuted);
    this._persist();
  }

  /** Whether the §8 reduced-range audio option is enabled. */
  isReducedRange(): boolean {
    return this.reducedRange;
  }

  /**
   * Enables/disables the reduced-range audio option: applies the high-shelf
   * filter live to the active music player and persists the choice.
   */
  setReducedRange(enabled: boolean): void {
    this.reducedRange = enabled === true;
    this._drawReducedRange();
    applyMusicReducedRange(this.reducedRange);
    this._persist();
  }

  private _toggleReducedRange(): void {
    this.setReducedRange(!this.reducedRange);
  }

  private _nudgeMusicVolume(delta: number): void {
    this.setMusicVolume(this.musicVolume + delta);
  }

  private _toggleMusicMute(): void {
    this.setMusicMuted(!this.musicMuted);
  }

  private _nudgeVolume(delta: number): void {
    this.setVolume(this.sfxVolume + delta);
    // Keyboard nudge — one feedback blip per step (AC1). The drag path
    // plays a single blip on release instead (AC2).
    playVolumeFeedback(this.sfxVolume);
  }

  private _toggleMute(): void {
    this.setMuted(!this.sfxMuted);
  }

  // ── Telemetry consent actions ───────────────────────────────────

  /**
   * Flips the telemetry opt-in and persists the decision
   * (AH-0MUY08Y9P005ER7A, AC1). Returns the new granted value.
   */
  toggleTelemetryConsent(): boolean {
    this.telemetryConsent = setTelemetryConsent(!this.telemetryConsent.granted);
    this._drawTelemetry();
    return this.telemetryConsent.granted;
  }

  /** Whether the player has opted in to production telemetry. */
  isTelemetryConsentGranted(): boolean {
    return this.telemetryConsent.granted;
  }

  /** Whether the player has made an explicit telemetry decision. */
  hasDecidedTelemetryConsent(): boolean {
    return this.telemetryConsent.decided;
  }

  // ── Dev-mode telemetry sharing (AH-0MVBMQZR50069QV3) ─────────────

  /**
   * Whether the player shares run telemetry with the dev server. Persisted
   * and defaulted to `true`; only meaningful in a dev build.
   */
  isShareTelemetryDevEnabled(): boolean {
    return this.shareTelemetryDev;
  }

  /** Whether this build exposes the dev-share toggle row at all. */
  hasDevTelemetryToggle(): boolean {
    return this.devTelemetryAvailable;
  }

  /**
   * Sets the dev-share value and persists it. A no-op in a production build,
   * where the setting is inert (no row, no storing of a choice that nothing
   * reads). Returns the resulting value.
   */
  setShareTelemetryDev(enabled: boolean): boolean {
    if (!this.devTelemetryAvailable) return this.shareTelemetryDev;
    this.shareTelemetryDev = enabled;
    this._drawTelemetry();
    this._persist();
    return this.shareTelemetryDev;
  }

  /** Flips the dev-share value. Returns the resulting value. */
  toggleShareTelemetryDev(): boolean {
    return this.setShareTelemetryDev(!this.shareTelemetryDev);
  }

  private _sliderFromPointer(x: number): void {
    const left = AUDIO_COL_X - SLIDER_WIDTH / 2;
    this.setVolume((x - left) / SLIDER_WIDTH);
  }

  private _musicSliderFromPointer(x: number): void {
    const left = AUDIO_COL_X - SLIDER_WIDTH / 2;
    this.setMusicVolume((x - left) / SLIDER_WIDTH);
  }

  // ── Binding actions ─────────────────────────────────────────────

  /** Current binding for `action`. */
  getBinding(action: ActionName): string {
    return this.bindings[action];
  }

  /** A copy of the current binding map. */
  getBindings(): Record<ActionName, string> {
    return { ...this.bindings };
  }

  /** The pending-capture action, or null when not capturing. */
  isCapturing(): ActionName | null {
    return this.capturing;
  }

  /** The current conflict-warning message ('' when no warning is shown). */
  getConflictMessage(): string {
    return this.conflictText.visible ? this.conflictText.text : '';
  }

  /** Enters capture mode: the next key press rebinds `action`. */
  beginCapturing(action: ActionName): void {
    this.capturing = action;
    this.conflictText.setVisible(false);
    this.captureText
      .setText(`Press a key for ${actionLabel(action, this.controlScheme)}…`)
      .setVisible(true);
    const index = this.controls.findIndex((c) => c.label === action);
    if (index >= 0) this._setFocus(index);
  }

  /**
   * Rebinds `action` to `key` (permitting the change even on a conflict),
   * persists it and shows a conflict warning when the key is already used
   * by another action. Returns the conflicting action, or null.
   */
  rebind(action: ActionName, key: string): ActionName | null {
    this.bindings = { ...this.bindings, [action]: key };
    this._drawBindings();
    this._persist();
    const conflict = findConflict(this.bindings, action, key);
    this._showConflict(conflict, key);
    return conflict;
  }

  /**
   * Restores every audio/controls preference to its built-in default and
   * persists it: SFX and music volume/mute, the §8 reduced-range option,
   * bindings, dev telemetry sharing and control scheme. Telemetry consent is
   * a separate store and is deliberately untouched. Clears any warning.
   */
  resetToDefaults(): void {
    this.sfxVolume = DEFAULT_SETTINGS.sfxVolume;
    this.sfxMuted = DEFAULT_SETTINGS.sfxMuted;
    this.musicVolume = DEFAULT_SETTINGS.musicVolume;
    this.musicMuted = DEFAULT_SETTINGS.musicMuted;
    this.reducedRange = DEFAULT_SETTINGS.reducedRange;
    this.bindings = { ...DEFAULT_BINDINGS };
    this.shareTelemetryDev = DEFAULT_SETTINGS.shareTelemetryDev;
    this.controlScheme = DEFAULT_SETTINGS.controlScheme;
    this._drawSlider();
    this._drawMute();
    this._drawMusicSlider();
    this._drawMusicMute();
    this._drawReducedRange();
    this._drawTelemetry();
    this._drawControlScheme();
    this._drawBindings();
    setSfxVolume(this.sfxVolume);
    setSfxMuted(this.sfxMuted);
    applyMusicVolume(this.musicVolume);
    applyMusicMute(this.musicMuted);
    applyMusicReducedRange(this.reducedRange);
    this._persist();
    this._showConflict(null, '');
  }

  /** Back-compat alias: Reset to defaults restores every default setting. */
  resetBindings(): void {
    this.resetToDefaults();
  }

  // ── Control scheme actions (AH-0MVI7LRCJ006Q8SA) ──────────────

  /** The player's selected control scheme (persisted). */
  getControlScheme(): ControlScheme {
    return this.controlScheme;
  }

  /**
   * Sets the player's control scheme, redrawing the row and the scheme-aware
   * movement labels and persisting the choice. A no-op when the value is
   * unchanged, so an accidental re-activation never rewrites storage. The
   * change applies to the next run/ship spawn and — when made from the
   * in-game pause menu — to the running game on resume
   * (AH-0MVIMPC11001F7WU).
   */
  setControlScheme(scheme: ControlScheme): void {
    if (scheme === this.controlScheme) return;
    this.controlScheme = scheme;
    this._drawControlScheme();
    this._drawBindings();
    this._persist();
  }

  /**
   * Moves the selection by `delta` places through the ordered
   * `CONTROL_SCHEMES` list, wrapping at both ends (AC5). Returns the new
   * scheme.
   */
  cycleControlScheme(delta: number): ControlScheme {
    const count = CONTROL_SCHEMES.length;
    const current = CONTROL_SCHEMES.indexOf(this.controlScheme);
    const next = CONTROL_SCHEMES[(((current + delta) % count) + count) % count];
    this.setControlScheme(next);
    return this.controlScheme;
  }

  /** Advances to the next scheme in the list and returns it. */
  nextControlScheme(): ControlScheme {
    return this.cycleControlScheme(1);
  }

  /** Pointer activation of the Control Scheme row (same as Enter). */
  activateControlSchemeRow(): ControlScheme {
    return this.nextControlScheme();
  }

  /**
   * The rendered Control Scheme row text, e.g. `Control Scheme: Asteroids`
   * (AC5 — the selected value is announced in the row).
   */
  getControlSchemeRowText(): string {
    return this.controlSchemeText.text;
  }

  /**
   * The rendered binding row text for `action` under the current scheme
   * (AC6 — proves the movement labels follow the selected scheme over the
   * shared binding set).
   */
  getBindingRowText(action: ActionName): string {
    return this.bindingRows.get(action)?.text ?? '';
  }

  private _showConflict(conflict: ActionName | null, key: string): void {
    if (conflict) {
      this.conflictText
        .setText(`⚠ '${key}' is also used by ${actionLabel(conflict, this.controlScheme)}`)
        .setVisible(true);
    } else {
      this.conflictText.setText('').setVisible(false);
    }
  }

  /** Persists the full settings record (audio + bindings + dev sharing + scheme). */
  private _persist(): void {
    saveSettings({
      sfxVolume: this.sfxVolume,
      sfxMuted: this.sfxMuted,
      musicVolume: this.musicVolume,
      musicMuted: this.musicMuted,
      reducedRange: this.reducedRange,
      bindings: this.bindings,
      shareTelemetryDev: this.shareTelemetryDev,
      controlScheme: this.controlScheme,
    });
  }

  // ── Back navigation ─────────────────────────────────────────────

  /** Returns to the scene that opened the settings screen. */
  goBack(): void {
    this.scene.start(this.origin);
  }

  // ── Focus + keyboard ────────────────────────────────────────────

  private _setFocus(index: number): void {
    const count = this.controls.length;
    if (count === 0) return;
    this.focusedIndex = ((index % count) + count) % count;
    const focused = this.controls[this.focusedIndex].label;
    for (const [label, text] of this.focusStyles) {
      text.setStyle({
        color: label === focused ? SETTINGS_FOCUS_COLOR : SETTINGS_DIM_COLOR,
      });
    }
  }

  /** Moves the focus by `delta` with wrap-around. */
  private _moveFocus(delta: number): void {
    this._setFocus(this.focusedIndex + delta);
  }

  private _activateFocused(): void {
    this.controls[this.focusedIndex]?.activate?.();
  }

  private _cancelCapture(): void {
    this.capturing = null;
    this.captureText.setVisible(false);
  }

  private _handleCaptureKey(event: KeyboardEvent): void {
    const key = event.key;
    if (key === 'Escape') {
      this._cancelCapture();
      return;
    }
    if (NON_CAPTURABLE_KEYS.has(key)) return;
    const action = this.capturing!;
    this._cancelCapture();
    this.rebind(action, key);
  }

  private _bindKeyboard(): void {
    this.input.keyboard?.on('keydown', (event: KeyboardEvent) => {
      if (event.repeat) return;
      if (this.capturing) {
        this._handleCaptureKey(event);
        return;
      }
      if (event.key === this.pauseKeyName) {
        this.goBack();
        return;
      }
      if (
        event.key === 'Tab' ||
        event.key === 'ArrowDown' ||
        event.key === this.downKeyName
      ) {
        event.preventDefault?.();
        this._moveFocus(1);
      } else if (event.key === 'ArrowUp' || event.key === this.upKeyName) {
        event.preventDefault?.();
        this._moveFocus(-1);
      } else if (event.key === 'ArrowRight') {
        this.controls[this.focusedIndex]?.onRight?.();
      } else if (event.key === 'ArrowLeft') {
        this.controls[this.focusedIndex]?.onLeft?.();
      } else if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault?.();
        this._activateFocused();
      }
    });
  }

  // ── Test accessors ──────────────────────────────────────────────

  /** Focusable control labels in focus order. */
  getControlLabels(): string[] {
    return this.controls.map((c) => c.label);
  }

  /** Label of the currently focused control. */
  getFocusedLabel(): string {
    return this.controls[this.focusedIndex]?.label ?? '';
  }
}