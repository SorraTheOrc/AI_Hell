/**
 * Phaser orbital movement component (AH-0MXCF1DS200380D4).
 *
 * The Phaser does not translate with the flat formation grid: it travels a
 * fixed-radius orbit around the formation centre, one full turn every
 * `2π / 0.4 ≈ 15.7 s`. That arithmetic used to live inline in
 * `Phaser.applyFormationPosition`, which advanced a local phase by `dt` and
 * then sampled the shared orbital-slot helper:
 *
 * ```ts
 * this._localPhase += dt;
 * const slot = computeOrbitalSlot(
 *   baseX, baseY, this._orbitalPhase, PHASER_ORBITAL_RADIUS,
 *   this._localPhase * PHASER_ORBITAL_SPEED,
 * );
 * ```
 *
 * This module is the single, pure, seeded home for that motion so it can be
 * unit-tested in isolation and later composed onto any enemy as a
 * {@link MovementComponent} (the parent epic's AC2).
 *
 * ## Purity and determinism
 *
 * {@link step} never mutates its input: it returns a fresh
 * {@link PhaserOrbitStepResult} carrying the advanced phase alongside the
 * orbital offset, so callers thread state the same way they already do with
 * `ScoutWiggleStepResult` / `TankHoldMoveStepResult`. The only randomness is
 * the seeded `rng` argument passed to {@link seedPhaserOrbit} — never
 * `Math.random()` — so two runs seeded identically start at the same orbit
 * angle and produce identical motion. There is no module-level mutable
 * state.
 *
 * ## Orbit offset, not world position
 *
 * {@link step} samples `computeOrbitalSlot` at the origin, so its result is
 * the entity's offset **relative to the formation centre**. The caller adds
 * its formation base `(baseX, baseY)` — exactly the composition the original
 * entity performed by passing the base into the helper.
 *
 * @module scenes/core/phaserOrbit
 */

import { computeOrbitalSlot } from '../../utils/formations';
import type { MovementComponent, MovementRng } from './movementComponent';

/** Registry id of the Phaser orbital component. */
export const PHASER_ORBIT_ID = 'phaser-orbit';

/**
 * Orbital radius in px — how far the Phaser orbits from the formation
 * centre. Mirrors `PHASER_ORBITAL_RADIUS` in `src/entities/Phaser.ts`
 * (which this module must not import — that would drag Phaser into the pure
 * core).
 */
export const PHASER_ORBIT_RADIUS_PX = 80;

/**
 * Orbital angular speed in radians per second. Mirrors
 * `PHASER_ORBITAL_SPEED` in `src/entities/Phaser.ts`; a full turn therefore
 * takes `2π / 0.4 ≈ 15.7 s`.
 */
export const PHASER_ORBIT_SPEED_RAD_PER_SECOND = 0.4;

/**
 * Per-entity orbit state: the current orbital angle in radians.
 *
 * The value is the **total** angle (seeded start angle plus every advanced
 * `dt * PHASER_ORBIT_SPEED_RAD_PER_SECOND`), which is exactly the `phase`
 * term the original entity fed to `computeOrbitalSlot` after folding its
 * elapsed-time term into `phase + elapsedAngle`.
 */
export interface PhaserOrbitState {
  /** Current orbital angle from the formation centre, in radians. */
  phase: number;
}

/**
 * One frame of orbit: the advanced phase plus the offset to apply around
 * the formation centre.
 *
 * The offset is a superset of the `{ x, y }` movement vector, while `phase`
 * lets a caller thread state without mutating the input (the repo-wide
 * convention for extracted movement modules, e.g.
 * `ScoutWiggleStepResult`).
 */
export interface PhaserOrbitStepResult extends PhaserOrbitState {
  /** Horizontal offset from the formation centre, in px. */
  x: number;
  /** Vertical offset from the formation centre, in px. */
  y: number;
}

/**
 * Seeds a fresh orbit state from a seeded rng.
 *
 * The start angle is a uniformly random point on the circle
 * (`rng() * 2π`), matching the repo's seeded initial-phase convention for
 * movement components (`seedScoutWiggle`), so two Phasers do not orbit in
 * lockstep while a seeded run stays reproducible.
 */
export function seedPhaserOrbit(rng: MovementRng): PhaserOrbitState {
  return { phase: rng() * Math.PI * 2 };
}

/**
 * Advances the orbit by `dt` seconds and returns the resulting offset.
 *
 * The phase advances **before** the offset is sampled, mirroring the
 * original `_localPhase += dt; formationSlot(...)` ordering, so the output
 * is numerically identical to `Phaser.applyFormationPosition`.
 *
 * Pure: `state` is never mutated. Thread the returned `phase` into the next
 * call to continue the orbit.
 *
 * @param state - Current orbit state (read only).
 * @param dt - Frame time in seconds; `0` samples the current phase.
 */
export function step(state: PhaserOrbitState, dt: number): PhaserOrbitStepResult {
  const phase = state.phase + PHASER_ORBIT_SPEED_RAD_PER_SECOND * dt;
  // Sampled at the origin: the result is an offset around the formation
  // centre, which the caller adds to its base (baseX, baseY).
  const slot = computeOrbitalSlot(0, 0, phase, PHASER_ORBIT_RADIUS_PX);
  return { phase, x: slot.x, y: slot.y };
}

/**
 * The Phaser orbit as a registry-registerable {@link MovementComponent}.
 *
 * The registry owns each entity's mutable state object, so this adapter
 * writes the pure step's advanced `phase` back into it — the only mutation
 * in the module, and the one place the {@link MovementComponent} contract
 * permits it.
 *
 * The shipped Phaser's start angle is derived from its formation offset
 * (`orbitalPhaseAngle`), not from chance, so the owning entity passes that
 * angle as the registry's pre-seed context (`{ initialPhase }`). When it is
 * present the adapter uses it verbatim and draws **nothing** from the rng —
 * wiring the component therefore cannot shift the gameplay rng sequence.
 * On a runtime swap there is no pre-seed context, so the new orbit starts
 * from a seeded angle like every other component.
 */
export const phaserOrbit: MovementComponent = {
  id: PHASER_ORBIT_ID,

  seedState(entityState, rng) {
    const initialPhase = entityState['initialPhase'];
    const phase =
      typeof initialPhase === 'number'
        ? initialPhase
        : seedPhaserOrbit(rng).phase;
    delete entityState['initialPhase'];
    entityState['phase'] = phase;
  },

  step(entityState, dt) {
    const next = step({ phase: Number(entityState['phase']) }, dt);
    entityState['phase'] = next.phase;
    return { x: next.x, y: next.y };
  },
};
