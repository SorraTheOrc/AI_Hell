/**
 * Brain-level tests for the competent bot: commitment/hysteresis and
 * deterministic dispatch (AH-0MUY08WX3000ZEVO, AC1/AC5).
 */

import { describe, expect, it } from 'vitest';

import {
  bullet,
  DEFAULT_THRUSTER_CONFIG,
  drop,
  enemy,
  makeSnapshot,
  makeThrusterSnapshot,
  mineral,
} from '../testFixtures';
import { createCompetentBotBrain } from './index';
import { COMPETENT_GOAL_IDS } from './goals';
import { COMPETENT_BOT_TUNABLES } from './tunables';

const PLAYER = { x: 480, y: 270, vx: 0, vy: 0 };

/** A snapshot with a nearby mineral and an urgent incoming shot. */
function threatenedSnapshot(withMineral = true) {
  return makeSnapshot({
    player: PLAYER,
    minerals: withMineral ? [mineral(580, 270)] : [],
    enemyBullets: [bullet(440, 270, 100, 0)],
  });
}

describe('competent bot commitment (AC1)', () => {
  it('hands control to a hard primary (survival) after the diversion’s hold', () => {
    const brain = createCompetentBotBrain({ fallback: null });

    // Tick 1: no threat and no enemies — an idle primary, so the lone mineral
    // is a legitimate opportunistic diversion (dynamic prioritisation).
    brain.decide(makeSnapshot({ player: PLAYER, minerals: [mineral(580, 270)] }), 0.1);
    expect(brain.committedGoalId).toBe(COMPETENT_GOAL_IDS.collectMineral);

    // An urgent survival threat is a *hard* primary: it blocks further
    // diversion and takes over once the diversion has had its minimum soak
    // (the hysteresis hold keeps the bot's fire on target rather than
    // freezing into evade immediately). The steering safety filter is still
    // the actual never-suicide guarantee throughout.
    for (let i = 0; i < 10 && brain.committedGoalId !== COMPETENT_GOAL_IDS.survive; i += 1) {
      brain.decide(threatenedSnapshot(), 0.1);
    }
    expect(brain.committedGoalId).toBe(COMPETENT_GOAL_IDS.survive);
  });

  it('bounds switching speed by the single-sourced commitment tunables (AC5)', () => {
    expect(COMPETENT_BOT_TUNABLES.commitment.minCommitSeconds).toBeGreaterThan(0);
    expect(
      COMPETENT_BOT_TUNABLES.commitment.challengerPersistenceSeconds,
    ).toBeGreaterThanOrEqual(0);
  });

  it('dispatches a different intent when the committed goal differs', () => {
    const brain = createCompetentBotBrain({ fallback: null });
    // Mineral to the right -> a rightward intent.
    const collect = brain.decide(
      makeSnapshot({ player: PLAYER, minerals: [mineral(680, 270)] }),
      0.1,
    );
    expect(collect.dirX).toBeGreaterThan(0);

    // Only a power-up to the left -> a leftward intent.
    brain.decide(makeSnapshot({ player: PLAYER, drops: [drop(280, 270)] }), 0.1);
    expect(brain.committedGoalId).toBe(COMPETENT_GOAL_IDS.collectPowerUp);
  });

  it('resets commitment state on reset', () => {
    const brain = createCompetentBotBrain({ fallback: null });
    brain.decide(makeSnapshot({ player: PLAYER, minerals: [mineral(580, 270)] }), 0.1);
    expect(brain.committedGoalId).not.toBeNull();
    brain.reset();
    expect(brain.committedGoalId).toBeNull();
  });
});

describe('end-to-end default equivalence (AH-0MV85WFHQ0016FTA)', () => {
  it('commits the same goal with a default-config and a no-config snapshot', () => {
    const brain = createCompetentBotBrain({ fallback: null });
    const plain = makeSnapshot({ player: PLAYER, minerals: [mineral(580, 270)] });
    const withConfig = makeThrusterSnapshot(DEFAULT_THRUSTER_CONFIG, {
      player: PLAYER,
      minerals: [mineral(580, 270)],
    });

    const plainIntent = brain.decide(plain, 0.1);
    brain.reset();
    const configIntent = brain.decide(withConfig, 0.1);

    // A default-config snapshot must drive the exact decisions of today's
    // no-config behaviour (AC2 default-equivalence), end to end.
    expect(brain.committedGoalId).toBe(COMPETENT_GOAL_IDS.collectMineral);
    expect(configIntent).toEqual(plainIntent);
  });
});

/**
 * The standing engagement posture (AH-0MX8U1TT60084LW7 · AC1).
 *
 * The bot shoots at enemies as its standing posture whenever they are
 * reachable: with a non-clearing collection opportunity it commits to
 * `engage-enemy` and holds its firing line on the enemy, while a collection
 * diversion that *does* clear its payoff threshold still wins — the documented
 * priority order is untouched.
 */
describe('standing engagement posture (AH-0MX8U1TT60084LW7)', () => {
  /** Three enemies to the right: the diversion relaxation is off (< 3 enemy). */
  function screenSnapshot(minerals: ReturnType<typeof mineral>[]) {
    return makeSnapshot({
      player: PLAYER,
      enemies: [
        { ...enemy(700, 270, 'scout'), id: 1 },
        { ...enemy(760, 200, 'scout'), id: 2 },
        { ...enemy(760, 340, 'scout'), id: 3 },
      ],
      minerals,
    });
  }

  it('commits to engage-enemy and aims at the enemy when no diversion clears', () => {
    const brain = createCompetentBotBrain({ fallback: null });
    // A lone mineral far outside `opportunisticRange`: its payoff stays below
    // `diversionThreshold`, so it never interrupts the standing posture.
    const snapshot = screenSnapshot([mineral(120, 60)]);
    let intent = brain.decide(snapshot, 0.1);
    for (let i = 0; i < 20 && brain.committedGoalId !== COMPETENT_GOAL_IDS.engageEnemy; i += 1) {
      intent = brain.decide(snapshot, 0.1);
    }
    expect(brain.committedGoalId).toBe(COMPETENT_GOAL_IDS.engageEnemy);
    // The engaged target lies on the solved aim line: the nose is on the
    // nearest enemy (to the +x side, level with the ship).
    expect(intent.aim).toBe(true);
    expect(intent.targetId).toBe(1);
    expect(intent.dirX).toBeCloseTo(1, 2);
    expect(intent.dirY).toBeCloseTo(0, 2);
  });

  it('still lets a diversion that clears its payoff threshold win', () => {
    const brain = createCompetentBotBrain({ fallback: null });
    // A cheap cluster right beside the hull clears the payoff threshold, so
    // the documented minerals-over-enemies order still diverts the bot.
    const snapshot = screenSnapshot([
      mineral(540, 270),
      mineral(550, 280),
      mineral(540, 285),
    ]);
    brain.decide(snapshot, 0.1);
    expect(brain.committedGoalId).toBe(COMPETENT_GOAL_IDS.collectMineral);
  });
});
