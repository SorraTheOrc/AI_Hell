/**
 * Unit tests for the commitment / hysteresis mechanism (AC1).
 *
 * `selectCommittedGoal` is a pure transition function; these tests pin the
 * three release rules (achieved, invalidated, outranked by a margin for a
 * minimum time) plus deterministic replay.
 */

import { describe, expect, it } from 'vitest';

import {
  BOT_COMMITMENT_TUNABLES,
  BOT_TWO_LAYER_TUNABLES,
  createCommitmentState,
  selectCommittedGoal,
  selectTwoLayerGoal,
  type CommitmentDecision,
  type CommitmentState,
  type GoalCandidate,
} from './commitment';

/** Builds a candidate fixture with sensible defaults. */
function candidate(
  goalId: string,
  utility: number,
  valid = true,
  achieved = false,
): GoalCandidate {
  return { goalId, utility, valid, achieved };
}

/** A committed state for `goalId` held for `heldSeconds`. */
function committed(
  goalId: string,
  heldSeconds: number,
  challengerId: string | null = null,
  challengerSeconds = 0,
): CommitmentState {
  return { goalId, heldSeconds, challengerId, challengerSeconds };
}

describe('selectCommittedGoal', () => {
  it('commits the highest-utility eligible goal when uncommitted', () => {
    const decision = selectCommittedGoal(
      [candidate('a', 0.5), candidate('b', 0.9)],
      createCommitmentState(),
      0.1,
    );

    expect(decision.goalId).toBe('b');
    expect(decision.switched).toBe(true);
    expect(decision.heldSeconds).toBe(0);
  });

  it('does not choose an invalid or achieved goal', () => {
    const decision = selectCommittedGoal(
      [
        candidate('dead', 1, false), // invalid
        candidate('done', 1, true, true), // achieved
        candidate('live', 0.4),
      ],
      createCommitmentState(),
      0.1,
    );

    expect(decision.goalId).toBe('live');
  });

  it('holds the incumbent before minCommitSeconds even when outranked', () => {
    const decision = selectCommittedGoal(
      [candidate('a', 0.5), candidate('b', 1)],
      committed('a', 0),
      0.1,
      { minCommitSeconds: 0.2, switchMargin: 0.15, challengerPersistenceSeconds: 0 },
    );

    expect(decision.goalId).toBe('a');
    expect(decision.switched).toBe(false);
    expect(decision.heldSeconds).toBeCloseTo(0.1);
    expect(decision.challengerId).toBe('b');
  });

  it('switches after the minimum hold when outranked by the margin', () => {
    const decision = selectCommittedGoal(
      [candidate('a', 0.5), candidate('b', 1)],
      committed('a', 0.2),
      0.1,
      { minCommitSeconds: 0.2, switchMargin: 0.15, challengerPersistenceSeconds: 0 },
    );

    expect(decision.goalId).toBe('b');
    expect(decision.switched).toBe(true);
    expect(decision.heldSeconds).toBe(0);
  });

  it('keeps the incumbent when the margin is not met (hysteresis)', () => {
    const decision = selectCommittedGoal(
      [candidate('a', 0.5), candidate('b', 0.6)],
      committed('a', 0.5),
      0.1,
      { minCommitSeconds: 0.2, switchMargin: 0.15, challengerPersistenceSeconds: 0 },
    );

    expect(decision.goalId).toBe('a');
    expect(decision.switched).toBe(false);
    expect(decision.heldSeconds).toBeCloseTo(0.6);
  });

  it('switches immediately when the incumbent is invalidated', () => {
    const decision = selectCommittedGoal(
      [candidate('a', 1, false), candidate('b', 0.1)],
      committed('a', 5),
      0.1,
    );

    expect(decision.goalId).toBe('b');
    expect(decision.switched).toBe(true);
  });

  it('releases to null when the incumbent is achieved', () => {
    const decision = selectCommittedGoal(
      [candidate('a', 1, true, true)],
      committed('a', 5),
      0.1,
    );

    expect(decision.goalId).toBeNull();
    expect(decision.switched).toBe(true);
  });

  it('resets the challenger when the incumbent is best again', () => {
    const decision = selectCommittedGoal(
      [candidate('a', 0.9), candidate('b', 0.2)],
      committed('a', 0.3, 'b', 0.2),
      0.1,
    );

    expect(decision.goalId).toBe('a');
    expect(decision.heldSeconds).toBeCloseTo(0.4);
    expect(decision.challengerId).toBeNull();
    expect(decision.challengerSeconds).toBe(0);
  });

  it('debounces a challenger for challengerPersistenceSeconds', () => {
    const tunables = {
      minCommitSeconds: 0,
      switchMargin: 0,
      challengerPersistenceSeconds: 0.5,
    };
    let state = committed('a', 10);
    const decisions: CommitmentDecision[] = [];
    for (let i = 0; i < 4; i += 1) {
      const decision = selectCommittedGoal(
        [candidate('a', 0), candidate('b', 1)],
        state,
        0.2,
        tunables,
      );
      decisions.push(decision);
      state = decision;
    }

    // The challenger must persist for 0.5 s before taking over.
    expect(decisions[0].goalId).toBe('a');
    expect(decisions[1].goalId).toBe('a');
    expect(decisions[2].goalId).toBe('a');
    expect(decisions[3].goalId).toBe('b');
    expect(decisions[3].switched).toBe(true);
  });

  it('clamps a negative or non-finite dt to zero', () => {
    const negative = selectCommittedGoal(
      [candidate('a', 1)],
      committed('a', 0.3),
      -5,
    );
    const nan = selectCommittedGoal(
      [candidate('a', 1)],
      committed('a', 0.3),
      Number.NaN,
    );

    expect(negative.heldSeconds).toBeCloseTo(0.3);
    expect(nan.heldSeconds).toBeCloseTo(0.3);
  });

  it('replays a candidate sequence deterministically', () => {
    const sequence: ReadonlyArray<readonly GoalCandidate[]> = [
      [candidate('a', 0.6)],
      [candidate('a', 0.6), candidate('b', 0.8)],
      [candidate('a', 0.6), candidate('b', 0.9)],
      [candidate('a', 0.4), candidate('b', 0.9)],
      [candidate('a', 0.4), candidate('b', 0.9, false)],
    ];

    const run = () => {
      let state = createCommitmentState();
      const ids: Array<string | null> = [];
      for (const candidates of sequence) {
        const decision = selectCommittedGoal(
          candidates,
          state,
          0.1,
          BOT_COMMITMENT_TUNABLES,
        );
        state = decision;
        ids.push(decision.goalId);
      }
      return ids;
    };

    expect(run()).toEqual(run());
  });
});

/**
 * Two-layer primary/secondary selection
 * (AH-0MWJ1680Z001QYV2 · AC1–AC3).
 *
 * These pin the suspend/resume contract: a primary is sticky, a secondary may
 * only divert when its payoff clears the threshold and the primary is not
 * urgent, and the bot returns to the primary afterwards.
 */
describe('selectTwoLayerGoal (AH-0MWJ1680Z001QYV2)', () => {
  const T = BOT_TWO_LAYER_TUNABLES;
  const primary = (
    goalId: string,
    utility: number,
    extra: Partial<GoalCandidate> = {},
  ): GoalCandidate => ({
    goalId,
    utility,
    valid: true,
    achieved: false,
    layer: 'primary',
    ...extra,
  });
  const secondary = (
    goalId: string,
    utility: number,
    payoff: number,
    extra: Partial<GoalCandidate> = {},
  ): GoalCandidate => ({
    goalId,
    utility,
    valid: true,
    achieved: false,
    layer: 'secondary',
    diversionPayoff: payoff,
    ...extra,
  });

  it('commits the best primary and never diverts below the threshold', () => {
    const decision = selectTwoLayerGoal(
      [primary('engage-enemy', 2.2), secondary('collect-mineral', 4.0, 0.1)],
      createCommitmentState(),
      0.1,
      T,
    );
    expect(decision.goalId).toBe('engage-enemy');
    expect(decision.layer).toBe('primary');
  });

  it('diverts to a secondary that clears the threshold, remembering the primary', () => {
    const decision = selectTwoLayerGoal(
      [primary('engage-enemy', 2.2), secondary('collect-mineral', 4.4, 1.0)],
      createCommitmentState(),
      0.1,
      T,
    );
    expect(decision.goalId).toBe('collect-mineral');
    expect(decision.layer).toBe('secondary');
    expect(decision.suspendedPrimaryId).toBe('engage-enemy');
  });

  it('returns to the suspended primary once the secondary is achieved', () => {
    // Committed to the diversion...
    const divert = selectTwoLayerGoal(
      [primary('engage-enemy', 2.2), secondary('collect-mineral', 4.4, 1.0)],
      createCommitmentState(),
      0.1,
      T,
    );
    // ...then the mineral is collected (achieved) on the next tick.
    const back = selectTwoLayerGoal(
      [
        primary('engage-enemy', 2.2),
        secondary('collect-mineral', 4.4, 1.0, { achieved: true }),
      ],
      divert,
      0.1,
      T,
    );
    expect(back.goalId).toBe('engage-enemy');
    expect(back.layer).toBe('primary');
  });

  it('a hard primary takes over a running secondary once its hold elapses', () => {
    let state = selectTwoLayerGoal(
      [primary('engage-enemy', 2.2), secondary('collect-mineral', 4.4, 1.0)],
      createCommitmentState(),
      0.1,
      T,
    );
    expect(state.goalId).toBe('collect-mineral');
    // A survival threat (hard primary) blocks further diversion and takes over
    // once the secondary has had its minimum soak — it still respects the
    // hysteresis hold (which keeps the bot's fire on target, so survivability
    // is not reduced by reactively freezing into evade).
    for (let i = 0; i < 10 && state.goalId !== 'survive'; i += 1) {
      state = selectTwoLayerGoal(
        [
          primary('engage-enemy', 2.2),
          primary('survive', 12, { hardPrimary: true }),
          secondary('collect-mineral', 4.4, 1.0),
        ],
        state,
        0.1,
        T,
      );
    }
    expect(state.goalId).toBe('survive');
    expect(state.layer).toBe('primary');
  });

  it('blocks diversion when the primary is urgent (wave-pressure focus)', () => {
    const decision = selectTwoLayerGoal(
      [
        primary('engage-enemy', 2.6, { urgency: 0.9 }),
        secondary('collect-mineral', 4.4, 1.0),
      ],
      createCommitmentState(),
      0.1,
      T,
    );
    expect(decision.goalId).toBe('engage-enemy');
  });

  it('rate-limits secondary churn by keeping the running secondary', () => {
    const divert = selectTwoLayerGoal(
      [
        primary('engage-enemy', 2.2),
        secondary('collect-mineral', 4.6, 1.0),
        secondary('collect-powerup', 4.5, 1.0),
      ],
      createCommitmentState(),
      0.1,
      T,
    );
    expect(divert.goalId).toBe('collect-mineral');
    // A marginally-higher second secondary does not immediately steal control.
    const next = selectTwoLayerGoal(
      [
        primary('engage-enemy', 2.2),
        secondary('collect-mineral', 4.6, 1.0),
        secondary('collect-powerup', 4.9, 1.0),
      ],
      divert,
      0.1,
      T,
    );
    expect(next.goalId).toBe('collect-mineral');
  });
});

// ── Boss break-off whitelist (AH-0MX2HTNV3004IKEV · AC4) ────────────

describe('selectTwoLayerGoal — boss break-off whitelist (AH-0MX2HTNV3004IKEV AC4)', () => {
  const T = BOT_TWO_LAYER_TUNABLES;
  const boss = (extra: Partial<GoalCandidate> = {}): GoalCandidate => ({
    goalId: 'engage-boss',
    utility: 5,
    valid: true,
    achieved: false,
    layer: 'primary',
    hardPrimary: true,
    permitsBossBreakOff: true,
    ...extra,
  });
  const secondary = (
    goalId: string,
    utility: number,
    payoff: number,
    extra: Partial<GoalCandidate> = {},
  ): GoalCandidate => ({
    goalId,
    utility,
    valid: true,
    achieved: false,
    layer: 'secondary',
    diversionPayoff: payoff,
    ...extra,
  });

  it('blocks an ordinary secondary diversion from the boss hard primary', () => {
    const decision = selectTwoLayerGoal(
      [boss(), secondary('collect-powerup', 3.5, 0.9)],
      createCommitmentState(),
      0.1,
      T,
    );
    expect(decision.goalId).toBe('engage-boss');
    expect(decision.layer).toBe('primary');
  });

  it('lets a flagged boss-strong-weapon secondary divert the boss', () => {
    const decision = selectTwoLayerGoal(
      [
        boss(),
        secondary('collect-powerup', 3.5, 1, { isBossBreakOff: true }),
      ],
      createCommitmentState(),
      0.1,
      T,
    );
    expect(decision.goalId).toBe('collect-powerup');
    expect(decision.layer).toBe('secondary');
    expect(decision.suspendedPrimaryId).toBe('engage-boss');
  });

  it('picks the flagged weapon over a higher-utility ordinary secondary', () => {
    const decision = selectTwoLayerGoal(
      [
        boss(),
        secondary('collect-mineral', 4.4, 1),
        secondary('collect-powerup', 3.5, 1, { isBossBreakOff: true }),
      ],
      createCommitmentState(),
      0.1,
      T,
    );
    expect(decision.goalId).toBe('collect-powerup');
  });

  it('requires the break-off payoff to clear the threshold', () => {
    const decision = selectTwoLayerGoal(
      [
        boss(),
        secondary('collect-powerup', 3.5, 0.1, { isBossBreakOff: true }),
      ],
      createCommitmentState(),
      0.1,
      T,
    );
    expect(decision.goalId).toBe('engage-boss');
  });

  it('returns to the boss once the break-off weapon is achieved', () => {
    const standing = selectTwoLayerGoal(
      [
        boss(),
        secondary('collect-powerup', 3.5, 1, { isBossBreakOff: true }),
      ],
      createCommitmentState(),
      0.1,
      T,
    );
    expect(standing.goalId).toBe('collect-powerup');
    // The weapon is collected: the secondary is no longer eligible.
    const back = selectTwoLayerGoal(
      [boss(), secondary('collect-powerup', 3.5, 1, { isBossBreakOff: true, valid: false })],
      standing,
      0.1,
      T,
    );
    expect(back.goalId).toBe('engage-boss');
    expect(back.layer).toBe('primary');
  });

  it('never breaks off when the boss primary does not permit it', () => {
    const decision = selectTwoLayerGoal(
      [
        boss({ permitsBossBreakOff: false }),
        secondary('collect-powerup', 3.5, 1, { isBossBreakOff: true }),
      ],
      createCommitmentState(),
      0.1,
      T,
    );
    expect(decision.goalId).toBe('engage-boss');
  });
});

/**
 * The idle fallback is never soaked (AH-0MX8U1T4T006UYOG · AC1).
 *
 * The hold/margin/persistence rules exist to protect a *course*; "drift with
 * no purpose" is not one. A committed idle candidate must be released to a
 * real contender on the tick it appears, in both selectors — otherwise
 * `primaryMinHoldSeconds` pins the bot in the idle posture after a target
 * shows up (the committed-idle defect).
 */
describe('idle fallback release (AH-0MX8U1T4T006UYOG)', () => {
  const idlePrimary = (extra: Partial<GoalCandidate> = {}): GoalCandidate => ({
    goalId: 'reposition',
    utility: 0.1,
    valid: true,
    achieved: false,
    layer: 'primary',
    idle: true,
    ...extra,
  });

  it('releases a flat idle incumbent immediately, ignoring the minimum hold', () => {
    const decision = selectCommittedGoal(
      [idlePrimary({ layer: undefined }), candidate('collect-mineral', 4.2)],
      committed('reposition', 0),
      0.016,
      { minCommitSeconds: 5, switchMargin: 5, challengerPersistenceSeconds: 5 },
    );
    expect(decision.goalId).toBe('collect-mineral');
    expect(decision.switched).toBe(true);
  });

  it('releases a two-layer idle primary immediately, ignoring primaryMinHoldSeconds', () => {
    const decision = selectTwoLayerGoal(
      [
        idlePrimary(),
        { ...candidate('engage-enemy', 2.5), layer: 'primary' },
      ],
      committed('reposition', 0),
      0.016,
      { ...BOT_TWO_LAYER_TUNABLES, primaryMinHoldSeconds: 5, switchMargin: 5 },
    );
    expect(decision.goalId).toBe('engage-enemy');
    expect(decision.switched).toBe(true);
    expect(decision.layer).toBe('primary');
  });

  it('returns from an idle-posture diversion without suspending the idle goal', () => {
    const mineral: GoalCandidate = {
      ...candidate('collect-mineral', 4.2),
      layer: 'secondary',
      diversionPayoff: 1,
    };
    const entered = selectTwoLayerGoal(
      [idlePrimary(), mineral],
      committed('reposition', 0),
      0.016,
      { ...BOT_TWO_LAYER_TUNABLES, primaryMinHoldSeconds: 5 },
    );
    expect(entered.goalId).toBe('collect-mineral');
    expect(entered.layer).toBe('secondary');
    // Nothing worth resuming: the idle posture is not a course, so there is no
    // suspended primary to return to.
    expect(entered.suspendedPrimaryId ?? null).toBeNull();
  });
});
