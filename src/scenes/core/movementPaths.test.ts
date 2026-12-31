/**
 * Shared movement-path vocabulary — unit tests (AH-0MXCE29Y80029ADH).
 *
 * Pins the six confirmed paths (`weave`, `swoop`, `loop`, `strafe`, `bounce`,
 * `slot-swap`) as pure, seeded geometry:
 *
 * - **Vocabulary** — the module declares exactly the six confirmed ids, and
 *   each id seeds and steps.
 * - **Geometry** — each path's step function traces its documented shape
 *   (amplitudes, arcs, phases, bounds) and is exact for a given `dt` sequence.
 * - **Determinism** — the same seeded rng + the same `dt` sequence produce
 *   identical offsets; seeding draws only from the injected rng (never
 *   `Math.random()`), and idle/never-used draws stay deterministic.
 * - **Run wiring** — `advanceMovementPath` layers a composite run, returns the
 *   run object itself every frame (no per-frame allocation), and returns the
 *   frozen zero offset for an entity with no path.
 *
 * @module scenes/core/movementPaths.test
 */

import { describe, expect, it } from 'vitest';

import { createSeededRng } from '../../core/rng';
import {
  MOVEMENT_PATH_IDS,
  ZERO_PATH_OFFSET,
  advanceMovementPath,
  createMovementPathRun,
  seedBounce,
  seedLoop,
  seedSlotSwap,
  seedStrafe,
  seedSwoop,
  seedWeave,
  stepBounce,
  stepLoop,
  stepMovementPathEntry,
  stepSlotSwap,
  stepStrafe,
  stepSwoop,
  stepWeave,
  type MovementPathId,
  type MovementPathOffset,
  type MovementPathRun,
  type MovementPathSpec,
} from './movementPaths';

/** A fresh reusable offset sink for direct step-function calls. */
function sink(): MovementPathOffset {
  return { x: 0, y: 0 };
}

/** Steps one run for `frames` x `dt` and returns the recorded offsets. */
function record(
  specs: MovementPathSpec | readonly MovementPathSpec[],
  seed: number,
  frames: number,
  dt: number,
): Array<{ x: number; y: number }> {
  const run = createMovementPathRun(specs, createSeededRng(seed));
  const out: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < frames; i++) {
    const offset = advanceMovementPath(run, dt);
    out.push({ x: offset.x, y: offset.y });
  }
  return out;
}

/** A fresh param set per path for the determinism sweep. */
const DETERMINISM_SPECS: Record<MovementPathId, MovementPathSpec> = {
  weave: { id: 'weave' },
  swoop: { id: 'swoop', params: { intervalSeconds: 0.5, durationSeconds: 0.4 } },
  loop: { id: 'loop' },
  strafe: { id: 'strafe' },
  bounce: { id: 'bounce' },
  'slot-swap': { id: 'slot-swap' },
  'diagonal-run': { id: 'diagonal-run' },
  'vertical-patrol': { id: 'vertical-patrol' },
  spiral: { id: 'spiral' },
  'circular-orbit': { id: 'circular-orbit' },
  'diagonal-wave': { id: 'diagonal-wave' },
};

describe('movementPaths — vocabulary', () => {
  it('declares the six legacy paths plus the five structural shapes', () => {
    expect([...MOVEMENT_PATH_IDS].sort()).toEqual(
      [
        'bounce',
        'loop',
        'slot-swap',
        'strafe',
        'swoop',
        'weave',
        'diagonal-run',
        'vertical-patrol',
        'spiral',
        'circular-orbit',
        'diagonal-wave',
      ].sort(),
    );
    expect(new Set(MOVEMENT_PATH_IDS).size).toBe(11);
  });

  it('seeds and steps every confirmed path through a run', () => {
    for (const id of MOVEMENT_PATH_IDS) {
      const run = createMovementPathRun(DETERMINISM_SPECS[id], createSeededRng(7));
      expect(run.entries.map((entry) => entry.id)).toEqual([id]);
      const offset = advanceMovementPath(run, 1 / 60);
      expect(Number.isFinite(offset.x), `${id} x is finite`).toBe(true);
      expect(Number.isFinite(offset.y), `${id} y is finite`).toBe(true);
    }
  });

  it('seeds only from the injected rng (no hidden Math.random)', () => {
    for (const id of MOVEMENT_PATH_IDS) {
      let draws = 0;
      const rng = (): number => {
        draws += 1;
        return 0.25;
      };
      createMovementPathRun(DETERMINISM_SPECS[id], rng);
      expect(draws, `${id} drew its seeded parameters`).toBeGreaterThan(0);
    }
  });
});

describe('movementPaths — determinism', () => {
  for (const id of MOVEMENT_PATH_IDS) {
    it(`${id} is deterministic for the same seed and dt sequence`, () => {
      const a = record(DETERMINISM_SPECS[id], 1234, 150, 1 / 60);
      const b = record(DETERMINISM_SPECS[id], 1234, 150, 1 / 60);
      expect(a).toEqual(b);
      // The sequence is not trivial: at least one frame moved off the slot.
      expect(a.some((o) => o.x !== 0 || o.y !== 0)).toBe(true);
    });
  }

  it('a different seed changes the seeded phase/direction, not the shape', () => {
    const a = record({ id: 'weave' }, 1, 60, 1 / 60);
    const b = record({ id: 'weave' }, 2, 60, 1 / 60);
    expect(a).not.toEqual(b);
    // Both stay inside the default lateral amplitude.
    for (const frame of [...a, ...b]) {
      expect(Math.abs(frame.x)).toBeLessThanOrEqual(12 + 1e-9);
      expect(frame.y).toBe(0);
    }
  });

  it('a non-finite or negative dt freezes every path', () => {
    for (const id of MOVEMENT_PATH_IDS) {
      const run = createMovementPathRun(DETERMINISM_SPECS[id], createSeededRng(9));
      const first = advanceMovementPath(run, 0.25);
      const frozen = { x: first.x, y: first.y };
      for (const bad of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
        const offset = advanceMovementPath(run, bad);
        expect({ x: offset.x, y: offset.y }, `${id} dt=${bad}`).toEqual(frozen);
      }
    }
  });
});

describe('movementPaths — weave geometry', () => {
  it('traces the configured sinusoid on both axes', () => {
    const state = seedWeave(createSeededRng(1), {
      phase: 0,
      amplitudeX: 10,
      amplitudeY: 4,
      frequency: 2,
    });
    const out = sink();

    stepWeave(state, 0.5, out); // phase = 1 rad
    expect(out.x).toBeCloseTo(10 * Math.sin(1), 10);
    expect(out.y).toBeCloseTo(4 * Math.sin(2), 10);

    stepWeave(state, 0.5, out); // phase = 2 rad
    expect(out.x).toBeCloseTo(10 * Math.sin(2), 10);
    expect(out.y).toBeCloseTo(4 * Math.sin(4), 10);
  });

  it('stays within its amplitude and reverses sign over a cycle', () => {
    const state = seedWeave(createSeededRng(1), {
      phase: 0,
      amplitudeX: 10,
      amplitudeY: 0,
      frequency: Math.PI,
    });
    const out = sink();
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < 120; i++) {
      // 2 s at π rad/s is one full cycle: both peaks are reached.
      stepWeave(state, 1 / 60, out);
      min = Math.min(min, out.x);
      max = Math.max(max, out.x);
      expect(Math.abs(out.x)).toBeLessThanOrEqual(10 + 1e-9);
      expect(Math.abs(out.y)).toBe(0);
    }
    expect(max).toBeCloseTo(10, 1);
    expect(min).toBeCloseTo(-10, 1);
  });
});

describe('movementPaths — swoop geometry', () => {
  const params = {
    intervalSeconds: 1,
    durationSeconds: 0.5,
    peakX: 60,
    peakY: 20,
    directionX: 1 as const,
    directionY: 1 as const,
  };

  it('idles for the interval, arcs out to its peak and rejoins the slot', () => {
    const state = seedSwoop(createSeededRng(1), params);
    const out = sink();

    stepSwoop(state, 0.5, out); // t = 0.5, still idle
    expect({ x: out.x, y: out.y }).toEqual({ x: 0, y: 0 });
    stepSwoop(state, 0.5, out); // t = 1.0 → sortie arms
    expect({ x: out.x, y: out.y }).toEqual({ x: 0, y: 0 });

    stepSwoop(state, 0.25, out); // progress 0.5 → peak
    expect(out.x).toBeCloseTo(60, 10);
    expect(out.y).toBeCloseTo(20, 10);

    stepSwoop(state, 0.25, out); // progress 1 → back on the slot
    expect({ x: out.x, y: out.y }).toEqual({ x: 0, y: 0 });
    expect(state.active).toBe(false);
  });

  it('mirrors the lateral side on the next sortie', () => {
    const state = seedSwoop(createSeededRng(1), params);
    const out = sink();
    stepSwoop(state, 1, out); // arm sortie 1
    stepSwoop(state, 0.25, out);
    expect(out.x).toBeCloseTo(60, 10);
    stepSwoop(state, 0.25, out); // finish sortie 1
    stepSwoop(state, 1, out); // arm sortie 2
    stepSwoop(state, 0.25, out);
    expect(out.x).toBeCloseTo(-60, 10);
    expect(out.y).toBeCloseTo(20, 10);
  });

  it('stays bounded by its peak amplitudes', () => {
    const state = seedSwoop(createSeededRng(2), params);
    const out = sink();
    for (let i = 0; i < 300; i++) {
      stepSwoop(state, 1 / 60, out);
      expect(Math.abs(out.x)).toBeLessThanOrEqual(60 + 1e-9);
      expect(Math.abs(out.y)).toBeLessThanOrEqual(20 + 1e-9);
    }
  });
});

describe('movementPaths — loop geometry', () => {
  it('traces a figure-eight that leaves and rejoins the slot', () => {
    const state = seedLoop(createSeededRng(1), {
      periodSeconds: 1,
      intervalSeconds: 0,
      radiusX: 40,
      radiusY: 20,
      phase: 0,
    });
    const out = sink();

    stepLoop(state, 0.125, out); // θ = π/4
    expect(out.x).toBeCloseTo(40 * Math.sin(Math.PI / 4), 10);
    expect(out.y).toBeCloseTo((20 * Math.sin(Math.PI / 2)) / 2, 10);

    stepLoop(state, 0.125, out); // θ = π/2
    expect(out.x).toBeCloseTo(40, 10);
    expect(out.y).toBeCloseTo(0, 10);

    stepLoop(state, 0.25, out); // θ = π
    expect(out.x).toBeCloseTo(0, 10);
    expect(out.y).toBeCloseTo(0, 10);

    stepLoop(state, 0.25, out); // θ = 3π/2
    expect(out.x).toBeCloseTo(-40, 10);
    expect(out.y).toBeCloseTo(0, 10);

    stepLoop(state, 0.25, out); // θ = 2π (cycle boundary)
    expect(out.x).toBeCloseTo(0, 10);
    expect(out.y).toBeCloseTo(0, 10);
    expect(state.active).toBe(true);
  });

  it('honours an idle interval between excursions', () => {
    const state = seedLoop(createSeededRng(1), {
      periodSeconds: 1,
      intervalSeconds: 1,
      radiusX: 40,
      radiusY: 20,
    });
    const out = sink();
    stepLoop(state, 0.5, out);
    expect({ x: out.x, y: out.y }).toEqual({ x: 0, y: 0 });
    stepLoop(state, 0.5, out); // idle elapses → arms
    expect({ x: out.x, y: out.y }).toEqual({ x: 0, y: 0 });
    expect(state.active).toBe(true);
    stepLoop(state, 0.125, out);
    expect(Math.abs(out.x)).toBeGreaterThan(1);
  });

  it('never leaves its radius bounds', () => {
    const state = seedLoop(createSeededRng(3), {
      periodSeconds: 1,
      intervalSeconds: 0,
      radiusX: 40,
      radiusY: 20,
    });
    const out = sink();
    for (let i = 0; i < 300; i++) {
      stepLoop(state, 1 / 60, out);
      expect(Math.abs(out.x)).toBeLessThanOrEqual(40 + 1e-9);
      expect(Math.abs(out.y)).toBeLessThanOrEqual(10 + 1e-9);
    }
  });
});

describe('movementPaths — strafe geometry', () => {
  it('descends a fixed distance, traverses, then holds', () => {
    const state = seedStrafe(createSeededRng(1), {
      descendPx: 20,
      traversePx: 30,
      descendSpeed: 40,
      traverseSpeed: 60,
      direction: 1,
    });
    const out = sink();

    stepStrafe(state, 0.25, out); // 10 px down
    expect({ x: out.x, y: out.y }).toEqual({ x: 0, y: 10 });
    expect(state.phase).toBe('descend');

    stepStrafe(state, 0.25, out); // reaches 20 px down → traverse
    expect({ x: out.x, y: out.y }).toEqual({ x: 0, y: 20 });
    expect(state.phase).toBe('traverse');

    stepStrafe(state, 0.25, out); // 15 px right
    expect({ x: out.x, y: out.y }).toEqual({ x: 15, y: 20 });

    stepStrafe(state, 0.25, out); // reaches 30 px right → hold
    expect({ x: out.x, y: out.y }).toEqual({ x: 30, y: 20 });
    expect(state.phase).toBe('hold');

    stepStrafe(state, 5, out); // holds forever
    expect({ x: out.x, y: out.y }).toEqual({ x: 30, y: 20 });
  });

  it('traverses left for direction -1 and never overshoots its distances', () => {
    const state = seedStrafe(createSeededRng(1), {
      descendPx: 20,
      traversePx: 30,
      descendSpeed: 400,
      traverseSpeed: 600,
      direction: -1,
    });
    const out = sink();
    // One huge frame completes the descend exactly at the bound, not past it.
    stepStrafe(state, 10, out);
    expect(out.x).toBe(0);
    expect(out.y).toBe(20);
    state.phase = 'traverse';
    stepStrafe(state, 10, out);
    expect(out.x).toBe(-30);
    expect(out.y).toBe(20);
    expect(state.phase).toBe('hold');
  });
});

describe('movementPaths — bounce geometry', () => {
  const params = {
    durationSeconds: 1,
    distanceX: 50,
    distanceY: 20,
    directionX: 1 as const,
    directionY: 1 as const,
  };

  it('banks out along a curve and settles back on the slot', () => {
    const state = seedBounce(createSeededRng(1), params);
    const out = sink();

    stepBounce(state, 0.25, out); // p = 0.25
    expect(out.x).toBeCloseTo(50 * Math.sin(Math.PI / 4), 10);
    expect(out.y).toBeCloseTo((20 * Math.sin(Math.PI / 2)) / 2, 10);

    stepBounce(state, 0.25, out); // p = 0.5 → deepest lateral point
    expect(out.x).toBeCloseTo(50, 10);
    expect(out.y).toBeCloseTo(0, 10);

    stepBounce(state, 0.25, out); // p = 0.75 → curved the other way
    expect(out.x).toBeCloseTo(50 * Math.sin(Math.PI / 4), 10);
    expect(out.y).toBeCloseTo(-(20 / 2), 10);

    stepBounce(state, 0.25, out); // p = 1 → settled on the slot
    expect({ x: out.x, y: out.y }).toEqual({ x: 0, y: 0 });
    expect(state.settled).toBe(true);

    stepBounce(state, 1, out); // no residual motion after settling
    expect({ x: out.x, y: out.y }).toEqual({ x: 0, y: 0 });
  });

  it('holds on the slot for delaySeconds before banking (default 0 unchanged)', () => {
    const state = seedBounce(createSeededRng(1), { ...params, delaySeconds: 1 });
    const out = sink();

    stepBounce(state, 0.5, out); // still inside the idle delay
    expect({ x: out.x, y: out.y }).toEqual({ x: 0, y: 0 });
    expect(state.settled).toBe(false);

    stepBounce(state, 0.5, out); // delay elapsed; the bank begins at progress 0
    expect(out.x).toBeCloseTo(0, 10);
    expect(out.y).toBeCloseTo(0, 10);

    stepBounce(state, 0.25, out); // p = 0.25 of the bank
    expect(out.x).toBeCloseTo(50 * Math.sin(Math.PI / 4), 10);
    expect(out.y).toBeCloseTo((20 * Math.sin(Math.PI / 2)) / 2, 10);
  });
});

describe('movementPaths — slot-swap geometry', () => {
  const params = {
    swapSeconds: 1,
    partnerX: 40,
    partnerY: 10,
    phaseSeconds: 0,
  };

  it('eases to the partner slot and back over one cycle', () => {
    const state = seedSlotSwap(createSeededRng(1), params);
    const out = sink();

    stepSlotSwap(state, 0.25, out); // progress 0.25 → smoothstep = 0.15625
    expect(out.x).toBeCloseTo(40 * 0.15625, 10);
    expect(out.y).toBeCloseTo(10 * 0.15625, 10);

    stepSlotSwap(state, 0.25, out); // progress 0.5 → smoothstep = 0.5
    expect(out.x).toBeCloseTo(20, 10);
    expect(out.y).toBeCloseTo(5, 10);

    stepSlotSwap(state, 0.5, out); // progress 1 → on the partner slot
    expect(out.x).toBeCloseTo(40, 10);
    expect(out.y).toBeCloseTo(10, 10);

    stepSlotSwap(state, 0.5, out); // back to progress 0.5
    expect(out.x).toBeCloseTo(20, 10);

    stepSlotSwap(state, 0.5, out); // cycle ends → back on own slot
    expect(out.x).toBeCloseTo(0, 10);
    expect(out.y).toBeCloseTo(0, 10);

    stepSlotSwap(state, 0.5, out); // next swap begins
    expect(out.x).toBeCloseTo(20, 10);
  });

  it('stays bounded between the two slots', () => {
    const state = seedSlotSwap(createSeededRng(2), params);
    const out = sink();
    for (let i = 0; i < 400; i++) {
      stepSlotSwap(state, 1 / 60, out);
      expect(out.x).toBeGreaterThanOrEqual(-1e-9);
      expect(out.x).toBeLessThanOrEqual(40 + 1e-9);
      expect(out.y).toBeGreaterThanOrEqual(-1e-9);
      expect(out.y).toBeLessThanOrEqual(10 + 1e-9);
    }
  });
});

describe('movementPaths — run wiring', () => {
  it('returns the frozen zero offset for an entity with no path', () => {
    expect(advanceMovementPath(undefined, 1 / 60)).toBe(ZERO_PATH_OFFSET);
    expect(ZERO_PATH_OFFSET).toEqual({ x: 0, y: 0 });
  });

  it('returns the run object itself every frame (no per-frame allocation)', () => {
    const run = createMovementPathRun({ id: 'weave' }, createSeededRng(4));
    const scratch = run.scratch;
    const first = advanceMovementPath(run, 1 / 60);
    const second = advanceMovementPath(run, 1 / 60);
    expect(first).toBe(run);
    expect(second).toBe(run);
    // The run's scratch offset is reused, never reallocated.
    expect(run.scratch).toBe(scratch);
  });

  it('accepts a list of specs and sums their offsets in order', () => {
    const specs: readonly MovementPathSpec[] = [
      { id: 'weave', params: { phase: 0, amplitudeX: 10, amplitudeY: 0, frequency: 2 } },
      {
        id: 'strafe',
        params: {
          descendPx: 10,
          traversePx: 0,
          descendSpeed: 10,
          traverseSpeed: 0,
          direction: 1,
        },
      },
    ];
    const run: MovementPathRun = createMovementPathRun(specs, createSeededRng(5));
    expect(run.entries.map((entry) => entry.id)).toEqual(['weave', 'strafe']);

    const offset = advanceMovementPath(run, 0.5);
    // Compare against an independent run's entries stepped one by one.
    const fresh = createMovementPathRun(specs, createSeededRng(5));
    const weaveOut = sink();
    const strafeOut = sink();
    stepMovementPathEntry(fresh.entries[0], 0.5, weaveOut);
    stepMovementPathEntry(fresh.entries[1], 0.5, strafeOut);
    expect(offset.x).toBeCloseTo(weaveOut.x + strafeOut.x, 12);
    expect(offset.y).toBeCloseTo(weaveOut.y + strafeOut.y, 12);
    // The strafe component alone moved y; the weave left it untouched.
    expect(Math.abs(weaveOut.y)).toBe(0);
    expect(offset.y).toBeCloseTo(strafeOut.y, 12);
  });

  it('steps every entry through the one dispatcher', () => {
    for (const id of MOVEMENT_PATH_IDS) {
      const run = createMovementPathRun(DETERMINISM_SPECS[id], createSeededRng(11));
      const out = sink();
      stepMovementPathEntry(run.entries[0], 0.25, out);
      expect(Number.isFinite(out.x), `${id} x finite`).toBe(true);
      expect(Number.isFinite(out.y), `${id} y finite`).toBe(true);
    }
  });
});
