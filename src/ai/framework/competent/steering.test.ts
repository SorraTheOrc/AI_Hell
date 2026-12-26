/**
 * Unit tests for the competent bot's steering primitives
 * (AH-0MUY08WX3000ZEVO, AC2/AC3/AC4).
 *
 * These assert observable steering behaviour (safe vs unsafe bearings, the
 * chosen path-around, aim alignment, forward-model braking) through the
 * public helpers — not implementation details.
 *
 * The sampled-prediction block (AH-0MWM0CB2Q003Y6AB) proves that the fan, the
 * `hazardThreatensPlayer` predicate and the `engage` kiting gate all consume
 * the **same** predictive test (one tunable flips all three), that the
 * engagement-target exemption survives it, and that the fan reuses its
 * per-tick geometry instead of allocating per bearing.
 */

import { describe, expect, it } from 'vitest';

import { buildBotWorld, type BotHazardPoint, type BotWorldPoint } from '../worldModel';
import { enemyHazardKey, BOSS_HAZARD_KEY } from '../hazardVelocity';
import { createBotMemory, resetBotMemory } from '../memory';
import { createCommittedBearingState } from '../commitment';
import type { BotBehaviourContext } from '../registry';
import {
  HAZARD_MOTION_MAX_SAMPLES,
  HAZARD_MOTION_SAMPLE_STEP,
  advanceHazardMotion,
  predictMinimumSeparation,
  type HazardMotionScratch,
} from '../hazardMotionModel';
import {
  bullet,
  DEFAULT_THRUSTER_CONFIG,
  enemy,
  boss,
  makeSnapshot,
  makeThrusterSnapshot,
} from '../testFixtures';
import { wrapPosition, wrappedDistance, type WrapWorld } from '../../../utils/wrapGeometry';
import {
  chooseWrappedRouteToPlayer,
  wrappedDeltaToPlayer,
} from '../wrapGeometry';
import {
  bearingTo,
  buildIntent,
  buildSteeringDerived,
  chooseSteeringDirection,
  evaluateDirection,
  hazardThreatensPlayer,
  interceptPoint,
  interceptPointClassAware,
  mayReverse,
  mayThrust,
  normalise,
  planSteering,
} from './steering';
import { COMPETENT_BOT_TUNABLES } from './tunables';
import type { EnemyMovementClass } from '../../../core/configTypes';
import { resolveCompetentTunables } from './tunables';
import { createCompetentBehaviours } from './behaviours';
import { COMPETENT_GOAL_IDS, createCompetentGoals } from './goals';
import { COMPETENT_BOT_CONTENT } from './content';

const T = COMPETENT_BOT_TUNABLES;
const PLAYER = { x: 480, y: 270, vx: 0, vy: 0 };

describe('evaluateDirection', () => {
  it('rejects a bearing that drives into a nearby hazard and accepts away', () => {
    const snapshot = makeSnapshot({
      player: PLAYER,
      enemies: [enemy(520, 270, 'scout')],
    });
    const world = buildBotWorld(snapshot);

    expect(evaluateDirection(1, 0, world, T).safe).toBe(false);
    expect(evaluateDirection(-1, 0, world, T).safe).toBe(true);
  });

  it('predictively rejects a bearing that crosses an in-flight shot path', () => {
    // A bullet to the right travelling left will meet a rightward-thrusting
    // ship head-on; a leftward bearing opens the range.
    const snapshot = makeSnapshot({
      player: PLAYER,
      enemyBullets: [bullet(600, 270, -100, 0)],
    });
    const world = buildBotWorld(snapshot);

    expect(evaluateDirection(1, 0, world, T).safe).toBe(false);
    expect(evaluateDirection(-1, 0, world, T).safe).toBe(true);
  });

  it('treats each of the four edges as a wrap, not a wall (AH-0MVT2VYN40076JKX)', () => {
    // From mid-playfield, driving straight at any edge is safe: the ship
    // crosses the seam and reappears on the opposite side. A raw-line wall
    // model would reject all four of these bearings.
    const snapshot = makeSnapshot({
      player: { x: 480, y: 270, vx: 0, vy: 0 },
    });
    const world = buildBotWorld(snapshot);
    const edgeBearings = [
      { name: 'left edge', dx: -1, dy: 0 },
      { name: 'right edge', dx: 1, dy: 0 },
      { name: 'top edge', dx: 0, dy: -1 },
      { name: 'bottom edge', dx: 0, dy: 1 },
    ];
    for (const { name, dx, dy } of edgeBearings) {
      expect(evaluateDirection(dx, dy, world, T).safe, name).toBe(true);
    }
  });

  // AH-0MXROBAX0002NNT0: one case per arena edge. With everything else
  // equal (an empty world), a bearing that crosses the nearby seam must not
  // be out-scored by a bearing that hugs the seam: the edge is no longer a
  // clearance sink, so both keep the full clearance cap.
  const edgeCases = [
    {
      name: 'left',
      player: { x: 20, y: 270 },
      crossing: { x: -1, y: 0 },
      hugging: { x: 0, y: 1 },
    },
    {
      name: 'right',
      player: { x: T.playfieldWidth - 20, y: 270 },
      crossing: { x: 1, y: 0 },
      hugging: { x: 0, y: 1 },
    },
    {
      name: 'top',
      player: { x: 480, y: 20 },
      crossing: { x: 0, y: -1 },
      hugging: { x: 1, y: 0 },
    },
    {
      name: 'bottom',
      player: { x: 480, y: T.playfieldHeight - 20 },
      crossing: { x: 0, y: 1 },
      hugging: { x: 1, y: 0 },
    },
  ];
  for (const edge of edgeCases) {
    it(`does not discount a seam-crossing bearing on the ${edge.name} edge (AH-0MXROBAX0002NNT0)`, () => {
      const world = buildBotWorld(
        makeSnapshot({ player: { ...edge.player, vx: 0, vy: 0 } }),
      );
      const crossing = evaluateDirection(
        edge.crossing.x,
        edge.crossing.y,
        world,
        T,
      );
      const hugging = evaluateDirection(edge.hugging.x, edge.hugging.y, world, T);
      expect(crossing.safe).toBe(true);
      expect(hugging.safe).toBe(true);
      // Neither bearing is discounted merely for reaching an edge.
      expect(crossing.clearance).toBe(T.clearanceCap);
      expect(hugging.clearance).toBe(T.clearanceCap);
      expect(crossing.clearance).toBeGreaterThanOrEqual(hugging.clearance);
    });
  }
});

describe('chooseSteeringDirection', () => {
  it('uses the direct objective bearing when it is clear', () => {
    const snapshot = makeSnapshot({ player: PLAYER });
    const world = buildBotWorld(snapshot);
    const chosen = chooseSteeringDirection({ x: 1, y: 0 }, world, T);
    expect(chosen.x).toBeCloseTo(1, 6);
    expect(chosen.y).toBeCloseTo(0, 6);
  });

  it('lets a genuine hazard, not the nearby edge, decide a seam-side detour (AH-0MXROBAX0002NNT0)', () => {
    // Player 20 px inside the left seam with a hazard 30 px across it,
    // directly on the objective bearing. The hazard — not the seam — rejects
    // the direct bearing and clamps clearance to 30 px; a safe detour exists.
    const world = buildBotWorld(
      makeSnapshot({
        player: { x: 20, y: 270, vx: 0, vy: 0 },
        enemies: [enemy(T.playfieldWidth - 10, 270, 'scout')],
      }),
    );
    const direct = evaluateDirection(-1, 0, world, T);
    expect(direct.safe).toBe(false);
    expect(direct.clearance).toBe(30);

    const chosen = chooseSteeringDirection({ x: -1, y: 0 }, world, T);
    const chosenSafety = evaluateDirection(chosen.x, chosen.y, world, T);
    expect(chosenSafety.safe).toBe(true);
    // The hazard clearance still clamps below the clearance cap and rank the
    // escape, while the choice detours off the blocked direct bearing.
    expect(chosenSafety.clearance).toBe(30);
    expect(chosen.x).toBeGreaterThanOrEqual(-1e-6);
  });

  it('paths around a hazard on the direct line while still progressing', () => {
    // Hazard offset to the lower-right of the direct rightward line, so a
    // safe bearing still exists with positive progress.
    const snapshot = makeSnapshot({
      player: PLAYER,
      enemies: [enemy(520, 300, 'scout')],
    });
    const world = buildBotWorld(snapshot);
    const chosen = chooseSteeringDirection({ x: 1, y: 0 }, world, T);

    expect(evaluateDirection(chosen.x, chosen.y, world, T).safe).toBe(true);
    // It dodged upward/away from the hazard (lower-right) rather than
    // rejecting and stalling.
    expect(chosen.y).toBeLessThan(0);
    expect(chosen.x).toBeGreaterThan(0);
  });
});

describe('planSteering', () => {
  it('keeps the direct aim and coasts when in range (AC3)', () => {
    const snapshot = makeSnapshot({ player: PLAYER });
    const world = buildBotWorld(snapshot);
    const intent = planSteering({ x: 1, y: 0 }, world, T, {
      thrust: false,
      longTravel: false,
    });
    expect(intent.dirX).toBeCloseTo(1, 6);
    expect(intent.dirY).toBeCloseTo(0, 6);
    expect(intent.thrust).toBe(false);
  });

  it('forces thrust on while pathing around an obstacle', () => {
    const snapshot = makeSnapshot({
      player: PLAYER,
      enemies: [enemy(520, 300, 'scout')],
    });
    const world = buildBotWorld(snapshot);
    const intent = planSteering({ x: 1, y: 0 }, world, T, {
      thrust: false,
      longTravel: false,
    });
    expect(intent.thrust).toBe(true);
    expect(evaluateDirection(intent.dirX, intent.dirY, world, T).safe).toBe(
      true,
    );
  });

  it('returns idle for a zero objective', () => {
    const snapshot = makeSnapshot({ player: PLAYER });
    const world = buildBotWorld(snapshot);
    const intent = planSteering({ x: 0, y: 0 }, world, T, {
      thrust: true,
      longTravel: false,
    });
    expect(intent).toMatchObject({ dirX: 0, dirY: 0, thrust: false });
  });
});

describe('wrap-aware objective steering (AH-0MVT2VYN40076JKX)', () => {
  it('steers across the seam when the wrapped route to the objective is shorter', () => {
    // Player near the right edge, target near the left edge. The raw delta is
    // −800 px (left); the wrapped route is +160 px (right, across the seam).
    const player = { x: 900, y: 270, vx: 0, vy: 0 };
    const target = { x: 100, y: 270 };
    const snapshot = makeSnapshot({ player });
    const world = buildBotWorld(snapshot);

    const rawDelta = { x: target.x - player.x, y: target.y - player.y };
    const wrappedDelta = wrappedDeltaToPlayer(player, target, T);
    expect(Math.abs(wrappedDelta.x)).toBeLessThan(Math.abs(rawDelta.x));

    const intent = planSteering(wrappedDelta, world, T, {
      thrust: true,
      longTravel: false,
    });
    // The chosen bearing points at the seam duplicate (rightwards), not at the
    // raw leftward line.
    expect(intent.dirX).toBeGreaterThan(0.9);
  });

  it('keeps the raw bearing when the raw line is already shortest', () => {
    const player = { x: 400, y: 270, vx: 0, vy: 0 };
    const target = { x: 500, y: 270 };
    const snapshot = makeSnapshot({ player });
    const world = buildBotWorld(snapshot);

    const rawDelta = { x: target.x - player.x, y: target.y - player.y };
    const wrappedDelta = wrappedDeltaToPlayer(player, target, T);
    expect(wrappedDelta).toEqual(rawDelta);

    const intent = planSteering(wrappedDelta, world, T, {
      thrust: true,
      longTravel: false,
    });
    expect(intent.dirX).toBeCloseTo(1, 6);
    expect(intent.dirY).toBeCloseTo(0, 6);
  });

  it('commits one duplicate when raw and wrapped routes swap by a tiny margin (AC4)', () => {
    // The target sits near the exact half-width, so the raw and wrapped routes
    // are almost equal. Each tick nudges it ±0.4 px, swapping which route is
    // nominally shorter. Without hysteresis the committed route would flip
    // every tick.
    const half = T.playfieldWidth / 2;
    const player = { x: 100, y: 270 };
    const routes: string[] = [];
    let previous: 'raw' | 'wrapped' | undefined;
    for (let tick = 0; tick < 8; tick += 1) {
      const target = {
        x: 100 + half + (tick % 2 === 0 ? 0.4 : -0.4),
        y: 270,
      };
      const choice = chooseWrappedRouteToPlayer(player, target, T, {
        previous,
      });
      routes.push(choice.route);
      previous = choice.route;
    }
    // The committed duplicate never oscillates.
    expect(new Set(routes).size).toBe(1);
  });
});

describe('mayThrust (forward model, AC10 parity)', () => {
  it('thrusts when far, coasts when the stopping distance exceeds the gap', () => {
    const moving = makeSnapshot({
      player: { x: 480, y: 270, vx: 175, vy: 0 },
    });
    // v=175, a=100 -> stopping distance ~153 px.
    expect(mayThrust(moving, T, 400, 18)).toBe(true);
    expect(mayThrust(moving, T, 100, 18)).toBe(false);
  });
});

describe('normalise', () => {
  it('returns a unit vector or the zero vector', () => {
    expect(normalise(3, 4)).toEqual({ x: 0.6, y: 0.8 });
    expect(normalise(0, 0)).toEqual({ x: 0, y: 0 });
  });
});

/** Small deterministic PRNG (mulberry32) for the sampled property test. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('sampled safety property (AC4)', () => {
  it('never picks an unsafe bearing when any fan bearing is safe', () => {
    const random = mulberry32(0xbeef);
    for (let sample = 0; sample < 200; sample += 1) {
      const px = 40 + random() * (T.playfieldWidth - 80);
      const py = 40 + random() * (T.playfieldHeight - 80);
      const enemyX = random() * T.playfieldWidth;
      const enemyY = random() * T.playfieldHeight;
      const bulletX = random() * T.playfieldWidth;
      const bulletY = random() * T.playfieldHeight;
      const snapshot = makeSnapshot({
        player: { x: px, y: py, vx: 0, vy: 0 },
        enemies: [enemy(enemyX, enemyY, random() < 0.5 ? 'scout' : 'asteroid')],
        enemyBullets: [
          bullet(
            bulletX,
            bulletY,
            (random() - 0.5) * 200,
            (random() - 0.5) * 200,
          ),
        ],
      });
      const world = buildBotWorld(snapshot);
      const objective = normalise(random() - 0.5, random() - 0.5);
      if (objective.x === 0 && objective.y === 0) continue;

      const chosen = chooseSteeringDirection(objective, world, T);
      const chosenSafe = evaluateDirection(chosen.x, chosen.y, world, T).safe;
      if (chosenSafe) continue;

      // The chosen bearing may only be unsafe when every fan bearing is.
      const baseAngle = Math.atan2(objective.y, objective.x);
      const anySafe = T.fanDegrees.some((offsetDeg) => {
        const angle = baseAngle + (offsetDeg * Math.PI) / 180;
        return evaluateDirection(
          Math.cos(angle),
          Math.sin(angle),
          world,
          T,
        ).safe;
      });
      expect(anySafe).toBe(false);
    }
  });
});

// ── Reverse-thrust primitives (AH-0MV1J0OHP0072XA5) ─────────────────

describe('buildIntent — reverse flag (AC4/AC6)', () => {
  it('defaults reverse to false and carries an explicit true', () => {
    expect(buildIntent(1, 0).reverse).toBe(false);
    expect(buildIntent(1, 0, false, false, true).reverse).toBe(true);
  });
});

describe('planSteering — reverse passthrough (AC1/AC3)', () => {
  it('requests reverse only when the options ask for it', () => {
    const snapshot = makeSnapshot({ player: PLAYER });
    const world = buildBotWorld(snapshot);
    expect(
      planSteering({ x: 1, y: 0 }, world, T, {
        thrust: false,
        longTravel: false,
        reverse: true,
      }).reverse,
    ).toBe(true);
    expect(
      planSteering({ x: 1, y: 0 }, world, T, {
        thrust: false,
        longTravel: false,
      }).reverse,
    ).toBe(false);
  });
});

describe('mayReverse — reverse-brake predicate (AC1/AC2)', () => {
  it('fires when forward thrust would overshoot and the gap is within the imminent-overshoot threshold', () => {
    const moving = makeSnapshot({
      player: { x: 480, y: 270, vx: 100, vy: 0 },
    });
    // distance=50, arrivalRadius=18 → gap=32.  Default threshold is 36 (2×
    // collectArrivalRadius).  v=100, a=100 → friction stop ~50 px > 32
    // (forward overshoots) but reverse stop ~25 px <= 32 and v <= reverse
    // cap 120, so the retro correction fits the gap (AC1 forward model).
    expect(mayReverse(moving, T, 50, 18)).toBe(true);
  });

  it('does not fire when even reverse thrust cannot stop the ship within the gap', () => {
    // v=175: friction stop ~153 px and reverse stop ~76.6 px both exceed the
    // 32 px gap, so a press is futile — the pre-change model omitted reverse
    // physics entirely and requested it here regardless (AC1 fix).
    const moving = makeSnapshot({
      player: { x: 480, y: 270, vx: 175, vy: 0 },
    });
    expect(mayReverse(moving, T, 50, 18)).toBe(false);
  });

  it('does not fire during the normal deceleration phase when gap is above the threshold', () => {
    const moving = makeSnapshot({
      player: { x: 480, y: 270, vx: 175, vy: 0 },
    });
    // distance=100, arrivalRadius=18 → gap=82 > 36 threshold.  Ship coasts
    // on friction; reverse must not fire.
    expect(mayReverse(moving, T, 100, 18)).toBe(false);
  });

  it('never fires when the ship is stopped or the gap is huge', () => {
    const stopped = makeSnapshot({ player: PLAYER });
    expect(mayReverse(stopped, T, 100, 18)).toBe(false);
    const moving = makeSnapshot({
      player: { x: 480, y: 270, vx: 175, vy: 0 },
    });
    expect(mayReverse(moving, T, 900, 18)).toBe(false);
  });

  it('never fires when reverse braking is disabled', () => {
    const moving = makeSnapshot({
      player: { x: 480, y: 270, vx: 175, vy: 0 },
    });
    expect(mayReverse(moving, { ...T, reverseBrakeEnabled: false }, 100, 18)).toBe(
      false,
    );
  });
});

// ── Thruster-config default-equivalence baseline (AH-0MV85WFHQ0016FTA) ─

describe('thruster-config default equivalence (AH-0MV85WFHQ0016FTA)', () => {
  it("pins today's physics constants as the baseline defaults", () => {
    // The no-config fallback must equal the shipped ship config; this is the
    // contract the live-thruster refactor must preserve bit-for-bit.
    expect(COMPETENT_BOT_TUNABLES.playerSpeed).toBe(175);
    expect(COMPETENT_BOT_TUNABLES.frictionDeceleration).toBe(100);
    expect(DEFAULT_THRUSTER_CONFIG.maxSpeed).toBe(175);
    expect(DEFAULT_THRUSTER_CONFIG.frictionDeceleration).toBe(100);
  });

  it('evaluateDirection is identical with and without a default config', () => {
    const worlds = [
      makeSnapshot({
        player: PLAYER,
        enemies: [enemy(520, 300, 'scout')],
        enemyBullets: [bullet(600, 270, -100, 0)],
      }),
      makeThrusterSnapshot(DEFAULT_THRUSTER_CONFIG, {
        player: PLAYER,
        enemies: [enemy(520, 300, 'scout')],
        enemyBullets: [bullet(600, 270, -100, 0)],
      }),
    ];
    const directions = [
      { x: 1, y: 0 },
      { x: -1, y: 0 },
      { x: 0, y: 1 },
      { x: 0.71, y: 0.71 },
    ];
    const [plain, config] = worlds.map((snapshot) => buildBotWorld(snapshot));
    for (const dir of directions) {
      expect(evaluateDirection(dir.x, dir.y, config, T)).toEqual(
        evaluateDirection(dir.x, dir.y, plain, T),
      );
    }
  });

  it('pins the candidate-speed term to maxSpeed 175 in the approach prediction', () => {
    // A shot trailing the ship at 100 px/s: with the candidate speed at the
    // default 175 the ship closes to 52.5 px inside the threat radius (so
    // unsafe); a slower ship (150) would stay clear at ~75 px. This
    // expectation encodes `playerSpeed: 175`, so a regressed candidate
    // speed fails here even though every other decision stays identical.
    const world = buildBotWorld(
      makeThrusterSnapshot(DEFAULT_THRUSTER_CONFIG, {
        player: PLAYER,
        enemyBullets: [bullet(600, 270, 100, 0)],
      }),
    );
    expect(evaluateDirection(1, 0, world, T)).toEqual({
      safe: false,
      clearance: 52.5,
    });
  });

  it('mayThrust/mayReverse equal the no-config fallback at sampled speeds and gaps', () => {
    const arrivalRadius = 18;
    for (const speed of [0, 50, 100, 175, 250]) {
      for (const distance of [50, 100, 170, 172, 200, 400]) {
        const moving = { x: 480, y: 270, vx: speed, vy: 0 };
        const plain = makeSnapshot({ player: moving });
        const config = makeThrusterSnapshot(DEFAULT_THRUSTER_CONFIG, {
          player: moving,
        });
        expect(mayThrust(config, T, distance, arrivalRadius)).toBe(
          mayThrust(plain, T, distance, arrivalRadius),
        );
        expect(mayReverse(config, T, distance, arrivalRadius)).toBe(
          mayReverse(plain, T, distance, arrivalRadius),
        );
      }
    }
  });

  it('pins the friction stopping model to frictionDeceleration 100', () => {
    const moving = makeThrusterSnapshot(DEFAULT_THRUSTER_CONFIG, {
      player: { x: 480, y: 270, vx: 175, vy: 0 },
    });
    // stopping distance = 175² / (2·100) = 153.125 px. Thrust fires while the
    // remaining gap is >= that, coasts (no thrust) beyond it.
    expect(mayThrust(moving, T, 400, 18)).toBe(true);
    expect(mayThrust(moving, T, 100, 18)).toBe(false);
    expect(mayThrust(moving, T, 18 + 153.125, 18)).toBe(true); // boundary
    expect(mayThrust(moving, T, 18 + 153.124, 18)).toBe(false);
  });

  it('pins the imminent-overshoot reverse gate at the default threshold', () => {
    const moving = makeThrusterSnapshot(DEFAULT_THRUSTER_CONFIG, {
      player: { x: 480, y: 270, vx: 100, vy: 0 },
    });
    // gap 32 <= threshold 36, forward would overshoot and the reverse stop
    // (100²/(2·200) = 25 px) fits the gap -> brake.
    expect(mayReverse(moving, T, 50, 18)).toBe(true);
    // gap 82 > threshold 36 -> coast on friction, no reverse.
    expect(mayReverse(moving, T, 100, 18)).toBe(false);
    // v=175 is above the reverse cap: the correction is outside the ship's
    // retro envelope, so no reverse even though the gap is imminent (AC1).
    const hot = makeThrusterSnapshot(DEFAULT_THRUSTER_CONFIG, {
      player: { x: 480, y: 270, vx: 175, vy: 0 },
    });
    expect(mayReverse(hot, T, 50, 18)).toBe(false);
  });
});

// ── Reverse forward model (AH-0MV85WGOO0066I9X) ────────────────────

describe('reverse forward model consumes live reverse values (AH-0MV85WGOO0066I9X)', () => {
  it('uses the live reverse acceleration for the reverse-assisted stop (AC1)', () => {
    // v=80, distance=23, arrivalRadius=18 → gap=5.  The default reverse stop
    // 80²/(2·200) = 16 px cannot fit a 5 px gap, so the default decision is
    // no-reverse (the stop check now suppresses the futile press); a ship
    // with the same speed but a stronger live retro (a=800) stops in 4 px,
    // so the custom config flips the decision.
    const strong = makeThrusterSnapshot(
      { ...DEFAULT_THRUSTER_CONFIG, reverseAcceleration: 800 },
      { player: { x: 480, y: 270, vx: 80, vy: 0 } },
    );
    const plain = makeSnapshot({
      player: { x: 480, y: 270, vx: 80, vy: 0 },
    });
    expect(mayReverse(strong, T, 23, 18)).toBe(true);
    expect(mayReverse(plain, T, 23, 18)).toBe(false);
  });

  it('a lower live reverse max speed restricts braking to gentler corrections (AC1)', () => {
    // v=100 is within the default envelope (<= 120), so reverse fires
    // (reverse stop 25 px <= gap 32); a player who capped the retro at 60
    // keeps the correction inside that gentler envelope -> no reverse.
    const gentle = makeThrusterSnapshot(
      { ...DEFAULT_THRUSTER_CONFIG, reverseMaxSpeed: 60 },
      { player: { x: 480, y: 270, vx: 100, vy: 0 } },
    );
    const plain = makeSnapshot({
      player: { x: 480, y: 270, vx: 100, vy: 0 },
    });
    expect(mayReverse(plain, T, 50, 18)).toBe(true);
    expect(mayReverse(gentle, T, 50, 18)).toBe(false);
  });

  it('a higher live reverse max speed does not widen the feasible envelope (AC1)', () => {
    // v=140: even with the cap raised to 200, the reverse-assisted stop
    // (140²/(2·200) = 49 px) still exceeds the imminent gap 32, so no
    // reverse — feasibility, not the cap, is the binding constraint.
    const wide = makeThrusterSnapshot(
      { ...DEFAULT_THRUSTER_CONFIG, reverseMaxSpeed: 200 },
      { player: { x: 480, y: 270, vx: 140, vy: 0 } },
    );
    expect(mayReverse(wide, T, 50, 18)).toBe(false);
  });

  it('lets an explicit tuning override win over the live ship config (AC2)', () => {
    const tuned = resolveCompetentTunables({ reverseAcceleration: 800 });
    const live = makeThrusterSnapshot(
      { ...DEFAULT_THRUSTER_CONFIG, reverseAcceleration: 100 },
      { player: { x: 480, y: 270, vx: 100, vy: 0 } },
    );
    // distance=48, arrivalRadius=18 → gap=30.  The live a=100 alone stops in
    // 100²/(2·100) = 50 px > 30 (no reverse); the explicit a=800 override
    // stops in 6.25 px <= 30, proving the override wins over the live config
    // (and that live wins over the compiled default, which would also stop).
    expect(mayReverse(live, tuned, 48, 18)).toBe(true);
    expect(mayReverse(live, T, 48, 18)).toBe(false);
  });
});

// ── Live-thruster consumption (AH-0MV85WGA9005B080) ────────────────

describe('live thruster consumption (AH-0MV85WGA9005B080)', () => {
  it('uses the snapshot live max speed for the candidate-speed term (AC1)', () => {
    // Trailing shot at 100 px/s on the +x bearing. With the live cap at 150
    // the ship's closing rate is lower, so it stays clear (75 px > threat
    // radius 55) where the default cap of 175 would close to 52.5 px.
    const world = buildBotWorld(
      makeThrusterSnapshot(
        { ...DEFAULT_THRUSTER_CONFIG, maxSpeed: 150 },
        { player: PLAYER, enemyBullets: [bullet(600, 270, 100, 0)] },
      ),
    );
    expect(evaluateDirection(1, 0, world, T)).toEqual({
      safe: true,
      clearance: 75,
    });
  });

  it('uses the snapshot live friction deceleration for the stopping distance (AC2)', () => {
    // Live a=200 -> stopping 76.5625 px, so the ship still thrusts with a
    // 100 px gap; the no-config default (a=100 -> 153.125 px) coasts.
    const grippy = makeThrusterSnapshot(
      { ...DEFAULT_THRUSTER_CONFIG, frictionDeceleration: 200 },
      { player: { x: 480, y: 270, vx: 175, vy: 0 } },
    );
    expect(mayThrust(grippy, T, 118, 18)).toBe(true);
    const plain = makeSnapshot({
      player: { x: 480, y: 270, vx: 175, vy: 0 },
    });
    expect(mayThrust(plain, T, 118, 18)).toBe(false);
  });

  it('lets an explicit speed override win over the live ship config (AC2)', () => {
    const tuned = resolveCompetentTunables({ playerSpeed: 250 });
    const world = buildBotWorld(
      makeThrusterSnapshot(
        { ...DEFAULT_THRUSTER_CONFIG, maxSpeed: 150 },
        { player: PLAYER, enemyBullets: [bullet(600, 270, 100, 0)] },
      ),
    );
    // Live 150 alone is safe (75 px); the explicit override 250 closes to
    // 0 px, proving the override wins over the live config.
    expect(evaluateDirection(1, 0, world, tuned)).toEqual({
      safe: false,
      clearance: 0,
    });
  });

  it('lets an explicit friction override win over the live ship config (AC2)', () => {
    const tuned = resolveCompetentTunables({ frictionDeceleration: 50 });
    const live = makeThrusterSnapshot(
      { ...DEFAULT_THRUSTER_CONFIG, frictionDeceleration: 200 },
      { player: { x: 480, y: 270, vx: 175, vy: 0 } },
    );
    // Explicit a=50 -> stopping 306.25 px > gap 100 -> coast (false); the
    // live a=200 alone would have thrust.
    expect(mayThrust(live, tuned, 118, 18)).toBe(false);
    expect(mayThrust(live, T, 118, 18)).toBe(true);
  });
});

// ── Seam-aware aim (AH-0MVT2VZR7000GS15 · AC2/AC3/AC4) ──────────────

/** The shipped playfield torus (the dimensions the bot's tunables carry). */
const TORUS: WrapWorld = { width: 960, height: 540 };

describe('bearingTo — aim along the shortest wrapped path (AH-0MVT2VZR7000GS15)', () => {
  it('points across each of the four edges when the wrapped route is shorter', () => {
    // Each case has a raw line longer than half an axis, so the shortest
    // route leaves through one edge and arrives from the opposite one.
    const cases = [
      { name: 'left edge', from: { x: 100, y: 270 }, to: { x: 900, y: 270 }, expected: { x: -1, y: 0 } },
      { name: 'right edge', from: { x: 860, y: 270 }, to: { x: 60, y: 270 }, expected: { x: 1, y: 0 } },
      { name: 'top edge', from: { x: 480, y: 100 }, to: { x: 480, y: 500 }, expected: { x: 0, y: -1 } },
      { name: 'bottom edge', from: { x: 480, y: 440 }, to: { x: 480, y: 40 }, expected: { x: 0, y: 1 } },
    ];
    for (const { name, from, to, expected } of cases) {
      const bearing = bearingTo(from, to, TORUS);
      expect(bearing.x, name).toBeCloseTo(expected.x, 10);
      expect(bearing.y, name).toBeCloseTo(expected.y, 10);
    }
  });

  it('fires off one edge to arrive from the opposite edge', () => {
    const from = { x: 100, y: 270 };
    const to = { x: 900, y: 270 };
    const bearing = bearingTo(from, to, TORUS);
    // Stepping 120 px along the wrapped bearing leaves the left edge...
    const across = wrapPosition(
      from.x + bearing.x * 120,
      from.y + bearing.y * 120,
      TORUS,
    );
    expect(across.x).toBeCloseTo(940, 10);
    // ...and re-enters from the right edge, still 40 px from the target.
    expect(Math.hypot(across.x - to.x, across.y - to.y)).toBeCloseTo(40, 10);
  });

  it('is bit-identical to the raw bearing when the raw line is shortest', () => {
    const from = { x: 200.5, y: 100.25 };
    const to = { x: 600.75, y: 300.5 };
    expect(bearingTo(from, to, TORUS)).toEqual(
      normalise(to.x - from.x, to.y - from.y),
    );
  });

  it('keeps the legacy raw bearing when no wrap world is supplied', () => {
    const from = { x: 100, y: 270 };
    const to = { x: 900, y: 270 };
    expect(bearingTo(from, to)).toEqual(normalise(800, 0));
  });
});

// ── Intercept solve (AH-0MV1DUSM2005HL98 · AC2) ─────────────────────

describe('interceptPoint (AH-0MV1DUSM2005HL98 AC2)', () => {
  it('advances a crossing target over the iterated time of flight', () => {
    // Shooter at origin, target at (100, 0) climbing at 50 px/s, projectile
    // 100 px/s: the flight time grows as the target rises, so the intercept
    // is farther along +y than a single naive step (which would be 50).
    const point = interceptPoint(
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 0, y: 50 },
      100,
      0,
      6,
    );
    expect(point.x).toBeCloseTo(100, 6);
    expect(point.y).toBeGreaterThan(50);
    // The returned point lies on the projectile's reachable radius for its
    // implied flight time.
    expect(Math.hypot(point.x, point.y)).toBeGreaterThanOrEqual(100);
  });

  it('degenerates to the current position for a stationary target', () => {
    const point = interceptPoint(
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 0, y: 0 },
      200,
      0.25,
      3,
    );
    expect(point).toEqual({ x: 100, y: 0 });
  });

  it('includes the estimated time-to-align in the lead', () => {
    const withAlign = interceptPoint(
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 0, y: 60 },
      200,
      0.5,
      4,
    );
    const withoutAlign = interceptPoint(
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 0, y: 60 },
      200,
      0,
      4,
    );
    expect(withAlign.y).toBeGreaterThan(withoutAlign.y);
  });

  it('is deterministic', () => {
    const args = [
      { x: 10, y: 20 },
      { x: 120, y: 30 },
      { x: -5, y: 40 },
      180,
      0.2,
      4,
    ] as const;
    expect(interceptPoint(...args)).toEqual(interceptPoint(...args));
  });

  it('is bit-identical with a wrap world when the raw line is shortest', () => {
    const args = [
      { x: 200, y: 200 },
      { x: 500, y: 300 },
      { x: 20, y: -30 },
      200,
      0.2,
      4,
    ] as const;
    expect(interceptPoint(...args, TORUS)).toEqual(interceptPoint(...args));
  });

  it('reduces a stationary target to the wrapped bearing', () => {
    const shooter = { x: 100, y: 270 };
    const target = { x: 900, y: 270 };
    const point = interceptPoint(
      shooter,
      target,
      { x: 0, y: 0 },
      200,
      0.25,
      4,
      TORUS,
    );
    expect(point).toEqual(target);
    // The route to the returned point is the wrapped one, so the aim is the
    // wrapped bearing to the stationary target.
    expect(bearingTo(shooter, point, TORUS)).toEqual(
      bearingTo(shooter, target, TORUS),
    );
  });

  it('leads a moving target across the seam and converges with more iterations', () => {
    // The target is 160 px away across the left seam, running further left at
    // 100 px/s while the shot travels at 200 px/s. The wrapped route grows
    // with its motion, so the fixed point is t = 0.8 + 0.5t = 1.6 s
    // (x = 740), not the raw-position aim.
    const shooter = { x: 100, y: 270 };
    const target = { x: 900, y: 270 };
    const velocity = { x: -100, y: 0 };
    const single = interceptPoint(shooter, target, velocity, 200, 0, 1, TORUS);
    const converged = interceptPoint(shooter, target, velocity, 200, 0, 10, TORUS);
    expect(single.x).toBeCloseTo(820, 6);
    expect(converged.x).toBeCloseTo(740.16, 1);
    expect(converged.y).toBeCloseTo(270, 10);
    // The returned point is on the torus, and the aim route to it is the
    // short wrapped one (leftwards), not the raw 640 px rightwards line.
    expect(converged.x).toBeGreaterThanOrEqual(0);
    expect(converged.x).toBeLessThan(TORUS.width);
    const aim = bearingTo(shooter, converged, TORUS);
    expect(aim.x).toBeCloseTo(-1, 10);
  });
});

// ── Class-sampled intercept (AH-0MWR051U6003BDB9 · AC3) ─────────────

describe('interceptPointClassAware (AH-0MWR051U6003BDB9 AC3)', () => {
  /** One parity-table row: a legacy-solve input set. */
  interface ParityCase {
    readonly name: string;
    readonly velocity: BotWorldPoint;
    readonly align: number;
    readonly iterations: number;
    readonly speed: number;
  }

  // The table AC3's exact-fallback criterion is asserted over: crossing,
  // climbing, fast/slow and stationary motion, across alignment terms,
  // iteration counts and projectile speeds.
  const PARITY_CASES: readonly ParityCase[] = [
    {
      name: 'crossing target, single pass',
      velocity: { x: 0, y: 90 },
      align: 0,
      iterations: 1,
      speed: 200,
    },
    {
      name: 'climbing target, converged',
      velocity: { x: -120, y: 40 },
      align: 0.3,
      iterations: 3,
      speed: 350,
    },
    {
      name: 'fast target, slow projectile',
      velocity: { x: 300, y: -300 },
      align: 0.25,
      iterations: 5,
      speed: 60,
    },
    {
      name: 'stationary target',
      velocity: { x: 0, y: 0 },
      align: 0.5,
      iterations: 4,
      speed: 200,
    },
    {
      name: 'unknown projectile speed',
      velocity: { x: -40, y: 70 },
      align: 0.25,
      iterations: 3,
      speed: 0,
    },
  ];

  const SHOOTER = { x: 100, y: 270 };
  const TARGET = { x: 620, y: 270 };
  const MODEL_OFF = { ...T, hazardMotionModelEnabled: false };

  /**
   * Independent reference for the sampled solve: walks the published class
   * model over the predictor's trust horizon on the documented sample grid
   * (nominal 0.05 s step, at most `HAZARD_MOTION_MAX_SAMPLES` steps split
   * across the passes), continues straight beyond the horizon, and re-estimates
   * the time of flight after each pass. Written out here so the test can never
   * simply mirror the production loop's shape without re-deriving its values.
   */
  function referenceClassAim(
    movementClass: EnemyMovementClass,
    shooter: BotWorldPoint,
    target: BotWorldPoint,
    velocity: BotWorldPoint,
    shotSpeed: number,
    alignSeconds: number,
    iterations: number,
    world: WrapWorld,
  ): BotWorldPoint {
    const passes = Math.max(1, Math.floor(iterations));
    const budget = Math.max(1, Math.floor(HAZARD_MOTION_MAX_SAMPLES / passes));
    const horizon = T.hazardPredictionHorizon;
    const state: HazardMotionScratch = { x: 0, y: 0, vx: 0, vy: 0 };
    const advance = (flight: number): BotWorldPoint => {
      state.x = target.x;
      state.y = target.y;
      state.vx = velocity.x;
      state.vy = velocity.y;
      const window = Math.max(0, Math.min(flight, horizon));
      const steps = Math.min(
        budget,
        Math.max(1, Math.ceil(window / HAZARD_MOTION_SAMPLE_STEP)),
      );
      const dt = window > 0 ? window / steps : 0;
      for (let i = 0; i < steps; i += 1) {
        advanceHazardMotion(movementClass, state, shooter.x, shooter.y, dt, world);
      }
      const remainder = Math.max(0, flight - window);
      state.x += state.vx * remainder;
      state.y += state.vy * remainder;
      return wrapPosition(state.x, state.y, world);
    };
    let t = alignSeconds;
    for (let pass = 0; pass < passes; pass += 1) {
      const predicted = advance(t);
      t = alignSeconds + wrappedDistance(shooter, predicted, world) / shotSpeed;
    }
    return advance(t);
  }

  it.each(PARITY_CASES)('reproduces interceptPoint bit-for-bit for a roamer ($name)', (row) => {
    const legacy = interceptPoint(
      SHOOTER,
      TARGET,
      row.velocity,
      row.speed,
      row.align,
      row.iterations,
      TORUS,
    );
    expect(
      interceptPointClassAware(
        SHOOTER,
        TARGET,
        row.velocity,
        'roamer',
        row.speed,
        row.align,
        row.iterations,
        T,
        TORUS,
      ),
    ).toEqual(legacy);
  });

  it.each(PARITY_CASES)('reproduces interceptPoint bit-for-bit for an absent class ($name)', (row) => {
    expect(
      interceptPointClassAware(
        SHOOTER,
        TARGET,
        row.velocity,
        undefined,
        row.speed,
        row.align,
        row.iterations,
        T,
        TORUS,
      ),
    ).toEqual(
      interceptPoint(SHOOTER, TARGET, row.velocity, row.speed, row.align, row.iterations, TORUS),
    );
  });

  it.each(PARITY_CASES)('reproduces interceptPoint bit-for-bit for an unknown class ($name)', (row) => {
    expect(
      interceptPointClassAware(
        SHOOTER,
        TARGET,
        row.velocity,
        'not-a-class' as EnemyMovementClass,
        row.speed,
        row.align,
        row.iterations,
        T,
        TORUS,
      ),
    ).toEqual(
      interceptPoint(SHOOTER, TARGET, row.velocity, row.speed, row.align, row.iterations, TORUS),
    );
  });

  it.each(PARITY_CASES)('reproduces interceptPoint bit-for-bit with the motion model disabled ($name)', (row) => {
    expect(
      interceptPointClassAware(
        SHOOTER,
        TARGET,
        row.velocity,
        'chaser',
        row.speed,
        row.align,
        row.iterations,
        MODEL_OFF,
        TORUS,
      ),
    ).toEqual(
      interceptPoint(SHOOTER, TARGET, row.velocity, row.speed, row.align, row.iterations, TORUS),
    );
  });

  it('reproduces the legacy raw solve when no wrap world is supplied', () => {
    const velocity = { x: -60, y: 80 };
    const classAware = interceptPointClassAware(
      SHOOTER,
      TARGET,
      velocity,
      'chaser',
      200,
      0.2,
      3,
      T,
    );
    // The raw (no-world) solve is still the documented one, and a roamer is
    // exactly the legacy solve either way.
    expect(
      interceptPointClassAware(SHOOTER, TARGET, velocity, 'roamer', 200, 0.2, 3, T),
    ).toEqual(interceptPoint(SHOOTER, TARGET, velocity, 200, 0.2, 3));
    expect(Number.isFinite(classAware.x)).toBe(true);
    expect(Number.isFinite(classAware.y)).toBe(true);
  });

  it('aims a stationary target at its current position bit-for-bit, wrapped included', () => {
    const stationary = { x: 0, y: 0 };
    const legacy = interceptPoint(SHOOTER, TARGET, stationary, 200, 0.5, 4, TORUS);
    expect(
      interceptPointClassAware(SHOOTER, TARGET, stationary, 'chaser', 200, 0.5, 4, T, TORUS),
    ).toEqual(legacy);
    // A wrapped target position: the aim must be the wrapped current position,
    // not a sampled advance (a zero estimate never enters the sampler).
    const offWorld = { x: 1500, y: -60 };
    expect(
      interceptPointClassAware(SHOOTER, offWorld, stationary, 'formation', 200, 0.5, 4, T, TORUS),
    ).toEqual(interceptPoint(SHOOTER, offWorld, stationary, 200, 0.5, 4, TORUS));
  });

  it('stops at the alignment term for an unknown projectile speed', () => {
    // The legacy solve advances the target only by the alignment term when the
    // projectile speed is unknown/zero; the class solve keeps that contract.
    const shooter = { x: 480, y: 270 };
    const target = { x: 620, y: 270 };
    const velocity = { x: 0, y: -90 };
    const sampled = interceptPointClassAware(
      shooter,
      target,
      velocity,
      'chaser',
      0,
      0.5,
      3,
      T,
      TORUS,
    );
    // The chaser walks its pursuit for the 0.5 s alignment term only:
    // 90 px/s × 0.5 s toward the ship.
    expect(sampled.x).toBeCloseTo(575, 6);
    expect(sampled.y).toBeCloseTo(270, 6);
    // A non-finite speed behaves exactly like zero.
    expect(
      interceptPointClassAware(
        shooter,
        target,
        velocity,
        'chaser',
        Number.NaN,
        0.5,
        3,
        T,
        TORUS,
      ),
    ).toEqual(sampled);
  });

  it('curves a chaser along its homing arc, not a straight line', () => {
    // The chaser is due right and climbing (0, -90) but pursues the ship, so
    // its arc turns down-left: the sampled aim is closer to the ship than the
    // straight-line lead, which keeps the full upward lead.
    const shooter = { x: 480, y: 270 };
    const target = { x: 620, y: 270 };
    const velocity = { x: 0, y: -90 };
    const sampled = interceptPointClassAware(shooter, target, velocity, 'chaser', 350, 0.3, 3, T, TORUS);
    const straight = interceptPoint(shooter, target, velocity, 350, 0.3, 3, TORUS);
    expect(sampled).toEqual(
      referenceClassAim('chaser', shooter, target, velocity, 350, 0.3, 3, TORUS),
    );
    // The homing arc turns the target toward the ship: the upward lead shrinks…
    expect(sampled.y - target.y).toBeGreaterThan(straight.y - target.y);
    // …and the target is pulled left, off the straight-line x.
    expect(sampled.x).toBeLessThan(straight.x);
  });

  it('follows a committed diver\'s dive vector and re-aims an uncommitted one', () => {
    // Committed: the diver's heading points at the ship, so the class model is
    // the fitted velocity and the sampled solve is the straight-line lead (the
    // dive is committed, not re-aimed).
    const shooter = { x: 480, y: 270 };
    const target = { x: 620, y: 270 };
    const committed = { x: -100, y: 0 };
    const dive = interceptPointClassAware(shooter, target, committed, 'diver', 350, 0.3, 3, T, TORUS);
    expect(dive).toEqual(
      referenceClassAim('diver', shooter, target, committed, 350, 0.3, 3, TORUS),
    );
    expect(dive.y).toBeCloseTo(interceptPoint(shooter, target, committed, 350, 0.3, 3, TORUS).y, 10);
    // Uncommitted (heading perpendicular to the ship): the diver re-aims onto
    // the ship, so the sampled point curves away from the straight-line lead.
    const reaiming = { x: 0, y: -90 };
    const reaimed = interceptPointClassAware(shooter, target, reaiming, 'diver', 350, 0.3, 3, T, TORUS);
    expect(reaimed).toEqual(
      referenceClassAim('diver', shooter, target, reaiming, 350, 0.3, 3, TORUS),
    );
    expect(reaimed.y).toBeGreaterThan(
      interceptPoint(shooter, target, reaiming, 350, 0.3, 3, TORUS).y,
    );
    expect(reaimed.x).toBeLessThan(target.x);
  });

  it('turns a patroller from its patrol run onto an attack run', () => {
    // The target patrols straight down while it is far/tangential and commits
    // when it closes inside the patrol range: the sampled path bends toward the
    // ship (left), which the straight-line lead never does.
    const shooter = { x: 100, y: 270 };
    const target = { x: 400, y: 150 };
    const velocity = { x: 0, y: 100 };
    const sampled = interceptPointClassAware(shooter, target, velocity, 'patroller', 350, 0.3, 3, T, TORUS);
    const straight = interceptPoint(shooter, target, velocity, 350, 0.3, 3, TORUS);
    expect(sampled).toEqual(
      referenceClassAim('patroller', shooter, target, velocity, 350, 0.3, 3, TORUS),
    );
    // A couple of patrol samples close the range, then the committed attack
    // run pulls the intercept left of the straight patrol line…
    expect(sampled.x).toBeLessThan(straight.x - 1);
    // …and short of the straight line's descent, because it turns for the ship.
    expect(sampled.y).toBeLessThan(straight.y);
  });

  it('reverses a formation at the arena edge instead of leading through it', () => {
    // The formation drifts right at 100 px/s from 930, so it reaches the right
    // edge in 0.3 s and reverses. The straight lead crosses the edge and wraps
    // to x ≈ 23; the sampled path bounces back and stays behind the edge.
    const shooter = { x: 100, y: 270 };
    const target = { x: 930, y: 270 };
    const velocity = { x: 100, y: 0 };
    const sampled = interceptPointClassAware(shooter, target, velocity, 'formation', 350, 0.3, 3, T, TORUS);
    const straight = interceptPoint(shooter, target, velocity, 350, 0.3, 3, TORUS);
    expect(sampled).toEqual(
      referenceClassAim('formation', shooter, target, velocity, 350, 0.3, 3, TORUS),
    );
    expect(straight.x).toBeLessThan(100);
    expect(sampled.x).toBeGreaterThan(900);
    expect(sampled.y).toBeCloseTo(270, 10);
  });

  it('keeps the sampled trajectory and the time of flight on the torus across a seam', () => {
    // The target is across the right seam and diving left, away from the
    // ship's raw line: the model pursues the ship the short way round (right
    // through the seam), so the solved point crosses the seam onto the torus
    // and is much nearer than the straight lead, which runs off to the left.
    const shooter = { x: 100, y: 270 };
    const target = { x: 900, y: 270 };
    const velocity = { x: -100, y: 0 };
    const sampled = interceptPointClassAware(shooter, target, velocity, 'diver', 350, 0.3, 3, T, TORUS);
    expect(sampled).toEqual(
      referenceClassAim('diver', shooter, target, velocity, 350, 0.3, 3, TORUS),
    );
    const straight = interceptPoint(shooter, target, velocity, 350, 0.3, 3, TORUS);
    // The returned point is on the torus…
    expect(sampled.x).toBeGreaterThanOrEqual(0);
    expect(sampled.x).toBeLessThan(TORUS.width);
    // …and the pursuit took the short wrapped route to the ship: the sampled
    // point is the closure point the shot can reach (≈100 px), while the
    // straight lead keeps flying off down the raw 800 px line.
    expect(wrappedDistance(shooter, sampled, TORUS)).toBeLessThan(120);
    expect(wrappedDistance(shooter, sampled, TORUS)).toBeLessThan(
      wrappedDistance(shooter, straight, TORUS) / 2,
    );
  });

  it('falls back to the legacy solve when there is no predictor horizon', () => {
    const row = PARITY_CASES[1];
    expect(
      interceptPointClassAware(
        SHOOTER,
        TARGET,
        row.velocity,
        'chaser',
        row.speed,
        row.align,
        row.iterations,
        { ...T, hazardPredictionHorizon: 0 },
        TORUS,
      ),
    ).toEqual(
      interceptPoint(SHOOTER, TARGET, row.velocity, row.speed, row.align, row.iterations, TORUS),
    );
  });

  it('trusts the class model only for the predictor horizon', () => {
    // A vanishing trust window leaves the class model no shaping of its own, so
    // a formation continues on its fitted velocity — the straight-line lead.
    // This is the bound that stops a long shot over-leading a reversing
    // formation by a speculative arena-edge bounce.
    const velocity = { x: 0, y: -90 };
    const tiny = { ...T, hazardPredictionHorizon: 1e-9 };
    const sampled = interceptPointClassAware(
      SHOOTER,
      TARGET,
      velocity,
      'formation',
      200,
      0.25,
      3,
      tiny,
      TORUS,
    );
    expect(sampled.x).toBeCloseTo(
      interceptPoint(SHOOTER, TARGET, velocity, 200, 0.25, 3, TORUS).x,
      6,
    );
    expect(sampled.y).toBeCloseTo(
      interceptPoint(SHOOTER, TARGET, velocity, 200, 0.25, 3, TORUS).y,
      6,
    );
  });

  it('reproduces the legacy solve bit-for-bit for a formation that stays straight', () => {
    // A formation drifting well inside the bounds never uses its model: its
    // sampled path IS the fitted velocity, so the solve is the legacy lead.
    const target = { x: 600, y: 240 };
    const velocity = { x: 30, y: -40 };
    expect(
      interceptPointClassAware(SHOOTER, target, velocity, 'formation', 350, 0.3, 3, T, TORUS),
    ).toEqual(interceptPoint(SHOOTER, target, velocity, 350, 0.3, 3, TORUS));
  });

  it('is deterministic and reuses the caller\'s sampler scratch', () => {
    const scratch: HazardMotionScratch = { x: 0, y: 0, vx: 0, vy: 0 };
    const args = [
      SHOOTER,
      TARGET,
      { x: 0, y: -90 },
      'chaser',
      350,
      0.3,
      3,
      T,
      TORUS,
    ] as const;
    const first = interceptPointClassAware(...args, scratch);
    // The caller's record was driven (not replaced) by the first solve…
    expect(scratch.x).not.toBe(0);
    const second = interceptPointClassAware(...args, scratch);
    expect(second).toEqual(first);
    // No wall clock / RNG: a fresh solve on the same inputs agrees exactly.
    expect(interceptPointClassAware(...args)).toEqual(first);
  });

  it('bounds the total sample budget when the iteration count is raised', () => {
    // More passes than the sample budget is clamped, so the solve stays bounded
    // and deterministic instead of multiplying the per-tick work.
    const velocity = { x: 0, y: -90 };
    const few = interceptPointClassAware(SHOOTER, TARGET, velocity, 'chaser', 350, 0.3, 3, T, TORUS);
    const many = interceptPointClassAware(SHOOTER, TARGET, velocity, 'chaser', 350, 0.3, 1000, T, TORUS);
    expect(Number.isFinite(many.x)).toBe(true);
    expect(Number.isFinite(many.y)).toBe(true);
    expect(interceptPointClassAware(SHOOTER, TARGET, velocity, 'chaser', 350, 0.3, 1000, T, TORUS)).toEqual(many);
    expect(many).not.toEqual(few);
  });
});

// ── Predictive hazard avoidance (AH-0MVI4QDN90037DIN) ──────────────

describe('evaluateDirection — predictive hazard avoidance (AH-0MVI4QDN90037DIN AC2)', () => {
  /** A snapshot whose single enemy carries the given bot-side velocity estimate. */
  function movingHazardWorld(
    hazard: { x: number; y: number },
    velocity: { x: number; y: number },
    id = 1,
  ) {
    const snapshot = makeSnapshot({
      player: PLAYER,
      enemies: [{ ...enemy(hazard.x, hazard.y, 'scout'), id }],
    });
    return buildBotWorld(
      snapshot,
      undefined,
      undefined,
      new Map([[enemyHazardKey(id), velocity]]),
    );
  }

  // A hazard ahead-right of the ship, outside dangerMargin (180 px away),
  // crossing down-left. A rightward-thrusting ship and the hazard are predicted
  // to come within threatRadius (55) inside the 0.6 s horizon.
  const HAZARD = { x: 580, y: 120, movementClass: 'roamer' as const };
  const CROSSING = { x: -50, y: 200 };

  it('rejects a bearing predicted to cross a moving hazard inside the horizon', () => {
    const world = movingHazardWorld(HAZARD, CROSSING);
    expect(evaluateDirection(1, 0, world, T).safe).toBe(false);
  });

  it('accepts the same bearing when the hazard is stationary', () => {
    const world = movingHazardWorld(HAZARD, { x: 0, y: 0 });
    expect(evaluateDirection(1, 0, world, T).safe).toBe(true);
  });

  it('accepts the same bearing when prediction is disabled', () => {
    const world = movingHazardWorld(HAZARD, CROSSING);
    const positional = resolveCompetentTunables({
      hazardPredictionEnabled: false,
    });
    expect(evaluateDirection(1, 0, world, positional).safe).toBe(true);
  });

  it('exempts a deliberately-targeted hazard from the predictive test', () => {
    const world = movingHazardWorld(HAZARD, CROSSING);
    // The engage target keeps only the positional rule, so aiming at it is not
    // rejected by its own predicted motion.
    expect(
      evaluateDirection(1, 0, world, T, [{ ...HAZARD, id: 1 }]).safe,
    ).toBe(true);
  });

  it('keeps the positional danger-margin rule for stationary hazards', () => {
    const world = movingHazardWorld({ x: 520, y: 270 }, { x: 0, y: 0 });
    expect(evaluateDirection(1, 0, world, T).safe).toBe(false);
    expect(evaluateDirection(-1, 0, world, T).safe).toBe(true);
  });
});

// ── Boss-body future avoidance (AH-0MX2HTNV3004IKEV · AC2) ──────────

describe('evaluateDirection — boss-body future avoidance (AH-0MX2HTNV3004IKEV AC2)', () => {
  /**
   * A world whose live boss sits ahead-right of the ship and is tracked moving
   * fast to the left, so its future body sweeps across the ship's downward
   * escape route. The boss is the ship's engagement target, so the exemption
   * rule is exactly what this suite exercises.
   */
  function bossBodyWorld(): ReturnType<typeof buildBotWorld> {
    const snapshot = makeSnapshot({
      player: PLAYER,
      boss: boss(560, 270),
    });
    return buildBotWorld(
      snapshot,
      undefined,
      undefined,
      new Map([[BOSS_HAZARD_KEY, { x: -250, y: 0 }]]),
    );
  }
  const BOSS_TARGET = { x: 560, y: 270 };
  // The boss engage exemption refines the future-body avoidance to bearings
  // that do not aim through the boss (AH-0MX2HTNV3004IKEV · AC2).
  const BOSS_EXEMPT = {
    ...BOSS_TARGET,
    refineFutureWhenNotAimedThrough: true as const,
  };

  it('keeps the intentional-approach exemption on a bearing aimed through the boss', () => {
    const world = bossBodyWorld();
    // `(1, 0)` points from the ship (480, 270) at the boss (560, 270): the bot
    // is deliberately flying toward it, so the predicted body is not a reason
    // to reject the aim bearing.
    expect(
      evaluateDirection(1, 0, world, T, [BOSS_EXEMPT]).safe,
    ).toBe(true);
  });

  it('does not steer into the boss future body on a non-aiming bearing (pre-change exemption is the failing baseline)', () => {
    const world = bossBodyWorld();
    // A downward escape bearing (0, 1) is NOT aimed through the boss (the boss
    // is due right). Without the exemption the predictor rejects it: thrusting
    // down drives the hull into where the fast-moving boss body will be.
    expect(evaluateDirection(0, 1, world, T).safe).toBe(false);
    // With the boss as the engagement target the pre-change rule exempted it
    // on every bearing, so this stayed safe and the hull could be flown into
    // the figure-of-eight path. The refinement keeps the exemption only when
    // the bearing aims through the target, so here it must stay unsafe — the
    // same answer as for an ordinary moving hazard.
    expect(
      evaluateDirection(0, 1, world, T, [BOSS_EXEMPT]).safe,
    ).toBe(false);
  });

  it('matches the un-exempted result on every non-aiming bearing', () => {
    const world = bossBodyWorld();
    for (let degrees = 0; degrees < 360; degrees += 15) {
      const angle = (degrees * Math.PI) / 180;
      const dx = Math.cos(angle);
      const dy = Math.sin(angle);
      const aimedThrough =
        (BOSS_TARGET.x - PLAYER.x) * dx + (BOSS_TARGET.y - PLAYER.y) * dy > 0;
      if (aimedThrough) continue;
      expect(
        evaluateDirection(dx, dy, world, T, [BOSS_EXEMPT]).safe,
        `bearing ${degrees}°`,
      ).toBe(evaluateDirection(dx, dy, world, T).safe);
    }
  });

  it('still keeps the positional danger-margin rule for a stationary boss', () => {
    const snapshot = makeSnapshot({
      player: PLAYER,
      boss: boss(520, 270),
    });
    const world = buildBotWorld(snapshot);
    // Inside dangerMargin (70): away is safe, into it is not, exemption or not.
    expect(evaluateDirection(1, 0, world, T, [BOSS_EXEMPT]).safe).toBe(false);
    expect(evaluateDirection(-1, 0, world, T, [BOSS_EXEMPT]).safe).toBe(true);
  });
});

describe('hazardThreatensPlayer (AH-0MVI4QDN90037DIN AC2)', () => {
  it('reports a predicted crossing for a moving hazard and proximity for a stationary one', () => {
    const player = { x: 480, y: 270, vx: 175, vy: 0 };
    // Predicted to cross the ship's rightward path inside threatRadius.
    expect(
      hazardThreatensPlayer(
        player,
        { x: 580, y: 120, vx: -50, vy: 200, movementClass: 'roamer', curvature: 0 },
        T,
      ),
    ).toBe(true);
    // The same stationary hazard is 180 px away — outside dangerMargin.
    expect(
      hazardThreatensPlayer(
        player,
        { x: 580, y: 120, vx: 0, vy: 0, movementClass: 'roamer', curvature: 0 },
        T,
      ),
    ).toBe(false);
    // A stationary hazard inside dangerMargin is still a threat.
    expect(
      hazardThreatensPlayer(
        player,
        { x: 520, y: 270, vx: 0, vy: 0, movementClass: 'roamer', curvature: 0 },
        T,
      ),
    ).toBe(true);
  });
});

describe('seam-aware threat prediction (AH-0MVT2W2D9002BOHO)', () => {
  it('reports a seam-crossing hazard as threatening', () => {
    // Player just inside the left edge; a hazard just outside the right edge
    // moving right is 20 px away on the wrapped route and 940 px away on the
    // raw line.
    const player = { x: 10, y: 300, vx: 0, vy: 0 };
    expect(
      hazardThreatensPlayer(
        player,
        { x: 950, y: 300, vx: 100, vy: 0, movementClass: 'roamer', curvature: 0 },
        T,
      ),
    ).toBe(true);
  });

  it('rejects a bearing that drives into a shot arriving across the seam', () => {
    const snapshot = makeSnapshot({
      player: { x: 10, y: 300, vx: 0, vy: 0 },
      enemyBullets: [bullet(950, 300, 100, 0)],
    });
    const world = buildBotWorld(snapshot);
    // Moving left heads toward the seam the bullet arrives from; moving right
    // opens the range.
    expect(evaluateDirection(-1, 0, world, T).safe).toBe(false);
    expect(evaluateDirection(1, 0, world, T).safe).toBe(true);
  });
});

// ── Sampled prediction in the fan and the kiting gate ────────────────
// (AH-0MWM0CB2Q003Y6AB: one sampled predictive test in every hazard consumer)

describe('one shared predictive test in every hazard consumer (AH-0MWM0CB2Q003Y6AB)', () => {
  const WORLD: WrapWorld = { width: 960, height: 540 };
  /** The ship flying right at the candidate bearing's speed (175 px/s). */
  const SHIP = { x: 480, y: 270, vx: 175, vy: 0 };
  const CHASER_ID = 7;
  const TARGET_ID = 8;
  const CHASER = { x: 600, y: 150 };
  // Heading *toward* the ship's flight line: a pure-pursuit model turns onto the
  // ship and closes well inside the fixed solve's straight-line miss, which is
  // the difference these consumer tests separate on.
  const CHASER_MOTION = { x: -150, y: 0 };

  /** The same hazard point the world derives from the chaser fixture. */
  const chaserPoint: BotHazardPoint = {
    x: CHASER.x,
    y: CHASER.y,
    vx: CHASER_MOTION.x,
    vy: CHASER_MOTION.y,
    movementClass: 'chaser',
    curvature: 0,
  };

  /**
   * The threat radius that separates the two models for this geometry: the
   * class model's homing arc closes to `arc`, the fixed-velocity control stays
   * at `straight`. Deriving it from the shared sampler keeps the test about the
   * wiring rather than a hand-computed number.
   */
  const arc = predictMinimumSeparation(
    SHIP,
    chaserPoint,
    resolveCompetentTunables({ hazardMotionModelEnabled: true }),
    WORLD,
  ).separation;
  const straight = predictMinimumSeparation(
    SHIP,
    chaserPoint,
    resolveCompetentTunables({ hazardMotionModelEnabled: false }),
    WORLD,
  ).separation;
  const threatRadius = (arc + straight) / 2;
  const on = resolveCompetentTunables({
    hazardMotionModelEnabled: true,
    threatRadius,
  });
  const off = resolveCompetentTunables({
    hazardMotionModelEnabled: false,
    threatRadius,
  });

  /** The engage scenario: the moving chaser plus (optionally) the target. */
  function chaserSnapshot(withTarget: boolean) {
    return makeSnapshot({
      player: SHIP,
      enemies: [
        { ...enemy(CHASER.x, CHASER.y, 'ghost-chase'), id: CHASER_ID },
        ...(withTarget ? [{ ...enemy(520, 270, 'scout'), id: TARGET_ID }] : []),
      ],
      reverseEnabled: true,
    });
  }

  function chaserWorld(withTarget: boolean): ReturnType<typeof buildBotWorld> {
    return buildBotWorld(
      chaserSnapshot(withTarget),
      undefined,
      undefined,
      new Map([[enemyHazardKey(CHASER_ID), CHASER_MOTION]]),
    );
  }

  it('the class model closes and the fixed solve does not (fixture sanity)', () => {
    expect(arc).toBeLessThan(straight);
  });

  it('evaluateDirection consumes the shared sampled test', () => {
    const world = chaserWorld(false);
    expect(evaluateDirection(1, 0, world, on).safe).toBe(false);
    expect(evaluateDirection(1, 0, world, off).safe).toBe(true);
  });

  it('hazardThreatensPlayer consumes the same sampled test', () => {
    expect(hazardThreatensPlayer(SHIP, chaserPoint, on)).toBe(true);
    expect(hazardThreatensPlayer(SHIP, chaserPoint, off)).toBe(false);
  });

  it('the engage kiting gate consumes the same sampled test', () => {
    const snapshot = chaserSnapshot(true);
    const world = chaserWorld(true);
    const reverseWith = (t: typeof on): boolean => {
      const goal = createCompetentGoals(t).require(
        COMPETENT_GOAL_IDS.engageEnemy,
      );
      const context: BotBehaviourContext = {
        snapshot,
        world,
        memory: createBotMemory(),
        dt: 0.1,
        goal,
      };
      const intent = createCompetentBehaviours(t)
        .require('engage')
        .run(context);
      expect(intent).not.toBeNull();
      return intent!.reverse === true;
    };
    // The kiting condition (a target inside the standoff) holds either way; only
    // the shared predictive verdict decides whether it retreats.
    expect(reverseWith(on)).toBe(true);
    expect(reverseWith(off)).toBe(false);
  });

  it('keeps the engagement-target exemption inside the shared predictive test', () => {
    const world = chaserWorld(false);
    const hazard = world.hazards[0];
    // The chaser is a real threat at its predicted position…
    expect(evaluateDirection(1, 0, world, on).safe).toBe(false);
    // …but the hazard the bot is deliberately engaging keeps only the
    // positional rule, so aiming at it is never rejected by its own motion.
    expect(
      evaluateDirection(1, 0, world, on, [
        { x: hazard.x, y: hazard.y, id: CHASER_ID },
      ]).safe,
    ).toBe(true);
  });

  it('reuses one per-tick geometry and sampler scratch across the whole fan', () => {
    const world = chaserWorld(true);
    const derived = buildSteeringDerived(world, on);
    const scratch = derived.hazardScratch;
    const candidateMotion = derived.candidateMotion;
    const hazards = derived.hazards;
    for (const offsetDeg of on.fanDegrees) {
      const angle = (offsetDeg * Math.PI) / 180;
      const dirX = Math.cos(angle);
      const dirY = Math.sin(angle);
      const cached = evaluateDirection(dirX, dirY, world, on, undefined, derived);
      // The derived path reuses the per-tick relative position and sampler
      // state instead of allocating per bearing…
      expect(derived.hazardScratch).toBe(scratch);
      expect(derived.candidateMotion).toBe(candidateMotion);
      expect(derived.hazards).toBe(hazards);
      // …and is identical to the inline path (AH-0MWGUN4P2003003P precedent).
      expect(cached).toEqual(evaluateDirection(dirX, dirY, world, on));
    }
  });
});


// ── Committed-course bearing carries across seams (AH-0MXROBEEW009EF79) ──
//
// The steering fan re-picks a bearing every tick; across a screen-edge seam
// that re-pick must not flip the committed course. These tests drive the tick
// either side of each of the four seams and prove the pre-crossing bearing is
// carried across while the wrapped objective geometry stays within the
// configured hysteresis, and re-chosen outside it.

/** Rotates a unit 2-D vector by `radians`. */
function rotate(v: BotWorldPoint, radians: number): BotWorldPoint {
  const c = Math.cos(radians);
  const s = Math.sin(radians);
  return { x: v.x * c - v.y * s, y: v.x * s + v.y * c };
}

/** Unit dot product of two 2-D vectors. */
function dot(a: BotWorldPoint, b: BotWorldPoint): number {
  return a.x * b.x + a.y * b.y;
}

const SEAM_EDGES = [
  {
    edge: 'right',
    pre: { x: T.playfieldWidth - 3, y: 270 },
    post: { x: 2, y: 270 },
    objective: { x: 1, y: 0 },
  },
  {
    edge: 'left',
    pre: { x: 3, y: 270 },
    post: { x: T.playfieldWidth - 2, y: 270 },
    objective: { x: -1, y: 0 },
  },
  {
    edge: 'top',
    pre: { x: 480, y: 3 },
    post: { x: 480, y: T.playfieldHeight - 2 },
    objective: { x: 0, y: -1 },
  },
  {
    edge: 'bottom',
    pre: { x: 480, y: T.playfieldHeight - 3 },
    post: { x: 480, y: 2 },
    objective: { x: 0, y: 1 },
  },
] as const;

describe('committed-course bearing carry across seams (AH-0MXROBEEW009EF79)', () => {
  const DT = 1 / 60;
  // The shipped Default preset turns the compiled-off hysteresis on (0.35 rad).
  const CARRY_T = resolveCompetentTunables({ committedBearingToleranceRad: 0.35 });

  function worldAt(player: { x: number; y: number }, enemies: ReturnType<typeof enemy>[] = []) {
    return buildBotWorld(
      makeSnapshot({ player: { ...player, vx: 0, vy: 0 }, enemies }),
    );
  }

  for (const seam of SEAM_EDGES) {
    it(`carries the committed intent across the ${seam.edge} seam instead of flipping it`, () => {
      const state = createCommittedBearingState();
      // Tick before the crossing: direct objective, nothing in the way.
      const preWorld = worldAt(seam.pre);
      const preChosen = chooseSteeringDirection(
        seam.objective,
        preWorld,
        CARRY_T,
        undefined,
        undefined,
        state,
        DT,
      );
      expect(dot(preChosen, seam.objective)).toBeCloseTo(1, 9);

      // Tick after the crossing (raw position wrapped): the wrapped objective
      // geometry drifted slightly, but within the configured hysteresis.
      const postWorld = worldAt(seam.post);
      const drifted = rotate(seam.objective, 0.1);
      // Without the carry (stateless fan) the answer flips to the drifted
      // bearing — the reproducible red-before behaviour.
      const fresh = chooseSteeringDirection(drifted, postWorld, CARRY_T);
      expect(dot(fresh, preChosen)).toBeLessThan(0.999);

      const carried = chooseSteeringDirection(
        drifted,
        postWorld,
        CARRY_T,
        undefined,
        undefined,
        state,
        DT,
      );
      // The committed intent is carried across: same bearing, no flip.
      expect(dot(carried, preChosen)).toBeCloseTo(1, 9);
      expect(dot(carried, seam.objective)).toBeCloseTo(1, 9);
      expect(state.holding).toBe(true);
    });

    it(`re-chooses on the ${seam.edge} seam when the post-crossing geometry differs beyond the hysteresis`, () => {
      const state = createCommittedBearingState();
      chooseSteeringDirection(
        seam.objective,
        worldAt(seam.pre),
        CARRY_T,
        undefined,
        undefined,
        state,
        DT,
      );
      const drifted = rotate(
        seam.objective,
        CARRY_T.committedBearingToleranceRad + 0.25,
      );
      const postWorld = worldAt(seam.post);
      const fresh = chooseSteeringDirection(drifted, postWorld, CARRY_T);
      const carried = chooseSteeringDirection(
        drifted,
        postWorld,
        CARRY_T,
        undefined,
        undefined,
        state,
        DT,
      );
      // Outside the tolerance the genuine geometry change wins immediately.
      expect(carried.x).toBeCloseTo(fresh.x, 9);
      expect(carried.y).toBeCloseTo(fresh.y, 9);
      expect(state.holding).toBe(false);
    });
  }

  it('expires the carry after the post-seam window', () => {
    const t = resolveCompetentTunables({
      postSeamCrossingWindowSeconds: 0.5,
      committedBearingToleranceRad: 0.35,
    });
    const state = createCommittedBearingState();
    const seam = SEAM_EDGES[0];
    const dt = 0.1;
    chooseSteeringDirection(
      seam.objective,
      worldAt(seam.pre),
      t,
      undefined,
      undefined,
      state,
      dt,
    );
    const drifted = rotate(seam.objective, 0.1);
    const postWorld = worldAt(seam.post);
    const crossing = chooseSteeringDirection(
      drifted,
      postWorld,
      t,
      undefined,
      undefined,
      state,
      dt,
    );
    expect(dot(crossing, seam.objective)).toBeCloseTo(1, 9);
    expect(state.holding).toBe(true);

    // Four further ticks: 0.1 s each, still inside the 0.5 s window.
    for (let tick = 0; tick < 4; tick += 1) {
      const held = chooseSteeringDirection(
        drifted,
        postWorld,
        t,
        undefined,
        undefined,
        state,
        dt,
      );
      expect(state.holding).toBe(true);
      expect(dot(held, seam.objective)).toBeCloseTo(1, 9);
    }
    // The fifth tick reaches the window: the carry expires and the drifted
    // fresh bearing is used.
    const expired = chooseSteeringDirection(
      drifted,
      postWorld,
      t,
      undefined,
      undefined,
      state,
      dt,
    );
    expect(state.holding).toBe(false);
    expect(dot(expired, drifted)).toBeCloseTo(1, 9);
  });

  it('releases the carry immediately on a genuine threat', () => {
    const state = createCommittedBearingState();
    const seam = SEAM_EDGES[0];
    const dt = 1 / 60;
    chooseSteeringDirection(
      seam.objective,
      worldAt(seam.pre),
      CARRY_T,
      undefined,
      undefined,
      state,
      dt,
    );
    const drifted = rotate(seam.objective, 0.05);
    const clearWorld = worldAt(seam.post);
    const crossing = chooseSteeringDirection(
      drifted,
      clearWorld,
      CARRY_T,
      undefined,
      undefined,
      state,
      dt,
    );
    expect(dot(crossing, seam.objective)).toBeCloseTo(1, 9);
    expect(state.holding).toBe(true);

    // A genuine hazard appears directly ahead on the carried course.
    const threatWorld = worldAt(seam.post, [enemy(seam.post.x + 40, seam.post.y, 'scout')]);
    expect(evaluateDirection(1, 0, threatWorld, CARRY_T).safe).toBe(false);
    const released = chooseSteeringDirection(
      drifted,
      threatWorld,
      CARRY_T,
      undefined,
      undefined,
      state,
      dt,
    );
    expect(state.holding).toBe(false);
    // Released to the fresh, safe dodging bearing, not the unsafe held course.
    expect(evaluateDirection(released.x, released.y, threatWorld, CARRY_T).safe).toBe(
      true,
    );
    expect(dot(released, seam.objective)).toBeLessThan(0.999);
  });

  it('resets the committed-course state with the rest of bot memory', () => {
    const memory = createBotMemory();
    memory.committedBearing.holding = true;
    memory.committedBearing.heldX = 1;
    memory.committedBearing.hasPrevious = true;
    resetBotMemory(memory);
    expect(memory.committedBearing.holding).toBe(false);
    expect(memory.committedBearing.heldX).toBe(0);
    expect(memory.committedBearing.hasPrevious).toBe(false);
  });
});

/**
 * Bounded hazards judged on their reachable route (AH-0MXROBKRU0035UDM).
 *
 * A `wrapAware: false` archetype (`march`) never crosses a seam, so the shared
 * steering geometry and predictive test measure it on the raw straight line.
 * A seam-crossing shortcut must not make it look near, while a seam-aware
 * hazard keeps the existing torus ranking and avoidance unchanged.
 */
describe('bounded hazards judged on their reachable route (AH-0MXROBKRU0035UDM)', () => {
  // Player 20 px inside the left edge, hazard 40 px across the seam at x=940:
  // wrapped separation 40 px, raw separation 920 px.
  const player = { x: 20, y: 270, vx: 0, vy: 0 };

  function worldFor(archetype: string) {
    return buildBotWorld(
      makeSnapshot({ player, enemies: [enemy(940, 270, archetype)] }),
      undefined,
      COMPETENT_BOT_CONTENT,
    );
  }

  it('measures a bounded hazard on its raw route, not across the seam', () => {
    const bounded = worldFor('march');
    expect(bounded.hazards[0].wrapAware).toBe(false);
    const derived = buildSteeringDerived(bounded, T);
    expect(derived.hazards[0].distance).toBeCloseTo(920, 6);
    expect(derived.nearestHazardDistance).toBeCloseTo(920, 6);
    // Heading over the left seam neither threatens nor loses clearance.
    const safety = evaluateDirection(-1, 0, bounded, T);
    expect(safety.safe).toBe(true);
    expect(safety.clearance).toBe(T.clearanceCap);
    expect(hazardThreatensPlayer(player, bounded.hazards[0], T)).toBe(false);
  });

  it('leaves a wrap-aware hazard on the torus unchanged (regression)', () => {
    const aware = worldFor('scout');
    const derived = buildSteeringDerived(aware, T);
    expect(derived.hazards[0].distance).toBeCloseTo(40, 6);
    expect(evaluateDirection(-1, 0, aware, T).safe).toBe(false);
    expect(hazardThreatensPlayer(player, aware.hazards[0], T)).toBe(true);
  });

  it('does not rank a bounded hazard across the seam ahead of a nearer raw hazard', () => {
    // march across the seam: wrapped 40 / raw 920. scout 200 px east: raw 200.
    const world = buildBotWorld(
      makeSnapshot({
        player,
        enemies: [enemy(940, 270, 'march'), enemy(220, 270, 'scout')],
      }),
      undefined,
      COMPETENT_BOT_CONTENT,
    );
    const derived = buildSteeringDerived(world, T);
    expect(derived.hazards[0].distance).toBeCloseTo(920, 6);
    expect(derived.hazards[1].distance).toBeCloseTo(200, 6);
    expect(derived.nearestHazardDistance).toBeCloseTo(200, 6);
  });
});
