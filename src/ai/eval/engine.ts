/**
 * Headless evaluation engine for the same-seed evaluation harness
 * (AH-0MUY08XLD009K4W4, AC1/AC2/AC3/AC5).
 *
 * Ties the deterministic arena ({@link ./arena}), the pure metric layer
 * ({@link ./metrics}) and the report builder ({@link ./report}) together into
 * three operations:
 *
 * - {@link runEvaluation} — run one policy over N seeds and produce a
 *   deterministic report plus the raw telemetry for each run.
 * - {@link runAbEvaluation} — run two policies over the same N seeds and
 *   produce an A/B report with a paired confidence interval.
 * - {@link runBatch} — sweep many seeds × policies deterministically with
 *   incremental, memory-bounded balance aggregation (AH-0MV81YTOT007V1HF).
 *
 * All are pure (no I/O, no wall clock): the CLI shell writes the artifacts.
 *
 * @module src/ai/eval/engine
 */

import { analyseRecording } from '../../../scripts/recording-analysis.mjs';
import {
  buildGhostOverlay,
  renderGhostSvg,
  type RecordingRun,
} from '../../../scripts/recording.mjs';
import type { BotPolicy } from '../framework/botBrain';
import { summariseActivity, type ActivitySummary } from './activity';
import { runArena } from './arena';
import {
  abEvaluate,
  aggregateMetricPoints,
  compareSameSeed,
  createBalanceAggregator,
  extractBalanceStats,
  extractMetricPoint,
  recordingRunFromRecords,
  type AbResult,
  type MetricAggregate,
  type MetricPoint,
  type SameSeedComparison,
} from './metrics';
import { resolvePolicyFactory } from './policies';
import {
  buildAbReport,
  buildBalanceReport,
  buildEvaluationReport,
  buildRunReport,
  fnv1aHash,
  serialiseRecordsJsonl,
  serialiseReport,
  stableStringify,
  type AbReport,
  type BalanceReport,
  type EvaluationReport,
  type RunReport,
} from './report';
import type { LevelDefinition } from '../../waves/Formations';
import type { DropId } from '../../powerups/types';
import {
  DEFAULT_BATCH_CAMPAIGN,
  DEFAULT_BATCH_TICKS,
  type ArenaBalanceConfig,
  type ArenaHoldOptions,
  type ArenaSpawns,
  type BalanceAggregate,
  type BalanceRunStats,
  type EvalBuild,
  type TelemetryRecord,
} from './types';

/** A named policy factory used by the engine and the CLI. */
export interface PolicyFactory {
  /** Human-readable name recorded in the report. */
  readonly name: string;
  /** Builds a fresh policy (the arena resets it per run). */
  readonly create: () => BotPolicy;
}

/** Shared per-run configuration. */
export interface EvaluationRunConfig {
  readonly seeds: readonly number[];
  readonly ticks: number;
  readonly dt?: number;
  readonly sampleEveryTicks?: number;
  readonly spawns?: Partial<ArenaSpawns>;
  readonly build?: EvalBuild;
  /**
   * Opt into the per-run bot-activity trace (AH-0MX8U1SF10071ZEF): each run's
   * {@link SeedRunOutput.activity} then carries the sampled activity mix.
   * Observation only — the run's telemetry is byte-identical with it on or
   * off. Omitted → no trace, no per-tick work and the historic output shape.
   */
  readonly measureActivity?: boolean;
  /** Explicit campaign level (1–10); forwarded to the arena (per-level mode). */
  readonly level?: number;
  /** Level-scaling curves for per-level mode; `false` → level-1 baseline. */
  readonly scaleLevels?: boolean;
  /** Enemy force-field toggle; `false` → hull-only baseline. */
  readonly forceFields?: boolean;
  /**
   * Override the seeded elite (anomaly) budget for full-campaign mode
   * (AH-0MWU667OG00287SY). Omitted → the shipped `ELITE_WAVE_CHANCE`.
   */
  readonly eliteWaveChance?: number;
  /**
   * Full-campaign mode: every run plays the **whole shipped campaign**
   * through the shared WaveManager (AH-0MVD1RGKM005GW0C). An explicit
   * `level` always takes precedence (per-level mode).
   *
   * Opt-in **at this layer**: single-run evaluation, A/B and the human
   * comparison keep the historic skirmish semantics (AC5,
   * AH-0MVD1RK2V009J5D2) so their existing reports stay comparable. Campaign
   * is only the default for the batch runner ({@link BatchConfig}).
   */
  readonly campaign?: boolean;
}

/** One seed's raw records alongside its derived run and report entry. */
export interface SeedRunOutput {
  readonly seed: number;
  readonly records: readonly TelemetryRecord[];
  readonly run: RecordingRun;
  readonly point: MetricPoint;
  readonly report: RunReport;
  /**
   * The run's activity mix, present only when
   * {@link EvaluationRunConfig.measureActivity} is `true`
   * (AH-0MX8U1SF10071ZEF).
   */
  readonly activity?: ActivitySummary;
}

/** The result of a single-policy evaluation. */
export interface EvaluationOutput {
  readonly report: EvaluationReport;
  readonly runs: readonly SeedRunOutput[];
  readonly aggregate: MetricAggregate;
  /** The report serialised as stable JSON. */
  readonly json: string;
  /** Every seed's telemetry as deterministic JSONL. */
  readonly jsonl: string;
}

/** The result of a two-policy A/B evaluation. */
export interface AbOutput {
  readonly report: AbReport;
  readonly baseline: readonly SeedRunOutput[];
  readonly candidate: readonly SeedRunOutput[];
  readonly json: string;
  readonly jsonl: string;
}

/** The result of a same-seed comparison between two recordings. */
export interface ComparisonOutput {
  readonly comparison: SameSeedComparison;
  /** The existing ghost-overlay SVG of the two trajectories. */
  readonly ghostSvg: string;
}

/** Runs one policy over the configured seeds (AC1). */
export function runEvaluation(
  policy: PolicyFactory,
  config: EvaluationRunConfig,
): EvaluationOutput {
  const runs = config.seeds.map((seed) => runSeed(policy, seed, config));
  const points = runs.map((run) => run.point);
  const report = buildEvaluationReport({
    policy: policy.name,
    seeds: config.seeds,
    ticks: config.ticks,
    dt: config.dt ?? 1 / 60,
    sampleEveryTicks: config.sampleEveryTicks ?? 1,
    runs: runs.map((run) => run.report),
    points,
  });
  return {
    report,
    runs,
    aggregate: aggregateMetricPoints(points),
    json: serialiseReport(report),
    jsonl: serialiseRecordsJsonl(runs.flatMap((run) => run.records)),
  };
}

/** Runs two policies over the same seeds and A/B compares them (AC3). */
export function runAbEvaluation(
  baseline: PolicyFactory,
  candidate: PolicyFactory,
  config: EvaluationRunConfig,
): AbOutput {
  const baselineRuns = config.seeds.map((seed) => runSeed(baseline, seed, config));
  const candidateRuns = config.seeds.map((seed) => runSeed(candidate, seed, config));
  const baselinePoints = baselineRuns.map((run) => run.point);
  const candidatePoints = candidateRuns.map((run) => run.point);
  const ab: AbResult = abEvaluate(baselinePoints, candidatePoints);
  const report = buildAbReport({
    baselineName: baseline.name,
    candidateName: candidate.name,
    seeds: config.seeds,
    ticks: config.ticks,
    dt: config.dt ?? 1 / 60,
    baselineRuns: baselineRuns.map((run) => run.report),
    candidateRuns: candidateRuns.map((run) => run.report),
    baselinePoints,
    candidatePoints,
    ab,
  });
  return {
    report,
    baseline: baselineRuns,
    candidate: candidateRuns,
    json: serialiseReport(report),
    jsonl: serialiseRecordsJsonl(
      [...baselineRuns, ...candidateRuns].flatMap((run) => run.records),
    ),
  };
}

/** One run's summary contribution to a batch (never the raw telemetry). */
export interface BatchedRunSummary {
  /** The policy factory name this run used. */
  readonly policy: string;
  /** The run's RNG seed. */
  readonly seed: number;
  /** The run's balance statistics (the shared AC3 schema). */
  readonly stats: BalanceRunStats;
  /** FNV-1a hash of the run's stable-serialised records (drift detection). */
  readonly recordsHash: string;
  /** Number of raw telemetry records the run emitted. */
  readonly recordCount: number;
}

/**
 * The object handed to {@link BatchConfig.onRun} for each run: the policy
 * name, seed and the run's **raw telemetry**. The sink owns the records —
 * the batch core does not retain them, which is what keeps batch memory
 * bounded while the shell persists per-run JSONL.
 */
export interface BatchRunSink {
  readonly policy: string;
  readonly seed: number;
  readonly records: readonly TelemetryRecord[];
}

/** Configuration for {@link runBatch} (a sweep of seeds × policies). */
export interface BatchConfig {
  /** Every seed to play (each policy plays every seed). */
  readonly seeds: readonly number[];
  /**
   * Maximum ticks per game. A run may end early on death or when the shared
   * campaign manager reports the boss trigger / `gameComplete`.
   *
   * Batch default: {@link DEFAULT_BATCH_TICKS} (18 000 ticks), ten times the
   * single-run window — a full campaign is much longer than one skirmish. The
   * budget is always finite (AC3).
   */
  readonly ticks?: number;
  /** Fixed simulation step, seconds. Defaults to 1/60. */
  readonly dt?: number;
  /** Record one tick every N ticks. Defaults to 1. */
  readonly sampleEveryTicks?: number;
  /**
   * Policies to sweep; omitted or empty defaults to the single `competent`
   * policy (epic AC2). Each policy plays every seed in {@link seeds}.
   */
  readonly policies?: readonly PolicyFactory[];
  /** Entity counts for every game; omitted fields fall back to the arena defaults. */
  readonly spawns?: Partial<ArenaSpawns>;
  /** Build metadata stamped into each run header. */
  readonly build?: EvalBuild;
  /**
   * Explicit campaign level (1–10) for the per-level campaign mode: every
   * run plays the real campaign waves of that level with the real per-kill
   * drop rule (AH-0MVLJFB1I0099X4Z). Absent → the unchanged seeded skirmish.
   */
  readonly level?: number;
  /**
   * Level-scaling curves for per-level mode (default `true`). `false`
   * resolves the enemy-count multiplier and per-kill drop chance to level 1
   * so a pre-change baseline is captured with the same harness code/seeds.
   */
  readonly scaleLevels?: boolean;
  /**
   * Enemy force-field toggle (default `true`, epic
   * AH-0MVJ8W4GE007OMNT AC5). `false` resolves every hostile's force field
   * at level 1 — the shipped curve then yields 0 hits for every archetype —
   * so a pre-change baseline without the enemy barrier is captured with
   * identical harness code and seeds.
   */
  readonly forceFields?: boolean;
  /**
   * Seeded elite (anomaly) budget for full-campaign mode
   * (AH-0MWU667OG00287SY): a `0..1` override forwarded to every arena run, so
   * a batch can measure the mechanic with elites on (or capture the
   * elite-free baseline with `0`). Omitted → the shipped `ELITE_WAVE_CHANCE`.
   */
  readonly eliteWaveChance?: number;
  /**
   * Full-campaign mode: every run plays the **whole shipped campaign**
   * through the shared WaveManager (AH-0MVD1RGKM005GW0C), so balance reports
   * carry real `waveReached`/`levelReached` distributions. An explicit
   * `level` always takes precedence (per-level mode).
   *
   * **This is the batch default** ({@link DEFAULT_BATCH_CAMPAIGN},
   * AH-0MVD1RK2V009J5D2): batch sweeps play the full campaign unless the
   * caller sets `campaign: false` (the CLI's `--skirmish` opt-out, AC2).
   */
  readonly campaign?: boolean;
  /**
   * Injectable campaign for **full-campaign mode** (test seam mirroring
   * {@link ArenaConfig.campaignLevels}; forwarded to every arena run). When
   * supplied, arena runs play these levels through the shared WaveManager
   * instead of rebuilding the shipped campaign. Absent →
   * `buildSequencedLevels` builds the real campaign from
   * `balance.difficultyCurves` seeded with each run's seed. Ignored unless
   * `campaign` is `true` (`level` per-level mode never uses it).
   */
  readonly campaignLevels?: readonly LevelDefinition[];
  /**
   * Resolved balance config. Omitted → the batch consumes the **shared
   * config store** through `loadBalanceConfig()` (so a CSV edit changes batch
   * results, epic AC1/AC2).
   */
  readonly balance?: ArenaBalanceConfig;
  /** Hold tunables forwarded to every arena run (see {@link ArenaHoldOptions}). */
  readonly hold?: ArenaHoldOptions;
  /**
   * The **upgrade-definition set** the hold-full choice offers, forwarded to
   * every arena run (see {@link ArenaConfig.choicePool}; AH-0MVD1RLGZ002LT7B
   * AC3). Omitted → the shipped shared `CHOICE_POOL`.
   */
  readonly choicePool?: readonly DropId[];
  /**
   * Streaming sink invoked per run with its raw telemetry, in sweep order.
   * The records are handed over and not retained by `runBatch`.
   */
  readonly onRun?: (run: BatchRunSink) => void;
}

/** The deterministic batch result: per-run summaries plus the aggregate. */
export interface BatchOutput {
  /** Every run's summary, in (policy × seed) sweep order. */
  readonly runs: readonly BatchedRunSummary[];
  /** Balance statistics aggregated incrementally across all runs. */
  readonly aggregate: BalanceAggregate;
  /** The versioned balance-batch report (epic AC4, shared schema). */
  readonly report: BalanceReport;
  /** The batch report serialised byte-stably (AC5 reproducibility). */
  readonly json: string;
}

/**
 * Runs a deterministic batch of `seeds × policies` games (epic AC2, batch
 * runner AH-0MV81YTOT007V1HF).
 *
 * Each game is one headless arena run over the same {ticks, dt, spawns,
 * balance} config. Per-run balance statistics (the shared AC3 schema) are
 * folded into an incremental aggregator, and each run's raw telemetry is
 * handed to the {@link BatchConfig.onRun} sink for the shell to persist —
 * the batch core **never retains a run's records**, so memory is bounded by
 * the per-run summaries rather than their telemetry. Same seeds + config +
 * policies yields a byte-identical {@link BatchOutput.json}.
 */
export function runBatch(config: BatchConfig): BatchOutput {
  const dt = config.dt ?? 1 / 60;
  const ticks = config.ticks ?? DEFAULT_BATCH_TICKS;
  // Campaign is the batch default (AC1/AC2); `--skirmish` opts back into the
  // legacy single-level skirmish with `campaign: false`.
  const campaign = config.campaign ?? DEFAULT_BATCH_CAMPAIGN;
  const sampleEveryTicks = config.sampleEveryTicks ?? 1;
  const policies =
    config.policies !== undefined && config.policies.length > 0
      ? config.policies
      : [resolvePolicyFactory('competent')];

  const aggregator = createBalanceAggregator();
  const runs: BatchedRunSummary[] = [];
  const hashOf = (records: readonly TelemetryRecord[]): string =>
    fnv1aHash(stableStringify(records));

  for (const policy of policies) {
    for (const seed of config.seeds) {
      const arena = runArena(policy.create(), {
        seed,
        ticks,
        dt,
        sampleEveryTicks,
        build: config.build,
        spawns: config.spawns,
        balance: config.balance,
        level: config.level,
        scaleLevels: config.scaleLevels,
        forceFields: config.forceFields,
        eliteWaveChance: config.eliteWaveChance,
        campaign,
        campaignLevels: config.campaignLevels,
        hold: config.hold,
        choicePool: config.choicePool,
      });
      const stats = extractBalanceStats(arena.records, { dtSeconds: dt });
      runs.push({
        policy: policy.name,
        seed,
        stats,
        recordsHash: hashOf(arena.records),
        recordCount: arena.records.length,
      });
      aggregator.add(stats);
      config.onRun?.({ policy: policy.name, seed, records: arena.records });
    }
  }

  const aggregate = aggregator.toAggregate();
  const report = buildBalanceReport({
    policies: policies.map((policy) => policy.name),
    seeds: config.seeds,
    ticks,
    dt,
    sampleEveryTicks,
    // Echo the resolved mode so a report is self-describing (AC4/AC5): an
    // explicit `level` selects the per-level mode (campaign stays `false`).
    campaign: config.level === undefined ? campaign : false,
    level: config.level,
    runs,
    aggregate,
  });
  return {
    runs,
    aggregate,
    report,
    json: serialiseReport(report),
  };
}

/**
 * Same-seed comparison of two recordings (AC2): a bot run against a recorded
 * human run, or two bot versions. Returns the metric deltas plus the existing
 * ghost-overlay SVG trajectory plot.
 */
export function compareRecordings(a: RecordingRun, b: RecordingRun): ComparisonOutput {
  const comparison = compareSameSeed(a, b);
  const overlay = buildGhostOverlay(a, b);
  return { comparison, ghostSvg: renderGhostSvg(overlay) };
}

/** Aggregates a set of runs' metric points (exposed for the CLI summary). */
export function summariseRuns(runs: readonly SeedRunOutput[]): MetricAggregate {
  return aggregateMetricPoints(runs.map((run) => run.point));
}

/** Runs one seed and packages the report + raw records. */
function runSeed(
  policy: PolicyFactory,
  seed: number,
  config: EvaluationRunConfig,
): SeedRunOutput {
  const arena = runArena(policy.create(), {
    seed,
    ticks: config.ticks,
    dt: config.dt,
    sampleEveryTicks: config.sampleEveryTicks,
    build: config.build,
    spawns: config.spawns,
    level: config.level,
    scaleLevels: config.scaleLevels,
    forceFields: config.forceFields,
    eliteWaveChance: config.eliteWaveChance,
    campaign: config.campaign,
    ...(config.measureActivity === true ? { measureActivity: true } : {}),
  });
  const run = recordingRunFromRecords(arena.records, 0);
  const analysis = analyseRecording(run);
  const point = extractMetricPoint(run, analysis);
  const report = buildRunReport(seed, arena.records, point, analysis);
  return {
    seed,
    records: arena.records,
    run,
    point,
    report,
    ...(config.measureActivity === true
      ? {
          activity: summariseActivity(
            arena.activitySamples ?? [],
            config.dt ?? 1 / 60,
          ),
        }
      : {}),
  };
}
