/**
 * Stinger scheduling and suppression (AH-0MVMH3H0D0083NQT AC3).
 *
 * Stingers are short one-shot musical events that fire **over** the adaptive
 * score without interrupting it (Audio Design Chapter §5.3). They never
 * change the underlying playback state, so the music returns to the state
 * that was already playing when the one-shot ends.
 *
 * Scheduling rules, straight from §5.1/§5.3:
 *
 * - **Boss-arrival cut-in exception:** `boss-arrival` fires immediately on
 *   trigger (no bar/beat wait); it is the only hard cut-in.
 * - **Grid alignment:** every other stinger quantises to the next 16th-note
 *   tick of the shared beat clock (`beatPeriodMs(bpm) / 4`, matching the
 *   shipped explosion-accent rule).
 * - **No stacking:** a 2000 ms suppression window follows any stinger fire;
 *   no further stinger may trigger inside it.
 * - **Priority order** when triggers coincide: Boss Arrival > Defeat >
 *   Victory > Boss Phase Shift > Last Life > Wave Incoming.
 * - **Advance cues win:** a stinger that would overlap an in-flight ≥ 500 ms
 *   advance cue is delayed to the next beat.
 * - **One-shot only:** the scheduler never loops a stinger or touches the
 *   state machine.
 *
 * Everything here is pure/deterministic (driven by the shared beat clock, no
 * wall-clock time) so it is unit-testable headlessly.
 */

import {
  MUSIC_STINGERS,
  STINGER_PRIORITY_ORDER,
  STINGER_SUPPRESSION_WINDOW_MS,
  type StingerId,
} from './contract';
import {
  beatPeriodMs,
  nextTick,
  SIXTEENTH_NOTE_SUBDIVISIONS,
  type BeatClock,
} from '../../utils/beat';

/** Minimum in-flight advance-cue telegraph window that delays a stinger (§5.3). */
export const ADVANCE_CUE_TELEGRAPH_MS = 500;

/** Only the boss arrival fires as an immediate cut-in (§5.1). */
export const CUT_IN_STINGER_IDS: readonly StingerId[] = ['boss-arrival'];

/** Whether a stinger is an immediate cut-in (no beat quantisation). */
export function isCutInStinger(id: StingerId): boolean {
  return CUT_IN_STINGER_IDS.includes(id);
}

/** Priority rank of a stinger (1 = highest, from §5.3). */
export function stingerPriority(id: StingerId): number {
  return (
    MUSIC_STINGERS.find((stinger) => stinger.id === id)?.priority ??
    STINGER_PRIORITY_ORDER.length + 1
  );
}

/**
 * Resolves coincident stinger triggers by the §5.3 priority order, returning
 * the single stinger that wins (or null for an empty trigger list).
 */
export function resolveCoincidentStingers(
  ids: readonly StingerId[],
): StingerId | null {
  let best: StingerId | null = null;
  for (const id of ids) {
    if (best === null || stingerPriority(id) < stingerPriority(best)) {
      best = id;
    }
  }
  return best;
}

/** 16th-note grid tick of the shared beat clock in ms (§5.1 grid alignment). */
export function stingerTickMs(clock: Pick<BeatClock, 'bpm'>): number {
  return beatPeriodMs(clock.bpm) / SIXTEENTH_NOTE_SUBDIVISIONS;
}

/** A scheduled (accepted, not suppressed) stinger fire. */
export interface ScheduledStinger {
  /** Which §5.3 stinger. */
  readonly id: StingerId;
  /** Beat-clock time the trigger was received (ms). */
  readonly requestedAtMs: number;
  /** Beat-clock time the stinger starts (ms): now for a cut-in, else a tick. */
  readonly atMs: number;
  /** True for the immediate boss-arrival cut-in. */
  readonly cutIn: boolean;
  /** §5.3 priority rank (1 = highest). */
  readonly priority: number;
}

/**
 * Deterministic stinger scheduler bound to the shared beat clock. Tracks the
 * 2-second suppression window, the pending quantised fire and in-flight
 * advance cues that delay a stinger.
 */
export class StingerScheduler {
  private lastScheduledAtMs: number | null = null;
  private lastRequestedAtMs: number | null = null;
  private lastPriority: number | null = null;
  private pending: ScheduledStinger | null = null;
  private advanceCueUntilMs: number | null = null;

  constructor(private clock: Pick<BeatClock, 'bpm' | 'anchorMs'>) {}

  /** Retargets the scheduler to a new shared beat clock. */
  setClock(clock: Pick<BeatClock, 'bpm' | 'anchorMs'>): void {
    this.clock = clock;
  }

  /** The scheduled-but-not-yet-started stinger, or null. */
  get pendingStinger(): ScheduledStinger | null {
    return this.pending;
  }

  /** Beat-clock time of the last accepted stinger fire, or null. */
  get lastFireAtMs(): number | null {
    return this.lastScheduledAtMs;
  }

  /**
   * Records an in-flight advance cue (GDD §7.3 telegraph). Only cues at or
   * above the ≥ 500 ms telegraph threshold delay stingers (§5.3).
   */
  noteAdvanceCue(nowMs: number, durationMs: number): void {
    if (!Number.isFinite(nowMs) || !Number.isFinite(durationMs)) return;
    if (durationMs < ADVANCE_CUE_TELEGRAPH_MS) return;
    const end = nowMs + durationMs;
    this.advanceCueUntilMs = Math.max(this.advanceCueUntilMs ?? 0, end);
  }

  /**
   * Requests a stinger fire at `nowMs`. Returns the scheduled fire, or null
   * when it is suppressed by the 2-second stacking window or loses a
   * priority contest against an already-pending coincident trigger.
   *
   * `options.bypassSuppression` lets a terminal run-end cue (victory/defeat)
   * fire regardless of an in-flight suppression window or pending trigger:
   * the run-end stinger is the last musical event of the run and must not be
   * swallowed by e.g. a boss-phase-shift or last-life stinger fired moments
   * earlier. Grid quantisation still applies.
   */
  request(
    id: StingerId,
    nowMs: number,
    options: { bypassSuppression?: boolean } = {},
  ): ScheduledStinger | null {
    const cutIn = isCutInStinger(id);
    let atMs = cutIn ? nowMs : nextTick(nowMs, stingerTickMs(this.clock), this.clock.anchorMs);
    if (this.advanceCueUntilMs !== null && atMs < this.advanceCueUntilMs) {
      // Advance cues win: delay to the next beat of the shared clock.
      atMs = nextTick(
        this.advanceCueUntilMs,
        beatPeriodMs(this.clock.bpm),
        this.clock.anchorMs,
      );
    }
    const candidate: ScheduledStinger = {
      id,
      requestedAtMs: nowMs,
      atMs,
      cutIn,
      priority: stingerPriority(id),
    };
    if (options.bypassSuppression === true) {
      // Terminal run-end cue: always accepted, replacing any pending trigger.
      this.accept(candidate);
      return candidate;
    }
    // Coincident triggers resolve by priority before the stacking window is
    // considered: the higher-priority stinger replaces a pending lower one.
    const coincident =
      this.pending !== null &&
      (this.pending.requestedAtMs === nowMs || this.pending.atMs === atMs);
    if (coincident) {
      if (candidate.priority >= this.pending!.priority) return null;
      this.accept(candidate);
      return candidate;
    }
    // No stacking: a 2000 ms suppression window follows any stinger fire.
    if (this.lastScheduledAtMs !== null) {
      const windowEnd = this.lastScheduledAtMs + STINGER_SUPPRESSION_WINDOW_MS;
      if (nowMs < windowEnd) {
        // Triggers at the exact same instant coincide: the §5.3 priority
        // order lets a higher-priority stinger replace the lower one (e.g.
        // Boss Arrival wins over Wave Incoming at the same trigger instant).
        const sameInstant = this.lastRequestedAtMs === nowMs;
        const higherPriority =
          this.lastPriority !== null && candidate.priority < this.lastPriority;
        if (!(sameInstant && higherPriority)) return null;
      }
    }
    this.accept(candidate);
    return candidate;
  }

  private accept(candidate: ScheduledStinger): void {
    this.pending = candidate;
    this.lastScheduledAtMs = candidate.atMs;
    this.lastRequestedAtMs = candidate.requestedAtMs;
    this.lastPriority = candidate.priority;
  }

  /**
   * Returns the pending stinger when the clock has reached its start time
   * (and clears it, one-shot), otherwise null.
   */
  update(nowMs: number): ScheduledStinger | null {
    if (this.pending === null) return null;
    if (nowMs + 1e-6 < this.pending.atMs) return null;
    const fire = this.pending;
    this.pending = null;
    return fire;
  }

  /** Clears the suppression window, pending fire and advance-cue state. */
  reset(): void {
    this.lastScheduledAtMs = null;
    this.lastRequestedAtMs = null;
    this.lastPriority = null;
    this.pending = null;
    this.advanceCueUntilMs = null;
  }
}
