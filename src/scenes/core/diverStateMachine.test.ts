/**
 * Diver movement (formation/dive/pause state machine) component tests
 * (AH-0MXCF2HI00019945).
 *
 * The component is the pure, seeded extraction of
 * `Diver.applyFormationPosition` and its three handlers:
 *
 * ```ts
 * this._localPhase += dt;
 * switch (this._state) {
 *   case FORMATION: …wiggle + hold timer → _startDive…
 *   case DIVING:    …quadratic-bezier arc + phase advance → PAUSING…
 *   case PAUSING:   …hold position, then latch the re-anchor request…
 * }
 * ```
 *
 * These tests pin each state's movement output, the
 * FORMATION → DIVING → PAUSING → FORMATION transitions, seeded determinism
 * and numerical parity with a faithful reference implementation of the
 * original arithmetic. No Phaser boot, no entity files.
 */

import { describe, expect, it } from 'vitest';

import { createSeededRng } from '../../core/rng';
import { GAME_HEIGHT } from '../../core/constants';
import { MovementComponentRegistry } from './movementComponent';
import {
  DIVER_DIVE_APEX_FRACTION,
  DIVER_DIVE_SPEED,
  DIVER_FACING_ROTATION_RATE,
  DIVER_FORMATION_WIGGLE_AMPLITUDE_PX,
  DIVER_FORMATION_WIGGLE_PHASE_STEP,
  DIVER_HOLD_FORMATION_SECONDS,
  DIVER_PAUSE_DURATION_MS,
  DIVER_STATE_MACHINE_ID,
  DiverState,
  MIN_DIVE_DURATION,
  computeDiveArcLength,
  computeDivePoint,
  computeFacingRotation,
  createDiverState,
  diverStateMachine,
  diveDurationForPath,
  seedDiverState,
  step,
  takePendingReanchor,
  type DiverFormationOffset,
  type DiverStateMachineConfig,
  type DiverStateMachineState,
} from './diverStateMachine';

const SEED = 0xd1ae5;

/** Formation frame shared by most tests (a mid-screen slot). */
const BASE_X = 400;
const BASE_Y = 300;
const SPACING_X = 26;
const SPACING_Y = 22;
const OFFSET: DiverFormationOffset = { row: 1, col: -1 };
const TARGET_X = 480;
const TARGET_Y = 500;

function makeState(
  overrides: Partial<DiverStateMachineConfig> = {},
  target: { x: number; y: number } = { x: TARGET_X, y: TARGET_Y },
): DiverStateMachineState {
  return createDiverState({
    baseX: BASE_X,
    baseY: BASE_Y,
    spacingX: SPACING_X,
    spacingY: SPACING_Y,
    formationOffset: OFFSET,
    targetX: target.x,
    targetY: target.y,
    ...overrides,
  });
}

/** Formation slot for the shared frame, without the idle wiggle. */
function formationSlot(offset: DiverFormationOffset = OFFSET): { x: number; y: number } {
  return {
    x: BASE_X + offset.col * SPACING_X,
    y: BASE_Y + offset.row * SPACING_Y,
  };
}

function smoothFacing(
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  rotation: number,
  dt: number,
): number {
  const desired = Math.atan2(toX - fromX, -(toY - fromY));
  let diff = desired - rotation;
  diff = ((diff + Math.PI) % (2 * Math.PI)) - Math.PI;
  if (diff < -Math.PI) diff += 2 * Math.PI;
  return rotation + diff * (1 - Math.exp(-5 * dt));
}

interface Frame {
  x: number;
  y: number;
  state: DiverState;
  rotation: number;
  holdTimer: number;
  divePhase: number;
  pauseTimer: number;
  pendingReanchor: DiverStateMachineState['pendingReanchor'];
}

/**
 * Faithful reference implementation of the original Diver movement
 * (`Diver.applyFormationPosition`): the local phase advances every frame,
 * FORMATION wiggles and counts toward the fixed hold, DIVING follows the
 * quadratic bezier at a distance-proportional duration, and PAUSING holds
 * the attack-end position before latching the re-anchor request.
 */
function originalDiverFrames(options: {
  steps: readonly number[];
  pauseDuration?: number;
  diveSpeed?: number;
  playfieldHeight?: number;
  targetX?: number;
  targetY?: number;
}): Frame[] {
  const {
    steps,
    pauseDuration = DIVER_PAUSE_DURATION_MS,
    diveSpeed = DIVER_DIVE_SPEED,
    playfieldHeight = GAME_HEIGHT,
    targetX = TARGET_X,
    targetY = TARGET_Y,
  } = options;
  const pauseDurationSeconds = pauseDuration / 1000;
  const slot = formationSlot();
  const phaseOffset = (OFFSET.row + OFFSET.col) * DIVER_FORMATION_WIGGLE_PHASE_STEP;

  let localPhase = 0;
  let state = DiverState.FORMATION;
  let holdTimer = 0;
  let divePhase = 0;
  let diveStartX = 0;
  let diveStartY = 0;
  let diveTargetX = 0;
  let diveTargetY = 0;
  let diveApexX = 0;
  let diveApexY = 0;
  let diveDuration = 0;
  let pauseTimer = 0;
  let x = BASE_X;
  let y = BASE_Y;
  let rotation = 0;
  let pendingReanchor: DiverStateMachineState['pendingReanchor'] = null;

  const frames: Frame[] = [];
  for (const dt of steps) {
    localPhase += dt;

    if (state === DiverState.FORMATION) {
      x = slot.x + Math.sin(localPhase + phaseOffset) * DIVER_FORMATION_WIGGLE_AMPLITUDE_PX;
      y = slot.y;
      rotation = smoothFacing(x, y, targetX, targetY, rotation, dt);
      holdTimer += dt;
      if (holdTimer >= DIVER_HOLD_FORMATION_SECONDS) {
        state = DiverState.DIVING;
        holdTimer = 0;
        divePhase = 0;
        diveStartX = slot.x;
        diveStartY = slot.y;
        diveTargetX = targetX;
        diveTargetY = targetY;
        diveApexX = (diveStartX + diveTargetX) / 2;
        diveApexY = playfieldHeight * DIVER_DIVE_APEX_FRACTION;
        diveDuration = Math.max(
          computeDiveArcLength(
            diveStartX, diveStartY, diveApexX, diveApexY, diveTargetX, diveTargetY,
          ) / diveSpeed,
          MIN_DIVE_DURATION,
        );
      }
    } else if (state === DiverState.DIVING) {
      divePhase += dt / diveDuration;
      if (divePhase >= 1) {
        divePhase = 1;
        state = DiverState.PAUSING;
        pauseTimer = 0;
      } else {
        const point = computeDivePoint(
          diveStartX, diveStartY, diveApexX, diveApexY, diveTargetX, diveTargetY, divePhase,
        );
        x = point.x;
        y = point.y;
        rotation = smoothFacing(x, y, targetX, targetY, rotation, dt);
      }
    } else {
      pauseTimer += dt;
      rotation = smoothFacing(x, y, targetX, targetY, rotation, dt);
      if (pauseTimer >= pauseDurationSeconds) {
        state = DiverState.FORMATION;
        holdTimer = 0;
        pendingReanchor = { offset: { ...OFFSET }, x, y };
      }
    }

    frames.push({ x, y, state, rotation, holdTimer, divePhase, pauseTimer, pendingReanchor });
  }

  return frames;
}

/** Runs the component over `steps`, threading the returned state. */
function runComponent(
  steps: readonly number[],
  seed: number = SEED,
  overrides: Partial<DiverStateMachineConfig> = {},
): { frames: Frame[]; state: DiverStateMachineState } {
  let state = seedDiverState(
    {
      baseX: BASE_X,
      baseY: BASE_Y,
      spacingX: SPACING_X,
      spacingY: SPACING_Y,
      formationOffset: OFFSET,
      targetX: TARGET_X,
      targetY: TARGET_Y,
      ...overrides,
    },
    createSeededRng(seed),
  );

  const frames: Frame[] = steps.map((dt) => {
    state = step(state, dt);
    return {
      x: state.x,
      y: state.y,
      state: state._state,
      rotation: state.rotation,
      holdTimer: state._holdTimer,
      divePhase: state._divePhase,
      pauseTimer: state._pauseTimer,
      pendingReanchor: state.pendingReanchor,
    };
  });

  return { frames, state };
}

/** Alternating frame times that carry a Diver through every state. */
const LIFECYCLE_STEPS = [
  1 / 60, 0.1, 0.25, 0.5, 0.4, 0.5, 0.8, 0.2, 0.1, 1 / 60,
  0.3, 0.5, 0.1, 0.4, 0.6, 0.2, 0.5, 0.1, 0.3, 0.5,
];

describe('diverStateMachine', () => {
  describe('initial state', () => {
    it('matches the original Diver defaults', () => {
      const state = createDiverState();

      expect(state._state).toBe(DiverState.FORMATION);
      expect(state._localPhase).toBe(0);
      expect(state._holdTimer).toBe(0);
      expect(state._divePhase).toBe(0);
      expect(state._pauseTimer).toBe(0);
      expect(state._pauseDuration).toBe(DIVER_PAUSE_DURATION_MS / 1000);
      expect(state._diveSpeed).toBe(DIVER_DIVE_SPEED);
      expect(state._playfieldHeight).toBe(GAME_HEIGHT);
      expect(state.pendingReanchor).toBeNull();
    });

    it('pins the shipped tuning constants to the Diver entity values', () => {
      expect(DIVER_HOLD_FORMATION_SECONDS).toBe(3);
      expect(DIVER_DIVE_SPEED).toBe(320);
      expect(MIN_DIVE_DURATION).toBe(0.15);
      expect(DIVER_DIVE_APEX_FRACTION).toBe(0.3);
      expect(DIVER_PAUSE_DURATION_MS).toBe(500);
      expect(DIVER_FORMATION_WIGGLE_AMPLITUDE_PX).toBe(1.5);
      expect(DIVER_FORMATION_WIGGLE_PHASE_STEP).toBe(0.7);
    });

    it('returns a fresh state object on every call', () => {
      const a = createDiverState();
      const b = createDiverState();

      expect(a).not.toBe(b);
      a._holdTimer = 1;
      expect(b._holdTimer).toBe(0);
    });

    it('applies configured pause duration, dive speed and playfield height', () => {
      const state = createDiverState({
        pauseDuration: 1500,
        diveSpeed: 640,
        playfieldHeight: 720,
      });

      expect(state._pauseDuration).toBe(1.5);
      expect(state._diveSpeed).toBe(640);
      expect(state._playfieldHeight).toBe(720);
    });
  });

  describe('seeding', () => {
    it('seeds the state from the shared rng seam', () => {
      const rng = createSeededRng(SEED);
      const state = seedDiverState(undefined, rng);

      expect(state.rng).toBe(rng);
    });

    it('produces identical motion for the same seed', () => {
      const a = runComponent(LIFECYCLE_STEPS, SEED);
      const b = runComponent(LIFECYCLE_STEPS, SEED);

      expect(a.frames).toEqual(b.frames);
      // The retained rng functions are distinct instances; compare the state
      // they drive rather than the function identity.
      const { rng: rngA, ...stateA } = a.state;
      const { rng: rngB, ...stateB } = b.state;
      expect(typeof rngA).toBe('function');
      expect(typeof rngB).toBe('function');
      expect(stateA).toEqual(stateB);
    });

    it('is deterministic regardless of the seed — the shipped Diver movement draws no rng', () => {
      const a = runComponent(LIFECYCLE_STEPS, 1);
      const b = runComponent(LIFECYCLE_STEPS, 0xdeadbeef);

      expect(a.frames).toEqual(b.frames);
    });
  });

  describe('FORMATION', () => {
    it('returns the formation slot plus the 1.5 px idle wiggle on x', () => {
      const state = makeState();
      const slot = formationSlot();
      const dt = 0.2;
      const expectedPhase = (OFFSET.row + OFFSET.col) * DIVER_FORMATION_WIGGLE_PHASE_STEP;
      const expectedWiggle =
        Math.sin(0 + dt + expectedPhase) * DIVER_FORMATION_WIGGLE_AMPLITUDE_PX;

      const next = step(state, dt);

      expect(next._state).toBe(DiverState.FORMATION);
      expect(next.x).toBeCloseTo(slot.x + expectedWiggle, 12);
      expect(next.y).toBe(slot.y);
      expect(next._localPhase).toBeCloseTo(dt, 12);
    });

    it('advances the local phase every frame without repositioning off the formation slot', () => {
      let state = makeState();
      const slot = formationSlot();
      const phase = (OFFSET.row + OFFSET.col) * DIVER_FORMATION_WIGGLE_PHASE_STEP;
      let elapsed = 0;

      for (const dt of [0.1, 0.25, 1 / 60]) {
        state = step(state, dt);
        elapsed += dt;
        expect(state.x).toBeCloseTo(
          slot.x + Math.sin(elapsed + phase) * DIVER_FORMATION_WIGGLE_AMPLITUDE_PX,
          12,
        );
        expect(state.y).toBe(slot.y);
      }
    });

    it('holds for 3 s before diving, firing on the >= boundary', () => {
      let state = makeState();

      for (let i = 0; i < 29; i += 1) state = step(state, 0.1);
      expect(state._state).toBe(DiverState.FORMATION);
      expect(state._holdTimer).toBeCloseTo(2.9, 10);

      state = step(state, 0.1);
      expect(state._state).toBe(DiverState.DIVING);
      expect(state._holdTimer).toBe(0);
      expect(state._divePhase).toBe(0);
    });

    it('starts the dive from the formation slot (excluding the idle wiggle)', () => {
      let state = makeState();
      while (state._state === DiverState.FORMATION) state = step(state, 0.5);

      const slot = formationSlot();
      expect(state._diveStartX).toBe(slot.x);
      expect(state._diveStartY).toBe(slot.y);
      expect(state._diveTargetX).toBe(TARGET_X);
      expect(state._diveTargetY).toBe(TARGET_Y);
      expect(state._diveApexX).toBe((slot.x + TARGET_X) / 2);
      expect(state._diveApexY).toBe(GAME_HEIGHT * DIVER_DIVE_APEX_FRACTION);
    });
  });

  describe('DIVING', () => {
    function divingState(): DiverStateMachineState {
      let state = makeState();
      while (state._state !== DiverState.DIVING) state = step(state, 0.5);
      return state;
    }

    it('advances the dive phase by dt / duration and follows the quadratic bezier', () => {
      const state = divingState();
      const dt = 0.1;
      const expectedPhase = state._divePhase + dt / state._diveDuration;

      const next = step(state, dt);
      const expected = computeDivePoint(
        state._diveStartX,
        state._diveStartY,
        state._diveApexX,
        state._diveApexY,
        state._diveTargetX,
        state._diveTargetY,
        expectedPhase,
      );

      expect(next._state).toBe(DiverState.DIVING);
      expect(next._divePhase).toBeCloseTo(expectedPhase, 12);
      expect(next.x).toBeCloseTo(expected.x, 12);
      expect(next.y).toBeCloseTo(expected.y, 12);
    });

    it('moves diagonally toward the snapshotted player position', () => {
      const state = divingState();
      const next = step(state, state._diveDuration / 2);

      // Both axes leave the formation slot and approach the player.
      expect(next.x).not.toBeCloseTo(state.x, 0);
      expect(next.y).not.toBeCloseTo(state.y, 0);
      expect(next._divePhase).toBeCloseTo(0.5, 6);
    });

    it('snapshots the aim target at dive start — mid-dive retargeting leaves x/y untouched', () => {
      const state = divingState();

      // Retarget the live aim mid-dive. The in-flight arc must not change.
      const withRetarget = step(state, 0.1, { targetX: 10, targetY: 10 });
      const withoutRetarget = step(state, 0.1);

      expect(withRetarget.x).toBeCloseTo(withoutRetarget.x, 12);
      expect(withRetarget.y).toBeCloseTo(withoutRetarget.y, 12);
      expect(withRetarget._targetX).toBe(10);
      expect(withRetarget._diveTargetX).toBe(TARGET_X);
      // The live aim does drive the facing rotation.
      expect(withRetarget.rotation).not.toBeCloseTo(withoutRetarget.rotation, 6);
    });

    it('enters PAUSING when the dive phase reaches 1 and holds the attack-end position', () => {
      const state = divingState();
      // Half-way through the dive, then a full-duration tick that crosses the end.
      const beforeEnd = step(state, state._diveDuration / 2);
      const atEnd = step(beforeEnd, state._diveDuration);

      expect(atEnd._state).toBe(DiverState.PAUSING);
      expect(atEnd._divePhase).toBe(1);
      expect(atEnd._pauseTimer).toBe(0);
      expect(atEnd.x).toBe(beforeEnd.x);
      expect(atEnd.y).toBe(beforeEnd.y);
    });

    it('computes a distance-proportional duration at the configured speed', () => {
      let state = makeState();
      while (state._state !== DiverState.DIVING) state = step(state, 0.5);

      const arc = computeDiveArcLength(
        state._diveStartX,
        state._diveStartY,
        state._diveApexX,
        state._diveApexY,
        state._diveTargetX,
        state._diveTargetY,
      );

      expect(state._diveDuration).toBeCloseTo(
        diveDurationForPath(arc, DIVER_DIVE_SPEED),
        12,
      );
    });

    it('doubles the speed when diveSpeed is doubled', () => {
      let normal = makeState();
      while (normal._state !== DiverState.DIVING) normal = step(normal, 0.5);
      let fast = makeState({ diveSpeed: DIVER_DIVE_SPEED * 2 });
      while (fast._state !== DiverState.DIVING) fast = step(fast, 0.5);

      expect(fast._diveDuration).toBeCloseTo(normal._diveDuration / 2, 12);
    });

    it('clamps a near-zero path to MIN_DIVE_DURATION', () => {
      expect(diveDurationForPath(0, DIVER_DIVE_SPEED)).toBe(MIN_DIVE_DURATION);
      expect(diveDurationForPath(1, DIVER_DIVE_SPEED)).toBe(MIN_DIVE_DURATION);
    });
  });

  describe('PAUSING', () => {
    function pausingState(pauseDuration = DIVER_PAUSE_DURATION_MS): DiverStateMachineState {
      let state = makeState({ pauseDuration });
      while (state._state !== DiverState.PAUSING) state = step(state, 0.5);
      return state;
    }

    it('holds the attack-end position for the configured duration', () => {
      const state = pausingState(400);
      const startX = state.x;
      const startY = state.y;

      const mid = step(state, 0.2);
      expect(mid._state).toBe(DiverState.PAUSING);
      expect(mid._pauseTimer).toBeCloseTo(0.2, 12);
      expect(mid.x).toBe(startX);
      expect(mid.y).toBe(startY);

      const atEnd = step(mid, 0.2);
      expect(atEnd._state).toBe(DiverState.FORMATION);
      expect(atEnd.x).toBe(startX);
      expect(atEnd.y).toBe(startY);
    });

    it('re-enters FORMATION with a reset hold timer once the pause elapses', () => {
      const state = pausingState(500);
      const after = step(state, 0.5);

      expect(after._state).toBe(DiverState.FORMATION);
      expect(after._holdTimer).toBe(0);
    });

    it('latches a re-anchor request at the attack end, carrying its formation offset', () => {
      const state = pausingState(500);
      const after = step(state, 0.5);

      expect(after.pendingReanchor).toEqual({
        offset: { ...OFFSET },
        x: state.x,
        y: state.y,
      });
    });

    it('takePendingReanchor returns the request exactly once', () => {
      const after = step(pausingState(500), 0.5);

      expect(takePendingReanchor(after)).toEqual({
        offset: { ...OFFSET },
        x: after.x,
        y: after.y,
      });
      expect(after.pendingReanchor).toBeNull();
      expect(takePendingReanchor(after)).toBeNull();
    });

    it('keeps facing the live player through the pause', () => {
      const state = pausingState(500);
      const dt = 0.1;

      const next = step(state, dt, { targetX: 0, targetY: 0 });

      expect(next._state).toBe(DiverState.PAUSING);
      expect(next.rotation).toBeCloseTo(
        smoothFacing(state.x, state.y, 0, 0, state.rotation, dt),
        12,
      );
    });
  });

  describe('facing rotation', () => {
    it('maps nose-up to the target bearing (0 = up, PI/2 = right, PI = down)', () => {
      expect(computeFacingRotation(0, 0, 0, -1)).toBeCloseTo(0, 12);
      expect(computeFacingRotation(0, 0, 1, 0)).toBeCloseTo(Math.PI / 2, 12);
      expect(computeFacingRotation(0, 0, 0, 1)).toBeCloseTo(Math.PI, 12);
    });

    it('smooths toward the target with the 1 - exp(-5 dt) factor', () => {
      const state = makeState({ targetX: 0, targetY: 0 });
      const dt = 0.25;
      const slot = formationSlot();
      const phase = (OFFSET.row + OFFSET.col) * DIVER_FORMATION_WIGGLE_PHASE_STEP;
      const frameX = slot.x + Math.sin(dt + phase) * DIVER_FORMATION_WIGGLE_AMPLITUDE_PX;

      const next = step(state, dt);
      // The smoothing starts from the frame's new formation position.
      const expected = smoothFacing(frameX, slot.y, 0, 0, 0, dt);

      expect(DIVER_FACING_ROTATION_RATE).toBe(5);
      expect(next.rotation).toBeCloseTo(expected, 12);
    });
  });

  describe('state transitions', () => {
    it('walks FORMATION → DIVING → PAUSING → FORMATION → DIVING', () => {
      let state = makeState();
      const seen: DiverState[] = [state._state];
      const push = () => {
        if (seen[seen.length - 1] !== state._state) seen.push(state._state);
      };

      for (let i = 0; i < 400; i += 1) {
        state = step(state, 0.05);
        push();
      }

      expect(seen.slice(0, 5)).toEqual([
        DiverState.FORMATION,
        DiverState.DIVING,
        DiverState.PAUSING,
        DiverState.FORMATION,
        DiverState.DIVING,
      ]);
    });
  });

  describe('purity', () => {
    it('never mutates its input state and always returns a new object', () => {
      const state = makeState();
      const snapshot = JSON.parse(JSON.stringify(state));

      const next = step(state, 0.25);

      expect(next).not.toBe(state);
      expect(state).toEqual(snapshot);
    });

    it('a zero-length frame freezes the motion', () => {
      // Enter the formation position first: the initial state sits at the
      // spawn position, and the first FORMATION tick always repositions.
      const state = step(makeState(), 0.25);
      const next = step(state, 0);

      expect(next.x).toBe(state.x);
      expect(next.y).toBe(state.y);
      expect(next._localPhase).toBe(state._localPhase);
      expect(next._holdTimer).toBe(state._holdTimer);
      expect(next._state).toBe(state._state);
    });
  });

  describe('numerical parity with the original Diver movement', () => {
    it('matches the original arithmetic in every state', () => {
      const expected = originalDiverFrames({ steps: LIFECYCLE_STEPS });
      const { frames } = runComponent(LIFECYCLE_STEPS);

      expect(frames).toHaveLength(expected.length);
      frames.forEach((actual, index) => {
        const want = expected[index];
        expect(actual.state).toBe(want.state);
        expect(actual.x).toBeCloseTo(want.x, 12);
        expect(actual.y).toBeCloseTo(want.y, 12);
        expect(actual.rotation).toBeCloseTo(want.rotation, 12);
        expect(actual.holdTimer).toBeCloseTo(want.holdTimer, 12);
        expect(actual.divePhase).toBeCloseTo(want.divePhase, 12);
        expect(actual.pauseTimer).toBeCloseTo(want.pauseTimer, 12);
        expect(actual.pendingReanchor).toEqual(want.pendingReanchor);
      });
    });

    it('matches the original with custom pause duration, dive speed and playfield height', () => {
      const options = {
        steps: LIFECYCLE_STEPS,
        pauseDuration: 1200,
        diveSpeed: 500,
        playfieldHeight: 720,
      };
      const expected = originalDiverFrames(options);
      const { frames } = runComponent(LIFECYCLE_STEPS, SEED, {
        pauseDuration: 1200,
        diveSpeed: 500,
        playfieldHeight: 720,
      });

      frames.forEach((actual, index) => {
        const want = expected[index];
        expect(actual.state).toBe(want.state);
        expect(actual.x).toBeCloseTo(want.x, 12);
        expect(actual.y).toBeCloseTo(want.y, 12);
      });
    });
  });

  describe('registry adapter', () => {
    it('registers under a stable id and steps through the contract', () => {
      expect(diverStateMachine.id).toBe(DIVER_STATE_MACHINE_ID);

      const registry = new MovementComponentRegistry();
      registry.register(diverStateMachine);
      const handle = registry.create(DIVER_STATE_MACHINE_ID, createSeededRng(SEED));
      const seeded = handle.state as unknown as DiverStateMachineState;

      // The contract's step carries no per-frame args, so the live inputs
      // are written into the entity state the registry owns.
      Object.assign(seeded, {
        _baseX: BASE_X,
        _baseY: BASE_Y,
        _spacingX: SPACING_X,
        _spacingY: SPACING_Y,
        _formationOffset: { ...OFFSET },
        _targetX: TARGET_X,
        _targetY: TARGET_Y,
      });

      const expected = step(seeded, 0.2);
      const result = handle.step(0.2);

      expect(result.x).toBeCloseTo(expected.x, 12);
      expect(result.y).toBeCloseTo(expected.y, 12);
      expect((handle.state as unknown as DiverStateMachineState)._localPhase).toBeCloseTo(0.2, 12);
    });
  });
});
