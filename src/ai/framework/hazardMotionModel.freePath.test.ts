/**
 * Free-path archetypes in the bot hazard motion model
 * (AH-0MYAIN37B0072UMH).
 *
 * The epic's five free-path archetypes (Scout, Tank, Phaser, Swarm, Sine Waver)
 * no longer drift as a formation: each flies a bounded shape about its spawn
 * anchor (a diagonal run, a vertical patrol, a circular orbit, a spiral, a
 * diagonal wave) and never returns to a formation slot. The bot's
 * `movementClass` map still files them as `formation` — that column drives wave
 * balance (R1–R4) and stays — so the class model's `formation` trajectory (a
 * straight drift that reflects at the arena bounds) predicts an anchored hazard
 * leaving its shape for good. Because the shape is bounded that prediction is
 * systematically **optimistic**: measured over the shipped shapes it
 * under-predicts the closest approach by up to ~25 px on the orbiting shapes,
 * while the ship's threat radius is 55 px.
 *
 * So the bot carries the free-path classification alongside the movement class
 * (`BotHazardPoint.anchored` / `anchoredArc`, set from the shared archetype
 * table in `src/scenes/core/movementPaths.ts` and
 * `ANCHORED_ARC_ARCHETYPES` in `enemyMovementClass.ts`) and, when
 * `tunables.anchoredHazardArcsEnabled` is on (the shipped `Default` preset;
 * off in the compiled factory defaults so every pinned pre-change fixture stays
 * byte-identical), predicts an **anchored-arc** archetype along the arc its own
 * fitted turn rate describes instead of a straight line. The measurement below
 * is why only the orbiting/spiralling shapes are `anchoredArc`: the arc is a
 * large improvement there and a regression on the Sine Waver's weave, which is
 * left on the class model unchanged.
 *
 * The shapes are built through the **shipped** movement seam
 * (`createMovementPathRun` / `advanceMovementPath` with the archetype's own
 * path id from the shared free-path table), so this file measures the predictor
 * against the motion the game actually plays.
 */

import { writeFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import type { BotHazardPoint } from './worldModel';
import { buildBotWorld } from './worldModel';
import {
  advanceAnchoredHazardMotion,
  predictMinimumSeparation,
} from './hazardMotionModel';
import { resolveCompetentTunables } from './competent/tunables';
import {
  ANCHORED_ARC_ARCHETYPES,
  isAnchoredArcArchetype,
  resolveEnemyMovementClass,
} from './enemyMovementClass';
import {
  FREE_PATH_ARCHETYPE_PATH_ID,
  FREE_PATH_ARCHETYPES,
  advanceMovementPath,
  createMovementPathRun,
  type FreePathArchetype,
} from '../../scenes/core/movementPaths';
import { createSeededRng } from '../../core/rng';
import type { WrapWorld } from '../../utils/wrapGeometry';
import { HAZARD_MAX_CURVATURE } from './hazardVelocity';
import { enemy, makeSnapshot } from './testFixtures';

const WORLD: WrapWorld = { width: 960, height: 540 };
/** The shipped simulation step (60 Hz). */
const DT = 1 / 60;
/** Ticks recorded for one trajectory (4 s). */
const TICKS = 240;
/** The shipped hazard prediction horizon (seconds). */
const HORIZON = 0.6;
const HORIZON_TICKS = Math.round(HORIZON / DT);
/** First sampled tick (leaves the tracker two prior positions to fit from). */
const FIRST_TICK = 30;
/** The anchor the shapes are seeded around (they stay within ~120 px of it). */
const ANCHOR = { x: 480, y: 270 } as const;
/** A ship sitting in the shapes' neighbourhood, at rest. */
const SHIP = { x: 480, y: 330, vx: 0, vy: 0 } as const;

/** The shipped settings: the model on, anchored arcs on (the `Default` preset). */
const T = resolveCompetentTunables({
  hazardMotionModelEnabled: true,
  anchoredHazardArcsEnabled: true,
});
/** The compiled defaults: anchored arcs off, so the class model is unchanged. */
const T_COMPILED = resolveCompetentTunables({
  hazardMotionModelEnabled: true,
});

interface Sample {
  readonly x: number;
  readonly y: number;
}

/** The archetype's shipped free-path trajectory from {@link ANCHOR}. */
function trajectory(archetype: FreePathArchetype, seed: number): Sample[] {
  const run = createMovementPathRun(
    { id: FREE_PATH_ARCHETYPE_PATH_ID[archetype] },
    createSeededRng(seed),
  );
  // The entity's anchor rule: base = spawn − the seeded t = 0 offset, so the
  // shape starts exactly at the anchor.
  const baseX = ANCHOR.x - run.initialX;
  const baseY = ANCHOR.y - run.initialY;
  const out: Sample[] = [];
  for (let i = 0; i < TICKS; i += 1) {
    advanceMovementPath(run, DT);
    out.push({ x: baseX + run.x, y: baseY + run.y });
  }
  return out;
}

/** The tracker's curvature fit: the turn rate of the last two steps, clamped. */
function curvatureAt(points: readonly Sample[], i: number): number {
  if (i < 2) return 0;
  const h1 = Math.atan2(
    points[i].y - points[i - 1].y,
    points[i].x - points[i - 1].x,
  );
  const h0 = Math.atan2(
    points[i - 1].y - points[i - 2].y,
    points[i - 1].x - points[i - 2].x,
  );
  let turn = h1 - h0;
  while (turn > Math.PI) turn -= 2 * Math.PI;
  while (turn < -Math.PI) turn += 2 * Math.PI;
  const rate = turn / DT;
  return Math.max(-HAZARD_MAX_CURVATURE, Math.min(HAZARD_MAX_CURVATURE, rate));
}

interface ShapeMeasurement {
  readonly archetype: FreePathArchetype;
  readonly anchoredMeanAbsError: number;
  readonly anchoredBias: number;
  readonly straightMeanAbsError: number;
  readonly straightBias: number;
  readonly worstOptimism: number;
  readonly samples: number;
}

/** Measures the anchored and straight predictions against the truth. */
function measureShape(
  archetype: FreePathArchetype,
  seed: number,
): ShapeMeasurement {
  const points = trajectory(archetype, seed);
  const movementClass = resolveEnemyMovementClass(archetype);
  let anchoredAbs = 0;
  let anchoredBias = 0;
  let straightAbs = 0;
  let straightBias = 0;
  let worstOptimism = -Infinity;
  let samples = 0;

  for (let i = FIRST_TICK; i + HORIZON_TICKS < TICKS; i += 1) {
    const p = points[i];
    const vx = (p.x - points[i - 1].x) / DT;
    const vy = (p.y - points[i - 1].y) / DT;
    const curvature = curvatureAt(points, i);
    const hazard: BotHazardPoint = {
      x: p.x,
      y: p.y,
      vx,
      vy,
      movementClass,
      curvature,
      anchored: true,
      anchoredArc: isAnchoredArcArchetype(archetype),
    };
    // The true closest approach over the same horizon.
    let truth = Infinity;
    for (let j = i + 1; j <= i + HORIZON_TICKS; j += 1) {
      const d = Math.hypot(points[j].x - SHIP.x, points[j].y - SHIP.y);
      if (d < truth) truth = d;
    }
    const anchored = predictMinimumSeparation(SHIP, hazard, T, WORLD);
    // The straight class model this item replaces: the compiled default (arcs
    // off) is exactly the prediction the bot made before the classification.
    const straight = predictMinimumSeparation(SHIP, hazard, T_COMPILED, WORLD);
    anchoredAbs += Math.abs(anchored.separation - truth);
    anchoredBias += anchored.separation - truth;
    straightAbs += Math.abs(straight.separation - truth);
    straightBias += straight.separation - truth;
    // Positive means the model thinks the ship is safer than it is.
    worstOptimism = Math.max(worstOptimism, anchored.separation - truth);
    samples += 1;
  }

  return {
    archetype,
    anchoredMeanAbsError: anchoredAbs / samples,
    anchoredBias: anchoredBias / samples,
    straightMeanAbsError: straightAbs / samples,
    straightBias: straightBias / samples,
    worstOptimism,
    samples,
  };
}

const SEEDS = [1, 7, 23] as const;

/**
 * The shapes whose fitted arc improves the prediction — the ones the bot
 * classifies `anchoredArc` (the orbiting/spiralling shapes).
 */
const ARC_SHAPES: readonly FreePathArchetype[] = ['phaser', 'swarm'];

describe('free-path shapes in the bot hazard motion model (AH-0MYAIN37B0072UMH)', () => {
  const rows = FREE_PATH_ARCHETYPES.flatMap((archetype) =>
    SEEDS.map((seed) => ({ ...measureShape(archetype, seed), seed })),
  );

  it('carries the free-path classification on the hazard point', () => {
    const world = buildBotWorld(
      makeSnapshot({
        enemies: [
          enemy(100, 100, 'scout', true),
          enemy(200, 200, 'tank', true),
          enemy(300, 300, 'phaser', true),
          enemy(400, 400, 'march', true),
          enemy(500, 500, 'raider', true),
        ],
      }),
    );
    const byPosition = new Map(
      world.hazards.map((hazard) => [hazard.x, hazard]),
    );
    expect(byPosition.get(100)?.anchored).toBe(true);
    expect(byPosition.get(200)?.anchored).toBe(true);
    expect(byPosition.get(300)?.anchored).toBe(true);
    // Only the shapes the fitted arc describes well are `anchoredArc`.
    expect(byPosition.get(300)?.anchoredArc).toBe(true);
    expect(byPosition.get(200)?.anchoredArc).toBeUndefined();
    expect(byPosition.get(100)?.anchoredArc).toBeUndefined();
    // Tethered and self-driven archetypes stay on their movement class.
    expect(byPosition.get(400)?.anchored).toBeUndefined();
    expect(byPosition.get(500)?.anchored).toBeUndefined();
  });

  it('measures every shipped free-path shape over every seed', () => {
    expect(rows).toHaveLength(FREE_PATH_ARCHETYPES.length * SEEDS.length);
    for (const row of rows) {
      expect(row.samples, `${row.archetype}/${row.seed}`).toBeGreaterThan(0);
    }
    // Recorded evidence for the thresholds below, never a committed artefact.
    writeFileSync(
      '/tmp/free-path-anchored-model.json',
      JSON.stringify(rows, null, 2),
    );
  });

  it('anchors the arc only on the shapes the fitted arc describes (Phaser, Swarm)', () => {
    expect([...ANCHORED_ARC_ARCHETYPES].sort()).toEqual(['phaser', 'swarm']);
    for (const archetype of FREE_PATH_ARCHETYPES) {
      expect(
        isAnchoredArcArchetype(archetype),
        `${archetype} arc classification`,
      ).toBe(ARC_SHAPES.includes(archetype));
    }
  });

  it('predicts the anchored-arc shapes better than the straight drift model', () => {
    for (const archetype of ARC_SHAPES) {
      const shapeRows = rows.filter((row) => row.archetype === archetype);
      const anchored = mean(shapeRows.map((row) => row.anchoredMeanAbsError));
      const straight = mean(shapeRows.map((row) => row.straightMeanAbsError));
      expect(
        anchored,
        `${archetype}: anchored mean abs error ${anchored.toFixed(2)} px vs straight ${straight.toFixed(2)} px`,
      ).toBeLessThan(straight);
    }
  });

  it('leaves the non-arc free-path shapes byte-identical to the straight model', () => {
    // The diagonal run, the vertical patrol and the weave are not described by
    // a constant-curvature arc (see ANCHORED_ARC_ARCHETYPES), so their
    // prediction must be exactly what it was before this item.
    const unaffected = FREE_PATH_ARCHETYPES.filter(
      (archetype) => !ARC_SHAPES.includes(archetype),
    );
    expect(unaffected.sort()).toEqual(['scout', 'sine-waver', 'tank']);
    for (const row of rows.filter((r) => unaffected.includes(r.archetype))) {
      expect(
        row.anchoredMeanAbsError,
        `${row.archetype}/${row.seed} stays on the class model`,
      ).toBeCloseTo(row.straightMeanAbsError, 9);
      expect(row.anchoredBias).toBeCloseTo(row.straightBias, 9);
    }
  });

  it('never underpredicts the anchored-arc shapes by more than the documented bound', () => {
    // Optimism is the dangerous direction: the model thinks the ship is safer
    // than the shape's true closest approach. The straight drift model was
    // optimistic by up to ~19 px on these shapes.
    for (const row of rows.filter((r) => ARC_SHAPES.includes(r.archetype))) {
      expect(
        row.worstOptimism,
        `${row.archetype}/${row.seed} worst optimism`,
      ).toBeLessThan(ANCHORED_MAX_OPTIMISM_PX);
    }
  });

  it('leaves the prediction byte-identical when the tunable is off (pinned fixtures)', () => {
    const points = trajectory('phaser', 1);
    const p = points[40];
    const hazard: BotHazardPoint = {
      x: p.x,
      y: p.y,
      vx: (p.x - points[39].x) / DT,
      vy: (p.y - points[39].y) / DT,
      movementClass: 'formation',
      curvature: curvatureAt(points, 40),
      anchored: true,
      anchoredArc: true,
    };
    const off = predictMinimumSeparation(SHIP, hazard, T_COMPILED, WORLD);
    const withoutFlag = predictMinimumSeparation(
      SHIP,
      { ...hazard, anchored: undefined },
      T_COMPILED,
      WORLD,
    );
    expect(off).toEqual(withoutFlag);
    // ...and the anchored arc actually changes the answer when it is on.
    const on = predictMinimumSeparation(SHIP, hazard, T, WORLD);
    expect(on.separation).not.toBeCloseTo(off.separation, 6);
  });

  it('steps an anchored hazard along a circular arc (constant turn rate)', () => {
    const state = { x: 0, y: 0, vx: 100, vy: 0 };
    const rate = Math.PI; // a half-turn per second
    const dt = 0.05;
    advanceAnchoredHazardMotion(state, rate, dt);
    // A quarter circle of a 100 px radius arc: the heading has turned 9° and
    // the speed is preserved (a pure rotation of the velocity vector).
    expect(Math.hypot(state.vx, state.vy)).toBeCloseTo(100, 9);
    expect(Math.atan2(state.vy, state.vx)).toBeCloseTo(rate * dt, 9);
    // Zero curvature is exactly a straight step.
    const straight = { x: 0, y: 0, vx: 100, vy: 20 };
    advanceAnchoredHazardMotion(straight, 0, dt);
    expect(straight.x).toBeCloseTo(100 * dt, 9);
    expect(straight.y).toBeCloseTo(20 * dt, 9);
    // A stationary hazard does not move.
    const still = { x: 5, y: 5, vx: 0, vy: 0 };
    advanceAnchoredHazardMotion(still, rate, dt);
    expect(still).toEqual({ x: 5, y: 5, vx: 0, vy: 0 });
  });
});

/**
 * The bound on how optimistic the anchored-arc prediction may be (px): the
 * prediction must not claim the ship is more than this much safer than the
 * shape's true closest approach. Set from the recorded measurement (worst
 * measured optimism 22.4 px on the Swarm; the Phaser stays under 2.1 px) with
 * headroom; the straight drift model is optimistic by up to ~19 px on these
 * shapes.
 */
const ANCHORED_MAX_OPTIMISM_PX = 25;

function mean(values: readonly number[]): number {
  return values.reduce((a, b) => a + b, 0) / values.length;
}
