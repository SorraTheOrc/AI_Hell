/**
 * Swarm cluster drift movement component tests (AH-0MXCF1X190019K29).
 *
 * The component is the pure, seeded extraction of the Swarm's chaotic
 * cluster motion — the block formerly inline in
 * `Swarm.applyFormationPosition`:
 *
 * ```ts
 * this.clusterDriftPhase += dt * CLUSTER_PHASE_SPEED;
 * if (this.nextSplitTime <= 0) {
 *   this.clusterBias = this.clusterBias * (-0.7 + this._rng() * 0.4);
 *   this.nextSplitTime = 1.5 + this._rng() * 3;
 * }
 * this.nextSplitTime -= dt;
 * const driftX =
 *   Math.sin(this.clusterDriftPhase + this.clusterPhase) * spacingX * 0.3 +
 *   this.clusterBias * spacingX * 0.2;
 * const driftY =
 *   Math.cos(this.clusterDriftPhase * 1.37 + this.clusterPhase) *
 *   spacingY * 0.25;
 * ```
 *
 * These tests pin the properties the ACs call out — drift frequencies,
 * split/rejoin cadence, seeded determinism and numerical parity with the
 * original Swarm movement — plus state purity. No Phaser boot, no entity
 * files.
 */

import { describe, expect, it } from 'vitest';

import { createSeededRng } from '../../core/rng';
import {
  SWARM_CLUSTER_COUNT,
  SWARM_CLUSTER_MAX_SPREAD,
  SWARM_CLUSTER_PHASE_JITTER_RADIANS,
  SWARM_CLUSTER_PHASE_SPEED_RAD_PER_SECOND,
  SWARM_DRIFT_BIAS_SPACING_FACTOR,
  SWARM_DRIFT_X_SPACING_FACTOR,
  SWARM_DRIFT_Y_FREQUENCY,
  SWARM_DRIFT_Y_SPACING_FACTOR,
  SWARM_RESPLIT_BASE_SECONDS,
  SWARM_RESPLIT_RANGE_SECONDS,
  SWARM_SPLIT_DECAY_BASE,
  SWARM_SPLIT_DECAY_RANGE,
  SWARM_SPLIT_INITIAL_BASE_SECONDS,
  SWARM_SPLIT_INITIAL_RANGE_SECONDS,
  seedSwarmClusterDrift,
  step,
  type SwarmClusterDriftState,
} from './swarmClusterDrift';

const SEED = 0x5eed;
const CLUSTER_INDEX = 1;
const SPACING_X = 42;
const SPACING_Y = 36;

/**
 * Faithful reference implementation of the original Swarm movement
 * (`Swarm`'s constructor seeding plus `applyFormationPosition`), with the
 * constants written out as literals so the assertion never restates the
 * module's own expressions.
 *
 * The rng draw order matches the entity exactly: `nextSplitTime` is a field
 * initialiser (so it is drawn first), then the constructor draws the phase
 * jitter and finally the bias.
 */
function originalSwarmDrift(
  seed: number,
  clusterIndex: number,
  frames: readonly { dt: number; spacingX: number; spacingY: number }[],
): { x: number; y: number; clusterBias: number; nextSplitTime: number }[] {
  const rng = createSeededRng(seed);
  let nextSplitTime = 1 + rng() * 2;
  const clusterPhase = clusterIndex * ((Math.PI * 2) / 3) + rng() * 0.3;
  let clusterBias = (rng() - 0.5) * 1.25;
  let clusterDriftPhase = 0;
  const out: {
    x: number;
    y: number;
    clusterBias: number;
    nextSplitTime: number;
  }[] = [];

  for (const { dt, spacingX, spacingY } of frames) {
    clusterDriftPhase += dt * 0.7;
    if (nextSplitTime <= 0) {
      clusterBias = clusterBias * (-0.7 + rng() * 0.4);
      nextSplitTime = 1.5 + rng() * 3;
    }
    nextSplitTime -= dt;

    const driftX =
      Math.sin(clusterDriftPhase + clusterPhase) * spacingX * 0.3 +
      clusterBias * spacingX * 0.2;
    const driftY =
      Math.cos(clusterDriftPhase * 1.37 + clusterPhase) * spacingY * 0.25;

    out.push({ x: driftX, y: driftY, clusterBias, nextSplitTime });
  }

  return out;
}

/** A state with no bias term, so only the two oscillators drive the offset. */
function oscillatorOnlyState(
  clusterPhase = 0.4,
): SwarmClusterDriftState {
  return {
    clusterDriftPhase: 0,
    clusterBias: 0,
    clusterPhase,
    nextSplitTime: Number.POSITIVE_INFINITY,
  };
}

describe('swarmClusterDrift', () => {
  describe('seeding', () => {
    it('produces the same state for the same seed', () => {
      expect(
        seedSwarmClusterDrift(createSeededRng(SEED), CLUSTER_INDEX),
      ).toEqual(seedSwarmClusterDrift(createSeededRng(SEED), CLUSTER_INDEX));
    });

    it('draws nextSplitTime, phase jitter then bias — the entity draw order', () => {
      // Replay the three draws on a second rng so the expected values are
      // computed independently of the implementation.
      const replay = createSeededRng(SEED);
      const expectedSplit = 1 + replay() * 2;
      const expectedPhase = CLUSTER_INDEX * ((Math.PI * 2) / 3) + replay() * 0.3;
      const expectedBias = (replay() - 0.5) * 1.25;

      const state = seedSwarmClusterDrift(
        createSeededRng(SEED),
        CLUSTER_INDEX,
      );

      expect(state.nextSplitTime).toBe(expectedSplit);
      expect(state.clusterPhase).toBe(expectedPhase);
      expect(state.clusterBias).toBe(expectedBias);
      expect(state.clusterDriftPhase).toBe(0);
    });

    it('starts nextSplitTime in [1, 3) seconds', () => {
      for (let clusterIndex = 0; clusterIndex < SWARM_CLUSTER_COUNT; clusterIndex += 1) {
        for (let seed = 1; seed <= 25; seed += 1) {
          const state = seedSwarmClusterDrift(createSeededRng(seed), clusterIndex);
          expect(state.nextSplitTime).toBeGreaterThanOrEqual(1);
          expect(state.nextSplitTime).toBeLessThan(3);
        }
      }
    });

    it('spaces cluster phases a turn apart so clusters weave differently', () => {
      // The structural draw is `clusterIndex * 2π / 3` plus at most 0.3 rad
      // of jitter, so consecutive clusters never share a phase band.
      const phases = [0, 1, 2].map(
        (clusterIndex) =>
          seedSwarmClusterDrift(createSeededRng(SEED), clusterIndex).clusterPhase,
      );

      expect(phases[1] - phases[0]).toBeGreaterThan((Math.PI * 2) / 3 - 0.3);
      expect(phases[2] - phases[1]).toBeGreaterThan((Math.PI * 2) / 3 - 0.3);
    });

    it('keeps the initial bias within the maximum cluster spread', () => {
      for (let seed = 1; seed <= 100; seed += 1) {
        const { clusterBias } = seedSwarmClusterDrift(createSeededRng(seed), 0);
        expect(Math.abs(clusterBias)).toBeLessThanOrEqual(
          SWARM_CLUSTER_MAX_SPREAD / 2,
        );
      }
    });

    it('defaults to the first cluster when no index is supplied', () => {
      expect(seedSwarmClusterDrift(createSeededRng(SEED))).toEqual(
        seedSwarmClusterDrift(createSeededRng(SEED), 0),
      );
    });
  });

  describe('cluster drift frequencies', () => {
    it('advances the drift phase at 0.7 rad/s', () => {
      expect(SWARM_CLUSTER_PHASE_SPEED_RAD_PER_SECOND).toBe(0.7);

      const state = oscillatorOnlyState();
      expect(step(state, 0.5, SPACING_X, SPACING_Y, createSeededRng(SEED)).clusterDriftPhase)
        .toBeCloseTo(0.35, 12);
      expect(step(state, 0, SPACING_X, SPACING_Y, createSeededRng(SEED)).clusterDriftPhase)
        .toBe(0);
    });

    it('oscillates x as sin(phase + clusterPhase) at 0.3 × spacingX', () => {
      const state = oscillatorOnlyState(0);

      // Pick dt so the advanced phase lands exactly on π/2.
      const dt = Math.PI / 2 / SWARM_CLUSTER_PHASE_SPEED_RAD_PER_SECOND;
      const result = step(state, dt, SPACING_X, SPACING_Y, createSeededRng(SEED));

      expect(SWARM_DRIFT_X_SPACING_FACTOR).toBe(0.3);
      expect(result.x).toBeCloseTo(SPACING_X * 0.3, 12);
    });

    it('oscillates y at 1.37 × the x frequency', () => {
      expect(SWARM_DRIFT_Y_FREQUENCY).toBe(1.37);

      // At the same phase, y samples cos(1.37 × phase) — a frequency the x
      // term never follows, which is what keeps the path chaotic-looking.
      const phase = 0.9;
      const dt = phase / SWARM_CLUSTER_PHASE_SPEED_RAD_PER_SECOND;
      const state = oscillatorOnlyState(0);

      const result = step(state, dt, SPACING_X, SPACING_Y, createSeededRng(SEED));

      expect(SWARM_DRIFT_Y_SPACING_FACTOR).toBe(0.25);
      expect(result.y).toBeCloseTo(
        Math.cos(phase * 1.37) * SPACING_Y * 0.25,
        12,
      );
    });

    it('takes 2π / (0.7 × 1.37) seconds for y to complete a cycle', () => {
      const state = oscillatorOnlyState(0.7);
      const period = (Math.PI * 2) / (SWARM_CLUSTER_PHASE_SPEED_RAD_PER_SECOND * SWARM_DRIFT_Y_FREQUENCY);

      const start = step(state, 0.001, SPACING_X, SPACING_Y, createSeededRng(SEED));
      const afterPeriod = step(state, 0.001 + period, SPACING_X, SPACING_Y, createSeededRng(SEED));

      expect(afterPeriod.y).toBeCloseTo(start.y, 12);
      expect(afterPeriod.x).not.toBeCloseTo(start.x, 6);
    });

    it('stays within the documented drift amplitudes', () => {
      const state = oscillatorOnlyState();
      const maxX = SPACING_X * SWARM_DRIFT_X_SPACING_FACTOR;
      const maxY = SPACING_Y * SWARM_DRIFT_Y_SPACING_FACTOR;
      let next = state;

      for (let i = 0; i < 1440; i += 1) {
        const result = step(next, 0.001, SPACING_X, SPACING_Y, createSeededRng(SEED));

        expect(Math.abs(result.x)).toBeLessThanOrEqual(maxX + 1e-9);
        expect(Math.abs(result.y)).toBeLessThanOrEqual(maxY + 1e-9);
        next = result;
      }
    });

    it('applies the bias term as clusterBias × spacingX × 0.2', () => {
      expect(SWARM_DRIFT_BIAS_SPACING_FACTOR).toBe(0.2);

      const state: SwarmClusterDriftState = {
        ...oscillatorOnlyState(0),
        clusterBias: 0.5,
      };
      const result = step(state, 0, SPACING_X, SPACING_Y, createSeededRng(SEED));

      expect(result.x).toBeCloseTo(0.5 * SPACING_X * 0.2, 12);
    });
  });

  describe('split/rejoin cadence', () => {
    it('does not split while nextSplitTime is positive', () => {
      const rng = createSeededRng(SEED);
      const state: SwarmClusterDriftState = {
        ...oscillatorOnlyState(),
        clusterBias: 0.4,
        nextSplitTime: 0.5,
      };

      const result = step(state, 0.2, SPACING_X, SPACING_Y, rng);
      expect(result.clusterBias).toBe(0.4);
      expect(result.nextSplitTime).toBeCloseTo(0.3, 12);
    });

    it('splits on the first frame after the countdown reaches zero', () => {
      // The entity checks the countdown before decrementing, so crossing
      // zero mid-step only fires the split on the following frame.
      const state: SwarmClusterDriftState = {
        ...oscillatorOnlyState(),
        nextSplitTime: 0.05,
      };

      const crossing = step(state, 0.1, SPACING_X, SPACING_Y, createSeededRng(SEED));
      expect(crossing.nextSplitTime).toBeCloseTo(-0.05, 12);

      const split = step(crossing, 0.016, SPACING_X, SPACING_Y, createSeededRng(SEED));
      expect(split.nextSplitTime).toBeGreaterThanOrEqual(
        SWARM_RESPLIT_BASE_SECONDS - 0.016 - 1e-9,
      );
      expect(split.nextSplitTime).toBeLessThan(
        SWARM_RESPLIT_BASE_SECONDS + SWARM_RESPLIT_RANGE_SECONDS,
      );
    });

    it('decays the bias on a split and re-arms the 1.5–4.5 s countdown', () => {
      expect(SWARM_SPLIT_DECAY_BASE).toBe(-0.7);
      expect(SWARM_SPLIT_DECAY_RANGE).toBe(0.4);
      expect(SWARM_RESPLIT_BASE_SECONDS).toBe(1.5);
      expect(SWARM_RESPLIT_RANGE_SECONDS).toBe(3);

      const rng = createSeededRng(SEED);
      const state: SwarmClusterDriftState = {
        ...oscillatorOnlyState(),
        clusterBias: 0.8,
        nextSplitTime: 0,
      };

      // Replay the two draws the split consumes: decay factor then delay.
      const replay = createSeededRng(SEED);
      const decay = -0.7 + replay() * 0.4;
      const delay = 1.5 + replay() * 3;

      const result = step(state, 0.25, SPACING_X, SPACING_Y, rng);

      expect(result.clusterBias).toBeCloseTo(0.8 * decay, 12);
      expect(Math.abs(result.clusterBias)).toBeLessThan(0.8);
      expect(result.nextSplitTime).toBeCloseTo(delay - 0.25, 12);
      expect(result.nextSplitTime).toBeGreaterThanOrEqual(1.5 - 0.25 - 1e-9);
      expect(result.nextSplitTime).toBeLessThan(4.5);
    });

    it('flips the bias direction on a split', () => {
      let state: SwarmClusterDriftState = {
        ...oscillatorOnlyState(),
        clusterBias: 0.6,
        nextSplitTime: 0,
      };

      const rng = createSeededRng(SEED);
      const result = step(state, 0.016, SPACING_X, SPACING_Y, rng);

      expect(Math.sign(result.clusterBias)).toBe(-Math.sign(state.clusterBias));
      state = result;
      const nextSplit = step(
        { ...state, nextSplitTime: 0 },
        0.016,
        SPACING_X,
        SPACING_Y,
        rng,
      );
      expect(Math.sign(nextSplit.clusterBias)).toBe(-Math.sign(state.clusterBias));
    });

    it('shrinks the split spread over successive splits (decay toward 0)', () => {
      let state: SwarmClusterDriftState = {
        ...oscillatorOnlyState(),
        clusterBias: 0.625,
        nextSplitTime: 0,
      };
      const rng = createSeededRng(SEED);
      let previous = Math.abs(state.clusterBias);

      for (let i = 0; i < 20; i += 1) {
        state = step(state, 0.016, SPACING_X, SPACING_Y, rng);
        const magnitude = Math.abs(state.clusterBias);
        expect(magnitude).toBeLessThan(previous);
        previous = magnitude;
        state = { ...state, nextSplitTime: 0 };
      }
    });

    it('fires exactly once per elapsed countdown — no double splits', () => {
      let state: SwarmClusterDriftState = {
        ...oscillatorOnlyState(),
        clusterBias: 0.5,
        nextSplitTime: 0,
      };
      const rng = createSeededRng(SEED);
      const dt = 1 / 60;
      let splits = 0;
      let previousBias = state.clusterBias;

      // 10 simulated seconds; the 1.5–4.5 s cadence yields 2–7 splits.
      for (let frame = 0; frame < 600; frame += 1) {
        state = step(state, dt, SPACING_X, SPACING_Y, rng);
        if (Math.sign(state.clusterBias) !== Math.sign(previousBias)) {
          splits += 1;
        }
        previousBias = state.clusterBias;
      }

      expect(splits).toBeGreaterThanOrEqual(2);
      expect(splits).toBeLessThanOrEqual(7);
    });
  });

  describe('seeded determinism', () => {
    it('produces identical motion for the same seed and frame sequence', () => {
      const frames = [0.016, 0.016, 0.25, 1 / 60, 0.033, 0.5, 0.016, 1];

      const run = (seed: number) => {
        // One rng for seeding and stepping, exactly as the entity uses
        // `this._rng` for both.
        const rng = createSeededRng(seed);
        let state = seedSwarmClusterDrift(rng, CLUSTER_INDEX);
        return frames.map((dt) => {
          const result = step(state, dt, SPACING_X, SPACING_Y, rng);
          state = result;
          return `${result.x}:${result.y}:${result.clusterBias}`;
        });
      };

      expect(run(SEED)).toEqual(run(SEED));
    });

    it('produces different motion for different seeds', () => {
      const frames = Array.from({ length: 120 }, () => 1 / 60);

      const run = (seed: number) => {
        const rng = createSeededRng(seed);
        let state = seedSwarmClusterDrift(rng, CLUSTER_INDEX);
        const offsets: number[] = [];
        for (const dt of frames) {
          const result = step(state, dt, SPACING_X, SPACING_Y, rng);
          state = result;
          offsets.push(result.x, result.y);
        }
        return offsets;
      };

      expect(run(1)).not.toEqual(run(2));
    });

    it('never consults Math.random', () => {
      const original = Math.random;
      let calls = 0;
      Math.random = () => {
        calls += 1;
        return 0.5;
      };

      try {
        const rng = createSeededRng(SEED);
        let state = seedSwarmClusterDrift(rng, CLUSTER_INDEX);
        for (let i = 0; i < 300; i += 1) {
          state = step(state, 0.016, SPACING_X, SPACING_Y, rng);
        }
      } finally {
        Math.random = original;
      }

      expect(calls).toBe(0);
    });
  });

  describe('state purity', () => {
    it('does not mutate the input state', () => {
      const state = Object.freeze({
        ...oscillatorOnlyState(),
        nextSplitTime: 0,
      });

      expect(() =>
        step(state, 0.016, SPACING_X, SPACING_Y, createSeededRng(SEED)),
      ).not.toThrow();
      expect(state).toEqual({
        ...oscillatorOnlyState(),
        nextSplitTime: 0,
      });
    });

    it('returns a fresh result carrying the advanced state', () => {
      const state = oscillatorOnlyState();
      const result = step(state, 0.1, SPACING_X, SPACING_Y, createSeededRng(SEED));

      expect(result).not.toBe(state);
      expect(result.clusterDriftPhase).toBeCloseTo(0.07, 12);
      expect(result.clusterPhase).toBe(state.clusterPhase);
    });

    it('keeps independent states independent', () => {
      const rng = createSeededRng(SEED);
      const a = oscillatorOnlyState(0.1);
      const b = oscillatorOnlyState(2.9);

      const a1 = step(a, 0.3, SPACING_X, SPACING_Y, rng);
      const b1 = step(b, 0.3, SPACING_X, SPACING_Y, rng);

      expect(a1.clusterDriftPhase).toBeCloseTo(0.21, 12);
      expect(b1.clusterDriftPhase).toBeCloseTo(0.21, 12);
      expect(a.clusterDriftPhase).toBe(0);
      expect(b.clusterDriftPhase).toBe(0);
    });
  });

  describe('parity with the original Swarm movement', () => {
    it('matches `Swarm.applyFormationPosition` within numerical precision', () => {
      const frames = [
        { dt: 0.016, spacingX: SPACING_X, spacingY: SPACING_Y },
        { dt: 0.033, spacingX: 30, spacingY: 50 },
        { dt: 1 / 60, spacingX: 42, spacingY: 36 },
        { dt: 0.25, spacingX: 12, spacingY: 12 },
        { dt: 1, spacingX: 60, spacingY: 20 },
        { dt: 0.016, spacingX: 42, spacingY: 36 },
        { dt: 2, spacingX: 18, spacingY: 55 },
        { dt: 0.4, spacingX: 25, spacingY: 25 },
      ];
      const expected = originalSwarmDrift(SEED, CLUSTER_INDEX, frames);

      // One rng for the whole run, exactly as the entity uses `this._rng`
      // for both seeding and split draws.
      const rng = createSeededRng(SEED);
      let state: SwarmClusterDriftState = seedSwarmClusterDrift(
        rng,
        CLUSTER_INDEX,
      );

      frames.forEach(({ dt, spacingX, spacingY }, index) => {
        const result = step(state, dt, spacingX, spacingY, rng);
        state = result;

        expect(result.x).toBeCloseTo(expected[index].x, 12);
        expect(result.y).toBeCloseTo(expected[index].y, 12);
        expect(result.clusterBias).toBeCloseTo(expected[index].clusterBias, 12);
        expect(result.nextSplitTime).toBeCloseTo(
          expected[index].nextSplitTime,
          12,
        );
      });
    });

    it('matches the original across a long seeded run including splits', () => {
      const dt = 1 / 60;
      const frames = Array.from({ length: 1800 }, () => ({
        dt,
        spacingX: SPACING_X,
        spacingY: SPACING_Y,
      }));
      const expected = originalSwarmDrift(SEED, 2, frames);

      const rng = createSeededRng(SEED);
      let state: SwarmClusterDriftState = seedSwarmClusterDrift(rng, 2);

      frames.forEach((frame, index) => {
        const result = step(state, frame.dt, frame.spacingX, frame.spacingY, rng);
        state = result;
        expect(result.x).toBeCloseTo(expected[index].x, 10);
        expect(result.y).toBeCloseTo(expected[index].y, 10);
      });
    });
  });

  describe('module constants', () => {
    it('mirrors the original Swarm tuning values', () => {
      expect(SWARM_CLUSTER_COUNT).toBe(3);
      expect(SWARM_CLUSTER_MAX_SPREAD).toBe(1.25);
      expect(SWARM_CLUSTER_PHASE_JITTER_RADIANS).toBe(0.3);
      expect(SWARM_SPLIT_INITIAL_BASE_SECONDS).toBe(1);
      expect(SWARM_SPLIT_INITIAL_RANGE_SECONDS).toBe(2);
    });
  });
});
