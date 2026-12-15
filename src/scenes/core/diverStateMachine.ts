/**
 * Diver movement — formation / dive / pause state machine component
 * (AH-0MXCF2HI00019945).
 *
 * The Diver breaks formation, arcs toward the player on a quadratic bezier,
 * pauses at the attack end and then re-forms. That lifecycle used to live
 * inline in `Diver.applyFormationPosition` (its three `_handle*` methods and
 * `_startDive`); this module is its single, pure, seeded home so the motion
 * can be unit-tested in isolation and later composed onto the entity as a
 * {@link MovementComponent}.
 *
 * ## Original lifecycle (kept verbatim)
 *
 * ```
 * FORMATION: x = slotX + sin(localPhase + (row+col)*0.7) * 1.5, y = slotY
 *            holdTimer += dt; if (holdTimer >= 3) startDive(slot)
 * DIVING:    divePhase += dt / diveDuration
 *            if (divePhase >= 1) → PAUSING (position unchanged)
 *            else position = bezier(start, apex, target, divePhase)
 * PAUSING:   pauseTimer += dt
 *            if (pauseTimer >= pauseDuration) → FORMATION
 *            latch a re-anchor request at the attack-end position
 * ```
 *
 * The dive duration is distance-proportional and fixed-speed:
 * `max(arcLength / diveSpeed, MIN_DIVE_DURATION)`, where the arc length is
 * the 32-chord numerical sample of the bezier (the apex lift is counted, so
 * a full-height dive is not under-counted). `localPhase` advances every
 * frame in every state, so re-entering FORMATION has no phase jump.
 *
 * ## Purity and determinism
 *
 * {@link step} never mutates its input: it returns a fresh
 * {@link DiverStateMachineState} carrying the advanced state alongside the
 * frame position, so callers thread state the same way they do with
 * `stepScoutWiggle` / `stepTankHoldMove`. The shipped Diver movement is
 * fully deterministic — its idle-wiggle phase offset comes from the
 * formation offset, not from chance — so the seeded `rng` retained in the
 * state draws nothing today. It is the component's single seeded source for
 * any future stochastic motion, and `Math.random()` is never used.
 *
 * ## Registry adapter
 *
 * {@link diverStateMachine} wraps the pure step as the
 * `"diver-state-machine"` {@link MovementComponent}. The registry owns each
 * entity's mutable state object, so the adapter writes the advanced values
 * back into it. The contract's `step(state, dt)` has no per-frame arguments,
 * so the live inputs (formation base, spacing, aim target) live in that
 * state object and are updated by the owning entity each tick.
 *
 * @module scenes/core/diverStateMachine
 */

import { GAME_HEIGHT } from '../../core/constants';
import type { MovementComponent, MovementRng, MovementState } from './movementComponent';

/** Registry id of the Diver formation/dive/pause component. */
export const DIVER_STATE_MACHINE_ID = 'diver-state-machine';

/** Seconds the Diver holds formation before diving. */
export const DIVER_HOLD_FORMATION_SECONDS = 3;

/** Fixed dive speed (px/s) applied when the config omits `diveSpeed`. */
export const DIVER_DIVE_SPEED = 320;

/**
 * Minimum per-dive duration (s) — keeps a dive started on top of the player
 * from teleporting in a single frame.
 */
export const MIN_DIVE_DURATION = 0.15;

/** Dive apex height as a fraction of the playfield height. */
export const DIVER_DIVE_APEX_FRACTION = 0.3;

/** Pause duration (ms) at the bottom of the dive arc before re-forming. */
export const DIVER_PAUSE_DURATION_MS = 500;

/** Peak idle-wiggle offset on x, in px. */
export const DIVER_FORMATION_WIGGLE_AMPLITUDE_PX = 1.5;

/** Wiggle phase offset per formation row/column step, in radians. */
export const DIVER_FORMATION_WIGGLE_PHASE_STEP = 0.7;

/** Exponential-smoothing rate of the nose-toward-player rotation (rad/s). */
export const DIVER_FACING_ROTATION_RATE = 5;

/**
 * Behaviour states: FORMATION → DIVING → PAUSING → FORMATION. The former
 * RETURNING state was removed — the unit re-anchors to the attack end
 * instead of gliding back.
 */
export enum DiverState {
  FORMATION = 'formation',
  DIVING = 'diving',
  PAUSING = 'pausing',
}

/** Position of this Diver inside its formation. */
export interface DiverFormationOffset {
  row: number;
  col: number;
}

/**
 * Latched when the pause elapses: the owning scene consumes it to re-base
 * the whole unit so this Diver's slot coincides with its attack end.
 */
export interface DiverReanchorRequest {
  offset: DiverFormationOffset;
  x: number;
  y: number;
}

/** Per-entity Diver movement state. */
export interface DiverStateMachineState {
  /** Current behaviour state. */
  _state: DiverState;
  /**
   * Idle-wiggle phase accumulator. Advances by `dt` every frame in every
   * state so re-entering FORMATION has no phase jump.
   */
  _localPhase: number;
  /** Seconds spent holding formation in the current cycle. */
  _holdTimer: number;
  /** Progress through the current dive, in `[0, 1]`. */
  _divePhase: number;
  /** Dive start (formation slot, excluding the idle wiggle). */
  _diveStartX: number;
  _diveStartY: number;
  /** Player position snapshotted at dive start. */
  _diveTargetX: number;
  _diveTargetY: number;
  /** Quadratic-bezier control point (the arc apex). */
  _diveApexX: number;
  _diveApexY: number;
  /** Duration of the current dive (s), computed at dive start. */
  _diveDuration: number;
  /** Resolved dive speed (px/s). */
  _diveSpeed: number;
  /** Seconds spent in the current pause. */
  _pauseTimer: number;
  /** Pause length (s) — configured or the 500 ms default. */
  _pauseDuration: number;
  /** This Diver's formation slot. */
  _formationOffset: DiverFormationOffset;
  /** Live formation frame: base origin and spacing. */
  _baseX: number;
  _baseY: number;
  _spacingX: number;
  _spacingY: number;
  /** Live aim target (the player position). */
  _targetX: number;
  _targetY: number;
  /** Playfield height used for the dive apex. */
  _playfieldHeight: number;
  /** Current world position. */
  x: number;
  y: number;
  /** Current facing rotation (radians; 0 = up, PI = down). */
  rotation: number;
  /** Pending attack-end re-anchor request, consumed exactly once. */
  pendingReanchor: DiverReanchorRequest | null;
  /** Seeded random source retained for any stochastic behaviour. */
  rng: MovementRng | null;
}

/** Construction options; every field defaults to the shipped tuning. */
export interface DiverStateMachineConfig {
  formationOffset?: DiverFormationOffset;
  /** Pause at the attack end, in **ms** (matches `DiverConfig.pauseDuration`). */
  pauseDuration?: number;
  /** Fixed dive speed in px/s. */
  diveSpeed?: number;
  playfieldHeight?: number;
  baseX?: number;
  baseY?: number;
  spacingX?: number;
  spacingY?: number;
  targetX?: number;
  targetY?: number;
  /** Initial world position; defaults to the formation base. */
  x?: number;
  y?: number;
}

/**
 * Per-frame inputs. Omitted fields keep the value already stored in the
 * state, so a stationary formation frame needs no arguments.
 */
export interface DiverStepArgs {
  baseX?: number;
  baseY?: number;
  spacingX?: number;
  spacingY?: number;
  targetX?: number;
  targetY?: number;
  /** Override the retained seeded rng (retained for stochastic variants). */
  rng?: MovementRng;
}

/** One frame's result: the advanced state (a superset of `{x, y}`). */
export type DiverStepResult = DiverStateMachineState;

/** A point on the dive arc. */
export interface DiverPoint {
  x: number;
  y: number;
}

/**
 * Creates the original Diver's initial movement state.
 *
 * Defaults match the shipped entity: FORMATION, zeroed timers/phases,
 * 320 px/s dive speed, 500 ms pause and the full-height apex. A fresh
 * object is returned on every call — no shared state.
 */
export function createDiverState(
  config: DiverStateMachineConfig = {},
): DiverStateMachineState {
  const baseX = config.baseX ?? 0;
  const baseY = config.baseY ?? 0;
  return {
    _state: DiverState.FORMATION,
    _localPhase: 0,
    _holdTimer: 0,
    _divePhase: 0,
    _diveStartX: 0,
    _diveStartY: 0,
    _diveTargetX: 0,
    _diveTargetY: 0,
    _diveApexX: 0,
    _diveApexY: 0,
    _diveDuration: 0,
    _diveSpeed: config.diveSpeed ?? DIVER_DIVE_SPEED,
    _pauseTimer: 0,
    _pauseDuration: (config.pauseDuration ?? DIVER_PAUSE_DURATION_MS) / 1000,
    _formationOffset: { ...(config.formationOffset ?? { row: 0, col: 0 }) },
    _baseX: baseX,
    _baseY: baseY,
    _spacingX: config.spacingX ?? 0,
    _spacingY: config.spacingY ?? 0,
    _targetX: config.targetX ?? baseX,
    _targetY: config.targetY ?? baseY,
    _playfieldHeight: config.playfieldHeight ?? GAME_HEIGHT,
    x: config.x ?? baseX,
    y: config.y ?? baseY,
    rotation: 0,
    pendingReanchor: null,
    rng: null,
  };
}

/**
 * Seeds a Diver movement state from the shared rng seam.
 *
 * The shipped Diver motion is deterministic, so no draw is taken: the rng
 * is retained as the component's single seeded source for any future
 * stochastic behaviour. Nothing here (or in {@link step}) ever calls
 * `Math.random()`.
 */
export function seedDiverState(
  config: DiverStateMachineConfig | undefined,
  rng: MovementRng,
): DiverStateMachineState {
  return { ...createDiverState(config), rng };
}

/**
 * Point on the quadratic bezier dive arc at `progress` (0–1):
 * `P(t) = (1-t)²·start + 2(1-t)t·apex + t²·target`.
 */
export function computeDivePoint(
  startX: number,
  startY: number,
  apexX: number,
  apexY: number,
  targetX: number,
  targetY: number,
  progress: number,
): DiverPoint {
  const t = progress;
  const oneMinusT = 1 - t;
  return {
    x: oneMinusT * oneMinusT * startX + 2 * oneMinusT * t * apexX + t * t * targetX,
    y: oneMinusT * oneMinusT * startY + 2 * oneMinusT * t * apexY + t * t * targetY,
  };
}

/**
 * Approximates the bezier arc length (px) with 32 numerically sampled
 * chords — the apex excursion is counted rather than under-counted by a
 * straight start→target distance.
 */
export function computeDiveArcLength(
  startX: number,
  startY: number,
  apexX: number,
  apexY: number,
  targetX: number,
  targetY: number,
): number {
  const SAMPLES = 32;
  let length = 0;
  let prev = computeDivePoint(startX, startY, apexX, apexY, targetX, targetY, 0);
  for (let i = 1; i <= SAMPLES; i += 1) {
    const point = computeDivePoint(
      startX, startY, apexX, apexY, targetX, targetY, i / SAMPLES,
    );
    length += Math.sqrt((point.x - prev.x) ** 2 + (point.y - prev.y) ** 2);
    prev = point;
  }
  return length;
}

/**
 * Per-dive duration (s) for a path of the given arc length at a fixed speed:
 * `max(pathLength / diveSpeed, MIN_DIVE_DURATION)`.
 */
export function diveDurationForPath(pathLength: number, diveSpeed: number): number {
  return Math.max(pathLength / diveSpeed, MIN_DIVE_DURATION);
}

/**
 * Container rotation that points the diver's nose (local `-y`, i.e. up)
 * toward the target: `atan2(dx, -dy)`. 0 = up, PI/2 = right, PI = down.
 */
export function computeFacingRotation(
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
): number {
  return Math.atan2(toX - fromX, -(toY - fromY));
}

/** Shortest angular difference, wrapped to `(-PI, PI]`. */
function wrapAngle(diff: number): number {
  let wrapped = ((diff + Math.PI) % (2 * Math.PI)) - Math.PI;
  if (wrapped < -Math.PI) wrapped += 2 * Math.PI;
  return wrapped;
}

/** Exponential-smoothing step of the nose-toward-player rotation. */
function smoothFacing(
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  rotation: number,
  dt: number,
): number {
  const desired = computeFacingRotation(fromX, fromY, toX, toY);
  const lerpFactor = 1 - Math.exp(-DIVER_FACING_ROTATION_RATE * dt);
  return rotation + wrapAngle(desired - rotation) * lerpFactor;
}

/**
 * Advances the Diver's movement by `dt` seconds and returns the new state
 * (whose `x`/`y` are the frame position).
 *
 * The ordering mirrors `Diver.applyFormationPosition`: the local phase
 * advances **before** the state switch, the hold timer advances after the
 * formation position is applied, and a threshold crossing (`>=`) fires on
 * the same frame it did before. Pure: `state` is never mutated — thread the
 * returned state into the next call.
 *
 * @param state - Current movement state (read only).
 * @param dt - Frame time in seconds; `0` freezes the motion.
 * @param args - Live formation frame / aim target; omitted fields keep the
 *   values already stored in the state.
 */
export function step(
  state: DiverStateMachineState,
  dt: number,
  args: DiverStepArgs = {},
): DiverStepResult {
  const baseX = args.baseX ?? state._baseX;
  const baseY = args.baseY ?? state._baseY;
  const spacingX = args.spacingX ?? state._spacingX;
  const spacingY = args.spacingY ?? state._spacingY;
  const targetX = args.targetX ?? state._targetX;
  const targetY = args.targetY ?? state._targetY;
  const offset = state._formationOffset;

  const next: DiverStateMachineState = {
    ...state,
    _baseX: baseX,
    _baseY: baseY,
    _spacingX: spacingX,
    _spacingY: spacingY,
    _targetX: targetX,
    _targetY: targetY,
    _localPhase: state._localPhase + dt,
  };
  if (args.rng) next.rng = args.rng;

  // Formation slot for this frame (without the idle wiggle).
  const slotX = baseX + offset.col * spacingX;
  const slotY = baseY + offset.row * spacingY;

  switch (state._state) {
    case DiverState.FORMATION: {
      const phase = (offset.row + offset.col) * DIVER_FORMATION_WIGGLE_PHASE_STEP;
      const wiggle = Math.sin(next._localPhase + phase) * DIVER_FORMATION_WIGGLE_AMPLITUDE_PX;
      next.x = slotX + wiggle;
      next.y = slotY;
      next.rotation = smoothFacing(next.x, next.y, targetX, targetY, state.rotation, dt);

      next._holdTimer = state._holdTimer + dt;
      if (next._holdTimer >= DIVER_HOLD_FORMATION_SECONDS) {
        // Dive start: snapshot the slot and the live player position. The
        // entity keeps this frame's formation position (no repositioning).
        next._state = DiverState.DIVING;
        next._holdTimer = 0;
        next._divePhase = 0;
        next._diveStartX = slotX;
        next._diveStartY = slotY;
        next._diveTargetX = targetX;
        next._diveTargetY = targetY;
        next._diveApexX = (slotX + targetX) / 2;
        next._diveApexY = state._playfieldHeight * DIVER_DIVE_APEX_FRACTION;
        const pathLength = computeDiveArcLength(
          next._diveStartX,
          next._diveStartY,
          next._diveApexX,
          next._diveApexY,
          next._diveTargetX,
          next._diveTargetY,
        );
        next._diveDuration = diveDurationForPath(pathLength, state._diveSpeed);
      }
      break;
    }

    case DiverState.DIVING: {
      next._divePhase = state._divePhase + dt / state._diveDuration;
      if (next._divePhase >= 1) {
        // Attack end: hold the position through the pause (no reposition).
        next._divePhase = 1;
        next._state = DiverState.PAUSING;
        next._pauseTimer = 0;
      } else {
        const point = computeDivePoint(
          state._diveStartX,
          state._diveStartY,
          state._diveApexX,
          state._diveApexY,
          state._diveTargetX,
          state._diveTargetY,
          next._divePhase,
        );
        next.x = point.x;
        next.y = point.y;
        next.rotation = smoothFacing(next.x, next.y, targetX, targetY, state.rotation, dt);
      }
      break;
    }

    case DiverState.PAUSING: {
      next._pauseTimer = state._pauseTimer + dt;
      // The attack-end position is held: face the live player from it.
      next.rotation = smoothFacing(state.x, state.y, targetX, targetY, state.rotation, dt);
      if (next._pauseTimer >= state._pauseDuration) {
        next._state = DiverState.FORMATION;
        next._holdTimer = 0;
        next.pendingReanchor = {
          offset: { ...offset },
          x: state.x,
          y: state.y,
        };
      }
      break;
    }
  }

  return next;
}

/**
 * Returns and clears the pending attack-end re-anchor request, mirroring
 * `Diver.consumeFormationReanchor()`: it fires exactly once and `null` is
 * returned when nothing is pending.
 */
export function takePendingReanchor(
  state: DiverStateMachineState,
): DiverReanchorRequest | null {
  const request = state.pendingReanchor;
  state.pendingReanchor = null;
  return request;
}

/**
 * Reads the entity-specific configuration a caller supplied as the
 * registry's pre-seed context.
 *
 * The owning entity passes these values before seeding (its formation
 * offset, pause duration, dive speed and playfield height) so a wired Diver
 * keeps exactly the tuning it had before the movement component existed —
 * and so a runtime swap into the diver component falls back to the shipped
 * defaults rather than inheriting another archetype's values.
 */
function readSeedConfig(entityState: MovementState): DiverStateMachineConfig {
  const config: DiverStateMachineConfig = {};
  const offset = entityState['_formationOffset'];
  if (
    typeof offset === 'object' && offset !== null &&
    typeof (offset as DiverFormationOffset).row === 'number' &&
    typeof (offset as DiverFormationOffset).col === 'number'
  ) {
    config.formationOffset = { ...(offset as DiverFormationOffset) };
  }
  const pauseSeconds = entityState['_pauseDuration'];
  if (typeof pauseSeconds === 'number') {
    config.pauseDuration = pauseSeconds * 1000;
  }
  const diveSpeed = entityState['_diveSpeed'];
  if (typeof diveSpeed === 'number') config.diveSpeed = diveSpeed;
  const playfieldHeight = entityState['_playfieldHeight'];
  if (typeof playfieldHeight === 'number') config.playfieldHeight = playfieldHeight;
  const x = entityState['x'];
  if (typeof x === 'number') config.x = x;
  const y = entityState['y'];
  if (typeof y === 'number') config.y = y;
  return config;
}

/**
 * The Diver formation/dive/pause motion as a registry-registerable
 * {@link MovementComponent}.
 *
 * The registry owns each entity's mutable state object, so this adapter
 * writes the pure step's advanced values back into it — the only mutation
 * in the module, and the one place the {@link MovementComponent} contract
 * permits it. The contract's `step(state, dt)` carries no per-frame
 * arguments, so the owning entity updates the live inputs
 * (`_baseX`/`_baseY`/`_spacingX`/`_spacingY`/`_targetX`/`_targetY`) in the
 * same state object each tick.
 */
export const diverStateMachine: MovementComponent = {
  id: DIVER_STATE_MACHINE_ID,

  seedState(entityState, rng) {
    Object.assign(entityState, seedDiverState(readSeedConfig(entityState), rng));
  },

  step(entityState, dt) {
    const next = step(entityState as unknown as DiverStateMachineState, dt);
    Object.assign(entityState, next);
    return { x: next.x, y: next.y };
  },
};
