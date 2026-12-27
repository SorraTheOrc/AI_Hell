/**
 * Boundary-confusion harness tests
 * (AH-0MXROB5L0005E88T · child AC1–AC4 of epic AH-0MXRLSINN007930D).
 *
 * The metric is a pure fold over a per-tick trace, so the fold is tested on
 * hand-built synthetic traces with exactly the shapes the counters must
 * recognise:
 *
 * 1. **A hesitating crossing** — the ship flies at a target across the right
 *    seam, crosses it, stalls, then turns back the way it came. Every counter
 *    (seam crossings, bearing flips away from the committed target, U-turns
 *    and hesitation ticks) must be non-zero.
 * 2. **A clean crossing** — the same seam crossing flown straight through at
 *    constant speed: one seam crossing and **zero** confusion counters.
 *
 * The post-crossing window is asserted to come from the named
 * `CompetentBotTunables` field (`postSeamCrossingWindowSeconds`, the field
 * the parent epic introduces), never a literal in the harness: a reversal
 * beyond the default window is not counted, and a widened window counts it.
 *
 * The pinned baseline (`boundaryConfusion.baseline.json`) reproduces exactly,
 * following the `*.baseline.json` convention: the shipped compiled-default
 * brain over the documented seeded arena matrix equals the fixture, so a
 * later behaviour change cannot silently redefine "baseline" — and the
 * seam-crossing fix has its numeric *before* recorded here (the *after* is
 * re-recorded on the fix's own work item, per parent AC8).
 */

import { describe, expect, it } from 'vitest';

import pinnedBaseline from './boundaryConfusion.baseline.json';
import { COMPETENT_BOT_TUNABLES } from '../framework/competent/tunables';
import { stableStringify } from './report';
import {
  BOUNDARY_CONFUSION_COUNTERS,
  BOUNDARY_CONFUSION_DT,
  BOUNDARY_CONFUSION_SEEDS,
  BOUNDARY_CONFUSION_TICKS,
  boundarySamplesFromTelemetry,
  runBoundaryConfusion,
  summariseBoundaryConfusion,
  type BoundaryConfusionReport,
  type BoundaryConfusionSample,
} from './boundaryConfusion';
import type { TelemetryRecord } from './types';

/** The scripted field size (the arena's default). */
const WIDTH = 960;
const HEIGHT = 540;
const DT = 1 / 60;

/** The committed target for both synthetic traces: across the right seam. */
const TARGET = { x: 20, y: 270 };

/** Builds one sample. */
function sample(
  x: number,
  y: number,
  vx: number,
  vy: number,
  target: { x: number; y: number } | null = TARGET,
): BoundaryConfusionSample {
  return {
    x,
    y,
    vx,
    vy,
    ...(target === null ? {} : { targetX: target.x, targetY: target.y }),
  };
}

/**
 * The hesitating crossing: fly right at the target, cross the right seam,
 * stall, then turn back the way it came.
 */
function hesitatingCrossingTrace(): BoundaryConfusionSample[] {
  const samples: BoundaryConfusionSample[] = [
    // Committed flight at the target (bearing +x) at 300 px/s.
    sample(940, 270, 300, 0),
    sample(945, 270, 300, 0),
    sample(950, 270, 300, 0),
    // The seam crossing itself (950 → 5 is a wrap jump, not motion).
    sample(5, 270, 300, 0),
    // Hesitation: the ship bleeds speed to a hover right after the seam.
    sample(6, 270, 150, 0),
    sample(6.5, 270, 60, 0),
    sample(6.7, 270, 10, 0),
    sample(6.8, 270, 5, 0),
    sample(6.85, 270, 0, 0),
    // The U-turn: heading reverses away from the committed target.
    sample(6.8, 270, -100, 0),
    sample(6.5, 270, -300, 0),
    sample(6, 270, -300, 0),
  ];
  return samples;
}

/** The clean crossing: the same seam crossed straight through at speed. */
function cleanCrossingTrace(): BoundaryConfusionSample[] {
  const samples: BoundaryConfusionSample[] = [];
  let x = 940;
  for (let tick = 0; tick < 21; tick += 1) {
    samples.push(sample(x, 270, 300, 0));
    x += 5;
    if (x >= WIDTH) x -= WIDTH;
  }
  return samples;
}

describe('summariseBoundaryConfusion — synthetic traces', () => {
  it('counts every confusion counter on a hesitating crossing', () => {
    const summary = summariseBoundaryConfusion(hesitatingCrossingTrace(), {
      width: WIDTH,
      height: HEIGHT,
      dt: DT,
    });
    expect(summary.seamCrossings).toBeGreaterThan(0);
    expect(summary.bearingFlips).toBeGreaterThan(0);
    expect(summary.uTurns).toBeGreaterThan(0);
    expect(summary.hesitationTicks).toBeGreaterThan(0);
  });

  it('counts a clean crossing as one crossing and zero confusion', () => {
    const summary = summariseBoundaryConfusion(cleanCrossingTrace(), {
      width: WIDTH,
      height: HEIGHT,
      dt: DT,
    });
    expect(summary.seamCrossings).toBe(1);
    expect(summary.bearingFlips).toBe(0);
    expect(summary.uTurns).toBe(0);
    expect(summary.hesitationTicks).toBe(0);
  });

  it('does not count confusion on a trace that never crosses a seam', () => {
    const samples: BoundaryConfusionSample[] = [];
    let x = 100;
    for (let tick = 0; tick < 30; tick += 1) {
      samples.push(sample(x, 270, 300, 0));
      x += 5;
    }
    const summary = summariseBoundaryConfusion(samples, {
      width: WIDTH,
      height: HEIGHT,
      dt: DT,
    });
    expect(summary.seamCrossings).toBe(0);
    expect(summary.bearingFlips).toBe(0);
    expect(summary.uTurns).toBe(0);
    expect(summary.hesitationTicks).toBe(0);
  });

  it('leaves bearing flips uncounted when the trace carries no target', () => {
    const summary = summariseBoundaryConfusion(
      hesitatingCrossingTrace().map((s) => ({
        x: s.x,
        y: s.y,
        vx: s.vx,
        vy: s.vy,
      })),
      { width: WIDTH, height: HEIGHT, dt: DT },
    );
    expect(summary.seamCrossings).toBeGreaterThan(0);
    expect(summary.uTurns).toBeGreaterThan(0);
    expect(summary.bearingFlips).toBe(0);
  });
});

describe('the post-crossing window is the named tunables field', () => {
  it('defaults to the CompetentBotTunables field, not a literal', () => {
    const summary = summariseBoundaryConfusion(cleanCrossingTrace(), {
      width: WIDTH,
      height: HEIGHT,
      dt: DT,
    });
    expect(summary.postSeamCrossingWindowSeconds).toBe(
      COMPETENT_BOT_TUNABLES.postSeamCrossingWindowSeconds,
    );
  });

  /**
   * A crossing at tick 3 followed by slow continued flight (no reversal) and
   * a single U-turn at tick 80 — past the 1 s default window (60 ticks at
   * 60 Hz), inside a 2 s window (120 ticks).
   */
  function lateTurnTrace(): BoundaryConfusionSample[] {
    const samples: BoundaryConfusionSample[] = [
      sample(940, 270, 300, 0),
      sample(945, 270, 300, 0),
      sample(950, 270, 300, 0),
      sample(5, 270, 300, 0), // crossing
    ];
    let x = 5;
    for (let tick = 4; tick <= 80; tick += 1) {
      const vx = tick === 80 ? -300 : 5;
      samples.push(sample(x, 270, vx, 0));
      x += vx * DT;
    }
    return samples;
  }

  it('a reversal beyond the default window is not counted', () => {
    const withinDefault = summariseBoundaryConfusion(lateTurnTrace(), {
      width: WIDTH,
      height: HEIGHT,
      dt: DT,
    });
    // The slow post-crossing flight hovers below the hesitation floor, so
    // hesitation is counted, but the late reversal is outside the window.
    expect(withinDefault.hesitationTicks).toBeGreaterThan(0);
    expect(withinDefault.uTurns).toBe(0);
    expect(withinDefault.bearingFlips).toBe(0);
  });

  it('a widened window counts the same late reversal', () => {
    const widened = summariseBoundaryConfusion(lateTurnTrace(), {
      width: WIDTH,
      height: HEIGHT,
      dt: DT,
      postSeamCrossingWindowSeconds: 2,
    });
    expect(widened.uTurns).toBeGreaterThan(0);
    expect(widened.bearingFlips).toBeGreaterThan(0);
    expect(widened.postSeamCrossingWindowSeconds).toBe(2);
  });
});

describe('boundarySamplesFromTelemetry', () => {
  it('extracts a seam crossing and the nearest-hostile target from records', () => {
    const records: TelemetryRecord[] = [
      {
        kind: 'tick',
        schemaVersion: 1,
        tick: 0,
        state: {
          player: { x: 940, y: 270, vx: 300, vy: 0, facing: 0 },
          enemies: [{ x: 20, y: 270, alive: true, archetype: 'raider' }],
          enemyBullets: [],
          playerBullets: [],
          drops: [],
          minerals: [],
          hold: { minerals: 0 },
          boss: null,
        },
        input: { scheme: 'asteroids', forward: true, turnLeft: false, turnRight: false },
      },
      {
        kind: 'tick',
        schemaVersion: 1,
        tick: 1,
        state: {
          player: { x: 5, y: 270, vx: 300, vy: 0, facing: 0 },
          enemies: [{ x: 20, y: 270, alive: true, archetype: 'raider' }],
          enemyBullets: [],
          playerBullets: [],
          drops: [],
          minerals: [],
          hold: { minerals: 0 },
          boss: null,
        },
        input: { scheme: 'asteroids', forward: true, turnLeft: false, turnRight: false },
      },
    ];
    const samples = boundarySamplesFromTelemetry(records, {
      width: WIDTH,
      height: HEIGHT,
    });
    expect(samples).toHaveLength(2);
    expect(samples[1].targetX).toBe(20);
    const summary = summariseBoundaryConfusion(samples, {
      width: WIDTH,
      height: HEIGHT,
      dt: DT,
    });
    expect(summary.seamCrossings).toBe(1);
  });

  it('omits the target when no hostile is alive', () => {
    const records: TelemetryRecord[] = [
      {
        kind: 'tick',
        schemaVersion: 1,
        tick: 0,
        state: {
          player: { x: 100, y: 270, vx: 300, vy: 0, facing: 0 },
          enemies: [{ x: 20, y: 270, alive: false, archetype: 'raider' }],
          enemyBullets: [],
          playerBullets: [],
          drops: [],
          minerals: [],
          hold: { minerals: 0 },
          boss: null,
        },
        input: { scheme: 'asteroids', forward: true, turnLeft: false, turnRight: false },
      },
    ];
    const samples = boundarySamplesFromTelemetry(records, {
      width: WIDTH,
      height: HEIGHT,
    });
    expect(samples[0].targetX).toBeUndefined();
  });
});

describe('boundary-confusion baseline (AH-0MXROB5L0005E88T)', () => {
  let report: BoundaryConfusionReport;

  it('is deterministic — two runs of the documented matrix are byte-identical', () => {
    report = runBoundaryConfusion({
      seeds: BOUNDARY_CONFUSION_SEEDS,
      ticks: BOUNDARY_CONFUSION_TICKS,
      dt: BOUNDARY_CONFUSION_DT,
    });
    const again = runBoundaryConfusion({
      seeds: BOUNDARY_CONFUSION_SEEDS,
      ticks: BOUNDARY_CONFUSION_TICKS,
      dt: BOUNDARY_CONFUSION_DT,
    });
    expect(stableStringify(report)).toBe(stableStringify(again));
  }, 600_000);

  it('reproduces the pinned baseline exactly', () => {
    const measured = report ??
      runBoundaryConfusion({
        seeds: BOUNDARY_CONFUSION_SEEDS,
        ticks: BOUNDARY_CONFUSION_TICKS,
        dt: BOUNDARY_CONFUSION_DT,
      });
    expect(stableStringify(measured)).toBe(
      stableStringify(pinnedBaseline as BoundaryConfusionReport),
    );
  }, 600_000);

  it('records the measured window so the artifact is self-describing', () => {
    expect(pinnedBaseline.postSeamCrossingWindowSeconds).toBe(
      COMPETENT_BOT_TUNABLES.postSeamCrossingWindowSeconds,
    );
    for (const counter of BOUNDARY_CONFUSION_COUNTERS) {
      expect(pinnedBaseline.pooled).toHaveProperty(counter);
    }
  });
});