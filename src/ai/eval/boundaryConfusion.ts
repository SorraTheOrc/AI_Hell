/**
 * Deterministic **boundary-confusion metric** for the demo bot
 * (AH-0MXROB5L0005E88T · child AC8 of the seam-crossing epic
 * AH-0MXRLSINN007930D).
 *
 * ## Why this exists
 *
 * The seam-crossing fix needs a numeric before/after instead of an eyeball
 * judgement: the bot visibly hesitates, reverses or turns back the way it came
 * as it crosses a screen edge. This module turns a per-tick trace into a
 * small, deterministic set of counters:
 *
 * - **seam crossings** — ticks where the ship's position wraps across a field
 *   edge (a raw jump of more than half the field on either axis),
 * - **bearing flips away from the committed target** — inside the
 *   post-crossing window, the ship's heading turns more than 90° away from the
 *   bearing it was committed to at the crossing (the "target is now behind me
 *   on the other side of the seam" flip),
 * - **U-turns** — inside the post-crossing window, the ship's heading reverses
 *   by more than 90° relative to its heading at the crossing, target or no
 *   target,
 * - **hesitation ticks** — inside the post-crossing window, ticks where the
 *   ship's speed falls below {@link BOUNDARY_HESITATION_SPEED_PX_S} (a hover
 *   instead of progress).
 *
 * ## The measurement window
 *
 * The post-crossing window is **read from the named `CompetentBotTunables`
 * field** `postSeamCrossingWindowSeconds` (the field the parent epic
 * introduces), never a literal in the harness or its tests
 * (AC3). The summary records the window it was folded with, so a report is
 * self-describing.
 *
 * ## Purity
 *
 * Everything is a **pure** function of the trace, the field size, the tick
 * duration and the window: no wall clock, no RNG, no hidden state — a seeded
 * run's measurement is reproducible. Seam maths is the shared torus model
 * (`../framework/wrapGeometry`, itself re-exporting `src/utils/wrapGeometry`),
 * so the harness has no second body of seam maths.
 *
 * @module src/ai/eval/boundaryConfusion
 */

import {
  wrapAxis,
  wrappedBearing,
  wrappedAxisDelta,
  wrappedDistance,
  type WrapPoint,
  type WrapWorld,
} from '../framework/wrapGeometry';
import { createCompetentBotBrain } from '../framework/competent';
import { COMPETENT_BOT_TUNABLES } from '../framework/competent/tunables';
import { runArena } from './arena';
import type { TelemetryRecord } from './types';

/**
 * Speed floor (px/s) below which a post-crossing tick counts as **hesitation**
 * — a documented **measurement threshold**, not a tuning knob (mirroring
 * `SHORT_TURN_PRESS_MS` in `./turnChurn`). The ship cruising toward a target
 * moves well over 100 px/s; below 20 px/s it is hovering rather than making
 * progress.
 */
export const BOUNDARY_HESITATION_SPEED_PX_S = 20;

/**
 * The confusion counters, in documented order. Kept as a list so the baseline
 * guard, the pooled report and any CLI table cannot drift.
 */
export const BOUNDARY_CONFUSION_COUNTERS = Object.freeze([
  'seamCrossings',
  'bearingFlips',
  'uTurns',
  'hesitationTicks',
] as const);

/** One counter name in {@link BOUNDARY_CONFUSION_COUNTERS}. */
export type BoundaryConfusionCounter =
  (typeof BOUNDARY_CONFUSION_COUNTERS)[number];

/** One decision tick of the traced ship (the fields this metric reads). */
export interface BoundaryConfusionSample {
  /** Ship x position (px), in the field's own `[0, width)` space. */
  readonly x: number;
  /** Ship y position (px). */
  readonly y: number;
  /**
   * Ship velocity (px/s) after the tick, when recorded. When omitted the
   * heading and speed are derived from the positions of consecutive ticks.
   */
  readonly vx?: number;
  readonly vy?: number;
  /**
   * The committed target's position this tick (px), when the trace records
   * one. Omitted traces still measure crossings, U-turns and hesitation;
   * bearing flips are simply left uncounted.
   */
  readonly targetX?: number;
  readonly targetY?: number;
}

/** Options for {@link summariseBoundaryConfusion}. */
export interface BoundaryConfusionOptions {
  /** Playfield width (px) — the torus size. */
  readonly width: number;
  /** Playfield height (px) — the torus size. */
  readonly height: number;
  /** Seconds between consecutive ticks. */
  readonly dt: number;
  /**
   * Post-crossing measurement window (seconds). Defaults to the named
   * {@link COMPETENT_BOT_TUNABLES.postSeamCrossingWindowSeconds} field — the
   * parent epic's tunable window, never a literal in the harness.
   */
  readonly postSeamCrossingWindowSeconds?: number;
}

/** The boundary-confusion summary of one trace. */
export interface BoundaryConfusionSummary {
  /** Number of ticks sampled. */
  readonly samples: number;
  /** Seam crossings (a wrap jump on either axis). */
  readonly seamCrossings: number;
  /** Crossings whose ship turned away from the committed target bearing. */
  readonly bearingFlips: number;
  /** Crossings whose ship reversed its heading within the window. */
  readonly uTurns: number;
  /** Post-crossing ticks spent below the hesitation speed floor. */
  readonly hesitationTicks: number;
  /** The post-crossing window (seconds) this summary was folded with. */
  readonly postSeamCrossingWindowSeconds: number;
}

/** A unit 2-D vector (or the zero vector when the input is degenerate). */
interface Vec2 {
  readonly x: number;
  readonly y: number;
}

/** Normalises a vector, returning `null` for a zero/non-finite vector. */
function unit(vx: number, vy: number): Vec2 | null {
  const length = Math.hypot(vx, vy);
  if (!Number.isFinite(length) || length < 1e-6) return null;
  return { x: vx / length, y: vy / length };
}

/** Dot product of two unit vectors. */
function dot(a: Vec2, b: Vec2): number {
  return a.x * b.x + a.y * b.y;
}

/** The target point of a sample, or `null` when the trace carries none. */
function targetOf(sample: BoundaryConfusionSample): WrapPoint | null {
  if (
    sample.targetX === undefined ||
    sample.targetY === undefined ||
    !Number.isFinite(sample.targetX) ||
    !Number.isFinite(sample.targetY)
  ) {
    return null;
  }
  return { x: sample.targetX, y: sample.targetY };
}

/**
 * Summarises a per-tick trace into the deterministic boundary-confusion
 * counters.
 *
 * Each seam crossing opens a measurement window of
 * `postSeamCrossingWindowSeconds` ticks after the crossing tick. Within that
 * window a U-turn and a bearing flip are each counted **once per crossing**
 * (the first qualifying tick), while every hesitation tick in the window is
 * counted. A tick that falls inside two overlapping windows is measured once
 * per window.
 *
 * @param samples — the per-tick trace, in time order.
 * @param options — field size, tick duration and the window override.
 */
export function summariseBoundaryConfusion(
  samples: readonly BoundaryConfusionSample[],
  options: BoundaryConfusionOptions,
): BoundaryConfusionSummary {
  const { width, height } = options;
  const dt = Math.max(0, options.dt);
  const windowSeconds = Math.max(
    0,
    options.postSeamCrossingWindowSeconds ??
      COMPETENT_BOT_TUNABLES.postSeamCrossingWindowSeconds,
  );
  const windowTicks = dt > 0 ? Math.max(0, Math.round(windowSeconds / dt)) : 0;
  const world: WrapWorld = { width, height };

  /** The velocity at tick `i`: recorded, else derived from a wrapped delta. */
  const velocityAt = (i: number): Vec2 => {
    const sample = samples[i];
    if (
      sample.vx !== undefined &&
      sample.vy !== undefined &&
      Number.isFinite(sample.vx) &&
      Number.isFinite(sample.vy)
    ) {
      return { x: sample.vx, y: sample.vy };
    }
    if (i > 0 && dt > 0) {
      const previous = samples[i - 1];
      return {
        x: wrappedAxisDelta(previous.x, sample.x, width) / dt,
        y: wrappedAxisDelta(previous.y, sample.y, height) / dt,
      };
    }
    return { x: 0, y: 0 };
  };

  let seamCrossings = 0;
  let bearingFlips = 0;
  let uTurns = 0;
  let hesitationTicks = 0;

  for (let c = 1; c < samples.length; c += 1) {
    const previous = samples[c - 1];
    const current = samples[c];
    const rawDx = current.x - previous.x;
    const rawDy = current.y - previous.y;
    // A seam crossing is a raw jump across more than half the field: real
    // per-tick motion is a fraction of a pixel at any ship speed.
    if (
      !(Math.abs(rawDx) > width / 2 || Math.abs(rawDy) > height / 2)
    ) {
      continue;
    }
    seamCrossings += 1;

    const headingAtCrossing = unit(velocityAt(c).x, velocityAt(c).y);
    const target = targetOf(current);
    const bearingAtCrossing = target
      ? wrappedBearing(current, target, world)
      : null;
    const committedBearing =
      bearingAtCrossing && (bearingAtCrossing.x !== 0 || bearingAtCrossing.y !== 0)
        ? bearingAtCrossing
        : null;

    let turned = false;
    let flipped = false;
    const end = Math.min(samples.length - 1, c + windowTicks);
    for (let t = c + 1; t <= end; t += 1) {
      const velocity = velocityAt(t);
      if (Math.hypot(velocity.x, velocity.y) < BOUNDARY_HESITATION_SPEED_PX_S) {
        hesitationTicks += 1;
      }
      if (!headingAtCrossing || turned) continue;
      const heading = unit(velocity.x, velocity.y);
      if (!heading) continue;
      if (dot(heading, headingAtCrossing) < 0) {
        turned = true;
        uTurns += 1;
      }
      if (!flipped && committedBearing && dot(heading, committedBearing) < 0) {
        flipped = true;
        bearingFlips += 1;
      }
    }
  }

  return {
    samples: samples.length,
    seamCrossings,
    bearingFlips,
    uTurns,
    hesitationTicks,
    postSeamCrossingWindowSeconds: windowSeconds,
  };
}

/** Options for {@link boundarySamplesFromTelemetry}. */
export interface BoundaryTelemetryOptions {
  /** Playfield width (px); defaults to the tunables' playfield size. */
  readonly width?: number;
  /** Playfield height (px); defaults to the tunables' playfield size. */
  readonly height?: number;
}

/**
 * Extracts the per-tick boundary-confusion samples from an arena telemetry
 * run.
 *
 * The arena records the ship's position and velocity on every tick record
 * (`TelemetryTickRecord.state.player`), so any seeded run is measurable
 * without new instrumentation. The **committed target** is the nearest live
 * hostile on the torus (the shared wrapped distance), the deterministic proxy
 * a telemetry trace offers; ticks with no live hostile carry no target, so
 * bearing flips are left uncounted there.
 */
export function boundarySamplesFromTelemetry(
  records: readonly TelemetryRecord[],
  options: BoundaryTelemetryOptions = {},
): BoundaryConfusionSample[] {
  const width = options.width ?? COMPETENT_BOT_TUNABLES.playfieldWidth;
  const height = options.height ?? COMPETENT_BOT_TUNABLES.playfieldHeight;
  const world: WrapWorld = { width, height };
  const samples: BoundaryConfusionSample[] = [];
  for (const record of records) {
    if (record.kind !== 'tick') continue;
    const player = record.state.player;
    const from: WrapPoint = {
      x: wrapAxis(player.x, width),
      y: wrapAxis(player.y, height),
    };
    let target: WrapPoint | null = null;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const enemy of record.state.enemies) {
      if (!enemy.alive) continue;
      const point: WrapPoint = {
        x: wrapAxis(enemy.x, width),
        y: wrapAxis(enemy.y, height),
      };
      const distance = wrappedDistance(from, point, world);
      if (distance < bestDistance) {
        bestDistance = distance;
        target = point;
      }
    }
    samples.push({
      x: from.x,
      y: from.y,
      vx: player.vx,
      vy: player.vy,
      ...(target ? { targetX: target.x, targetY: target.y } : {}),
    });
  }
  return samples;
}

/**
 * Seeds the documented boundary-confusion baseline measures.
 *
 * Chosen so the recorded **before** figure exercises every counter: across
 * the three seeded runs the pooled baseline carries seam crossings, bearing
 * flips, U-turns and hesitation ticks all non-zero (seed 7 is also part of
 * the activity baseline's matrix, keeping the harnesses comparable).
 */
export const BOUNDARY_CONFUSION_SEEDS: readonly number[] = Object.freeze([
  7, 42, 5,
]);

/** Ticks per documented baseline run: 30 simulated seconds at 60 Hz. */
export const BOUNDARY_CONFUSION_TICKS = 1800;

/** Fixed simulation step (seconds): 60 Hz, matching the arena default. */
export const BOUNDARY_CONFUSION_DT = 1 / 60;

/** One seed's measured boundary-confusion row. */
export interface BoundaryConfusionRunRow {
  readonly seed: number;
  readonly ticks: number;
  readonly seamCrossings: number;
  readonly bearingFlips: number;
  readonly uTurns: number;
  readonly hesitationTicks: number;
}

/** The whole boundary-confusion report. */
export interface BoundaryConfusionReport {
  readonly kind: 'boundary-confusion';
  readonly seeds: readonly number[];
  readonly ticks: number;
  readonly dt: number;
  /** The post-crossing window (s) the report was folded with. */
  readonly postSeamCrossingWindowSeconds: number;
  readonly runs: readonly BoundaryConfusionRunRow[];
  readonly pooled: {
    readonly ticks: number;
    readonly seamCrossings: number;
    readonly bearingFlips: number;
    readonly uTurns: number;
    readonly hesitationTicks: number;
  };
}

/** Options for {@link runBoundaryConfusion}. */
export interface BoundaryConfusionRunOptions {
  readonly seeds?: readonly number[];
  readonly ticks?: number;
  readonly dt?: number;
  readonly postSeamCrossingWindowSeconds?: number;
}

/**
 * Runs the documented seeded arena matrix through the shipped compiled-default
 * brain and folds each run's telemetry into boundary-confusion counters.
 *
 * Deterministic: the arena is seeded, the fold is pure and nothing reads a
 * clock. The report records the window it measured with, so the committed
 * baseline artifact is self-describing.
 */
export function runBoundaryConfusion(
  options: BoundaryConfusionRunOptions = {},
): BoundaryConfusionReport {
  const seeds = options.seeds ?? BOUNDARY_CONFUSION_SEEDS;
  const ticks = options.ticks ?? BOUNDARY_CONFUSION_TICKS;
  const dt = options.dt ?? BOUNDARY_CONFUSION_DT;
  const width = COMPETENT_BOT_TUNABLES.playfieldWidth;
  const height = COMPETENT_BOT_TUNABLES.playfieldHeight;
  const runs: BoundaryConfusionRunRow[] = [];
  let totalTicks = 0;
  let seamCrossings = 0;
  let bearingFlips = 0;
  let uTurns = 0;
  let hesitationTicks = 0;
  let windowSeconds = COMPETENT_BOT_TUNABLES.postSeamCrossingWindowSeconds;

  for (const seed of seeds) {
    const brain = createCompetentBotBrain({});
    const result = runArena(brain, { seed, ticks, dt });
    const summary = summariseBoundaryConfusion(
      boundarySamplesFromTelemetry(result.records, { width, height }),
      {
        width,
        height,
        dt,
        postSeamCrossingWindowSeconds: options.postSeamCrossingWindowSeconds,
      },
    );
    windowSeconds = summary.postSeamCrossingWindowSeconds;
    runs.push({
      seed,
      ticks: summary.samples,
      seamCrossings: summary.seamCrossings,
      bearingFlips: summary.bearingFlips,
      uTurns: summary.uTurns,
      hesitationTicks: summary.hesitationTicks,
    });
    totalTicks += summary.samples;
    seamCrossings += summary.seamCrossings;
    bearingFlips += summary.bearingFlips;
    uTurns += summary.uTurns;
    hesitationTicks += summary.hesitationTicks;
  }

  return {
    kind: 'boundary-confusion',
    seeds,
    ticks,
    dt,
    postSeamCrossingWindowSeconds: windowSeconds,
    runs,
    pooled: {
      ticks: totalTicks,
      seamCrossings,
      bearingFlips,
      uTurns,
      hesitationTicks,
    },
  };
}