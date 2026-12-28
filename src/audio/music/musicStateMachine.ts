/**
 * Minimal music state machine (AH-0MVMH34700084SGM).
 *
 * The state machine owns **when** a playback state change takes effect:
 * every request is queued to the next **bar boundary** of the shared beat
 * clock (`src/utils/beat.ts`), so a state can never enter or leave the
 * menu/attract state mid-bar (Audio Design Chapter §4
 * `bar-boundary-commits`, §5.2 Transition Matrix). The clock is the same
 * deterministic beat clock used by the rest of the game (never wall-clock
 * time), and the bar length is derived from its tempo — 4 beats at the
 * configured `beatBpm`, never a hard-coded period.
 *
 * The menu/attract slice (AH-0MVMH34700084SGM) implemented `SILENT` and
 * `MENU_ATTRACT` (the contract's `AMBIENT` state for the main menu / attract
 * mode). The wave-combat slice (AH-0MVMH3B84007LT7Q) adds `WAVE_COMBAT`
 * (the contract's `ENGAGED` state while a wave is active) on the **same**
 * bar-boundary transition rule: wave start queues combat, and the transition
 * commits only on the next bar boundary of the shared beat clock. Later
 * slices add the escalation/boss/resolve states on the same rule.
 */

import { beatPeriodMs, nextTick, type BeatClock } from '../../utils/beat';

/** Beats in one bar of the shared 4/4 beat clock. */
export const BEATS_PER_BAR = 4;

/** Playback states implemented so far (menu ambient + wave combat). */
export type MusicPlaybackState = 'SILENT' | 'MENU_ATTRACT' | 'WAVE_COMBAT';

/** A state change that has taken effect at a bar boundary. */
export interface MusicTransitionEvent {
  /** State before the transition. */
  readonly from: MusicPlaybackState;
  /** State entered at {@link atMs}. */
  readonly to: MusicPlaybackState;
  /** Beat-clock time (ms) at which the change was requested. */
  readonly requestedAtMs: number;
  /** Bar-boundary time (ms) at which the change takes effect. */
  readonly atMs: number;
}

/** Bar period in milliseconds for a tempo in beats per minute. */
export function barPeriodMs(bpm: number): number {
  // Reuse the beat module's validation/fallback (80 BPM when invalid).
  return beatPeriodMs(bpm) * BEATS_PER_BAR;
}

/**
 * The next bar-boundary time at or after `timeMs` for the shared beat clock's
 * tempo and anchor. Uses the shared `nextTick` grid math so the boundary is
 * the same grid every other beat-locked system uses.
 */
export function nextBarBoundaryMs(
  clock: Pick<BeatClock, 'bpm' | 'anchorMs'>,
  timeMs: number = 0,
): number {
  return nextTick(timeMs, barPeriodMs(clock.bpm), clock.anchorMs);
}

/**
 * Queues playback-state changes and commits them only on bar boundaries of
 * the shared beat clock.
 */
export class MusicStateMachine {
  private currentState: MusicPlaybackState = 'SILENT';
  private desiredState: MusicPlaybackState = 'SILENT';
  private pendingAtMs: number | null = null;
  private pendingRequestedAtMs: number | null = null;

  constructor(private clock: BeatClock) {}

  /**
   * Retargets the machine to a new shared beat clock (used when a scene
   * adopts the session music player and its own battle beat clock). The
   * committed/requested states are preserved; only future boundary math uses
   * the new clock.
   */
  setClock(clock: BeatClock): void {
    this.clock = clock;
  }

  /** The state currently in effect (committed at a bar boundary). */
  get state(): MusicPlaybackState {
    return this.currentState;
  }

  /** The most recently requested state (may still be pending). */
  get requestedState(): MusicPlaybackState {
    return this.desiredState;
  }

  /** Bar-boundary time of the pending change, or null when none is pending. */
  get pendingTransitionAtMs(): number | null {
    return this.pendingAtMs;
  }

  /**
   * Requests a state change. The change is scheduled for the next bar
   * boundary of the shared beat clock at or after the clock's current time.
   * Requesting the already-desired state is a no-op; requesting the current
   * state cancels a pending change.
   */
  request(state: MusicPlaybackState): void {
    if (state === this.desiredState) return;
    this.desiredState = state;
    if (state === this.currentState) {
      this.pendingAtMs = null;
      this.pendingRequestedAtMs = null;
      return;
    }
    const now = this.clock.now();
    this.pendingRequestedAtMs = now;
    this.pendingAtMs = nextBarBoundaryMs(this.clock, now);
  }

  /**
   * Commits a pending change once the shared beat clock reaches its bar
   * boundary. Returns the transition event, or null when nothing is due.
   * The event's `atMs` is always a bar boundary of the shared beat clock.
   */
  update(): MusicTransitionEvent | null {
    if (this.pendingAtMs === null) return null;
    const now = this.clock.now();
    if (now < this.pendingAtMs) return null;
    const event: MusicTransitionEvent = {
      from: this.currentState,
      to: this.desiredState,
      requestedAtMs: this.pendingRequestedAtMs ?? now,
      atMs: this.pendingAtMs,
    };
    this.currentState = this.desiredState;
    this.pendingAtMs = null;
    this.pendingRequestedAtMs = null;
    return event;
  }
}
