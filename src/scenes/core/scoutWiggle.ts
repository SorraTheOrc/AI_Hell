/**
 * Scout wiggle movement component (AH-0MXCF0BW6000IPUQ).
 *
 * The Scout's "wiggle" is the subtle side-to-side animation that gave the
 * V-formation life: every frame the entity advanced a phase by `dt * 2`
 * radians and offset its x by `sin(phase) * 2` px. That arithmetic used to
 * live inline in `Scout.applyFormationPosition`; this module is its single,
 * pure, seeded home so the motion can be unit-tested in isolation and later
 * composed onto any enemy as a {@link MovementComponent}.
 *
 * ## Purity and determinism
 *
 * {@link step} never mutates its input: it returns a fresh
 * {@link ScoutWiggleStepResult} that carries the advanced phase alongside
 * the frame offset, so callers thread state the same way they already do
 * with `stepRaider` / `stepGrunt`. Two runs seeded from the same rng
 * therefore produce identical motion, and no hidden module-level state
 * exists.
 *
 * ## Registry adapter
 *
 * {@link scoutWiggle} wraps the pure step as the `"scout-wiggle"`
 * {@link MovementComponent}. The registry reserves the per-entity state
 * object, so the adapter is the one place that writes the advanced `phase`
 * back into it; the arithmetic itself still comes only from {@link step}.
 *
 * @module scenes/core/scoutWiggle
 */

import type { MovementComponent, MovementRng } from './movementComponent';

/** Registry id of the Scout wiggle component. */
export const SCOUT_WIGGLE_ID = 'scout-wiggle';

/**
 * Peak wiggle offset on x, in px. Matches the original
 * `Math.sin(phase) * 2` amplitude, so the animation is unchanged.
 */
export const SCOUT_WIGGLE_AMPLITUDE_PX = 2;

/**
 * Angular frequency of the wiggle, in radians per second. Matches the
 * original `this._wigglePhase += dt * 2` phase advance, giving a full
 * cycle every π seconds.
 */
export const SCOUT_WIGGLE_RATE_RAD_PER_SECOND = 2;

/** Per-entity wiggle state: the current phase of the sine wave, in radians. */
export interface ScoutWiggleState {
  phase: number;
}

/**
 * One frame of wiggle: the advanced phase plus the offset to apply.
 *
 * The offset is a superset of the `{ x, y }` movement vector — `y` is
 * always `0` because the Scout wiggles on x only — while `phase` lets a
 * caller thread state without mutating the input (the repo-wide convention
 * for extracted movement modules, e.g. `RaiderStepResult`).
 */
export interface ScoutWiggleStepResult extends ScoutWiggleState {
  /** Horizontal offset in px, in `[-SCOUT_WIGGLE_AMPLITUDE_PX, +]`. */
  x: number;
  /** Vertical offset — always `0`; the wiggle is x-only. */
  y: number;
}

/**
 * Seeds a fresh wiggle state from a seeded rng.
 *
 * The initial phase is a uniformly random point on the circle
 * (`rng() * 2π`), exactly as the original Scout drew it, so two scouts in
 * the same formation do not wiggle in lockstep while a seeded run stays
 * reproducible.
 */
export function seedScoutWiggle(rng: MovementRng): ScoutWiggleState {
  return { phase: rng() * Math.PI * 2 };
}

/**
 * Advances the wiggle by `dt` seconds and returns the resulting offset.
 *
 * The phase advances **before** the sine is evaluated, mirroring the
 * original `phase += dt * 2; sin(phase) * 2` ordering, so the output is
 * numerically identical to `Scout.applyFormationPosition`.
 *
 * Pure: `state` is never mutated. Thread the returned `phase` into the next
 * call to continue the oscillation.
 *
 * @param state - Current wiggle state (read only).
 * @param dt - Frame time in seconds; `0` freezes the phase.
 */
export function step(state: ScoutWiggleState, dt: number): ScoutWiggleStepResult {
  const phase = state.phase + SCOUT_WIGGLE_RATE_RAD_PER_SECOND * dt;
  return { phase, x: Math.sin(phase) * SCOUT_WIGGLE_AMPLITUDE_PX, y: 0 };
}

/**
 * The Scout wiggle as a registry-registerable {@link MovementComponent}.
 *
 * The registry owns each entity's mutable state object, so this adapter
 * writes the pure step's advanced `phase` back into it — the only mutation
 * in the module, and the one place the {@link MovementComponent} contract
 * permits it.
 */
export const scoutWiggle: MovementComponent = {
  id: SCOUT_WIGGLE_ID,

  seedState(entityState, rng) {
    Object.assign(entityState, seedScoutWiggle(rng));
  },

  step(entityState, dt) {
    const next = step({ phase: Number(entityState['phase']) }, dt);
    entityState['phase'] = next.phase;
    return { x: next.x, y: next.y };
  },
};
