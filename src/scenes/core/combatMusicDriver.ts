/**
 * Shared combat-music driver (AH-0MVMH3B84007LT7Q AC4;
 * AH-0MVMH3H0D0083NQT AC1–AC5).
 *
 * One implementation drives the combat/boss/low-health music state for the
 * game and every gym: `CombatCoreScene` owns one driver bound to its **shared
 * beat clock**, and the scene seams call the same core hooks
 * (`notifyWaveStartForMusic`, `notifyBossSpawnForMusic`,
 * `notifyBossPhaseShiftForMusic`, `notifyPlayerLivesForMusic`). The driver:
 *
 * - adopts the active session player when one exists (the menu's unlocked
 *   ambient player, retargeted to the scene beat clock) so wave start is a
 *   genuine AMBIENT → WAVE_COMBAT bar-boundary transition, otherwise creates
 *   a player bound to the shared clock (`advanceClock: false` — the scene's
 *   shared beat clock is the single clock);
 * - requests `WAVE_COMBAT` on wave start, `BOSS` on boss spawn (with the
 *   immediate `boss-arrival` cut-in stinger) and `ESCALATION` when the
 *   player's lives cross into low health (with the `last-life` stinger),
 *   returning to the underlying state when health is restored;
 * - fires the `boss-phase-shift` stinger on boss phase transitions;
 * - resolves the run end (`onRunEnd`): requests RESOLVE at the next bar
 *   boundary, fires the terminal victory/defeat stinger (bypassing the 2 s
 *   stacking window so a preceding tension/phase stinger cannot swallow it)
 *   and applies the death duck on defeat;
 * - advances the player's deterministic duck timers, bar-boundary checks and
 *   stinger scheduling from the shared scene tick, without advancing the
 *   beat clock twice;
 * - **owns the variation scheduling** (AH-0MY90LTJU0041AMM): it turns the
 *   published live sample into per-bar scheduler inputs and builds the seeded
 *   arrangement timeline the player applies at bar boundaries, so neither
 *   `PlayScene` nor a gym derives, schedules or schedules-again any variation —
 *   parity is structural (see `resetVariation`/`getVariationTimeline`);
 * - registers the player as the active music player so key SFX cues and live
 *   music volume/mute routing reach it, and disposes it on scene teardown.
 *   On a run that hands off to `GameOverScene` the driver can detach the
 *   player without disposing it so the RESOLVE bed and run-end stinger
 *   continue on the result screen (`detachPlayer`).
 *
 * This module contains no per-scene copy of the logic, so gym-game parity is
 * structural rather than asserted by convention.
 */

import { MusicPlayer } from '../../audio/music/musicPlayer';
import { getActiveMusicPlayer, setActiveMusicPlayer } from '../../audio/music/musicPlayer';
import {
  PLAYBACK_CONTRACT_STATE,
  barPeriodMs,
} from '../../audio/music/musicStateMachine';
import {
  buildVariationSchedule,
  type VariationBarInput,
  type VariationSchedule,
  type VariationScheduleInput,
} from '../../audio/music/variationScheduler';
import type { BeatClock } from '../../utils/beat';
import type { CombatMusicLiveSample } from './musicParameters';

/** Lives count at or below which the low-health tension state is active (§4). */
export const LOW_HEALTH_LIVES_THRESHOLD = 1;

/**
 * The documented default deterministic seed of the combat-music variation
 * timeline. The seed shapes the trims, layer activation, rest placement and
 * recombination; the tier thresholds stay a pure function of the drive, so two
 * scenes running the default seed on the same live signal agree bar for bar
 * (gym↔game parity). A scene or a test may inject another seed.
 */
export const DEFAULT_VARIATION_SEED = 20270101;

/**
 * Bars the driver projects ahead of the live signal when it builds an
 * arrangement window. The window is rebuilt whenever it no longer covers the
 * next bar to commit, so the projection never runs further than this many bars
 * ahead of the live sample it was built from.
 */
export const VARIATION_LOOKAHEAD_BARS = 8;

/**
 * Whether the player's remaining lives put the run in the low-health tension
 * state (Audio Design Chapter §4 ESCALATION trigger `Lives ≤ 1`). Death
 * (0 lives) is the run-end RESOLVE path, not tension, so only 1 counts here.
 */
export function isLowHealthLives(lives: number): boolean {
  return Number.isFinite(lives) && lives === LOW_HEALTH_LIVES_THRESHOLD;
}

/** Options for {@link CombatMusicDriver} (all injectable for tests). */
export interface CombatMusicDriverOptions {
  /** Shared scene beat clock driving bar boundaries. */
  readonly clock: BeatClock;
  /** Player factory seam (default builds a shared-clock `MusicPlayer`). */
  readonly createPlayer?: () => MusicPlayer;
  /** Whether to adopt an existing active player (default true). */
  readonly adoptActivePlayer?: boolean;
  /**
   * Deterministic seed of the variation timeline
   * (default {@link DEFAULT_VARIATION_SEED}).
   */
  readonly seed?: number;
  /** Bars projected per arrangement window (default {@link VARIATION_LOOKAHEAD_BARS}). */
  readonly lookaheadBars?: number;
  /** Scheduler seam (default {@link buildVariationSchedule}). */
  readonly createSchedule?: (input: VariationScheduleInput) => VariationSchedule;
}

/** One recorded bar of the variation timeline, at its absolute bar index. */
export interface CombatMusicVariationBarRecord {
  /** Absolute bar index on the shared beat clock's grid. */
  readonly barIndex: number;
  /** The scheduler input recorded for that bar. */
  readonly input: VariationBarInput;
}

/**
 * The variation timeline the driver has recorded and scheduled (the inspection
 * seam the gym↔game parity and determinism tests read). Two surfaces running
 * the same seed and the same published parameter sequence produce an identical
 * timeline — that equality *is* the parity claim.
 */
export interface CombatMusicVariationTimeline {
  /** The deterministic seed the timeline is scheduled with. */
  readonly seed: number;
  /** Shared beat clock tempo the bars are numbered against. */
  readonly bpm: number;
  /** Shared beat clock grid origin (ms). */
  readonly anchorMs: number;
  /** Absolute bar index of the first recorded bar, or null before the first. */
  readonly firstBar: number | null;
  /** Every recorded bar input, in bar order. */
  readonly bars: readonly CombatMusicVariationBarRecord[];
  /** The arrangement window currently adopted on the player, or null. */
  readonly schedule: VariationSchedule | null;
}

export class CombatMusicDriver {
  private readonly clock: BeatClock;
  private readonly createPlayer: () => MusicPlayer;
  private readonly adoptActivePlayer: boolean;
  private player: MusicPlayer | null = null;
  private bossActive = false;
  private bossPhase = 1;
  private lowHealth = false;
  private runEnded = false;
  private underlyingCombatState: 'WAVE_COMBAT' | 'BOSS' = 'WAVE_COMBAT';
  private latestSample: CombatMusicLiveSample | null = null;

  // ── Variation scheduling (owned here, never per scene) ────────────
  private readonly seed: number;
  private readonly lookaheadBars: number;
  private readonly createSchedule: (input: VariationScheduleInput) => VariationSchedule;
  /** Absolute bar index of the first recorded bar, or null before the first. */
  private variationFirstBar: number | null = null;
  /** Inputs of the recorded bars, indexed from {@link variationFirstBar}. */
  private variationInputs: VariationBarInput[] = [];
  /** Next absolute bar index whose input has not been recorded yet. */
  private variationNextBar: number | null = null;
  /** Last absolute bar index covered by the built schedule (-1: none built). */
  private variationScheduledThrough = -1;
  /** The schedule currently adopted by the player, or null. */
  private variationSchedule: VariationSchedule | null = null;

  constructor(options: CombatMusicDriverOptions) {
    this.clock = options.clock;
    this.adoptActivePlayer = options.adoptActivePlayer ?? true;
    this.seed = Number.isFinite(options.seed)
      ? (options.seed as number)
      : DEFAULT_VARIATION_SEED;
    this.lookaheadBars =
      Number.isFinite(options.lookaheadBars) && (options.lookaheadBars as number) > 0
        ? Math.floor(options.lookaheadBars as number)
        : VARIATION_LOOKAHEAD_BARS;
    this.createSchedule = options.createSchedule ?? buildVariationSchedule;
    this.createPlayer =
      options.createPlayer ??
      (() =>
        new MusicPlayer({
          clock: this.clock,
          // The scene's shared beat clock is advanced by the shared combat
          // step; the player must not advance it a second time.
          advanceClock: false,
        }));
  }

  /** Lazily creates or adopts the player bound to the shared beat clock. */
  private ensurePlayer(): MusicPlayer {
    if (this.player !== null) return this.player;
    const active = this.adoptActivePlayer ? getActiveMusicPlayer() : null;
    // Only adopt a player that is still in a menu/attract state (the menu →
    // game handoff). A leftover run-end RESOLVE player or a disposed/stale
    // registration must never be adopted into a fresh run.
    const adoptable =
      active !== null &&
      (active.requestedState === 'MENU_ATTRACT' ||
        active.requestedState === 'SILENT');
    if (active !== null && adoptable) {
      // Menu handoff: keep the unlocked ambient player alive and retarget it
      // to this scene's shared beat clock so the wave start is a genuine
      // AMBIENT → WAVE_COMBAT bar-boundary transition.
      active.adoptClock(this.clock);
      this.player = active;
      setActiveMusicPlayer(active);
      return active;
    }
    const created = this.createPlayer();
    this.player = created;
    setActiveMusicPlayer(created);
    return created;
  }

  /**
   * Wave-start hook: requests the wave-combat state and fires the Wave
   * Incoming stinger (once per wave, §5.3). The shared state machine queues
   * the transition to the next bar boundary of the shared beat clock; the
   * stinger quantises to the next 16th-note tick (and is suppressed by a
   * coincident higher-priority boss-arrival cut-in).
   */
  onWaveStart(): void {
    const player = this.ensurePlayer();
    // A wave starts a fresh variation timeline: the recorded bar inputs and the
    // built window are dropped so the wave's arrangement is deterministic from
    // its own seed and parameter sequence.
    this.resetVariation();
    if (this.bossActive) {
      player.requestState('BOSS');
      return;
    }
    this.underlyingCombatState = 'WAVE_COMBAT';
    player.requestState('WAVE_COMBAT');
    player.playStinger('wave-incoming');
  }

  /**
   * Boss-spawn hook (AC1): transitions to the BOSS state at the next bar
   * boundary and fires the immediate `boss-arrival` cut-in stinger (§5.1/§5.3).
   */
  onBossStart(): void {
    const player = this.ensurePlayer();
    this.bossActive = true;
    this.bossPhase = 1;
    this.underlyingCombatState = 'BOSS';
    player.setBossPhase(1);
    player.requestState('BOSS');
    player.playStinger('boss-arrival');
  }

  /**
   * Boss phase-change hook (AC1): fires the `boss-phase-shift` stinger and
   * extends the boss stem stack from phase 2 onwards. The track extends for
   * later phases without leaving the BOSS state.
   */
  onBossPhaseShift(phase: number): void {
    const player = this.ensurePlayer();
    if (!this.bossActive) return;
    const next = Number.isFinite(phase)
      ? Math.max(1, Math.floor(phase))
      : this.bossPhase + 1;
    this.bossPhase = next;
    player.setBossPhase(next);
    player.playStinger('boss-phase-shift');
  }

  /**
   * Player-health (lives) hook (AC2): crossing into low health enters the
   * ESCALATION tension state and fires the once-per-life-loss `last-life`
   * stinger; restoring health returns to the underlying combat state.
   */
  onPlayerLives(lives: number): void {
    if (!Number.isFinite(lives) || lives <= 0) return;
    const player = this.ensurePlayer();
    const low = isLowHealthLives(lives);
    if (low && !this.lowHealth) {
      this.lowHealth = true;
      this.underlyingCombatState = this.bossActive ? 'BOSS' : 'WAVE_COMBAT';
      player.requestState('ESCALATION');
      player.playStinger('last-life');
    } else if (!low && this.lowHealth) {
      this.lowHealth = false;
      player.requestState(this.underlyingCombatState);
    }
  }

  /**
   * Notes an in-flight advance cue so a stinger that would mask it is delayed
   * to the next beat (§5.3 advance cues win).
   */
  noteAdvanceCue(durationMs: number): void {
    this.player?.noteAdvanceCue(durationMs);
  }

  /**
   * Run-end hook: resolves the combat layers into the RESOLVE state and
   * fires the terminal victory or defeat cue (Audio Design Chapter §5.2/§5.3).
   * Idempotent — the first run-end call wins for the life of the driver.
   *
   * - `won` (boss destroyed): requests RESOLVE and fires the `victory`
   *   stinger; combat stems are stopped and the ambient bed takes over when
   *   the bar-boundary transition commits.
   * - defeat (player death): applies the §4 death duck (−18 dB for 500 ms),
   *   requests RESOLVE and fires the `defeat` stinger on entry.
   *
   * Both terminal stingers bypass the 2 s suppression window: a stinger fired
   * moments before run end (e.g. `boss-phase-shift` or `last-life`) must not
   * swallow the run's final cue.
   */
  onRunEnd(won: boolean): void {
    if (this.runEnded) return;
    this.runEnded = true;
    const player = this.ensurePlayer();
    this.bossActive = false;
    this.lowHealth = false;
    if (!won) player.applyDeathDuck();
    player.requestState('RESOLVE');
    player.playStinger(won ? 'victory' : 'defeat', {
      bypassSuppression: true,
    });
  }

  /** Whether the run-end resolution has been triggered on this driver. */
  isRunEnded(): boolean {
    return this.runEnded;
  }

  /** Records a user gesture on the shared combat player (autoplay guard). */
  unlock(): void {
    this.ensurePlayer().unlock();
  }

  /**
   * Advances the variation timeline, then the music state machine/duck timers
   * by `dtMs`. Does not advance the beat clock (the scene's shared beat clock
   * owns time). The variation window is refreshed *before* the player update so
   * a bar that commits on this tick is covered by the current window.
   */
  async update(dtMs: number): Promise<void> {
    this.advanceVariation();
    const player = this.player;
    if (player === null) return;
    await player.update(dtMs);
  }

  // ── Variation scheduling ─────────────────────────────────────────

  /**
   * Records the live sample for every bar that has started and rebuilds the
   * arrangement window when it no longer covers the next bar to commit. No-op
   * before a player exists or before the first live sample is published: the
   * variation timeline is driven by the shared core's published signal, never
   * by a scene-local reading of combat state.
   */
  private advanceVariation(): void {
    const player = this.player;
    const sample = this.latestSample;
    if (player === null || sample === null) return;
    const period = barPeriodMs(this.clock.bpm);
    if (!Number.isFinite(period) || period <= 0) return;

    const now = this.clock.now();
    const currentBar = Math.floor((now - this.clock.anchorMs) / period);
    if (this.variationNextBar === null) {
      this.variationFirstBar = currentBar;
      this.variationInputs = [];
      this.variationNextBar = currentBar;
      this.variationScheduledThrough = currentBar - 1;
    }
    // One input per bar: the mix state sounding now plus the published §6.3
    // parameters and the live intensity sample.
    while (this.variationNextBar <= currentBar) {
      this.variationInputs.push(this.barInputFor(player, sample));
      this.variationNextBar += 1;
    }
    if (this.variationScheduledThrough < this.variationNextBar) {
      this.rebuildVariationWindow(player, period);
    }
  }

  /** The scheduler input for one bar, from the driver's own published sample. */
  private barInputFor(
    player: MusicPlayer,
    sample: CombatMusicLiveSample,
  ): VariationBarInput {
    return {
      state: PLAYBACK_CONTRACT_STATE[player.state],
      intensity: sample.actionIntensity?.intensity ?? 0,
      parameters: sample.parameters,
    };
  }

  /**
   * Builds the arrangement window covering the next {@link lookaheadBars} bars
   * and adopts it on the player. Bars beyond the recorded ones project the most
   * recent live input, and the window is rebuilt as time advances, so the
   * projection never runs further than the lookahead ahead of the signal.
   *
   * Adopting a schedule resets the player's applied-bar history, which is why
   * the window spans several bars rather than being rebuilt every bar.
   */
  private rebuildVariationWindow(player: MusicPlayer, period: number): void {
    const firstBar = this.variationFirstBar ?? this.variationNextBar ?? 0;
    const startBar = this.variationNextBar ?? firstBar;
    const latest =
      this.variationInputs[this.variationInputs.length - 1] ??
      this.barInputFor(player, this.latestSample as CombatMusicLiveSample);
    const bars: VariationBarInput[] = [];
    for (let bar = startBar; bar < startBar + this.lookaheadBars; bar += 1) {
      bars.push(this.variationInputs[bar - firstBar] ?? latest);
    }
    const schedule = this.createSchedule({
      seed: this.seed,
      bpm: this.clock.bpm,
      // The scheduler numbers its bars from `anchorMs`; passing the clock's own
      // grid shifted to the window's first bar keeps every bar on the shared
      // beat clock's bar boundaries.
      anchorMs: this.clock.anchorMs + startBar * period,
      bars,
    });
    this.variationSchedule = schedule;
    this.variationScheduledThrough = startBar + bars.length - 1;
    player.setVariationSchedule(schedule);
  }

  /**
   * Restarts the variation timeline from the next bar boundary of the shared
   * clock: the recorded bar inputs, the built window and the adopted schedule
   * are dropped. The wave-start hook calls it, and a fresh run reaches it
   * through the same path, so a replayed wave with the same seed and the same
   * parameter sequence rebuilds the identical timeline.
   */
  resetVariation(): void {
    this.variationFirstBar = null;
    this.variationInputs = [];
    this.variationNextBar = null;
    this.variationScheduledThrough = -1;
    this.variationSchedule = null;
  }

  /** The deterministic seed this driver schedules with. */
  getVariationSeed(): number {
    return this.seed;
  }

  /**
   * The variation timeline this driver has recorded and scheduled: the seed,
   * the shared clock grid, every recorded bar with its absolute bar index and
   * the window currently adopted by the player. The inspection seam the parity
   * and determinism tests read — the same shape a gym and the game produce.
   */
  getVariationTimeline(): CombatMusicVariationTimeline {
    const firstBar = this.variationFirstBar;
    const bars =
      firstBar === null
        ? []
        : this.variationInputs.map((input, index) => ({
            barIndex: firstBar + index,
            input,
          }));
    return {
      seed: this.seed,
      bpm: this.clock.bpm,
      anchorMs: this.clock.anchorMs,
      firstBar,
      bars,
      schedule: this.variationSchedule,
    };
  }

  /** Forwards a cue notification to the player's SFX duck tiers. */
  notifySfxCue(cue: string): void {
    this.player?.notifySfxCue(cue);
  }

  /**
   * Records the shared core's live battle-signal sample (§6.3 parameters and
   * the live action-intensity sample; AH-0MY90LR3S002N3FK). Passive: it never
   * creates or adopts a player, so a scene that only publishes keeps the
   * driver's lazy-player contract.
   */
  publishSample(sample: CombatMusicLiveSample): void {
    this.latestSample = sample;
  }

  /** The most recently published live sample (test/inspection seam). */
  getLatestSample(): CombatMusicLiveSample | null {
    return this.latestSample;
  }

  /** The driven player, or null before the first wave starts. */
  getPlayer(): MusicPlayer | null {
    return this.player;
  }

  /**
   * Releases ownership of the player without disposing it or clearing the
   * active-player registration, so a successor scene (`GameOverScene`) can
   * continue the RESOLVE bed and run-end stinger. Returns the detached player
   * (null when none exists). The driver is reset for a fresh run.
   */
  detachPlayer(): MusicPlayer | null {
    const player = this.player;
    this.player = null;
    this.bossActive = false;
    this.bossPhase = 1;
    this.lowHealth = false;
    this.runEnded = false;
    this.underlyingCombatState = 'WAVE_COMBAT';
    this.latestSample = null;
    this.resetVariation();
    return player;
  }

  /** Stops and releases the player; clears the active-player registration. */
  dispose(): void {
    const player = this.player;
    this.player = null;
    this.bossActive = false;
    this.bossPhase = 1;
    this.lowHealth = false;
    this.runEnded = false;
    this.underlyingCombatState = 'WAVE_COMBAT';
    this.latestSample = null;
    this.resetVariation();
    if (player === null) return;
    if (getActiveMusicPlayer() === player) setActiveMusicPlayer(null);
    player.dispose();
  }
}
