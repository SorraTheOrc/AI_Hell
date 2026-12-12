/**
 * Tank hold/move movement component tests (AH-0MXCF0V9J0066U0W).
 *
 * The component is the pure, seeded extraction of the Tank's formation
 * movement — the hold/move cadence and slow drift formerly inline in
 * `Tank.applyFormationPosition`:
 *
 * ```ts
 * this._holdTimer += dt;
 * this._driftPhase += dt * 0.5;
 * const bobX = Math.cos(this._driftPhase * 0.7) * 2;
 * if (this._holdTimer >= this._moveInterval) {
 *   this._holdTimer = 0;
 *   this._directionX = this._rng() < 0.5 ? -1 : 1;
 *   this._moveInterval = 2 + this._rng();
 * }
 * const slowX = this._directionX * 18 * 0.3 * dt;
 * this.setPosition(base.x + bobX + slowX, base.y);
 * ```
 *
 * These tests pin the four properties the ACs call out — bob amplitude,
 * hold/move cadence timing, direction switching and seeded determinism —
 * and prove numerical parity with the original formula. No Phaser boot, no
 * entity files.
 */

import { describe, expect, it } from 'vitest';

import { createSeededRng } from '../../core/rng';
import { MovementComponentRegistry, type MovementRng } from './movementComponent';
import {
  TANK_BOB_AMPLITUDE_PX,
  TANK_DRIFT_PHASE_RATE,
  TANK_FORMATION_DRIFT_SPEED,
  TANK_HOLD_MOVE_ID,
  TANK_HOLD_POSITION_SECONDS,
  createTankHoldMoveState,
  step,
  tankHoldMove,
  type TankHoldMoveState,
} from './tankHoldMove';

const SEED = 0x7a17;

/**
 * Faithful reference implementation of the original Tank movement
 * (`Tank.applyFormationPosition`): fixed initial state, then each frame
 * advance the hold timer and drift phase, read the bob, and — when the
 * hold timer reaches the move interval — reset it and draw a new
 * horizontal direction and 2–3 s interval from the run rng.
 */
function originalTankMovementX(
  seed: number,
  steps: readonly number[],
): { xs: number[]; switches: number } {
  const rng = createSeededRng(seed);
  let holdTimer = 0;
  let moveInterval = 2.5;
  let driftPhase = 0;
  let directionX = 1;
  let switches = 0;
  const xs: number[] = [];

  for (const dt of steps) {
    holdTimer += dt;
    driftPhase += dt * 0.5;
    const bobX = Math.cos(driftPhase * 0.7) * 2;
    if (holdTimer >= moveInterval) {
      holdTimer = 0;
      directionX = rng() < 0.5 ? -1 : 1;
      moveInterval = 2 + rng();
      switches += 1;
    }
    const slowX = directionX * 18 * 0.3 * dt;
    xs.push(bobX + slowX);
  }

  return { xs, switches };
}

/** Runs the component over `steps`, threading the returned state. */
function runComponent(seed: number, steps: readonly number[]): number[] {
  const rng = createSeededRng(seed);
  let state = createTankHoldMoveState();
  const xs: number[] = [];

  for (const dt of steps) {
    const next = step(state, dt, rng);
    xs.push(next.x);
    state = next;
  }

  return xs;
}

/** rng that replays a fixed draw sequence and records how often it is called. */
function queuedRng(values: readonly number[]): { rng: MovementRng; calls: number[] } {
  const queue = [...values];
  const calls: number[] = [];
  const rng: MovementRng = () => {
    const value = queue.shift();
    if (value === undefined) throw new Error('queuedRng: ran out of draws');
    calls.push(value);
    return value;
  };
  return { rng, calls };
}

describe('tankHoldMove', () => {
  describe('initial state', () => {
    it('matches the original Tank defaults', () => {
      expect(createTankHoldMoveState()).toEqual({
        holdTimer: 0,
        driftPhase: 0,
        directionX: 1,
        moveInterval: TANK_HOLD_POSITION_SECONDS,
      });
      expect(TANK_HOLD_POSITION_SECONDS).toBe(2.5);
    });

    it('returns a fresh state object on every call', () => {
      const a = createTankHoldMoveState();
      const b = createTankHoldMoveState();

      expect(a).not.toBe(b);
      a.holdTimer = 1;
      expect(b.holdTimer).toBe(0);
    });
  });

  describe('idle bob', () => {
    it('reaches exactly ±2 px on x at the cosine peaks', () => {
      const rng: MovementRng = () => 0.25;
      const peak = step({ holdTimer: 0, driftPhase: 0, directionX: 1, moveInterval: 2.5 }, 0, rng);
      const trough = step(
        { holdTimer: 0, driftPhase: Math.PI / 0.7, directionX: 1, moveInterval: 2.5 },
        0,
        rng,
      );

      expect(TANK_BOB_AMPLITUDE_PX).toBe(2);
      expect(peak.x).toBe(2);
      expect(trough.x).toBeCloseTo(-2, 12);
    });

    it('advances the drift phase at 0.5 rad/s and applies the 0.7 frequency term', () => {
      const rng: MovementRng = () => 0.25;
      const state: TankHoldMoveState = {
        holdTimer: 0,
        driftPhase: 0.3,
        directionX: 1,
        moveInterval: 2.5,
      };

      const next = step(state, 2, rng);

      expect(next.driftPhase).toBeCloseTo(0.3 + 2 * TANK_DRIFT_PHASE_RATE, 12);
      const expectedBob = Math.cos((0.3 + 2 * TANK_DRIFT_PHASE_RATE) * 0.7) * 2;
      expect(next.x).toBeCloseTo(expectedBob + TANK_FORMATION_DRIFT_SPEED * 0.3 * 2, 12);
    });

    it('offsets y by zero — the bob and drift are x-only', () => {
      const rng: MovementRng = () => 0.25;
      let state = createTankHoldMoveState();

      for (const dt of [0, 0.016, 0.25, 1, 2.5]) {
        const next = step(state, dt, rng);
        expect(next.y).toBe(0);
        state = next;
      }
    });
  });

  describe('hold/move cadence', () => {
    it('holds position until the move interval elapses', () => {
      const { rng, calls } = queuedRng([0.9, 0.5]);
      const state = createTankHoldMoveState();

      const afterOne = step(state, 1, rng);
      const afterTwo = step(afterOne, 1, rng);
      const afterTwoFortyNine = step(afterTwo, 0.49, rng);

      expect(afterTwoFortyNine.holdTimer).toBeCloseTo(2.49, 12);
      expect(afterTwoFortyNine.directionX).toBe(1);
      expect(afterTwoFortyNine.moveInterval).toBe(TANK_HOLD_POSITION_SECONDS);
      expect(calls).toEqual([]); // no direction/interval draw while holding
    });

    it('resets the hold timer and draws a new interval when the cadence fires', () => {
      const { rng, calls } = queuedRng([0.9, 0.5]);
      const state = createTankHoldMoveState();

      const afterTwo = step(step(state, 1, rng), 1, rng);
      // 2.5 s exactly — `>=` fires the cadence, matching the original.
      const fired = step(afterTwo, 0.5, rng);

      expect(fired.holdTimer).toBe(0);
      expect(fired.moveInterval).toBe(2.5); // 2 + 0.5
      expect(calls).toEqual([0.9, 0.5]); // exactly two draws per switch
    });

    it('fires on the first frame at or beyond the interval (>= boundary)', () => {
      const { rng, calls } = queuedRng([0.1, 0.7]);
      const state = createTankHoldMoveState();

      // Overshoot the 2.5 s interval in one long frame.
      const fired = step(state, 3.1, rng);

      expect(fired.holdTimer).toBe(0);
      expect(calls).toHaveLength(2);
    });

    it('draws the interval inside the 2–3 s range on every switch', () => {
      const rng = createSeededRng(SEED);
      let state = createTankHoldMoveState();

      for (let i = 0; i < 40; i += 1) {
        const next = step(state, 3, rng);
        state = next;
        // Each 3 s frame always crosses any interval in [2, 3).
        expect(state.holdTimer).toBe(0);
        expect(state.moveInterval).toBeGreaterThanOrEqual(2);
        expect(state.moveInterval).toBeLessThan(3);
      }
    });
  });

  describe('direction switching', () => {
    it('picks -1 when the direction draw is below 0.5', () => {
      const { rng } = queuedRng([0.2, 0.0]);
      const next = step(createTankHoldMoveState(), 2.5, rng);

      expect(next.directionX).toBe(-1);
      expect(next.moveInterval).toBe(2);
    });

    it('picks +1 when the direction draw is at or above 0.5', () => {
      const { rng } = queuedRng([0.5, 0.9]);
      const next = step(createTankHoldMoveState(), 2.5, rng);

      expect(next.directionX).toBe(1);
      expect(next.moveInterval).toBeCloseTo(2.9, 12);
    });

    it('switches direction again on the next cadence and drifts the other way', () => {
      const { rng, calls } = queuedRng([0.2, 0.0, 0.8, 0.1]);
      const first = step(createTankHoldMoveState(), 2.5, rng); // → -1, 2.0 s
      const second = step(first, 2, rng); // → +1, 2.1 s

      expect(first.directionX).toBe(-1);
      expect(second.directionX).toBe(1);
      expect(calls).toHaveLength(4); // two draws per switch
    });
  });

  describe('drift', () => {
    it('adds directionX * TANK_FORMATION_DRIFT_SPEED * 0.3 * dt to x', () => {
      const dt = 1;
      // Choose the phase so the advanced bob is cos(π/2) ≈ 0, isolating drift.
      const driftPhase = Math.PI / 1.4 - TANK_DRIFT_PHASE_RATE * dt;
      const rng: MovementRng = () => 0.25;

      const right = step({ holdTimer: 0, driftPhase, directionX: 1, moveInterval: 2.5 }, dt, rng);
      const left = step({ holdTimer: 0, driftPhase, directionX: -1, moveInterval: 2.5 }, dt, rng);

      expect(TANK_FORMATION_DRIFT_SPEED).toBe(18);
      expect(right.x).toBeCloseTo(18 * 0.3, 12); // +5.4 px
      expect(left.x).toBeCloseTo(-18 * 0.3, 12); // -5.4 px
    });

    it('scales the drift with dt', () => {
      const rng: MovementRng = () => 0.25;
      const state: TankHoldMoveState = {
        holdTimer: 0,
        driftPhase: Math.PI / 0.7, // bob = -2 at the current phase
        directionX: 1,
        moveInterval: 2.5,
      };

      const next = step(state, 0.5, rng);
      const expectedBob = Math.cos((state.driftPhase + 0.5 * TANK_DRIFT_PHASE_RATE) * 0.7) * 2;

      expect(next.x).toBeCloseTo(expectedBob + 18 * 0.3 * 0.5, 12);
    });
  });

  describe('determinism', () => {
    it('produces identical motion for the same seed, including cadence switches', () => {
      const steps = [
        ...Array.from({ length: 240 }, () => 1 / 60), // 4 s — crosses at least one switch
        0.25,
        1,
        0.016,
      ];

      const first = runComponent(SEED, steps);
      const second = runComponent(SEED, steps);

      expect(first).toEqual(second);
      expect(originalTankMovementX(SEED, steps).switches).toBeGreaterThan(0);
    });

    it('threads state without hidden module-level state — two runs interleave independently', () => {
      const aRng = createSeededRng(1);
      const bRng = createSeededRng(2);
      const a = createTankHoldMoveState();
      const b = createTankHoldMoveState();

      // Interleave the two runs; each must be unaffected by the other's ticks.
      const a1 = step(a, 0.75, aRng);
      const b1 = step(b, 0.75, bRng);
      const b2 = step(b1, 0.75, bRng);
      const a2 = step(a1, 0.75, aRng);

      const soloA = runComponent(1, [0.75, 0.75]);
      const soloB = runComponent(2, [0.75, 0.75]);

      expect([a1.x, a2.x]).toEqual(soloA);
      expect([b1.x, b2.x]).toEqual(soloB);
    });
  });

  describe('state purity', () => {
    it('does not mutate the input state', () => {
      const state: TankHoldMoveState = Object.freeze({
        holdTimer: 2.4,
        driftPhase: 0.7,
        directionX: -1,
        moveInterval: 2.5,
      });

      expect(() => step(state, 0.2, createSeededRng(SEED))).not.toThrow();
      expect(state).toEqual({ holdTimer: 2.4, driftPhase: 0.7, directionX: -1, moveInterval: 2.5 });
    });

    it('returns a fresh object rather than aliasing the input', () => {
      const state = createTankHoldMoveState();
      const next = step(state, 0.1, createSeededRng(SEED));

      expect(next).not.toBe(state);
      expect(next.holdTimer).not.toBe(state.holdTimer);
    });
  });

  describe('parity with the original Tank movement', () => {
    it('matches `Tank.applyFormationPosition` within numerical precision', () => {
      const steps = [
        ...Array.from({ length: 180 }, () => 1 / 60), // 3 s
        ...Array.from({ length: 5 }, () => 0.5), // long frames across switches
        0.016,
        0,
        1.25,
        ...Array.from({ length: 240 }, () => 0.033),
      ];
      const expected = originalTankMovementX(SEED, steps);
      const actual = runComponent(SEED, steps);

      expect(expected.switches).toBeGreaterThanOrEqual(2);
      expect(actual).toHaveLength(expected.xs.length);
      actual.forEach((x, index) => {
        expect(x).toBeCloseTo(expected.xs[index], 12);
      });
    });

    it('reproduces the original fixed initial hold of 2.5 s (no early switch)', () => {
      const rng = createSeededRng(SEED);
      let state = createTankHoldMoveState();
      const xs: number[] = [];

      // Just under the interval: the original Tank never switches here.
      for (let i = 0; i < 149; i += 1) {
        const next = step(state, 1 / 60, rng);
        xs.push(next.x);
        state = next;
      }

      expect(state.directionX).toBe(1);
      expect(state.moveInterval).toBe(2.5);
      expect(state.holdTimer).toBeCloseTo(149 / 60, 12);

      const reference = originalTankMovementX(SEED, Array.from({ length: 149 }, () => 1 / 60));
      expect(reference.switches).toBe(0);
      xs.forEach((x, index) => expect(x).toBeCloseTo(reference.xs[index], 12));
    });
  });

  describe('MovementComponent registration', () => {
    it('registers under its stable id and steps identically to the pure step', () => {
      const registry = new MovementComponentRegistry();
      registry.register(tankHoldMove);

      expect(tankHoldMove.id).toBe(TANK_HOLD_MOVE_ID);
      expect(TANK_HOLD_MOVE_ID).toBe('tank-hold-move');

      const handle = registry.create(TANK_HOLD_MOVE_ID, createSeededRng(SEED));
      const pureRng = createSeededRng(SEED);
      let pureState = createTankHoldMoveState();

      for (const dt of [0.016, 0.016, 0.25, 1, 1, 0.5, 0.033]) {
        const pure = step(pureState, dt, pureRng);
        expect(handle.step(dt)).toEqual({ x: pure.x, y: pure.y });
        pureState = pure;
      }
    });

    it('seeds the registry-owned entity state from the original Tank defaults', () => {
      const registry = new MovementComponentRegistry();
      registry.register(tankHoldMove);

      const handle = registry.create(TANK_HOLD_MOVE_ID, createSeededRng(SEED));

      expect(handle.state['holdTimer']).toBe(0);
      expect(handle.state['driftPhase']).toBe(0);
      expect(handle.state['directionX']).toBe(1);
      expect(handle.state['moveInterval']).toBe(TANK_HOLD_POSITION_SECONDS);
    });

    it('keeps independent registry entities on independent hold timers', () => {
      const registry = new MovementComponentRegistry();
      registry.register(tankHoldMove);

      const a = registry.create(TANK_HOLD_MOVE_ID, createSeededRng(1));
      const b = registry.create(TANK_HOLD_MOVE_ID, createSeededRng(2));
      const bHoldTimer = b.state['holdTimer'];

      a.step(1.5);

      expect(a.state['holdTimer']).toBeCloseTo(1.5, 12);
      expect(b.state['holdTimer']).toBe(bHoldTimer);
    });

    it('reseeds the entity on swap rather than inheriting drifted state', () => {
      const registry = new MovementComponentRegistry();
      registry.register(tankHoldMove);

      const handle = registry.create(TANK_HOLD_MOVE_ID, createSeededRng(SEED));
      const drifted = handle.step(2.5); // cross one cadence
      expect(handle.state['holdTimer']).toBe(0);
      expect(handle.state['driftPhase']).toBeCloseTo(1.25, 12);
      expect(drifted.x).toBeTypeOf('number');

      registry.swap(handle.entityId, TANK_HOLD_MOVE_ID);

      // The swap seeds a fresh state object at the original Tank defaults.
      expect(handle.state['holdTimer']).toBe(0);
      expect(handle.state['driftPhase']).toBe(0);
      expect(handle.state['directionX']).toBe(1);
      expect(handle.state['moveInterval']).toBe(TANK_HOLD_POSITION_SECONDS);
    });
  });
});
