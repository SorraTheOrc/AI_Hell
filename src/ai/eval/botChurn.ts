/**
 * Campaign **churn / purposefulness measurement harness**
 * (AH-0MWXMI93200916Z7 · AC1/AC6).
 *
 * ## Why this exists
 *
 * The producer's "the bot oscillates too much" objection (AH-0MWJ1680Z001QYV2)
 * is guarded by two pure metrics that already live in this directory: the
 * purposefulness fold over the committed-goal trace (`./purposefulness`) and
 * the turn-churn fold over the resolved ship input (`./turnChurn`). Both were
 * only ever exercised by unit/integration tests on synthetic scenarios, so the
 * campaign the bot actually flies had no recorded churn counters — and the
 * opportunistic-collection work (AH-0MWXMI93200916Z7) needs a before/after
 * churn figure on the *same seeded campaign runs* as the power-up/collection
 * measurement.
 *
 * This module closes that gap. It flies the shipped competent brain over the
 * shipped full campaign in the arena's observation-only trace modes
 * (`measureActivity` for the committed-goal trace,
 * `measureControlInputs` for the resolved turn/thrust trace) and folds the two
 * traces into the counters the acceptance criteria name:
 *
 * - **collect** — `powerUps`, `enemiesDestroyed`, `avoidableHits`, `minerals`,
 *   `mineralsPerMinute`, taken from the balance report's own definitions so the
 *   figures are directly comparable with the recorded baseline aggregate;
 * - **purposefulness** — committed-goal switch rate and mean hold;
 * - **turn churn** — turn duty cycle, turn flips, turn reversals, forward
 *   toggles, reverse presses.
 *
 * The **pre-change arm** is flown by the same code with the documented
 * kill-switch tunables zeroed (`opportunisticProximityWeight = 0`,
 * `enemyThreatPressureWeight = 0`, `onRouteDiversionWeight = 0`), which the
 * competent framework documents as reproducing the pre-change payoff and
 * urgency exactly — so the before/after comparison is one harness, two arms,
 * identical seeds.
 *
 * Everything is deterministic: the arena is seeded, the folds are pure and the
 * module reads no clock.
 *
 * @module src/ai/eval/botChurn
 */

import { createCompetentBotBrain } from '../framework/competent';
import type { CompetentBotTunables } from '../framework/competent/tunables';
import type { BotHumanInputTunables } from '../botHumanLike';
import type { ActivitySample } from './activity';
import { runArena } from './arena';
import { extractBalanceStats } from './metrics';
import type { BalanceRunStats } from './types';
import {
  summariseCommitments,
  type PurposefulnessSummary,
} from './purposefulness';
import {
  summariseTurnChurn,
  type TurnChurnSummary,
  type TurnInputSample,
} from './turnChurn';
import type { ArenaControlSample } from './types';

/** Seeds the documented measurement uses (the balance baseline's seeds). */
export const BOT_CHURN_SEEDS: readonly number[] = Object.freeze([1, 2, 3]);

/** Ticks per run: the batch campaign's five simulated minutes at 60 Hz. */
export const BOT_CHURN_TICKS = 18_000;

/** Fixed simulation step (seconds): 60 Hz, matching the arena default. */
export const BOT_CHURN_DT = 1 / 60;

/**
 * The turn-churn counters AC6 compares, in documented order. Kept as a list so
 * the regression guard, the pooled report and the CLI table cannot drift.
 */
export const BOT_CHURN_TURN_COUNTERS = Object.freeze([
  'turnDutyCycle',
  'turnFlips',
  'turnReversals',
  'forwardToggles',
  'reversePresses',
] as const);

/** The purposefulness counters AC6 compares, in documented order. */
export const BOT_CHURN_PURPOSEFULNESS_COUNTERS = Object.freeze([
  'goalSwitchRate',
  'meanHoldSeconds',
] as const);

/**
 * The collection/combat counters AC5 compares, in documented order
 * (AH-0MXLSW8A6009B3KE): more minerals are required, while enemies destroyed
 * and avoidable hits must stay within the churn tolerance.
 */
export const BOT_CHURN_COLLECTION_COUNTERS = Object.freeze([
  'minerals',
  'enemiesDestroyed',
  'avoidableHits',
] as const);

/** One collection/combat counter name. */
export type BotChurnCollectionCounter =
  (typeof BOT_CHURN_COLLECTION_COUNTERS)[number];
/**
 * The **turn-press** counters the press-cadence guard reads (AH-0MXLSTZFM0086W20 ·
 * AC3/AC4), in documented order.
 *
 * Kept separate from {@link BOT_CHURN_TURN_COUNTERS} on purpose: those are the
 * producer-re-baselined churn counters compared with the documented
 * {@link CHURN_TURN_COUNTER_TOLERANCE}, while these describe the *shape* of an
 * individual key press (how short, how long, how many). The press-cadence
 * guard asserts them against the recorded pre-change baseline
 * ({@link PRE_CHANGE_PRESS_BASELINE}) rather than through the tolerance
 * comparison, because a press below a human tap is a defect at any count.
 */
export const BOT_CHURN_PRESS_COUNTERS = Object.freeze([
  'turnPresses',
  'turnPressMeanSeconds',
  'turnPressMinSeconds',
  'turnShortPresses',
] as const);

/** One turn-press counter name. */
export type BotChurnPressCounter =
  (typeof BOT_CHURN_PRESS_COUNTERS)[number];

/**
 * The recorded **pre-change** turn-press figures for the shipped `Default`
 * preset (seeds `1/2/3`, 18 000 ticks), measured on the branch base before the
 * turn-press floor and re-press cooldown landed (AH-0MXLSTZFM0086W20 · AC4).
 *
 * The seeded regression guard flies the same sweep with the shipped preset and
 * requires the candidate to beat every number here: fewer `turnPresses` and
 * `turnReversals`, **zero** presses under `SHORT_TURN_PRESS_MS`, and a mean
 * press at or above the press floor. The full before/after table lives in
 * `docs/BOT_FRAMEWORK.md` §9.1.
 */
export const PRE_CHANGE_PRESS_BASELINE = Object.freeze({
  turnPresses: 588.6667,
  turnReversals: 196.6667,
  turnPressMeanSeconds: 0.3404,
  turnPressMinSeconds: 0.0167,
  turnShortPresses: 152.3333,
});

/** One turn-churn counter name. */
export type BotChurnTurnCounter = (typeof BOT_CHURN_TURN_COUNTERS)[number];

/** One purposefulness counter name. */
export type BotChurnPurposefulnessCounter =
  (typeof BOT_CHURN_PURPOSEFULNESS_COUNTERS)[number];

/** The collection/combat figures recorded alongside the churn counters. */
export interface BotChurnCollection {
  /** Power-ups (weapon upgrades included) collected. */
  readonly powerUps: number;
  /** Enemies destroyed (all archetypes). */
  readonly enemiesDestroyed: number;
  /** Hits the harness scores as avoidable. */
  readonly avoidableHits: number;
  /** Gross minerals collected into the hold (the balance report's figure). */
  readonly minerals: number;
  /** Gross minerals collected per simulated minute. */
  readonly mineralsPerMinute: number;
}

/** The purposefulness counters AC6 compares. */
export interface BotChurnPurposefulness {
  /** Committed-goal switches per second. */
  readonly goalSwitchRate: number;
  /** Mean time (seconds) a committed goal was held. */
  readonly meanHoldSeconds: number;
  /** Total committed-goal switches observed (context, not compared). */
  readonly goalSwitches: number;
}

/** One seeded run's churn measurement. */
export interface BotChurnRunRow {
  readonly seed: number;
  readonly collection: BotChurnCollection;
  readonly purposefulness: BotChurnPurposefulness;
  readonly turnChurn: TurnChurnSummary;
}

/** The seed-averaged measurement (the figures recorded in the work item). */
export interface BotChurnPooled {
  readonly collection: BotChurnCollection;
  readonly purposefulness: BotChurnPurposefulness;
  readonly turnChurn: Readonly<Record<BotChurnTurnCounter, number>>;
  /** Turn-press shape counters (AH-0MXLSTZFM0086W20 · AC3/AC4). */
  readonly press: Readonly<Record<BotChurnPressCounter, number>>;
}

/** The whole report: per-seed rows plus the pooled means. */
export interface BotChurnReport {
  readonly seeds: readonly number[];
  readonly ticks: number;
  readonly dt: number;
  readonly runs: readonly BotChurnRunRow[];
  readonly pooled: BotChurnPooled;
}

/** One counter that rose in the candidate arm. */
export interface BotChurnRegression {
  /** Which counter family the key belongs to. */
  readonly group: 'collection' | 'purposefulness' | 'turnChurn';
  /** The counter name. */
  readonly key:
    | BotChurnTurnCounter
    | BotChurnPurposefulnessCounter
    | BotChurnCollectionCounter;
  /** The pre-change arm's pooled value. */
  readonly baseline: number;
  /** The candidate arm's pooled value. */
  readonly candidate: number;
}

/** Options for {@link measureBotChurn}. */
export interface BotChurnOptions {
  /** Seeds to fly (default {@link BOT_CHURN_SEEDS}). */
  readonly seeds?: readonly number[];
  /** Ticks per run (default {@link BOT_CHURN_TICKS}). */
  readonly ticks?: number;
  /** Simulation step in seconds (default {@link BOT_CHURN_DT}). */
  readonly dt?: number;
  /**
   * Competent tunable overrides for the arm. The pre-change arm passes the two
   * kill switches (`opportunisticProximityWeight: 0`,
   * `enemyThreatPressureWeight: 0`); omit for the shipped brain.
   */
  readonly tunables?: Partial<CompetentBotTunables>;
  /**
   * Human-input governor overrides for the arm (AH-0MXLSTZFM0086W20). The
   * AC4 guard flies the shipped `Default` bot-tuning preset's `human` block
   * here; omit to fly the compiled factory defaults.
   */
  readonly humanInput?: Partial<BotHumanInputTunables>;
  /**
   * Supply the campaign's running timed-wave clock to the policy snapshot
   * (AH-0MY6201HX008YXIR): the arena campaign normally hands the bot
   * `wave: null`, so the collection licence — which requires a timed wave —
   * could not be measured without it. Opt-in so every pre-change churn arm
   * stays byte-identical.
   */
  readonly waveClock?: boolean;
}

/** The pre-change arm's kill switches (documented by the payoff/urgency code). */
export const PRE_CHANGE_KILL_SWITCHES = Object.freeze({
  opportunisticProximityWeight: 0,
  enemyThreatPressureWeight: 0,
  onRouteDiversionWeight: 0,
  collectionLicenceBodyThreshold: 0,
}) as Partial<CompetentBotTunables>;

/** Rounds a pooled mean to four decimals (the harness reporting convention). */
function roundMean(value: number): number {
  return Math.round(value * 1e4) / 1e4;
}

/** Mean of a numeric series (`0` for an empty series). */
function mean(values: readonly number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/**
 * Maps the arena's resolved control trace onto the turn-churn fold's input.
 *
 * The arena records the governor's resolved `AsteroidsInput` (`turn` −1/0/+1,
 * `thrust`, `reverse`); the fold wants the three key booleans. The mapping is
 * exhaustive, so a held key can never be dropped.
 *
 * @param samples — one resolved control sample per simulated tick.
 */
export function turnSamplesFromControl(
  samples: readonly ArenaControlSample[],
): TurnInputSample[] {
  return samples.map((sample) => ({
    turnLeft: sample.turn === -1,
    turnRight: sample.turn === 1,
    forward: sample.thrust === true,
    reverse: sample.reverse === true,
  }));
}

/**
 * Folds one run's observation traces into the AC6 counters.
 *
 * Pure: no clock, no I/O, no randomness, so the same traces always produce the
 * same row.
 *
 * @param input — the run's seed, committed-goal trace, control trace, balance
 *   statistics (the collection figures), the traced duration and the tick
 *   duration.
 */
export function summariseBotChurnRun(input: {
  readonly seed: number;
  readonly activitySamples: readonly ActivitySample[];
  readonly controlInputs: readonly ArenaControlSample[];
  readonly stats: BalanceRunStats;
  readonly durationSeconds: number;
  readonly dt: number;
}): BotChurnRunRow {
  const commitments = summariseCommitments(
    input.activitySamples.map((sample) => ({
      committedGoalId: sample.committedGoalId,
    })),
    input.dt,
  );
  const turnChurn = summariseTurnChurn(
    turnSamplesFromControl(input.controlInputs),
    input.dt,
  );
  const enemiesDestroyed = Object.values(input.stats.enemiesKilledByArchetype).reduce(
    (sum, killed) => sum + killed,
    0,
  );
  const minutes = input.durationSeconds / 60;
  return {
    seed: input.seed,
    collection: {
      powerUps: input.stats.powerUpsCollected,
      enemiesDestroyed,
      avoidableHits: input.stats.avoidableHits,
      minerals: input.stats.mineralsCollected,
      mineralsPerMinute:
        minutes > 0
          ? roundMean(input.stats.mineralsCollected / minutes)
          : 0,
    },
    purposefulness: {
      goalSwitchRate: commitments.goalSwitchRate,
      meanHoldSeconds: commitments.meanHoldSeconds,
      goalSwitches: commitments.goalSwitches,
    },
    turnChurn,
  };
}

/** Folds the per-seed rows into the seed-averaged figures. */
export function poolBotChurnRows(
  runs: readonly BotChurnRunRow[],
): BotChurnPooled {
  const collectionOf = (
    pick: (row: BotChurnRunRow) => number,
  ): number => roundMean(mean(runs.map(pick)));
  return {
    collection: {
      powerUps: collectionOf((row) => row.collection.powerUps),
      enemiesDestroyed: collectionOf((row) => row.collection.enemiesDestroyed),
      avoidableHits: collectionOf((row) => row.collection.avoidableHits),
      minerals: collectionOf((row) => row.collection.minerals),
      mineralsPerMinute: collectionOf((row) => row.collection.mineralsPerMinute),
    },
    purposefulness: {
      goalSwitchRate: collectionOf((row) => row.purposefulness.goalSwitchRate),
      meanHoldSeconds: collectionOf((row) => row.purposefulness.meanHoldSeconds),
      goalSwitches: collectionOf((row) => row.purposefulness.goalSwitches),
    },
    turnChurn: {
      turnDutyCycle: collectionOf((row) => row.turnChurn.turnDutyCycle),
      turnFlips: collectionOf((row) => row.turnChurn.turnFlips),
      turnReversals: collectionOf((row) => row.turnChurn.turnReversals),
      forwardToggles: collectionOf((row) => row.turnChurn.forwardToggles),
      reversePresses: collectionOf((row) => row.turnChurn.reversePresses),
    },
    press: {
      turnPresses: collectionOf((row) => row.turnChurn.turnPresses),
      turnPressMeanSeconds: collectionOf(
        (row) => row.turnChurn.turnPressMeanSeconds,
      ),
      turnPressMinSeconds: collectionOf(
        (row) => row.turnChurn.turnPressMinSeconds,
      ),
      turnShortPresses: collectionOf((row) => row.turnChurn.turnShortPresses),
    },
  };
}

/**
 * The tolerance the AC6 guard allows on each counter family.
 *
 * The **purposefulness** counters are compared strictly: the measured campaign
 * change is a large improvement (goal-switch rate roughly halved, mean hold
 * roughly doubled) and a fall back toward the pre-change figures is exactly the
 * oscillation the producer rejected, so no noise allowance is granted.
 *
 * The **turn-churn** counters get a small relative allowance because the two
 * arms fly different games after the first diversion: a campaign run is
 * chaotic, and the measured three-seed paired spread of these counters is the
 * same order as their mean change (see `docs/BOT_FRAMEWORK.md` §9.1 for the
 * recorded before/after table and the per-seed signs). The allowance is
 * deliberately far below the change that made the producer reject the earlier
 * model — the raw press count, which is not compared at all — so a real churn
 * regression still fails.
 */
export const CHURN_TURN_COUNTER_TOLERANCE = 0.05;

/**
 * The tolerance the AC5 collection guard allows on the combat counters
 * (`minerals`, `enemiesDestroyed`, `avoidableHits`): the same 5 % relative
 * allowance as the turn-churn guard, because a campaign is chaotic and the
 * comparison runs on three seeds.
 */
export const CHURN_COMBAT_COUNTER_TOLERANCE = 0.05;

/**
 * Absolute allowance on the avoidable-hit counter, in the pooled mean's
 * units (hits per run), applied **on top of** the relative tolerance
 * (producer decision on AH-0MXLSW8A6009B3KE, 2026-12-18): a zero baseline
 * must not demand a literally perfect campaign, because a single stray hit
 * in one of three seeded campaigns is within the chaos of the run. Beyond
 * this allowance the counter still regresses.
 */
export const CHURN_AVOIDABLE_HIT_ALLOWANCE = 1;

/** Counters where a lower value is the regression (more churn / fewer kills). */
const LOWER_IS_WORSE: ReadonlySet<string> = new Set([
  'meanHoldSeconds',
  'enemiesDestroyed',
  'minerals',
]);

/**
 * Lists every AC5/AC6 counter that regressed in the candidate arm.
 *
 * - `goalSwitchRate` and the turn-churn counters regress when they **rise**;
 * - `meanHoldSeconds` regresses when it **falls** (a shorter committed hold is
 *   more switching);
 * - `minerals` and `enemiesDestroyed` regress when they fall beyond
 *   {@link CHURN_COMBAT_COUNTER_TOLERANCE} — the AC5 strict-inequality clause
 *   for `minerals` was waived by the producer on AH-0MXLSW8A6009B3KE
 *   (2026-12-18), so an equal draw passes and only a drop regresses;
 * - `avoidableHits` regresses when it rises beyond the combat tolerance or
 *   {@link CHURN_AVOIDABLE_HIT_ALLOWANCE}, whichever is larger, so a zero
 *   baseline tolerates a single stray hit.
 *
 * `turnPresses` is deliberately **not** compared — the producer re-baselined
 * the guard on the oscillation counters (heading reversals, duty cycle,
 * throttle churn) because purposeful collection turns add considered presses;
 * the raw press count is context, not a churn signal
 * (AH-0MWJ1680Z001QYV2 re-baseline, 2026-12-04).
 *
 * @param baseline — the pre-change arm's pooled figures.
 * @param candidate — the shipped arm's pooled figures.
 * @param options — tolerance overrides (defaults: strict purposefulness,
 *   {@link CHURN_TURN_COUNTER_TOLERANCE} on the turn counters,
 *   {@link CHURN_COMBAT_COUNTER_TOLERANCE} on the collection counters).
 */
export function churnRegressions(
  baseline: BotChurnPooled,
  candidate: BotChurnPooled,
  options: {
    readonly turnCounterTolerance?: number;
    readonly purposefulnessTolerance?: number;
    readonly combatCounterTolerance?: number;
  } = {},
): BotChurnRegression[] {
  const turnTolerance = Math.max(0, options.turnCounterTolerance ?? CHURN_TURN_COUNTER_TOLERANCE);
  const purposeTolerance = Math.max(0, options.purposefulnessTolerance ?? 0);
  const combatTolerance = Math.max(0, options.combatCounterTolerance ?? CHURN_COMBAT_COUNTER_TOLERANCE);
  const worse = (key: string, before: number, after: number, tolerance: number): boolean => {
    // Relative allowance, with an absolute epsilon so a zero baseline (e.g. the
    // never-pressed retro thruster) cannot be violated by floating-point noise.
    const allowed = Math.abs(before) * tolerance + 1e-9;
    return LOWER_IS_WORSE.has(key) ? after < before - allowed : after > before + allowed;
  };
  const regressions: BotChurnRegression[] = [];
  for (const key of BOT_CHURN_COLLECTION_COUNTERS) {
    const before = baseline.collection[key];
    const after = candidate.collection[key];
    // The producer-granted avoidable-hit allowance sits on top of the relative
    // tolerance, so a zero baseline tolerates one stray hit (AC5 ruling).
    const allowed =
      key === 'avoidableHits'
        ? Math.max(
            Math.abs(before) * combatTolerance + 1e-9,
            CHURN_AVOIDABLE_HIT_ALLOWANCE,
          )
        : Math.abs(before) * combatTolerance + 1e-9;
    const failed = LOWER_IS_WORSE.has(key)
      ? after < before - allowed
      : after > before + allowed;
    if (failed) {
      regressions.push({ group: 'collection', key, baseline: before, candidate: after });
    }
  }
  for (const key of BOT_CHURN_PURPOSEFULNESS_COUNTERS) {
    const before = baseline.purposefulness[key];
    const after = candidate.purposefulness[key];
    if (worse(key, before, after, purposeTolerance)) {
      regressions.push({ group: 'purposefulness', key, baseline: before, candidate: after });
    }
  }
  for (const key of BOT_CHURN_TURN_COUNTERS) {
    const before = baseline.turnChurn[key];
    const after = candidate.turnChurn[key];
    if (worse(key, before, after, turnTolerance)) {
      regressions.push({ group: 'turnChurn', key, baseline: before, candidate: after });
    }
  }
  return regressions;
}

/**
 * Flies the shipped campaign for every seed and reports the churn counters.
 *
 * Observation only: both trace modes are documented as leaving the run's
 * telemetry byte-identical, so the same seed produces the same run whether or
 * not this harness measures it.
 *
 * @param options — seeds, tick budget, step and tunable overrides.
 */
export function measureBotChurn(options: BotChurnOptions = {}): BotChurnReport {
  const seeds = options.seeds && options.seeds.length > 0
    ? [...options.seeds]
    : [...BOT_CHURN_SEEDS];
  const ticks = Math.max(1, Math.trunc(options.ticks ?? BOT_CHURN_TICKS));
  const dt = options.dt && options.dt > 0 ? options.dt : BOT_CHURN_DT;
  const runs: BotChurnRunRow[] = [];
  for (const seed of seeds) {
    const brain = createCompetentBotBrain({ tunables: options.tunables ?? {} });
    const arena = runArena(brain, {
      seed,
      ticks,
      dt,
      campaign: true,
      measureActivity: true,
      measureControlInputs: true,
      ...(options.waveClock === true ? { campaignWaveClock: true } : {}),
      ...(options.humanInput ? { humanInput: options.humanInput } : {}),
    });
    const controlInputs = arena.controlInputs ?? [];
    const activitySamples = arena.activitySamples ?? [];
    runs.push(
      summariseBotChurnRun({
        seed,
        activitySamples,
        controlInputs,
        stats: extractBalanceStats(arena.records),
        durationSeconds: Math.max(0, controlInputs.length - 1) * dt,
        dt,
      }),
    );
  }
  return {
    seeds,
    ticks,
    dt,
    runs,
    pooled: poolBotChurnRows(runs),
  };
}

/** Re-exported so a caller can compare a whole commitment summary if wanted. */
export type { PurposefulnessSummary };
