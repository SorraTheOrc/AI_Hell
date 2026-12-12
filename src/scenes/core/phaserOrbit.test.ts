/**
 * Phaser orbital movement component tests (AH-0MXCF1DS200380D4).
 *
 * The component is the pure, seeded extraction of the Phaser's orbital
 * motion — the arithmetic formerly inline in `Phaser.applyFormationPosition`:
 *
 * ```ts
 * this._localPhase += dt;
 * const slot = computeOrbitalSlot(
 *   baseX, baseY, this._orbitalPhase, PHASER_ORBITAL_RADIUS,
 *   this._localPhase * PHASER_ORBITAL_SPEED,
 * );
 * this.setPosition(slot.x, slot.y);
 * ```
 *
 * These tests pin the four properties the ACs call out — orbital radius,
 * angular speed, seeded determinism and input-state immutability — and prove
 * numerical parity with the original formula. No Phaser boot, no entity
 * files.
 */

import { describe, expect, it } from 'vitest';

import { createSeededRng } from '../../core/rng';
import { MovementComponentRegistry } from './movementComponent';
import {
  PHASER_ORBIT_ID,
  PHASER_ORBIT_RADIUS_PX,
  PHASER_ORBIT_SPEED_RAD_PER_SECOND,
  phaserOrbit,
  seedPhaserOrbit,
  step,
  type PhaserOrbitState,
} from './phaserOrbit';

const SEED = 0x5eed;

/**
 * Faithful reference implementation of the original Phaser orbit
 * (`Phaser.applyFormationPosition` followed by `formationSlot`): keep the
 * seeded start angle fixed, accumulate elapsed time, and sample
 * `phase + elapsed * speed` on the orbit ring.
 *
 * Returns offsets around the formation centre (the original passed the base
 * into `computeOrbitalSlot`, which is linear in the base, so subtracting it
 * leaves exactly this ring offset).
 */
function originalPhaserOrbitOffsets(
  initialPhase: number,
  steps: readonly number[],
): { x: number; y: number }[] {
  let localPhase = 0;
  return steps.map((dt) => {
    localPhase += dt;
    const angle =
      initialPhase + localPhase * PHASER_ORBIT_SPEED_RAD_PER_SECOND;
    return {
      x: PHASER_ORBIT_RADIUS_PX * Math.cos(angle),
      y: PHASER_ORBIT_RADIUS_PX * Math.sin(angle),
    };
  });
}

describe('phaserOrbit', () => {
  describe('seeding', () => {
    it('seeds the phase deterministically from the rng (same seed → same state)', () => {
      expect(seedPhaserOrbit(createSeededRng(SEED))).toEqual(
        seedPhaserOrbit(createSeededRng(SEED)),
      );
    });

    it('draws the initial phase as `rng() * 2π`, like the seeded-movement convention', () => {
      // Independent replay of the draw so the assertion is not the code's
      // own expression: the first rng value times a full turn.
      const expected = createSeededRng(SEED)() * Math.PI * 2;
      const state = seedPhaserOrbit(createSeededRng(SEED));

      expect(state.phase).toBe(expected);
      expect(state.phase).toBeGreaterThanOrEqual(0);
      expect(state.phase).toBeLessThan(Math.PI * 2);
    });

    it('produces deterministic motion for the same seed', () => {
      const steps = [0.016, 0.016, 0.25, 1 / 60, 2];

      const run = (seed: number): number[][] => {
        let state = seedPhaserOrbit(createSeededRng(seed));
        return steps.map((dt) => {
          const next = step(state, dt);
          state = next;
          return [next.x, next.y];
        });
      };

      expect(run(SEED)).toEqual(run(SEED));
    });

    it('diverges for different seeds (the start angle really comes from the rng)', () => {
      const first = seedPhaserOrbit(createSeededRng(SEED));
      const second = seedPhaserOrbit(createSeededRng(SEED + 1));

      expect(first.phase).not.toBe(second.phase);
    });
  });

  describe('orbital radius', () => {
    it('keeps every sampled offset exactly on the 80 px ring', () => {
      expect(PHASER_ORBIT_RADIUS_PX).toBe(80);

      let state: PhaserOrbitState = { phase: 0 };
      for (let i = 0; i < 32; i += 1) {
        const next = step(state, 0.1);
        expect(Math.hypot(next.x, next.y)).toBeCloseTo(
          PHASER_ORBIT_RADIUS_PX,
          12,
        );
        state = next;
      }
    });

    it('starts one radius directly right of the centre at phase 0 and dt 0', () => {
      const result = step({ phase: 0 }, 0);

      expect(result.x).toBeCloseTo(PHASER_ORBIT_RADIUS_PX, 12);
      expect(result.y).toBeCloseTo(0, 12);
    });

    it('never exceeds the radius on either axis over a full turn', () => {
      let state: PhaserOrbitState = { phase: 0 };
      for (let i = 0; i < 720; i += 1) {
        const next = step(state, 0.001);
        expect(Math.abs(next.x)).toBeLessThanOrEqual(PHASER_ORBIT_RADIUS_PX);
        expect(Math.abs(next.y)).toBeLessThanOrEqual(PHASER_ORBIT_RADIUS_PX);
        state = next;
      }
    });
  });

  describe('angular speed', () => {
    it('advances the phase at 0.4 rad/s', () => {
      expect(PHASER_ORBIT_SPEED_RAD_PER_SECOND).toBe(0.4);

      expect(step({ phase: 0 }, 0.5).phase).toBeCloseTo(0.2, 12);
      expect(step({ phase: 1 }, 2).phase).toBeCloseTo(1.8, 12);
      // dt = 0 keeps the phase put, matching the original `dt * speed` term.
      expect(step({ phase: 0.7 }, 0).phase).toBe(0.7);
    });

    it('advances the phase before sampling (matches the original ordering)', () => {
      // A quarter turn of advance must land on the 90° point, not on 0°.
      const quarterTurnSeconds =
        Math.PI / 2 / PHASER_ORBIT_SPEED_RAD_PER_SECOND;
      const result = step({ phase: 0 }, quarterTurnSeconds);

      expect(result.x).toBeCloseTo(0, 9);
      expect(result.y).toBeCloseTo(PHASER_ORBIT_RADIUS_PX, 9);
    });

    it('completes a full orbit in 2π / 0.4 seconds', () => {
      const start = step({ phase: 0.7 }, 0);
      const afterPeriod = step(
        { phase: 0.7 },
        (Math.PI * 2) / PHASER_ORBIT_SPEED_RAD_PER_SECOND,
      );

      expect(afterPeriod.x).toBeCloseTo(start.x, 12);
      expect(afterPeriod.y).toBeCloseTo(start.y, 12);
    });
  });

  describe('state purity', () => {
    it('does not mutate the input state', () => {
      const state: PhaserOrbitState = Object.freeze({ phase: 0.7 });

      expect(() => step(state, 0.016)).not.toThrow();
      expect(state).toEqual({ phase: 0.7 });
    });

    it('returns a fresh result object rather than aliasing the input', () => {
      const state: PhaserOrbitState = { phase: 0.2 };
      const result = step(state, 0.1);

      expect(result).not.toBe(state);
      expect(result.phase).not.toBe(state.phase);
    });

    it('threads phase only through the returned state — independent states do not interfere', () => {
      const a0: PhaserOrbitState = { phase: 0.1 };
      const b0: PhaserOrbitState = { phase: 2.9 };

      const a1 = step(a0, 0.3);
      const b1 = step(b0, 0.3);

      expect(a1.phase).toBeCloseTo(0.1 + 0.4 * 0.3, 12);
      expect(b1.phase).toBeCloseTo(2.9 + 0.4 * 0.3, 12);
      expect(a0.phase).toBe(0.1);
      expect(b0.phase).toBe(2.9);
    });
  });

  describe('parity with the original Phaser orbital movement', () => {
    it('matches `Phaser.applyFormationPosition` within numerical precision', () => {
      const steps = [0.016, 0.033, 1 / 60, 0.25, 1];
      const initialPhase = seedPhaserOrbit(createSeededRng(SEED)).phase;
      const expected = originalPhaserOrbitOffsets(initialPhase, steps);

      let state: PhaserOrbitState = { phase: initialPhase };
      steps.forEach((dt, index) => {
        const result = step(state, dt);
        expect(result.x).toBeCloseTo(expected[index].x, 9);
        expect(result.y).toBeCloseTo(expected[index].y, 9);
        state = result;
      });
    });

    it('composes with a formation base exactly as the original did', () => {
      const baseX = 100;
      const baseY = 50;
      const steps = [0.25, 0.5, 1];
      const initialPhase = 0; // phase 0 sits one radius to the right
      const expected = originalPhaserOrbitOffsets(initialPhase, steps);

      let state: PhaserOrbitState = { phase: initialPhase };
      steps.forEach((dt, index) => {
        const result = step(state, dt);
        // The caller adds its formation centre, exactly as the original
        // passed the base into `computeOrbitalSlot`.
        expect(baseX + result.x).toBeCloseTo(baseX + expected[index].x, 9);
        expect(baseY + result.y).toBeCloseTo(baseY + expected[index].y, 9);
        state = result;
      });
    });
  });

  describe('MovementComponent registration', () => {
    it('registers under its stable id and steps identically to the pure step', () => {
      const registry = new MovementComponentRegistry();
      registry.register(phaserOrbit);

      expect(phaserOrbit.id).toBe(PHASER_ORBIT_ID);
      expect(PHASER_ORBIT_ID).toBe('phaser-orbit');

      const handle = registry.create(PHASER_ORBIT_ID, createSeededRng(SEED));
      let pureState = seedPhaserOrbit(createSeededRng(SEED));

      for (const dt of [0.016, 0.016, 0.25]) {
        const pure = step(pureState, dt);
        expect(handle.step(dt)).toEqual({ x: pure.x, y: pure.y });
        pureState = pure;
      }
    });

    it('reseeds its phase deterministically on swap (no stale orbit angle)', () => {
      const registry = new MovementComponentRegistry();
      registry.register(phaserOrbit);

      const rng = createSeededRng(SEED);
      const firstSeed = rng() * Math.PI * 2;
      const secondSeed = rng() * Math.PI * 2;

      const handle = registry.create(PHASER_ORBIT_ID, createSeededRng(SEED));
      expect(handle.state['phase']).toBe(firstSeed);

      handle.step(0.5);
      const swapped = registry.swap(handle.entityId, PHASER_ORBIT_ID);

      // A swap replaces the state with a fresh draw from the retained rng,
      // so the pre-swap orbit angle cannot leak across.
      expect(swapped.state['phase']).toBe(secondSeed);
      expect(swapped.step(0).x).toBeCloseTo(
        step({ phase: secondSeed }, 0).x,
        12,
      );
    });
  });
});
