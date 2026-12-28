/**
 * Stinger scheduling and suppression tests (AH-0MVMH3H0D0083NQT AC3).
 *
 * Covers the Audio Design Chapter §5.3 stinger rules:
 * - the `boss-arrival` cut-in fires immediately (no bar/beat wait);
 * - every other stinger quantises to the next 16th-note tick of the shared
 *   beat clock (187.5 ms at 80 BPM), never bar-boundary-only;
 * - a 2000 ms suppression window follows any fire (no stacking);
 * - coincident triggers resolve by the documented priority order;
 * - an in-flight ≥ 500 ms advance cue delays a stinger to the next beat;
 * - scheduling is one-shot and never changes the underlying music state.
 */

import { describe, expect, it } from 'vitest';

import { beatPeriodMs, createBeatClock, isOnGrid } from '../../utils/beat';
import { STINGER_PRIORITY_ORDER, STINGER_SUPPRESSION_WINDOW_MS } from './contract';
import {
  ADVANCE_CUE_TELEGRAPH_MS,
  StingerScheduler,
  isCutInStinger,
  resolveCoincidentStingers,
  stingerPriority,
  stingerTickMs,
} from './stingers';

describe('stinger scheduling rules (AC3)', () => {
  it('treats boss-arrival as the only immediate cut-in', () => {
    for (const id of STINGER_PRIORITY_ORDER) {
      expect(isCutInStinger(id)).toBe(id === 'boss-arrival');
    }
  });

  it('fires the boss-arrival cut-in immediately at the trigger time', () => {
    const clock = createBeatClock({ bpm: 80 });
    const scheduler = new StingerScheduler(clock);
    clock.advance(1234); // mid-tick, mid-bar
    const fire = scheduler.request('boss-arrival', clock.now());
    expect(fire).not.toBeNull();
    expect(fire?.cutIn).toBe(true);
    expect(fire?.atMs).toBe(1234);
    expect(scheduler.update(1234)?.id).toBe('boss-arrival');
  });

  it('quantises non-cut-in stingers to the next 16th-note tick, not the next bar', () => {
    const clock = createBeatClock({ bpm: 80 }); // 16th = 187.5 ms
    const scheduler = new StingerScheduler(clock);
    expect(stingerTickMs(clock)).toBe(beatPeriodMs(80) / 4);
    expect(stingerTickMs(clock)).toBe(187.5);

    clock.advance(100); // between tick 0 and tick 187.5
    const fire = scheduler.request('boss-phase-shift', clock.now());
    expect(fire).not.toBeNull();
    expect(fire?.cutIn).toBe(false);
    expect(fire?.atMs).toBe(187.5);
    expect(isOnGrid(fire!.atMs, stingerTickMs(clock), 0)).toBe(true);
    // Not bar-boundary-only: the 16th tick is well before the 3000 ms bar.
    expect(fire!.atMs).toBeLessThan(3000);
  });

  it('quantises last-life and wave-incoming to the 16th-note tick too', () => {
    for (const id of ['last-life', 'wave-incoming'] as const) {
      const clock = createBeatClock({ bpm: 80 });
      const scheduler = new StingerScheduler(clock);
      clock.advance(50);
      const fire = scheduler.request(id, clock.now());
      expect(fire?.atMs).toBe(187.5);
      expect(fire?.cutIn).toBe(false);
    }
  });

  it('suppresses any stinger inside the 2-second window (no stacking)', () => {
    const clock = createBeatClock({ bpm: 80 });
    const scheduler = new StingerScheduler(clock);
    const first = scheduler.request('boss-arrival', 0);
    expect(first).not.toBeNull();
    scheduler.update(0);

    // Inside the 2000 ms suppression window.
    expect(scheduler.request('last-life', 100)).toBeNull();
    expect(scheduler.request('wave-incoming', STINGER_SUPPRESSION_WINDOW_MS - 1)).toBeNull();

    // At/after the window closes a new stinger may fire.
    const next = scheduler.request('last-life', STINGER_SUPPRESSION_WINDOW_MS);
    expect(next).not.toBeNull();
    expect(next?.id).toBe('last-life');
  });

  it('resolves coincident triggers by the §5.3 priority order', () => {
    expect(resolveCoincidentStingers([])).toBeNull();
    expect(
      resolveCoincidentStingers(['wave-incoming', 'last-life', 'boss-arrival']),
    ).toBe('boss-arrival');
    expect(
      resolveCoincidentStingers(['wave-incoming', 'last-life', 'boss-phase-shift']),
    ).toBe('boss-phase-shift');
    expect(
      resolveCoincidentStingers(['wave-incoming', 'last-life', 'victory']),
    ).toBe('victory');
    expect(resolveCoincidentStingers(['wave-incoming', 'defeat'])).toBe('defeat');
    expect(
      resolveCoincidentStingers(['wave-incoming', 'last-life']),
    ).toBe('last-life');
    // Priority ranks follow the documented order (1 = highest).
    expect(stingerPriority('boss-arrival')).toBe(1);
    expect(stingerPriority('defeat')).toBe(2);
    expect(stingerPriority('wave-incoming')).toBe(6);
  });

  it('lets a higher-priority coincident trigger replace a pending lower one', () => {
    const scheduler = new StingerScheduler(createBeatClock({ bpm: 80 }));
    // Two triggers at t=0: the lower-priority wave-incoming is pending first.
    expect(scheduler.request('wave-incoming', 0)?.id).toBe('wave-incoming');
    // Higher-priority last-life at the same instant replaces it.
    const winner = scheduler.request('last-life', 0);
    expect(winner?.id).toBe('last-life');
    expect(scheduler.pendingStinger?.id).toBe('last-life');
    // A lower-priority trigger cannot displace the pending higher one.
    expect(scheduler.request('wave-incoming', 0)).toBeNull();
  });

  it('lets a higher-priority trigger at the same instant override the lower one (boss intro)', () => {
    const scheduler = new StingerScheduler(createBeatClock({ bpm: 80 }));
    // Wave start fires Wave Incoming at t=0 and the boss spawns in the same
    // instant: Boss Arrival (priority 1) wins over Wave Incoming (6).
    const wave = scheduler.request('wave-incoming', 0);
    expect(wave?.id).toBe('wave-incoming');
    scheduler.update(0);
    const boss = scheduler.request('boss-arrival', 0);
    expect(boss?.id).toBe('boss-arrival');
    expect(boss?.cutIn).toBe(true);
    // After that, a lower-priority stinger at the same instant is suppressed.
    expect(scheduler.request('last-life', 0)).toBeNull();
  });

  it('delays a stinger that would overlap an in-flight ≥ 500 ms advance cue', () => {
    const clock = createBeatClock({ bpm: 80 }); // beat = 750 ms
    const scheduler = new StingerScheduler(clock);
    scheduler.noteAdvanceCue(0, ADVANCE_CUE_TELEGRAPH_MS);
    const fire = scheduler.request('last-life', 100);
    expect(fire).not.toBeNull();
    // Delayed past the cue end (500 ms) to the next beat (750 ms).
    expect(fire!.atMs).toBe(750);
    expect(isOnGrid(fire!.atMs, beatPeriodMs(80), 0)).toBe(true);
  });

  it('ignores advance cues shorter than the 500 ms telegraph threshold', () => {
    const clock = createBeatClock({ bpm: 80 });
    const scheduler = new StingerScheduler(clock);
    scheduler.noteAdvanceCue(0, ADVANCE_CUE_TELEGRAPH_MS - 1);
    const fire = scheduler.request('last-life', 100);
    expect(fire?.atMs).toBe(187.5); // normal 16th-tick quantisation
  });

  it('delivers a scheduled stinger exactly once, when the clock reaches it', () => {
    const scheduler = new StingerScheduler(createBeatClock({ bpm: 80 }));
    const fire = scheduler.request('boss-phase-shift', 100);
    expect(fire?.atMs).toBe(187.5);
    expect(scheduler.update(187.4)).toBeNull();
    expect(scheduler.update(187.5)?.id).toBe('boss-phase-shift');
    // One-shot: nothing left to deliver.
    expect(scheduler.update(187.5)).toBeNull();
    expect(scheduler.update(10_000)).toBeNull();
  });

  it('clears suppression, pending and advance-cue state on reset', () => {
    const scheduler = new StingerScheduler(createBeatClock({ bpm: 80 }));
    scheduler.noteAdvanceCue(0, 1000);
    scheduler.request('boss-phase-shift', 0);
    scheduler.reset();
    expect(scheduler.pendingStinger).toBeNull();
    expect(scheduler.lastFireAtMs).toBeNull();
    // Immediately schedulable again, not held by the old window/cue.
    const fire = scheduler.request('boss-arrival', 10);
    expect(fire?.atMs).toBe(10);
  });
});
