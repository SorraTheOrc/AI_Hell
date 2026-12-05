/**
 * Unit tests for the pure near-miss (graze) rule (AH-0MWL7ORK8007LXJI,
 * retained by AH-0MX5BJWVE008B7W1).
 *
 * Covers the band resolution, the once-per-pass credit and hysteresis, the
 * disappearance handling and determinism. The danger-multiplier surface
 * (tiers, decay, `applyScore`, HUD read-out) is deliberately gone — a near
 * miss must never change score.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_GRAZE_TUNABLES,
  GRAZE_BAND,
  GRAZE_HYSTERESIS,
  GrazeTracker,
  grazeRadiusFor,
  resolveGrazeZone,
} from './graze';

/** Contact distance used throughout: a 10 px hull plus a 5 px bullet. */
const CONTACT = 15;

/** A distance inside the band, just clear of the contact edge. */
const IN_BAND = CONTACT + GRAZE_BAND - 1;

afterEach(() => {
  vi.restoreAllMocks();
});

describe('graze band resolution', () => {
  it('places the band at the contact distance plus the configured width', () => {
    expect(grazeRadiusFor(CONTACT)).toBe(CONTACT + GRAZE_BAND);
    expect(grazeRadiusFor(CONTACT, { ...DEFAULT_GRAZE_TUNABLES, grazeBand: 30 })).toBe(
      CONTACT + 30,
    );
  });

  it('classifies hit / graze / clear on the shared collision radii', () => {
    expect(resolveGrazeZone(CONTACT, CONTACT)).toBe('hit');
    expect(resolveGrazeZone(CONTACT - 0.01, CONTACT)).toBe('hit');
    expect(resolveGrazeZone(CONTACT + 0.01, CONTACT)).toBe('graze');
    expect(resolveGrazeZone(CONTACT + GRAZE_BAND, CONTACT)).toBe('graze');
    expect(resolveGrazeZone(CONTACT + GRAZE_BAND + 0.01, CONTACT)).toBe('clear');
  });

  it('scales with the per-object contact radius, not a fixed hull number', () => {
    // A big body's contact distance is larger, so its band sits further out.
    expect(grazeRadiusFor(40)).toBe(40 + GRAZE_BAND);
    expect(resolveGrazeZone(30, 40)).toBe('hit');
    expect(resolveGrazeZone(45, 40)).toBe('graze');
  });
});

describe('once-per-pass credit and hysteresis', () => {
  it('credits exactly one near miss for a hostile entering the band', () => {
    const tracker = new GrazeTracker();
    expect(tracker.observe(1, IN_BAND, CONTACT)).toBe(true);
    expect(tracker.grazeCount).toBe(1);

    // Staying in the band for many frames credits nothing further.
    for (let i = 0; i < 20; i += 1) {
      expect(tracker.observe(1, IN_BAND, CONTACT)).toBe(false);
    }
    expect(tracker.grazeCount).toBe(1);
  });

  it('never credits a hostile inside the hit radius', () => {
    const tracker = new GrazeTracker();
    expect(tracker.observe(1, CONTACT, CONTACT)).toBe(false);
    expect(tracker.grazeCount).toBe(0);
    expect(tracker.creditedCount).toBe(0);
  });

  it('records none when a hostile leaves and re-enters inside the hysteresis margin', () => {
    const tracker = new GrazeTracker();
    expect(tracker.observe(7, IN_BAND, CONTACT)).toBe(true);

    // Barely out of the band — still inside the hysteresis margin.
    const barelyOut = CONTACT + GRAZE_BAND + GRAZE_HYSTERESIS - 0.5;
    expect(tracker.observe(7, barelyOut, CONTACT)).toBe(false);
    // Re-entering inside the margin pays nothing.
    expect(tracker.observe(7, IN_BAND, CONTACT)).toBe(false);
    expect(tracker.grazeCount).toBe(1);
  });

  it('records a fresh near miss once the hostile clears the hysteresis margin', () => {
    const tracker = new GrazeTracker();
    expect(tracker.observe(7, IN_BAND, CONTACT)).toBe(true);

    // Clear the band by more than the hysteresis margin, then come back.
    const clearlyOut = CONTACT + GRAZE_BAND + GRAZE_HYSTERESIS + 1;
    expect(tracker.observe(7, clearlyOut, CONTACT)).toBe(false);
    expect(tracker.observe(7, IN_BAND, CONTACT)).toBe(true);
    expect(tracker.grazeCount).toBe(2);
  });

  it('drops the credit when the hostile is destroyed or expires', () => {
    const tracker = new GrazeTracker();
    expect(tracker.observe(11, IN_BAND, CONTACT)).toBe(true);
    tracker.forget(11);
    expect(tracker.creditedCount).toBe(0);
    // A reused id starts clean.
    expect(tracker.observe(11, IN_BAND, CONTACT)).toBe(true);
    expect(tracker.grazeCount).toBe(2);
  });

  it('clears the credit of a hostile that vanishes mid-run (destroyed or expired)', () => {
    const tracker = new GrazeTracker();
    tracker.beginPass();
    expect(tracker.observe(21, IN_BAND, CONTACT)).toBe(true);
    tracker.endPass();
    expect(tracker.creditedCount).toBe(1);

    // The hostile is gone: a pass that does not observe it drops the record.
    tracker.beginPass();
    tracker.endPass();
    expect(tracker.creditedCount).toBe(0);

    // A reused id (a fresh hostile) is credited again.
    tracker.beginPass();
    expect(tracker.observe(21, IN_BAND, CONTACT)).toBe(true);
    tracker.endPass();
    expect(tracker.grazeCount).toBe(2);
  });

  it('keeps an out-of-band but still-present hostile credited across passes', () => {
    const tracker = new GrazeTracker();
    tracker.beginPass();
    expect(tracker.observe(31, IN_BAND, CONTACT)).toBe(true);
    tracker.endPass();

    // Hovering just outside the band: still observed, so the credit survives
    // (and re-entry inside the hysteresis records nothing).
    const barelyOut = CONTACT + GRAZE_BAND + GRAZE_HYSTERESIS - 0.5;
    for (let i = 0; i < 5; i += 1) {
      tracker.beginPass();
      expect(tracker.observe(31, barelyOut, CONTACT)).toBe(false);
      tracker.endPass();
    }
    expect(tracker.creditedCount).toBe(1);
    expect(tracker.grazeCount).toBe(1);
  });

  it('keeps separate hostiles independent', () => {
    const tracker = new GrazeTracker();
    expect(tracker.observe(1, IN_BAND, CONTACT)).toBe(true);
    expect(tracker.observe(2, IN_BAND, CONTACT)).toBe(true);
    expect(tracker.observe(1, IN_BAND, CONTACT)).toBe(false);
    expect(tracker.grazeCount).toBe(2);
    expect(tracker.creditedCount).toBe(2);
  });
});

describe('near misses are a recording signal only', () => {
  it('exposes no scoring, tier, threshold or decay surface', () => {
    const tracker = new GrazeTracker();
    // These were the danger-multiplier surface; none may survive.
    expect('applyScore' in tracker).toBe(false);
    expect('multiplier' in tracker).toBe(false);
    expect('tierIndex' in tracker).toBe(false);
    expect('progress' in tracker).toBe(false);
    expect('decayFraction' in tracker).toBe(false);
    expect('update' in tracker).toBe(false);
    expect('onPlayerHit' in tracker).toBe(false);
  });

  it('counts a near miss without moving anything else', () => {
    const tracker = new GrazeTracker();
    tracker.observe(1, IN_BAND, CONTACT);
    // Compiling this file proves the scoring API is gone; the count itself is
    // the only observable the recording path reads.
    expect(tracker.grazeCount).toBe(1);
    expect(tracker.creditedCount).toBe(1);
  });

  it('resets everything at run start', () => {
    const tracker = new GrazeTracker();
    tracker.observe(42, IN_BAND, CONTACT);
    tracker.reset();
    expect(tracker.grazeCount).toBe(0);
    expect(tracker.creditedCount).toBe(0);
    expect(tracker.observe(42, IN_BAND, CONTACT)).toBe(true);
  });
});

describe('determinism and purity', () => {
  it('resolves the same trace identically and draws no RNG', () => {
    const randomSpy = vi.spyOn(Math, 'random');

    const run = (): number => {
      const tracker = new GrazeTracker();
      const distances = [20, 26, 24, 40, 18, 30, 17, 22, 30, 19, 16, 28];
      for (let frame = 0; frame < 300; frame += 1) {
        const id = frame % distances.length;
        tracker.observe(id, distances[id], CONTACT);
      }
      return tracker.grazeCount;
    };

    const first = run();
    const second = run();
    expect(second).toBe(first);
    expect(randomSpy).not.toHaveBeenCalled();
  });

  it('honours a custom tunables record end to end', () => {
    const tracker = new GrazeTracker({ grazeBand: 40, hysteresis: 10 });
    // Band widened to 40 px: a 50 px out hostile is a near miss.
    expect(tracker.observe(1, 50, CONTACT)).toBe(true);
    expect(tracker.tunables.grazeBand).toBe(40);
  });
});
