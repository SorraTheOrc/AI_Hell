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
 * - advances the player's deterministic duck timers, bar-boundary checks and
 *   stinger scheduling from the shared scene tick, without advancing the
 *   beat clock twice;
 * - registers the player as the active music player so key SFX cues and live
 *   music volume/mute routing reach it, and disposes it on scene teardown.
 *
 * This module contains no per-scene copy of the logic, so gym-game parity is
 * structural rather than asserted by convention.
 */

import { MusicPlayer } from '../../audio/music/musicPlayer';
import { getActiveMusicPlayer, setActiveMusicPlayer } from '../../audio/music/musicPlayer';
import type { BeatClock } from '../../utils/beat';

/** Lives count at or below which the low-health tension state is active (§4). */
export const LOW_HEALTH_LIVES_THRESHOLD = 1;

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
}

export class CombatMusicDriver {
  private readonly clock: BeatClock;
  private readonly createPlayer: () => MusicPlayer;
  private readonly adoptActivePlayer: boolean;
  private player: MusicPlayer | null = null;
  private bossActive = false;
  private bossPhase = 1;
  private lowHealth = false;
  private underlyingCombatState: 'WAVE_COMBAT' | 'BOSS' = 'WAVE_COMBAT';

  constructor(options: CombatMusicDriverOptions) {
    this.clock = options.clock;
    this.adoptActivePlayer = options.adoptActivePlayer ?? true;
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
    if (active !== null) {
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

  /** Records a user gesture on the shared combat player (autoplay guard). */
  unlock(): void {
    this.ensurePlayer().unlock();
  }

  /**
   * Advances the music state machine/duck timers by `dtMs`. Does not advance
   * the beat clock (the scene's shared beat clock owns time).
   */
  update(dtMs: number): void {
    if (this.player === null) return;
    void this.player.update(dtMs);
  }

  /** Forwards a cue notification to the player's SFX duck tiers. */
  notifySfxCue(cue: string): void {
    this.player?.notifySfxCue(cue);
  }

  /** The driven player, or null before the first wave starts. */
  getPlayer(): MusicPlayer | null {
    return this.player;
  }

  /** Stops and releases the player; clears the active-player registration. */
  dispose(): void {
    const player = this.player;
    this.player = null;
    this.bossActive = false;
    this.bossPhase = 1;
    this.lowHealth = false;
    this.underlyingCombatState = 'WAVE_COMBAT';
    if (player === null) return;
    if (getActiveMusicPlayer() === player) setActiveMusicPlayer(null);
    player.dispose();
  }
}
