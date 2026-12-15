/**
 * Scout wiggle movement component tests (AH-0MXCF0BW6000IPUQ).
 *
 * The component is the pure, seeded extraction of the Scout's
 * side-to-side wiggle — the three lines formerly inline in
 * `Scout.applyFormationPosition`:
 *
 * ```ts
 * this._wigglePhase += dt * 2;
 * const wiggle = Math.sin(this._wigglePhase) * 2;
 * this.setPosition(base.x + wiggle, base.y);
 * ```
 *
 * These tests pin the four properties the ACs call out — seeded
 * determinism, 2 px amplitude, 2 rad/s frequency and input-state
 * immutability — and prove numerical parity with the original formula.
 * No Phaser boot, no entity files.
 */

import { describe, expect, it } from 'vitest';

import { createSeededRng } from '../../core/rng';
import { MovementComponentRegistry } from './movementComponent';
import {
  SCOUT_WIGGLE_AMPLITUDE_PX,
  SCOUT_WIGGLE_ID,
  SCOUT_WIGGLE_RATE_RAD_PER_SECOND,
  scoutWiggle,
  seedScoutWiggle,
  step,
  type ScoutWiggleState,
} from './scoutWiggle';

const SEED = 0x5eed;

/**
 * Faithful reference implementation of the original Scout wiggle
 * (`Scout.applyFormationPosition`): seed the phase from the run rng, then
 * each frame advance it by `dt * 2` and take `sin(phase) * 2` on x.
 */
function originalScoutWiggleX(seed: number, steps: readonly number[]): number[] {
  const rng = createSeededRng(seed);
  let phase = rng() * Math.PI * 2;
  const xs: number[] = [];
  for (const dt of steps) {
    phase += dt * 2;
    xs.push(Math.sin(phase) * 2);
  }
  return xs;
}

describe('scoutWiggle', () => {
  describe('seeding', () => {
    it('seeds the phase deterministically from the rng (same seed → same state)', () => {
      expect(seedScoutWiggle(createSeededRng(SEED))).toEqual(
        seedScoutWiggle(createSeededRng(SEED)),
      );
    });

    it('draws the initial phase as `rng() * 2π`, like the original Scout', () => {
      // Independent replay of the draw so the assertion is not the code's
      // own expression: the first rng value times a full turn.
      const expected = createSeededRng(SEED)() * Math.PI * 2;
      const state = seedScoutWiggle(createSeededRng(SEED));

      expect(state.phase).toBe(expected);
      expect(state.phase).toBeGreaterThanOrEqual(0);
      expect(state.phase).toBeLessThan(Math.PI * 2);
    });

    it('produces deterministic motion for the same seed', () => {
      const steps = [0.016, 0.016, 0.25, 1 / 60];

      const run = (seed: number): number[] => {
        let state = seedScoutWiggle(createSeededRng(seed));
        return steps.map((dt) => {
          const next = step(state, dt);
          state = next;
          return next.x;
        });
      };

      expect(run(SEED)).toEqual(run(SEED));
    });
  });

  describe('amplitude', () => {
    it('reaches exactly ±2 px on x at the sine peaks', () => {
      const dt = 0.25; // phase advance of 0.5 rad

      const peak = step({ phase: Math.PI / 2 - 2 * dt }, dt);
      const trough = step({ phase: (3 * Math.PI) / 2 - 2 * dt }, dt);

      expect(SCOUT_WIGGLE_AMPLITUDE_PX).toBe(2);
      expect(peak.x).toBe(2);
      expect(trough.x).toBe(-2);
    });

    it('never exceeds 2 px on x and never offsets y over a full cycle', () => {
      let state: ScoutWiggleState = { phase: 0 };
      const samples = 720; // two turns of a 1° sweep

      for (let i = 0; i < samples; i += 1) {
        const next = step(state, 0.001);
        expect(Math.abs(next.x)).toBeLessThanOrEqual(SCOUT_WIGGLE_AMPLITUDE_PX);
        expect(next.y).toBe(0);
        state = next;
      }
    });
  });

  describe('frequency', () => {
    it('advances the phase at 2 rad/s', () => {
      expect(SCOUT_WIGGLE_RATE_RAD_PER_SECOND).toBe(2);

      expect(step({ phase: 0 }, 0.5).phase).toBe(1);
      expect(step({ phase: 1 }, 2).phase).toBe(5);
      // dt = 0 keeps the phase put, matching the original `dt * 2` term.
      expect(step({ phase: 0.7 }, 0).phase).toBe(0.7);
    });

    it('completes a full wiggle cycle in π seconds (2π radians)', () => {
      const startX = step({ phase: 0.7 }, 0).x;
      const afterPeriod = step({ phase: 0.7 }, Math.PI);

      expect(afterPeriod.phase).toBeCloseTo(0.7 + Math.PI * 2, 12);
      expect(afterPeriod.x).toBeCloseTo(startX, 12);
    });

    it('is exactly one half-cycle after π/2 seconds', () => {
      const startX = step({ phase: 0.4 }, 0).x;
      const halfCycle = step({ phase: 0.4 }, Math.PI / 2);

      expect(halfCycle.x).toBeCloseTo(-startX, 12);
    });
  });

  describe('state purity', () => {
    it('does not mutate the input state', () => {
      const state: ScoutWiggleState = Object.freeze({ phase: 0.7 });

      expect(() => step(state, 0.016)).not.toThrow();
      expect(state).toEqual({ phase: 0.7 });
    });

    it('returns a fresh result object rather than aliasing the input', () => {
      const state: ScoutWiggleState = { phase: 0.2 };
      const result = step(state, 0.1);

      expect(result).not.toBe(state);
      expect(result.phase).not.toBe(state.phase);
    });

    it('threads phase only through the returned state — independent states do not interfere', () => {
      const a0: ScoutWiggleState = { phase: 0.1 };
      const b0: ScoutWiggleState = { phase: 2.9 };

      const a1 = step(a0, 0.3);
      const b1 = step(b0, 0.3);

      expect(a1.phase).toBeCloseTo(0.1 + 2 * 0.3, 12);
      expect(b1.phase).toBeCloseTo(2.9 + 2 * 0.3, 12);
      expect(a0.phase).toBe(0.1);
      expect(b0.phase).toBe(2.9);
    });
  });

  describe('parity with the original Scout movement', () => {
    it('matches `Scout.applyFormationPosition` within numerical precision', () => {
      const steps = [0.016, 0.033, 1 / 60, 0.25, 1];
      const expectedX = originalScoutWiggleX(SEED, steps);

      let state = seedScoutWiggle(createSeededRng(SEED));
      steps.forEach((dt, index) => {
        const result = step(state, dt);
        expect(result.x).toBeCloseTo(expectedX[index], 12);
        expect(result.y).toBe(0);
        state = result;
      });
    });
  });

  describe('MovementComponent registration', () => {
    it('registers under its stable id and steps identically to the pure step', () => {
      const registry = new MovementComponentRegistry();
      registry.register(scoutWiggle);

      expect(scoutWiggle.id).toBe(SCOUT_WIGGLE_ID);
      expect(SCOUT_WIGGLE_ID).toBe('scout-wiggle');

      const handle = registry.create(SCOUT_WIGGLE_ID, createSeededRng(SEED));
      let pureState = seedScoutWiggle(createSeededRng(SEED));

      for (const dt of [0.016, 0.016, 0.25]) {
        const pure = step(pureState, dt);
        expect(handle.step(dt)).toEqual({ x: pure.x, y: pure.y });
        pureState = pure;
      }
    });

    it('seeds the registry-owned entity state from the run rng', () => {
      const registry = new MovementComponentRegistry();
      registry.register(scoutWiggle);

      const handle = registry.create(SCOUT_WIGGLE_ID, createSeededRng(SEED));
      const expected = createSeededRng(SEED)() * Math.PI * 2;

      expect(handle.state['phase']).toBe(expected);
    });

    it('keeps independent registry entities on independent phases', () => {
      const registry = new MovementComponentRegistry();
      registry.register(scoutWiggle);

      const a = registry.create(SCOUT_WIGGLE_ID, createSeededRng(1));
      const b = registry.create(SCOUT_WIGGLE_ID, createSeededRng(2));
      const bPhase = b.state['phase'];

      a.step(0.5);

      expect(b.state['phase']).toBe(bPhase);
    });
  });
});
