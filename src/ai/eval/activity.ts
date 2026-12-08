/**
 * Bot-activity measurement and idle-share harness (AH-0MX8U1SF10071ZEF).
 *
 * The evaluation harness measured survival, minerals, power-ups, kills, hit
 * rate and shots-at-nothing, but never "was the bot doing anything useful this
 * tick?". The producer's complaint — *"the AI bot is spending a lot of time
 * doing nothing"* — therefore had no pass/fail number. This module supplies it.
 *
 * ## The trace
 *
 * The arena's opt-in `measureActivity` mode samples one
 * {@link ActivitySample} per **decision tick**, from the same seam the
 * purposefulness metric consumes ({@link ./purposefulness}):
 *
 * - the committed goal id (`BotBrain.committedGoalId`) the brain selected;
 * - the flags of the resulting {@link BotSteeringIntent}: whether it drives
 *   (forward or reverse thrust), whether it holds station on an aim, and
 *   whether it is the all-false idle intent;
 * - whether an actionable target (a live enemy, asteroid, mineral or power-up)
 *   was reachable that tick.
 *
 * The arena only observes: it records the trace and changes no position, draw,
 * decision or telemetry record, so every pre-existing measurement stays
 * byte-identical.
 *
 * ## Idle
 *
 * A tick is **idle** when the committed goal is the idle fallback
 * (`reposition`) or the intent is an all-false idle intent. That is the
 * parent's documented definition: a hold-station tick that aims and fires at a
 * target is **active** ("shooting at enemies"), while drifting with no purpose
 * is not.
 *
 * ## Reachability
 *
 * The playfield is a closed torus, so every live body is reachable given the
 * run's time; a target is *reachable* exactly when it exists in the snapshot.
 * An **empty screen** — between waves, during the spawn animation — is the
 * only window in which none of the three activities is possible, which is the
 * complement this predicate exposes. `idleWhileActionableTicks` is therefore
 * the count of ticks the bot drifted while it could have been collecting or
 * fighting.
 *
 * ## Determinism
 *
 * Everything is a pure function of the sampled trace and the injected tick
 * duration — no wall clock, no `Math.random` — so the same seed produces a
 * byte-identical summary and the recorded baseline is reproducible.
 *
 * @module src/ai/eval/activity
 */

import type { BotSteeringIntent } from '../botDecision';
import { createCompetentBotBrain } from '../framework/competent';
import {
  AIM_ACCURACY_DT,
  AIM_ACCURACY_SEEDS,
  AIM_ACCURACY_TICKS,
} from './aimAccuracy';
import { runArena } from './arena';

/** The activity buckets the summary splits ticks into. */
export type ActivityKind =
  | 'collect-mineral'
  | 'collect-power-up'
  | 'engage-enemy'
  | 'engage-boss'
  | 'engage-asteroid'
  | 'survive-evade'
  | 'reposition'
  | 'other';

/**
 * Every activity bucket, in the documented report order. Iterating this list
 * is how the summary keeps a stable key order (and therefore byte-identical
 * JSON) without relying on object insertion order from the trace.
 */
export const ACTIVITY_KINDS: readonly ActivityKind[] = Object.freeze([
  'collect-mineral',
  'collect-power-up',
  'engage-enemy',
  'engage-boss',
  'engage-asteroid',
  'survive-evade',
  'reposition',
  'other',
]);

/**
 * The documented goal → activity mapping. A goal id the map does not know
 * (custom content, a future goal, an uncommitted brain) is `other` rather than
 * being silently folded into an existing bucket.
 *
 * `secure-life` — the Extra Life pickup — is a power-up collection: it is the
 * same "collect a pickup" activity, not a separate posture.
 */
const GOAL_ACTIVITY: Readonly<Record<string, ActivityKind>> = Object.freeze({
  'collect-mineral': 'collect-mineral',
  'collect-powerup': 'collect-power-up',
  'secure-life': 'collect-power-up',
  'engage-enemy': 'engage-enemy',
  'engage-boss': 'engage-boss',
  'engage-asteroid': 'engage-asteroid',
  survive: 'survive-evade',
  reposition: 'reposition',
});

/** One per-decision-tick activity sample. */
export interface ActivitySample {
  /** The committed goal id this tick (`null` when none was committed). */
  readonly committedGoalId: string | null;
  /**
   * Whether the resulting intent requested **drive**: forward or reverse
   * thrust.
   */
  readonly thrust: boolean;
  /**
   * Whether the resulting intent requested **hold station**: no forward or
   * reverse thrust while its weapon axis was on a target (`intent.aim`).
   * Hold-station while firing is an active engagement, not idling.
   */
  readonly holdStation: boolean;
  /**
   * Whether the resulting intent was the all-false idle intent (no direction,
   * no drive, no aim) — the parent's second idleness condition.
   */
  readonly idleIntent: boolean;
  /**
   * Whether at least one live enemy, asteroid, mineral or power-up was
   * reachable this tick. On the closed torus any live body is reachable; an
   * empty screen is the only false case.
   */
  readonly actionableTargetReachable: boolean;
}

/** The scalar counts behind an {@link ActivitySummary}. */
export type ActivityCounts = Readonly<Record<ActivityKind, number>>;

/** A run's activity mix. */
export interface ActivitySummary {
  /** Decision ticks sampled. */
  readonly ticks: number;
  /** Ticks spent idle (the idle fallback or an all-false intent). */
  readonly idleTicks: number;
  /** `idleTicks / ticks`, 4 dp (`0` for an empty trace). */
  readonly idleShare: number;
  /**
   * Idle ticks that occurred while at least one enemy, mineral or power-up was
   * reachable — the defect number the later invariant asserts on.
   */
  readonly idleWhileActionableTicks: number;
  /** Ticks spent holding station on an aim (firing while not driving). */
  readonly holdStationTicks: number;
  /** Raw tick counts per activity bucket. */
  readonly counts: ActivityCounts;
  /** `counts[kind] / ticks` per bucket, 4 dp; the shares sum to ~1. */
  readonly activeShare: ActivityCounts;
  /** Longest consecutive idle run, in seconds. */
  readonly longestIdleStreakSeconds: number;
  /** Longest consecutive idle-while-actionable run, in seconds. */
  readonly longestIdleWhileActionableStreakSeconds: number;
}

/** One seed's activity summary; the per-run report's leaf shape. */
export interface ActivityRunReport extends ActivitySummary {
  readonly seed: number;
}

/** The whole harness report — the shape the pinned fixture records. */
export interface ActivityReport {
  /** The documented seed list the report was measured over. */
  readonly seeds: readonly number[];
  /** Ticks per run. */
  readonly ticks: number;
  /** Fixed simulation step, seconds. */
  readonly dt: number;
  /** One summary per documented seed, in seed order. */
  readonly runs: readonly ActivityRunReport[];
  /** Every run folded into one summary. */
  readonly pooled: ActivitySummary;
}

/** The documented seed list, shared with the aim-accuracy matrix. */
export const ACTIVITY_SEEDS: readonly number[] = AIM_ACCURACY_SEEDS;

/** Ticks per run: the documented 30 simulated seconds at 60 Hz. */
export const ACTIVITY_TICKS = AIM_ACCURACY_TICKS;

/** Fixed simulation step (seconds): 60 Hz, the arena's default. */
export const ACTIVITY_DT = AIM_ACCURACY_DT;

/**
 * The documented reaction window (seconds) for the never-idle invariant
 * (AH-0MX8U1T4T006UYOG · AC2).
 *
 * A committed idle posture is allowed to survive at most one human reaction
 * (`reactionTimeMs = 250`, the arena/harness control cadence) when a target is
 * actionable: the bot commits to an active goal essentially immediately, so
 * `idleWhileActionableTicks` is `0` and the longest
 * idle-while-actionable streak is bounded by this window. Idle time while
 * *nothing* is actionable (an empty screen between waves) is the legitimate
 * case and may legitimately be longer; the invariant only bounds the
 * actionable case.
 */
export const IDLE_REACTION_WINDOW_SECONDS = 0.25;

/** Reported precision: 4 decimal places, the harness convention. */
const REPORT_PRECISION = 1e4;

/** Rounds a reported rate/share to the harness's 4 dp. */
function roundReported(value: number): number {
  return Math.round(value * REPORT_PRECISION) / REPORT_PRECISION;
}

/** Resolves the activity bucket for a committed goal id. */
export function classifyActivity(committedGoalId: string | null): ActivityKind {
  if (committedGoalId === null) return 'other';
  return GOAL_ACTIVITY[committedGoalId] ?? 'other';
}

/** Whether the intent is the all-false idle intent (no direction, drive or aim). */
export function isIdleSteeringIntent(intent: BotSteeringIntent): boolean {
  return (
    intent.up !== true &&
    intent.down !== true &&
    intent.left !== true &&
    intent.right !== true &&
    intent.dirX === 0 &&
    intent.dirY === 0 &&
    intent.thrust !== true &&
    intent.reverse !== true &&
    intent.aim !== true
  );
}

/** Whether the intent requests forward or reverse drive. */
export function drivesIntent(intent: BotSteeringIntent): boolean {
  return intent.thrust === true || intent.reverse === true;
}

/**
 * Whether the intent holds station on an aim: the weapon axis is on a target
 * and no thruster is requested. This is the posture the parent explicitly
 * classes as active ("shooting at enemies").
 */
export function holdsStationIntent(intent: BotSteeringIntent): boolean {
  return intent.aim === true && !drivesIntent(intent);
}

/**
 * Whether an actionable target is reachable.
 *
 * The arena is a closed torus, so any live body on the field is reachable
 * given the run's time. Reachability is therefore the complement of an empty
 * screen: the only window in which collecting, shooting or evading is
 * impossible.
 */
export function isActionableTargetReachable(field: {
  readonly enemies: number;
  readonly minerals: number;
  readonly powerUps: number;
}): boolean {
  return field.enemies > 0 || field.minerals > 0 || field.powerUps > 0;
}

/** An all-zero count map in the documented bucket order. */
function emptyCounts(): Record<ActivityKind, number> {
  const counts = {} as Record<ActivityKind, number>;
  for (const kind of ACTIVITY_KINDS) counts[kind] = 0;
  return counts;
}

/** Divides a count map by the tick total, rounded to 4 dp. */
function sharesOf(
  counts: ActivityCounts,
  ticks: number,
): ActivityCounts {
  const shares = {} as Record<ActivityKind, number>;
  for (const kind of ACTIVITY_KINDS) {
    shares[kind] = ticks > 0 ? roundReported(counts[kind] / ticks) : 0;
  }
  return shares;
}

/**
 * Summarises an activity trace into the run's activity mix.
 *
 * @param samples — one sample per decision tick, in time order.
 * @param dt — seconds between consecutive decision ticks (the injected tick
 *   duration). Streaks are reported in seconds from this value.
 */
export function summariseActivity(
  samples: readonly ActivitySample[],
  dt: number,
): ActivitySummary {
  const ticks = samples.length;
  const tickSeconds = Number.isFinite(dt) && dt > 0 ? dt : 0;
  const counts = emptyCounts();
  let idleTicks = 0;
  let idleWhileActionableTicks = 0;
  let holdStationTicks = 0;
  let idleStreak = 0;
  let idleWhileActionableStreak = 0;
  let longestIdleStreak = 0;
  let longestIdleWhileActionableStreak = 0;

  for (const sample of samples) {
    const kind = classifyActivity(sample.committedGoalId);
    counts[kind] += 1;
    if (sample.holdStation) holdStationTicks += 1;

    // The parent's documented definition: the idle fallback goal or an
    // all-false intent. A hold-station aim is not idle (it is firing).
    const idle = kind === 'reposition' || sample.idleIntent === true;
    if (!idle) {
      idleStreak = 0;
      idleWhileActionableStreak = 0;
      continue;
    }

    idleTicks += 1;
    idleStreak += 1;
    longestIdleStreak = Math.max(longestIdleStreak, idleStreak);
    if (sample.actionableTargetReachable) {
      idleWhileActionableTicks += 1;
      idleWhileActionableStreak += 1;
      longestIdleWhileActionableStreak = Math.max(
        longestIdleWhileActionableStreak,
        idleWhileActionableStreak,
      );
    } else {
      idleWhileActionableStreak = 0;
    }
  }

  return {
    ticks,
    idleTicks,
    idleShare: ticks > 0 ? roundReported(idleTicks / ticks) : 0,
    idleWhileActionableTicks,
    holdStationTicks,
    counts,
    activeShare: sharesOf(counts, ticks),
    longestIdleStreakSeconds: roundReported(longestIdleStreak * tickSeconds),
    longestIdleWhileActionableStreakSeconds: roundReported(
      longestIdleWhileActionableStreak * tickSeconds,
    ),
  };
}

/**
 * Folds several run summaries into one pooled summary. Counts and idle totals
 * add; shares are recomputed over the pooled tick total; streaks take the
 * longest observed run.
 */
export function foldActivitySummaries(
  summaries: readonly ActivitySummary[],
): ActivitySummary {
  const counts = emptyCounts();
  let ticks = 0;
  let idleTicks = 0;
  let idleWhileActionableTicks = 0;
  let holdStationTicks = 0;
  let longestIdle = 0;
  let longestIdleWhileActionable = 0;
  for (const summary of summaries) {
    ticks += summary.ticks;
    idleTicks += summary.idleTicks;
    idleWhileActionableTicks += summary.idleWhileActionableTicks;
    holdStationTicks += summary.holdStationTicks;
    for (const kind of ACTIVITY_KINDS) counts[kind] += summary.counts[kind];
    longestIdle = Math.max(longestIdle, summary.longestIdleStreakSeconds);
    longestIdleWhileActionable = Math.max(
      longestIdleWhileActionable,
      summary.longestIdleWhileActionableStreakSeconds,
    );
  }
  return {
    ticks,
    idleTicks,
    idleShare: ticks > 0 ? roundReported(idleTicks / ticks) : 0,
    idleWhileActionableTicks,
    holdStationTicks,
    counts,
    activeShare: sharesOf(counts, ticks),
    longestIdleStreakSeconds: roundReported(longestIdle),
    longestIdleWhileActionableStreakSeconds: roundReported(
      longestIdleWhileActionable,
    ),
  };
}

/**
 * Runs the whole documented matrix — the shipped competent brain over the
 * documented seeds, 1 800 ticks each, on the shipped seeded skirmish — and
 * folds each run's activity trace into the report the fixture pins.
 *
 * The skirmish is the scenario the producer watches (default mineral,
 * power-up, enemy and asteroid density), so the baseline covers the full
 * activity mix rather than a single class's duel. The matrix reuses the
 * documented seed list and tick budget, so a later regression guard can assert
 * on this measurement without a second sweep.
 */
export function runActivity(): ActivityReport {
  const runs: ActivityRunReport[] = [];
  for (const seed of ACTIVITY_SEEDS) {
    const brain = createCompetentBotBrain();
    const arena = runArena(brain, {
      seed,
      ticks: ACTIVITY_TICKS,
      dt: ACTIVITY_DT,
      measureActivity: true,
    });
    runs.push({
      seed,
      ...summariseActivity(arena.activitySamples ?? [], ACTIVITY_DT),
    });
  }
  return {
    seeds: [...ACTIVITY_SEEDS],
    ticks: ACTIVITY_TICKS,
    dt: ACTIVITY_DT,
    runs,
    pooled: foldActivitySummaries(runs),
  };
}
