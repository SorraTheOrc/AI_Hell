/**
 * Goal-commitment / hysteresis mechanism for the bot framework.
 *
 * A utility selector that simply re-picks the highest-scoring goal every tick
 * flip-flops whenever two goals score close together (the behaviour
 * oscillation the operator observed in the legacy ladder). The framework
 * therefore **commits** to a selected goal and only releases it when one of
 * three things happens:
 *
 * 1. the committed goal becomes **invalid** (its premise no longer holds,
 *    e.g. its target died), or
 * 2. the committed goal is **achieved** (e.g. the mineral was collected), or
 * 3. a challenger **outranks it by a margin** (`switchMargin`) **and** the
 *    committed goal has been held for at least `minCommitSeconds` and the
 *    challenger has consistently outranked it for
 *    `challengerPersistenceSeconds`.
 *
 * This module is a **pure** transition function: `selectCommittedGoal` takes
 * the candidate scores, the previous state and the injected `dt` and returns
 * the next state. It never reads a wall clock, so a decision sequence is
 * reproducible bit-for-bit given the same inputs.
 *
 * ## The idle fallback is never soaked (AH-0MX8U1T4T006UYOG · AC1)
 *
 * An **idle** candidate (`idle: true`, the `reposition` sweep band) is
 * released to any real contender on the tick it appears: the minimum hold,
 * switch margin and challenger persistence exist to protect a *course*, and
 * "do nothing" is not one. A hold that outlived the appearance of a target
 * would leave the bot drifting with something worth doing on screen.
 *
 * @module src/ai/framework/commitment
 */

/**
 * Objective layer (AH-0MWJ1680Z001QYV2 · AC1/AC3).
 *
 * - `primary` — the standing, sticky objective (survival, secure-life, boss,
 *   engage-enemy, reposition). It changes only when achieved, invalidated, or
 *   a genuinely higher-value primary takes over.
 * - `secondary` — an opportunistic diversion (mineral, power-up,
 *   collision-path asteroid) that may **briefly** preempt the primary only
 *   when its diversion payoff clears the threshold and the primary is not
 *   urgent, then hands control back.
 */
export type GoalLayer = 'primary' | 'secondary';

/** Tunables for the commitment / hysteresis mechanism. */
export interface CommitmentTunables {
  /**
   * Minimum time (seconds) a committed goal is held before a challenger may
   * take over. `0` allows an immediate switch (still subject to the margin).
   */
  minCommitSeconds: number;
  /**
   * Utility margin a challenger must beat the incumbent by to take over.
   * A larger margin is stickier (fewer switches).
   */
  switchMargin: number;
  /**
   * Time (seconds) a challenger must consistently outrank the incumbent
   * *after* the minimum hold before it takes over. `0` switches as soon as
   * the hold and margin are satisfied; a positive value debounces a
   * one-tick spike.
   */
  challengerPersistenceSeconds: number;
}

/** Default commitment tunables. */
export const BOT_COMMITMENT_TUNABLES: CommitmentTunables = {
  minCommitSeconds: 0.2,
  switchMargin: 0.15,
  challengerPersistenceSeconds: 0,
};

/** A goal's score and lifecycle flags for one decision tick. */
export interface GoalCandidate {
  /** The goal's registry id. */
  readonly goalId: string;
  /** Comparable utility; higher wins. Must be finite. */
  readonly utility: number;
  /** Whether the goal's premise still holds. */
  readonly valid: boolean;
  /** Whether the goal has been achieved and should release. */
  readonly achieved: boolean;
  /**
   * Objective layer (default `'primary'`) — see {@link GoalLayer}. Only the
   * two-layer selector ({@link selectTwoLayerGoal}) reads it.
   */
  readonly layer?: GoalLayer;
  /**
   * Whether this primary is a **hard** primary (survival / secure-life /
   * boss): it pre-empts any running secondary immediately and blocks
   * diversion while it is valid.
   */
  readonly hardPrimary?: boolean;
  /**
   * The primary's own urgency in `[0, 1]` (0 = idle). A secondary may only
   * divert while this stays at or below the diversion urgency cap.
   */
  readonly urgency?: number;
  /**
   * A secondary's diversion payoff in `[0, 1]`: how much it is worth
   * interrupting the primary for. It must clear the diversion threshold.
   */
  readonly diversionPayoff?: number;
  /**
   * Whether this hard primary permits a whitelisted break-off diversion
   * (the boss lets exactly one through: a boss-strong weapon)
   * (AH-0MX2HTNV3004IKEV · AC4).
   */
  readonly permitsBossBreakOff?: boolean;
  /**
   * Whether this secondary is the boss-strong-weapon break-off
   * (AH-0MX2HTNV3004IKEV · AC4). Only honoured against a primary that permits
   * it.
   */
  readonly isBossBreakOff?: boolean;
  /**
   * Whether this hard primary permits a collection break-off under the
   * thin-screen collection licence (AH-0MY6201HX008YXIR). Only
   * `engage-enemy` sets it, and only while the licence holds.
   */
  readonly permitsCollectionBreakOff?: boolean;
  /**
   * Whether this secondary is a `collect-mineral` / `collect-powerup`
   * diversion eligible for the collection break-off (AH-0MY6201HX008YXIR).
   */
  readonly isCollectionBreakOff?: boolean;
  /**
   * Whether this hard primary is the `engage-enemy` fight the collection
   * licence softens, so a running collection diversion may finish while the
   * licence lapses (AH-0MY6201HX008YXIR). Boss/survival/secure-life primaries
   * do not set it.
   */
  readonly isCollectionLicencePrimary?: boolean;
  /**
   * Whether this primary is the **idle** fallback (reposition) — i.e. there is
   * no real objective. When the primary is idle, any available secondary is
   * worth collecting, so the payoff threshold does not gate the diversion.
   */
  readonly idle?: boolean;
}

/** The commitment state carried in {@link BotMemory}. */
export interface CommitmentState {
  /** The currently committed goal id, or `null` when none is committed. */
  readonly goalId: string | null;
  /** Seconds the committed goal has been held. */
  readonly heldSeconds: number;
  /** The current best challenger id, or `null` when none is challenging. */
  readonly challengerId: string | null;
  /** Seconds the current challenger has consistently outranked the incumbent. */
  readonly challengerSeconds: number;
  /**
   * The layer of the committed goal (`null` when none). Written only by the
   * two-layer selector; optional so the flat selector's state stays valid.
   */
  readonly layer?: GoalLayer | null;
  /**
   * The primary objective suspended while a secondary diversion runs, so the
   * bot returns to it when the secondary completes or is abandoned
   * (AH-0MWJ1680Z001QYV2 · AC2). `null` when no secondary is running.
   */
  readonly suspendedPrimaryId?: string | null;
  /**
   * Whether the running secondary diversion was entered through the
   * thin-screen collection licence break-off (AH-0MY6201HX008YXIR), so it may
   * finish its sweep if the licence lapses. Absent/`false` for any other
   * diversion (e.g. an idle-posture collection), which never continues past
   * the hard primary.
   */
  readonly collectionLicenceDiversion?: boolean;
}

/** The next commitment state plus whether the committed goal changed. */
export interface CommitmentDecision extends CommitmentState {
  /** Whether this tick changed the committed goal. */
  readonly switched: boolean;
}

/** A fresh, uncommitted state. */
export function createCommitmentState(): CommitmentState {
  return {
    goalId: null,
    heldSeconds: 0,
    challengerId: null,
    challengerSeconds: 0,
    layer: null,
    suspendedPrimaryId: null,
  };
}

/**
 * Advances the commitment state by `dt` seconds given the current candidate
 * scores.
 *
 * @param candidates — every registered goal's score/flags for this tick, in a
 *   deterministic order (registration order); ties are broken by first
 *   occurrence.
 * @param current — the commitment state from the previous tick.
 * @param dt — injected elapsed time since the previous tick (seconds). Values
 *   below zero are clamped to zero.
 * @param tunables — commitment tunables (defaults to
 *   {@link BOT_COMMITMENT_TUNABLES}).
 * @returns the next state and whether the goal changed.
 */
export function selectCommittedGoal(
  candidates: readonly GoalCandidate[],
  current: CommitmentState,
  dt: number,
  tunables: CommitmentTunables = BOT_COMMITMENT_TUNABLES,
): CommitmentDecision {
  const step = Number.isFinite(dt) && dt > 0 ? dt : 0;

  // Only valid, unachieved goals can be held. Invalid/achieved candidates
  // release their commitment immediately (the first two release rules).
  const eligible = candidates.filter(
    (candidate) => candidate.valid && !candidate.achieved,
  );

  if (eligible.length === 0) {
    return {
      ...createCommitmentState(),
      switched: current.goalId !== null,
    };
  }

  const best = bestCandidate(eligible);

  // Nothing committed yet — take the best immediately.
  if (current.goalId === null) {
    return commit(best.goalId);
  }

  const incumbent = candidates.find(
    (candidate) => candidate.goalId === current.goalId,
  );

  // The incumbent no longer applies (invalidated or achieved) — release now.
  if (!incumbent || !incumbent.valid || incumbent.achieved) {
    return commit(best.goalId);
  }

  // The idle fallback is never worth soaking (AH-0MX8U1T4T006UYOG · AC1):
  // "drift with no purpose" has no course to protect, so a real objective
  // takes over on the very tick it appears, without waiting out
  // `minCommitSeconds`, the margin or the challenger persistence window.
  if (incumbent.idle === true && best.goalId !== current.goalId) {
    return commit(best.goalId);
  }

  // The incumbent is still the best — keep it and age the hold.
  if (best.goalId === current.goalId) {
    return {
      goalId: current.goalId,
      heldSeconds: current.heldSeconds + step,
      challengerId: null,
      challengerSeconds: 0,
      switched: false,
    };
  }

  // A challenger leads. It may only take over once the incumbent has been
  // held for the minimum and the challenger outranks it by the margin for
  // the required persistence window.
  const heldSeconds = current.heldSeconds + step;
  const persisted =
    current.challengerId === best.goalId
      ? current.challengerSeconds + step
      : 0;
  const outranks = best.utility >= incumbent.utility + tunables.switchMargin;
  const heldLongEnough = heldSeconds >= tunables.minCommitSeconds;
  const persistedLongEnough =
    persisted >= tunables.challengerPersistenceSeconds;

  if (outranks && heldLongEnough && persistedLongEnough) {
    return commit(best.goalId);
  }

  return {
    goalId: current.goalId,
    heldSeconds,
    challengerId: best.goalId,
    challengerSeconds: persisted,
    switched: false,
  };
}

/** Builds a "committed, hold reset" decision for `goalId`. */
function commit(goalId: string): CommitmentDecision {
  return {
    goalId,
    heldSeconds: 0,
    challengerId: null,
    challengerSeconds: 0,
    switched: true,
  };
}

/** Highest-utility candidate; ties resolved by first occurrence. */
function bestCandidate(
  candidates: readonly GoalCandidate[],
): GoalCandidate {
  let best = candidates[0];
  for (const candidate of candidates) {
    if (candidate.utility > best.utility) best = candidate;
  }
  return best;
}

/**
 * The highest-utility secondary that qualifies as the boss break-off: flagged
 * `isBossBreakOff` and carrying a diversion payoff that clears the threshold
 * (AH-0MX2HTNV3004IKEV · AC4). Returns `null` when no secondary qualifies.
 *
 * Selecting the break-off secondary **directly** (rather than reusing the
 * ordinary best secondary) is what makes the whitelist exact: when a mineral
 * and a boss-strong weapon are both on screen, the ordinary best secondary is
 * the (higher-band) mineral, whose payoff must not divert a hard primary —
 * only the flagged weapon may.
 */
function bestBreakOffSecondary(
  secondaries: readonly GoalCandidate[],
  tunables: TwoLayerTunables,
): GoalCandidate | null {
  let best: GoalCandidate | null = null;
  for (const candidate of secondaries) {
    if (candidate.isBossBreakOff !== true) continue;
    if ((candidate.diversionPayoff ?? 0) < tunables.diversionThreshold) continue;
    if (best === null || candidate.utility > best.utility) best = candidate;
  }
  return best;
}

/**
 * The highest-utility collection secondary (`collect-mineral` /
 * `collect-powerup`) whose diversion payoff clears the threshold: the only
 * secondaries the thin-screen collection licence lets through the
 * `engage-enemy` hard primary (AH-0MY6201HX008YXIR · AC2).
 */
function bestCollectionBreakOffSecondary(
  secondaries: readonly GoalCandidate[],
  tunables: TwoLayerTunables,
  requirePayoff = true,
): GoalCandidate | null {
  let best: GoalCandidate | null = null;
  for (const candidate of secondaries) {
    if (candidate.isCollectionBreakOff !== true) continue;
    if (
      requirePayoff &&
      (candidate.diversionPayoff ?? 0) < tunables.diversionThreshold
    ) {
      continue;
    }
    if (best === null || candidate.utility > best.utility) best = candidate;
  }
  return best;
}

/**
 * Extra tunables for the two-layer primary/secondary objective model
 * (AH-0MWJ1680Z001QYV2 · AC1–AC3).
 */
export interface TwoLayerTunables extends CommitmentTunables {
  /**
   * Minimum soak (seconds) a primary objective is held before a secondary may
   * divert from it. Longer = stickier primary courses.
   */
  primaryMinHoldSeconds: number;
  /**
   * Minimum soak (seconds) a secondary diversion is held before the bot will
   * swap to a different secondary (rate-limits secondary churn, AC2).
   */
  secondaryMinHoldSeconds: number;
  /**
   * Diversion payoff (`[0, 1]`) a secondary must clear before it may preempt
   * the primary. A lone gold mineral or ordinary power-up sits below it, so
   * presence alone never displaces the primary (AC3).
   */
  diversionThreshold: number;
  /**
   * Highest primary urgency (`[0, 1]`) at which a diversion is still allowed.
   * Above it (e.g. late in a timed wave, high wave pressure) the bot holds its
   * course and finishes the wave (AC2/AC3 wave-pressure focus).
   */
  secondaryUrgencyCap: number;
  /**
   * Minimum soak (seconds) the engage-enemy primary must have been held before
   * a thin-screen collection break-off, on top of `primaryMinHoldSeconds`
   * (AH-0MY6201HX008YXIR churn guard). `0` adds no extra requirement.
   */
  collectionLicenceMinHoldSeconds?: number;
}

/** Default two-layer tunables. */
export const BOT_TWO_LAYER_TUNABLES: TwoLayerTunables = {
  minCommitSeconds: 0.25,
  switchMargin: 0.15,
  challengerPersistenceSeconds: 0.15,
  primaryMinHoldSeconds: 0.6,
  secondaryMinHoldSeconds: 0.35,
  diversionThreshold: 0.5,
  secondaryUrgencyCap: 0.75,
  collectionLicenceMinHoldSeconds: 0,
};

/** The next two-layer commitment state plus whether the goal changed. */
export type TwoLayerDecision = CommitmentDecision;

/**
 * Advances a **two-layer** primary/secondary commitment by `dt` seconds
 * (AH-0MWJ1680Z001QYV2 · AC1–AC3, AC7).
 *
 * The layers keep the standing primary objective sticky while letting a
 * genuinely valuable opportunity (a red deposit, a mineral cluster, a strong
 * power-up, a collision-path asteroid) briefly interrupt it and then hand
 * control back. The rules are a pure function of the candidates, the previous
 * state and the injected `dt` — no wall clock — so the decision sequence is
 * reproducible bit-for-bit (AC7).
 *
 * - **Hard primaries** (survival / secure-life / boss) pre-empt everything,
 *   including a running secondary, immediately — they are never diverted from.
 * - A **secondary** may divert from a non-hard primary only when its
 *   `diversionPayoff` clears {@link TwoLayerTunables.diversionThreshold} and
 *   the primary's `urgency` is at or below
 *   {@link TwoLayerTunables.secondaryUrgencyCap}. A running secondary keeps
 *   control until it is achieved, invalidated, or its payoff drops below the
 *   threshold, at which point the bot returns to the suspended primary (AC2).
 *
 * @param candidates — every registered goal's score/flags for this tick, in
 *   deterministic registration order (ties break by first occurrence).
 * @param current — the commitment state from the previous tick.
 * @param dt — injected elapsed seconds (negatives clamped to zero).
 * @param tunables — two-layer tunables (defaults to
 *   {@link BOT_TWO_LAYER_TUNABLES}).
 */
export function selectTwoLayerGoal(
  candidates: readonly GoalCandidate[],
  current: CommitmentState,
  dt: number,
  tunables: TwoLayerTunables = BOT_TWO_LAYER_TUNABLES,
): TwoLayerDecision {
  const step = Number.isFinite(dt) && dt > 0 ? dt : 0;

  const eligible = candidates.filter(
    (candidate) => candidate.valid && !candidate.achieved,
  );

  if (eligible.length === 0) {
    return {
      ...createCommitmentState(),
      switched: current.goalId !== null,
    };
  }

  const primaries = eligible.filter(
    (candidate) => candidate.layer !== 'secondary',
  );
  const secondaries = eligible.filter(
    (candidate) => candidate.layer === 'secondary',
  );
  const bestPrimary = primaries.length > 0 ? bestCandidate(primaries) : null;
  const bestSecondary =
    secondaries.length > 0 ? bestCandidate(secondaries) : null;

  const incumbent =
    current.goalId === null
      ? null
      : eligible.find((candidate) => candidate.goalId === current.goalId) ??
        null;

  // A viable secondary diversion: high enough payoff (or an idle primary —
  // nothing better to do, so grab whatever is available) and a non-urgent
  // primary.
  const primaryUrgency =
    incumbent && incumbent.layer !== 'secondary'
      ? incumbent.urgency ?? 0
      : bestPrimary?.urgency ?? 0;
  const primaryIdle = bestPrimary?.idle === true;
  const outstandingDivert =
    bestSecondary !== null &&
    (primaryIdle ||
      (bestSecondary.diversionPayoff ?? 0) >= tunables.diversionThreshold) &&
    primaryUrgency <= tunables.secondaryUrgencyCap
      ? bestSecondary
      : null;

  // ── Resolve the target goal and its layer ────────────────────────
  let target: GoalCandidate | null;
  let targetLayer: GoalLayer;
  // A hard primary's explicit break-off whitelist (boss-strong weapon or the
  // thin-screen collection licence) pre-empts the standing primary directly:
  // cross-layer utilities are not comparable (the bands order within a layer),
  // so the ordinary `outranks` margin must not veto a permitted break-off.
  let hardPrimaryBreakOff = false;

  if (bestPrimary !== null && bestPrimary.hardPrimary === true) {
    // A hard primary blocks every diversion — except the narrow boss break-off
    // whitelist (AH-0MX2HTNV3004IKEV · AC4): the boss primary permits exactly a
    // secondary that is flagged `isBossBreakOff` (a boss-strong weapon) and
    // only while the primary is not urgent. The Extra Life is not a secondary;
    // it outranks the boss on its own `secure-life` hard-primary band, so the
    // full whitelist is {Extra Life, boss-strong weapon} and nothing else can
    // divert the bot from the boss.
    const bossBreakOff =
      bestPrimary.permitsBossBreakOff === true &&
      (bestPrimary.urgency ?? 0) <= tunables.secondaryUrgencyCap
        ? bestBreakOffSecondary(secondaries, tunables)
        : null;
    // The thin-screen collection licence softens the `engage-enemy` hard
    // primary for `collect-mineral` / `collect-powerup` only
    // (AH-0MY6201HX008YXIR · AC2). The licence itself already gates the wave
    // time, so the break-off carries no urgency cap of its own.
    // A running collection diversion keeps control until it is achieved,
    // invalidated, or its payoff drops below the threshold: picking the best
    // secondary afresh every tick would churn `collect-mineral` ↔
    // `collect-powerup` while the licence holds.
    const incumbentCollection =
      incumbent !== null &&
      incumbent.layer === 'secondary' &&
      incumbent.isCollectionBreakOff === true &&
      current.collectionLicenceDiversion === true;
    // The licence permits *new* collection diversions only while it holds
    // (the payoff must clear the threshold); a running collection sweep is
    // allowed to finish (until its target set is exhausted or a true hard
    // primary pre-empts) even if a wave respawn pushes the body count up, so
    // the engage-enemy primary does not thrash on every wave boundary.
    // Survival, secure-life and the boss never set
    // `isCollectionLicencePrimary`, so they still pre-empt immediately.
    const continueIncumbentCollection =
      incumbentCollection &&
      bestPrimary.isCollectionLicencePrimary === true;
    const collectionBreakOff =
      continueIncumbentCollection
        ? bestCollectionBreakOffSecondary(secondaries, tunables, false)
        : bestPrimary.permitsCollectionBreakOff === true
          ? bestCollectionBreakOffSecondary(secondaries, tunables)
          : null;
    const breakOffSecondary =
      bossBreakOff === null
        ? collectionBreakOff
        : collectionBreakOff === null
          ? bossBreakOff
          : collectionBreakOff.utility > bossBreakOff.utility
            ? collectionBreakOff
            : bossBreakOff;
    if (breakOffSecondary !== null) {
      target = breakOffSecondary;
      targetLayer = 'secondary';
      hardPrimaryBreakOff = true;
    } else {
      target = bestPrimary;
      targetLayer = 'primary';
    }
  } else if (incumbent && incumbent.layer === 'secondary') {
    // A running secondary keeps control until achieved/invalid (already gone
    // from `eligible`) or its payoff falls below the threshold.
    const payoff = incumbent.diversionPayoff ?? 0;
    if (payoff >= tunables.diversionThreshold) {
      target = incumbent;
      targetLayer = 'secondary';
    } else if (outstandingDivert) {
      target = outstandingDivert;
      targetLayer = 'secondary';
    } else {
      target = bestPrimary ?? bestSecondary;
      targetLayer = bestPrimary ? 'primary' : 'secondary';
    }
  } else if (outstandingDivert) {
    // Primaries in control (or nothing committed yet): divert opportunistically.
    target = outstandingDivert;
    targetLayer = 'secondary';
  } else {
    target = bestPrimary ?? bestSecondary;
    targetLayer = bestPrimary ? 'primary' : 'secondary';
  }

  if (target === null) {
    return {
      ...createCommitmentState(),
      switched: current.goalId !== null,
    };
  }

  // Nothing committed, or the incumbent no longer applies — commit promptly.
  if (incumbent === null) {
    return commitTwoLayer(
      target,
      targetLayer,
      targetLayer === 'secondary' ? bestPrimary?.goalId ?? null : null,
      hardPrimaryBreakOff && targetLayer === 'secondary',
    );
  }

  // The target is the incumbent — keep it, age the hold, clear the challenger.
  if (target.goalId === current.goalId) {
    return {
      goalId: current.goalId,
      heldSeconds: current.heldSeconds + step,
      challengerId: null,
      challengerSeconds: 0,
      layer: current.layer ?? 'primary',
      suspendedPrimaryId: current.suspendedPrimaryId ?? null,
      switched: false,
      ...(current.collectionLicenceDiversion === true
        ? { collectionLicenceDiversion: true }
        : {}),
    };
  }

  const incumbentLayer: GoalLayer = current.layer ?? 'primary';

  // The idle fallback is never worth soaking (AH-0MX8U1T4T006UYOG · AC1/
  // AC4): the user-visible defect was `primaryMinHoldSeconds` pinning a
  // committed `reposition` after an enemy/mineral appeared, so the bot sat
  // still with something to do. An idle incumbent has no course to protect,
  // so any real objective takes over immediately and the hold is reset.
  if (incumbent.idle === true) {
    return commitTwoLayer(
      target,
      targetLayer,
      // A suspended "primary" that was the idle fallback is not a course worth
      // resuming: a diversion entered from the idle posture returns to whatever
      // the live objective set then offers.
      targetLayer === 'secondary' && bestPrimary !== null && bestPrimary.idle !== true
        ? bestPrimary.goalId
        : null,
      hardPrimaryBreakOff && targetLayer === 'secondary',
    );
  }

  const primaryHoldSeconds =
    hardPrimaryBreakOff &&
    bestPrimary !== null &&
    bestPrimary.isCollectionLicencePrimary === true
      ? Math.max(
          tunables.primaryMinHoldSeconds,
          Math.max(0, tunables.collectionLicenceMinHoldSeconds ?? 0),
        )
      : tunables.primaryMinHoldSeconds;
  const heldLongEnough =
    current.heldSeconds >=
    (incumbentLayer === 'secondary'
      ? tunables.secondaryMinHoldSeconds
      : primaryHoldSeconds);

  // Returning from a secondary to a primary (payoff dropped) is prompt once
  // the secondary has had its minimum soak.
  if (incumbentLayer === 'secondary' && targetLayer === 'primary') {
    if (heldLongEnough) return commitTwoLayer(target, 'primary', null);
    return holdIncumbent(current, target.goalId, step);
  }

  const persisted =
    current.challengerId === target.goalId
      ? current.challengerSeconds + step
      : 0;
  // A permitted hard-primary break-off bypasses only the cross-layer utility
  // comparison (the bands order within a layer, not across); the primary's
  // minimum hold and the challenger persistence still rate-limit switching so
  // the collection licence cannot thrash (AH-0MY6201HX008YXIR).
  const outranks = hardPrimaryBreakOff
    ? true
    : target.utility >= incumbent.utility + tunables.switchMargin;
  const persistedLongEnough =
    persisted >= tunables.challengerPersistenceSeconds;

  if (outranks && heldLongEnough && persistedLongEnough) {
    // Entering (or swapping) a diversion: remember the primary to return to.
    const suspendedPrimaryId =
      targetLayer === 'secondary'
        ? incumbentLayer === 'secondary'
          ? current.suspendedPrimaryId ?? bestPrimary?.goalId ?? null
          : incumbent.goalId
        : null;
    return commitTwoLayer(
      target,
      targetLayer,
      suspendedPrimaryId,
      hardPrimaryBreakOff && targetLayer === 'secondary',
    );
  }

  return holdIncumbent(current, target.goalId, step, persisted);
}

/** Builds a "committed, hold reset" two-layer decision for `goalId`. */
function commitTwoLayer(
  target: GoalCandidate,
  layer: GoalLayer,
  suspendedPrimaryId: string | null,
  collectionLicenceDiversion = false,
): TwoLayerDecision {
  return {
    goalId: target.goalId,
    heldSeconds: 0,
    challengerId: null,
    challengerSeconds: 0,
    layer,
    suspendedPrimaryId,
    switched: true,
    ...(collectionLicenceDiversion ? { collectionLicenceDiversion: true } : {}),
  };
}

/** Holds the incumbent, ageing the hold and any active challenger. */
function holdIncumbent(
  current: CommitmentState,
  challengerId: string,
  step: number,
  challengerSeconds?: number,
): TwoLayerDecision {
  return {
    goalId: current.goalId,
    heldSeconds: current.heldSeconds + step,
    challengerId,
    challengerSeconds: challengerSeconds ?? 0,
    layer: current.layer ?? 'primary',
    suspendedPrimaryId: current.suspendedPrimaryId ?? null,
    switched: false,
    ...(current.collectionLicenceDiversion === true
      ? { collectionLicenceDiversion: true }
      : {}),
  };
}

/**
 * Committed-course bearing state for the steering fan
 * (AH-0MXROBEEW009EF79 · AC3).
 *
 * The steering fan re-picks a bearing every tick. Across a screen-edge seam
 * that re-pick can flip the committed course ("continue" vs "turn back"), so
 * the bearing chosen just before the crossing is **carried** across it while
 * the post-crossing wrapped geometry stays within the configured hysteresis
 * (`CompetentBotTunables.committedBearingToleranceRad`), bounded by
 * `postSeamCrossingWindowSeconds` and released immediately when the carried
 * bearing becomes unsafe (a genuine threat) — the same invalidation-shaped
 * rule as {@link selectCommittedGoal}'s "premise no longer holds".
 *
 * Kept in {@link BotMemory} (not a closure) so a run restart resets it with
 * every other piece of deterministic bot state. All fields are plain numbers
 * and booleans: the per-tick path updates this record in place, so the carry
 * adds no per-tick allocation and never reads a wall clock.
 */
export interface CommittedBearingState {
  /** Whether a previous decision tick has recorded a player position/bearing. */
  hasPrevious: boolean;
  /** Player position (px) on the previous decision tick, for seam detection. */
  prevX: number;
  prevY: number;
  /** Unit bearing chosen on the previous decision tick. */
  lastX: number;
  lastY: number;
  /** Whether a post-crossing hold window is currently active. */
  holding: boolean;
  /** The anchored unit bearing carried while {@link holding} is true. */
  heldX: number;
  heldY: number;
  /** Seconds elapsed since the crossing that opened the hold. */
  heldSeconds: number;
}

/** Creates a fresh, inactive committed-bearing state. */
export function createCommittedBearingState(): CommittedBearingState {
  return {
    hasPrevious: false,
    prevX: 0,
    prevY: 0,
    lastX: 0,
    lastY: 0,
    holding: false,
    heldX: 0,
    heldY: 0,
    heldSeconds: 0,
  };
}
