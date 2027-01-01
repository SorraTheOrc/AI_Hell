/**
 * Music playback facade (AH-0MVMH34700084SGM menu ambient slice;
 * AH-0MVMH3B84007LT7Q wave-combat slice; AH-0MVMH3H0D0083NQT boss and
 * low-health tension slice).
 *
 * Plays the baked ambient/combat/boss/tension stems as seamless
 * `AudioBufferSourceNode` loops through the **single shared** `AudioContext`
 * owned by the SFX playback provider (`src/audio/sfxPlayback.ts`, reached via
 * `effects.getAudioContext()`), mirroring the SFX delivery path:
 *
 * - **Autoplay / gesture guard (GDD §7.3, parent AC5):** nothing is fetched or
 *   played until {@link MusicPlayer.unlock} records a user gesture and resumes
 *   a suspended context. Before that every call degrades to a safe no-op.
 * - **Bar-boundary state changes:** starting, stopping and state transitions
 *   are driven through the {@link MusicStateMachine}, so state changes happen
 *   only on a bar boundary of the shared beat clock (`src/utils/beat.ts`),
 *   never mid-bar. Undocumented transitions are rejected by the machine.
 * - **Stem layering + layer targets:** each playback state runs its documented
 *   stem stack at the contract §4 layer targets via `mixing.ts`: ENGAGED
 *   (Motif A lead, Motif B arp, combat progression bass), ESCALATION (the
 *   combat stack plus the low-health tension sub-lead) and BOSS (the
 *   documented E-C-D-F-E boss progression, extended with the boss extension
 *   stem from phase 2 onwards).
 * - **Stinger cut-ins:** one-shot §5.3 stingers fire over the score without
 *   changing the underlying playback state; `boss-arrival` is the immediate
 *   cut-in, every other stinger quantises to the next 16th-note tick and is
 *   subject to the 2-second suppression window and priority order
 *   (`stingers.ts`).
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
  BOSS_EXTENSION_STEM_URL,
  BOSS_PROGRESSION_STEM_URL,
  COMBAT_MOTIF_A_STEM_URL,
  COMBAT_MOTIF_B_STEM_URL,
  COMBAT_PROGRESSION_STEM_URL,
  ESCALATION_TENSION_STEM_URL,
  MENU_AMBIENT_STEM_URL,
  VARIATION_STEMS,
  stingerStemEntry,
  stingerStemUrl,
} from './stemManifest';
import type { MusicStemId, StingerId } from './contract';
import {
  MUSIC_DUCK_DB,
  REDUCED_RANGE_HIGH_SHELF_HZ,
  RUN_END_DEATH_DUCK_MS,
  STINGER_GAIN_DB,
  advanceSfxDuck,
  applySfxCueDuck,
  clampLayerTargetDb,
  dbToGain,
  layerTargetDb,
  musicBusGain,
  reducedRangeHighShelfGainDb,
  type ActiveSfxDuck,
} from './mixing';
import {
  MusicStateMachine,
  PLAYBACK_CONTRACT_STATE,
  type MusicPlaybackState,
  type MusicTransitionEvent,
} from './musicStateMachine';
import {
  StingerScheduler,
  type ScheduledStinger,
} from './stingers';
import type { ArrangementBar, VariationSchedule } from './variationScheduler';
import { BAR_GRID_EPSILON_MS } from './variationInvariants';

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

/**
 * The extra ESCALATION (low-health tension) stem layered over the combat
 * stack: the §4 `Distorted Square Sub-Lead` / brass intensity stem.
 */
export const DEFAULT_ESCALATION_STEMS: readonly CombatStemSpec[] = [
  {
    assetUrl: ESCALATION_TENSION_STEM_URL,
    layer: 'subLead',
    label: 'Distorted Square Sub-Lead (low-health tension)',
  },
];

/**
 * The BOSS state stem stack: the documented boss progression (E–C–D–F–E)
 * as the bass bed, plus Combat Motif B underneath as the arp layer. Phase 2+
 * adds {@link DEFAULT_BOSS_EXTENSION_STEMS} on top.
 */
export const DEFAULT_BOSS_STEMS: readonly CombatStemSpec[] = [
  {
    assetUrl: BOSS_PROGRESSION_STEM_URL,
    layer: 'bass',
    label: 'FM Bass (E) — boss progression E-C-D-F-E',
  },
  {
    assetUrl: COMBAT_MOTIF_B_STEM_URL,
    layer: 'arp',
    label: 'Triangle Arp (16ths)',
  },
];

/** The extra boss extension stem layered from boss phase 2 onwards. */
export const DEFAULT_BOSS_EXTENSION_STEMS: readonly CombatStemSpec[] = [
  {
    assetUrl: BOSS_EXTENSION_STEM_URL,
    layer: 'brass',
    label: 'FM Brass (stabs) — boss extension E-F-G#-F-E-D-C-D',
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
  /** Extra ESCALATION (low-health tension) stems layered over combat. */
  readonly escalationStems?: readonly CombatStemSpec[];
  /** BOSS state stem stack (default: boss progression + Motif B). */
  readonly bossStems?: readonly CombatStemSpec[];
  /** Extra BOSS stems layered from phase 2 onwards (default: boss extension). */
  readonly bossExtensionStems?: readonly CombatStemSpec[];
  /** Initial boss phase (default 1). */
  readonly initialBossPhase?: number;
  /** Initial music volume 0–1 (default: persisted `musicVolume`). */
  readonly volume?: number;
  /** Initial music mute (default: persisted `musicMuted`). */
  readonly muted?: boolean;
  /**
   * Initial reduced-range state (default: persisted `reducedRange`, §8).
   * When `true` the music bus passes through a high-shelf filter that lowers
   * noise-percussion/shimmer high-frequency content.
   */
  readonly reducedRange?: boolean;
  /**
   * Seeded variation timeline applied bar-by-bar on the shared beat clock
   * (default: none). Its grid (`bpm`/`anchorMs`) must match the player's clock.
   */
  readonly variationSchedule?: VariationSchedule | null;
}

/** One variation bar applied at its bar-boundary time (applied timeline record). */
export interface AppliedVariationBar {
  /** Index of the bar in the adopted variation schedule. */
  readonly barIndex: number;
  /** Bar-boundary time (ms) on the shared beat clock the bar committed at. */
  readonly atMs: number;
  /** True while the bar was frozen by the 4-bar ENGAGED hold. */
  readonly held: boolean;
  /** True for a full-bar phrase rest (every layer silent for the bar). */
  readonly phraseRest: boolean;
  /**
   * Applied gain targets (dB) per audible layer, already clamped to the
   * committed mix state's §4 `levelDb` ceiling. A layer absent here is silent
   * for the bar (dropped, muted by a rest, or degraded for a missing stem).
   */
  readonly layerTargetsDb: Readonly<Partial<Record<MusicStemId, number>>>;
  /** Baked variation stems bound to the arp/perc voices (null when unbound). */
  readonly variationStemUrls: Readonly<{
    readonly percussion: string | null;
    readonly arpeggio: string | null;
  }>;
}

/**
 * Internal dB marker for a muted voice: `dbToGain(-Infinity)` is linear 0, so
 * a muted layer is genuinely silent rather than a 0 dB full-level pass.
 */
const MUTED_DB = Number.NEGATIVE_INFINITY;

/** Resolves a baked variation stem manifest id to its runtime asset URL. */
function variationStemUrlForId(stemId: string | null): string | null {
  if (stemId === null) return null;
  const entry = VARIATION_STEMS.find((stem) => stem.id === stemId);
  return entry?.assetUrl ?? null;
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
  /** Asset URL of the material currently bound to this voice. */
  assetUrl: string;
  readonly layer: MusicStemId;
  /** Applied gain target in dB (`-Infinity` while muted for a bar). */
  targetDb: number;
  readonly gain: GainNode;
  source: AudioBufferSourceNode;
  /** Variation stem URL bound to this voice, or null for the base material. */
  variationStemUrl: string | null;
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
  private readonly escalationStems: readonly CombatStemSpec[];
  private readonly bossStems: readonly CombatStemSpec[];
  private readonly bossExtensionStems: readonly CombatStemSpec[];
  private readonly stingerScheduler: StingerScheduler;

  private volume: number;
  private muted: boolean;
  private reducedRange: boolean;
  private deathDuckRemainingMs = 0;
  private gestureGranted = false;
  private context: AudioContext | null = null;
  private busGain: GainNode | null = null;
  private reducedRangeFilter: BiquadFilterNode | null = null;
  private ambientSource: AudioBufferSourceNode | null = null;
  private combatVoices: CombatVoice[] = [];
  private readonly bufferCache = new Map<string, AudioBuffer>();
  private readonly bufferPromises = new Map<string, Promise<AudioBuffer | null>>();
  private startInFlight = false;
  private playbackGeneration = 0;
  private activeDuck: ActiveSfxDuck | null = null;
  private bossPhase = 1;
  private needVoiceRefresh = false;
  private lastStinger: ScheduledStinger | null = null;
  private activeStinger: {
    readonly id: StingerId;
    readonly startsAtMs: number;
    readonly endsAtMs: number;
    source: AudioBufferSourceNode | null;
    gain: GainNode | null;
  } | null = null;
  private variationSchedule: VariationSchedule | null = null;
  private variationCursor = 0;
  private appliedVariationBars: AppliedVariationBar[] = [];
  private variationApplyInFlight = false;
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
    this.escalationStems = options.escalationStems ?? DEFAULT_ESCALATION_STEMS;
    this.bossStems = options.bossStems ?? DEFAULT_BOSS_STEMS;
    this.bossExtensionStems =
      options.bossExtensionStems ?? DEFAULT_BOSS_EXTENSION_STEMS;
    this.bossPhase = options.initialBossPhase ?? 1;
    this.stingerScheduler = new StingerScheduler(this.clock);
    this.volume = clamp01(options.volume ?? settings.musicVolume);
    this.muted = options.muted ?? settings.musicMuted;
    this.reducedRange = options.reducedRange ?? settings.reducedRange;
    if (options.variationSchedule !== undefined) {
      this.setVariationSchedule(options.variationSchedule);
    }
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

  /** Whether the §8 reduced-range high-shelf option is active. */
  isReducedRange(): boolean {
    return this.reducedRange;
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

  /** The current boss phase used to select the boss stem stack. */
  getBossPhase(): number {
    return this.bossPhase;
  }

  /** The most recently accepted stinger fire, or null. */
  getLastStinger(): ScheduledStinger | null {
    return this.lastStinger;
  }

  /** The currently-playing one-shot stinger, or null when none is active. */
  getActiveStinger(): StingerId | null {
    return this.activeStinger?.id ?? null;
  }

  /** Whether a one-shot stinger is currently playing over the score. */
  isStingerPlaying(): boolean {
    return this.activeStinger !== null;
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
    const sfxDuckDb = this.activeDuck?.duckDb ?? 0;
    if (this.deathDuckRemainingMs > 0) {
      return Math.min(sfxDuckDb, MUSIC_DUCK_DB.death);
    }
    return sfxDuckDb;
  }

  /**
   * Adopts a seeded variation timeline: each bar's arrangement is applied on
   * its `atMs` bar boundary of the shared beat clock (never mid-bar), clamped
   * to the committed mix state's §4 `levelDb` ceiling. Bars that already
   * elapsed when the schedule is adopted are skipped, so a decision can never
   * be applied mid-bar. The schedule's grid (`bpm`/`anchorMs`) must match this
   * player's beat clock. Pass `null` to detach the timeline (keeps the applied
   * history).
   */
  setVariationSchedule(schedule: VariationSchedule | null): void {
    if (this.disposed) return;
    this.variationSchedule = schedule;
    this.variationCursor = 0;
    this.appliedVariationBars = [];
    if (schedule === null) return;
    const now = this.clock.now();
    const bars = schedule.bars;
    while (
      this.variationCursor < bars.length &&
      bars[this.variationCursor].atMs < now - BAR_GRID_EPSILON_MS
    ) {
      this.variationCursor += 1;
    }
  }

  /** The adopted variation timeline, or null when none is set. */
  getVariationSchedule(): VariationSchedule | null {
    return this.variationSchedule;
  }

  /** Variation bars applied so far, in bar order (the applied timeline). */
  getAppliedVariationBars(): readonly AppliedVariationBar[] {
    return this.appliedVariationBars.slice();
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
    this.stingerScheduler.setClock(clock);
    // The adopting combat scene advances this shared clock through its own
    // shared beat step; the music facade must never advance it a second time.
    this.advanceClock = false;
  }

  /**
   * Gives the player its own self-advancing beat clock after it has been
   * detached from a combat scene's shared beat clock (e.g. handed off to
   * `GameOverScene` for the run-end RESOLVE bed and stinger). The original
   * clock phase is preserved, and the scene's clock is no longer mutated by
   * the detached player; each `update(dtMs)` advances the new clock itself.
   */
  detachFromSceneClock(): void {
    const previous = this.clock;
    const standalone = createBeatClock({
      bpm: previous.bpm,
      anchorMs: previous.anchorMs,
    });
    const elapsed = previous.now();
    if (elapsed > 0) standalone.advance(elapsed);
    this.clock = standalone;
    this.machine.setClock(standalone);
    this.stingerScheduler.setClock(standalone);
    this.advanceClock = true;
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
      this.machine.state !== 'SILENT'
    ) {
      void this.startVoicesForState();
    }
    return resumed;
  }

  /**
   * Requests a playback state. The state machine queues the change to the next
   * bar boundary of the shared beat clock. Returns false when the transition
   * is not documented in the §5.2 matrix (the request is ignored).
   */
  requestState(state: MusicPlaybackState): boolean {
    if (this.disposed) return false;
    return this.machine.request(state);
  }

  /**
   * Sets the current boss phase (drives which boss stem stack plays: the
   * documented E-C-D-F-E progression, extended with the boss extension stem
   * from phase 2 onwards). Re-layers the BOSS voices on the next update when
   * the phase changes while BOSS is committed.
   */
  setBossPhase(phase: number): void {
    if (this.disposed) return;
    const next = Number.isFinite(phase) ? Math.max(1, Math.floor(phase)) : 1;
    if (next === this.bossPhase) return;
    this.bossPhase = next;
    if (this.machine.state === 'BOSS') this.needVoiceRefresh = true;
  }

  /**
   * Fires a §5.3 stinger one-shot over the score. Returns the scheduled fire,
   * or null when suppressed (2-second stacking window or a lower-priority
   * coincident trigger). Never changes the underlying playback state.
   *
   * `options.bypassSuppression` is used only by terminal run-end cues
   * (victory/defeat) so a preceding phase-shift or last-life stinger cannot
   * swallow the run-end cue.
   */
  playStinger(
    id: StingerId,
    options: { bypassSuppression?: boolean } = {},
  ): ScheduledStinger | null {
    if (this.disposed) return null;
    const now = this.clock.now();
    const scheduled = this.stingerScheduler.request(id, now, options);
    if (scheduled === null) return null;
    this.lastStinger = scheduled;
    if (scheduled.atMs <= now + 1e-6) {
      // Immediate cut-in: consume the scheduler's pending fire now so the
      // next update cannot start it a second time.
      const due = this.stingerScheduler.update(now);
      if (due !== null) this.beginStingerVoice(due);
    }
    return scheduled;
  }

  /**
   * Notes the start of an in-flight ≥ 500 ms advance cue so a stinger that
   * would mask it is delayed to the next beat (§5.3 advance cues win).
   */
  noteAdvanceCue(durationMs: number): void {
    if (this.disposed) return;
    this.stingerScheduler.noteAdvanceCue(this.clock.now(), durationMs);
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
    if (this.deathDuckRemainingMs > 0 && Number.isFinite(dtMs) && dtMs > 0) {
      this.deathDuckRemainingMs = Math.max(0, this.deathDuckRemainingMs - dtMs);
      this.applyGain();
    }
    if (this.activeDuck !== null && Number.isFinite(dtMs) && dtMs > 0) {
      const next = advanceSfxDuck(this.activeDuck, dtMs);
      if (next !== this.activeDuck) {
        this.activeDuck = next;
        this.applyGain();
      }
    }
    const transition = this.machine.update();
    // Stingers run independently of the state machine: expire the finished
    // one-shot and start any quantised stinger whose tick has arrived.
    this.flushStingers();
    if (transition !== null) {
      // A state change swaps the voice stack at the bar boundary.
      this.stopVoices();
      if (this.machine.state !== 'SILENT' && this.gestureGranted) {
        await this.startVoicesForState();
      }
    } else if (this.needVoiceRefresh) {
      this.needVoiceRefresh = false;
      if (this.machine.state !== 'SILENT' && this.gestureGranted) {
        await this.refreshVoicesForState();
      }
    }
    // Variation decisions commit on the same bar boundaries, after any state
    // change has swapped the voice stack.
    await this.applyDueVariation();
    return transition;
  }

  /**
   * Resets the player to its initial state: `SILENT`, no pending transition,
   * no voices, no active stinger and boss phase 1.
   */
  reset(): void {
    this.machine.reset();
    this.deathDuckRemainingMs = 0;
    this.stopVoices();
    this.stopActiveStingerVoice();
    this.activeStinger = null;
    this.lastStinger = null;
    this.stingerScheduler.reset();
    this.bossPhase = 1;
    this.needVoiceRefresh = false;
    this.variationSchedule = null;
    this.variationCursor = 0;
    this.appliedVariationBars = [];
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

  /**
   * Enables/disables the §8 reduced-range high-shelf filter on the music
   * bus. The bus routes through a high-shelf (2.5 kHz, −12 dB) when on and
   * straight to the destination when off; downstream of the independent music
   * volume/mute gain, so it never touches SFX.
   */
  setReducedRange(enabled: boolean): void {
    const next = enabled === true;
    if (next === this.reducedRange) return;
    this.reducedRange = next;
    this.applyReducedRangeRouting();
  }

  /**
   * §4 rule 4 death duck: ducks the music bus to −18 dB for the death
   * sequence hold (default 500 ms), then restores automatically. Used by the
   * run-end defeat path before the RESOLVE ambient bed fades in.
   */
  applyDeathDuck(holdMs: number = RUN_END_DEATH_DUCK_MS): void {
    const hold = Number.isFinite(holdMs) && holdMs > 0 ? holdMs : RUN_END_DEATH_DUCK_MS;
    this.deathDuckRemainingMs = Math.max(this.deathDuckRemainingMs, hold);
    this.applyGain();
  }

  /** Applies the persisted music volume/mute/reduced-range settings. */
  applyPersistedSettings(): void {
    const settings = loadSettings();
    this.setVolume(settings.musicVolume);
    this.setMuted(settings.musicMuted);
    this.setReducedRange(settings.reducedRange);
  }

  /** Releases voices/gains and forgets the context. Safe to call twice. */
  dispose(): void {
    this.disposed = true;
    this.stopVoices();
    this.stopActiveStingerVoice();
    this.activeStinger = null;
    this.lastStinger = null;
    this.stingerScheduler.reset();
    this.bufferCache.clear();
    this.bufferPromises.clear();
    this.activeDuck = null;
    this.deathDuckRemainingMs = 0;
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
    this.disconnectReducedRangeFilter();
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
    this.busGain = gain;
    this.routeBusGain(context, gain);
    return gain;
  }

  /** Routes the music bus directly or through the §8 reduced-range shelf. */
  private routeBusGain(context: AudioContext, gain: GainNode): void {
    try {
      const maybeDisconnect = (gain as { disconnect?: () => void }).disconnect;
      if (typeof maybeDisconnect === 'function') maybeDisconnect.call(gain);
    } catch {
      /* Dead context — fall through to a best-effort connect. */
    }
    if (this.reducedRange) {
      const filter = this.ensureReducedRangeFilter(context);
      if (filter !== null) {
        try {
          gain.connect(filter);
          return;
        } catch {
          /* Fall back to a direct connection when the filter cannot wire. */
        }
      }
    }
    gain.connect(context.destination);
  }

  private ensureReducedRangeFilter(context: AudioContext): BiquadFilterNode | null {
    if (this.reducedRangeFilter !== null) return this.reducedRangeFilter;
    if (typeof context.createBiquadFilter !== 'function') return null;
    try {
      const filter = context.createBiquadFilter();
      filter.type = 'highshelf';
      filter.frequency.setValueAtTime(
        REDUCED_RANGE_HIGH_SHELF_HZ,
        context.currentTime,
      );
      if (filter.gain !== undefined) {
        filter.gain.setValueAtTime(
          reducedRangeHighShelfGainDb(true),
          context.currentTime,
        );
      }
      filter.connect(context.destination);
      this.reducedRangeFilter = filter;
      return filter;
    } catch {
      return null;
    }
  }

  private disconnectReducedRangeFilter(): void {
    const filter = this.reducedRangeFilter;
    this.reducedRangeFilter = null;
    if (filter === null) return;
    try {
      const maybeDisconnect = (filter as { disconnect?: () => void }).disconnect;
      if (typeof maybeDisconnect === 'function') maybeDisconnect.call(filter);
    } catch {
      /* Ignore teardown errors from a dead context. */
    }
  }

  /** Rewires the existing music bus when the reduced-range toggle changes. */
  private applyReducedRangeRouting(): void {
    if (this.busGain === null || this.context === null) return;
    if (!this.reducedRange) this.disconnectReducedRangeFilter();
    this.routeBusGain(this.context, this.busGain);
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

  private stateStemSpecs(
    state: MusicPlaybackState,
  ): readonly CombatStemSpec[] | null {
    if (state === 'WAVE_COMBAT') return this.combatStems;
    if (state === 'ESCALATION') {
      return [...this.combatStems, ...this.escalationStems];
    }
    if (state === 'BOSS') {
      return this.bossPhase >= 2
        ? [...this.bossStems, ...this.bossExtensionStems]
        : this.bossStems;
    }
    return null;
  }

  private isAmbientState(state: MusicPlaybackState): boolean {
    return state === 'MENU_ATTRACT' || state === 'RESOLVE';
  }

  private async startVoicesForState(): Promise<void> {
    const state = this.machine.state;
    if (this.isAmbientState(state)) return this.startAmbientPlayback();
    if (this.stateStemSpecs(state) !== null) {
      return this.startCombatPlayback(state);
    }
  }

  private async refreshVoicesForState(): Promise<void> {
    if (this.disposed) return;
    this.stopVoices();
    if (this.machine.state !== 'SILENT' && this.gestureGranted) {
      await this.startVoicesForState();
    }
  }

  private async startAmbientPlayback(): Promise<void> {
    if (
      this.disposed ||
      this.ambientSource !== null ||
      this.combatVoices.length > 0 ||
      this.startInFlight ||
      !this.gestureGranted ||
      !this.isAmbientState(this.machine.state)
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
        !this.isAmbientState(this.machine.state) ||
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

  private async startCombatPlayback(state: MusicPlaybackState): Promise<void> {
    const specs = this.stateStemSpecs(state);
    if (specs === null) return;
    if (
      this.disposed ||
      this.combatVoices.length > 0 ||
      this.ambientSource !== null ||
      this.startInFlight ||
      !this.gestureGranted ||
      this.machine.state !== state
    ) {
      return;
    }
    const context = this.ensureContext();
    if (context === null) return; // Safe no-op without an AudioContext.

    const generation = ++this.playbackGeneration;
    this.startInFlight = true;
    try {
      const buffers = await Promise.all(
        specs.map((spec) => this.ensureBuffer(context, spec.assetUrl)),
      );
      if (
        this.disposed ||
        generation !== this.playbackGeneration ||
        this.combatVoices.length > 0 ||
        this.machine.state !== state ||
        !this.gestureGranted
      ) {
        return;
      }
      const bus = this.ensureBusGain(context);
      const mixState = PLAYBACK_CONTRACT_STATE[state];
      // Start order is stem order: for ENGAGED, Motif A ("Incoming Wave")
      // first, then Motif B and the progression bed, so Motif A introduces
      // combat; every other state follows its documented stack order.
      for (let i = 0; i < specs.length; i += 1) {
        const spec = specs[i];
        const buffer = buffers[i];
        if (buffer === null || buffer === undefined) continue;
        const targetDb = layerTargetDb(mixState, spec.layer) ?? 0;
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
          variationStemUrl: null,
        });
      }
    } catch {
      /* Dead context or decode failure — degrade to silence. */
      this.stopCombatVoices();
    } finally {
      this.startInFlight = false;
    }
  }

  // ── Variation application (bar-boundary decision commits) ─────────

  /**
   * Applies every variation bar whose bar-boundary time has arrived, in bar
   * order, at the first update at or after its boundary. Bars consumed before
   * the user gesture are discarded without touching the audio graph.
   */
  private async applyDueVariation(): Promise<void> {
    const schedule = this.variationSchedule;
    if (
      schedule === null ||
      this.disposed ||
      this.variationApplyInFlight
    ) {
      return;
    }
    const bars = schedule.bars;
    if (this.variationCursor >= bars.length) return;
    this.variationApplyInFlight = true;
    try {
      const now = this.clock.now();
      while (this.variationCursor < bars.length && !this.disposed) {
        const bar = bars[this.variationCursor];
        if (bar.atMs > now + BAR_GRID_EPSILON_MS) break;
        this.variationCursor += 1;
        // Autoplay gesture guard: nothing loads or plays before a gesture.
        if (!this.gestureGranted || this.machine.state === 'SILENT') continue;
        const applied = await this.applyArrangementBar(bar);
        if (this.disposed) return;
        this.appliedVariationBars.push(applied);
      }
    } finally {
      this.variationApplyInFlight = false;
    }
  }

  /**
   * Applies one bar's arrangement to the live voice stack: binds the bar's
   * variation material (percussion density / arpeggio note-rate stems), then
   * retargets every voice to the bar's gain target clamped to the committed
   * mix state's §4 `levelDb` ceiling. Dropped layers, phrase rests and missing
   * baked stems degrade to silence (linear gain 0).
   */
  private async applyArrangementBar(
    bar: ArrangementBar,
  ): Promise<AppliedVariationBar> {
    const mixState = PLAYBACK_CONTRACT_STATE[this.machine.state];
    const rest = bar.phraseRest;
    const silenced = new Set<MusicStemId>();

    // 1. Bind the bar's baked variation material (non-rest bars only).
    if (!rest) {
      if (
        bar.arpeggioTier !== null &&
        bar.layerTargetsDb.arp !== undefined &&
        layerTargetDb(mixState, 'arp') !== null
      ) {
        const arpVoice = this.combatVoices.find(
          (voice) => voice.layer === 'arp',
        );
        const url = variationStemUrlForId(bar.variationStemIds.arpeggio);
        if (arpVoice !== undefined && url !== null) {
          if (!(await this.bindVoiceVariationStem(arpVoice, url))) {
            // A missing baked stem degrades that layer to silence.
            silenced.add('arp');
          }
        }
      }
      if (
        bar.percussionTier !== null &&
        bar.layerTargetsDb.perc !== undefined &&
        layerTargetDb(mixState, 'perc') !== null
      ) {
        const url = variationStemUrlForId(bar.variationStemIds.percussion);
        if (url !== null && !(await this.ensureVariationPercVoice(url))) {
          silenced.add('perc');
        }
      }
    }

    // 2. Retarget every voice to the bar's arrangement, ceiling-clamped.
    const layerTargetsDb: Partial<Record<MusicStemId, number>> = {};
    for (const voice of this.combatVoices) {
      const requested = bar.layerTargetsDb[voice.layer];
      const applied =
        rest || silenced.has(voice.layer) || requested === undefined
          ? null
          : clampLayerTargetDb(mixState, voice.layer, requested);
      if (applied === null) {
        voice.targetDb = MUTED_DB;
        this.setVoiceGain(voice, MUTED_DB);
        continue;
      }
      voice.targetDb = applied;
      this.setVoiceGain(voice, applied);
      layerTargetsDb[voice.layer] = applied;
    }

    // 3. Report the variation stems currently bound to the arp/perc voices.
    const arpVoice = this.combatVoices.find((v) => v.layer === 'arp');
    const percVoice = this.combatVoices.find((v) => v.layer === 'perc');
    return {
      barIndex: bar.barIndex,
      atMs: bar.atMs,
      held: bar.held,
      phraseRest: rest,
      layerTargetsDb,
      variationStemUrls: {
        arpeggio: arpVoice?.variationStemUrl ?? null,
        percussion: percVoice?.variationStemUrl ?? null,
      },
    };
  }

  /**
   * Rebinds an existing combat voice to a baked variation stem at a bar
   * boundary (swap the looping source, keep the voice's gain node). Returns
   * false when the stem is missing (loader returned null) or the voice was
   * torn down, so the caller can degrade that layer to silence.
   */
  private async bindVoiceVariationStem(
    voice: CombatVoice,
    stemUrl: string,
  ): Promise<boolean> {
    if (voice.variationStemUrl === stemUrl) return true;
    const context = this.ensureContext();
    if (context === null) return false;
    const buffer = await this.ensureBuffer(context, stemUrl);
    if (
      buffer === null ||
      this.disposed ||
      !this.combatVoices.includes(voice)
    ) {
      return false;
    }
    try {
      voice.source.stop(context.currentTime);
    } catch {
      /* Already stopped — safe no-op. */
    }
    try {
      const maybeDisconnect = (voice.source as { disconnect?: () => void })
        .disconnect;
      if (typeof maybeDisconnect === 'function') {
        maybeDisconnect.call(voice.source);
      }
    } catch {
      /* Ignore teardown errors from a dead context. */
    }
    try {
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      source.connect(voice.gain);
      source.start(context.currentTime);
      voice.source = source;
      voice.assetUrl = stemUrl;
      voice.variationStemUrl = stemUrl;
      return true;
    } catch {
      /* Dead context — degrade the layer to silence. */
      return false;
    }
  }

  /**
   * Ensures the percussion density variation voice exists and is bound to the
   * tier's baked stem. Returns false when the stem is missing or the context
   * cannot start it (the layer stays silent, never stalling or throwing).
   */
  private async ensureVariationPercVoice(
    stemUrl: string,
  ): Promise<boolean> {
    const existing = this.combatVoices.find((v) => v.layer === 'perc');
    if (existing !== undefined) {
      return this.bindVoiceVariationStem(existing, stemUrl);
    }
    const context = this.ensureContext();
    if (context === null) return false;
    const buffer = await this.ensureBuffer(context, stemUrl);
    if (buffer === null || this.disposed) return false;
    try {
      const bus = this.ensureBusGain(context);
      const gain = context.createGain();
      gain.gain.setValueAtTime(0, context.currentTime);
      gain.connect(bus);
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      source.connect(gain);
      source.start(context.currentTime);
      this.combatVoices.push({
        assetUrl: stemUrl,
        layer: 'perc',
        targetDb: MUTED_DB,
        gain,
        source,
        variationStemUrl: stemUrl,
      });
      return true;
    } catch {
      /* Dead context — degrade the layer to silence. */
      return false;
    }
  }

  /** Writes one voice's applied gain target (dB) to its gain node. */
  private setVoiceGain(voice: CombatVoice, targetDb: number): void {
    const context = this.context;
    if (context === null) return;
    try {
      const now = context.currentTime;
      voice.gain.gain.cancelScheduledValues(now);
      voice.gain.gain.setValueAtTime(dbToGain(targetDb), now);
    } catch {
      /* Dead context — no-op. */
    }
  }

  // ── Stinger one-shots (§5.3) ──────────────────────────────────────

  private flushStingers(): void {
    const now = this.clock.now();
    if (
      this.activeStinger !== null &&
      now + 1e-6 >= this.activeStinger.endsAtMs
    ) {
      this.stopActiveStingerVoice();
      this.activeStinger = null;
    }
    const due = this.stingerScheduler.update(now);
    if (due !== null) this.beginStingerVoice(due);
  }

  private beginStingerVoice(scheduled: ScheduledStinger): void {
    this.stopActiveStingerVoice();
    const durationMs =
      (stingerStemEntry(scheduled.id)?.durationSeconds ?? 0) * 1000;
    this.activeStinger = {
      id: scheduled.id,
      startsAtMs: scheduled.atMs,
      endsAtMs: scheduled.atMs + durationMs,
      source: null,
      gain: null,
    };
    if (this.gestureGranted) void this.startStingerVoice(scheduled);
  }

  private async startStingerVoice(scheduled: ScheduledStinger): Promise<void> {
    const url = stingerStemUrl(scheduled.id);
    if (url === null) return;
    const context = this.ensureContext();
    if (context === null || !this.gestureGranted) return;
    try {
      const buffer = await this.ensureBuffer(context, url);
      if (buffer === null || this.disposed) return;
      const active = this.activeStinger;
      if (
        active === null ||
        active.id !== scheduled.id ||
        active.startsAtMs !== scheduled.atMs
      ) {
        return;
      }
      const bus = this.ensureBusGain(context);
      // §8 no sudden level spikes: every stinger passes through the shared
      // −3 dB headroom trim so it never overpowers the mix by more than 6 dB.
      const gain = context.createGain();
      gain.gain.setValueAtTime(dbToGain(STINGER_GAIN_DB), context.currentTime);
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.loop = false;
      source.connect(gain);
      gain.connect(bus);
      source.start(context.currentTime);
      active.source = source;
      active.gain = gain;
    } catch {
      /* Dead context or decode failure — degrade to silence. */
    }
  }

  private stopActiveStingerVoice(): void {
    const source = this.activeStinger?.source ?? null;
    const gain = this.activeStinger?.gain ?? null;
    if (source === null) return;
    try {
      source.stop(this.context?.currentTime ?? 0);
    } catch {
      /* Already stopped — safe no-op. */
    }
    for (const node of [source, gain]) {
      if (node === null) continue;
      try {
        const maybeDisconnect = (node as { disconnect?: () => void }).disconnect;
        if (typeof maybeDisconnect === 'function') maybeDisconnect.call(node);
      } catch {
        /* Ignore teardown errors from a dead context. */
      }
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
  activeMusicPlayer?.setReducedRange(settings.reducedRange);
}

/** Sets the active player's music volume (clamped) without touching SFX. */
export function setMusicVolume(value: number): void {
  activeMusicPlayer?.setVolume(value);
}

/** Mutes/unmutes the active player without touching SFX. */
export function setMusicMuted(muted: boolean): void {
  activeMusicPlayer?.setMuted(muted);
}

/** Toggles the §8 reduced-range high-shelf filter on the active player. */
export function setMusicReducedRange(enabled: boolean): void {
  activeMusicPlayer?.setReducedRange(enabled);
}
