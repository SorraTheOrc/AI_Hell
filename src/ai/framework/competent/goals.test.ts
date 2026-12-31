/**
 * Unit tests for the competent goal set
 * (AH-0MUY08WX3000ZEVO, AC1/AC7).
 *
 * Verifies the operator's priority order (minerals > power-ups > enemies >
 * asteroids, with survival above and reposition below), each goal's lifecycle
 * flags, and that the committed selection honours the bands through the
 * brain's hysteresis.
 */

import { describe, expect, it } from 'vitest';

import { createBotMemory } from '../memory';
import type { BotGoalView } from '../registry';
import { buildBotWorld } from '../worldModel';
import { boss, bullet, drop, enemy, makeSnapshot, mineral } from '../testFixtures';
import {
  COMPETENT_GOAL_IDS,
  bestWeightedTarget,
  collectionLicenceActive,
  createCompetentGoals,
  engagedEnemyTarget,
  hasActionableTarget,
  diversionOpportunity,
  isOvershot,
  mineralDiversionPayoff,
  nearestTarget,
  opportunisticDiversionPayoff,
  resolveLifecyclePosture,
  reverseIntoMineralsTarget,
  survivalUrgency,
  withoutOvershot,
} from './goals';
import { COMPETENT_BOT_CONTENT } from './content';
import { botWrapWorld } from '../wrapGeometry';
import { COMPETENT_BOT_TUNABLES, resolveCompetentTunables } from './tunables';
import type { CompetentBotTunables } from './tunables';
import { createCompetentBotBrain } from './index';

const T = COMPETENT_BOT_TUNABLES;
const PLAYER = { x: 480, y: 270, vx: 0, vy: 0 };

/** Builds a goal view over a snapshot. */
function viewOf(snapshot: ReturnType<typeof makeSnapshot>): BotGoalView {
  return {
    snapshot,
    world: buildBotWorld(snapshot),
    memory: createBotMemory(),
    dt: 0.1,
  };
}

/** Every objective at the same distance (200 px) in different directions. */
const EQUAL_DISTANCE_TARGETS = {
  minerals: [mineral(680, 270)],
  drops: [drop(280, 270)],
  enemies: [enemy(480, 70, 'scout')],
};

describe('utility bands (AC1 priority order)', () => {
  const goals = createCompetentGoals(T);
  const goal = (id: string) => goals.require(id);

  it('scores minerals above power-ups, enemies and asteroids at equal distance', () => {
    const view = viewOf(
      makeSnapshot({
        player: PLAYER,
        minerals: EQUAL_DISTANCE_TARGETS.minerals,
        drops: EQUAL_DISTANCE_TARGETS.drops,
        enemies: [
          ...EQUAL_DISTANCE_TARGETS.enemies,
          enemy(480, 470, 'asteroid'),
        ],
      }),
    );
    const mineralScore = goal(COMPETENT_GOAL_IDS.collectMineral).utility(view);
    const powerUpScore = goal(COMPETENT_GOAL_IDS.collectPowerUp).utility(view);
    const enemyScore = goal(COMPETENT_GOAL_IDS.engageEnemy).utility(view);
    const asteroidScore = goal(
      COMPETENT_GOAL_IDS.engageAsteroid,
    ).utility(view);
    const repositionScore = goal(COMPETENT_GOAL_IDS.reposition).utility(view);

    expect(mineralScore).toBeGreaterThan(powerUpScore);
    expect(powerUpScore).toBeGreaterThan(enemyScore);
    expect(enemyScore).toBeGreaterThan(asteroidScore);
    expect(asteroidScore).toBeGreaterThan(repositionScore);
  });

  it('never lets a closer lower-band target outrank a higher band', () => {
    const view = viewOf(
      makeSnapshot({
        player: PLAYER,
        // A far mineral and a point-blank power-up: the band still wins.
        minerals: [mineral(940, 270)],
        drops: [drop(490, 270)],
      }),
    );
    expect(
      goal(COMPETENT_GOAL_IDS.collectMineral).utility(view),
    ).toBeGreaterThan(goal(COMPETENT_GOAL_IDS.collectPowerUp).utility(view));
  });

  it('makes survival dominate when a shot urgently threatens', () => {
    const snapshot = makeSnapshot({
      player: PLAYER,
      minerals: [mineral(680, 270)],
      enemyBullets: [bullet(440, 270, 100, 0)],
    });
    const view = viewOf(snapshot);
    const survive = goal(COMPETENT_GOAL_IDS.survive);
    expect(survivalUrgency(view.world, T)).toBeGreaterThan(0);
    expect(survive.isValid!(view)).toBe(true);
    expect(survive.utility(view)).toBeGreaterThan(
      goal(COMPETENT_GOAL_IDS.collectMineral).utility(view),
    );
  });

  it('invalidates survival when nothing threatens', () => {
    const view = viewOf(makeSnapshot({ player: PLAYER }));
    expect(goal(COMPETENT_GOAL_IDS.survive).isValid!(view)).toBe(false);
  });
});

describe('never idle while a target is actionable (AH-0MX8U1T4T006UYOG · AC1)', () => {
  const goals = createCompetentGoals(T);
  const sweep = () => goals.require(COMPETENT_GOAL_IDS.reposition);

  it('invalidates the sweep fallback while any actionable target is on screen', () => {
    const empty = viewOf(makeSnapshot({ player: PLAYER }));
    expect(hasActionableTarget(empty.world)).toBe(false);
    expect(sweep().isValid!(empty)).toBe(true);
    expect(sweep().isAchieved!(empty)).toBe(false);

    // Every colour of actionable target — a live enemy, a live asteroid, a
    // mineral and a power-up — makes the idle bands invalid, so the
    // commitment cannot keep the sweep while something is worth doing.
    const fields: ReadonlyArray<{
      label: string;
      field: Parameters<typeof makeSnapshot>[0];
    }> = [
      { label: 'enemy', field: { enemies: [enemy(700, 270, 'scout')] } },
      { label: 'asteroid', field: { enemies: [enemy(700, 270, 'asteroid')] } },
      { label: 'mineral', field: { minerals: [mineral(700, 270)] } },
      { label: 'power-up', field: { drops: [drop(700, 270)] } },
    ];
    for (const { label, field } of fields) {
      const view = viewOf(makeSnapshot({ player: PLAYER, ...field }));
      expect(hasActionableTarget(view.world), label).toBe(true);
      expect(sweep().isValid!(view), label).toBe(false);
      expect(sweep().isAchieved!(view), label).toBe(true);
    }
  });

  it('keeps the sweep invalid even when its utility is raised above every band', () => {
    // The never-idle guarantee is structural (validity), not a utility-luck
    // ordering: a designer who lifts repositionBase cannot resurrect idling.
    const raised = createCompetentGoals(
      resolveCompetentTunables({ repositionBase: 99 }),
    );
    const view = viewOf(
      makeSnapshot({ player: PLAYER, minerals: [mineral(700, 270)] }),
    );
    expect(raised.require(COMPETENT_GOAL_IDS.reposition).isValid!(view)).toBe(
      false,
    );
    // Sanity: the raised band would otherwise outscore everything on screen.
    expect(raised.require(COMPETENT_GOAL_IDS.reposition).utility(view)).toBe(99);
  });

  it('releases a committed sweep on the tick a target appears, without a hold', () => {
    // The two-layer primary holds for primaryMinHoldSeconds (0.6 s): the idle
    // incumbent must not be pinned by it (the committed-idle defect).
    const brain = createCompetentBotBrain({ fallback: null });
    brain.decide(makeSnapshot({ player: PLAYER }), 0.1);
    expect(brain.committedGoalId).toBe(COMPETENT_GOAL_IDS.reposition);

    brain.decide(
      makeSnapshot({ player: PLAYER, minerals: [mineral(680, 270)] }),
      0.1,
    );
    expect(brain.committedGoalId).toBe(COMPETENT_GOAL_IDS.collectMineral);

    // Back to an empty screen, then an enemy: still no soak.
    brain.decide(makeSnapshot({ player: PLAYER }), 0.1);
    expect(brain.committedGoalId).toBe(COMPETENT_GOAL_IDS.reposition);
    brain.decide(
      makeSnapshot({ player: PLAYER, enemies: [enemy(500, 120, 'scout')] }),
      0.1,
    );
    expect(brain.committedGoalId).toBe(COMPETENT_GOAL_IDS.engageEnemy);
  });

  it('commits the sweep again the moment the screen empties', () => {
    const brain = createCompetentBotBrain({ fallback: null });
    brain.decide(
      makeSnapshot({ player: PLAYER, enemies: [enemy(500, 120, 'scout')] }),
      0.1,
    );
    expect(brain.committedGoalId).toBe(COMPETENT_GOAL_IDS.engageEnemy);
    brain.decide(makeSnapshot({ player: PLAYER }), 0.1);
    expect(brain.committedGoalId).toBe(COMPETENT_GOAL_IDS.reposition);
  });
});

describe('secure-life band (AH-0MV03GXZQ00801T4)', () => {
  const goals = createCompetentGoals(T);
  const goal = (id: string) => goals.require(id);
  const lifeGoal = () => goal(COMPETENT_GOAL_IDS.secureLife);

  it('scores an on-screen Extra Life above minerals while below the cap', () => {
    const view = viewOf(
      makeSnapshot({
        player: PLAYER,
        lives: 3,
        livesCap: 5,
        minerals: [mineral(280, 270)],
        drops: [drop(680, 270, 'extra_life')],
      }),
    );
    expect(lifeGoal().isValid!(view)).toBe(true);
    expect(lifeGoal().utility(view)).toBeGreaterThan(
      goal(COMPETENT_GOAL_IDS.collectMineral).utility(view),
    );
  });

  it('invalidates the life goal at the cap so the drop falls to the power-up band', () => {
    const view = viewOf(
      makeSnapshot({
        player: PLAYER,
        lives: 5,
        livesCap: 5,
        drops: [drop(680, 270, 'extra_life')],
      }),
    );
    expect(lifeGoal().isValid!(view)).toBe(false);
    expect(goal(COMPETENT_GOAL_IDS.collectPowerUp).isValid!(view)).toBe(true);
    expect(
      goal(COMPETENT_GOAL_IDS.collectPowerUp).utility(view),
    ).toBeGreaterThan(0);
  });

  it('is invalid when no Extra Life drop is on screen', () => {
    const view = viewOf(
      makeSnapshot({
        player: PLAYER,
        lives: 2,
        livesCap: 5,
        drops: [drop(680, 270, 'shield')],
      }),
    );
    expect(lifeGoal().isValid!(view)).toBe(false);
    expect(lifeGoal().isAchieved!(view)).toBe(true);
  });

  it('keeps survival above the life premium', () => {
    const view = viewOf(
      makeSnapshot({
        player: PLAYER,
        lives: 1,
        livesCap: 5,
        drops: [drop(680, 270, 'extra_life')],
        enemyBullets: [bullet(440, 270, 100, 0)],
      }),
    );
    expect(goal(COMPETENT_GOAL_IDS.survive).utility(view)).toBeGreaterThan(
      lifeGoal().utility(view),
    );
  });

  it('commits to secure-life over a nearer mineral while below the cap', () => {
    const brain = createCompetentBotBrain({ fallback: null });
    brain.decide(
      makeSnapshot({
        player: PLAYER,
        lives: 2,
        livesCap: 5,
        minerals: [mineral(500, 270)],
        drops: [drop(800, 270, 'extra_life')],
      }),
      0.1,
    );
    expect(brain.committedGoalId).toBe(COMPETENT_GOAL_IDS.secureLife);
  });

  it('does not commit secure-life at the cap (the drop is not worth a diversion)', () => {
    const brain = createCompetentBotBrain({ fallback: null });
    brain.decide(
      makeSnapshot({
        player: PLAYER,
        lives: 5,
        livesCap: 5,
        drops: [drop(280, 270, 'extra_life')],
      }),
      0.1,
    );
    // At the cap the Extra Life is worthless: the secure-life hard primary
    // releases and, with no other objective, the bot idles (reposition)
    // rather than diverting to an at-cap pickup (storey two-layer gate).
    expect(brain.committedGoalId).not.toBe(COMPETENT_GOAL_IDS.secureLife);
    expect(lifeGoal().isValid!(viewOf(makeSnapshot({
      player: PLAYER,
      lives: 5,
      livesCap: 5,
      drops: [drop(280, 270, 'extra_life')],
    })))).toBe(false);
  });
});

/**
 * Boss focus band (AH-0MVBMESIE003YQ68 · AC2).
 *
 * **TEST-FIRST.** Authored red under Vitest's `it.fails` (the repo's
 * red-before/green-after convention — see `src/core/levelScaling.test.ts`),
 * then flipped to `it` by the implementation items (AH-0MVRMYU3G001YPLT,
 * AH-0MVRMYZF5008VFV5) once the goal and behaviour landed. A leftover
 * `it.fails` fails the suite, so the flip is deliberate.
 *
 * The boss band sits below secure-life and above collection, its base is read
 * from the competent tunables, and it is only valid while a live boss is
 * inside the enemy seek range.
 */
describe('boss-focus band (AH-0MVBMESIE003YQ68 · AC2)', () => {
  const goals = createCompetentGoals(T);
  const goal = (id: string) => goals.require(id);
  const bossGoal = () => goal('engage-boss');
  /** The band base the competent tunables declare for the boss goal. */
  const BOSS_BASE = (COMPETENT_BOT_TUNABLES as unknown as Record<string, number>)[
    'bossBase'
  ];

  it('registers the engage-boss goal between secure-life and minerals', () => {
    const ids = goals.ids();
    expect(ids).toContain('engage-boss');
    // Registration order is the deterministic tie-break, so a boss band
    // below secure-life and above collection is structural.
    expect(ids.indexOf('engage-boss')).toBeGreaterThan(
      ids.indexOf(COMPETENT_GOAL_IDS.secureLife),
    );
    expect(ids.indexOf('engage-boss')).toBeLessThan(
      ids.indexOf(COMPETENT_GOAL_IDS.collectMineral),
    );
  });

  it('sources its band base from the competent tunables', () => {
    expect(typeof BOSS_BASE).toBe('number');
    // The base is read from the tunables, never hard-coded: raising it raises
    // the same goal's utility by exactly the same amount on the same view (the
    // wrapped-distance proximity term is identical for both instances).
    const custom = 5.25;
    const view = viewOf(
      makeSnapshot({
        player: PLAYER,
        boss: boss(680, 270),
      }),
    );
    const customGoals = createCompetentGoals({
      ...T,
      bossBase: custom,
    } as CompetentBotTunables);
    const defaultUtility = goal('engage-boss').utility(view);
    const customUtility = customGoals.require('engage-boss').utility(view);
    expect(customUtility - defaultUtility).toBeCloseTo(
      custom - (BOSS_BASE as number),
      6,
    );
  });

  it('outranks the maximum mineral and power-up scores but stays below secure-life', () => {
    const view = viewOf(
      makeSnapshot({
        player: PLAYER,
        lives: 3,
        livesCap: 5,
        // A live boss inside the enemy seek range...
        boss: boss(680, 270),
        // ...with point-blank collection targets, i.e. each collection band
        // scoring at (or near) its own maximum.
        minerals: [mineral(482, 270)],
        drops: [drop(478, 270, 'smart_bomb'), drop(482, 270, 'extra_life')],
      }),
    );
    const bossScore = bossGoal().utility(view);
    expect(bossScore).toBeGreaterThan(
      goal(COMPETENT_GOAL_IDS.collectMineral).utility(view),
    );
    expect(bossScore).toBeGreaterThan(
      goal(COMPETENT_GOAL_IDS.collectPowerUp).utility(view),
    );
    expect(bossScore).toBeLessThan(
      goal(COMPETENT_GOAL_IDS.secureLife).utility(view),
    );
  });

  it('is valid while a live boss is inside the enemy seek range', () => {
    const view = viewOf(
      makeSnapshot({
        player: PLAYER,
        boss: boss(PLAYER.x + T.enemySeekRange - 100, PLAYER.y),
      }),
    );
    expect(bossGoal().isValid!(view)).toBe(true);
    expect(bossGoal().isAchieved!(view)).toBe(false);
    expect(bossGoal().utility(view)).toBeGreaterThan(0);
  });

  it('is invalid and achieved once the boss dies', () => {
    const view = viewOf(
      makeSnapshot({ player: PLAYER, boss: boss(680, 270, 2, false) }),
    );
    expect(bossGoal().isValid!(view)).toBe(false);
    expect(bossGoal().isAchieved!(view)).toBe(true);
  });

  it('is invalid and achieved when no boss is present', () => {
    const view = viewOf(makeSnapshot({ player: PLAYER, boss: null }));
    expect(bossGoal().isValid!(view)).toBe(false);
    expect(bossGoal().isAchieved!(view)).toBe(true);
  });

  it('is invalid and achieved once the boss leaves the enemy seek range', () => {
    // The default seek range (800) exceeds the maximum torus separation, so
    // narrow it for this lifecycle test: a boss 200 px away on the torus is
    // outside a 100 px seek range.
    const narrow = createCompetentGoals({
      ...T,
      enemySeekRange: 100,
    } as CompetentBotTunables);
    const view = viewOf(
      makeSnapshot({
        player: PLAYER,
        boss: boss(PLAYER.x + 200, PLAYER.y),
      }),
    );
    expect(narrow.require('engage-boss').isValid!(view)).toBe(false);
    expect(narrow.require('engage-boss').isAchieved!(view)).toBe(true);
  });
});

describe('goal lifecycle', () => {
  const goals = createCompetentGoals(T);
  const goal = (id: string) => goals.require(id);

  it('marks collection goals achieved once no collectable remains', () => {
    const withMineral = viewOf(
      makeSnapshot({ player: PLAYER, minerals: [mineral(680, 270)] }),
    );
    expect(goal(COMPETENT_GOAL_IDS.collectMineral).isAchieved!(withMineral)).toBe(
      false,
    );
    const without = viewOf(makeSnapshot({ player: PLAYER }));
    expect(goal(COMPETENT_GOAL_IDS.collectMineral).isAchieved!(without)).toBe(
      true,
    );
  });

  it('invalidates engagement goals with no target', () => {
    const view = viewOf(makeSnapshot({ player: PLAYER }));
    expect(goal(COMPETENT_GOAL_IDS.engageEnemy).isValid!(view)).toBe(false);
    expect(goal(COMPETENT_GOAL_IDS.engageAsteroid).isValid!(view)).toBe(false);
  });
});

describe('committed selection (AC1/AC7)', () => {
  it('holds the combat primary when only a lone gold mineral and an ordinary power-up are present', () => {
    const brain = createCompetentBotBrain({ fallback: null });
    brain.decide(
      makeSnapshot({
        player: PLAYER,
        // A single gold mineral (value 1) and an ordinary power-up: neither
        // clears the diversion threshold, so presence alone does not pull the
        // bot off its wave-clear primary (AC3).
        minerals: EQUAL_DISTANCE_TARGETS.minerals,
        drops: EQUAL_DISTANCE_TARGETS.drops,
        enemies: [enemy(480, 70, 'scout'), enemy(200, 90, 'scout'), enemy(760, 110, 'scout')],
      }),
      0.1,
    );
    expect(brain.committedGoalId).toBe(COMPETENT_GOAL_IDS.engageEnemy);
  });

  it('diverts to a red deposit because its payoff clears the threshold (AC4)', () => {
    const brain = createCompetentBotBrain({ fallback: null });
    brain.decide(
      makeSnapshot({
        player: PLAYER,
        minerals: [mineral(680, 270, 10)],
        enemies: [enemy(480, 70, 'scout'), enemy(200, 90, 'scout'), enemy(760, 110, 'scout')],
      }),
      0.1,
    );
    expect(brain.committedGoalId).toBe(COMPETENT_GOAL_IDS.collectMineral);
  });

  it('falls through the goals as targets disappear', () => {
    const primary = createCompetentBotBrain({ fallback: null });
    primary.decide(
      makeSnapshot({
        player: PLAYER,
        drops: EQUAL_DISTANCE_TARGETS.drops,
        enemies: [enemy(480, 70, 'scout'), enemy(200, 90, 'scout'), enemy(760, 110, 'scout')],
      }),
      0.1,
    );
    expect(primary.committedGoalId).toBe(COMPETENT_GOAL_IDS.engageEnemy);

    // A collision-path asteroid (inside the danger margin) is a legitimate
    // secondary diversion (AC2).
    const onlyAsteroid = createCompetentBotBrain({ fallback: null });
    onlyAsteroid.decide(
      makeSnapshot({ player: PLAYER, enemies: [enemy(480, 320, 'asteroid')] }),
      0.1,
    );
    expect(onlyAsteroid.committedGoalId).toBe(
      COMPETENT_GOAL_IDS.engageAsteroid,
    );

    const empty = createCompetentBotBrain({ fallback: null });
    empty.decide(makeSnapshot({ player: PLAYER }), 0.1);
    expect(empty.committedGoalId).toBe(COMPETENT_GOAL_IDS.reposition);
  });

  it('returns to the primary when a diversion is achieved and releases it', () => {
    const brain = createCompetentBotBrain({ fallback: null });
    brain.decide(
      makeSnapshot({
        player: PLAYER,
        minerals: [mineral(680, 270, 10)],
        enemies: [enemy(480, 70, 'scout'), enemy(200, 90, 'scout'), enemy(760, 110, 'scout')],
      }),
      0.5,
    );
    expect(brain.committedGoalId).toBe(COMPETENT_GOAL_IDS.collectMineral);

    // The red deposit is gone (collected): the bot returns to its suspended
    // primary objective (AC2).
    brain.decide(
      makeSnapshot({ player: PLAYER, enemies: [enemy(480, 70, 'scout'), enemy(200, 90, 'scout'), enemy(760, 110, 'scout')] }),
      0.1,
    );
    expect(brain.committedGoalId).toBe(COMPETENT_GOAL_IDS.engageEnemy);
  });
});

describe('wrapped nearest-selection (AH-0MVT2W10L003VV1U)', () => {
  const wrap = botWrapWorld(T);

  it('chooses the wrapped-nearest mineral on the x axis', () => {
    const player = { x: 100, y: 270 };
    // A is 800 px away on the raw line but 160 px away across the left seam;
    // B is 300 px away on the raw line. Raw ordering would pick B.
    const a = mineral(900, 270);
    const b = mineral(400, 270);

    const nearest = nearestTarget([a, b], player, wrap);
    expect(nearest!.point).toBe(a);
    expect(nearest!.distance).toBeCloseTo(160, 6);

    const weighted = bestWeightedTarget(
      [
        { x: a.x, y: a.y, contentId: a.type },
        { x: b.x, y: b.y, contentId: b.type },
      ],
      player,
      () => 1,
      wrap,
    );
    expect(weighted!.point.x).toBe(a.x);
    expect(weighted!.point.y).toBe(a.y);
    expect(weighted!.distance).toBeCloseTo(160, 6);
  });

  it('chooses the wrapped-nearest mineral on the y axis', () => {
    const player = { x: 480, y: 70 };
    // A is 460 px away on the raw line but 80 px away across the bottom seam;
    // B is 130 px away on the raw line.
    const a = mineral(480, 530);
    const b = mineral(480, 200);
    const nearest = nearestTarget([a, b], player, wrap);
    expect(nearest!.point).toBe(a);
    expect(nearest!.distance).toBeCloseTo(80, 6);
  });

  it('keeps today’s choice when the raw and wrapped orderings agree', () => {
    const player = { x: 480, y: 270 };
    const near = mineral(600, 270); // 120 px right
    const far = mineral(700, 270); // 220 px right
    const nearest = nearestTarget([near, far], player, wrap);
    expect(nearest!.point).toBe(near);
    expect(nearest!.distance).toBeCloseTo(120, 6);
  });
});

/**
 * Two-layer primary/secondary objective model
 * (AH-0MWJ1680Z001QYV2 · AC1–AC4, AC7).
 *
 * The primary is the sticky standing objective (combat, life, boss, survival,
 * reposition); collection is opportunistic and only interrupts when its
 * diversion payoff clears the threshold and the primary is not urgent.
 */
describe('two-layer primary/secondary model (AH-0MWJ1680Z001QYV2)', () => {
  const enemyPrimary = (extra: Parameters<typeof makeSnapshot>[0]) =>
    makeSnapshot({ player: PLAYER, enemies: [enemy(480, 70, 'scout'), enemy(200, 90, 'scout'), enemy(760, 110, 'scout')], ...extra });

  it('a lone gold mineral does not divert; a clustered group does (AC3)', () => {
    const lone = createCompetentBotBrain({ fallback: null });
    lone.decide(enemyPrimary({ minerals: [mineral(680, 270)] }), 0.1);
    expect(lone.committedGoalId).toBe(COMPETENT_GOAL_IDS.engageEnemy);

    // Ten gold dots clustered within the cluster radius reach the payoff
    // threshold and earn a diversion.
    const cluster = Array.from({ length: 10 }, (_, i) =>
      mineral(660 + i * 4, 270),
    );
    const grouped = createCompetentBotBrain({ fallback: null });
    grouped.decide(enemyPrimary({ minerals: cluster }), 0.1);
    expect(grouped.committedGoalId).toBe(COMPETENT_GOAL_IDS.collectMineral);
  });

  it('an ordinary power-up does not divert; a strong one does (AC3)', () => {
    const ordinary = createCompetentBotBrain({ fallback: null });
    ordinary.decide(enemyPrimary({ drops: [drop(280, 270, 'spread')] }), 0.1);
    expect(ordinary.committedGoalId).toBe(COMPETENT_GOAL_IDS.engageEnemy);

    const strong = createCompetentBotBrain({ fallback: null });
    strong.decide(enemyPrimary({ drops: [drop(280, 270, 'smart_bomb')] }), 0.1);
    expect(strong.committedGoalId).toBe(COMPETENT_GOAL_IDS.collectPowerUp);
  });

  it('wave-pressure focus: late in a timed wave the bot stops diverting (AC2/AC3)', () => {
    const red = [mineral(680, 270, 10)];
    const early = createCompetentBotBrain({ fallback: null });
    early.decide(
      enemyPrimary({
        minerals: red,
        wave: { active: true, timeRemaining: 100, timeLimit: 100 },
      }),
      0.1,
    );
    expect(early.committedGoalId).toBe(COMPETENT_GOAL_IDS.collectMineral);

    const late = createCompetentBotBrain({ fallback: null });
    late.decide(
      enemyPrimary({
        minerals: red,
        wave: { active: true, timeRemaining: 5, timeLimit: 100 },
      }),
      0.1,
    );
    expect(late.committedGoalId).toBe(COMPETENT_GOAL_IDS.engageEnemy);
  });

  it('prefers a red deposit over a closer gold dot within the mineral band (AC4)', () => {
    const goals = createCompetentGoals(T);
    const mineralGoal = goals.require(COMPETENT_GOAL_IDS.collectMineral);
    const redFar = viewOf(
      makeSnapshot({ player: PLAYER, minerals: [mineral(880, 270, 10)] }),
    );
    const goldNear = viewOf(
      makeSnapshot({ player: PLAYER, minerals: [mineral(530, 270)] }),
    );
    expect(mineralGoal.utility(redFar)).toBeGreaterThan(
      mineralGoal.utility(goldNear),
    );
  });

  it('is deterministic: the same snapshot sequence yields the same decisions (AC7)', () => {
    const seq = [
      enemyPrimary({ minerals: [mineral(680, 270)] }),
      enemyPrimary({ minerals: [mineral(680, 270, 10)] }),
      enemyPrimary({ minerals: [mineral(680, 270, 10)] }),
      makeSnapshot({ player: PLAYER }),
    ];
    const run = () => {
      const brain = createCompetentBotBrain({ fallback: null });
      return seq.map((snapshot) => {
        brain.decide(snapshot, 0.2);
        return brain.committedGoalId;
      });
    };
    expect(run()).toEqual(run());
  });
});

// ── Overshoot is accepted (AH-0MWJ1680Z001QYV2 audit rejection) ─────

describe('overshoot filter (AH-0MWJ1680Z001QYV2 audit rejection)', () => {
  const moving = { x: 480, y: 270, vx: 150, vy: 0 };

  it('treats a target behind the velocity vector inside the margin as passed', () => {
    expect(isOvershot(moving, { x: 450, y: 270 }, 60)).toBe(true);
  });

  it('does not treat a target still ahead as passed', () => {
    expect(isOvershot(moving, { x: 510, y: 270 }, 60)).toBe(false);
  });

  it('does not treat a target beyond the margin as passed, even behind', () => {
    expect(isOvershot(moving, { x: 300, y: 270 }, 60)).toBe(false);
  });

  it('does not treat a target as passed when the ship is not moving away from it', () => {
    expect(
      isOvershot({ x: 480, y: 270, vx: 0, vy: 0 }, { x: 450, y: 270 }, 60),
    ).toBe(false);
  });

  it('measures the delta on the torus when a world is supplied', () => {
    // Ship near the left edge moving left; the target is just across the left
    // seam (so it is *ahead*, not behind) even though its raw x is far right.
    const world = botWrapWorld(T);
    expect(
      isOvershot({ x: 20, y: 270, vx: -150, vy: 0 }, { x: 940, y: 270 }, 60, world),
    ).toBe(false);
    expect(
      isOvershot({ x: 20, y: 270, vx: 150, vy: 0 }, { x: 940, y: 270 }, 60, world),
    ).toBe(true);
  });

  it('drops a passed mineral from the collection goal so it does not keep the goal alive', () => {
    const goals = createCompetentGoals(
      resolveCompetentTunables({ collectOvershootMargin: 60 }),
    );
    const mineralGoal = goals.require(COMPETENT_GOAL_IDS.collectMineral);
    const passed = viewOf(
      makeSnapshot({
        player: { x: 480, y: 270, vx: 150, vy: 0 },
        minerals: [mineral(450, 270)],
      }),
    );
    expect(mineralGoal.isValid!(passed)).toBe(false);
    expect(mineralGoal.isAchieved!(passed)).toBe(true);

    // The shipped default (margin 0 = off) keeps chasing a passed pickup.
    const chase = createCompetentGoals(T).require(
      COMPETENT_GOAL_IDS.collectMineral,
    );
    expect(T.collectOvershootMargin).toBe(0);
    expect(chase.isValid!(passed)).toBe(true);
  });

  it('filters the passed targets and keeps the rest', () => {
    const targets = [{ x: 450, y: 270 }, { x: 700, y: 270 }];
    expect(withoutOvershot(targets, moving, 60)).toEqual([
      { x: 700, y: 270 },
    ]);
  });
});

/**
 * Collection — opportunistic forward sweep mechanism (AH-0MWLCGXGW004KA3J).
 *
 * A lower mineral diversion threshold (0.5 -> 0.35) lets a small forward
 * cluster earn a diversion and be swept on the way through, while a lone gold
 * dot still does not pull the bot off its combat course. This pins the
 * mechanism as a tunable property: the route-through re-tune that would have
 * shipped the 0.35 default was de-scoped (producer ruling Q1 = (a) on
 * AH-0MWLCGXGW004KA3J — income is already met via the supply side, so there is
 * no collection shortfall to correct), so the shipped default stays 0.5.
 */
describe('collection — opportunistic mineral sweep mechanism (AH-0MWLCGXGW004KA3J)', () => {
  // Three enemies, no incoming fire: the primary is combat but not urgent, so
  // the diversion gate (payoff vs threshold) is what decides collection.
  const enemyPrimary = (extra: Parameters<typeof makeSnapshot>[0]) =>
    makeSnapshot({
      player: PLAYER,
      enemies: [enemy(480, 70, 'scout'), enemy(200, 90, 'scout'), enemy(760, 110, 'scout')],
      ...extra,
    });

  // Four gold dots spaced 12 px apart sit inside `mineralClusterRadius` (120):
  // summed value 4 / depositValue 10 = payoff 0.4, between the shipped 0.5
  // threshold and the 0.35 the mechanism test exercises.
  const smallCluster = [660, 672, 684, 696].map((x) => mineral(x, 270));

  it('still does not divert for a lone gold dot (no over-collection under fire)', () => {
    const brain = createCompetentBotBrain({ fallback: null });
    brain.decide(enemyPrimary({ minerals: [mineral(680, 270)] }), 0.1);
    expect(brain.committedGoalId).toBe(COMPETENT_GOAL_IDS.engageEnemy);
  });

  it('diverts to a small forward cluster when the threshold is 0.35 (mechanism)', () => {
    const brain = createCompetentBotBrain({
      fallback: null,
      tunables: resolveCompetentTunables({ diversionThreshold: 0.35 }),
    });
    brain.decide(enemyPrimary({ minerals: smallCluster }), 0.1);
    expect(brain.committedGoalId).toBe(COMPETENT_GOAL_IDS.collectMineral);
  });
});

// ── Boss break-off whitelist (AH-0MX2HTNV3004IKEV · AC4) ────────────

describe('boss break-off whitelist (AH-0MX2HTNV3004IKEV AC4)', () => {
  const goals = createCompetentGoals(T);
  const goal = (id: string) => goals.require(id);

  const strongWeapon = (x: number, y: number) => ({
    ...drop(x, y, 'spread'),
    bossMatchup: 'strong' as const,
  });
  const ordinaryDrop = (x: number, y: number) =>
    ({ ...drop(x, y, 'shield'), bossMatchup: 'neutral' as const });

  it('flags the boss primary as permitting the break-off, and no other hard primary', () => {
    expect(goal(COMPETENT_GOAL_IDS.engageBoss).permitsBossBreakOff).toBe(true);
    expect(goal(COMPETENT_GOAL_IDS.secureLife).permitsBossBreakOff).toBeFalsy();
    expect(goal(COMPETENT_GOAL_IDS.survive).permitsBossBreakOff).toBeFalsy();
  });

  it('flags the power-up secondary as the break-off only when a boss-strong weapon is on screen', () => {
    const powerUp = goal(COMPETENT_GOAL_IDS.collectPowerUp);
    const withStrong = viewOf(
      makeSnapshot({
        player: PLAYER,
        boss: boss(680, 270),
        drops: [strongWeapon(500, 270)],
      }),
    );
    expect(powerUp.isBossBreakOff!(withStrong)).toBe(true);
    // Pinned to the maximum payoff so the diversion clears any threshold.
    expect(powerUp.diversionPayoff!(withStrong)).toBe(1);

    const withOrdinary = viewOf(
      makeSnapshot({
        player: PLAYER,
        boss: boss(680, 270),
        drops: [ordinaryDrop(500, 270)],
      }),
    );
    expect(powerUp.isBossBreakOff!(withOrdinary)).toBe(false);
  });

  it('never flags a break-off when there is no live boss', () => {
    const view = viewOf(
      makeSnapshot({
        player: PLAYER,
        boss: null,
        drops: [strongWeapon(500, 270)],
      }),
    );
    expect(goal(COMPETENT_GOAL_IDS.collectPowerUp).isBossBreakOff!(view)).toBe(
      false,
    );
  });
});

/**
 * Opportunistic proximity-aware diversion payoff
 * (AH-0MWXMI93200916Z7 · AC2/AC3).
 *
 * The payoff blends content worth with how cheap the pickup is to take
 * (wrapped distance), so a nearby ordinary pickup can earn a diversion while
 * the same pickup far away cannot. A mid-threat screen (three enemies, no
 * timed wave) has `diversionOpportunity` = 0, so these cases isolate the
 * proximity term. A red deposit still out-earns a nearby gold dot, torus seams
 * measure as near, and a pickup behind the ship earns no proximity bonus.
 */
describe('opportunistic proximity payoff (AH-0MWXMI93200916Z7)', () => {
  /** Three enemies, no timed wave: the opportunistic relaxation is 0. */
  const midScreen = (extra: Parameters<typeof makeSnapshot>[0] = {}) =>
    makeSnapshot({
      player: PLAYER,
      enemies: [enemy(480, 70, 'scout'), enemy(200, 90, 'scout'), enemy(760, 110, 'scout')],
      ...extra,
    });

  /** One enemy: a thin screen, so `diversionOpportunity` relaxes the payoff. */
  const thinScreen = (extra: Parameters<typeof makeSnapshot>[0] = {}) =>
    makeSnapshot({
      player: PLAYER,
      enemies: [enemy(480, 70, 'scout')],
      ...extra,
    });

  const dropPayoff = (view: ReturnType<typeof viewOf>, x: number, y: number) =>
    opportunisticDiversionPayoff(view, T, { x, y }, 0);

  const mineralPayoff = (view: ReturnType<typeof viewOf>) =>
    mineralDiversionPayoff(view, T);

  it('lets a nearby ordinary power-up clear the threshold and a far one not', () => {
    const near = dropPayoff(viewOf(midScreen()), 540, 270); // 60 px
    const mid = dropPayoff(viewOf(midScreen()), 600, 270); // 120 px
    const far = dropPayoff(viewOf(midScreen()), 880, 270); // 400 px

    expect(near).toBeGreaterThanOrEqual(T.diversionThreshold);
    expect(far).toBeLessThan(T.diversionThreshold);
    expect(near).toBeGreaterThan(mid);
    expect(mid).toBeGreaterThan(far);
  });

  it('is independent of content value: proximity alone can divert an ordinary drop', () => {
    // Worth 0 is the ordinary power-up: any payoff comes from proximity.
    const view = viewOf(midScreen());
    expect(dropPayoff(view, 540, 270)).toBeGreaterThan(0);
    expect(dropPayoff(view, 540, 270)).toBeGreaterThan(
      dropPayoff(view, 880, 270),
    );
  });

  it('makes a nearby lone gold dot divert and a far one not', () => {
    const near = viewOf(midScreen({ minerals: [mineral(540, 270)] })); // 60 px
    const far = viewOf(midScreen({ minerals: [mineral(880, 270)] })); // 400 px
    expect(mineralPayoff(near)).toBeGreaterThanOrEqual(
      T.diversionThreshold,
    );
    expect(mineralPayoff(far)).toBeLessThan(T.diversionThreshold);
  });

  it('is monotone near-to-far for a lone gold dot on a thin screen', () => {
    const near = viewOf(thinScreen({ minerals: [mineral(540, 270)] }));
    const mid = viewOf(thinScreen({ minerals: [mineral(620, 270)] }));
    const far = viewOf(thinScreen({ minerals: [mineral(880, 270)] }));
    expect(mineralPayoff(near)).toBeGreaterThan(
      mineralPayoff(mid),
    );
    expect(mineralPayoff(mid)).toBeGreaterThan(
      mineralPayoff(far),
    );
  });

  it('keeps a red deposit ahead of a nearby gold dot', () => {
    const redFar = viewOf(midScreen({ minerals: [mineral(880, 270, 10)] }));
    const goldNear = viewOf(midScreen({ minerals: [mineral(540, 270)] }));
    expect(mineralPayoff(redFar)).toBeGreaterThan(
      mineralPayoff(goldNear),
    );
  });

  it('measures a pickup across a torus seam as near, not far', () => {
    const seamPlayer = { x: 20, y: 270, vx: 0, vy: 0 };
    const seam = viewOf(
      makeSnapshot({
        player: seamPlayer,
        enemies: [enemy(480, 70, 'scout'), enemy(200, 90, 'scout'), enemy(760, 110, 'scout')],
        minerals: [mineral(940, 270)],
      }),
    );
    const sameSide = viewOf(
      makeSnapshot({
        player: seamPlayer,
        enemies: [enemy(480, 70, 'scout'), enemy(200, 90, 'scout'), enemy(760, 110, 'scout')],
        minerals: [mineral(60, 270)],
      }),
    );
    // Both are 40 px away on the wrapped route.
    expect(mineralPayoff(seam)).toBeCloseTo(
      mineralPayoff(sameSide),
      9,
    );
    expect(mineralPayoff(seam)).toBeGreaterThanOrEqual(
      T.diversionThreshold,
    );
  });

  it('does not reward a U-turn: a pickup behind the ship earns no proximity bonus', () => {
    const moving = { x: 480, y: 270, vx: 150, vy: 0 };
    const ahead = viewOf(
      midScreen({ player: moving, drops: [drop(540, 270, 'spread')] }),
    );
    const behind = viewOf(
      midScreen({ player: moving, drops: [drop(420, 270, 'spread')] }),
    );
    expect(dropPayoff(ahead, 540, 270)).toBeGreaterThanOrEqual(
      T.diversionThreshold,
    );
    expect(dropPayoff(behind, 420, 270)).toBe(0);
    expect(dropPayoff(ahead, 540, 270)).toBeGreaterThan(
      dropPayoff(behind, 420, 270),
    );
  });

  it('honours the U-turn knob as a kill switch for the heading guard', () => {
    const unguarded = resolveCompetentTunables({
      opportunisticUTurnFactor: 1,
    });
    const moving = { x: 480, y: 270, vx: 150, vy: 0 };
    const view = viewOf(
      midScreen({ player: moving, drops: [drop(420, 270, 'spread')] }),
    );
    expect(
      opportunisticDiversionPayoff(view, unguarded, { x: 420, y: 270 }, 0),
    ).toBeGreaterThan(0);
  });

  it('reproduces the pre-change content-only payoff when the proximity weight is 0', () => {
    const legacy = resolveCompetentTunables({ opportunisticProximityWeight: 0 });
    const view = viewOf(midScreen());
    // An ordinary drop has no content worth, so the proximity kill switch
    // leaves it at 0.
    expect(
      opportunisticDiversionPayoff(view, legacy, { x: 540, y: 270 }, 0),
    ).toBe(0);
  });

  it('is deterministic: the same view always yields the same payoff', () => {
    const view = viewOf(midScreen({ minerals: [mineral(540, 270)] }));
    expect(mineralDiversionPayoff(view, T)).toBe(mineralDiversionPayoff(view, T));
  });
});

/**
 * Two-layer gating under screen strength
 * (AH-0MWXMI93200916Z7 · AC3).
 *
 * A nearby ordinary drop diverts on a thin screen but not on a threat-heavy
 * one, and never while a hard primary (here the boss) is valid. The shipped
 * `COMPETENT_BOT_CONTENT` threat weights drive the `threatPressure` signal, so
 * the strong screen is built from real archetypes.
 */
describe('two-layer gating under screen strength (AH-0MWXMI93200916Z7)', () => {
  const nearDrop = drop(540, 270, 'spread'); // 60 px from the player

  it('diverts to a nearby ordinary drop on a thin screen', () => {
    const brain = createCompetentBotBrain({ fallback: null });
    brain.decide(
      makeSnapshot({
        player: PLAYER,
        enemies: [enemy(480, 70, 'scout')],
        drops: [nearDrop],
      }),
      0.1,
    );
    expect(brain.committedGoalId).toBe(COMPETENT_GOAL_IDS.collectPowerUp);
  });

  it('holds the strong screen instead of diverting to the same drop', () => {
    const brain = createCompetentBotBrain({ fallback: null });
    brain.decide(
      makeSnapshot({
        player: PLAYER,
        // Four tanks weigh 5.6 / threatPressureEnemyCount 4 -> saturated.
        enemies: [
          enemy(480, 70, 'tank'),
          enemy(200, 90, 'tank'),
          enemy(760, 110, 'tank'),
          enemy(300, 400, 'tank'),
        ],
        drops: [nearDrop],
      }),
      0.1,
    );
    expect(brain.committedGoalId).toBe(COMPETENT_GOAL_IDS.engageEnemy);
  });

  it('never diverts while the boss hard primary is valid', () => {
    const brain = createCompetentBotBrain({ fallback: null });
    brain.decide(
      makeSnapshot({
        player: PLAYER,
        boss: boss(680, 270),
        enemies: [enemy(480, 70, 'scout')],
        drops: [nearDrop],
      }),
      0.1,
    );
    expect(brain.committedGoalId).toBe(COMPETENT_GOAL_IDS.engageBoss);
  });

  it('uses the shipped content threat weights, not literals', () => {
    // The strong screen's threat weights resolve from COMPETENT_BOT_CONTENT.
    expect(COMPETENT_BOT_CONTENT.resolveEnemy('tank').threat).toBeGreaterThan(
      COMPETENT_BOT_CONTENT.resolveEnemy('scout').threat,
    );
  });

  it('is deterministic: the same seeded screen yields the same decision', () => {
    const screen = () =>
      makeSnapshot({
        player: PLAYER,
        enemies: [
          enemy(480, 70, 'tank'),
          enemy(200, 90, 'diver'),
          enemy(760, 110, 'tank'),
        ],
        drops: [nearDrop],
      });
    const run = () => {
      const brain = createCompetentBotBrain({ fallback: null });
      return [screen(), screen()].map((snapshot) => {
        brain.decide(snapshot, 0.2);
        return brain.committedGoalId;
      });
    };
    expect(run()).toEqual(run());
  });
});

describe('lifecycle posture precedence (AH-0MX8U1UHA008Y0OQ)', () => {
  const patrolTunables = resolveCompetentTunables({
    lifecyclePatrolEnabled: true,
  });
  const goals = createCompetentGoals(patrolTunables);
  const patrol = () => goals.require(COMPETENT_GOAL_IDS.patrol);
  const drift = () => goals.require(COMPETENT_GOAL_IDS.reposition);
  /** The stopped wave clock of the inter-wave gap. */
  const GAP_WAVE = { active: false, timeRemaining: 0, timeLimit: 30 } as const;
  /** The spawn window: the clock runs while the enemies are still growing. */
  const SPAWN_WAVE = {
    active: true,
    timeRemaining: 25,
    timeLimit: 30,
    spawning: true,
  } as const;
  /** An ordinary running wave (not a lifecycle gap). */
  const RUNNING_WAVE = { active: true, timeRemaining: 20, timeLimit: 30 } as const;

  it('sweeps leftovers first: any actionable target outranks both fallbacks', () => {
    // A leftover mineral during the inter-wave gap: the collection goal owns
    // the tick, so neither fallback is valid (precedence step 1).
    const view = viewOf(
      makeSnapshot({ player: PLAYER, wave: GAP_WAVE, minerals: [mineral(700, 270)] }),
    );
    expect(resolveLifecyclePosture(view, patrolTunables)).toBe('sweep');
    expect(patrol().isValid!(view)).toBe(false);
    expect(drift().isValid!(view)).toBe(false);
    expect(
      goals.require(COMPETENT_GOAL_IDS.collectMineral).isValid!(view),
    ).toBe(true);
    // A leftover power-up and a live enemy do the same.
    for (const field of [
      { drops: [drop(700, 270)] },
      { enemies: [enemy(700, 270, 'scout')] },
      { enemies: [enemy(700, 270, 'asteroid')] },
    ]) {
      const other = viewOf(makeSnapshot({ player: PLAYER, wave: GAP_WAVE, ...field }));
      expect(resolveLifecyclePosture(other, patrolTunables)).toBe('sweep');
      expect(patrol().isValid!(other)).toBe(false);
      expect(drift().isValid!(other)).toBe(false);
    }
  });

  it('patrols toward the next spawn region on an empty screen in a lifecycle gap', () => {
    for (const wave of [GAP_WAVE, SPAWN_WAVE]) {
      const view = viewOf(makeSnapshot({ player: PLAYER, wave }));
      expect(resolveLifecyclePosture(view, patrolTunables)).toBe('patrol');
      expect(patrol().isValid!(view)).toBe(true);
      expect(patrol().isAchieved!(view)).toBe(false);
      // The two fallbacks are mutually exclusive, so the precedence is
      // structural rather than a tie-break accident.
      expect(drift().isValid!(view)).toBe(false);
      expect(drift().isAchieved!(view)).toBe(true);
    }
  });

  it('falls back to the centre drift when there is no lifecycle signal', () => {
    // No wave reported (the headless skirmish) and an ordinary running wave
    // both keep the pre-change drift posture.
    for (const wave of [null, RUNNING_WAVE]) {
      const view = viewOf(makeSnapshot({ player: PLAYER, wave }));
      expect(resolveLifecyclePosture(view, patrolTunables)).toBe('drift');
      expect(drift().isValid!(view)).toBe(true);
      expect(patrol().isValid!(view)).toBe(false);
    }
  });

  it('keeps the compiled default off, so every pre-change posture is unchanged', () => {
    // `lifecyclePatrolEnabled` ships off (the kill switch): a gap collapses to
    // the pre-change centre drift, which is what every pre-change measurement
    // flies.
    const shipped = createCompetentGoals(T);
    const view = viewOf(makeSnapshot({ player: PLAYER, wave: GAP_WAVE }));
    expect(T.lifecyclePatrolEnabled).toBe(false);
    expect(resolveLifecyclePosture(view, T)).toBe('drift');
    expect(
      shipped.require(COMPETENT_GOAL_IDS.patrol).isValid!(view),
    ).toBe(false);
    expect(
      shipped.require(COMPETENT_GOAL_IDS.reposition).isValid!(view),
    ).toBe(true);
  });

  it('is an idle-band goal: it never outranks an objective and releases at once', () => {
    // Both fallbacks sit on the shared repositionBase band and are flagged
    // idle, so the commitment never soaks them.
    expect(patrol().utility(viewOf(makeSnapshot({ player: PLAYER, wave: GAP_WAVE }))))
      .toBe(patrolTunables.repositionBase);
    expect(patrol().idle).toBe(true);
    // A designer who lifts the band cannot make the patrol outrank a target:
    // validity, not utility, gate the never-idle guarantee.
    const raised = createCompetentGoals(
      resolveCompetentTunables({ lifecyclePatrolEnabled: true, repositionBase: 99 }),
    );
    const withMineral = viewOf(
      makeSnapshot({ player: PLAYER, wave: GAP_WAVE, minerals: [mineral(700, 270)] }),
    );
    expect(raised.require(COMPETENT_GOAL_IDS.patrol).isValid!(withMineral)).toBe(
      false,
    );
  });

  it('is committed in a gap and released the tick a leftover appears', () => {
    const brain = createCompetentBotBrain({
      fallback: null,
      tunables: { lifecyclePatrolEnabled: true },
    });
    brain.decide(makeSnapshot({ player: PLAYER, wave: GAP_WAVE }), 0.1);
    expect(brain.committedGoalId).toBe(COMPETENT_GOAL_IDS.patrol);
    brain.decide(
      makeSnapshot({
        player: PLAYER,
        wave: GAP_WAVE,
        minerals: [mineral(680, 270)],
      }),
      0.1,
    );
    expect(brain.committedGoalId).toBe(COMPETENT_GOAL_IDS.collectMineral);
    // A running wave with an empty screen is the centre drift again.
    brain.decide(makeSnapshot({ player: PLAYER, wave: RUNNING_WAVE }), 0.1);
    expect(brain.committedGoalId).toBe(COMPETENT_GOAL_IDS.reposition);
  });
});

/**
 * On-route diversion bonus (AH-0MXLSW8A6009B3KE · AC1–AC4/AC7).
 *
 * A pickup between the ship and the enemy it is engaging is cheap to collect
 * because the bot is already flying that way — so the payoff gains an
 * on-route alignment term not limited by `opportunisticRange`. These tests pin
 * the alignment geometry (on-line vs off-line, monotone in lateral offset and
 * along-route coverage, wrap-aware across a seam), the no-U-turn guard, the
 * hard-primary block, and the `onRouteDiversionWeight = 0` kill switch.
 */
describe('on-route diversion bonus (AH-0MXLSW8A6009B3KE)', () => {
  const SHIP = { x: 100, y: 100, vx: 0, vy: 0 };

  /**
   * Three scouts: the route enemy is the nearest at (500, 100) — 400 px east
   * (inside the 480 px half-width, so the route does not wrap). The others
   * are farther so `bestWeightedTarget` picks the route enemy, and three live
   * enemies switch the opportunistic relaxation off
   * (`diversionRelaxEnemyCount = 3`).
   */
  const ROAD_SCREEN = [
    enemy(500, 100, 'scout'),
    enemy(520, 300, 'scout'),
    enemy(560, 100, 'scout'),
  ];
  const screen = (extra: Parameters<typeof makeSnapshot>[0] = {}) =>
    viewOf(makeSnapshot({ player: SHIP, enemies: ROAD_SCREEN, ...extra }));

  /** The shared payoff at a fixed worth for a pickup at (x, y). */
  const payoffAt = (
    view: ReturnType<typeof viewOf>,
    x: number,
    y: number,
    worth = 0.2,
  ) => opportunisticDiversionPayoff(view, T, { x, y }, worth, COMPETENT_BOT_CONTENT);

  it('scores a pickup on the route to the engaged enemy strictly above an off-route one at the same distance', () => {
    // Both points are 300 px from the ship, inside the 400 px route.
    const onRoute = payoffAt(screen(), 400, 100);
    const offRoute = payoffAt(screen(), 359.8, 250); // 30° off the route line

    expect(onRoute).toBeGreaterThan(offRoute);
    // 300 px is beyond opportunisticRange (180), yet the on-route pickup clears
    // the diversion threshold while the off-route one does not (AC2).
    expect(onRoute).toBeGreaterThanOrEqual(T.diversionThreshold);
    expect(offRoute).toBeLessThan(T.diversionThreshold);
  });

  it('gives the mineral payoff the same on-route edge (AC1)', () => {
    const onRoute = mineralDiversionPayoff(
      screen({ minerals: [mineral(400, 100)] }),
      T,
      COMPETENT_BOT_CONTENT,
    );
    const offRoute = mineralDiversionPayoff(
      screen({ minerals: [mineral(359.8, 250)] }),
      T,
      COMPETENT_BOT_CONTENT,
    );
    expect(onRoute).toBeGreaterThan(offRoute);
    expect(onRoute).toBeGreaterThanOrEqual(T.diversionThreshold);
    expect(offRoute).toBeLessThan(T.diversionThreshold);
  });

  it('decreases monotonically as the lateral (cross-track) offset grows', () => {
    const view = screen();
    // Keep the 300 px distance from the ship, sweep 0°/10°/20° off the route.
    const aligned = payoffAt(view, 400, 100); // lateral 0
    const offset10 = payoffAt(view, 395.4, 152.1); // lateral ≈ 52 px
    const offset20 = payoffAt(view, 381.9, 202.6); // lateral ≈ 103 px (outside the corridor)

    expect(aligned).toBeGreaterThan(offset10);
    expect(offset10).toBeGreaterThan(offset20);
  });

  it('increases monotonically with along-route coverage of the ship→enemy segment', () => {
    const view = screen();
    // On-line points at 200/300/380 px along the 400 px route (all beyond
    // opportunisticRange, so the ranking is the on-route term alone).
    const early = payoffAt(view, 300, 100);
    const mid = payoffAt(view, 400, 100);
    const late = payoffAt(view, 480, 100);

    expect(late).toBeGreaterThan(mid);
    expect(mid).toBeGreaterThan(early);
  });

  it('grants the on-route term to a power-up through the shared payoff (AC2)', () => {
    const onRoute = payoffAt(screen(), 400, 100, 0);
    const offRoute = payoffAt(screen(), 359.8, 250, 0);
    expect(onRoute).toBeGreaterThan(offRoute);
  });

  it('is judged on the wrapped path across a torus seam', () => {
    // Seam view: ship x=940 → enemy x=40 eastwards through the seam (60 px),
    // pickup x=0 sits 20 px along that wrapped route.
    const seam = viewOf(
      makeSnapshot({
        player: { x: 940, y: 100, vx: 0, vy: 0 },
        enemies: [
          enemy(40, 100, 'scout'),
          enemy(140, 100, 'scout'),
          enemy(200, 300, 'scout'),
        ],
      }),
    );
    // Plain mirror: ship x=400 → enemy x=460 (60 px), pickup x=420 (20 px).
    const plain = viewOf(
      makeSnapshot({
        player: { x: 400, y: 100, vx: 0, vy: 0 },
        enemies: [
          enemy(460, 100, 'scout'),
          enemy(560, 100, 'scout'),
          enemy(660, 300, 'scout'),
        ],
      }),
    );
    expect(payoffAt(seam, 0, 100)).toBeCloseTo(payoffAt(plain, 420, 100), 9);
    expect(payoffAt(seam, 0, 100)).toBeGreaterThan(0.2);
  });

  it('never rewards a pickup behind the ship heading (no-U-turn guard stands)', () => {
    // The ship is flying west, away from the route enemy to the east, so the
    // on-route pickup is behind its heading.
    const retreating = screen({ player: { x: 100, y: 100, vx: -150, vy: 0 } });
    const behind = payoffAt(retreating, 400, 100);
    // The on-route bonus is killed by the heading guard, leaving the bare
    // worth term (0.2) — no divert.
    expect(behind).toBeCloseTo(0.2, 9);
    expect(behind).toBeLessThan(T.diversionThreshold);

    // Opening the guard knob admits the term again.
    const unguarded = resolveCompetentTunables({ opportunisticUTurnFactor: 1 });
    const admitted = opportunisticDiversionPayoff(
      retreating,
      unguarded,
      { x: 400, y: 100 },
      0.2,
      COMPETENT_BOT_CONTENT,
    );
    expect(admitted).toBeGreaterThan(behind);
  });

  it('reproduces the pre-change payoff when onRouteDiversionWeight is 0 (kill switch)', () => {
    const legacy = resolveCompetentTunables({ onRouteDiversionWeight: 0 });
    const view = screen();
    const onRoute = opportunisticDiversionPayoff(
      view,
      legacy,
      { x: 400, y: 100 },
      0.2,
      COMPETENT_BOT_CONTENT,
    );
    const offRoute = opportunisticDiversionPayoff(
      view,
      legacy,
      { x: 359.8, y: 250 },
      0.2,
      COMPETENT_BOT_CONTENT,
    );
    // Without the on-route term both positions earn only the content worth.
    expect(onRoute).toBe(offRoute);
    expect(onRoute).toBeCloseTo(0.2, 9);

    // A nearby pickup is untouched even with the term on: the blend only adds.
    const nearby = screen();
    expect(
      opportunisticDiversionPayoff(
        nearby,
        T,
        { x: 160, y: 100 },
        0.2,
        COMPETENT_BOT_CONTENT,
      ),
    ).toBe(
      opportunisticDiversionPayoff(
        nearby,
        legacy,
        { x: 160, y: 100 },
        0.2,
        COMPETENT_BOT_CONTENT,
      ),
    );
  });

  it('picks the engaged enemy by threat weighting, not just the nearest (route reference)', () => {
    const view = viewOf(
      makeSnapshot({
        player: SHIP,
        enemies: [enemy(500, 100, 'scout'), enemy(520, 100, 'tank')],
      }),
    );
    // Scout is 400 px away, tank 420 px: the tank's higher threat still wins.
    expect(engagedEnemyTarget(view, T, COMPETENT_BOT_CONTENT)).toEqual({
      x: 520,
      y: 100,
      contentId: 'tank',
    });
    // With no live non-asteroid enemy there is no route reference.
    expect(
      engagedEnemyTarget(
        viewOf(makeSnapshot({ player: SHIP })),
        T,
        COMPETENT_BOT_CONTENT,
      ),
    ).toBeNull();
  });

  it('never diverts to an on-route mineral while a hard primary is valid (AC3)', () => {
    // Boss hard primary with a live on-route mineral 200 px away (the payoff
    // would clear the threshold on a relaxed screen if the block were absent).
    const brain = createCompetentBotBrain({ fallback: null });
    brain.decide(
      makeSnapshot({
        player: SHIP,
        boss: boss(500, 100),
        enemies: [enemy(520, 300, 'scout'), enemy(560, 100, 'scout')],
        minerals: [mineral(300, 100)],
      }),
      0.1,
    );
    expect(brain.committedGoalId).toBe(COMPETENT_GOAL_IDS.engageBoss);
  });

  it('is deterministic: the same view yields the same on-route payoff', () => {
    const view = screen();
    expect(payoffAt(view, 400, 100)).toBe(payoffAt(view, 400, 100));
  });
});

/**
 * Reverse-into-minerals geometry (AH-0MXLSW8A6009B3KE review).
 *
 * While the bot fires at the enemy it is engaging, its fixed-forward guns keep
 * the nose on the aim bearing, so reverse thrust can only move it straight
 * backwards along the enemy line. These tests pin when a mineral behind the
 * ship is a valid slow retreat target: behind the ship, on the retreat strip,
 * within range, and reachable before the enemy leaves weapon reach.
 */
describe('reverse-into-minerals target (AH-0MXLSW8A6009B3KE review)', () => {
  const SHIP = { x: 400, y: 100, vx: 0, vy: 0 };
  const ENEMY = { x: 520, y: 100 };
  const WRAP = botWrapWorld(T);
  /** 120 px from the enemy, plenty of slack at weaponRange 400. */
  const targetAt = (
    minerals: readonly { x: number; y: number }[],
    weaponRange = 400,
    tunables: CompetentBotTunables = T,
    enemyPoint = ENEMY,
  ) =>
    reverseIntoMineralsTarget(
      SHIP,
      enemyPoint,
      120,
      minerals,
      weaponRange,
      tunables,
      botWrapWorld(tunables),
    );

  it('returns the nearest mineral directly behind the ship inside the strip', () => {
    const near = { x: 320, y: 100 };
    const far = { x: 250, y: 100 };
    expect(targetAt([far, near])).toBe(near);
  });

  it('ignores a mineral in front of the ship (between it and the enemy)', () => {
    expect(targetAt([{ x: 460, y: 100 }])).toBeNull();
  });

  it('respects the lateral corridor around the retreat line', () => {
    const corridor = T.reverseIntoMineralsCorridorWidth;
    expect(targetAt([{ x: 300, y: 100 + corridor + 1 }])).toBeNull();
    expect(targetAt([{ x: 300, y: 100 + corridor }])).not.toBeNull();
  });

  it('requires the whole retreat to stay inside weapon range for the enemy', () => {
    // slack = weaponRange - margin - distance = 260 - 60 - 120 = 80 px.
    expect(targetAt([{ x: 300, y: 100 }], 260)).toBeNull(); // 100 px away
    expect(targetAt([{ x: 320, y: 100 }], 260)).not.toBeNull(); // 80 px away
  });

  it('is disabled when the weapon range is unknown or the kill switch is 0 (AC4)', () => {
    expect(targetAt([{ x: 300, y: 100 }], 0)).toBeNull();
    const off = resolveCompetentTunables({ reverseIntoMineralsRange: 0 });
    expect(targetAt([{ x: 300, y: 100 }], 400, off)).toBeNull();
  });

  it('judges the strip across a torus seam by the wrapped route', () => {
    // Ship at width-20, enemy 40 px east across the seam: behind the ship is
    // west (x decreasing), so x=width-50 is 30 px directly behind it.
    const seamShip = { x: WRAP.width - 20, y: 100, vx: 0, vy: 0 };
    const seamEnemy = { x: 20, y: 100 };
    const behind = { x: WRAP.width - 50, y: 100 };
    const ahead = { x: 5, y: 100 };
    const seamTarget = (minerals: readonly { x: number; y: number }[]) =>
      reverseIntoMineralsTarget(
        seamShip,
        seamEnemy,
        40,
        minerals,
        400,
        T,
        WRAP,
      );
    expect(seamTarget([ahead])).toBeNull();
    expect(seamTarget([behind])).toBe(behind);
    // Mirror the same geometry away from the seam: identical result.
    const plain = reverseIntoMineralsTarget(
      { x: 400, y: 100 },
      { x: 440, y: 100 },
      40,
      [{ x: 370, y: 100 }],
      400,
      T,
      WRAP,
    );
    expect(plain).toEqual({ x: 370, y: 100 });
  });
});


/**
 * Thin-screen collection licence (AH-0MY6201HX008YXIR · AC1–AC3).
 *
 * The licence counts live non-boss enemies plus live asteroids together and
 * only grants collection willingness below the tunable threshold **and** while
 * a timed wave still has plenty of time left. Under it the `engage-enemy` hard
 * primary lets `collect-mineral` / `collect-powerup` divert; outside it the
 * pre-change refusal is retained. The compiled default threshold of 0 is the
 * kill switch that reproduces the pre-change behaviour exactly.
 */
describe('thin-screen collection licence (AH-0MY6201HX008YXIR)', () => {
  const FRESH_WAVE = { active: true, timeRemaining: 25, timeLimit: 30 } as const;
  const EXPIRED_WAVE = { active: true, timeRemaining: 1, timeLimit: 30 } as const;
  const SHIP = { x: 480, y: 270, vx: 0, vy: 0 };

  const licenceTunables = (overrides: Partial<CompetentBotTunables> = {}) =>
    resolveCompetentTunables({
      collectionLicenceBodyThreshold: 8,
      collectionLicenceMinPlentyTime: 0.5,
      collectionLicenceRelaxation: 0.4,
      engagementPriorityEnabled: true,
      ...overrides,
    });

  const scouts = (count: number) =>
    Array.from({ length: count }, (_, index) =>
      enemy(300 + index * 20, 120, 'scout'),
    );
  const asteroids = (count: number) =>
    Array.from({ length: count }, (_, index) =>
      enemy(100 + index * 30, 460, 'asteroid'),
    );

  it('counts live non-boss enemies and live asteroids together against the threshold', () => {
    const t = licenceTunables();
    const view = (enemies: ReturnType<typeof enemy>[]) =>
      viewOf(makeSnapshot({ player: SHIP, wave: FRESH_WAVE, enemies }));
    expect(collectionLicenceActive(view([...scouts(1), ...asteroids(6)]), t)).toBe(true);
    expect(collectionLicenceActive(view([...scouts(1), ...asteroids(7)]), t)).toBe(false);
    expect(collectionLicenceActive(view([...scouts(4), ...asteroids(3)]), t)).toBe(true);
    expect(collectionLicenceActive(view([...scouts(4), ...asteroids(4)]), t)).toBe(false);
    // The boss is excluded from the tally (it keeps its own hard primary).
    const withBoss = viewOf(
      makeSnapshot({
        player: SHIP,
        wave: FRESH_WAVE,
        enemies: scouts(7),
        boss: boss(30, 30),
      }),
    );
    expect(collectionLicenceActive(withBoss, t)).toBe(true);
  });

  it('requires a timed wave with plenty of time left (and refuses a continuous horde)', () => {
    const t = licenceTunables();
    const enemies = scouts(1);
    expect(
      collectionLicenceActive(viewOf(makeSnapshot({ player: SHIP, wave: FRESH_WAVE, enemies })), t),
    ).toBe(true);
    expect(
      collectionLicenceActive(viewOf(makeSnapshot({ player: SHIP, wave: EXPIRED_WAVE, enemies })), t),
    ).toBe(false);
    expect(
      collectionLicenceActive(viewOf(makeSnapshot({ player: SHIP, wave: null, enemies })), t),
    ).toBe(false);
    expect(
      collectionLicenceActive(
        viewOf(makeSnapshot({ player: SHIP, wave: { active: false, timeRemaining: 25, timeLimit: 30 }, enemies })),
        t,
      ),
    ).toBe(false);
  });

  it('is factory-off in the compiled defaults and off with the threshold kill switch', () => {
    expect(COMPETENT_BOT_TUNABLES.collectionLicenceBodyThreshold).toBe(0);
    const fresh = viewOf(
      makeSnapshot({ player: SHIP, wave: FRESH_WAVE, enemies: scouts(1) }),
    );
    expect(collectionLicenceActive(fresh, COMPETENT_BOT_TUNABLES)).toBe(false);
    expect(collectionLicenceActive(fresh, licenceTunables({ collectionLicenceBodyThreshold: 0 }))).toBe(false);
  });

  it('relaxes diversion opportunity only under the licence', () => {
    const t = licenceTunables();
    const fresh = (extra: Parameters<typeof makeSnapshot>[0] = {}) =>
      viewOf(makeSnapshot({ player: SHIP, wave: FRESH_WAVE, enemies: scouts(1), ...extra }));
    const plenty = 25 / 30;
    expect(diversionOpportunity(fresh(), t)).toBeCloseTo(
      plenty * t.collectionLicenceRelaxation,
      9,
    );
    // 8 bodies (1 scout + 7 asteroids) are outside the licence: no relaxation.
    expect(
      diversionOpportunity(
        viewOf(
          makeSnapshot({
            player: SHIP,
            wave: FRESH_WAVE,
            enemies: [...scouts(1), ...asteroids(7)],
          }),
        ),
        t,
      ),
    ).toBe(0);
    // A nearly expired wave gets no relaxation even on a thin screen.
    expect(
      diversionOpportunity(
        viewOf(makeSnapshot({ player: SHIP, wave: EXPIRED_WAVE, enemies: scouts(1) })),
        t,
      ),
    ).toBe(0);
  });

  it('keeps the pre-change relaxation formula when the licence threshold is 0 (kill switch)', () => {
    const legacy = licenceTunables({ collectionLicenceBodyThreshold: 0 });
    const view = viewOf(
      makeSnapshot({ player: SHIP, wave: FRESH_WAVE, enemies: scouts(1) }),
    );
    // Pre-change: max(fewEnemy, plentyTime × weight). One enemy against a
    // relax count of 3 is fewEnemy = 2/3, which beats plentyTime × 0.7.
    expect(diversionOpportunity(view, legacy)).toBeCloseTo(2 / 3, 9);
    const noWave = viewOf(makeSnapshot({ player: SHIP, wave: null, enemies: scouts(3) }));
    expect(diversionOpportunity(noWave, legacy)).toBe(0);
  });

  it('lets a gold dot, a Salvage dot and an ordinary power-up inside a sensible radius clear diversionThreshold under the licence', () => {
    const t = licenceTunables();
    const enemyOnScreen = [enemy(480, 70, 'scout')]; // far from the pickups
    const view = (extra: Parameters<typeof makeSnapshot>[0] = {}) =>
      viewOf(
        makeSnapshot({
          player: SHIP,
          wave: FRESH_WAVE,
          enemies: enemyOnScreen,
          ...extra,
        }),
      );
    // A sensible collection radius inside the opportunistic radius (100 px),
    // and its outer edge (~140 px) where the proximity term still carries the
    // gold dot over the threshold under the licence.
    const radius = 100;
    // Ordinary gold dot (value 1 → worth 0.1).
    for (const distance of [radius, 140]) {
      const gold = view({ minerals: [mineral(SHIP.x + distance, SHIP.y)] });
      expect(mineralDiversionPayoff(gold, t)).toBeGreaterThanOrEqual(
        t.diversionThreshold,
      );
    }
    // Beyond a sensible radius a lone gold dot does not clear the threshold on
    // the licence relaxation alone.
    const farGold = view({ minerals: [mineral(SHIP.x + 360, SHIP.y)] });
    expect(mineralDiversionPayoff(farGold, t)).toBeLessThan(t.diversionThreshold);
    // Orange Salvage dot (value 3 → worth 0.3), inside the radius and beyond it
    // (the Salvage worth keeps a mid-distance orange dot collectable).
    for (const distance of [radius, 150, 260]) {
      const salvage = view({ minerals: [mineral(SHIP.x + distance, SHIP.y, 3)] });
      expect(mineralDiversionPayoff(salvage, t)).toBeGreaterThanOrEqual(t.diversionThreshold);
    }
    // Ordinary power-up ('spread', worth 0), just inside the radius.
    const dropView = view({ drops: [drop(SHIP.x + 80, SHIP.y, 'spread')] });
    expect(
      opportunisticDiversionPayoff(dropView, t, { x: SHIP.x + 80, y: SHIP.y }, 0),
    ).toBeGreaterThanOrEqual(t.diversionThreshold);
    // A far ordinary power-up does not clear the threshold on the licence
    // relaxation alone: proximity still matters.
    const farDrop = view({ drops: [drop(SHIP.x + 400, SHIP.y, 'spread')] });
    expect(
      opportunisticDiversionPayoff(farDrop, t, { x: SHIP.x + 400, y: SHIP.y }, 0),
    ).toBeLessThan(t.diversionThreshold);
  });

  it('stays below threshold for a far pickup when the licence is off (pre-change refusal retained)', () => {
    const t = licenceTunables();
    const far = viewOf(
      makeSnapshot({
        player: SHIP,
        wave: FRESH_WAVE,
        enemies: [...scouts(1), ...asteroids(7)], // outside the licence
        minerals: [mineral(SHIP.x + 500, SHIP.y)],
      }),
    );
    expect(mineralDiversionPayoff(far, t)).toBeLessThan(t.diversionThreshold);
  });

  it('permits a mineral or power-up diversion from the engaged enemy under the licence', () => {
    const t = licenceTunables();
    const brain = createCompetentBotBrain({ tunables: t });
    const snapshot = makeSnapshot({
      player: SHIP,
      wave: FRESH_WAVE,
      enemies: [enemy(480, 70, 'scout')],
      minerals: [mineral(SHIP.x + 60, SHIP.y)],
    });
    brain.decide(snapshot, 0.1);
    expect(brain.committedGoalId).toBe(COMPETENT_GOAL_IDS.collectMineral);

    const powerBrain = createCompetentBotBrain({ tunables: t });
    powerBrain.decide(
      makeSnapshot({
        player: SHIP,
        wave: FRESH_WAVE,
        enemies: [enemy(480, 70, 'scout')],
        drops: [drop(SHIP.x + 60, SHIP.y, 'spread')],
      }),
      0.1,
    );
    expect(powerBrain.committedGoalId).toBe(COMPETENT_GOAL_IDS.collectPowerUp);
  });

  it('retains the pre-change refusal at 8 bodies, on an expired wave, with no wave clock, and with the kill switch', () => {
    const t = licenceTunables();
    const refusalCases = [
      { tunables: t, extra: { enemies: [...scouts(1), ...asteroids(7)], wave: FRESH_WAVE } },
      { tunables: t, extra: { enemies: [enemy(480, 70, 'scout')], wave: EXPIRED_WAVE } },
      { tunables: t, extra: { enemies: [enemy(480, 70, 'scout')], wave: null } },
      {
        tunables: licenceTunables({ collectionLicenceBodyThreshold: 0 }),
        extra: { enemies: [enemy(480, 70, 'scout')], wave: FRESH_WAVE },
      },
    ];
    for (const scenario of refusalCases) {
      const brain = createCompetentBotBrain({ tunables: scenario.tunables });
      brain.decide(
        makeSnapshot({
          player: SHIP,
          minerals: [mineral(SHIP.x + 60, SHIP.y)],
          ...scenario.extra,
        }),
        0.1,
      );
      expect(brain.committedGoalId).toBe(COMPETENT_GOAL_IDS.engageEnemy);
    }
  });

  it('keeps survive, secure-life and engage-boss hard under the licence', () => {
    const t = licenceTunables();
    // Survival: an incoming shot pre-empts the nearby mineral.
    const surviveBrain = createCompetentBotBrain({ tunables: t });
    surviveBrain.decide(
      makeSnapshot({
        player: SHIP,
        wave: FRESH_WAVE,
        enemies: [enemy(480, 70, 'scout')],
        minerals: [mineral(SHIP.x + 60, SHIP.y)],
        enemyBullets: [bullet(SHIP.x - 40, SHIP.y, 100, 0)],
      }),
      0.1,
    );
    expect(surviveBrain.committedGoalId).toBe(COMPETENT_GOAL_IDS.survive);

    // Secure-life: a live Extra Life below the life cap outranks collection.
    const lifeBrain = createCompetentBotBrain({ tunables: t });
    lifeBrain.decide(
      makeSnapshot({
        player: SHIP,
        wave: FRESH_WAVE,
        enemies: [enemy(480, 70, 'scout')],
        minerals: [mineral(SHIP.x + 60, SHIP.y)],
        drops: [drop(SHIP.x + 80, SHIP.y, 'extra_life')],
      }),
      0.1,
    );
    expect(lifeBrain.committedGoalId).toBe(COMPETENT_GOAL_IDS.secureLife);

    // Boss: the boss keeps its own hard primary; a mineral cannot divert it.
    const bossBrain = createCompetentBotBrain({ tunables: t });
    bossBrain.decide(
      makeSnapshot({
        player: SHIP,
        wave: FRESH_WAVE,
        enemies: [enemy(480, 70, 'scout')],
        boss: boss(500, 270),
        minerals: [mineral(SHIP.x + 60, SHIP.y)],
      }),
      0.1,
    );
    expect(bossBrain.committedGoalId).toBe(COMPETENT_GOAL_IDS.engageBoss);
  });
});
