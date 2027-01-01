/**
 * Music mixing layer (AH-0MVMH3B84007LT7Q; parent AH-0MVKXT7O70061FXU).
 *
 * The pure, deterministic half of dynamic mixing (Audio Design Chapter §4
 * Dynamic Mixing Rules, §5.2 Transition Matrix, §6.3 Parameter Mapping Table):
 *
 * - **Per-layer volume targets** are read straight from the typed contract's
 *   mix-state table (`MUSIC_STATES.stems[].levelDb`) so the runtime gain of
 *   each combat layer can never drift from §4.
 * - **Ducking** maps the chapter's mix rules onto a music-bus gain offset:
 *   choice/pause −12 dB, death −18 dB, and a telegraph duck of −6 dB under
 *   key SFX cues (rule 6: music stays at least 6 dB below any in-flight
 *   advance cue).
 * - **Priority tiers** for SFX cues make ducking deterministic when cues
 *   overlap: `critical` beats `telegraph`, and a lower-priority cue never
 *   shortens or weakens an active higher-priority duck.
 *
 * Everything here is pure data/functions (no `AudioContext`, no timing), so
 * it is unit-testable headlessly and shared by the playback facade and the
 * scene driver.
 */

import { MUSIC_STATES, type MusicStateName, type MusicStemId } from './contract';

/** Converts a dB offset to a linear gain multiplier (`10^(dB / 20)`). */
export function dbToGain(db: number): number {
  if (!Number.isFinite(db)) return 0;
  return 10 ** (db / 20);
}

/** Converts a linear gain to dB (`20 * log10(gain)`); non-positive → -Infinity. */
export function gainToDb(gain: number): number {
  if (!(gain > 0) || !Number.isFinite(gain)) return -Infinity;
  return 20 * Math.log10(gain);
}

/**
 * Per-layer volume target in dB for a mix state, straight from the chapter
 * §4 table via the typed contract. Returns `null` when that stem is silent
 * in the state (or the state/stem is unknown).
 */
export function layerTargetDb(
  state: MusicStateName,
  stem: MusicStemId,
): number | null {
  const mixState = MUSIC_STATES.find((entry) => entry.name === state);
  if (mixState === undefined) return null;
  const layer = mixState.stems.find((entry) => entry.stem === stem);
  return layer?.levelDb ?? null;
}

/**
 * Clamps a variation gain target (dB) to a mix state's §4 `levelDb` ceiling.
 * Returns `null` when the state/stem has no legal ceiling (silent layer).
 * Trims only ever go down: a target at or below the ceiling passes through,
 * one above it (or non-finite) falls back to the ceiling.
 */
export function clampLayerTargetDb(
  state: MusicStateName,
  stem: MusicStemId,
  targetDb: number,
): number | null {
  const ceiling = layerTargetDb(state, stem);
  if (ceiling === null) return null;
  if (!Number.isFinite(targetDb)) return ceiling;
  return Math.min(targetDb, ceiling);
}

/**
 * Linear gain for one combat layer in a mix state, scaled by the independent
 * music volume (`0–1`). A silent layer (`null`) yields 0.
 */
export function layerGain(
  state: MusicStateName,
  stem: MusicStemId,
  musicVolume: number,
): number {
  const db = layerTargetDb(state, stem);
  if (db === null) return 0;
  return dbToGain(db) * musicVolume;
}

/** Which baked combat stem drives which §4 layer (and therefore which dB target). */
export interface CombatStemLayer {
  /** Runtime asset URL of the baked combat stem. */
  readonly assetUrl: string;
  /** §4 layer the stem represents (its `levelDb` is the stem's target). */
  readonly layer: MusicStemId;
  /** Human-readable layer label from the chapter table. */
  readonly label: string;
}

/** Music-bus duck offsets from §4 Mixing Rules / §6.3 `MusicDuck`. */
export const MUSIC_DUCK_DB = {
  /** §4 rule 6 — music stays at least 6 dB below an in-flight advance cue. */
  telegraph: -6,
  /** §4 rules 3 & 5 — choice overlay and pause/blur duck. */
  choice: -12,
  pause: -12,
  /** §4 rule 4 — death duck. */
  death: -18,
  /** No duck. */
  none: 0,
} as const;

/** Which mix rules come from the chapter; exported for docs/tests traceability. */
export type MusicDuckReason = keyof typeof MUSIC_DUCK_DB;

/** The SFX priority tiers that drive ducking. */
export type SfxDuckTier = 'critical' | 'telegraph' | 'routine';

/** A priority tier's duck behaviour. */
export interface SfxDuckTierSpec {
  /** Higher wins when cues overlap (priority ordering). */
  readonly priority: number;
  /** Music-bus duck offset in dB (0 = no duck). */
  readonly duckDb: number;
  /** How long the duck holds, in game-time milliseconds. */
  readonly holdMs: number;
}

/**
 * Priority tiers for key SFX cues. `critical` covers the loud, gameplay-
 * critical cues (countdown ticks, boss arrival/phase, victory/defeat and
 * player death); `telegraph` covers the ≥ 500 ms advance cues (GDD §7.3)
 * where §4 rule 6 requires music to sit at least 6 dB below the cue;
 * `routine` fire/impact/mineral cues do not duck the music.
 */
export const SFX_DUCK_TIERS: Readonly<Record<SfxDuckTier, SfxDuckTierSpec>> = {
  critical: { priority: 3, duckDb: MUSIC_DUCK_DB.choice, holdMs: 1500 },
  telegraph: { priority: 2, duckDb: MUSIC_DUCK_DB.telegraph, holdMs: 600 },
  routine: { priority: 1, duckDb: 0, holdMs: 0 },
};

/**
 * Cue → tier map for the key SFX cues. Any cue not listed is `routine`
 * (plays over the music without ducking it).
 */
export const SFX_CUE_DUCK_TIERS: Readonly<Record<string, SfxDuckTier>> = {
  // Critical foreground cues.
  playCountdownTickSound: 'critical',
  playBossSpawnSound: 'critical',
  playBossPhaseTransitionSound: 'critical',
  playBossPhaseCue: 'critical',
  playBossDestructionSound: 'critical',
  playVictoryFanfareSound: 'critical',
  playDefeatStingSound: 'critical',
  playPlayerDestructionSound: 'critical',
  // ≥ 500 ms advance/telegraph cues (GDD §7.3).
  playTankAdvanceCue: 'telegraph',
  playPhaserAdvanceCue: 'telegraph',
  playScoutAdvanceCue: 'telegraph',
};

/** Resolves a cue's priority tier (defaults to `routine`). */
export function tierForSfxCue(cue: string): SfxDuckTier {
  return SFX_CUE_DUCK_TIERS[cue] ?? 'routine';
}

/** An active SFX-driven duck on the music bus. */
export interface ActiveSfxDuck {
  readonly tier: SfxDuckTier;
  readonly priority: number;
  readonly duckDb: number;
  /** Remaining hold in game-time milliseconds. */
  readonly remainingMs: number;
}

/**
 * Applies an incoming SFX cue to the current duck state, returning the new
 * state (or `null` when nothing is ducked). Priority tiers win: a cue whose
 * tier priority is lower than the active duck's priority is ignored; a higher
 * (or equal) tier replaces/refreshes the hold.
 */
export function applySfxCueDuck(
  active: ActiveSfxDuck | null,
  cue: string,
): ActiveSfxDuck | null {
  const tier = tierForSfxCue(cue);
  const spec = SFX_DUCK_TIERS[tier];
  if (spec.duckDb === 0 || spec.holdMs <= 0) return active;
  if (active !== null && spec.priority < active.priority) return active;
  return {
    tier,
    priority: spec.priority,
    duckDb: spec.duckDb,
    remainingMs: spec.holdMs,
  };
}

/**
 * Advances an active SFX duck by `dtMs` of game time. Expired ducks return
 * `null` so the bus restores to full level.
 */
export function advanceSfxDuck(
  active: ActiveSfxDuck | null,
  dtMs: number,
): ActiveSfxDuck | null {
  if (active === null) return null;
  if (!Number.isFinite(dtMs) || dtMs <= 0) return active;
  const remainingMs = active.remainingMs - dtMs;
  if (remainingMs <= 0) return null;
  return { ...active, remainingMs };
}

/** §8 no-sudden-level-spikes trim applied to every one-shot stinger voice. */
export const STINGER_GAIN_DB = -3;

/** §8 reduced-range option: high-shelf corner frequency on the music bus. */
export const REDUCED_RANGE_HIGH_SHELF_HZ = 2500;

/** §8 reduced-range option: high-shelf attenuation (lowers harsh highs). */
export const REDUCED_RANGE_HIGH_SHELF_DB = -12;

/** §8 reduced-range option: filter gain when the toggle is on, 0 dB off. */
export function reducedRangeHighShelfGainDb(enabled: boolean): number {
  return enabled ? REDUCED_RANGE_HIGH_SHELF_DB : 0;
}

/**
 * §4 rule 4 death duck: the run-end defeat path ducks the music bus to −18 dB
 * over the death sequence before the RESOLVE ambient bed fades in.
 */
export const RUN_END_DEATH_DUCK_MS = 500;

/**
 * Effective music-bus gain: the independent music volume (0–1) times the
 * active duck offset (dB). Muted always wins (0).
 */
export function musicBusGain(
  volume: number,
  muted: boolean,
  duckDb: number,
): number {
  if (muted) return 0;
  if (!Number.isFinite(volume) || volume <= 0) return 0;
  return Math.min(1, volume) * dbToGain(duckDb);
}
