/**
 * Engagement-posture measurement (AH-0MX8U1TT60084LW7).
 *
 * ## What is measured, and why
 *
 * The activity harness (`./activity`) answers "was the bot doing something?";
 * the aim-accuracy harness (`./aimAccuracy`) answers "does a shot land?". The
 * producer's remaining complaint is narrower than either: *the bot does not
 * look like it is shooting at enemies*. Both halves of that are already
 * measurable — the committed goal says which posture the bot is in, and the
 * shared fire-line predicate (`hasFireLine`) says whether the nose, at the
 * tick's resolved facing, actually has a live enemy inside the weapon's reach
 * on its line.
 *
 * This harness folds the two together on the documented aim-accuracy matrix
 * (5 movement classes × the documented seed list, 1 800 ticks at 60 Hz) and
 * reports, per class and pooled:
 *
 * - **combat ticks** — decision ticks on which at least one live enemy was
 *   reachable. The playfield is a closed torus, so any live body is reachable;
 *   a duel matrix therefore has combat ticks on every tick.
 * - **engaged ticks** — combat ticks on which the committed goal was a combat
 *   band (`engage-enemy` / `engage-boss` / `engage-asteroid`), the intent held
 *   the aim axis, **and** the firing line met an enemy inside the ship's reach.
 *   This is the "shooting at enemies" tick.
 * - **engaged share** — `engagedTicks / combatTicks`, the posture number the
 *   regression guard asserts on.
 * - **aimed share** — combat ticks whose intent held the aim axis, whether or
 *   not the line happened to meet a body.
 * - **shots fired / hits / hit rate** and **shots at nothing** — the same
 *   numbers the accuracy and fire-discipline harnesses report, folded from the
 *   same run so a posture change cannot appear to improve by missing (or by
 *   ceasing to engage).
 * - **hold-station ticks** and **hold-station engaged ticks** — the
 *   stay-still-and-shoot posture (§9.13). A hold-station tick aimed at an
 *   enemy is shooting, never idle (AC4); the harness counts it as an engaged
 *   combat tick so the accounting is visible in the report.
 *
 * ## Observation only
 *
 * The trace is the arena's opt-in `measureEngagement` seam. Like the other
 * measurement flags it is off by default and records nothing that feeds a
 * decision: the sample is taken from the tick's own committed goal, intent and
 * resolved facing, so the same seed + config + policy produces byte-identical
 * telemetry with the option on and off.
 *
 * ## The recorded baseline and the control arm
 *
 * The pinned fixture (`engagement.baseline.json`) is the **pre-change
 * posture**: the weighted nearest/threat target choice, before the standing
 * engagement posture landed. It is reproduced exactly with
 * `preFixEngagement: true`, which flies the shipped brain with
 * `engagementPostureEnabled: false` (the feature's control arm) — so a later
 * change cannot quietly redefine "baseline", and the improvement assertion is
 * always *at least* the recorded numbers, never a re-snap of them.
 *
 * @module src/ai/eval/engagement
 */

import {
  AIM_ACCURACY_CLASSES,
  AIM_ACCURACY_DT,
  AIM_ACCURACY_SEEDS,
  AIM_ACCURACY_TICKS,
  AIM_OSCILLATION_TUNING,
  PRE_CHANGE_TURN_CADENCE,
  runAimAccuracyScenario,
  tallyAimShots,
  type AimAccuracyTally,
} from './aimAccuracy';
import type { EnemyMovementClass } from '../../core/configTypes';
import { runArena } from './arena';
import type { TelemetryRecord } from './types';
import { createCompetentBotBrain } from '../framework/competent';
import { toCompetentOverrides, toHumanOverrides } from '../tuningFields';

/** The combat goal ids a "shooting at enemies" tick may be committed to. */
export const ENGAGEMENT_COMBAT_GOALS: readonly string[] = Object.freeze([
  'engage-enemy',
  'engage-boss',
  'engage-asteroid',
]);

/** One per-decision-tick engagement sample. */
export interface EngagementSample {
  /** The committed goal id this tick (`null` when none was committed). */
  readonly committedGoalId: string | null;
  /**
   * Whether the resulting intent held the weapon axis on a target
   * (`BotSteeringIntent.aim`).
   */
  readonly aim: boolean;
  /**
   * Whether at least one live enemy was reachable this tick. On the closed
   * torus any live enemy is reachable, so this is "an enemy was on screen".
   */
  readonly enemyReachable: boolean;
  /**
   * Whether the ship's firing line — its resolved facing, at the end of the
   * tick, inside its effective weapon reach — met a live enemy.
   */
  readonly firingLineOnEnemy: boolean;
  /**
   * Whether at least one live **enemy** was inside the ship's effective weapon
   * reach this tick — the fair "it could shoot right now" denominator
   * (AH-0MX8QSRT8000GPL8). A bot that is still closing the range cannot be
   * aiming at an enemy yet, so the strict reachable-enemy share punishes
   * legitimate approach time.
   */
  readonly enemyInReach: boolean;
  /**
   * Whether the intent held station (aimed without driving). The
   * stay-still-and-shoot posture is active engagement, never idle.
   */
  readonly holdStation: boolean;
}

/** The scalar counts behind one engagement tally. */
export interface EngagementCounts {
  /** Decision ticks sampled. */
  readonly ticks: number;
  /** Ticks with at least one reachable enemy. */
  readonly combatTicks: number;
  /** Combat ticks committed to a combat band with the aim held on an enemy. */
  readonly engagedTicks: number;
  /** Combat ticks whose intent held the aim axis (whatever the line met). */
  readonly aimedTicks: number;
  /** Combat ticks with at least one live enemy inside the weapon's reach. */
  readonly inReachTicks: number;
  /** Combat ticks spent holding station (aimed without driving). */
  readonly holdStationTicks: number;
  /** Of those, the ones that were engaged (aimed at an enemy in reach). */
  readonly holdStationEngagedTicks: number;
}

/** One measured window's engagement and accuracy metrics. */
export interface EngagementTally extends EngagementCounts, AimAccuracyTally {
  /** `engagedTicks / combatTicks`, 4 dp (`0` when nothing was actionable). */
  readonly engagedShare: number;
  /** `aimedTicks / combatTicks`, 4 dp. */
  readonly aimedShare: number;
  /** `engagedTicks / inReachTicks`, 4 dp (`0` when none in reach). */
  readonly engagedShareInReach: number;
  /** Shots fired with no live body in reach on their line. */
  readonly shotsAtNothing: number;
}

/** One class + seed's measured row. */
export interface EngagementRunRow extends EngagementTally {
  readonly movementClass: EnemyMovementClass;
  readonly seed: number;
}

/** One class's pooled row (all documented seeds). */
export interface EngagementClassRow extends EngagementTally {
  readonly movementClass: EnemyMovementClass;
}

/** The whole engagement report — the shape the pinned fixture records. */
export interface EngagementReport {
  /** The documented seed list the report was measured over. */
  readonly seeds: readonly number[];
  /** The measured scenarios, in documented order. */
  readonly classes: readonly EnemyMovementClass[];
  /** Ticks per run. */
  readonly ticks: number;
  /** Fixed simulation step, seconds. */
  readonly dt: number;
  /** Whether this report measured the pre-change posture (the control arm). */
  readonly preFix: boolean;
  /** Per class + seed rows, in class-then-seed order. */
  readonly runs: readonly EngagementRunRow[];
  /** Per-class metrics, pooled over every seed. */
  readonly perClass: readonly EngagementClassRow[];
  /** Every class and seed pooled into one tally. */
  readonly pooled: EngagementTally;
}

/** Reported precision: 4 decimal places, the harness convention. */
const REPORT_PRECISION = 1e4;

/** Rounds a reported rate/share to the harness's 4 dp. */
function roundReported(value: number): number {
  return Math.round(value * REPORT_PRECISION) / REPORT_PRECISION;
}

/** Whether a committed goal id is a combat band. */
export function isCombatGoal(committedGoalId: string | null): boolean {
  return (
    committedGoalId !== null &&
    ENGAGEMENT_COMBAT_GOALS.includes(committedGoalId)
  );
}

/**
 * Whether one sample is an **engaged** combat tick: an enemy was reachable, the
 * committed goal was a combat band, the aim axis was held and the firing line
 * actually met an enemy inside reach.
 */
export function isEngagedSample(sample: EngagementSample): boolean {
  return (
    sample.enemyReachable &&
    isCombatGoal(sample.committedGoalId) &&
    sample.aim &&
    sample.firingLineOnEnemy
  );
}

/** Folds a trace into the raw engagement counts. */
export function countEngagement(
  samples: readonly EngagementSample[],
): EngagementCounts {
  let combatTicks = 0;
  let engagedTicks = 0;
  let aimedTicks = 0;
  let inReachTicks = 0;
  let holdStationTicks = 0;
  let holdStationEngagedTicks = 0;
  for (const sample of samples) {
    if (!sample.enemyReachable) continue;
    combatTicks += 1;
    if (sample.enemyInReach) inReachTicks += 1;
    const engaged = isEngagedSample(sample);
    if (engaged) engagedTicks += 1;
    if (sample.aim) aimedTicks += 1;
    if (sample.holdStation) {
      holdStationTicks += 1;
      if (engaged) holdStationEngagedTicks += 1;
    }
  }
  return {
    ticks: samples.length,
    combatTicks,
    engagedTicks,
    aimedTicks,
    inReachTicks,
    holdStationTicks,
    holdStationEngagedTicks,
  };
}

/** Combines counts with the shot tally, computing the reported shares. */
export function foldEngagement(
  counts: EngagementCounts,
  shots: AimAccuracyTally,
  shotsAtNothing: number,
): EngagementTally {
  return {
    ...counts,
    engagedShare:
      counts.combatTicks > 0
        ? roundReported(counts.engagedTicks / counts.combatTicks)
        : 0,
    aimedShare:
      counts.combatTicks > 0
        ? roundReported(counts.aimedTicks / counts.combatTicks)
        : 0,
    engagedShareInReach:
      counts.inReachTicks > 0
        ? roundReported(counts.engagedTicks / counts.inReachTicks)
        : 0,
    ...shots,
    shotsAtNothing,
  };
}

/** Sums raw counts across windows. */
function sumCounts(
  rows: readonly EngagementCounts[],
): EngagementCounts {
  const total: EngagementCounts = {
    ticks: 0,
    combatTicks: 0,
    engagedTicks: 0,
    aimedTicks: 0,
    inReachTicks: 0,
    holdStationTicks: 0,
    holdStationEngagedTicks: 0,
  };
  return rows.reduce<EngagementCounts>(
    (acc, row) => ({
      ticks: acc.ticks + row.ticks,
      combatTicks: acc.combatTicks + row.combatTicks,
      engagedTicks: acc.engagedTicks + row.engagedTicks,
      aimedTicks: acc.aimedTicks + row.aimedTicks,
      inReachTicks: acc.inReachTicks + row.inReachTicks,
      holdStationTicks: acc.holdStationTicks + row.holdStationTicks,
      holdStationEngagedTicks:
        acc.holdStationEngagedTicks + row.holdStationEngagedTicks,
    }),
    total,
  );
}

/**
 * Runs the documented aim-accuracy matrix with the engagement trace on, and
 * folds each run into the report the fixture pins.
 *
 * @param options — omit to measure the shipped posture.
 *   `preFixEngagement: true` flies the **pre-change** target choice
 *   (`engagementPostureEnabled: false`), the control arm the pinned fixture was
 *   recorded from; every other shipped default stays live, so the two arms
 *   differ in the engagement posture alone.
 */
export function runEngagement(
  options: { readonly preFixEngagement?: boolean } = {},
): EngagementReport {
  const runs: EngagementRunRow[] = [];
  const countsByClass = new Map<EnemyMovementClass, EngagementCounts[]>();
  const shotsByClass = new Map<EnemyMovementClass, AimAccuracyTally[]>();
  const nothingByClass = new Map<EnemyMovementClass, number[]>();
  const allCounts: EngagementCounts[] = [];
  const allShots: AimAccuracyTally[] = [];
  let allShotsAtNothing = 0;
  for (const movementClass of AIM_ACCURACY_CLASSES) {
    const classCounts: EngagementCounts[] = [];
    const classShots: AimAccuracyTally[] = [];
    const classNothing: number[] = [];
    for (const seed of AIM_ACCURACY_SEEDS) {
      const result = runAimAccuracyScenario(movementClass, seed, {
        measureAimShots: true,
        measureEngagement: true,
        // The posture ships off in the compiled factory defaults (so every
        // pre-change measurement stays byte-identical); the shipped game and
        // gyms fly the `Default` preset, which turns it on. The shipped arm
        // therefore turns it on explicitly; the control arm leaves it off.
        ...(options.preFixEngagement === true
          ? { preFixEngagement: true }
          : { overrides: { competent: { engagementPostureEnabled: true } } }),
      });
      const counts = countEngagement(result.engagementSamples ?? []);
      const shots = tallyAimShots(result.aimShots ?? []);
      const shotsAtNothing = result.shotsAtNothing ?? 0;
      runs.push({
        movementClass,
        seed,
        ...foldEngagement(counts, shots, shotsAtNothing),
      });
      classCounts.push(counts);
      classShots.push(shots);
      classNothing.push(shotsAtNothing);
    }
    countsByClass.set(movementClass, classCounts);
    shotsByClass.set(movementClass, classShots);
    nothingByClass.set(movementClass, classNothing);
    allCounts.push(...classCounts);
    allShots.push(...classShots);
    allShotsAtNothing += classNothing.reduce((sum, value) => sum + value, 0);
  }
  return {
    seeds: [...AIM_ACCURACY_SEEDS],
    classes: [...AIM_ACCURACY_CLASSES],
    ticks: AIM_ACCURACY_TICKS,
    dt: AIM_ACCURACY_DT,
    preFix: options.preFixEngagement === true,
    runs,
    perClass: AIM_ACCURACY_CLASSES.map((movementClass) => {
      const counts = sumCounts(countsByClass.get(movementClass) ?? []);
      const shots = sumShots(shotsByClass.get(movementClass) ?? []);
      const nothing = (nothingByClass.get(movementClass) ?? []).reduce(
        (sum, value) => sum + value,
        0,
      );
      return { movementClass, ...foldEngagement(counts, shots, nothing) };
    }),
    pooled: foldEngagement(
      sumCounts(allCounts),
      sumShots(allShots),
      allShotsAtNothing,
    ),
  };
}

/**
 * Sums per-window shot tallies, recomputing the pooled rate from the summed
 * counts (never by averaging rates, which would weight a quiet window the same
 * as a busy one).
 */
function sumShots(tallies: readonly AimAccuracyTally[]): AimAccuracyTally {
  let shotsFired = 0;
  let shotsHit = 0;
  let missCount = 0;
  let missTotal = 0;
  for (const tally of tallies) {
    shotsFired += tally.shotsFired;
    shotsHit += tally.shotsHit;
    const misses = tally.shotsFired - tally.shotsHit;
    if (misses > 0) {
      missCount += misses;
      missTotal += tally.meanMissDistance * misses;
    }
  }
  return {
    shotsFired,
    shotsHit,
    hitRate: shotsFired > 0 ? roundReported(shotsHit / shotsFired) : 0,
    meanMissDistance: missCount > 0 ? roundReported(missTotal / missCount) : 0,
  };
}

/**
 * The **shipped-configuration** engagement harness
 * (AH-0MX8QSRT8000GPL8 audit rejection).
 *
 * The duel-matrix harness above deliberately flies the *compiled defaults*
 * (the pinned baseline is a property of the code, not of a designer preset).
 * The producer, however, watches the game, which flies the `Default` preset on
 * the seeded skirmish. Measuring only the compiled defaults hid a real defect:
 * on the shipped configuration the bot held `engage-enemy` with `aim` set on
 * ~99 % of ticks while the firing line met an enemy on ~6 % of them, because
 * the safety fan traded the firing axis away for clearance and dodges. This
 * harness measures the configuration the producer actually sees, on the same
 * documented seeded matrix as the activity harness.
 *
 * It is the same observation-only seam (`measureEngagement` +
 * `measureAimShots`), with the shipped preset's competent **and** human
 * tunables applied — the ship is flown by the same governor the game uses.
 */

/** The documented seeds, shared with the activity harness. */
export const SHIPPED_SKIRMISH_SEEDS: readonly number[] = Object.freeze([
  1, 7, 42,
]);

/** Ticks per run: 30 simulated seconds at 60 Hz (the eval window). */
export const SHIPPED_SKIRMISH_TICKS = 1_800;

/** Fixed simulation step (seconds). */
export const SHIPPED_SKIRMISH_DT = 1 / 60;

/** One measured window's shipped-configuration tally. */
export interface ShippedSkirmishTally extends EngagementTally {
  /** Share of hold-station ticks whose firing line met an enemy, 4 dp. */
  readonly holdStationEngagedRate: number;
  /** `player_hit` events: how many times the hull was struck. */
  readonly playerHits: number;
  /** `player_death` events. */
  readonly playerDeaths: number;
  /** Whether the measured arm flew the aim lock (`aimLockEnabled`). */
  readonly aimLock: boolean;
}

/** One seed's row. */
export interface ShippedSkirmishRunRow extends ShippedSkirmishTally {
  readonly seed: number;
}

/** The whole shipped-configuration report. */
export interface ShippedSkirmishReport {
  readonly seeds: readonly number[];
  readonly ticks: number;
  readonly dt: number;
  /** True for the shipped arm, false for the pre-aim-lock control arm. */
  readonly aimLock: boolean;
  readonly runs: readonly ShippedSkirmishRunRow[];
  readonly pooled: ShippedSkirmishTally;
}

/** Counts the hull-strike and death events in a run's telemetry. */
function countPlayerHits(records: readonly TelemetryRecord[]): {
  hits: number;
  deaths: number;
} {
  let hits = 0;
  let deaths = 0;
  for (const record of records) {
    if (record.kind !== 'event') continue;
    if (record.event === 'player_hit') hits += 1;
    else if (record.event === 'player_death') deaths += 1;
  }
  return { hits, deaths };
}

/** Folds raw shipped-skirmish counts into the reported tally. */
function foldShippedSkirmish(
  counts: EngagementCounts,
  shots: AimAccuracyTally,
  shotsAtNothing: number,
  playerHits: number,
  playerDeaths: number,
  aimLock: boolean,
): ShippedSkirmishTally {
  return {
    ...foldEngagement(counts, shots, shotsAtNothing),
    holdStationEngagedRate:
      counts.holdStationTicks > 0
        ? roundReported(
            counts.holdStationEngagedTicks / counts.holdStationTicks,
          )
        : 0,
    playerHits,
    playerDeaths,
    aimLock,
  };
}

/**
 * Runs the shipped configuration on the seeded skirmish and reports the
 * engagement posture the producer sees.
 *
 * @param options — `aimLock: false` flies the **pre-aim-lock control arm**
 *   (the same preset with `aimLockEnabled` off), which is the posture the
 *   recorded control fixture was measured from. Omitted/`true` flies the
 *   shipped posture.
 */
export function runShippedSkirmishEngagement(
  options: { readonly aimLock?: boolean } = {},
): ShippedSkirmishReport {
  const aimLock = options.aimLock !== false;
  const competent = toCompetentOverrides(AIM_OSCILLATION_TUNING);
  const human = toHumanOverrides(AIM_OSCILLATION_TUNING);
  if (!aimLock) {
    // The control arm is a recorded pre-change observation, so it pins the
    // turn-key cadence it was measured with (AH-0MXLSTZFM0086W20).
    Object.assign(human, PRE_CHANGE_TURN_CADENCE);
    // It predates the bounded hazard-kite correction (AH-0MY8QWVK20045ADQ)
    // too, so it keeps the unlimited pre-change kite the fixture recorded.
    competent.reverseKiteBurstMs = 0;
  }
  const runs: ShippedSkirmishRunRow[] = [];
  let pooledCounts: EngagementCounts = {
    ticks: 0,
    combatTicks: 0,
    engagedTicks: 0,
    aimedTicks: 0,
    inReachTicks: 0,
    holdStationTicks: 0,
    holdStationEngagedTicks: 0,
  };
  let pooledShots: AimAccuracyTally = {
    shotsFired: 0,
    shotsHit: 0,
    hitRate: 0,
    meanMissDistance: 0,
  };
  let pooledNothing = 0;
  let pooledHits = 0;
  let pooledDeaths = 0;
  for (const seed of SHIPPED_SKIRMISH_SEEDS) {
    const brain = createCompetentBotBrain({
      tunables: { ...competent, aimLockEnabled: aimLock },
    });
    const arena = runArena(brain, {
      seed,
      ticks: SHIPPED_SKIRMISH_TICKS,
      dt: SHIPPED_SKIRMISH_DT,
      measureEngagement: true,
      measureAimShots: true,
      humanInput: human,
      // The game's governor context (production), and the shipped fire
      // discipline: fire only when a live body is on the line.
      liveControlContext: true,
      botFireGate: competent.fireDisciplineEnabled === true,
    });
    const counts = countEngagement(arena.engagementSamples ?? []);
    const shots = tallyAimShots(arena.aimShots ?? []);
    const nothing = arena.shotsAtNothing ?? 0;
    const { hits, deaths } = countPlayerHits(arena.records);
    runs.push({
      seed,
      ...foldShippedSkirmish(counts, shots, nothing, hits, deaths, aimLock),
    });
    pooledCounts = {
      ticks: pooledCounts.ticks + counts.ticks,
      combatTicks: pooledCounts.combatTicks + counts.combatTicks,
      engagedTicks: pooledCounts.engagedTicks + counts.engagedTicks,
      aimedTicks: pooledCounts.aimedTicks + counts.aimedTicks,
      inReachTicks: pooledCounts.inReachTicks + counts.inReachTicks,
      holdStationTicks:
        pooledCounts.holdStationTicks + counts.holdStationTicks,
      holdStationEngagedTicks:
        pooledCounts.holdStationEngagedTicks + counts.holdStationEngagedTicks,
    };
    pooledShots = sumShots([pooledShots, shots]);
    pooledNothing += nothing;
    pooledHits += hits;
    pooledDeaths += deaths;
  }
  return {
    seeds: [...SHIPPED_SKIRMISH_SEEDS],
    ticks: SHIPPED_SKIRMISH_TICKS,
    dt: SHIPPED_SKIRMISH_DT,
    aimLock,
    runs,
    pooled: foldShippedSkirmish(
      pooledCounts,
      pooledShots,
      pooledNothing,
      pooledHits,
      pooledDeaths,
      aimLock,
    ),
  };
}
