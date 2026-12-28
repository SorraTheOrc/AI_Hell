/**
 * Music state machine (AH-0MVMH34700084SGM; AH-0MVMH3B84007LT7Q;
 * AH-0MVMH3H0D0083NQT).
 *
 * The state machine owns **when** a playback state change takes effect:
 * every valid request is queued to the next **bar boundary** of the shared
 * beat clock (`src/utils/beat.ts`), so a state can never enter or leave a
 * state mid-bar (Audio Design Chapter §4 `bar-boundary-commits`, §5.2
 * Transition Matrix). The clock is the same deterministic beat clock used by
 * the rest of the game (never wall-clock time), and the bar length is derived
 * from its tempo — 4 beats at the configured `beatBpm`, never a hard-coded
 * period.
 *
 * Playback slices implemented so far:
 *
 * - menu/attract slice (AH-0MVMH34700084SGM): `SILENT` and `MENU_ATTRACT`
 *   (the contract's `AMBIENT` state);
 * - wave-combat slice (AH-0MVMH3B84007LT7Q): `WAVE_COMBAT` (the contract's
 *   `ENGAGED` state);
 * - boss and low-health tension slice (AH-0MVMH3H0D0083NQT): `ESCALATION`
 *   (the low-health tension state), `BOSS` (the documented E–C–D–F–E boss
 *   progression) and `RESOLVE` (the run-end state, wired by the run-end
 *   slice), plus **invalid-transition rejection**, the **4-bar ENGAGED hold**
 *   after escalation clears and an explicit **reset** path.
 *
 * Stinger cut-ins are **not** playback states: a stinger fires over the
 * underlying state and never changes it (see `stingers.ts`).
 */

import { beatPeriodMs, nextTick, type BeatClock } from '../../utils/beat';
import type { MusicStateName } from './contract';

/** Beats in one bar of the shared 4/4 beat clock. */
export const BEATS_PER_BAR = 4;

/**
 * Bars the ENGAGED state must be held after the escalation trigger clears
 * before any further downward transition (§5.2 `escalation-engaged`).
 */
export const ENGAGED_HOLD_BARS = 4;

/** Playback states (contract §4/§5.2 mix states plus the silent/menu markers). */
export type MusicPlaybackState =
  | 'SILENT'
  | 'MENU_ATTRACT'
  | 'WAVE_COMBAT'
  | 'ESCALATION'
  | 'BOSS'
  | 'RESOLVE';

/** Contract §4 mix state each playback state maps to. */
export const PLAYBACK_CONTRACT_STATE: Readonly<
  Record<MusicPlaybackState, MusicStateName>
> = {
  SILENT: 'AMBIENT',
  MENU_ATTRACT: 'AMBIENT',
  WAVE_COMBAT: 'ENGAGED',
  ESCALATION: 'ESCALATION',
  BOSS: 'BOSS',
  RESOLVE: 'RESOLVE',
};

/**
 * Allowed playback transitions.
 *
 * Every row is traceable to the chapter's §5.2 transition matrix, or to an
 * explicit reset/menu path:
 *
 * - `MENU_ATTRACT → WAVE_COMBAT` — `ambient-engaged`;
 * - `WAVE_COMBAT → ESCALATION` — `engaged-escalation` (low-health tension);
 * - `ESCALATION → WAVE_COMBAT` — `escalation-engaged` (with the 4-bar hold);
 * - `ESCALATION → BOSS` — `escalation-boss`;
 * - `WAVE_COMBAT → BOSS` — the §5.1 boss-cut-in exception: the boss encounter
 *   starts while combat is active, so boss arrival cuts in from the combat
 *   state the player is actually in;
 * - `BOSS → ESCALATION` — `boss-escalation`;
 * - `BOSS → RESOLVE`, `WAVE_COMBAT → RESOLVE` (via `ANY`), … — `boss-resolve`
 *   and `any-resolve`;
 * - `RESOLVE → MENU_ATTRACT` — `resolve-ambient`;
 * - `* → SILENT` / `SILENT → MENU_ATTRACT` — explicit reset/menu paths.
 *
 * Anything absent (for example `ESCALATION → MENU_ATTRACT`, which the §4
 * `no-direct-escalation-ambient` rule forbids) is rejected by
 * {@link MusicStateMachine.request}.
 */
export const ALLOWED_PLAYBACK_TRANSITIONS: Readonly<
  Record<MusicPlaybackState, readonly MusicPlaybackState[]>
> = {
  // SILENT is the pre-session AMBIENT marker, so ambient → engaged and the
  // ANY → RESOLVE death path are valid directly from it too.
  SILENT: ['MENU_ATTRACT', 'WAVE_COMBAT', 'RESOLVE'],
  MENU_ATTRACT: ['SILENT', 'WAVE_COMBAT', 'RESOLVE'],
  WAVE_COMBAT: ['MENU_ATTRACT', 'SILENT', 'ESCALATION', 'BOSS', 'RESOLVE'],
  ESCALATION: ['WAVE_COMBAT', 'BOSS', 'RESOLVE'],
  BOSS: ['ESCALATION', 'RESOLVE'],
  RESOLVE: ['MENU_ATTRACT', 'SILENT'],
};

/** States that count as a downward transition out of ENGAGED for the hold. */
const DOWNWARD_STATES: ReadonlySet<MusicPlaybackState> = new Set([
  'SILENT',
  'MENU_ATTRACT',
]);

/** Whether `from → to` is a documented playback transition. */
export function isValidPlaybackTransition(
  from: MusicPlaybackState,
  to: MusicPlaybackState,
): boolean {
  return ALLOWED_PLAYBACK_TRANSITIONS[from].includes(to);
}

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
 * the shared beat clock. Requests for an undocumented transition are rejected
 * (they leave the machine untouched).
 */
export class MusicStateMachine {
  private currentState: MusicPlaybackState = 'SILENT';
  private desiredState: MusicPlaybackState = 'SILENT';
  private pendingAtMs: number | null = null;
  private pendingRequestedAtMs: number | null = null;
  private holdUntilMs: number | null = null;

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
   * Bar-boundary time until which a downward transition out of ENGAGED is
   * held (the §5.2 `escalation-engaged` 4-bar hold), or null when not held.
   */
  get engagedHoldUntilMs(): number | null {
    return this.holdUntilMs;
  }

  /**
   * Requests a state change. The change is scheduled for the next bar
   * boundary of the shared beat clock at or after the clock's current time.
   *
   * - Requesting the already-desired state is a no-op (accepted).
   * - Requesting the current state cancels a pending change (accepted).
   * - An undocumented transition (see {@link ALLOWED_PLAYBACK_TRANSITIONS})
   *   is rejected: returns false and leaves the machine untouched.
   * - During the 4-bar ENGAGED hold after escalation clears, a downward
   *   request is deferred to the hold end (still a bar boundary).
   */
  request(state: MusicPlaybackState): boolean {
    if (state === this.desiredState) return true;
    if (state === this.currentState) {
      this.desiredState = state;
      this.pendingAtMs = null;
      this.pendingRequestedAtMs = null;
      return true;
    }
    if (!isValidPlaybackTransition(this.desiredState, state)) return false;
    this.desiredState = state;
    const now = this.clock.now();
    this.pendingRequestedAtMs = now;
    let boundary = nextBarBoundaryMs(this.clock, now);
    if (
      this.holdUntilMs !== null &&
      now < this.holdUntilMs &&
      this.isHoldingEngaged() &&
      DOWNWARD_STATES.has(state)
    ) {
      boundary = Math.max(boundary, this.holdUntilMs);
    }
    this.pendingAtMs = boundary;
    return true;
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
    if (event.from === 'ESCALATION' && event.to === 'WAVE_COMBAT') {
      // §5.2 escalation-engaged: 4-bar ENGAGED hold before any further
      // downward transition. The hold ends on a bar boundary too.
      this.holdUntilMs =
        event.atMs + ENGAGED_HOLD_BARS * barPeriodMs(this.clock.bpm);
    } else if (event.to !== 'WAVE_COMBAT') {
      this.holdUntilMs = null;
    }
    return event;
  }

  /**
   * Resets the machine to its initial `SILENT` state, cancelling any pending
   * transition and the ENGAGED hold. Used on scene reset/teardown so a new
   * run starts from a clean machine.
   */
  reset(): void {
    this.currentState = 'SILENT';
    this.desiredState = 'SILENT';
    this.pendingAtMs = null;
    this.pendingRequestedAtMs = null;
    this.holdUntilMs = null;
  }

  /** True while the 4-bar ENGAGED hold is active and not yet elapsed. */
  private isHoldingEngaged(): boolean {
    return (
      this.holdUntilMs !== null &&
      this.clock.now() < this.holdUntilMs &&
      (this.currentState === 'WAVE_COMBAT' ||
        this.desiredState === 'WAVE_COMBAT')
    );
  }
}
