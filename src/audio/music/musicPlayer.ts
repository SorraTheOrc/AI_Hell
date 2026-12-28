/**
 * Music playback facade (AH-0MVMH34700084SGM menu ambient slice;
 * AH-0MVMH3B84007LT7Q wave-combat slice).
 *
 * Plays the baked ambient/combat stems as seamless `AudioBufferSourceNode`
 * loops through the **single shared** `AudioContext` owned by the SFX playback
 * provider (`src/audio/sfxPlayback.ts`, reached via
 * `effects.getAudioContext()`), mirroring the SFX delivery path:
 *
 * - **Autoplay / gesture guard (GDD §7.3, parent AC5):** nothing is fetched or
 *   played until {@link MusicPlayer.unlock} records a user gesture and resumes
 *   a suspended context. Before that every call degrades to a safe no-op.
 * - **Bar-boundary state changes:** starting, stopping and ambient → combat
 *   transitions are driven through the {@link MusicStateMachine}, so state
 *   changes happen only on a bar boundary of the shared beat clock
 *   (`src/utils/beat.ts`), never mid-bar.
 * - **Combat stem layering + layer targets:** the wave-combat state starts
 *   the baked Combat Motif A ("Incoming Wave"), Combat Motif B ("Survival
 *   Pulse") and combat progression stems, in that order (Motif A introduces
 *   combat). Each stem's gain is its §4 layer target from the contract via
 *   `mixing.ts` (lead −6 dB, arp −9 dB, bass −3 dB in ENGAGED).
 * - **Dynamic mixing / ducking:** the music bus gain is
 *   `musicVolume × duckOffset`. Key SFX cues dispatched through the shared SFX
 *   funnel duck the bus (`mixing.ts` priority tiers), restoring automatically
 *   after the cue's hold; choice/pause/death offsets live in the same table.
 * - **Independent music volume/mute:** music routes through its own gain node
 *   connected straight to the context destination, so the SFX master gain
 *   (and the SFX volume/mute settings) never affect music and vice versa.
 * - **Safe no-op without audio:** when no `AudioContext` exists (headless,
 *   autoplay-blocked, dead context) every operation is silent and non-throwing.
 */

import { loadSettings } from '../../core/settingsStore';
import { createBeatClock, type BeatClock } from '../../utils/beat';
import {
  getAudioContext as getSharedAudioContext,
  setMusicSfxDuckHook,
} from '../effects';
import {
  COMBAT_MOTIF_A_STEM_URL,
  COMBAT_MOTIF_B_STEM_URL,
  COMBAT_PROGRESSION_STEM_URL,
  MENU_AMBIENT_STEM_URL,
} from './stemManifest';
import type { MusicStemId } from './contract';
import {
  advanceSfxDuck,
  applySfxCueDuck,
  dbToGain,
  layerTargetDb,
  musicBusGain,
  type ActiveSfxDuck,
} from './mixing';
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

/** One baked combat stem voice with its §4 layer assignment. */
export interface CombatStemSpec {
  /** Baked stem URL. */
  readonly assetUrl: string;
  /** Chapter §4 layer whose levelDb is this stem's gain target. */
  readonly layer: MusicStemId;
  /** Human-readable layer label from the §4 table. */
  readonly label: string;
}

/**
 * The default combat stem stack in start order. Motif A ("Incoming Wave")
 * starts first so it introduces the combat state; Motif B and the progression
 * bed layer underneath. Targets come from the contract's ENGAGED state via
 * `layerTargetDb('ENGAGED', layer)`.
 */
export const DEFAULT_COMBAT_STEMS: readonly CombatStemSpec[] = [
  {
    assetUrl: COMBAT_MOTIF_A_STEM_URL,
    layer: 'lead',
    label: 'Square Lead',
  },
  {
    assetUrl: COMBAT_MOTIF_B_STEM_URL,
    layer: 'arp',
    label: 'Triangle Arp (16ths)',
  },
  {
    assetUrl: COMBAT_PROGRESSION_STEM_URL,
    layer: 'bass',
    label: 'FM Bass (E)',
  },
];

/** Options for {@link MusicPlayer} (all injectable for tests). */
export interface MusicPlayerOptions {
  /** Shared beat clock driving bar boundaries (default 80 BPM clock). */
  readonly clock?: BeatClock;
  /**
   * Whether {@link MusicPlayer.update} advances the supplied clock itself
   * (default true). A scene that shares its own beat clock (already advanced
   * by the shared combat step) passes `false` so the clock is never advanced
   * twice.
   */
  readonly advanceClock?: boolean;
  /** Shared context seam (default: the SFX playback provider's context). */
  readonly getAudioContext?: () => AudioContext | null;
  /** Buffer loader seam (default: fetch + `decodeAudioData`, best-effort). */
  readonly loadBuffer?: MusicBufferLoader;
  /** Baked ambient stem URL (default: the menu/attract "Star Drift" stem). */
  readonly assetUrl?: string;
  /** Combat stem stack (default: Motif A, Motif B, progression bed). */
  readonly combatStems?: readonly CombatStemSpec[];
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

/** One active combat stem voice (source + per-layer gain). */
interface CombatVoice {
  readonly assetUrl: string;
  readonly layer: MusicStemId;
  readonly targetDb: number;
  readonly gain: GainNode;
  readonly source: AudioBufferSourceNode;
}

/**
 * Music facade: owns the music bus gain, the looping voices, the gesture gate
 * and the bar-boundary state machine. One instance is active at a time
 * (register it with {@link setActiveMusicPlayer} so the Settings screen can
 * apply live music volume/mute changes and key SFX cues can duck it).
 */
export class MusicPlayer {
  private clock: BeatClock;
  private advanceClock: boolean;
  private readonly machine: MusicStateMachine;
  private readonly getContext: () => AudioContext | null;
  private readonly loadBuffer: MusicBufferLoader;
  private readonly ambientAssetUrl: string;
  private readonly combatStems: readonly CombatStemSpec[];

  private volume: number;
  private muted: boolean;
  private gestureGranted = false;
  private context: AudioContext | null = null;
  private busGain: GainNode | null = null;
  private ambientSource: AudioBufferSourceNode | null = null;
  private combatVoices: CombatVoice[] = [];
  private readonly bufferCache = new Map<string, AudioBuffer>();
  private readonly bufferPromises = new Map<string, Promise<AudioBuffer | null>>();
  private startInFlight = false;
  private playbackGeneration = 0;
  private activeDuck: ActiveSfxDuck | null = null;
  private disposed = false;

  constructor(options: MusicPlayerOptions = {}) {
    const settings = loadSettings();
    this.clock = options.clock ?? createBeatClock();
    this.advanceClock = options.advanceClock ?? true;
    this.machine = new MusicStateMachine(this.clock);
    this.getContext = options.getAudioContext ?? getSharedAudioContext;
    this.loadBuffer = options.loadBuffer ?? defaultMusicBufferLoader;
    this.ambientAssetUrl = options.assetUrl ?? MENU_AMBIENT_STEM_URL;
    this.combatStems = options.combatStems ?? DEFAULT_COMBAT_STEMS;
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

  /** Whether any music voice (ambient or combat) is currently playing. */
  isPlaying(): boolean {
    return this.ambientSource !== null || this.combatVoices.length > 0;
  }

  /** The baked ambient stem URL this player loops in MENU_ATTRACT. */
  getAssetUrl(): string {
    return this.ambientAssetUrl;
  }

  /** The active combat stem stack (for parity/inspection tests). */
  getCombatStems(): readonly CombatStemSpec[] {
    return this.combatStems;
  }

  /** URLs of the currently-playing voices, in start order. */
  getPlayingStemUrls(): string[] {
    const urls: string[] = [];
    if (this.ambientSource !== null) urls.push(this.ambientAssetUrl);
    for (const voice of this.combatVoices) urls.push(voice.assetUrl);
    return urls;
  }

  /** Layer gain targets (dB) currently applied to the combat voices. */
  getCombatLayerTargets(): Array<{ layer: MusicStemId; targetDb: number }> {
    return this.combatVoices.map((voice) => ({
      layer: voice.layer,
      targetDb: voice.targetDb,
    }));
  }

  /** The active music-bus duck offset in dB (0 when unducked). */
  getDuckOffsetDb(): number {
    return this.activeDuck?.duckDb ?? 0;
  }

  /** The active duck's priority tier, or null when unducked. */
  getActiveDuckTier(): ActiveSfxDuck['tier'] | null {
    return this.activeDuck?.tier ?? null;
  }

  /**
   * Retargets the player (and its state machine) to a new shared beat clock,
   * used when a combat scene adopts the session player and its own beat clock.
   */
  adoptClock(clock: BeatClock): void {
    this.clock = clock;
    this.machine.setClock(clock);
    // The adopting combat scene advances this shared clock through its own
    // shared beat step; the music facade must never advance it a second time.
    this.advanceClock = false;
  }

  /**
   * Records a user gesture and resumes the shared `AudioContext` when it is
   * suspended (autoplay policy, GDD §7.3 / §6.7). No audio plays before this
   * is called. Returns true when a resume was issued.
   *
   * If the machine already committed to a playing state (a request made before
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
      !this.isPlaying() &&
      (this.machine.state === 'MENU_ATTRACT' ||
        this.machine.state === 'WAVE_COMBAT')
    ) {
      void this.startVoicesForState();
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
   * Notifies the mixer that an SFX cue played through the shared SFX funnel.
   * Key cues duck the music bus according to their priority tier; routine
   * cues do not (see `mixing.ts`). Safe no-op when disposed.
   */
  notifySfxCue(cue: string): void {
    if (this.disposed) return;
    const next = applySfxCueDuck(this.activeDuck, cue);
    if (next === this.activeDuck) return;
    this.activeDuck = next;
    this.applyGain();
  }

  /**
   * Advances the shared beat clock by `dtMs` (unless the scene owns the clock
   * and passed `advanceClock: false`), expires SFX ducks, commits any pending
   * bar-boundary state change and starts/stops the matching voices.
   * Returns the transition event when one took effect.
   */
  async update(dtMs: number): Promise<MusicTransitionEvent | null> {
    if (this.disposed) return null;
    if (this.advanceClock) this.clock.advance(dtMs);
    if (this.activeDuck !== null && Number.isFinite(dtMs) && dtMs > 0) {
      const next = advanceSfxDuck(this.activeDuck, dtMs);
      if (next !== this.activeDuck) {
        this.activeDuck = next;
        this.applyGain();
      }
    }
    const transition = this.machine.update();
    if (transition === null) return null;
    // A state change swaps the voice stack at the bar boundary.
    this.stopVoices();
    if (transition.to === 'MENU_ATTRACT' || transition.to === 'WAVE_COMBAT') {
      if (this.gestureGranted) await this.startVoicesForState();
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

  /** Releases voices/gains and forgets the context. Safe to call twice. */
  dispose(): void {
    this.disposed = true;
    this.stopVoices();
    this.bufferCache.clear();
    this.bufferPromises.clear();
    this.activeDuck = null;
    const bus = this.busGain;
    this.busGain = null;
    if (bus !== null) {
      try {
        const maybeDisconnect = (bus as { disconnect?: () => void }).disconnect;
        if (typeof maybeDisconnect === 'function') maybeDisconnect.call(bus);
      } catch {
        /* Ignore teardown errors from a dead context. */
      }
    }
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

  private ensureBusGain(context: AudioContext): GainNode {
    if (this.busGain !== null) return this.busGain;
    const gain = context.createGain();
    gain.gain.setValueAtTime(
      musicBusGain(this.volume, this.muted, this.getDuckOffsetDb()),
      context.currentTime,
    );
    gain.connect(context.destination);
    this.busGain = gain;
    return gain;
  }

  private async ensureBuffer(
    context: AudioContext,
    assetUrl: string,
  ): Promise<AudioBuffer | null> {
    const cached = this.bufferCache.get(assetUrl);
    if (cached !== undefined) return cached;
    let promise = this.bufferPromises.get(assetUrl);
    if (promise === undefined) {
      promise = this.loadBuffer(context, assetUrl)
        .then((buffer) => {
          if (buffer !== null) this.bufferCache.set(assetUrl, buffer);
          return buffer;
        })
        .catch(() => null)
        .finally(() => {
          if (!this.bufferCache.has(assetUrl)) {
            this.bufferPromises.delete(assetUrl);
          }
        });
      this.bufferPromises.set(assetUrl, promise);
    }
    return promise;
  }

  private async startVoicesForState(): Promise<void> {
    const state = this.machine.state;
    if (state === 'MENU_ATTRACT') return this.startAmbientPlayback();
    if (state === 'WAVE_COMBAT') return this.startCombatPlayback();
  }

  private async startAmbientPlayback(): Promise<void> {
    if (
      this.disposed ||
      this.ambientSource !== null ||
      this.combatVoices.length > 0 ||
      this.startInFlight ||
      !this.gestureGranted ||
      this.machine.state !== 'MENU_ATTRACT'
    ) {
      return;
    }
    const context = this.ensureContext();
    if (context === null) return; // Safe no-op without an AudioContext.

    const generation = ++this.playbackGeneration;
    this.startInFlight = true;
    try {
      const buffer = await this.ensureBuffer(context, this.ambientAssetUrl);
      if (
        buffer === null ||
        this.disposed ||
        generation !== this.playbackGeneration ||
        this.ambientSource !== null ||
        this.machine.state !== 'MENU_ATTRACT' ||
        !this.gestureGranted
      ) {
        return;
      }
      const bus = this.ensureBusGain(context);
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      source.connect(bus);
      source.start(context.currentTime);
      this.ambientSource = source;
    } catch {
      /* Dead context or decode failure — degrade to silence. */
      this.ambientSource = null;
    } finally {
      this.startInFlight = false;
    }
  }

  private async startCombatPlayback(): Promise<void> {
    if (
      this.disposed ||
      this.combatVoices.length > 0 ||
      this.ambientSource !== null ||
      this.startInFlight ||
      !this.gestureGranted ||
      this.machine.state !== 'WAVE_COMBAT'
    ) {
      return;
    }
    const context = this.ensureContext();
    if (context === null) return; // Safe no-op without an AudioContext.

    const generation = ++this.playbackGeneration;
    this.startInFlight = true;
    try {
      const specs = this.combatStems;
      const buffers = await Promise.all(
        specs.map((spec) => this.ensureBuffer(context, spec.assetUrl)),
      );
      if (
        this.disposed ||
        generation !== this.playbackGeneration ||
        this.combatVoices.length > 0 ||
        this.machine.state !== 'WAVE_COMBAT' ||
        !this.gestureGranted
      ) {
        return;
      }
      const bus = this.ensureBusGain(context);
      // Start order is stem order: Motif A ("Incoming Wave") first, then
      // Motif B and the progression bed, so Motif A introduces combat.
      for (let i = 0; i < specs.length; i += 1) {
        const spec = specs[i];
        const buffer = buffers[i];
        if (buffer === null || buffer === undefined) continue;
        const targetDb = layerTargetDb('ENGAGED', spec.layer) ?? 0;
        const gain = context.createGain();
        gain.gain.setValueAtTime(dbToGain(targetDb), context.currentTime);
        gain.connect(bus);
        const source = context.createBufferSource();
        source.buffer = buffer;
        source.loop = true;
        source.connect(gain);
        source.start(context.currentTime);
        this.combatVoices.push({
          assetUrl: spec.assetUrl,
          layer: spec.layer,
          targetDb,
          gain,
          source,
        });
      }
    } catch {
      /* Dead context or decode failure — degrade to silence. */
      this.stopCombatVoices();
    } finally {
      this.startInFlight = false;
    }
  }

  private stopAmbientVoice(): void {
    const source = this.ambientSource;
    this.ambientSource = null;
    if (source === null) return;
    try {
      source.stop(this.context?.currentTime ?? 0);
    } catch {
      /* Already stopped — safe no-op. */
    }
    try {
      const maybeDisconnect = (source as { disconnect?: () => void }).disconnect;
      if (typeof maybeDisconnect === 'function') maybeDisconnect.call(source);
    } catch {
      /* Ignore teardown errors from a dead context. */
    }
  }

  private stopCombatVoices(): void {
    const voices = this.combatVoices;
    this.combatVoices = [];
    for (const voice of voices) {
      try {
        voice.source.stop(this.context?.currentTime ?? 0);
      } catch {
        /* Already stopped — safe no-op. */
      }
      try {
        const maybeDisconnect = (voice.source as { disconnect?: () => void })
          .disconnect;
        if (typeof maybeDisconnect === 'function') {
          maybeDisconnect.call(voice.source);
        }
        const maybeGainDisconnect = (voice.gain as { disconnect?: () => void })
          .disconnect;
        if (typeof maybeGainDisconnect === 'function') {
          maybeGainDisconnect.call(voice.gain);
        }
      } catch {
        /* Ignore teardown errors from a dead context. */
      }
    }
  }

  private stopVoices(): void {
    // Invalidate any in-flight async start so it cannot resurrect a voice.
    this.playbackGeneration += 1;
    this.stopAmbientVoice();
    this.stopCombatVoices();
  }

  private applyGain(): void {
    if (this.busGain === null) return;
    try {
      const now =
        this.busGain.context?.currentTime ?? this.context?.currentTime ?? 0;
      const value = musicBusGain(
        this.volume,
        this.muted,
        this.getDuckOffsetDb(),
      );
      this.busGain.gain.cancelScheduledValues(now);
      this.busGain.gain.setValueAtTime(value, now);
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
  // Key SFX cues dispatched through the shared funnel duck the active player.
  setMusicSfxDuckHook(
    player === null ? null : (cue: string) => player.notifySfxCue(cue),
  );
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
