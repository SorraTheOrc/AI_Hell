/**
 * Tank hold/move movement component (AH-0MXCF0V9J0066U0W).
 *
 * The Tank's formation motion is a slow idle bob combined with a
 * deliberate hold/move cadence: it holds its spot for 2–3 s, then switches
 * its horizontal drift direction for the next interval. That arithmetic
 * used to live inline in `Tank.applyFormationPosition`; this module is its
 * single, pure, seeded home so the motion can be unit-tested in isolation
 * and later composed onto any enemy as a {@link MovementComponent}.
 *
 * ## Purity and determinism
 *
 * {@link step} never mutates its input: it returns a fresh
 * {@link TankHoldMoveStepResult} carrying the advanced state alongside the
 * frame offset, so callers thread state the same way they already do with
 * `stepRaider` / `stepGrunt`. The only randomness is the seeded `rng`
 * argument — never `Math.random()` — so two runs seeded identically produce
 * identical motion, including the cadence switches. There is no
 * module-level mutable state.
 *
 * ## Original arithmetic (kept verbatim)
 *
 * ```
 * holdTimer += dt;
 * driftPhase += dt * 0.5;
 * bobX = cos(driftPhase * 0.7) * 2;            // x-only idle bob
 * if (holdTimer >= moveInterval) {              // hold/move cadence
 *   holdTimer = 0;
 *   directionX = rng() < 0.5 ? -1 : 1;
 *   moveInterval = 2 + rng();                   // 2–3 s
 * }
 * slowX = directionX * 18 * 0.3 * dt;          // slow formation drift
 * ```
 *
 * ## Registry adapter
 *
 * {@link tankHoldMove} wraps the pure step as the `"tank-hold-move"`
 * {@link MovementComponent}. The registry owns each entity's mutable state
 * object, so the adapter writes the advanced values back into it and keeps
 * the entity's seeded `rng` alongside them (the contract's `step` has no
 * rng parameter). The arithmetic itself still comes only from
 * {@link step}.
 *
 * @module scenes/core/tankHoldMove
 */

import type { MovementComponent, MovementRng } from './movementComponent';

/** Registry id of the Tank hold/move component. */
export const TANK_HOLD_MOVE_ID = 'tank-hold-move';

/**
 * Seconds a Tank holds its formation position before moving. Mirrors
 * `TANK_HOLD_POSITION_SECONDS` in `src/entities/Tank.ts` (which this module
 * must not import — that would drag Phaser into the pure core).
 */
export const TANK_HOLD_POSITION_SECONDS = 2.5;

/**
 * Formation drift speed in px/s. Mirrors `TANK_FORMATION_DRIFT_SPEED` in
 * `src/entities/Tank.ts`; slower than the Scout's 40 px/s.
 */
export const TANK_FORMATION_DRIFT_SPEED = 18;

/** Fraction of the drift speed actually applied — the Tank's slow crawl. */
export const TANK_DRIFT_SPEED_FACTOR = 0.3;

/** Peak idle-bob offset on x, in px (`cos(...) * 2`). */
export const TANK_BOB_AMPLITUDE_PX = 2;

/** Angular frequency term of the bob: `cos(driftPhase * 0.7)`. */
export const TANK_BOB_FREQUENCY = 0.7;

/** Drift-phase advance per second (`driftPhase += dt * 0.5`), in rad/s. */
export const TANK_DRIFT_PHASE_RATE = 0.5;

/** Shortest hold interval the cadence may draw, in seconds. */
export const TANK_MIN_MOVE_INTERVAL_SECONDS = 2;

/**
 * Per-entity Tank movement state — exactly the four fields the original
 * entity threaded between frames.
 */
export interface TankHoldMoveState {
  /** Seconds elapsed in the current hold, reset on every cadence switch. */
  holdTimer: number;
  /** Phase of the idle bob, advanced by `dt * 0.5` each frame. */
  driftPhase: number;
  /** Current horizontal drift direction, `-1` or `1`. */
  directionX: number;
  /** Length of the current hold, in seconds (`2 + rng()`, so 2–3 s). */
  moveInterval: number;
}

/**
 * One frame of Tank movement: the advanced state plus the offset to apply.
 *
 * The offset is a superset of the `{ x, y }` movement vector — `y` is
 * always `0` because both the bob and the drift are horizontal — while the
 * state fields let a caller thread state without mutating the input (the
 * repo-wide convention for extracted movement modules, e.g.
 * `ScoutWiggleStepResult`).
 */
export interface TankHoldMoveStepResult extends TankHoldMoveState {
  /** Horizontal offset in px: idle bob plus formation drift. */
  x: number;
  /** Vertical offset — always `0`; the motion is x-only. */
  y: number;
}

/**
 * Creates the original Tank's initial movement state.
 *
 * Exactly the field defaults `Tank` starts with (`holdTimer = 0`,
 * `driftPhase = 0`, `directionX = 1`, `moveInterval = 2.5`), so a component
 * driven from this state reproduces the shipped behaviour frame for frame.
 * A fresh object is returned on every call — no shared state.
 */
export function createTankHoldMoveState(): TankHoldMoveState {
  return {
    holdTimer: 0,
    driftPhase: 0,
    directionX: 1,
    moveInterval: TANK_HOLD_POSITION_SECONDS,
  };
}

/**
 * Advances the Tank's formation movement by `dt` seconds.
 *
 * The ordering mirrors the original `Tank.applyFormationPosition`: the hold
 * timer and bob phase advance **before** the cadence check, so the `>=`
 * comparison fires on the same frame it used to.
 *
 * Pure: `state` is never mutated. Thread the returned state into the next
 * call to continue the cadence; pass the same seeded `rng` so the direction
 * and interval draws stay reproducible.
 *
 * @param state - Current movement state (read only).
 * @param dt - Frame time in seconds; `0` freezes the state (bob sampled at
 *   the current phase).
 * @param rng - Seeded random source; exactly two draws per cadence switch.
 */
export function step(
  state: TankHoldMoveState,
  dt: number,
  rng: MovementRng,
): TankHoldMoveStepResult {
  const holdTimer = state.holdTimer + dt;
  const driftPhase = state.driftPhase + TANK_DRIFT_PHASE_RATE * dt;

  // Subtle idle bob (slower than the Scout's wiggle). X-only like the Scout.
  const bobX = Math.cos(driftPhase * TANK_BOB_FREQUENCY) * TANK_BOB_AMPLITUDE_PX;

  let directionX = state.directionX;
  let moveInterval = state.moveInterval;
  let nextHoldTimer = holdTimer;

  // Periodically change direction (hold position for the configured interval).
  if (holdTimer >= moveInterval) {
    nextHoldTimer = 0;
    // Horizontal only — Y stays purely grid-based so formation geometry
    // remains verifiable. Seeded so a seeded run reproduces the pattern.
    directionX = rng() < 0.5 ? -1 : 1;
    // Re-randomise the interval within the 2–3 s range.
    moveInterval = TANK_MIN_MOVE_INTERVAL_SECONDS + rng();
  }

  const slowX = directionX * TANK_FORMATION_DRIFT_SPEED * TANK_DRIFT_SPEED_FACTOR * dt;

  return {
    holdTimer: nextHoldTimer,
    driftPhase,
    directionX,
    moveInterval,
    x: bobX + slowX,
    y: 0,
  };
}

/**
 * Entity state owned by the registry adapter: the four pure-state fields
 * plus the seeded rng the cadence draws from.
 */
interface TankHoldMoveEntityState extends TankHoldMoveState {
  rng: MovementRng;
}

function readPureState(entityState: Record<string, unknown>): TankHoldMoveState {
  return {
    holdTimer: Number(entityState['holdTimer']),
    driftPhase: Number(entityState['driftPhase']),
    directionX: Number(entityState['directionX']),
    moveInterval: Number(entityState['moveInterval']),
  };
}

/**
 * The Tank hold/move motion as a registry-registerable
 * {@link MovementComponent}.
 *
 * The registry owns each entity's mutable state object, so this adapter
 * writes the pure step's advanced values back into it — the only mutation
 * in the module, and the one place the {@link MovementComponent} contract
 * permits it. The seeded rng is retained in the same state object because
 * the contract's `step(state, dt)` carries no rng argument; the cadence's
 * two draws per switch therefore stay exactly as deterministic as the pure
 * {@link step}.
 */
export const tankHoldMove: MovementComponent = {
  id: TANK_HOLD_MOVE_ID,

  seedState(entityState, rng) {
    const seeded: TankHoldMoveEntityState = { ...createTankHoldMoveState(), rng };
    Object.assign(entityState, seeded);
  },

  step(entityState, dt) {
    const rng = entityState['rng'];
    if (typeof rng !== 'function') {
      throw new Error('tankHoldMove: entity state has no seeded rng — use registry.create()');
    }
    const next = step(readPureState(entityState), dt, rng as MovementRng);
    Object.assign(entityState, {
      holdTimer: next.holdTimer,
      driftPhase: next.driftPhase,
      directionX: next.directionX,
      moveInterval: next.moveInterval,
    });
    return { x: next.x, y: next.y };
  },
};
