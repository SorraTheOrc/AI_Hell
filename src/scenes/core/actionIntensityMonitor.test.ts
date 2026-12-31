/**
 * Unit tests for the shared live action-intensity monitor
 * (AH-0MY90LR3S002N3FK, AC1/AC2).
 *
 * The monitor is the single live sampler factored out of `RunTelemetry`: it
 * owns the sample-rate limiter, the burst-event window and the EMA state, and
 * is constructed independently of any telemetry recorder — so the music path
 * gets live intensity samples even when telemetry is disabled (AC2, the
 * production default).
 */

import { describe, expect, it } from 'vitest';

import {
  DEFAULT_ACTION_INTENSITY_CONFIG,
  type ActionIntensityCounts,
} from './actionIntensity';
import {
  ActionIntensityMonitor,
  type ActionIntensityMonitorInput,
} from './actionIntensityMonitor';

const zeroCounts = (): ActionIntensityCounts => ({
  playerBullets: 0,
  enemyBullets: 0,
  enemies: 0,
  asteroids: 0,
  drops: 0,
  enemyExplosions: 0,
  bossExplosions: 0,
  playerExplosions: 0,
  bosses: 0,
});

const input = (
  counts: Partial<ActionIntensityCounts> = {},
  nearMisses?: number,
): ActionIntensityMonitorInput => ({
  counts: { ...zeroCounts(), ...counts },
  ...(nearMisses !== undefined ? { nearMisses } : {}),
});

/** A mutable fake monotonic clock in milliseconds. */
const fakeClock = (start = 0) => {
  let t = start;
  return { now: () => t, advance: (ms: number) => (t += ms) };
};

/** The default sample interval in ms (10 Hz → 100 ms). */
const INTERVAL_MS = 1000 / DEFAULT_ACTION_INTENSITY_CONFIG.sampleRateHz;

describe('ActionIntensityMonitor (AH-0MY90LR3S002N3FK)', () => {
  it('yields a non-null sample with no telemetry recorder (AC2)', () => {
    // The monitor takes no recorder at all: the production default (telemetry
    // off) still gets a live sample after the first sampling pass.
    const clock = fakeClock();
    const monitor = new ActionIntensityMonitor({ now: clock.now });
    expect(monitor.latestSample).toBeNull();
    const sample = monitor.sample(input());
    expect(sample).not.toBeNull();
    expect(sample!.intensity).toBeGreaterThanOrEqual(0);
    expect(monitor.latestSample).toBe(sample);
  });

  it('reuses the last sample within one sample interval', () => {
    const clock = fakeClock();
    const monitor = new ActionIntensityMonitor({ now: clock.now });
    const first = monitor.sample(input({ enemies: 2 }));
    clock.advance(INTERVAL_MS / 2);
    const second = monitor.sample(input({ enemies: 9 }));
    expect(second).toBe(first);
  });

  it('computes a fresh sample once the interval elapses', () => {
    const clock = fakeClock();
    const monitor = new ActionIntensityMonitor({ now: clock.now });
    const first = monitor.sample(input({ enemies: 0 }));
    clock.advance(INTERVAL_MS);
    const second = monitor.sample(input({ enemies: 5 }));
    expect(second).not.toBe(first);
    expect(second!.breakdown.enemies).toBe(5);
    // More enemies on screen ⇒ strictly higher raw score than the empty field.
    expect(second!.rawScore).toBeGreaterThan(first!.rawScore);
  });

  it('threads the EMA across samples (first sample: smoothed == intensity)', () => {
    const clock = fakeClock();
    const monitor = new ActionIntensityMonitor({ now: clock.now });
    const first = monitor.sample(input({ enemies: 3 }));
    expect(first!.smoothed).toBe(first!.intensity);
    clock.advance(INTERVAL_MS);
    const second = monitor.sample(input({ enemies: 30 }));
    // The EMA blends towards the new intensity instead of snapping to it.
    expect(second!.intensity).toBeGreaterThan(first!.intensity);
    expect(second!.smoothed).toBeLessThan(second!.intensity);
    expect(second!.smoothed).toBeGreaterThan(first!.smoothed);
  });

  it('turns cumulative near misses into per-sample deltas', () => {
    const clock = fakeClock();
    const monitor = new ActionIntensityMonitor({ now: clock.now });
    expect(monitor.sample(input({}, 0))!.nearMisses).toBe(0);
    clock.advance(INTERVAL_MS);
    expect(monitor.sample(input({}, 3))!.nearMisses).toBe(3);
    clock.advance(INTERVAL_MS);
    expect(monitor.sample(input({}, 3))!.nearMisses).toBe(0);
    clock.advance(INTERVAL_MS);
    expect(monitor.sample(input({}, 10))!.nearMisses).toBe(7);
  });

  it('reports near misses as absent, never a fabricated zero, when untracked', () => {
    const clock = fakeClock();
    const monitor = new ActionIntensityMonitor({ now: clock.now });
    expect(monitor.sample(input())!.nearMisses).toBeUndefined();
  });

  it('folds observed burst events into the next sample', () => {
    const clock = fakeClock();
    const withEvent = new ActionIntensityMonitor({ now: clock.now });
    withEvent.observe('enemy_killed');
    const quiet = new ActionIntensityMonitor({ now: clock.now });
    const burst = withEvent.sample(input());
    const calm = quiet.sample(input());
    expect(burst!.rawScore).toBeGreaterThan(calm!.rawScore);
  });

  it('startRun clears the sample, the EMA and the event window for a fresh run', () => {
    const clock = fakeClock();
    const monitor = new ActionIntensityMonitor({ now: clock.now });
    monitor.observe('enemy_killed');
    const first = monitor.sample(input({ enemies: 4 }));
    expect(first).not.toBeNull();

    clock.advance(10_000);
    monitor.startRun();
    expect(monitor.latestSample).toBeNull();

    // A fresh run re-anchors its clock: the first sample of the new run is a
    // clean EMA baseline (smoothed == intensity) and carries no stale event.
    const fresh = monitor.sample(input({ enemies: 4 }));
    expect(fresh!.smoothed).toBe(fresh!.intensity);
    const quiet = new ActionIntensityMonitor({ now: clock.now });
    expect(fresh!.rawScore).toBe(quiet.sample(input({ enemies: 4 }))!.rawScore);
  });
});