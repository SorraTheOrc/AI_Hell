/**
 * Swarm cluster drift movement component (AH-0MXCF1X190019K29).
 *
 * The Swarm's identity is chaotic *cluster* movement: members of a cluster
 * weave together, periodically splitting apart and rejoining. Every frame
 * the entity advanced a drift phase, occasionally decayed a per-member bias
 * and added two sinusoidal offsets to its formation slot:
 *
 * ```ts
 * clusterDriftPhase += dt * 0.7;
 * if (nextSplitTime <= 0) {
 *   clusterBias = clusterBias * (-0.7 + rng() * 0.4);   // decay toward 0
 *   nextSplitTime = 1.5 + rng() * 3;
 * }
 * nextSplitTime -= dt;
 * driftX = sin(clusterDriftPhase + clusterPhase) * spacingX * 0.3 +
 *          clusterBias * spacingX * 0.2;
 * driftY = cos(clusterDriftPhase * 1.37 + clusterPhase) * spacingY * 0.25;
 * ```
 *
 * That arithmetic used to live inline in `Swarm.applyFormationPosition`;
 * this module is its single, pure, seeded home so the motion can be
 * unit-tested in isolation and reused by any enemy.
 *
 * ## Purity and determinism
 *
 * {@link step} never mutates its input: it returns a fresh
 * {@link SwarmClusterDriftStepResult} carrying the advanced state alongside
 * the frame offset, so callers thread state the same way they already do
 * with `stepRaider` / `stepGrunt`. The only randomness is the seeded `rng`
 * argument — never `Math.random()` — so two runs seeded identically produce
 * identical motion, including every split/rejoin. There is no module-level
 * mutable state.
 *
 * ## Why there is no registry adapter
 *
 * A {@link MovementComponent}'s `step(state, dt)` carries neither an rng
 * nor the formation slot spacing, both of which this motion needs on every
 * frame (the spacing arrives from the scene's formation geometry). The
 * component is therefore composed by calling {@link step} directly from the
 * owning entity's formation hook — the same shape as the other pure motion
 * steppers in this module family — rather than registering it with
 * {@link MovementComponentRegistry}. {@link seedSwarmClusterDrift} is the
 * registry-compatible seeding hook should a future wiring item decide to
 * adapt it.
 *
 * @module scenes/core/swarmClusterDrift
 */

import type { MovementRng } from './movementComponent';

/** How many distinct clusters a swarm is divided into (matches `Swarm`). */
export const SWARM_CLUSTER_COUNT = 3;

/**
 * Maximum cluster-drift bias in formation slots — the per-member spread
 * that the split cadence decays. The initial bias is drawn from
 * `[-SPREAD/2, +SPREAD/2]`.
 */
export const SWARM_CLUSTER_MAX_SPREAD = 1.25;

/** Drift-phase advance per second (rad/s) — `clusterDriftPhase += dt * 0.7`. */
export const SWARM_CLUSTER_PHASE_SPEED_RAD_PER_SECOND = 0.7;

/** Extra per-member phase jitter (radians) drawn at seeding, 0–0.3. */
export const SWARM_CLUSTER_PHASE_JITTER_RADIANS = 0.3;

/** X drift amplitude as a fraction of the slot's x spacing (`× 0.3`). */
export const SWARM_DRIFT_X_SPACING_FACTOR = 0.3;

/** Bias contribution as a fraction of the slot's x spacing (`× 0.2`). */
export const SWARM_DRIFT_BIAS_SPACING_FACTOR = 0.2;

/** Y drift amplitude as a fraction of the slot's y spacing (`× 0.25`). */
export const SWARM_DRIFT_Y_SPACING_FACTOR = 0.25;

/**
 * Y harmonics multiplier: y samples `cos(phase × 1.37 + clusterPhase)`, a
 * slightly different frequency from x's `sin(phase + clusterPhase)`, which
 * is what makes the path weave instead of tracing a line.
 */
export const SWARM_DRIFT_Y_FREQUENCY = 1.37;

/** Base of the first split countdown: `1 + rng() × 2` seconds. */
export const SWARM_SPLIT_INITIAL_BASE_SECONDS = 1;

/** Width of the first split countdown's draw range, in seconds. */
export const SWARM_SPLIT_INITIAL_RANGE_SECONDS = 2;

/** Base of a re-armed split countdown: `1.5 + rng() × 3` seconds. */
export const SWARM_RESPLIT_BASE_SECONDS = 1.5;

/** Width of a re-armed split countdown's draw range, in seconds. */
export const SWARM_RESPLIT_RANGE_SECONDS = 3;

/** Base of the split decay factor: `-0.7 + rng() × 0.4`. */
export const SWARM_SPLIT_DECAY_BASE = -0.7;

/** Width of the split decay factor's draw range. */
export const SWARM_SPLIT_DECAY_RANGE = 0.4;

/**
 * Per-member cluster drift state — exactly the four fields the original
 * entity threaded between frames.
 */
export interface SwarmClusterDriftState {
  /** Advancing oscillator phase, in radians (`dt × 0.7` per second). */
  clusterDriftPhase: number;
  /** Per-member spread bias in formation slots; decays on every split. */
  clusterBias: number;
  /** Fixed per-member/cluster phase offset, in radians (seeded). */
  clusterPhase: number;
  /** Seconds until the cluster next splits/rejoins; ≤ 0 fires next frame. */
  nextSplitTime: number;
}

/**
 * One frame of cluster drift: the advanced state plus the offset to apply.
 *
 * The offset is a superset of the `{ x, y }` movement vector, while the
 * state fields let a caller thread state without mutating the input (the
 * repo-wide convention for extracted movement modules, e.g.
 * `TankHoldMoveStepResult`).
 */
export interface SwarmClusterDriftStepResult extends SwarmClusterDriftState {
  /** Horizontal offset in px: sinusoidal weave plus the bias spread. */
  x: number;
  /** Vertical offset in px: the slower, 1.37× harmonic weave. */
  y: number;
}

/**
 * Seeds a fresh drift state from a seeded rng.
 *
 * Mirrors `Swarm`'s construction exactly, including the draw order: the
 * `nextSplitTime` field initialiser draws first, then the constructor draws
 * the phase jitter and finally the bias. A seeded run therefore reproduces
 * each member's split timing and initial spread.
 *
 * @param rng - Seeded random source; exactly three draws.
 * @param clusterIndex - Cluster this member belongs to (0-based).
 * @param clusterCount - Number of clusters; phases are a full turn apart.
 */
export function seedSwarmClusterDrift(
  rng: MovementRng,
  clusterIndex = 0,
  clusterCount = SWARM_CLUSTER_COUNT,
): SwarmClusterDriftState {
  if (!Number.isInteger(clusterCount) || clusterCount <= 0) {
    throw new Error(
      'seedSwarmClusterDrift: clusterCount must be a positive integer',
    );
  }

  const phaseStep = (Math.PI * 2) / clusterCount;
  const nextSplitTime =
    SWARM_SPLIT_INITIAL_BASE_SECONDS + rng() * SWARM_SPLIT_INITIAL_RANGE_SECONDS;
  const clusterPhase =
    clusterIndex * phaseStep + rng() * SWARM_CLUSTER_PHASE_JITTER_RADIANS;
  const clusterBias = (rng() - 0.5) * SWARM_CLUSTER_MAX_SPREAD;

  return { clusterDriftPhase: 0, clusterBias, clusterPhase, nextSplitTime };
}

/**
 * Advances the cluster drift by `dt` seconds and returns the offset.
 *
 * The ordering mirrors the original `Swarm.applyFormationPosition`: the
 * phase advances first, then the split check runs **before** the countdown
 * is decremented, so a countdown that crosses zero mid-frame only fires on
 * the following frame — exactly as the entity did.
 *
 * Pure: `state` is never mutated. Thread the returned state into the next
 * call and pass the same seeded `rng` so every split stays reproducible.
 *
 * @param state - Current drift state (read only).
 * @param dt - Frame time in seconds; `0` samples the current phase.
 * @param spacingX - Horizontal formation slot spacing, in px.
 * @param spacingY - Vertical formation slot spacing, in px.
 * @param rng - Seeded random source; exactly two draws per split.
 */
export function step(
  state: SwarmClusterDriftState,
  dt: number,
  spacingX: number,
  spacingY: number,
  rng: MovementRng,
): SwarmClusterDriftStepResult {
  const clusterDriftPhase =
    state.clusterDriftPhase + dt * SWARM_CLUSTER_PHASE_SPEED_RAD_PER_SECOND;

  let clusterBias = state.clusterBias;
  let nextSplitTime = state.nextSplitTime;

  // Split/rejoin: the cluster "decides" to drift further from or closer to
  // its neighbours. The bias flips sign and decays toward 0; the next
  // countdown is re-armed at 1.5–4.5 s.
  if (nextSplitTime <= 0) {
    clusterBias *= SWARM_SPLIT_DECAY_BASE + rng() * SWARM_SPLIT_DECAY_RANGE;
    nextSplitTime =
      SWARM_RESPLIT_BASE_SECONDS + rng() * SWARM_RESPLIT_RANGE_SECONDS;
  }
  nextSplitTime -= dt;

  // Sinusoidal drift: x and y oscillate at slightly different frequencies,
  // producing chaotic-looking (but deterministic) paths. Amplitudes are a
  // fraction of the slot spacing so members stay a tight pack while still
  // visibly weaving (GDD §4.1 "tight, fast-moving clusters").
  const x =
    Math.sin(clusterDriftPhase + state.clusterPhase) *
      spacingX *
      SWARM_DRIFT_X_SPACING_FACTOR +
    clusterBias * spacingX * SWARM_DRIFT_BIAS_SPACING_FACTOR;
  const y =
    Math.cos(clusterDriftPhase * SWARM_DRIFT_Y_FREQUENCY + state.clusterPhase) *
    spacingY *
    SWARM_DRIFT_Y_SPACING_FACTOR;

  return {
    clusterDriftPhase,
    clusterBias,
    clusterPhase: state.clusterPhase,
    nextSplitTime,
    x,
    y,
  };
}
