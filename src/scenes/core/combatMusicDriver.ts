/**
 * Shared combat-music driver (AH-0MVMH3B84007LT7Q AC4).
 *
 * One implementation drives the wave-combat music state for the game and
 * every gym: `CombatCoreScene` owns one driver bound to its **shared beat
 * clock**, and the wave-start seams (`PlayScene.spawnWave`,
 * `GymFormationScene._spawnFormation`) call the same `notifyWaveStartForMusic`
 * core hook. The driver:
 *
 * - adopts the active session player when one exists (the menu's unlocked
 *   ambient player, retargeted to the scene beat clock) so wave start is a
 *   genuine AMBIENT → WAVE_COMBAT bar-boundary transition, otherwise creates
 *   a player bound to the shared clock (`advanceClock: false` — the scene's
 *   shared beat clock is the single clock);
 * - requests `WAVE_COMBAT` on wave start (the state machine queues it to the
 *   next bar boundary of the shared clock);
 * - advances the player's deterministic duck timers and bar-boundary checks
 *   from the shared scene tick, without advancing the beat clock twice;
 * - registers the player as the active music player so key SFX cues and live
 *   music volume/mute routing reach it, and disposes it on scene teardown.
 *
 * This module contains no per-scene copy of the logic, so gym-game parity is
 * structural rather than asserted by convention.
 */

import { MusicPlayer } from '../../audio/music/musicPlayer';
import { getActiveMusicPlayer, setActiveMusicPlayer } from '../../audio/music/musicPlayer';
import type { BeatClock } from '../../utils/beat';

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
   * Wave-start hook: requests the wave-combat state. The shared state machine
   * queues the transition to the next bar boundary of the shared beat clock.
   */
  onWaveStart(): void {
    this.ensurePlayer().requestState('WAVE_COMBAT');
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
    if (player === null) return;
    if (getActiveMusicPlayer() === player) setActiveMusicPlayer(null);
    player.dispose();
  }
}
