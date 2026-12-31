/**
 * Structural movement-path shapes — test-first unit contract
 * (AH-0MYAIN13C0079ZQW, test-first child of epic child
 * AH-0MYA3O5SQ00179KN "Enemy movement variation"; parent AC 1, 3, 6).
 *
 * ## Why this file exists
 *
 * The six-path vocabulary in `movementPaths.ts` is six *small bounded
 * offsets* layered on the same shared `driftX` formation slide, so every
 * formation archetype still travels left→right→left and differs only by a
 * wiggle. This suite pins the five **structural** shapes the epic adds, so
 * the implementation child (AH-0MYAIN1MD008QCAT "Define five structural path
 * shapes") turns a failing test green instead of inventing a rule:
 *
 * | Path id | Archetype | Characteristic motion |
 * |---------|-----------|-----------------------|
 * | `diagonal-run` | Scout | crosses the lane at a fixed diagonal angle, reflecting at the travel box |
 * | `vertical-patrol` | Tank | purely vertical oscillation about the spawn anchor |
 * | `spiral` | Swarm | tight repeating spiral about the spawn anchor |
 * | `circular-orbit` | Phaser | continuous circular orbit about its own anchor |
 * | `diagonal-wave` | Sine Waver | diagonal travel with a faster perpendicular weave |
 *
 * ## Red-before / green-after (the repo convention)
 *
 * Every case asserting a **new** shape is authored as Vitest `it.fails(...)`
 * against pre-change HEAD (cf. `src/vfx/impactStateFeedback.test.ts` and
 * `src/scenes/gym/spawnParity.test.ts`): the exports do not exist yet, so a
 * static import would fail `tsc --noEmit` and therefore the build. The
 * helpers below reach the module through a **non-literal typed view** and
 * throw with the missing export named, so the red run reports *what* is
 * absent. AH-0MYAIN1MD008QCAT **flips every `it.fails` back to a plain `it`**
 * once the shapes land; a leftover `it.fails` then fails the suite, so this is
 * a real target rather than a permanent exemption.
 *
 * Cases that pin behaviour the module **already** ships (the six legacy paths
 * stay registered, the tethered excursions close on their slot, the
 * allocation-free contract) are plain `it` — they are the no-regression half
 * of the AC and must stay green throughout.
 *
 * ## The pinned contract (AH-0MYAIN1MD008QCAT must match exactly)
 *
 * `src/scenes/core/movementPaths.ts` exports, for each of the five ids above:
 *
 * - the id added to `MovementPathId` **and** `MOVEMENT_PATH_IDS`;
 * - `seed<Shape>(rng: MovementRng, params?): <Shape>State` and
 *   `step<Shape>(state, dt, out: MovementPathOffset): void` — the same pure,
 *   allocation-free `seed…/step…` pair the six legacy paths use;
 * - at least one exported **named tuning constant** prefixed with the shape's
 *   SCREAMING_SNAKE name (`DIAGONAL_RUN_…`, `VERTICAL_PATROL_…`, `SPIRAL_…`,
 *   `CIRCULAR_ORBIT_…`, `DIAGONAL_WAVE_…`) — parameters live in named
 *   constants, never inline magic numbers;
 * - a registry entry in `MovementPathSpec` / `MovementPathEntry` so
 *   `createMovementPathEntry` + `advanceMovementPath` dispatch it.
 *
 * Plus the free-vs-tethered metadata the wiring children consume:
 * `MOVEMENT_PATH_ANCHOR_MODE: Readonly<Record<MovementPathId, 'free' |
 * 'tethered'>>` — the five new shapes are **free** (anchored at spawn, no
 * return to a formation slot) and the six legacy shapes stay **tethered**.
 *
 * ## Shape signatures are asserted geometrically, not numerically
 *
 * No test hard-codes an amplitude or period: the implementation owns the
 * tuning. Each shape is pinned by a *signature* its character implies and a
 * plain sinusoidal drift cannot satisfy —
 *
 * - `diagonal-run` — constant-speed travel (the per-frame step magnitude is
 *   the same on every frame between reversals), both axes moving;
 * - `vertical-patrol` — `x` is identically zero, `y` oscillates;
 * - `spiral` — the radius is **not** constant (it winds in/out) while both
 *   axes oscillate;
 * - `circular-orbit` — the radius **is** constant and non-zero;
 * - `diagonal-wave` — the perpendicular axis oscillates **more** times than
 *   the travel axis (the wave rides the diagonal).
 *
 * @module scenes/core/movementPaths.structural.test
 */

import { describe, expect, it } from 'vitest';

import * as movementPathsModule from './movementPaths';
import type { MovementPathOffset } from './movementPaths';

// ── Non-literal typed view of the not-yet-exported surface ──────────

type AnchorMode = 'free' | 'tethered';

/** An opaque seeded state handle: the steppers own its fields. */
type StructuralState = Record<string, unknown>;

/**
 * The surface `src/scenes/core/movementPaths.ts` must publish for the five
 * structural shapes (absent on pre-change HEAD).
 */
interface StructuralPathsModule {
  MOVEMENT_PATH_ANCHOR_MODE?: Readonly<Record<string, AnchorMode>>;
  seedDiagonalRun?: (
    rng: () => number,
    params?: Record<string, number>,
  ) => StructuralState;
  stepDiagonalRun?: (
    state: StructuralState,
    dt: number,
    out: MovementPathOffset,
  ) => void;
  seedVerticalPatrol?: (
    rng: () => number,
    params?: Record<string, number>,
  ) => StructuralState;
  stepVerticalPatrol?: (
    state: StructuralState,
    dt: number,
    out: MovementPathOffset,
  ) => void;
  seedSpiral?: (
    rng: () => number,
    params?: Record<string, number>,
  ) => StructuralState;
  stepSpiral?: (
    state: StructuralState,
    dt: number,
    out: MovementPathOffset,
  ) => void;
  seedCircularOrbit?: (
    rng: () => number,
    params?: Record<string, number>,
  ) => StructuralState;
  stepCircularOrbit?: (
    state: StructuralState,
    dt: number,
    out: MovementPathOffset,
  ) => void;
  seedDiagonalWave?: (
    rng: () => number,
    params?: Record<string, number>,
  ) => StructuralState;
  stepDiagonalWave?: (
    state: StructuralState,
    dt: number,
    out: MovementPathOffset,
  ) => void;
}

const structural = movementPathsModule as unknown as typeof movementPathsModule &
  StructuralPathsModule;

/** One shape's `seed…/step…` pair, resolved or named in the failure. */
interface StructuralShape {
  readonly id: string;
  /** SCREAMING_SNAKE prefix the shape's tuning constants carry. */
  readonly prefix: string;
  seed: (rng: () => number, params?: Record<string, number>) => StructuralState;
  step: (
    state: StructuralState,
    dt: number,
    out: MovementPathOffset,
  ) => void;
}

/** A shape identifier: resolved lazily so absence fails *inside* the test. */
interface StructuralShapeDescriptor {
  readonly id: string;
  /** SCREAMING_SNAKE prefix the shape's tuning constants carry. */
  readonly prefix: string;
}

/**
 * Fails with the missing export named when a shape's `seed…/step…` is absent.
 *
 * Deliberately called from inside each test body, never at module load: a
 * top-level throw would abort collection of the whole file and redden the
 * no-regression cases too.
 */
function shape({ id, prefix }: StructuralShapeDescriptor): StructuralShape {
  const seed = structural[`seed${camel(prefix)}` as keyof StructuralPathsModule];
  const step = structural[
    `step${camel(prefix)}` as keyof StructuralPathsModule
  ] as StructuralShape['step'] | undefined;
  if (typeof seed !== 'function' || typeof step !== 'function') {
    throw new Error(
      `Missing seed${camel(prefix)} / step${camel(prefix)} in ` +
        `src/scenes/core/movementPaths.ts — the '${id}' structural path does ` +
        `not exist yet (AH-0MYAIN1MD008QCAT).`,
    );
  }
  return { id, prefix, seed: seed as StructuralShape['seed'], step };
}

/** `DIAGONAL_RUN` → `DiagonalRun` (the export-suffix form of a prefix). */
function camel(prefix: string): string {
  return prefix
    .toLowerCase()
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');
}

/** The five structural shapes under contract, in roster order. */
const SHAPES: readonly StructuralShapeDescriptor[] = [
  { id: 'diagonal-run', prefix: 'DIAGONAL_RUN' },
  { id: 'vertical-patrol', prefix: 'VERTICAL_PATROL' },
  { id: 'spiral', prefix: 'SPIRAL' },
  { id: 'circular-orbit', prefix: 'CIRCULAR_ORBIT' },
  { id: 'diagonal-wave', prefix: 'DIAGONAL_WAVE' },
];

/** The six paths the vocabulary shipped before this epic (must stay). */
const LEGACY_IDS = [
  'weave',
  'swoop',
  'loop',
  'strafe',
  'bounce',
  'slot-swap',
] as const;

/** A playfield-scale bound: a free path must never fly an enemy off-screen. */
const PLAYFIELD_BOUND_PX = 512;

/** Fixed simulation step (~60 fps) every trace below is sampled at. */
const DT = 1 / 60;

/** A deterministic unit rng (`createSeededRng` is not needed for a pure fn). */
function rngFrom(seed: number): () => number {
  let state = (seed * 2654435761) >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

interface Trace {
  readonly xs: readonly number[];
  readonly ys: readonly number[];
}

/** Steps `shape` for `frames` frames from a freshly seeded state. */
function trace(
  descriptor: StructuralShapeDescriptor,
  seed: number,
  frames: number,
): Trace {
  const shapeUnderTest = shape(descriptor);
  const state = shapeUnderTest.seed(rngFrom(seed));
  const out: MovementPathOffset = { x: 0, y: 0 };
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i < frames; i++) {
    shapeUnderTest.step(state, DT, out);
    xs.push(out.x);
    ys.push(out.y);
  }
  return { xs, ys };
}

/** A deterministic uniform rng stand-in for the injected `MovementRng`. */
const SEEDED_RNG: () => number = rngFrom(0xa11ce);

/** Per-frame displacement magnitude of a trace (frame 0 excluded). */
function stepMagnitudes({ xs, ys }: Trace): number[] {
  const magnitudes: number[] = [];
  for (let i = 1; i < xs.length; i++) {
    magnitudes.push(
      Math.hypot(xs[i]! - xs[i - 1]!, ys[i]! - ys[i - 1]!),
    );
  }
  return magnitudes;
}

/** Per-frame radius (`√(x² + y²)`) of a trace. */
function radii({ xs, ys }: Trace): number[] {
  return xs.map((x, index) => Math.hypot(x, ys[index]!));
}

/** Indices where the sequence changes direction (local extrema). */
function extremaOf(values: readonly number[]): number[] {
  const extrema: number[] = [];
  for (let i = 1; i < values.length - 1; i++) {
    const before = values[i]! - values[i - 1]!;
    const after = values[i + 1]! - values[i]!;
    if (before === 0 || after === 0) continue;
    if (Math.sign(before) !== Math.sign(after)) extrema.push(i);
  }
  return extrema;
}

// ── Vocabulary and metadata ─────────────────────────────────────────

describe('structural path vocabulary (AH-0MYAIN13C0079ZQW, red-first)', () => {
  it('keeps the six legacy paths registered (no replacement)', () => {
    for (const id of LEGACY_IDS) {
      expect(
        movementPathsModule.MOVEMENT_PATH_IDS,
        `legacy path ${id} must stay in the vocabulary`,
      ).toContain(id);
    }
  });

  it.fails('registers the five structural path ids', () => {
    for (const { id } of SHAPES) {
      expect(
        movementPathsModule.MOVEMENT_PATH_IDS,
        `structural path ${id} missing from MOVEMENT_PATH_IDS`,
      ).toContain(id);
    }
  });

  it.fails('publishes free-vs-tethered anchor metadata for every path id', () => {
    const modes = structural.MOVEMENT_PATH_ANCHOR_MODE;
    expect(
      modes,
      'Missing MOVEMENT_PATH_ANCHOR_MODE in src/scenes/core/movementPaths.ts — ' +
        'the free/tethered classification the wiring children consume does not ' +
        'exist yet (AH-0MYAIN1MD008QCAT).',
    ).toBeDefined();
    for (const id of movementPathsModule.MOVEMENT_PATH_IDS) {
      expect(modes![id], `no anchor mode declared for ${id}`).toMatch(
        /^(free|tethered)$/,
      );
    }
    // Free = anchored at spawn, no return to a formation slot (Q3 = C).
    for (const { id } of SHAPES) {
      expect(modes![id], `${id} must be a free path`).toBe('free');
    }
    // Tethered = the slot-anchored excursions the gyms still run.
    for (const id of LEGACY_IDS) {
      expect(modes![id], `${id} must stay tethered`).toBe('tethered');
    }
  });

  it.fails('exports named tuning constants for every structural shape', () => {
    const exported = Object.keys(movementPathsModule);
    for (const { id, prefix } of SHAPES) {
      const constants = exported.filter(
        (name) => name.startsWith(`${prefix}_`) && name === name.toUpperCase(),
      );
      expect(
        constants,
        `no exported tuning constant for ${id} (expected ${prefix}_*) in ` +
          `src/scenes/core/movementPaths.ts — path parameters must be named ` +
          `constants, not inline magic numbers`,
      ).not.toHaveLength(0);
    }
  });
});

// ── Per-shape contract ──────────────────────────────────────────────

describe.each(SHAPES)('$id structural path', (descriptor) => {
  const { id } = descriptor;

  it.fails('is deterministic under a fixed seed and varies with the seed', () => {
    const first = trace(descriptor, 7, 240);
    const again = trace(descriptor, 7, 240);
    const other = trace(descriptor, 8, 240);

    expect(first.xs, 'same seed must replay identically').toEqual(again.xs);
    expect(first.ys, 'same seed must replay identically').toEqual(again.ys);
    expect(
      first.xs.concat(first.ys),
      'the seeded phase must vary between seeds (no two enemies overlap exactly)',
    ).not.toEqual(other.xs.concat(other.ys));
  });

  it.fails('stays finite, bounded and wrap-safe over a long simulated run', () => {
    // 60 s of frames plus two hostile deltas: a free path accumulates state
    // every frame, so a runaway integrator or an unclamped edge reflection
    // shows up here long before it could fly an enemy off the playfield.
    const shapeUnderTest = shape(descriptor);
    const state = shapeUnderTest.seed(SEEDED_RNG);
    const out: MovementPathOffset = { x: 0, y: 0 };
    for (let i = 0; i < 3600; i++) {
      shapeUnderTest.step(state, DT, out);
      expect(Number.isFinite(out.x), `frame ${i}: x escaped`).toBe(true);
      expect(Number.isFinite(out.y), `frame ${i}: y escaped`).toBe(true);
      expect(
        Math.abs(out.x),
        `frame ${i}: x left the playfield (${out.x})`,
      ).toBeLessThanOrEqual(PLAYFIELD_BOUND_PX);
      expect(
        Math.abs(out.y),
        `frame ${i}: y left the playfield (${out.y})`,
      ).toBeLessThanOrEqual(PLAYFIELD_BOUND_PX);
    }
    // A zero/negative delta must not poison the state (the legacy `frameStep`
    // guard the six paths already honour).
    shapeUnderTest.step(state, 0, out);
    shapeUnderTest.step(state, -1, out);
    shapeUnderTest.step(state, Number.NaN, out);
    expect(Number.isFinite(out.x)).toBe(true);
    expect(Number.isFinite(out.y)).toBe(true);
  });

  it.fails('seeds and steps without touching Math.random', () => {
    const shapeUnderTest = shape(descriptor);
    const original = Math.random;
    const spy = (() => {
      throw new Error('Math.random used inside the movement-path seam');
    }) as typeof Math.random;
    Math.random = spy;
    try {
      const state = shapeUnderTest.seed(SEEDED_RNG);
      const out: MovementPathOffset = { x: 0, y: 0 };
      for (let i = 0; i < 30; i++) shapeUnderTest.step(state, DT, out);
    } finally {
      Math.random = original;
    }
  });

  it.fails('flies continuously — a free path never parks on a slot', () => {
    // Free paths are anchored at spawn and keep flying their shape; unlike a
    // tethered excursion they have no idle phase sitting back at the slot.
    // At every sampled frame the envelope is moving (median per-frame speed
    // > 0 and no long dwell at rest).
    const { xs, ys } = trace(descriptor, 23, 600);
    const steps = stepMagnitudes({ xs, ys });
    const medians = [...steps].sort((a, b) => a - b);
    const median = medians[Math.floor(medians.length / 2)]!;
    expect(median, `${id} must keep moving every frame`).toBeGreaterThan(0.05);
    const atRest = steps.filter((magnitude) => magnitude < 1e-6).length;
    expect(atRest / steps.length, `${id} must not idle on its anchor`).toBeLessThan(
      0.05,
    );
  });

  it.fails('is dispatchable through the shared registry, allocation-free', () => {
    const run = movementPathsModule.createMovementPathRun(
      { id } as never,
      SEEDED_RNG,
    );
    expect(
      run.entries.map((entry) => entry.id),
      `${id} must have a registry entry in MovementPathSpec/MovementPathEntry`,
    ).toEqual([id]);

    // The one scene-facing seam returns the *same* object every frame: the
    // hot loop in `PlayScene._moveEnemies` / `GymFormationScene.tick` must
    // not allocate per enemy per frame.
    const first = movementPathsModule.advanceMovementPath(run, DT);
    const second = movementPathsModule.advanceMovementPath(run, DT);
    expect(first).toBe(run);
    expect(second).toBe(run);
    expect(Number.isFinite(run.x)).toBe(true);
    expect(Number.isFinite(run.y)).toBe(true);
  });
});

// ── Geometric signatures ────────────────────────────────────────────

/**
 * The shape of each path is what lets a player tell the archetypes apart, so
 * each signature below is the geometric character the roster table promises —
 * something a plain `driftX` sinusoid cannot produce.
 */
describe('structural path signatures (AH-0MYAIN13C0079ZQW, red-first)', () => {
  const byId = (id: string): StructuralShapeDescriptor => {
    const found = SHAPES.find((candidate) => candidate.id === id);
    expect(found, `missing shape under test: ${id}`).toBeDefined();
    return found!;
  };

  it.fails('diagonal-run travels at a constant speed on a fixed diagonal', () => {
    const { xs, ys } = trace(byId('diagonal-run'), 3, 240);

    // Both axes move: a diagonal run is not a lateral wiggle.
    expect(extremaOf(xs).length, 'x must reverse inside the travel box').toBeGreaterThan(0);
    expect(extremaOf(ys).length, 'y must reverse inside the travel box').toBeGreaterThan(0);

    // Constant-speed travel: between direction reversals every frame covers
    // the same distance, so the diagonal angle never changes (a sinusoidal
    // drift does not do this). Frames bracketing a box-reflection turn are
    // excluded — the turn can fall mid-frame.
    const steps = stepMagnitudes({ xs, ys });
    const turns = new Set<number>([
      ...extremaOf(xs).flatMap((index) => [index - 1, index]),
      ...extremaOf(ys).flatMap((index) => [index - 1, index]),
    ]);
    const straight = steps.filter((_, index) => !turns.has(index + 1));
    const sorted = [...straight].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)]!;
    expect(median, 'the run must actually move').toBeGreaterThan(0);
    expect(straight.length, 'the run must travel between turns').toBeGreaterThan(
      10,
    );
    for (const magnitude of straight) {
      expect(magnitude, 'per-frame travel must be constant').toBeCloseTo(median, 6);
    }
  });

  it.fails('vertical-patrol is purely vertical about its anchor', () => {
    const { xs, ys } = trace(byId('vertical-patrol'), 5, 240);

    expect(
      xs.every((x) => x === 0),
      'a vertical patrol never leaves its column',
    ).toBe(true);
    expect(
      extremaOf(ys).length,
      'the patrol must oscillate up and down, not drift one way',
    ).toBeGreaterThanOrEqual(2);
  });

  it.fails('spiral winds a varying radius around its anchor', () => {
    const { xs, ys } = trace(byId('spiral'), 11, 600);
    const radiiTrace = radii({ xs, ys });

    const spread = Math.max(...radiiTrace) - Math.min(...radiiTrace);
    const peak = Math.max(...radiiTrace);
    expect(
      spread / peak,
      'a spiral is not a fixed-radius circle: its radius must vary',
    ).toBeGreaterThan(0.05);
    // Both axes oscillate — a spiral is not a line or a single-axis sweep.
    expect(extremaOf(xs).length).toBeGreaterThan(1);
    expect(extremaOf(ys).length).toBeGreaterThan(1);
  });

  it.fails('circular-orbit holds a constant, non-zero radius', () => {
    const { xs, ys } = trace(byId('circular-orbit'), 13, 600);
    const radiiTrace = radii({ xs, ys });

    const radius = radiiTrace[0]!;
    expect(radius, 'the orbit must have a real radius').toBeGreaterThan(0);
    for (const value of radiiTrace) {
      expect(value, 'a circular orbit never changes radius').toBeCloseTo(radius, 6);
    }
    expect(
      extremaOf(xs).length,
      'a full orbit must be sampled, not a single frame',
    ).toBeGreaterThanOrEqual(2);
  });

  it.fails('diagonal-wave weaves faster across its travel axis', () => {
    const { xs, ys } = trace(byId('diagonal-wave'), 17, 600);

    const travelExtrema = extremaOf(xs).length;
    const weaveExtrema = extremaOf(ys).length;
    expect(travelExtrema, 'the wave must travel, not sit on its anchor').toBeGreaterThan(0);
    expect(
      weaveExtrema,
      'the perpendicular weave must oscillate more often than the travel',
    ).toBeGreaterThan(travelExtrema);
  });
});

// ── No-regression pins (green today, must stay green) ───────────────

describe('legacy path no-regression pins (AH-0MYAIN13C0079ZQW)', () => {
  it('advanceMovementPath returns the frozen zero offset without a run', () => {
    const offset = movementPathsModule.advanceMovementPath(undefined, DT);
    expect(offset).toBe(movementPathsModule.ZERO_PATH_OFFSET);
    expect(offset.x).toBe(0);
    expect(offset.y).toBe(0);
  });

  it('the tethered swoop and loop excursions close exactly on their slot', () => {
    // Tethered archetypes (Swooper, Looper) must still return to their slot
    // each cycle once the free/tethered split lands (parent AC 3).
    const cases = [
      {
        id: 'swoop',
        seed: () => movementPathsModule.seedSwoop(SEEDED_RNG, { intervalSeconds: 0 }),
        step: movementPathsModule.stepSwoop,
      },
      {
        id: 'loop',
        seed: () => movementPathsModule.seedLoop(SEEDED_RNG),
        step: movementPathsModule.stepLoop,
      },
    ] as const;

    for (const { id, seed, step } of cases) {
      const state = seed() as never;
      const out: MovementPathOffset = { x: 1, y: 1 };
      let peak = 0;
      let landedAfterExcursion = false;
      // 60 s of frames: long enough for several sorties/cycles.
      for (let frame = 0; frame < 3600; frame++) {
        step(state, DT, out);
        const magnitude = Math.abs(out.x) + Math.abs(out.y);
        peak = Math.max(peak, magnitude);
        if (
          peak > 1 &&
          Math.abs(out.x) < 1e-9 &&
          Math.abs(out.y) < 1e-9
        ) {
          landedAfterExcursion = true;
          break;
        }
      }
      expect(peak, `${id} must leave its slot`).toBeGreaterThan(1);
      expect(
        landedAfterExcursion,
        `${id} must rejoin its slot exactly each cycle`,
      ).toBe(true);
    }
  });
});