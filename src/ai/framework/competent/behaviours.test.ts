/**
 * Unit tests for the competent behaviours
 * (AH-0MUY08WX3000ZEVO, AC2/AC3/AC4/AC7).
 *
 * Each behaviour is exercised through its public `run` seam, asserting the
 * observable steering intent it returns (aim bearing, thrust decision, dodge
 * direction) rather than implementation detail.
 */

import { describe, expect, it } from 'vitest';

import type { BotPlayer } from '../../botSnapshot';
import { createBotMemory } from '../memory';
import type { BotBehaviourContext } from '../registry';
import { buildBotWorld, farthestSpawnRegion } from '../worldModel';
import { enemyHazardKey } from '../hazardVelocity';
import { boss, bullet, drop, enemy, makeSnapshot, mineral } from '../testFixtures';
import { createAimTargetMotion, createCompetentBehaviours, resolveAimTargetMotion } from './behaviours';
import type { ContentTarget } from './goals';
import type { BotHazardPoint } from '../worldModel';
import { COMPETENT_GOAL_IDS, createCompetentGoals } from './goals';
import { createCompetentBotBrain } from './index';
import { COMPETENT_BOT_CONTENT } from './content';
import { isIdleSteeringIntent as isIdleIntent } from '../../eval/activity';
import { evaluateDirection } from './steering';
import { botWrapWorld, wrappedDelta } from '../wrapGeometry';
import { COMPETENT_BOT_TUNABLES, deriveTurnAlignSeconds, resolveAimAlignSeconds, resolveCompetentTunables, resolveShotSpeed, type CompetentBotTunables } from './tunables';
import { PLAYER_BULLET_SPEED } from '../../../core/constants';

const T = COMPETENT_BOT_TUNABLES;
const PLAYER = { x: 480, y: 270, vx: 0, vy: 0 };

/** Builds the behaviour context for a committed goal. */
function context(
  snapshot: ReturnType<typeof makeSnapshot>,
  goalId: string,
): BotBehaviourContext {
  const goal = createCompetentGoals(T).require(goalId);
  return {
    snapshot,
    world: buildBotWorld(snapshot),
    memory: createBotMemory(),
    dt: 0.1,
    goal,
  };
}

const behaviours = createCompetentBehaviours(T);
const collect = behaviours.require('collect');
const engage = behaviours.require('engage');
const evade = behaviours.require('evade');
const reposition = behaviours.require('reposition');
const patrol = behaviours.require('patrol');

describe('collect behaviour (AC2)', () => {
  it('approaches a mineral and thrusts toward it', () => {
    const intent = collect.run(
      context(
        makeSnapshot({ player: PLAYER, minerals: [mineral(700, 270)] }),
        COMPETENT_GOAL_IDS.collectMineral,
      ),
    );
    expect(intent).not.toBeNull();
    expect(intent!.dirX).toBeCloseTo(1, 3);
    expect(intent!.dirY).toBeCloseTo(0, 3);
    expect(intent!.thrust).toBe(true);
  });

  it('approaches a power-up for the power-up goal', () => {
    const intent = collect.run(
      context(
        makeSnapshot({ player: PLAYER, drops: [drop(260, 270)] }),
        COMPETENT_GOAL_IDS.collectPowerUp,
      ),
    );
    expect(intent!.dirX).toBeCloseTo(-1, 3);
  });

  it('declines when its target type has vanished', () => {
    const intent = collect.run(
      context(
        makeSnapshot({ player: PLAYER }),
        COMPETENT_GOAL_IDS.collectMineral,
      ),
    );
    expect(intent).toBeNull();
  });
});

describe('collect behaviour — secure-life target (AH-0MV03GXZQ00801T4)', () => {
  it('targets the Extra Life drop, not a nearer non-life drop', () => {
    const snapshot = makeSnapshot({
      player: PLAYER,
      lives: 3,
      livesCap: 5,
      // shield is nearer (left); extra_life is farther (right).
      drops: [drop(260, 270, 'shield'), drop(700, 270, 'extra_life')],
    });
    const intent = collect.run(
      context(snapshot, COMPETENT_GOAL_IDS.secureLife),
    );
    expect(intent).not.toBeNull();
    // Positive X proves it steered at the Extra Life (right), not the closer
    // shield (left) the power-up band would have chosen.
    expect(intent!.dirX).toBeCloseTo(1, 3);
    expect(intent!.dirY).toBeCloseTo(0, 3);
  });

  it('declines the secure-life goal when no Extra Life drop is present', () => {
    const intent = collect.run(
      context(
        makeSnapshot({
          player: PLAYER,
          lives: 3,
          livesCap: 5,
          drops: [drop(260, 270, 'shield')],
        }),
        COMPETENT_GOAL_IDS.secureLife,
      ),
    );
    expect(intent).toBeNull();
  });
});

describe('engage behaviour (AC3 aim/fire reasoning)', () => {
  it('holds the aim axis and coasts once inside the engagement range', () => {
    const intent = engage.run(
      context(
        makeSnapshot({ player: PLAYER, enemies: [enemy(600, 270, 'scout')] }),
        COMPETENT_GOAL_IDS.engageEnemy,
      ),
    );
    // The hull is pointed straight at the target and it holds (coasts) so the
    // forward-firing weapon stays on it — not aimed by accident of travel.
    expect(intent!.dirX).toBeCloseTo(1, 3);
    expect(intent!.dirY).toBeCloseTo(0, 3);
    expect(intent!.thrust).toBe(false);
  });

  it('closes while outside the engagement range', () => {
    const intent = engage.run(
      context(
        makeSnapshot({ player: PLAYER, enemies: [enemy(900, 270, 'scout')] }),
        COMPETENT_GOAL_IDS.engageEnemy,
      ),
    );
    expect(intent!.dirX).toBeCloseTo(1, 3);
    expect(intent!.thrust).toBe(true);
  });

  it('engages an asteroid when the asteroid goal is committed', () => {
    const intent = engage.run(
      context(
        makeSnapshot({
          player: PLAYER,
          enemies: [enemy(600, 270, 'asteroid')],
        }),
        COMPETENT_GOAL_IDS.engageAsteroid,
      ),
    );
    expect(intent!.dirX).toBeCloseTo(1, 3);
  });

  it('carries the engaged target\'s bot-side id so the adaptive aim error can decay on hits (AH-0MWR057Q8004PBOD · AC4)', () => {
    const intent = engage.run(
      context(
        makeSnapshot({
          player: PLAYER,
          enemies: [{ ...enemy(600, 270, 'scout'), id: 42 }],
        }),
        COMPETENT_GOAL_IDS.engageEnemy,
      ),
    );
    expect(intent!.aim).toBe(true);
    expect(intent!.targetId).toBe(42);
  });
});

/**
 * Boss-only engage targeting (AH-0MVBMESIE003YQ68 · AC3).
 *
 * **TEST-FIRST.** Authored red under Vitest's `it.fails` (the repo's
 * red-before/green-after convention — see `src/core/levelScaling.test.ts`),
 * then flipped to `it` by the implementation items (AH-0MVRMYU3G001YPLT,
 * AH-0MVRMYZF5008VFV5). A leftover `it.fails` fails the suite, so the flip is
 * deliberate.
 *
 * A committed boss goal owns a **boss-only** target set, so the engage
 * behaviour cannot select a nearer regular enemy (hard priority, not a
 * weighted bias).
 */
describe('engage behaviour — boss-only targeting (AH-0MVBMESIE003YQ68 · AC3)', () => {
  it('targets the boss alone despite a nearer regular enemy', () => {
    const snapshot = makeSnapshot({
      player: PLAYER,
      // A nearby minion above the ship; the boss sits farther to the right.
      enemies: [enemy(480, 120, 'scout')],
      boss: boss(900, 270, 2),
    });
    const intent = engage.run(context(snapshot, 'engage-boss'));
    expect(intent).not.toBeNull();
    // Bears on the boss (right), never the closer minion (up): the boss goal
    // owns a boss-only target set (hard priority, not a weighted bias).
    expect(intent!.dirX).toBeCloseTo(1, 3);
    expect(intent!.dirY).toBeCloseTo(0, 3);
    expect(intent!.aim).toBe(true);
  });

  it('declines the boss goal when no live boss is present', () => {
    const intent = engage.run(
      context(
        makeSnapshot({ player: PLAYER, enemies: [enemy(600, 270, 'scout')] }),
        'engage-boss',
      ),
    );
    expect(intent).toBeNull();
  });
});

/**
 * Seam-aware sticky engagement target (AH-0MXROBHSA0058ALI).
 *
 * **TEST-FIRST.** The committed target is matched by bot-side id when both
 * candidates carry one, otherwise by position within the sticky radius. On the
 * torus that positional match must use the wrapped distance, so a body reported
 * one playfield width/height over is still recognised as the same target.
 */
describe('engage behaviour — seam-aware sticky engagement target (AH-0MXROBHSA0058ALI)', () => {
  const stickyBehaviours = createCompetentBehaviours(
    resolveCompetentTunables({ aimLockEnabled: true }),
  );
  const stickyEngage = stickyBehaviours.require('engage');
  const WIDTH = T.playfieldWidth;
  const HEIGHT = T.playfieldHeight;

  function stickyContext(
    snapshot: ReturnType<typeof makeSnapshot>,
    memory: ReturnType<typeof createBotMemory>,
  ): BotBehaviourContext {
    return {
      snapshot,
      world: buildBotWorld(snapshot),
      memory,
      dt: 0.1,
      goal: createCompetentGoals(T).require(COMPETENT_GOAL_IDS.engageEnemy),
    };
  }

  function runTwoTicks(
    first: ReturnType<typeof makeSnapshot>,
    second: ReturnType<typeof makeSnapshot>,
  ) {
    const memory = createBotMemory();
    stickyEngage.run(stickyContext(first, memory));
    return stickyEngage.run(stickyContext(second, memory));
  }

  it.each([
    // [label, committed position, wrapped position, nearer challenger, bearing]
    ['+playfieldWidth', [10, 270], [10 + WIDTH, 270], [480, 100], [-1, 0]],
    ['-playfieldWidth', [950, 270], [950 - WIDTH, 270], [480, 100], [1, 0]],
    ['+playfieldHeight', [480, 10], [480, 10 + HEIGHT], [300, 270], [0, -1]],
    ['-playfieldHeight', [480, 530], [480, 530 - HEIGHT], [300, 270], [0, 1]],
  ])(
    'retains an id-less committed target shifted by %s',
    (_label, committed, wrapped, challenger, bearing) => {
      const intent = runTwoTicks(
        makeSnapshot({
          player: PLAYER,
          enemies: [enemy(committed[0], committed[1], 'scout')],
        }),
        makeSnapshot({
          player: PLAYER,
          // The same body one wrap over, plus a nearer body trying to steal
          // the pick when the sticky match fails.
          enemies: [
            enemy(wrapped[0], wrapped[1], 'scout'),
            enemy(challenger[0], challenger[1], 'scout'),
          ],
        }),
      );
      expect(intent).not.toBeNull();
      expect(intent!.dirX).toBeCloseTo(bearing[0], 3);
      expect(intent!.dirY).toBeCloseTo(bearing[1], 3);
    },
  );

  it('keeps the id-based match preferred when both candidates carry ids', () => {
    const idTarget = (x: number, y: number, id: number) => ({
      ...enemy(x, y, 'scout'),
      id,
    });
    const intent = runTwoTicks(
      makeSnapshot({
        player: PLAYER,
        enemies: [idTarget(600, 270, 1)],
      }),
      makeSnapshot({
        player: PLAYER,
        // id 1 moved; id 2 now sits on the old position and is nearer the ship.
        enemies: [idTarget(480, 100, 1), idTarget(600, 270, 2)],
      }),
    );
    expect(intent).not.toBeNull();
    // Matched by id (up), not by the nearer id-2 body at the old position (right).
    expect(intent!.dirX).toBeCloseTo(0, 3);
    expect(intent!.dirY).toBeCloseTo(-1, 3);
  });

  it('expires across the seam once the wrapped distance leaves the sticky radius', () => {
    const intent = runTwoTicks(
      makeSnapshot({ player: PLAYER, enemies: [enemy(10, 270, 'scout')] }),
      makeSnapshot({
        player: PLAYER,
        enemies: [
          // One wrap plus 60 px: outside the 48 px sticky radius on the torus.
          enemy(10 + WIDTH + 60, 270, 'scout'),
          enemy(480, 100, 'scout'),
        ],
      }),
    );
    expect(intent).not.toBeNull();
    expect(intent!.dirX).toBeCloseTo(0, 3);
    expect(intent!.dirY).toBeCloseTo(-1, 3);
  });

  it('does not retain a genuinely distant entity', () => {
    const intent = runTwoTicks(
      makeSnapshot({ player: PLAYER, enemies: [enemy(10, 270, 'scout')] }),
      makeSnapshot({
        player: PLAYER,
        enemies: [enemy(200, 270, 'scout'), enemy(480, 100, 'scout')],
      }),
    );
    expect(intent).not.toBeNull();
    expect(intent!.dirX).toBeCloseTo(0, 3);
    expect(intent!.dirY).toBeCloseTo(-1, 3);
  });
});

describe('evade behaviour (AC2/AC4)', () => {
  it('moves away from a threatening shot', () => {
    const intent = evade.run(
      context(
        makeSnapshot({
          player: PLAYER,
          enemyBullets: [bullet(600, 270, -100, 0)],
        }),
        COMPETENT_GOAL_IDS.survive,
      ),
    );
    expect(intent!.dirX).toBeLessThan(0);
  });
});

describe('reposition/sweep behaviour (AC2, AH-0MX8U1T4T006UYOG)', () => {
  /**
   * One sweep tick on a shared memory (the orbit phase is run state).
   * Rebuilding the context per tick keeps every tick of a sequence on the same
   * memory, which is how the brain drives the real behaviour.
   */
  function sweepTick(
    position: { x: number; y: number; vx?: number; vy?: number },
    memory = createBotMemory(),
  ) {
    const snapshot = makeSnapshot({
      player: { vx: 0, vy: 0, ...position },
    });
    const goal = createCompetentGoals(T).require(COMPETENT_GOAL_IDS.reposition);
    const intent = reposition.run({
      snapshot,
      world: buildBotWorld(snapshot),
      memory,
      dt: 0.1,
      goal,
    })!;
    return { intent, memory };
  }

  it('sweeps instead of idling when already at the centre', () => {
    const { intent } = sweepTick({ x: T.playfieldWidth / 2, y: T.playfieldHeight / 2 });
    expect(intent).not.toBeNull();
    expect(Math.hypot(intent.dirX, intent.dirY)).toBeGreaterThan(0.5);
  });

  it('never returns the all-false idle intent, at the centre, on the orbit or at a corner', () => {
    const memory = createBotMemory();
    const positions = [
      { x: T.playfieldWidth / 2, y: T.playfieldHeight / 2 },
      { x: T.playfieldWidth / 2 + T.patrolRadius, y: T.playfieldHeight / 2 },
      { x: 0, y: 0 },
      { x: T.playfieldWidth - 1, y: T.playfieldHeight - 1 },
      { x: 30, y: T.playfieldHeight / 2 },
    ];
    for (let tick = 0; tick < 30; tick += 1) {
      for (const position of positions) {
        const { intent } = sweepTick(position, memory);
        expect(isIdleIntent(intent)).toBe(false);
      }
    }
  });

  it('advances the orbit over time (a patrol, not a fixed station)', () => {
    const memory = createBotMemory();
    const centre = { x: T.playfieldWidth / 2, y: T.playfieldHeight / 2 };
    const first = sweepTick(centre, memory).intent;
    // Advance a quarter of the orbit (2π rad ≈ 105 ticks at 0.06 rad/tick).
    let latest = first;
    const quarterTicks = Math.round(
      (Math.PI / 2) / (T.patrolAngularSpeed * 0.1),
    );
    for (let tick = 0; tick < quarterTicks; tick += 1) {
      latest = sweepTick(centre, memory).intent;
    }
    // The first tick heads along +x, a quarter-orbit later along +y.
    expect(first.dirX).toBeGreaterThan(0.5);
    expect(latest.dirY).toBeGreaterThan(0.5);
  });

  it('is deterministic: the same tick sequence reproduces the same intents', () => {
    const run = () => {
      const memory = createBotMemory();
      return Array.from({ length: 12 }, (_, tick) =>
        sweepTick(
          { x: 300 + tick * 5, y: 220 + tick * 3 },
          memory,
        ).intent,
      );
    };
    expect(run()).toEqual(run());
  });

  it('coasts (no thrust) but still steers when the forward model would overshoot the sweep point', () => {
    // At the centre moving at full speed toward the first orbit point: the
    // friction stopping distance far exceeds the gap to the arrival band, so
    // the ship coasts — but it still points at the sweep point, never idle.
    const { intent } = sweepTick({ x: T.playfieldWidth / 2, y: T.playfieldHeight / 2, vx: 175 }, createBotMemory());
    expect(intent.thrust).toBe(false);
    expect(intent.dirX).toBeGreaterThan(0.5);
    expect(isIdleIntent(intent)).toBe(false);
  });
});

describe('lifecycle patrol behaviour (AH-0MX8U1UHA008Y0OQ)', () => {
  /**
   * One patrol tick on a shared memory (the orbit phase is run state), for a
   * ship at `position` and an optional snapshot override.
   */
  function patrolTick(
    position: { x: number; y: number; vx?: number; vy?: number },
    memory = createBotMemory(),
    overrides: Parameters<typeof makeSnapshot>[0] = {},
  ) {
    const snapshot = makeSnapshot({
      player: { vx: 0, vy: 0, ...position },
      wave: { active: false, timeRemaining: 0, timeLimit: 30 },
      ...overrides,
    });
    const goal = createCompetentGoals(T).require(COMPETENT_GOAL_IDS.patrol);
    const intent = patrol.run({
      snapshot,
      world: buildBotWorld(snapshot),
      memory,
      dt: 0.1,
      goal,
    })!;
    return { intent, memory };
  }

  it('never returns the all-false idle intent on an empty screen', () => {
    const memory = createBotMemory();
    const positions = [
      { x: T.playfieldWidth / 2, y: T.playfieldHeight / 2 },
      { x: 0, y: 0 },
      { x: T.playfieldWidth - 1, y: T.playfieldHeight - 1 },
      { x: T.playfieldWidth / 4, y: T.playfieldHeight / 4 },
      { x: (T.playfieldWidth * 3) / 4, y: (T.playfieldHeight * 3) / 4 },
    ];
    for (let tick = 0; tick < 30; tick += 1) {
      for (const position of positions) {
        expect(isIdleIntent(patrolTick(position, memory).intent)).toBe(false);
      }
    }
  });

  it('heads for the next spawn region (the far quadrant), not the centre', () => {
    // A ship parked in the top-left quadrant: the next wave's portal opens in
    // the region with the greatest clearance, which is the bottom-right
    // quadrant. On the torus the shortest route there leaves across the
    // top-left seam, so the patrol heads up-left — and that is provably the
    // route to the region, not a drift away from it.
    const player = { x: T.playfieldWidth / 4, y: T.playfieldHeight / 4 };
    const region = farthestSpawnRegion(player, {
      width: T.playfieldWidth,
      height: T.playfieldHeight,
    });
    expect(region).toEqual({ x: 720, y: 405 });

    // The sweep orbits the region by `patrolRadius` (its phase advances by
    // `patrolAngularSpeed · dt`), so the objective is that orbit point — and
    // on the torus the shortest route to it leaves across the top-left seam.
    const radians = T.patrolAngularSpeed * 0.1;
    const orbit = {
      x: region.x + Math.cos(radians) * T.patrolRadius,
      y: region.y + Math.sin(radians) * T.patrolRadius,
    };
    const bearing = wrappedDelta(player, orbit, botWrapWorld(T));
    const length = Math.hypot(bearing.x, bearing.y);
    expect(bearing.x).toBeLessThan(0);
    expect(bearing.y).toBeLessThan(0);

    // The safety fan may bias the bearing for room before an edge, so the
    // claim is "flying at the spawn region", not "an exact heading".
    const { intent } = patrolTick(player, createBotMemory());
    const alignment =
      intent.dirX * (bearing.x / length) + intent.dirY * (bearing.y / length);
    expect(alignment).toBeGreaterThan(0.9);
  });

  it('does not fight the run-end fire suppression or the victory hold', () => {
    // The posture only steers: it never asks to aim (the weapon axis is the
    // hull heading) and never requests fire, so `playerFireSuppressed` and the
    // transition/victory holds keep exactly their behaviour.
    const { intent } = patrolTick({ x: 100, y: 100 });
    expect(intent.aim).not.toBe(true);
    expect(intent.targetId).toBeUndefined();
    expect(isIdleIntent(intent)).toBe(false);
  });

  it('is deterministic: the same tick sequence reproduces the same intents', () => {
    const run = () => {
      const memory = createBotMemory();
      return Array.from({ length: 12 }, (_, tick) =>
        patrolTick({ x: 200 + tick * 4, y: 260 + tick * 2 }, memory).intent,
      );
    };
    expect(run()).toEqual(run());
  });
});

describe('survival is a hard steering constraint (AC4)', () => {
  it('never returns an unsafe bearing when a safe alternative exists', () => {
    // A mineral behind a hazard on the direct line: the collect behaviour
    // must path around the hazard, not fly through it.
    const snapshot = makeSnapshot({
      player: PLAYER,
      minerals: [mineral(700, 300)],
      enemies: [enemy(520, 285, 'scout')],
    });
    const world = buildBotWorld(snapshot);
    const intent = collect.run(
      context(snapshot, COMPETENT_GOAL_IDS.collectMineral),
    );
    expect(intent).not.toBeNull();
    expect(
      evaluateDirection(intent!.dirX, intent!.dirY, world, T).safe,
    ).toBe(true);
  });
});

// ── Reverse thruster (AH-0MV1J0OHP0072XA5) ──────────────────────────

describe('collect behaviour — reverse brake-assist (AC1)', () => {
  /** Collect behaviour with `collectReverseBrake` opted back in. */
  const brakingBehaviours = createCompetentBehaviours(
    resolveCompetentTunables({ collectReverseBrake: true }),
  );
  const brakingCollect = brakingBehaviours.require('collect');

  it('requests reverse instead of only coasting when the gap is within the imminent-overshoot threshold', () => {
    // Closing on a mineral at 50 px with v=100 px/s: gap=32, threshold=36
    // (2× collectArrivalRadius).  Friction-only stopping distance
    // (100²/200 = 50 px) exceeds gap, so forward coasts; the reverse-assisted
    // stop (100²/(2·200) = 25 px) fits and v is within the retro envelope,
    // so the bot brakes with reverse (AH-0MV85WGOO0066I9X · AC1).
    const snapshot = makeSnapshot({
      player: { x: 480, y: 270, vx: 100, vy: 0 },
      minerals: [mineral(530, 270)],
      reverseEnabled: true,
    });
    const intent = brakingCollect.run(
      context(snapshot, COMPETENT_GOAL_IDS.collectMineral),
    );
    expect(intent).not.toBeNull();
    expect(intent!.thrust).toBe(false);
    expect(intent!.reverse).toBe(true);
    expect(intent!.dirX).toBeCloseTo(1, 3);
  });

  it('is pass-through by default: no reverse press on a pickup even inside the overshoot threshold (AH-0MWJ1680Z001QYV2 audit rejection)', () => {
    // The same geometry as above, with the shipped `collectReverseBrake: false`.
    const snapshot = makeSnapshot({
      player: { x: 480, y: 270, vx: 100, vy: 0 },
      minerals: [mineral(530, 270)],
      reverseEnabled: true,
    });
    const intent = collect.run(
      context(snapshot, COMPETENT_GOAL_IDS.collectMineral),
    );
    expect(intent).not.toBeNull();
    expect(intent!.reverse).toBe(false);
  });

  it('does not brake with reverse during normal deceleration when gap is above the threshold', () => {
    // Closing on a mineral at 100 px: gap=82 > 36 threshold. Ship coasts.
    const snapshot = makeSnapshot({
      player: { x: 480, y: 270, vx: 175, vy: 0 },
      minerals: [mineral(580, 270)],
      reverseEnabled: true,
    });
    const intent = brakingCollect.run(
      context(snapshot, COMPETENT_GOAL_IDS.collectMineral),
    );
    expect(intent).not.toBeNull();
    expect(intent!.reverse).toBe(false);
  });

  it('does not brake with reverse when the thruster is disabled (AC4)', () => {
    const snapshot = makeSnapshot({
      player: { x: 480, y: 270, vx: 175, vy: 0 },
      minerals: [mineral(560, 270)],
      reverseEnabled: false,
    });
    const intent = brakingCollect.run(
      context(snapshot, COMPETENT_GOAL_IDS.collectMineral),
    );
    expect(intent!.reverse).toBe(false);
  });
});

describe('collect behaviour — overshoot is accepted (AH-0MWJ1680Z001QYV2 audit rejection)', () => {
  /** Collect behaviour with the overshoot allowance opted in. */
  const overshootBehaviours = createCompetentBehaviours(
    resolveCompetentTunables({ collectOvershootMargin: 60 }),
  );
  const overshootCollect = overshootBehaviours.require('collect');

  it('lets go of a pickup the ship has just flown past instead of turning back', () => {
    // The ship is moving right at 150 px/s; the mineral sits 30 px to its
    // left — behind the velocity vector and inside the 60 px overshoot margin.
    // The only remaining target is that passed mineral, so the behaviour
    // declines rather than U-turning for it.
    const snapshot = makeSnapshot({
      player: { x: 480, y: 270, vx: 150, vy: 0 },
      minerals: [mineral(450, 270)],
    });
    const intent = overshootCollect.run(
      context(snapshot, COMPETENT_GOAL_IDS.collectMineral),
    );
    expect(intent).toBeNull();
  });

  it('still targets a pickup ahead of the ship', () => {
    const snapshot = makeSnapshot({
      player: { x: 480, y: 270, vx: 150, vy: 0 },
      minerals: [mineral(520, 270)],
    });
    const intent = overshootCollect.run(
      context(snapshot, COMPETENT_GOAL_IDS.collectMineral),
    );
    expect(intent).not.toBeNull();
    expect(intent!.dirX).toBeCloseTo(1, 3);
  });

  it('picks the next target when a nearer pickup has been passed', () => {
    const snapshot = makeSnapshot({
      player: { x: 480, y: 270, vx: 150, vy: 0 },
      minerals: [mineral(450, 270), mineral(700, 270)],
    });
    const intent = overshootCollect.run(
      context(snapshot, COMPETENT_GOAL_IDS.collectMineral),
    );
    expect(intent).not.toBeNull();
    expect(intent!.dirX).toBeCloseTo(1, 3);
  });

  it('is opt-in: the shipped default still chases a passed pickup', () => {
    expect(T.collectOvershootMargin).toBe(0);
    const snapshot = makeSnapshot({
      player: { x: 480, y: 270, vx: 150, vy: 0 },
      minerals: [mineral(450, 270)],
    });
    const intent = collect.run(
      context(snapshot, COMPETENT_GOAL_IDS.collectMineral),
    );
    expect(intent).not.toBeNull();
    expect(intent!.dirX).toBeCloseTo(-1, 3);
  });
});

describe('collect behaviour — coast-through arrival mechanism (collectArrivalRadius tunable)', () => {
  // A wider `collectArrivalRadius` shrinks the gap `distance - arrivalRadius`
  // that the forward model must fit its friction stopping distance into, so the
  // bot **coasts through** a pickup instead of thrusting at its centre (no
  // precision braking). This pins the mechanism as a tunable property. The
  // route-through re-tune that would have shipped a 60 px radius was de-scoped
  // on AH-0MWLCGXGW004KA3J (producer ruling Q1 = (a): income is already met via
  // the supply side, so there is no collection shortfall to correct), so the
  // shipped default stays 18. A pickup 70 px ahead at 100 px/s sits between the
  // two: stopping distance 25 px fits the 52 px gap at radius 18 (thrust) but
  // not the 10 px gap at radius 60 (coast).
  const MOVING = { x: 480, y: 270, vx: 100, vy: 0 };
  const AHEAD = mineral(550, 270); // 70 px ahead of (480, 270)

  it('coasts through the same pickup when the arrival radius is 60 (mechanism)', () => {
    const wide = createCompetentBehaviours(
      resolveCompetentTunables({ collectArrivalRadius: 60 }),
    ).require('collect');
    const intent = wide.run(
      context(
        makeSnapshot({ player: MOVING, minerals: [AHEAD] }),
        COMPETENT_GOAL_IDS.collectMineral,
      ),
    );
    expect(intent!.thrust).toBe(false);
    expect(intent!.reverse).toBe(false);
  });

  it('keeps reverse off on collection even when closing fast (pass-through preserved)', () => {
    const intent = collect.run(
      context(
        makeSnapshot({ player: MOVING, minerals: [mineral(520, 270)], reverseEnabled: true }),
        COMPETENT_GOAL_IDS.collectMineral,
      ),
    );
    expect(intent!.reverse).toBe(false);
  });
});

describe('engage behaviour — aim-preserving retreat / kiting (AC3)', () => {
  it('retreats with reverse while keeping the nose on a too-close target (threat present)', () => {
    // 80 px away: inside the 90 px retreat band. An incoming threatening shot
    // triggers the threat gate, so kiting fires.  Bullet comes from above,
    // not on the direct bearing to the enemy, so the safety filter still
    // accepts the direct (positive-X) bearing.
    const intent = engage.run(
      context(
        makeSnapshot({
          player: PLAYER,
          enemies: [enemy(560, 270, 'scout')],
          enemyBullets: [bullet(480, 150, 0, 100)],
          reverseEnabled: true,
        }),
        COMPETENT_GOAL_IDS.engageEnemy,
      ),
    );
    expect(intent).not.toBeNull();
    // Nose still points at the enemy (positive X) — the retreat is reversed
    // thrust, not a turn-away.
    expect(intent!.dirX).toBeCloseTo(1, 3);
    expect(intent!.dirY).toBeCloseTo(0, 3);
    expect(intent!.reverse).toBe(true);
    expect(intent!.thrust).toBe(false);
  });

  it('does not kite with reverse during calm close combat (no threat)', () => {
    // 50 px away: inside both the 90 px retreat band and the 70 px danger
    // margin. The target's own proximity must not trigger kiting — no
    // incoming shots, no other hazards.
    const intent = engage.run(
      context(
        makeSnapshot({
          player: PLAYER,
          enemies: [enemy(530, 270, 'scout')],
          reverseEnabled: true,
        }),
        COMPETENT_GOAL_IDS.engageEnemy,
      ),
    );
    expect(intent).not.toBeNull();
    expect(intent!.reverse).toBe(false);
  });

  it('kites with reverse when a genuine imminent collision is present', () => {
    // 80 px from the enemy (inside the retreat band) and an unrelated hazard
    // well inside the danger margin: the collision threat triggers kiting.
    const intent = engage.run(
      context(
        makeSnapshot({
          player: PLAYER,
          enemies: [
            enemy(560, 270, 'scout'),
            // An asteroid off the direct bearing, 60 px away (< 70 margin).
            enemy(480, 210, 'asteroid'),
          ],
          reverseEnabled: true,
        }),
        COMPETENT_GOAL_IDS.engageEnemy,
      ),
    );
    expect(intent).not.toBeNull();
    expect(intent!.reverse).toBe(true);
  });

  it('does not kite with reverse when the thruster is disabled (AC4)', () => {
    const intent = engage.run(
      context(
        makeSnapshot({
          player: PLAYER,
          enemies: [enemy(560, 270, 'scout')],
          reverseEnabled: false,
        }),
        COMPETENT_GOAL_IDS.engageEnemy,
      ),
    );
    expect(intent!.reverse).toBe(false);
  });
});

// ── Bounded hazard-kite correction (AH-0MY8QWVK20045ADQ) ──────────

describe('engage behaviour — bounded hazard kite (AH-0MY8QWVK20045ADQ)', () => {
  /** The engage behaviour with a 300 ms hazard-kite burst window. */
  const burstEngage = createCompetentBehaviours(
    resolveCompetentTunables({ reverseKiteBurstMs: 300 }),
  ).require('engage');

  /** A target 80 px away (inside the 90 px retreat band) and an asteroid
   * 60 px above the ship (inside the 70 px danger margin): the imminent hazard
   * collision the kite retreats from. */
  const THREATENED = makeSnapshot({
    player: PLAYER,
    enemies: [enemy(560, 270, 'scout'), enemy(480, 210, 'asteroid')],
    reverseEnabled: true,
  });

  /** The same field with the hazard gone (calm close combat). */
  const CALM = makeSnapshot({
    player: PLAYER,
    enemies: [enemy(560, 270, 'scout')],
    reverseEnabled: true,
  });

  it('keeps the unlimited pre-change kite with the compiled default (window 0)', () => {
    // The compiled default is 0 (inert) so every pinned pre-change fixture is
    // byte-identical; the kite then holds reverse for as long as the threat
    // persists.
    for (let tick = 0; tick < 6; tick += 1) {
      const intent = engage.run(
        context(THREATENED, COMPETENT_GOAL_IDS.engageEnemy),
      );
      expect(intent!.reverse, `default tick ${tick}`).toBe(true);
    }
  });

  it('bounds one hazard-driven kite to its burst window, then rests', () => {
    // Context dt is 0.1 s, so a 300 ms window buys two 100 ms ticks of
    // reverse and then rests even though the hazard still threatens.
    const shared = {
      snapshot: THREATENED,
      world: buildBotWorld(THREATENED),
      memory: createBotMemory(),
      dt: 0.1,
      goal: createCompetentGoals(T).require(COMPETENT_GOAL_IDS.engageEnemy),
    };
    const ticks: boolean[] = [];
    for (let tick = 0; tick < 6; tick += 1) {
      const intent = burstEngage.run(shared);
      ticks.push(intent!.reverse === true);
      // The nose stays on the target throughout: the correction is reverse
      // thrust, never a released aim axis.
      expect(intent!.aim, `tick ${tick}`).toBe(true);
    }
    expect(ticks).toEqual([true, true, false, false, false, false]);
  });

  it('re-arms the burst once the threat clears', () => {
    const memory = createBotMemory();
    const goal = createCompetentGoals(T).require(COMPETENT_GOAL_IDS.engageEnemy);
    const beaten = (snapshot: ReturnType<typeof makeSnapshot>) => ({
      snapshot,
      world: buildBotWorld(snapshot),
      memory,
      dt: 0.1,
      goal,
    });
    // Spend the burst.
    for (let tick = 0; tick < 4; tick += 1) burstEngage.run(beaten(THREATENED));
    expect(burstEngage.run(beaten(THREATENED))!.reverse).toBe(false);
    // The threat clears for a tick: the next episode buys a fresh correction.
    expect(burstEngage.run(beaten(CALM))!.reverse).toBe(false);
    expect(burstEngage.run(beaten(THREATENED))!.reverse).toBe(true);
  });

  it('still kites a threatening shot after the hazard burst is spent', () => {
    const memory = createBotMemory();
    const goal = createCompetentGoals(T).require(COMPETENT_GOAL_IDS.engageEnemy);
    const shot = makeSnapshot({
      player: PLAYER,
      enemies: [enemy(560, 270, 'scout')],
      enemyBullets: [bullet(480, 150, 0, 100)],
      reverseEnabled: true,
    });
    const run = (snapshot: ReturnType<typeof makeSnapshot>) =>
      burstEngage.run({
        snapshot,
        world: buildBotWorld(snapshot),
        memory,
        dt: 0.1,
        goal,
      });
    // Spend the hazard burst first.
    for (let tick = 0; tick < 4; tick += 1) run(THREATENED);
    // A shot is not a collision episode: the reverse correction stays
    // available with the aim held on the enemy.
    const intent = run(shot);
    expect(intent!.reverse).toBe(true);
    expect(intent!.aim).toBe(true);
  });

  it('does not kite with reverse when the thruster is disabled', () => {
    const memory = createBotMemory();
    const goal = createCompetentGoals(T).require(COMPETENT_GOAL_IDS.engageEnemy);
    const disabled = makeSnapshot({
      player: PLAYER,
      enemies: [enemy(560, 270, 'scout'), enemy(480, 210, 'asteroid')],
      reverseEnabled: false,
    });
    const intent = burstEngage.run({
      snapshot: disabled,
      world: buildBotWorld(disabled),
      memory,
      dt: 0.1,
      goal,
    });
    expect(intent!.reverse).toBe(false);
  });
});

// ── Lead prediction (AH-0MV1DUSM2005HL98 · AC2) ─────────────────────

describe('engage behaviour — lead prediction (AH-0MV1DUSM2005HL98 AC2)', () => {
  it('aims at the intercept of a crossing enemy, not its current position', () => {
    // Enemy due right but climbing (negative y velocity): the intercept is
    // above the current position, so the aim must gain a negative Y.
    const snapshot = makeSnapshot({
      player: PLAYER,
      enemies: [
        { x: 620, y: 270, alive: true, archetype: 'scout', vx: 0, vy: -90 },
      ],
    });
    const intent = engage.run(
      context(snapshot, COMPETENT_GOAL_IDS.engageEnemy),
    );
    expect(intent).not.toBeNull();
    // Not the current-position bearing (straight right)...
    expect(intent!.dirY).toBeLessThan(-0.1);
    // ...and the intent is flagged as an aim intent for the skill governor.
    expect(intent!.aim).toBe(true);
  });

  it('reduces to the current position for a stationary enemy (zero velocity)', () => {
    const snapshot = makeSnapshot({
      player: PLAYER,
      enemies: [enemy(620, 270, 'scout')],
    });
    const intent = engage.run(
      context(snapshot, COMPETENT_GOAL_IDS.engageEnemy),
    );
    expect(intent!.dirX).toBeCloseTo(1, 6);
    expect(intent!.dirY).toBeCloseTo(0, 6);
  });

  it('does not lead when aimLeadEnabled is false (designer toggle)', () => {
    const snapshot = makeSnapshot({
      player: PLAYER,
      enemies: [
        { x: 620, y: 270, alive: true, archetype: 'scout', vx: 0, vy: -90 },
      ],
    });
    const disabled = createCompetentBehaviours({
      ...T,
      aimLeadEnabled: false,
    }).require('engage');
    const intent = disabled.run(
      context(snapshot, COMPETENT_GOAL_IDS.engageEnemy),
    );
    expect(intent!.dirY).toBeCloseTo(0, 6);
  });
});

// ── Live physics inputs in the aim solve (AH-0MWR04ZDU0005O8J · AC2) ──

describe('aim solve live physics inputs (AH-0MWR04ZDU0005O8J AC2)', () => {
  /** A crossing target due right of the ship, climbing at 90 px/s. */
  const crossing = { x: 620, y: 270, alive: true, archetype: 'scout', vx: 0, vy: -90 };

  /** Runs engage with one live-physics snapshot player against the tunables. */
  function aimDirection(
    player: Record<string, unknown>,
    tunables: typeof T = T,
  ): number {
    const intent = createCompetentBehaviours(tunables)
      .require('engage')
      .run(
        context(
          makeSnapshot({ player: { ...PLAYER, ...player }, enemies: [crossing] }),
          COMPETENT_GOAL_IDS.engageEnemy,
        ),
      );
    expect(intent).not.toBeNull();
    return intent!.dirY;
  }

  it('resolveShotSpeed prefers an explicit override, then the live ship, then the compiled shot speed', () => {
    // Shipped defaults: the compiled default is the ship's own travelling-shot
    // speed (PLAYER_BULLET_SPEED), never the enemy-bullet tell constant.
    expect(resolveShotSpeed(T)).toBe(PLAYER_BULLET_SPEED);
    expect(resolveShotSpeed(T)).not.toBe(T.assumedBulletSpeed);
    // The live ship wins while the tunable stays at its default.
    expect(resolveShotSpeed(T, 420)).toBe(420);
    // An explicit override wins over the live value.
    expect(resolveShotSpeed({ ...T, shotSpeed: 260 }, 420)).toBe(260);
    // A missing or non-physical live value falls back to the compiled default.
    expect(resolveShotSpeed(T, Number.NaN)).toBe(PLAYER_BULLET_SPEED);
    expect(resolveShotSpeed(T, 0)).toBe(PLAYER_BULLET_SPEED);
  });

  it('fed 350 px/s, not the enemy tell constant: the lead is the shorter one', () => {
    // With the alignment term pinned to zero so the shot speed is the only
    // difference, the ship's own 350 px/s shot arrives sooner than the 200 px/s
    // enemy-tell assumption, so the solve leads the target less.
    const withLive = aimDirection({ shotSpeed: PLAYER_BULLET_SPEED }, { ...T, aimLeadAlignSeconds: 0 });
    const withOld = aimDirection({ shotSpeed: T.assumedBulletSpeed }, { ...T, aimLeadAlignSeconds: 0 });
    // Both lead the climbing target (negative Y)...
    expect(withLive).toBeLessThan(0);
    expect(withOld).toBeLessThan(0);
    // ...and the live shot speed leads by strictly less (200 → 350).
    expect(withLive).toBeGreaterThan(withOld);
    expect(withLive).toBeCloseTo(-0.257108, 5);
    expect(withOld).toBeCloseTo(-0.448505, 5);
  });

  it('derives the alignment term from the live rotation model', () => {
    const shipped = { rotationSpeed: 3, rotationAcceleration: 12, rotationDeceleration: 60 };
    // Spin up to the live top rate, then coast it back to rest.
    expect(deriveTurnAlignSeconds(shipped)).toBeCloseTo(0.3, 12);
    // A higher top rate takes longer to spin up and stop; a slower spin-up too.
    expect(deriveTurnAlignSeconds({ ...shipped, rotationSpeed: 6 })).toBeCloseTo(0.6, 12);
    expect(deriveTurnAlignSeconds({ ...shipped, rotationAcceleration: 6 })).toBeCloseTo(0.55, 12);
    // Precedence: explicit override > live rotation model > compiled constant.
    expect(resolveAimAlignSeconds(T, shipped)).toBeCloseTo(0.3, 12);
    expect(resolveAimAlignSeconds({ ...T, aimLeadAlignSeconds: 0.35 }, shipped)).toBe(0.35);
    // No rotation config (or a non-physical one) reproduces the constant.
    expect(resolveAimAlignSeconds(T)).toBe(T.aimLeadAlignSeconds);
    expect(
      resolveAimAlignSeconds(T, { rotationSpeed: 0, rotationAcceleration: 12, rotationDeceleration: 60 }),
    ).toBe(T.aimLeadAlignSeconds);
  });

  it('feeds the derived turn time into the solve', () => {
    // The same 350 px/s shot: a slower-turning ship spends longer aligning, so
    // the solve leads the crossing target further above its current position.
    const noConfig = aimDirection({ shotSpeed: PLAYER_BULLET_SPEED });
    const shipped = aimDirection({
      shotSpeed: PLAYER_BULLET_SPEED,
      rotation: { rotationSpeed: 3, rotationAcceleration: 12, rotationDeceleration: 60 },
    });
    const sluggish = aimDirection({
      shotSpeed: PLAYER_BULLET_SPEED,
      rotation: { rotationSpeed: 6, rotationAcceleration: 12, rotationDeceleration: 60 },
    });
    // No config reproduces the compiled constant (0.25 s), exactly as before.
    expect(noConfig).toBeCloseTo(-0.40398, 5);
    // The live derivation is used (0.30 s) rather than the constant.
    expect(shipped).toBeCloseTo(-0.43095, 5);
    expect(shipped).toBeLessThan(noConfig);
    // A slower re-orientation leads further still.
    expect(sluggish).toBeCloseTo(-0.572755, 5);
    expect(sluggish).toBeLessThan(shipped);
  });
});

// ── Class-sampled intercept (AH-0MWR051U6003BDB9 · AC3) ─────────────

describe('engage behaviour — class-sampled intercept (AH-0MWR051U6003BDB9 AC3)', () => {
  /** Builds an engage context whose world carries bot-side hazard estimates. */
  function contextWithTracker(
    snapshot: ReturnType<typeof makeSnapshot>,
    velocities: Map<string, { x: number; y: number }>,
    tunables = T,
  ): BotBehaviourContext {
    const goal = createCompetentGoals(tunables).require(
      COMPETENT_GOAL_IDS.engageEnemy,
    );
    return {
      snapshot,
      world: buildBotWorld(snapshot, undefined, undefined, velocities),
      memory: createBotMemory(),
      dt: 0.1,
      goal,
    };
  }

  /** Runs engage for one target under `tunables` and returns its intent. */
  function engageIntent(
    target: ReturnType<typeof enemy> & { id: number; vx?: number; vy?: number },
    velocities: Map<string, { x: number; y: number }>,
    tunables = T,
  ) {
    const intent = createCompetentBehaviours(tunables)
      .require('engage')
      .run(
        contextWithTracker(
          makeSnapshot({ player: PLAYER, enemies: [target] }),
          velocities,
          tunables,
        ),
      );
    expect(intent).not.toBeNull();
    return intent!;
  }

  // The motion-model OFF tunables are the straight-line control arm: the aim
  // is exactly `interceptPoint`, so any difference is the sampled class solve.
  const STRAIGHT = { ...T, hazardMotionModelEnabled: false };

  it('aims a tracked chaser along its homing arc, not the straight-line lead', () => {
    // The chaser is due right but climbing (0, -90): the straight lead aims
    // well above it, while a chaser pursues the ship and turns down-left, so
    // the sampled aim loses the upward lead.
    const tracked = { ...enemy(620, 270, 'ghost-chase'), id: 7 };
    const estimates = new Map([[enemyHazardKey(7), { x: 0, y: -90 }]]);
    const sampled = engageIntent(tracked, estimates);
    const straight = engageIntent(tracked, estimates, STRAIGHT);
    // The control arm really is the straight-line lead (0.25 s compiled
    // alignment term: the fixture carries no rotation config)…
    expect(straight.dirY).toBeCloseTo(-0.40398, 5);
    // …and the class solve points essentially along the ship's bearing to the
    // chaser (its arc homes onto the ship).
    expect(sampled.dirY).toBeGreaterThan(straight.dirY + 0.2);
    expect(sampled.dirY).toBeCloseTo(0, 3);
    expect(sampled.dirX).toBeGreaterThan(straight.dirX);
    expect(sampled.aim).toBe(true);
  });

  it('falls back to the straight-line lead for a roamer estimate', () => {
    // `harvester` resolves to the `roamer` class: its model is the fitted
    // velocity, so the class solve is the legacy solve bit-for-bit.
    const tracked = { ...enemy(620, 270, 'harvester'), id: 7 };
    const estimates = new Map([[enemyHazardKey(7), { x: 0, y: -90 }]]);
    const sampled = engageIntent(tracked, estimates);
    const straight = engageIntent(tracked, estimates, STRAIGHT);
    expect(sampled.dirX).toBe(straight.dirX);
    expect(sampled.dirY).toBe(straight.dirY);
  });

  it('falls back to the straight-line lead for an untracked target', () => {
    // A snapshot-velocity target (no stable id, so no hazard class) keeps the
    // legacy solve exactly, even though the motion model is on.
    const physicsBody = {
      ...enemy(620, 270, 'scout'),
      id: 7,
      vx: 0,
      vy: -90,
    };
    const sampled = engageIntent(physicsBody, new Map());
    const straight = engageIntent(physicsBody, new Map(), STRAIGHT);
    expect(sampled.dirX).toBe(straight.dirX);
    expect(sampled.dirY).toBe(straight.dirY);
  });

  it('falls back to the straight-line lead when the motion model is disabled', () => {
    // The designer's motion-model off-switch leaves the aim solve alone.
    const tracked = { ...enemy(620, 270, 'ghost-chase'), id: 7 };
    const estimates = new Map([[enemyHazardKey(7), { x: 0, y: -90 }]]);
    const disabled = engageIntent(tracked, estimates, STRAIGHT);
    expect(disabled.dirY).toBeCloseTo(-0.40398, 5);
    expect(disabled.dirX).toBeCloseTo(0.914768, 5);
  });
});

describe('engage behaviour — tracker-derived aim velocity (AH-0MWR04X10002VNDG AC1)', () => {
  /** Builds an engage context whose world carries bot-side hazard estimates. */
  function contextWithTracker(
    snapshot: ReturnType<typeof makeSnapshot>,
    velocities: Map<string, { x: number; y: number }>,
    tunables = T,
  ): BotBehaviourContext {
    const goal = createCompetentGoals(tunables).require(
      COMPETENT_GOAL_IDS.engageEnemy,
    );
    return {
      snapshot,
      world: buildBotWorld(snapshot, undefined, undefined, velocities),
      memory: createBotMemory(),
      dt: 0.1,
      goal,
    };
  }

  it('leads a scripted formation enemy that exposes no snapshot velocity', () => {
    // The snapshot seam carries no velocity for a formation enemy, so before
    // this change the aim was the current position. The tracker estimate is
    // the only motion available and must lead the shot.
    const tracked = { ...enemy(620, 270, 'scout'), id: 7 };
    const intent = engage.run(
      contextWithTracker(
        makeSnapshot({ player: PLAYER, enemies: [tracked] }),
        new Map([[enemyHazardKey(7), { x: 0, y: -90 }]]),
      ),
    );
    expect(intent).not.toBeNull();
    // Led upward, not straight at the current position.
    expect(intent!.dirY).toBeLessThan(-0.1);
    expect(intent!.aim).toBe(true);
  });

  it('prefers the tracked estimate over a conflicting snapshot velocity', () => {
    // Snapshot says the target descends; the tracker says it climbs. The
    // tracked estimate is the one estimate prediction and aim share, so the
    // aim must follow it.
    const target = {
      ...enemy(620, 270, 'scout'),
      id: 7,
      vx: 0,
      vy: 90,
    };
    const intent = engage.run(
      contextWithTracker(
        makeSnapshot({ player: PLAYER, enemies: [target] }),
        new Map([[enemyHazardKey(7), { x: 0, y: -90 }]]),
      ),
    );
    expect(intent!.dirY).toBeLessThan(-0.1);
  });

  it('falls back to the snapshot velocity when the id has no estimate', () => {
    const target = {
      ...enemy(620, 270, 'scout'),
      id: 7,
      vx: 0,
      vy: -90,
    };
    const intent = engage.run(
      contextWithTracker(
        makeSnapshot({ player: PLAYER, enemies: [target] }),
        new Map([[enemyHazardKey(9), { x: 0, y: 90 }]]),
      ),
    );
    expect(intent!.dirY).toBeLessThan(-0.1);
  });

  it('aims at the current position on a cold-start zero-vector estimate', () => {
    // A tracker entry that has not seen two samples yet carries no velocity.
    // The first engagement tick must be exactly today's shot.
    const cold = { ...enemy(620, 270, 'scout'), id: 7 };
    const intent = engage.run(
      contextWithTracker(
        makeSnapshot({ player: PLAYER, enemies: [cold] }),
        new Map([[enemyHazardKey(7), { x: 0, y: 0 }]]),
      ),
    );
    expect(intent!.dirX).toBeCloseTo(1, 6);
    expect(intent!.dirY).toBeCloseTo(0, 6);
  });

  it('aims at the current position for an id-less target (the boss)', () => {
    // The boss carries no bot-side id, so it can never match a tracked
    // hazard; the aim is unchanged even with unrelated estimates present.
    const snapshot = makeSnapshot({ player: PLAYER, boss: boss(620, 270) });
    const goal = createCompetentGoals(T).require(COMPETENT_GOAL_IDS.engageBoss);
    const intent = engage.run({
      snapshot,
      world: buildBotWorld(
        snapshot,
        undefined,
        undefined,
        new Map([[enemyHazardKey(7), { x: 0, y: -90 }]]),
      ),
      memory: createBotMemory(),
      dt: 0.1,
      goal,
    });
    expect(intent!.dirX).toBeCloseTo(1, 6);
    expect(intent!.dirY).toBeCloseTo(0, 6);
  });

  it('ignores the tracked estimate when the tracker control is off', () => {
    // The control (`aimLeadFromTracker: false`) flies the pre-change lead:
    // tracker estimates are ignored, so a target with no snapshot velocity is
    // aimed at its current position even though an estimate exists.
    const tracked = { ...enemy(620, 270, 'scout'), id: 7 };
    const engage = createCompetentBehaviours({
      ...T,
      aimLeadFromTracker: false,
    }).require('engage');
    const intent = engage.run(
      contextWithTracker(
        makeSnapshot({ player: PLAYER, enemies: [tracked] }),
        new Map([[enemyHazardKey(7), { x: 0, y: -90 }]]),
      ),
    );
    expect(intent!.dirX).toBeCloseTo(1, 6);
    expect(intent!.dirY).toBeCloseTo(0, 6);
  });

  it('leads a tracked target across the seam on the torus', () => {
    // The target sits across the left seam with a tracker estimate climbing:
    // the led point must be aimed at through the seam and upward.
    const tracked = { ...enemy(900, 270, 'scout'), id: 7 };
    const intent = engage.run(
      contextWithTracker(
        makeSnapshot({
          player: { x: 100, y: 270, vx: 0, vy: 0 },
          enemies: [tracked],
        }),
        new Map([[enemyHazardKey(7), { x: 0, y: -100 }]]),
      ),
    );
    expect(intent!.dirX).toBeLessThan(-0.1);
    expect(intent!.dirY).toBeLessThan(0);
  });
});

describe('resolveAimTargetMotion (AH-0MWR04X10002VNDG AC1)', () => {
  /** Builds a tracked hazard point fixture. */
  function hazard(
    id: number | undefined,
    vx?: number,
    vy?: number,
  ): BotHazardPoint {
    return {
      x: 620,
      y: 270,
      movementClass: 'formation',
      curvature: 0,
      ...(id !== undefined ? { id } : {}),
      ...(vx !== undefined && vy !== undefined ? { vx, vy } : {}),
    };
  }

  const target = (overrides: Partial<ContentTarget> = {}): ContentTarget => ({
    x: 620,
    y: 270,
    contentId: 'scout',
    ...overrides,
  });

  it('prefers the tracked estimate and names its hazard', () => {
    const out = createAimTargetMotion();
    const tracked = hazard(7, 12, -34);
    const motion = resolveAimTargetMotion(
      target({ id: 7, vx: -99, vy: 99 }),
      [hazard(3, 1, 1), tracked],
      out,
    );
    expect(motion).toBe(out);
    expect(motion.vx).toBe(12);
    expect(motion.vy).toBe(-34);
    expect(motion.hazard).toBe(tracked);
  });

  it('falls back to the snapshot velocity for an unmatched id', () => {
    const motion = resolveAimTargetMotion(
      target({ id: 7, vx: 5, vy: -6 }),
      [hazard(8, 1, 1)],
      createAimTargetMotion(),
    );
    expect({ vx: motion.vx, vy: motion.vy }).toEqual({ vx: 5, vy: -6 });
    expect(motion.hazard).toBeUndefined();
  });

  it('falls through a zero-vector estimate to the snapshot velocity', () => {
    const motion = resolveAimTargetMotion(
      target({ id: 7, vx: 5, vy: -6 }),
      [hazard(7, 0, 0)],
      createAimTargetMotion(),
    );
    expect({ vx: motion.vx, vy: motion.vy }).toEqual({ vx: 5, vy: -6 });
    expect(motion.hazard).toBeUndefined();
  });

  it('resolves to a stationary result when nothing reports motion', () => {
    const motion = resolveAimTargetMotion(
      target({ id: 7 }),
      [],
      createAimTargetMotion(),
    );
    expect({ vx: motion.vx, vy: motion.vy }).toEqual({ vx: 0, vy: 0 });
    expect(motion.hazard).toBeUndefined();
  });

  it('reuses one record with no per-tick allocation (AC1)', () => {
    // The aim solve runs on every engage tick: the lookup must write into the
    // caller's reused record instead of allocating a result object, and it
    // must not leak the previous tick's hazard into a fallback result.
    const out = createAimTargetMotion();
    const tracked = hazard(7, 12, -34);
    const first = resolveAimTargetMotion(target({ id: 7 }), [tracked], out);
    const second = resolveAimTargetMotion(target({ id: 7 }), [], out);
    expect(first).toBe(out);
    expect(second).toBe(out);
    expect(second.hazard).toBeUndefined();
  });
});

// ── Seam-aware aim (AH-0MVT2VZR7000GS15 · AC2/AC3) ───────────────────

describe('engage behaviour — seam-aware aim (AH-0MVT2VZR7000GS15)', () => {
  it('aims across the seam when the wrapped route is shorter', () => {
    // The enemy sits 780 px to the right on the raw line but only 180 px away
    // across the left seam, so the aim must point left.
    const snapshot = makeSnapshot({
      player: { x: 100, y: 270, vx: 0, vy: 0 },
      enemies: [enemy(880, 270, 'scout')],
    });
    const intent = engage.run(context(snapshot, COMPETENT_GOAL_IDS.engageEnemy));
    expect(intent).not.toBeNull();
    expect(intent!.dirX).toBeCloseTo(-1, 6);
    expect(intent!.dirY).toBeCloseTo(0, 6);
    expect(intent!.aim).toBe(true);
  });

  it('leads a moving target across the seam', () => {
    // The target is across the left seam and climbing: the intercept lies
    // up-left, not right where the raw bearing would point.
    const snapshot = makeSnapshot({
      player: { x: 100, y: 270, vx: 0, vy: 0 },
      enemies: [
        { x: 900, y: 270, alive: true, archetype: 'scout', vx: 0, vy: -100 },
      ],
    });
    const intent = engage.run(context(snapshot, COMPETENT_GOAL_IDS.engageEnemy));
    expect(intent).not.toBeNull();
    // The aim crosses the left seam (negative x) and leads upward, rather
    // than pointing right along the raw 800 px line.
    expect(intent!.dirX).toBeLessThan(-0.1);
    expect(intent!.dirY).toBeLessThan(0);
  });
});

// ── Predictive kiting gate (AH-0MVI4QDN90037DIN AC2) ────────────────

describe('engage kiting uses the predicted-collision test (AH-0MVI4QDN90037DIN AC2)', () => {
  /** Builds an engage context whose world carries bot-side hazard velocities. */
  function worldWithHazardVelocity(
    snapshot: ReturnType<typeof makeSnapshot>,
    velocities: Map<string, { x: number; y: number }>,
    tunables = T,
  ): BotBehaviourContext {
    const goal = createCompetentGoals(tunables).require(
      COMPETENT_GOAL_IDS.engageEnemy,
    );
    return {
      snapshot,
      world: buildBotWorld(snapshot, undefined, undefined, velocities),
      memory: createBotMemory(),
      dt: 0.1,
      goal,
    };
  }

  const snapshot = makeSnapshot({
    player: PLAYER,
    enemies: [
      { ...enemy(560, 270, 'scout'), id: 1 },
      // 125 px above the ship (outside dangerMargin) but crossing its path.
      { ...enemy(480, 145, 'scout'), id: 2 },
    ],
    reverseEnabled: true,
  });

  it('kites when a moving hazard is predicted to collide off the aim line', () => {
    const engage = createCompetentBehaviours(T).require('engage');
    const intent = engage.run(
      worldWithHazardVelocity(snapshot, new Map([[enemyHazardKey(2), { x: 0, y: 200 }]])),
    );
    expect(intent).not.toBeNull();
    expect(intent!.reverse).toBe(true);
  });

  it('does not kite on the same hazard when prediction is disabled', () => {
    const positional = resolveCompetentTunables({ hazardPredictionEnabled: false });
    const engage = createCompetentBehaviours(positional).require('engage');
    const intent = engage.run(
      worldWithHazardVelocity(
        snapshot,
        new Map([[enemyHazardKey(2), { x: 0, y: 200 }]]),
        positional,
      ),
    );
    expect(intent).not.toBeNull();
    expect(intent!.reverse).toBe(false);
  });
});

describe('wrapped distances in behaviours (AH-0MVT2W10L003VV1U)', () => {
  it('collects the wrapped-nearest mineral across the seam', () => {
    // Player near the left edge. A is 800 px away on the raw line but only
    // 160 px away across the left seam; B is 300 px away on the raw line. The
    // collect objective must point at A (leftwards) because its wrapped
    // distance is shorter.
    const intent = collect.run(
      context(
        makeSnapshot({
          player: { x: 100, y: 270, vx: 0, vy: 0 },
          minerals: [mineral(900, 270), mineral(400, 270)],
        }),
        COMPETENT_GOAL_IDS.collectMineral,
      ),
    );
    expect(intent!.dirX).toBeLessThan(0);
  });

  it('evades a shot that arrives across the seam by fleeing through it', () => {
    // Player near the left edge; a bullet just outside the right edge travels
    // right and will wrap across the player. Fleeing right increases the
    // wrapped separation from the shot.
    const intent = evade.run(
      context(
        makeSnapshot({
          player: { x: 100, y: 270, vx: 0, vy: 0 },
          enemyBullets: [bullet(950, 270, 100, 0)],
        }),
        COMPETENT_GOAL_IDS.survive,
      ),
    );
    expect(intent!.dirX).toBeGreaterThan(0);
  });
});

// ── Standoff hysteresis (AH-0MWT4BBYO0085CN8 · RAC2) ────────────────

describe('engage standoff hysteresis (AH-0MWT4BBYO0085CN8 RAC2)', () => {
  /**
   * A context that **reuses** the run's memory, so the engage behaviour's
   * sticky in/out-of-standoff state survives between calls (the shared
   * `context()` helper starts a fresh memory per call, which is exactly what
   * a hysteresis test must not do).
   */
  function ctx(
    snapshot: ReturnType<typeof makeSnapshot>,
    memory: ReturnType<typeof createBotMemory>,
  ): BotBehaviourContext {
    return {
      snapshot,
      world: buildBotWorld(snapshot),
      memory,
      dt: 0.1,
      goal: createCompetentGoals(T).require(COMPETENT_GOAL_IDS.engageEnemy),
    };
  }

  const banded = createCompetentBehaviours(
    resolveCompetentTunables({ engagementRangeHysteresis: 40 }),
  ).require('engage');
  const unbanded = createCompetentBehaviours(
    resolveCompetentTunables({ engagementRangeHysteresis: 0 }),
  ).require('engage');

  /** Scout's content profile keeps the 140 px standoff. */
  const scoutAt = (x: number) => [enemy(x, 270, 'scout')];

  it('stays in the standoff across the hysteresis band instead of re-thrusting', () => {
    const memory = createBotMemory();
    // 130 px: inside the 140 px standoff → coast.
    expect(
      banded.run(ctx(makeSnapshot({ player: PLAYER, enemies: scoutAt(610) }), memory))!
        .thrust,
    ).toBe(false);
    // 160 px: outside the standoff but inside the 40 px band → still coasting.
    expect(
      banded.run(ctx(makeSnapshot({ player: PLAYER, enemies: scoutAt(640) }), memory))!
        .thrust,
    ).toBe(false);
    // 220 px: clearly outside the band → close again.
    expect(
      banded.run(ctx(makeSnapshot({ player: PLAYER, enemies: scoutAt(700) }), memory))!
        .thrust,
    ).toBe(true);
  });

  it('reduces to the single-boundary rule with a zero band', () => {
    const memory = createBotMemory();
    // The same 160 px reading is outside 140 with no band, so the bot closes.
    expect(
      unbanded.run(ctx(makeSnapshot({ player: PLAYER, enemies: scoutAt(640) }), memory))!
        .thrust,
    ).toBe(true);
  });

  it('does not re-enter the standoff until the ship is actually back inside it', () => {
    const memory = createBotMemory();
    // Start outside (160 px) → out of range.
    expect(
      banded.run(ctx(makeSnapshot({ player: PLAYER, enemies: scoutAt(640) }), memory))!
        .thrust,
    ).toBe(true);
    // Back inside the 140 px standoff (130 px) → in range, coast.
    expect(
      banded.run(ctx(makeSnapshot({ player: PLAYER, enemies: scoutAt(610) }), memory))!
        .thrust,
    ).toBe(false);
    // Drifting out to 160 px must not flip straight back to thrust: the state
    // is sticky until the band's outer edge (180 px).
    expect(
      banded.run(ctx(makeSnapshot({ player: PLAYER, enemies: scoutAt(640) }), memory))!
        .thrust,
    ).toBe(false);
  });

  it('never brake-reverses inside the standoff band', () => {
    // Closing at 100 px/s toward a target 170 px away: the friction stop
    // distance (100²/(2·friction)) exceeds the 30 px gap, so the forward model
    // would coast, and the reverse-assisted stop fits — the pre-change brake
    // fires here.
    const closing = makeSnapshot({
      player: { x: 480, y: 270, vx: 100, vy: 0 },
      enemies: scoutAt(650),
      reverseEnabled: true,
    });
    // Establish the in-standoff state first (one reading inside 140 px).
    const memory = createBotMemory();
    banded.run(
      ctx(
        makeSnapshot({
          player: { x: 480, y: 270, vx: 100, vy: 0 },
          enemies: scoutAt(610),
          reverseEnabled: true,
        }),
        memory,
      ),
    );
    const heldIntent = banded.run(ctx(closing, memory))!;
    expect(heldIntent.thrust).toBe(false);
    expect(heldIntent.reverse).toBe(false);

    // The zero-band control keeps the pre-change brake, proving the assertion
    // above is about the hysteresis rather than a geometry that never fired.
    const unbandedIntent = unbanded.run(ctx(closing, createBotMemory()))!;
    expect(unbandedIntent.reverse).toBe(true);
  });
});

// ── Weapon-aware standoff (AH-0MXLUFNVX005R7PN · TEST-FIRST) ─────────

/**
 * **TEST-FIRST.** Authored red under Vitest's `it.fails` (the repo's
 * red-before/green-after convention — see `src/core/levelScaling.test.ts`)
 * before the per-weapon snapshot seam (AH-0MXLUFQ5C005ZID4) and the
 * weapon-aware standoff rule (AH-0MXLUFS5T001G8DJ) land. The implementation
 * items flip each `it.fails` back to a plain `it`; a leftover `it.fails` then
 * fails the suite, so the flip is deliberate.
 *
 * The planned seam is a `weaponReaches: readonly number[]` on the snapshot
 * player (the per-weapon analogue of the scalar `weaponRange`), carrying the
 * reach of every active weapon. The rule derives the standoff as the distance
 * that maximises how many active weapons are in range (ties broken toward the
 * longer reach), clamped against the content-profile/tunable
 * `engagementRange`, with the existing sticky hysteresis band preserved.
 */
describe('engage behaviour — weapon-aware standoff (AH-0MXLUFNVX005R7PN test-first)', () => {
  /** Player snapshot carrying per-weapon reaches through the planned seam. */
  function playerWithReaches(
    reaches: readonly number[],
    base: Partial<BotPlayer> = {},
  ): BotPlayer {
    return {
      ...PLAYER,
      ...base,
      weaponReaches: reaches,
    } as unknown as BotPlayer;
  }

  /** Runs the engage behaviour on a shared memory (hysteresis tests need it). */
  function runEngage(
    snapshot: ReturnType<typeof makeSnapshot>,
    memory = createBotMemory(),
    tunables: CompetentBotTunables = T,
  ) {
    const goal = createCompetentGoals(tunables).require(
      COMPETENT_GOAL_IDS.engageEnemy,
    );
    return createCompetentBehaviours(tunables)
      .require('engage')
      .run({
        snapshot,
        world: buildBotWorld(snapshot),
        memory,
        dt: 0.1,
        goal,
      });
  }

  /** A scout standoff snapshot at `distance` px from the ship. */
  function scoutAt(
    distance: number,
    player: BotPlayer = PLAYER as BotPlayer,
  ) {
    return makeSnapshot({
      player,
      enemies: [enemy(480 + distance, 270, 'scout')],
    });
  }

  it(
    'closes past the max-reach standoff to bring a short-range weapon into range (coverage-count derivation)',
    () => {
      // A 400 px long gun + 80 px short gun: at 110 px the current 140 px
      // standoff covers only the long gun, while the weapon-aware rule closes
      // to <= 80 px so both weapons are in range.
      const closing = runEngage(
        scoutAt(110, playerWithReaches([400, 80], { weaponRange: 400 })),
      );
      expect(closing).not.toBeNull();
      expect(closing!.thrust).toBe(true);

      // At 70 px both weapons are covered, so the bot holds instead of closing
      // further.
      const holding = runEngage(
        scoutAt(70, playerWithReaches([400, 80], { weaponRange: 400 })),
      );
      expect(holding!.thrust).toBe(false);
    },
  );

  it('clamps the weapon-aware distance against the engagementRange ceiling', () => {
    // Both weapons out-reach the 140 px scout ceiling: the derived distance
    // clamps to 140, so 135 px holds and 145 px closes. The bot never opens
    // the standoff beyond the existing tunable/profile value.
    const player = playerWithReaches([400, 300], { weaponRange: 400 });
    expect(runEngage(scoutAt(135, player))!.thrust).toBe(false);
    expect(runEngage(scoutAt(145, player))!.thrust).toBe(true);
  });

  it('preserves the standoff hysteresis band around the weapon-aware distance', () => {
    const banded = resolveCompetentTunables({ engagementRangeHysteresis: 40 });
    const player = playerWithReaches([400, 80], { weaponRange: 400 });
    // Standoff 80 px, band 40 px: the sticky state holds inside until 120 px.
    const memory = createBotMemory();
    expect(runEngage(scoutAt(70, player), memory, banded)!.thrust).toBe(false);
    // 110 px is outside the 80 px standoff but inside the 120 px band.
    expect(runEngage(scoutAt(110, player), memory, banded)!.thrust).toBe(false);
    // 130 px is beyond the outer band, so the bot closes again.
    expect(runEngage(scoutAt(130, player), memory, banded)!.thrust).toBe(true);
  });

  it('breaks coverage ties toward the longer reach at the clamped ceiling', () => {
    // Two reaches 400/300 both exceed the 140 px ceiling: every covered
    // candidate is clamped to 140 and the longer reach wins the tie, so the
    // standoff is the ceiling rather than a shorter invented distance.
    const player = playerWithReaches([400, 300], { weaponRange: 400 });
    expect(runEngage(scoutAt(130, player))!.thrust).toBe(false);
    expect(runEngage(scoutAt(150, player))!.thrust).toBe(true);
  });

  it('leaves a single-weapon loadout engagement identical to today', () => {
    const single = playerWithReaches([400], { weaponRange: 400 });
    const baseline = { ...PLAYER, weaponRange: 400 } as BotPlayer;
    for (const distance of [120, 130, 150, 170]) {
      const withReach = runEngage(scoutAt(distance, single))!;
      const control = runEngage(scoutAt(distance, baseline))!;
      expect(withReach.thrust).toBe(control.thrust);
      expect(withReach.reverse).toBe(control.reverse);
      expect(withReach.dirX).toBeCloseTo(control.dirX, 6);
      expect(withReach.dirY).toBeCloseTo(control.dirY, 6);
    }
    // And the single-weapon standoff is still the 140 px ceiling.
    expect(runEngage(scoutAt(130, single))!.thrust).toBe(false);
    expect(runEngage(scoutAt(150, single))!.thrust).toBe(true);
  });

  it('leaves dodge, avoidance and retreat outcomes unchanged when closing is unsafe', () => {
    // Threatening incoming shot inside the 90 px retreat band: kiting must be
    // identical whether or not a mixed loadout would otherwise pull the bot in.
    const threatened = (player: BotPlayer) =>
      makeSnapshot({
        player,
        enemies: [enemy(560, 270, 'scout')],
        enemyBullets: [bullet(480, 150, 0, 100)],
        reverseEnabled: true,
      });
    const mixed = runEngage(
      threatened(playerWithReaches([400, 80], { weaponRange: 400 })),
    )!;
    const control = runEngage(
      threatened({ ...PLAYER, weaponRange: 400 } as BotPlayer),
    )!;
    expect(mixed.reverse).toBe(true);
    expect(mixed.thrust).toBe(false);
    expect(mixed.reverse).toBe(control.reverse);
    expect(mixed.thrust).toBe(control.thrust);
    expect(mixed.dirX).toBeCloseTo(control.dirX, 6);
    expect(mixed.dirY).toBeCloseTo(control.dirY, 6);

    // The evade behaviour's dodge bearing is unchanged by the loadout too.
    const evadeSnapshot = (player: BotPlayer) =>
      makeSnapshot({
        player,
        enemyBullets: [bullet(600, 270, -100, 0)],
      });
    const evadeMixed = evade.run(
      context(
        evadeSnapshot(playerWithReaches([400, 80], { weaponRange: 400 })),
        COMPETENT_GOAL_IDS.survive,
      ),
    )!;
    const evadeControl = evade.run(
      context(
        evadeSnapshot({ ...PLAYER, weaponRange: 400 } as BotPlayer),
        COMPETENT_GOAL_IDS.survive,
      ),
    )!;
    expect(evadeMixed.dirX).toBeCloseTo(evadeControl.dirX, 6);
    expect(evadeMixed.dirY).toBeCloseTo(evadeControl.dirY, 6);
    expect(evadeMixed.thrust).toBe(evadeControl.thrust);
  });

  it('restores the fixed engagement ceiling when the coverage tunable is off', () => {
    // Cheap reversal (AH-0MXLUFS5T001G8DJ): switching the rule off returns the
    // mixed loadout to today's 140 px ceiling, so the 110 px reading holds.
    const fixed = resolveCompetentTunables({
      weaponAwareEngagementEnabled: false,
    });
    const player = playerWithReaches([400, 80], { weaponRange: 400 });
    expect(runEngage(scoutAt(110, player), createBotMemory(), fixed)!.thrust).toBe(
      false,
    );
    expect(runEngage(scoutAt(150, player), createBotMemory(), fixed)!.thrust).toBe(
      true,
    );
  });
});

// ── Hold-station posture (AH-0MWW2PFU8001J0PM · RAC2–RAC4) ──────────

/**
 * The producer's posture rule: *"When it is not under threat from an incoming
 * bullet, enemy or asteroid and it is not collecting powerups or minerals it
 * should stay still using only the left and right thrusters to aim … the bot
 * should predict future hits and only move if there is no likely hit within
 * the next 1s."*
 *
 * These tests pin the decision at the behaviour's public seam: the same
 * geometry flown with the posture on and off, so the only difference is the
 * rule under test.
 */
describe('engage behaviour — hold-station posture (AH-0MWW2PFU8001J0PM)', () => {
  /** The shipped posture: the factory defaults with the posture switched on. */
  const HOLD = resolveCompetentTunables({ holdFireEnabled: true });

  /** Builds an engage context, optionally with bot-side hazard estimates. */
  function contextFor(
    snapshot: ReturnType<typeof makeSnapshot>,
    tunables: CompetentBotTunables = T,
    velocities?: Map<string, { x: number; y: number }>,
    goalId: string = COMPETENT_GOAL_IDS.engageEnemy,
  ): BotBehaviourContext {
    const goal = createCompetentGoals(tunables).require(goalId);
    return {
      snapshot,
      world: buildBotWorld(snapshot, undefined, undefined, velocities),
      memory: createBotMemory(),
      dt: 0.1,
      goal,
    };
  }

  /** Runs engage for a snapshot under `tunables` and returns its intent. */
  function intentFor(
    snapshot: ReturnType<typeof makeSnapshot>,
    tunables: CompetentBotTunables = T,
    velocities?: Map<string, { x: number; y: number }>,
  ) {
    const intent = createCompetentBehaviours(tunables)
      .require('engage')
      .run(contextFor(snapshot, tunables, velocities));
    expect(intent).not.toBeNull();
    return intent!;
  }

  it('holds station with a firing solution even outside the standoff', () => {
    // 220 px away: 0.63 s of flight plus a 0.25 s turn fits inside the 1 s
    // horizon, so the ship stays put and only holds the aim bearing.
    const snapshot = makeSnapshot({
      player: PLAYER,
      enemies: [enemy(700, 270, 'scout')],
    });
    const held = intentFor(snapshot, HOLD);
    expect(held.thrust).toBe(false);
    expect(held.reverse).toBe(false);
    expect(held.aim).toBe(true);
    expect(held.dirX).toBeCloseTo(1, 3);
    // The pre-posture behaviour closes on that same geometry: the standoff is
    // 140 px in the factory defaults, so the ship drives.
    expect(intentFor(snapshot, T).thrust).toBe(true);
  });

  it('closes the distance when the target is beyond the weapon reach', () => {
    // The same 220 px geometry that holds station above, but the active weapon
    // only reaches 200 px: the shot can never connect, so holding station and
    // firing would be firing at nothing (AH-0MWPOET5A002IPTP). The range-aware
    // solution degrades the posture to closing the distance.
    const outOfReach = makeSnapshot({
      player: { ...PLAYER, weaponRange: 200 },
      enemies: [enemy(700, 270, 'scout')],
    });
    expect(intentFor(outOfReach, HOLD).thrust).toBe(true);

    // Control: with the reach the ship actually has, the identical geometry
    // still holds station.
    const inReach = makeSnapshot({
      player: { ...PLAYER, weaponRange: 300 },
      enemies: [enemy(700, 270, 'scout')],
    });
    expect(intentFor(inReach, HOLD).thrust).toBe(false);
  });

  it('moves when nothing is hittable inside the horizon', () => {
    // 420 px away is 1.2 s of flight alone — outside the producer's 1 s — so
    // the bot closes the distance instead of standing still and wasting shots.
    const snapshot = makeSnapshot({
      player: PLAYER,
      enemies: [enemy(900, 270, 'scout')],
    });
    const intent = intentFor(snapshot, HOLD);
    expect(intent.thrust).toBe(true);
    expect(intent.dirX).toBeCloseTo(1, 3);
  });

  it('breaks station when an incoming shot threatens the hull', () => {
    const calm = makeSnapshot({
      player: PLAYER,
      enemies: [enemy(700, 270, 'scout')],
    });
    // A shot already on a collision course with the ship.
    const threatened = makeSnapshot({
      player: PLAYER,
      enemies: [enemy(700, 270, 'scout')],
      enemyBullets: [bullet(760, 270, -260, 0)],
    });
    expect(intentFor(calm, HOLD).thrust).toBe(false);
    const moveIntent = intentFor(threatened, HOLD);
    expect(moveIntent.thrust || moveIntent.reverse).toBe(true);
  });

  it('breaks station when a hazard is on a collision course', () => {
    // A stationary asteroid 70 px off the hull is inside the danger margin —
    // the producer's "under threat from … asteroid".
    const snapshot = makeSnapshot({
      player: PLAYER,
      enemies: [enemy(700, 270, 'scout'), enemy(480, 326, 'asteroid')],
    });
    const intent = intentFor(snapshot, HOLD);
    expect(intent.thrust || intent.reverse).toBe(true);
  });

  it('prefers a hittable target over a nearer one it cannot hit', () => {
    // The near scout (100 px) crosses at 300 px/s, so its solved lead lands
    // ~0.97 s out; the farther scout (143 px) is a clean 0.66 s shot. With a
    // 0.8 s horizon the near target cannot be hit in time and the posture must
    // engage the one it can actually hit.
    const shortHorizon = resolveCompetentTunables({
      holdFireEnabled: true,
      holdFireHorizonSeconds: 0.8,
    });
    const snapshot = makeSnapshot({
      player: PLAYER,
      enemies: [
        { ...enemy(580, 270, 'scout'), id: 1 },
        { ...enemy(620, 300, 'scout'), id: 2 },
      ],
    });
    const estimates = new Map([[enemyHazardKey(1), { x: 0, y: -300 }]]);
    const held = intentFor(snapshot, shortHorizon, estimates);
    // It engaged the farther target (id 2) — the one it can hit…
    expect(held.aim).toBe(true);
    expect(held.targetId).toBe(2);
    // …while the pre-posture behaviour chases the nearer crossing one (id 1),
    // whose solved lead points steeply up the field.
    const chased = intentFor(snapshot, T, estimates);
    expect(chased.targetId).toBe(1);
    expect(chased.dirY).toBeGreaterThan(0.5);
  });

  it('prefers the shot line that sweeps more bodies', () => {
    // Three stationary scouts: A is nearest, B is farther but sits on a line
    // that also sweeps C. The posture takes the shot that covers two bodies.
    const snapshot = makeSnapshot({
      player: PLAYER,
      enemies: [
        { ...enemy(620, 270, 'scout'), id: 1 }, // A — nearest
        { ...enemy(700, 330, 'scout'), id: 2 }, // B — the line target
        { ...enemy(640, 314, 'scout'), id: 3 }, // C — on B's line
      ],
    });
    const held = intentFor(snapshot, HOLD);
    expect(held.aim).toBe(true);
    expect(held.targetId).toBe(2);
    // Without the posture the nearest target wins, as it always did.
    expect(intentFor(snapshot, T).targetId).toBe(1);
  });

  it('still engages the boss alone when the posture is on', () => {
    const snapshot = makeSnapshot({
      player: PLAYER,
      enemies: [enemy(480, 120, 'scout')],
      boss: boss(900, 270, 2),
    });
    const intent = createCompetentBehaviours(HOLD)
      .require('engage')
      .run(contextFor(snapshot, HOLD, undefined, COMPETENT_GOAL_IDS.engageBoss));
    expect(intent).not.toBeNull();
    expect(intent!.dirX).toBeCloseTo(1, 3);
    expect(intent!.dirY).toBeCloseTo(0, 3);
  });
});

// ── Standing engagement posture (AH-0MX8U1TT60084LW7) ──────────────

/**
 * The standing posture: the bot shoots at enemies whenever they are reachable,
 * holding its firing line on the **nearest hittable** one (AC1/AC2).
 *
 * These tests pin the target choice at the behaviour's public seam with the
 * hold-station posture **off**, so the only rule under test is the engagement
 * posture itself — the hittability screen runs in every posture, not just
 * while holding station.
 */
describe('engage behaviour — standing engagement posture (AH-0MX8U1TT60084LW7)', () => {
  /** The shipped standing posture, without the hold-station refinement. */
  const POSTURE = resolveCompetentTunables({
    holdFireEnabled: false,
    engagementPostureEnabled: true,
  });

  /** The pre-change control arm (the engagement baseline's own control). */
  const PRE_FIX = resolveCompetentTunables({
    holdFireEnabled: false,
    engagementPostureEnabled: false,
  });

  /** Runs engage for a snapshot under `tunables` and returns its intent. */
  function intentFor(
    snapshot: ReturnType<typeof makeSnapshot>,
    tunables: CompetentBotTunables,
    velocities?: Map<string, { x: number; y: number }>,
  ) {
    // The shipped content profiles, so an archetype's registered threat weight
    // (e.g. the tank's 1.4) drives the weighted choice under test.
    const goal = createCompetentGoals(tunables, COMPETENT_BOT_CONTENT).require(
      COMPETENT_GOAL_IDS.engageEnemy,
    );
    const intent = createCompetentBehaviours(tunables, COMPETENT_BOT_CONTENT)
      .require('engage')
      .run({
        snapshot,
        world: buildBotWorld(snapshot, undefined, undefined, velocities),
        memory: createBotMemory(),
        dt: 0.1,
        goal,
      });
    expect(intent).not.toBeNull();
    return intent!;
  }

  it('engages the nearest hittable enemy instead of an unhittable weighted one', () => {
    // The near scout (100 px) crosses at 300 px/s, so its solved lead lands
    // ~0.97 s out; the farther scout (143 px) is a clean 0.66 s shot. With a
    // 0.8 s horizon the near target cannot be hit in time, so the standing
    // posture engages the one it can actually hit — without any hold-station
    // posture being on.
    const shortHorizon = resolveCompetentTunables({
      holdFireEnabled: false,
      engagementPostureEnabled: true,
      holdFireHorizonSeconds: 0.8,
    });
    const snapshot = makeSnapshot({
      player: PLAYER,
      enemies: [
        { ...enemy(580, 270, 'scout'), id: 1 },
        { ...enemy(620, 300, 'scout'), id: 2 },
      ],
    });
    const estimates = new Map([[enemyHazardKey(1), { x: 0, y: -300 }]]);

    const engaged = intentFor(snapshot, shortHorizon, estimates);
    expect(engaged.aim).toBe(true);
    expect(engaged.targetId).toBe(2);

    // The pre-change control chases the nearer crossing target (id 1), whose
    // solved lead points away from the body's current position: that is the
    // shot that misses.
    const preFix = intentFor(snapshot, PRE_FIX, estimates);
    expect(preFix.targetId).toBe(1);
    expect(preFix.dirY).not.toBeCloseTo(engaged.dirY, 2);
  });

  it('judges hittability on the live weapon reach (reach-aware)', () => {
    // A tank (threat 1.4) at 320 px wins the weighted choice over a scout at
    // 280 px, but the ship's active weapon only reaches 300 px: the tank can
    // never be hit from where the ship is, so the standing posture engages the
    // scout. The horizon is wide enough that only reach separates them.
    const longHorizon = resolveCompetentTunables({
      holdFireEnabled: false,
      engagementPostureEnabled: true,
      holdFireHorizonSeconds: 5,
    });
    const snapshot = makeSnapshot({
      player: { ...PLAYER, weaponRange: 300 },
      enemies: [
        { ...enemy(800, 270, 'tank'), id: 1 },
        { ...enemy(760, 270, 'scout'), id: 2 },
      ],
    });
    expect(intentFor(snapshot, longHorizon).targetId).toBe(2);
    // Without the posture the threat-weighted tank wins, as it always did.
    const preFix = resolveCompetentTunables({
      holdFireEnabled: false,
      engagementPostureEnabled: false,
      holdFireHorizonSeconds: 5,
    });
    expect(intentFor(snapshot, preFix).targetId).toBe(1);
  });

  it('is seam-aware: a target across the edge is judged by the wrapped route', () => {
    // The enemy is 760 px away on the raw geometry but 200 px away through the
    // torus seam, inside a 400 px weapon reach and outside the keep-away
    // margin; with a 1.5 s horizon only the wrapped route is a firing solution,
    // so the ship holds station on it and aims through the seam (+x) rather
    // than closing the raw distance.
    const holding = resolveCompetentTunables({
      holdFireEnabled: true,
      engagementPostureEnabled: true,
      holdFireHorizonSeconds: 1.5,
    });
    const snapshot = makeSnapshot({
      player: { x: 940, y: 270, vx: 0, vy: 0, weaponRange: 400 },
      enemies: [enemy(180, 270, 'scout')],
    });
    const held = intentFor(snapshot, holding);
    expect(held.aim).toBe(true);
    expect(held.thrust).toBe(false);
    expect(held.reverse).toBe(false);
    expect(held.dirX).toBeCloseTo(1, 3);
    expect(held.dirY).toBeCloseTo(0, 3);
  });

  it('keeps the hold-station line-of-fire preference when that posture is on', () => {
    // Three stationary scouts: A is nearest, B is farther but sits on a line
    // that also sweeps C. The hold-station posture still takes the shot that
    // covers two bodies — the standing posture does not override it.
    const holding = resolveCompetentTunables({
      holdFireEnabled: true,
      engagementPostureEnabled: true,
    });
    const snapshot = makeSnapshot({
      player: PLAYER,
      enemies: [
        { ...enemy(620, 270, 'scout'), id: 1 }, // A — nearest
        { ...enemy(700, 330, 'scout'), id: 2 }, // B — the line target
        { ...enemy(640, 314, 'scout'), id: 3 }, // C — on B's line
      ],
    });
    expect(intentFor(snapshot, holding).targetId).toBe(2);
    expect(intentFor(snapshot, POSTURE).targetId).toBe(1);
  });

  it('falls back to the weighted choice when nothing is hittable', () => {
    // Both bodies are far outside the 1 s horizon, so there is no hittable
    // candidate: the weighted choice stands and the ship closes the distance.
    const snapshot = makeSnapshot({
      player: PLAYER,
      enemies: [
        { ...enemy(900, 270, 'scout'), id: 1 },
        { ...enemy(880, 270, 'tank'), id: 2 },
      ],
    });
    const engaged = intentFor(snapshot, POSTURE);
    expect(engaged.targetId).toBe(2);
    expect(engaged.thrust).toBe(true);
  });
});

// ── Boss attack awareness (AH-0MX2HTNV3004IKEV · AC1/AC3/AC4) ───────

describe('engage behaviour — boss attack awareness (AH-0MX2HTNV3004IKEV)', () => {
  /** The shipped hold-station posture, so a calm boss holds still. */
  const HOLD = resolveCompetentTunables({ holdFireEnabled: true });
  const engageHold = createCompetentBehaviours(HOLD).require('engage');

  function runBoss(snapshot: ReturnType<typeof makeSnapshot>) {
    const goal = createCompetentGoals(HOLD).require(COMPETENT_GOAL_IDS.engageBoss);
    const intent = engageHold.run({
      snapshot,
      world: buildBotWorld(snapshot),
      memory: createBotMemory(),
      dt: 0.1,
      goal,
    });
    expect(intent).not.toBeNull();
    return intent!;
  }

  it('holds station calmly, then repositions when the boss telegraphs a volley (AC1)', () => {
    const calm = makeSnapshot({ player: PLAYER, boss: boss(680, 270) });
    const calmIntent = runBoss(calm);
    // A calm, hittable boss: the hull holds the aim axis and does not drive.
    expect(calmIntent.thrust).toBe(false);
    expect(calmIntent.aim).toBe(true);

    const telegraphing = makeSnapshot({
      player: PLAYER,
      boss: { ...boss(680, 270), telegraph: { active: true, remainingMs: 500 } },
    });
    const moveIntent = runBoss(telegraphing);
    // With a volley winding up the hull breaks the posture and slides laterally
    // (perpendicular to the boss bearing), not toward the boss.
    expect(moveIntent.thrust).toBe(true);
    expect(moveIntent.aim).toBe(false);
    expect(Math.abs(moveIntent.dirY)).toBeGreaterThan(0.9);
    expect(Math.abs(moveIntent.dirX)).toBeLessThan(0.2);
  });

  it('flinches off a harmful pulse front but ignores the shipped harmless ring (AC3)', () => {
    const pulse = { x: 380, y: 270, radius: 90, speed: 300 };
    const harmless = makeSnapshot({
      player: PLAYER,
      boss: { ...boss(380, 270), pulse: { ...pulse, harmful: false } },
    });
    // The shipped ring is visual-only: the hull keeps its calm hold.
    expect(runBoss(harmless).thrust).toBe(false);

    const harmful = makeSnapshot({
      player: PLAYER,
      boss: { ...boss(380, 270), pulse: { ...pulse, harmful: true } },
    });
    // A front about to cross the ship breaks the hold and moves the hull.
    expect(runBoss(harmful).thrust).toBe(true);
  });

  it('flies the boss-strong weapon when the break-off goal is executed (AC4)', () => {
    const snapshot = makeSnapshot({
      player: PLAYER,
      boss: boss(680, 270),
      // The strong weapon is to the RIGHT; an ordinary shield to the LEFT.
      drops: [
        { ...drop(700, 270, 'spread'), bossMatchup: 'strong' },
        drop(260, 270, 'shield'),
      ],
    });
    const goal = createCompetentGoals(T).require(COMPETENT_GOAL_IDS.collectPowerUp);
    const intent = behaviours.require('collect').run({
      snapshot,
      world: buildBotWorld(snapshot),
      memory: createBotMemory(),
      dt: 0.1,
      goal,
    });
    expect(intent).not.toBeNull();
    expect(intent!.dirX).toBeGreaterThan(0.9);
  });
});

/**
 * On-route diversion at the behaviour/commitment level
 * (AH-0MXLSW8A6009B3KE · AC2/AC7): the bot is willing to move for a mineral
 * lying between it and the enemy it is engaging even when the pickup is beyond
 * `opportunisticRange`, while the same-distance off-route mineral does not
 * pull it off the fight.
 */
describe('on-route diversion (AH-0MXLSW8A6009B3KE · AC7)', () => {
  const SHIP = { x: 100, y: 100, vx: 0, vy: 0 };

  /** Three scouts: route enemy at (500,100), 400 px east (inside the half-width). */
  const screen = (mineralX: number, mineralY: number) =>
    makeSnapshot({
      player: SHIP,
      enemies: [
        enemy(500, 100, 'scout'),
        enemy(520, 300, 'scout'),
        enemy(560, 100, 'scout'),
      ],
      minerals: [mineral(mineralX, mineralY)],
    });

  it('diverts to an on-route mineral beyond opportunisticRange', () => {
    const brain = createCompetentBotBrain({ fallback: null });
    // 300 px from the ship (opportunisticRange is 180), on the 400 px route.
    brain.decide(screen(400, 100), 0.1);
    expect(brain.committedGoalId).toBe(COMPETENT_GOAL_IDS.collectMineral);
  });

  it('holds the enemy engagement for the same-distance mineral off the route', () => {
    const brain = createCompetentBotBrain({ fallback: null });
    // Same 300 px distance from the ship, 150 px lateral to the route.
    brain.decide(screen(359.8, 250), 0.1);
    expect(brain.committedGoalId).toBe(COMPETENT_GOAL_IDS.engageEnemy);
  });
});

/**
 * Slow reverse retreat into minerals behind the ship while firing
 * (AH-0MXLSW8A6009B3KE review).
 *
 * While the bot fires at the enemy it is engaging, a mineral directly behind
 * it (with the enemy inside weapon reach, spare range to retreat and no threat)
 * makes it back into the mineral under reverse thrust with the nose still on
 * the enemy. The retreat is gentle (backward speed capped), starts at the
 * standoff and continues past it while the mineral and range slack remain, and
 * never fires for a mineral in front, off the retreat strip, out of range, on
 * a threat, with the thruster disabled, on the boss goal or with the kill
 * switch at 0.
 */
describe('engage behaviour — reverse into minerals behind while firing (AH-0MXLSW8A6009B3KE review)', () => {
  /** Ship 120 px west of the enemy, weapon reaching 400 px, 220 px of slack. */
  const FIRING_SCREEN = (extra: Parameters<typeof makeSnapshot>[0] = {}) =>
    makeSnapshot({
      player: { ...PLAYER, weaponRange: 400 },
      enemies: [enemy(600, 270, 'scout')],
      minerals: [mineral(300, 270)],
      reverseEnabled: true,
      ...extra,
    });

  /** Runs the engage behaviour with the given goal and (optional) shared memory. */
  function runEngage(
    snapshot: ReturnType<typeof makeSnapshot>,
    goalId: string = COMPETENT_GOAL_IDS.engageEnemy,
    memory: ReturnType<typeof createBotMemory> = createBotMemory(),
    tunables: CompetentBotTunables = T,
  ) {
    const engageRun = createCompetentBehaviours(tunables).require('engage');
    const goal = createCompetentGoals(tunables).require(goalId);
    const intent = engageRun.run({
      snapshot,
      world: buildBotWorld(snapshot),
      memory,
      dt: 0.1,
      goal,
    });
    expect(intent).not.toBeNull();
    return intent!;
  }

  it('backs into a mineral behind while keeping the nose and aim on the enemy', () => {
    const intent = runEngage(FIRING_SCREEN());
    expect(intent.reverse).toBe(true);
    expect(intent.thrust).toBe(false);
    expect(intent.aim).toBe(true);
    // The nose still points at the enemy (+x); reverse thrust moves it away.
    expect(intent.dirX).toBeCloseTo(1, 3);
    expect(intent.dirY).toBeCloseTo(0, 3);
  });

  it('backs in gently: coasts instead of pressing reverse above the speed cap', () => {
    // Already retreating west (away from the east enemy) at 60 px/s, above the
    // 45 px/s gentle cap: it holds aim and coasts rather than accelerating.
    const intent = runEngage(
      FIRING_SCREEN({ player: { ...PLAYER, vx: -60, vy: 0, weaponRange: 400 } }),
    );
    expect(intent.reverse).toBe(false);
    expect(intent.thrust).toBe(false);
    expect(intent.aim).toBe(true);
    expect(intent.dirX).toBeCloseTo(1, 3);
  });

  it('keeps backing past the standoff band while the mineral and range slack remain', () => {
    const memory = createBotMemory();
    // Tick 1 at 120 px (inside the 140 px standoff): starts the retreat.
    const first = runEngage(FIRING_SCREEN(), COMPETENT_GOAL_IDS.engageEnemy, memory);
    expect(first.reverse).toBe(true);
    // Tick 2 at 150 px (outside the 140 px standoff, hysteresis 0): the
    // sticky retreat state keeps backing toward the still-behind mineral.
    const second = runEngage(
      FIRING_SCREEN({ player: { x: 450, y: 270, vx: 0, vy: 0, weaponRange: 400 } }),
      COMPETENT_GOAL_IDS.engageEnemy,
      memory,
    );
    expect(second.reverse).toBe(true);
    expect(second.thrust).toBe(false);
  });

  it('does not start a retreat while still closing on the enemy', () => {
    // 320 px away with a 700 px weapon: plenty of slack, but the bot has not
    // reached its standoff yet, so it closes instead of backing away.
    const intent = runEngage(
      makeSnapshot({
        player: { ...PLAYER, weaponRange: 700 },
        enemies: [enemy(800, 270, 'scout')],
        minerals: [mineral(300, 270)],
        reverseEnabled: true,
      }),
    );
    expect(intent.reverse).toBe(false);
    expect(intent.thrust).toBe(true);
  });

  it('does not back into a mineral in front of the ship or off the retreat strip', () => {
    const inFront = runEngage(FIRING_SCREEN({ minerals: [mineral(540, 270)] }));
    expect(inFront.reverse).toBe(false);
    const offStrip = runEngage(
      FIRING_SCREEN({
        minerals: [
          mineral(
            300,
            270 + T.reverseIntoMineralsCorridorWidth + 1,
          ),
        ],
      }),
    );
    expect(offStrip.reverse).toBe(false);
  });

  it('does not back when the retreat would take the enemy out of weapon reach', () => {
    // 120 px from the enemy with 260 px reach leaves 80 px of slack after the
    // 60 px margin, less than the 180 px to the mineral behind.
    const intent = runEngage(
      FIRING_SCREEN({ player: { ...PLAYER, weaponRange: 260 } }),
    );
    expect(intent.reverse).toBe(false);
    expect(intent.thrust).toBe(false);
  });

  it('does not back while a genuine threat is present', () => {
    const intent = runEngage(
      FIRING_SCREEN({ enemyBullets: [bullet(480, 150, 0, 100)] }),
    );
    // The enemy is beyond the 90 px kiting band, so the threat only cancels
    // the mineral retreat; the ship keeps its calm hold.
    expect(intent.reverse).toBe(false);
    expect(intent.thrust).toBe(false);
  });

  it('does not back when the reverse thruster is disabled', () => {
    const intent = runEngage(FIRING_SCREEN({ reverseEnabled: false }));
    expect(intent.reverse).toBe(false);
  });

  it('never backs into minerals on the hard-primary boss goal (AC3)', () => {
    const intent = runEngage(
      makeSnapshot({
        player: { ...PLAYER, weaponRange: 400 },
        boss: boss(600, 270),
        minerals: [mineral(300, 270)],
        reverseEnabled: true,
      }),
      COMPETENT_GOAL_IDS.engageBoss,
    );
    expect(intent.reverse).toBe(false);
  });

  it('honours reverseIntoMineralsRange = 0 as the kill switch', () => {
    const off = resolveCompetentTunables({ reverseIntoMineralsRange: 0 });
    const intent = runEngage(FIRING_SCREEN(), COMPETENT_GOAL_IDS.engageEnemy, createBotMemory(), off);
    expect(intent.reverse).toBe(false);
    expect(intent.thrust).toBe(false);
  });

  it('backs into a mineral behind across a torus seam, judged by the wrapped route', () => {
    // Seam geometry: player at (940,270), enemy at (60,270) (80 px east across
    // the seam), mineral behind at (850,270) (90 px west).
    const seam = runEngage(
      makeSnapshot({
        player: { x: 940, y: 270, vx: 0, vy: 0, weaponRange: 400 },
        enemies: [enemy(60, 270, 'scout')],
        minerals: [mineral(850, 270)],
        reverseEnabled: true,
      }),
    );
    expect(seam.reverse).toBe(true);
    expect(seam.dirX).toBeCloseTo(1, 3);
    expect(seam.dirY).toBeCloseTo(0, 3);
  });
});
