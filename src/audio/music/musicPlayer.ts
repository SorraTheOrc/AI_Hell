/**
 * Music playback facade (AH-0MVMH34700084SGM — vertical slice).
 *
 * Plays the baked menu/attract ambient stem ("Star Drift", C Lydian) as a
 * seamless `AudioBufferSourceNode` loop through the **single shared**
 * `AudioContext` owned by the SFX playback provider (`src/audio/sfxPlayback.ts`,
 * reached via `effects.getAudioContext()`), mirroring the SFX delivery path:
 *
 * - **Autoplay / gesture guard (GDD §7.3, parent AC5):** nothing is fetched or
 *   played until {@link MusicPlayer.unlock} records a user gesture and resumes
 *   a suspended context. Before that every call degrades to a safe no-op.
 * - **Bar-boundary state changes:** starting and stopping are driven through
 *   the minimal {@link MusicStateMachine}, so entry into and exit from the
 *   menu/attract state happen only on a bar boundary of the shared beat clock
 *   (`src/utils/beat.ts`), never mid-bar.
 * - **Independent music volume/mute:** music routes through its own gain node
 *   connected straight to the context destination, so the SFX master gain
 *   (and the SFX volume/mute settings) never affect music and vice versa.
 *   The persisted `musicVolume`/`musicMuted` settings are read at construction
 *   and can be applied live through {@link setMusicVolume}/{@link setMusicMuted}.
 * - **Safe no-op without audio:** when no `AudioContext` exists (headless,
 *   autoplay-blocked, dead context) every operation is silent and non-throwing.
 */

import { loadSettings } from '../../core/settingsStore';
import { createBeatClock, type BeatClock } from '../../utils/beat';
import { getAudioContext as getSharedAudioContext } from '../effects';
import { MENU_AMBIENT_STEM_URL } from './stemManifest';
import {
  MusicStateMachine,
  type MusicPlaybackState,
  type MusicTransitionEvent,
} from './musicStateMachine';

/** Loads and decodes an audio asset for the given context (best-effort). */
export type MusicBufferLoader = (
  context: AudioContext,
  assetUrl: string,
) => Promise<AudioBuffer | null>;

/** Options for {@link MusicPlayer} (all injectable for tests). */
export interface MusicPlayerOptions {
  /** Shared beat clock driving bar boundaries (default 80 BPM clock). */
  readonly clock?: BeatClock;
  /** Shared context seam (default: the SFX playback provider's context). */
  readonly getAudioContext?: () => AudioContext | null;
  /** Buffer loader seam (default: fetch + `decodeAudioData`, best-effort). */
  readonly loadBuffer?: MusicBufferLoader;
  /** Baked stem URL (default: the menu/attract "Star Drift" stem). */
  readonly assetUrl?: string;
  /** Initial music volume 0–1 (default: persisted `musicVolume`). */
  readonly volume?: number;
  /** Initial music mute (default: persisted `musicMuted`). */
  readonly muted?: boolean;
}

/** Clamps a value to the [0, 1] volume range; non-finite values become 0. */
function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

/**
 * Default best-effort loader: fetches the baked WAV and decodes it through the
 * supplied context. Any failure (offline, decode error, dead context) returns
 * null so music degrades to silence rather than throwing.
 */
export async function defaultMusicBufferLoader(
  context: AudioContext,
  assetUrl: string,
): Promise<AudioBuffer | null> {
  const decode = context.decodeAudioData;
  if (typeof fetch !== 'function' || typeof decode !== 'function') return null;
  try {
    const response = await fetch(assetUrl);
    if (!response.ok) return null;
    const data = await response.arrayBuffer();
    return await new Promise<AudioBuffer>((resolve, reject) => {
      decode.call(context, data, resolve, reject);
    });
  } catch {
    return null;
  }
}

/**
 * Music facade: owns the music gain/voice, the gesture gate and the bar-boundary
 * state machine. One instance lives per menu scene (register it as the active
 * player so the Settings screen can apply live music volume/mute changes).
 */
export class MusicPlayer {
  private readonly clock: BeatClock;
  private readonly machine: MusicStateMachine;
  private readonly getContext: () => AudioContext | null;
  private readonly loadBuffer: MusicBufferLoader;
  private readonly assetUrl: string;

  private volume: number;
  private muted: boolean;
  private gestureGranted = false;
  private context: AudioContext | null = null;
  private gain: GainNode | null = null;
  private source: AudioBufferSourceNode | null = null;
  private buffer: AudioBuffer | null = null;
  private bufferPromise: Promise<AudioBuffer | null> | null = null;
  private startInFlight = false;
  private disposed = false;

  constructor(options: MusicPlayerOptions = {}) {
    const settings = loadSettings();
    this.clock = options.clock ?? createBeatClock();
    this.machine = new MusicStateMachine(this.clock);
    this.getContext = options.getAudioContext ?? getSharedAudioContext;
    this.loadBuffer = options.loadBuffer ?? defaultMusicBufferLoader;
    this.assetUrl = options.assetUrl ?? MENU_AMBIENT_STEM_URL;
    this.volume = clamp01(options.volume ?? settings.musicVolume);
    this.muted = options.muted ?? settings.musicMuted;
  }

  /** The committed playback state (bar-boundary transitions only). */
  get state(): MusicPlaybackState {
    return this.machine.state;
  }

  /** The most recently requested playback state. */
  get requestedState(): MusicPlaybackState {
    return this.machine.requestedState;
  }

  /** Bar-boundary time of the pending change, or null when none is pending. */
  get pendingTransitionAtMs(): number | null {
    return this.machine.pendingTransitionAtMs;
  }

  /** Whether a user gesture has been recorded. */
  hasUserGesture(): boolean {
    return this.gestureGranted;
  }

  /** Current music volume (0–1). */
  getVolume(): number {
    return this.volume;
  }

  /** Whether music is muted. */
  isMuted(): boolean {
    return this.muted;
  }

  /** Whether the looping menu/attract voice is currently playing. */
  isPlaying(): boolean {
    return this.source !== null;
  }

  /** The baked stem URL this player loops. */
  getAssetUrl(): string {
    return this.assetUrl;
  }

  /**
   * Records a user gesture and resumes the shared `AudioContext` when it is
   * suspended (autoplay policy, GDD §7.3 / §6.7). No audio plays before this
   * is called. Returns true when a resume was issued.
   *
   * If the machine already committed to `MENU_ATTRACT` (a request made before
   * the gesture) and the gesture arrives later, playback starts now; otherwise
   * the next bar-boundary transition starts it.
   */
  unlock(): boolean {
    this.gestureGranted = true;
    const context = this.ensureContext();
    let resumed = false;
    if (
      context !== null &&
      context.state === 'suspended' &&
      typeof context.resume === 'function'
    ) {
      try {
        void context.resume();
        resumed = true;
      } catch {
        /* Dead context — stay silent. */
      }
    }
    if (
      !this.disposed &&
      this.machine.state === 'MENU_ATTRACT' &&
      this.source === null
    ) {
      void this.startPlayback();
    }
    return resumed;
  }

  /**
   * Requests a playback state. The state machine queues the change to the next
   * bar boundary of the shared beat clock.
   */
  requestState(state: MusicPlaybackState): void {
    if (this.disposed) return;
    this.machine.request(state);
  }

  /**
   * Advances the shared beat clock by `dtMs` and commits any pending
   * bar-boundary state change, starting or stopping the voice as needed.
   * Returns the transition event when one took effect.
   */
  async update(dtMs: number): Promise<MusicTransitionEvent | null> {
    if (this.disposed) return null;
    this.clock.advance(dtMs);
    const transition = this.machine.update();
    if (transition === null) return null;
    if (transition.to === 'MENU_ATTRACT') {
      if (this.gestureGranted) await this.startPlayback();
    } else {
      this.stopPlayback();
    }
    return transition;
  }

  /** Sets the music volume (clamped to 0–1) on the music bus only. */
  setVolume(value: number): void {
    this.volume = clamp01(value);
    this.applyGain();
  }

  /** Mutes/unmutes music, preserving the volume level (music bus only). */
  setMuted(muted: boolean): void {
    this.muted = muted;
    this.applyGain();
  }

  /** Applies the persisted `musicVolume`/`musicMuted` settings. */
  applyPersistedSettings(): void {
    const settings = loadSettings();
    this.setVolume(settings.musicVolume);
    this.setMuted(settings.musicMuted);
  }

  /** Releases the voice/gain and forgets the context. Safe to call twice. */
  dispose(): void {
    this.disposed = true;
    this.stopPlayback();
    this.buffer = null;
    this.bufferPromise = null;
    this.context = null;
  }

  private ensureContext(): AudioContext | null {
    if (this.context !== null) return this.context;
    try {
      this.context = this.getContext();
    } catch {
      this.context = null;
    }
    return this.context;
  }

  private async ensureBuffer(context: AudioContext): Promise<AudioBuffer | null> {
    if (this.buffer !== null) return this.buffer;
    if (this.bufferPromise === null) {
      this.bufferPromise = this.loadBuffer(context, this.assetUrl)
        .then((buffer) => {
          if (buffer !== null) this.buffer = buffer;
          return buffer;
        })
        .catch(() => null)
        .finally(() => {
          if (this.buffer === null) this.bufferPromise = null;
        });
    }
    return this.bufferPromise;
  }

  private async startPlayback(): Promise<void> {
    if (
      this.disposed ||
      this.source !== null ||
      this.startInFlight ||
      !this.gestureGranted ||
      this.machine.state !== 'MENU_ATTRACT'
    ) {
      return;
    }
    const context = this.ensureContext();
    if (context === null) return; // Safe no-op without an AudioContext.

    this.startInFlight = true;
    try {
      const buffer = await this.ensureBuffer(context);
      if (
        buffer === null ||
        this.disposed ||
        this.source !== null ||
        this.machine.state !== 'MENU_ATTRACT' ||
        !this.gestureGranted
      ) {
        return;
      }
      const gain = context.createGain();
      gain.gain.setValueAtTime(
        this.muted ? 0 : this.volume,
        context.currentTime,
      );
      gain.connect(context.destination);

      const source = context.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      source.connect(gain);
      source.start(context.currentTime);

      this.gain = gain;
      this.source = source;
    } catch {
      /* Dead context or decode failure — degrade to silence. */
      this.gain = null;
      this.source = null;
    } finally {
      this.startInFlight = false;
    }
  }

  private stopPlayback(): void {
    const source = this.source;
    this.source = null;
    if (source !== null) {
      try {
        source.stop(this.context?.currentTime ?? 0);
      } catch {
        /* Already stopped — safe no-op. */
      }
      try {
        const maybeDisconnect = (source as { disconnect?: () => void })
          .disconnect;
        if (typeof maybeDisconnect === 'function') maybeDisconnect.call(source);
      } catch {
        /* Ignore teardown errors from a dead context. */
      }
    }
    const gain = this.gain;
    this.gain = null;
    if (gain !== null) {
      try {
        const maybeDisconnect = (gain as { disconnect?: () => void })
          .disconnect;
        if (typeof maybeDisconnect === 'function') maybeDisconnect.call(gain);
      } catch {
        /* Ignore teardown errors from a dead context. */
      }
    }
  }

  private applyGain(): void {
    if (this.gain === null) return;
    try {
      const now = this.gain.context?.currentTime ?? this.context?.currentTime ?? 0;
      this.gain.gain.cancelScheduledValues(now);
      this.gain.gain.setValueAtTime(this.muted ? 0 : this.volume, now);
    } catch {
      /* Dead context — no-op. */
    }
  }
}

// ── Active player + live settings routing ───────────────────────────

let activeMusicPlayer: MusicPlayer | null = null;

/** Registers the player that live music-volume/mute changes apply to. */
export function setActiveMusicPlayer(player: MusicPlayer | null): void {
  activeMusicPlayer = player;
}

/** The currently registered music player (null when none is alive). */
export function getActiveMusicPlayer(): MusicPlayer | null {
  return activeMusicPlayer;
}

/** Applies the persisted music settings to the active player (if any). */
export function applyPersistedMusicSettings(): void {
  const settings = loadSettings();
  activeMusicPlayer?.setVolume(settings.musicVolume);
  activeMusicPlayer?.setMuted(settings.musicMuted);
}

/** Sets the active player's music volume (clamped) without touching SFX. */
export function setMusicVolume(value: number): void {
  activeMusicPlayer?.setVolume(value);
}

/** Mutes/unmutes the active player without touching SFX. */
export function setMusicMuted(muted: boolean): void {
  activeMusicPlayer?.setMuted(muted);
}
