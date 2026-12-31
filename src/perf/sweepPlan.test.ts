/**
 * Sweep planner — test-first contract (AH-0MW5IUBGV005IFHM, paired
 * implementation AH-0MW5IUC0B00346QE).
 *
 * These specs pinned the planner's behaviour **before** the module existed
 * (sibling AH-0MW5IUBGV005IFHM), so the implementation was driven by explicit
 * expectations rather than by whatever the code happened to do. They were
 * authored with Vitest's `it.fails` (the repo's red-before/green-after
 * convention) against the skeleton's `not implemented` bodies; the
 * implementing sibling (AH-0MW5IUC0B00346QE) filled the bodies and flipped
 * each marker back to `it`, so every spec below now asserts the shipped
 * behaviour directly. The expectations are unchanged in intent.
 *
 * The contract covers the parent's AC4 (stop rule / ceiling / budget) and AC6
 * (seeded, reproducible loadout and mix):
 *
 * - **step list** — 50-enemy increments from 50 to the 400-enemy ceiling,
 *   truncated before the total-run budget is exceeded;
 * - **stop rule** — the first step strictly below 30 average FPS is the
 *   failure point, the previous step is the last playable load, and the
 *   ceiling/budget stops carry their own reason;
 * - **loadout** — seeded determinism, one weapon per broad category plus the
 *   permanent cannon, at least one power-up, the six-slot cap, non-maxed
 *   levels that are monotone in the configured aggression;
 * - **mix** — seeded determinism, roster-only archetypes, counts summing to
 *   the step's enemy count, and a diving proportion that varies per step;
 * - **summary** — the per-step table row fields and the headline sentence.
 *
 * ## Fast unit project
 *
 * Neither the module, the spec, nor anything they import touches `phaser`:
 * the campaign level is read from the Phaser-free
 * `src/core/hangarWar/hexDifficulty.ts` (`hexAggressionLevel`), the roster is
 * the planner's own Phaser-free mirror of `GYM_PERFORMANCE_ARCHETYPE_KEYS`
 * (the scene-side sibling asserts the two are equal), and the catalogue data
 * (`WEAPON_IDS`, `POWER_UP_CATALOGUE`, `POWER_UP_SLOT_CAP`) is pure. The spec
 * therefore runs in the `unit` project with no browser.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';

import { describe, expect, it } from 'vitest';

import { POWER_UP_SLOT_CAP } from '../core/constants';
import { MAX_LEVEL } from '../core/GameState';
import { hexAggressionLevel } from '../core/hangarWar/hexDifficulty';
import { POWER_UP_CATALOGUE } from '../powerups/types';
import { WEAPON_IDS } from '../utils/weapons';
import * as sweepPlanModule from './sweepPlan';
import {
  REPRESENTATIVE_LEVEL_MAX,
  SWEEP_ARCHETYPE_KEYS,
  SWEEP_COUNT_CEILING,
  SWEEP_COUNT_STEP,
  SWEEP_MIN_AVERAGE_FPS,
  SWEEP_MIN_SECONDS,
  SWEEP_RUN_BUDGET_MS,
  SWEEP_START_COUNT,
  SWEEP_WARMUP_SECONDS,
  SWEEP_WEAPON_CATEGORIES,
  evaluateStep,
  planSweepSteps,
  representativeLevel,
  selectEnemyMix,
  selectLoadout,
  summariseSweep,
  type SweepLoadout,
  type SweepStepPlan,
  type SweepStepResult,
  type SweepSummary,
} from './sweepPlan';

// ── Fixtures ──────────────────────────────────────────────────────────

/** One fixed seed for every deterministic spec in this file. */
const SEED = 20261107;

/** A plan row with the shipped warm-up/measurement split. */
function stepPlan(index: number, enemyCount: number): SweepStepPlan {
  const warmupSeconds = SWEEP_WARMUP_SECONDS;
  const durationSeconds = SWEEP_MIN_SECONDS;
  return {
    index,
    enemyCount,
    warmupSeconds,
    durationSeconds,
    startOffsetMs: index * (warmupSeconds + durationSeconds) * 1000,
  };
}

/** A loadout to hang non-loadout specs off (same seed as the mix). */
function loadoutFor(aggression = 4): SweepLoadout {
  return selectLoadout({ seed: SEED, aggression });
}

/** A fully measured step, as the sweep driver would build it. */
function measuredStep(
  index: number,
  enemyCount: number,
  averageFps: number,
): SweepStepResult {
  return evaluateStep({
    plan: stepPlan(index, enemyCount),
    loadout: loadoutFor(),
    mix: selectEnemyMix({ seed: SEED, count: enemyCount, stepIndex: index }),
    measurement: { minFps: averageFps - 4, averageFps, maxFps: averageFps + 4 },
  });
}

/** Sum of every weapon + power-up level in a loadout. */
function levelSum(loadout: SweepLoadout): number {
  return [...loadout.weapons, ...loadout.powerUps].reduce(
    (sum, grant) => sum + grant.level,
    0,
  );
}

// ── Step list ─────────────────────────────────────────────────────────

describe('sweep step list', () => {
  it('starts at 50, grows by 50 and stops at the 400-enemy ceiling', () => {
    const plan = planSweepSteps();

    expect(SWEEP_START_COUNT).toBe(50);
    expect(SWEEP_COUNT_STEP).toBe(50);
    expect(plan.steps.map((step) => step.enemyCount)).toEqual([
      50, 100, 150, 200, 250, 300, 350, 400,
    ]);
    expect(plan.steps.map((step) => step.index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(plan.stopReason).toBe('ceiling');

    for (const step of plan.steps) {
      expect(step.enemyCount).toBeLessThanOrEqual(SWEEP_COUNT_CEILING);
      expect(step.durationSeconds).toBeGreaterThanOrEqual(SWEEP_MIN_SECONDS);
      expect(step.warmupSeconds).toBe(SWEEP_WARMUP_SECONDS);
    }

    // Offsets are the cumulative wall-clock cost of the preceding steps.
    let elapsedMs = 0;
    for (const step of plan.steps) {
      expect(step.startOffsetMs).toBe(elapsedMs);
      elapsedMs += (step.warmupSeconds + step.durationSeconds) * 1000;
    }
    expect(elapsedMs).toBeLessThanOrEqual(SWEEP_RUN_BUDGET_MS);
  });

  it('honours the configured start count, increment and ceiling', () => {
    const plan = planSweepSteps({
      startCount: 100,
      countStep: 25,
      ceiling: 175,
    });

    expect(plan.steps.map((step) => step.enemyCount)).toEqual([
      100, 125, 150, 175,
    ]);
    expect(plan.stopReason).toBe('ceiling');
    expect(plan.steps[0].index).toBe(0);
  });

  it('truncates before the total-run budget would be exceeded', () => {
    const stepSeconds = 100;
    const warmupSeconds = 5;
    const budgetMs = 250_000;

    const plan = planSweepSteps({ stepSeconds, warmupSeconds, budgetMs });

    // 105 s per step: two steps fit (210 s), a third would need 315 s.
    expect(plan.steps.map((step) => step.enemyCount)).toEqual([50, 100]);
    expect(plan.stopReason).toBe('budget');
    expect(plan.steps[0].startOffsetMs).toBe(0);
    expect(plan.steps[1].startOffsetMs).toBe(
      (warmupSeconds + stepSeconds) * 1000,
    );
    expect(
      plan.steps[1].startOffsetMs + (warmupSeconds + stepSeconds) * 1000,
    ).toBeLessThanOrEqual(budgetMs);
    // A third step (another 105 s) would not fit.
    expect(
      plan.steps[1].startOffsetMs + 2 * (warmupSeconds + stepSeconds) * 1000,
    ).toBeGreaterThan(budgetMs);
  });

  it('plans no step when the budget cannot fit even the first one', () => {
    const plan = planSweepSteps({ budgetMs: 1_000 });

    expect(plan.steps).toEqual([]);
    expect(plan.stopReason).toBe('budget');
  });
});

// ── Loadout ───────────────────────────────────────────────────────────

describe('seeded loadout', () => {
  it('is identical for the same seed and aggression', () => {
    const first = selectLoadout({ seed: 1234, aggression: 3 });
    const second = selectLoadout({ seed: 1234, aggression: 3 });

    expect(second).toEqual(first);
    expect(first.seed).toBe(1234);
    expect(first.aggression).toBe(3);
    expect(first.campaignLevel).toBe(hexAggressionLevel(3));
  });

  it('draws one weapon from every broad category plus the base cannon', () => {
    const loadout = loadoutFor();

    expect(loadout.baseWeapon).toBe('cannon');
    expect(loadout.weapons.length).toBeGreaterThanOrEqual(
      Object.keys(SWEEP_WEAPON_CATEGORIES).length,
    );

    // Every category is represented, and each grant is a weapon of its category.
    expect(
      [...new Set(loadout.weapons.map((grant) => grant.category))].sort(),
    ).toEqual(Object.keys(SWEEP_WEAPON_CATEGORIES).sort());
    for (const grant of loadout.weapons) {
      expect(SWEEP_WEAPON_CATEGORIES[grant.category]).toContain(grant.id);
    }

    // The category table covers every non-cannon weapon exactly once.
    const covered = Object.values(SWEEP_WEAPON_CATEGORIES).flat();
    expect(new Set(covered).size).toBe(covered.length);
    const nonCannon = WEAPON_IDS.filter((id) => id !== 'cannon');
    expect([...covered].sort()).toEqual([...nonCannon].sort());
  });

  it('grants at least one power-up and never exceeds the six-slot cap', () => {
    const loadout = loadoutFor();

    expect(loadout.powerUps.length).toBeGreaterThanOrEqual(1);
    expect(loadout.weapons.length + loadout.powerUps.length).toBeLessThanOrEqual(
      POWER_UP_SLOT_CAP,
    );

    for (const grant of loadout.powerUps) {
      expect(POWER_UP_CATALOGUE[grant.id]).toBeDefined();
    }
    // A loadout never repeats a power-up kind.
    expect(new Set(loadout.powerUps.map((grant) => grant.id)).size).toBe(
      loadout.powerUps.length,
    );
  });

  it('uses non-maxed levels that grow with the configured aggression', () => {
    const low = selectLoadout({ seed: SEED, aggression: 0 });
    const mid = selectLoadout({ seed: SEED, aggression: 4 });
    const high = selectLoadout({ seed: SEED, aggression: 9 });

    // Campaign level comes from the shipped aggression mapping.
    expect(low.campaignLevel).toBe(hexAggressionLevel(0));
    expect(high.campaignLevel).toBe(hexAggressionLevel(9));
    expect(hexAggressionLevel(9)).toBe(MAX_LEVEL);

    // "Strong but not maxed": the representative cap stays below the campaign
    // maximum, and every granted level stays at or below that cap.
    expect(REPRESENTATIVE_LEVEL_MAX).toBeLessThan(MAX_LEVEL);
    for (const grant of [...low.weapons, ...low.powerUps]) {
      expect(grant.level).toBeGreaterThanOrEqual(1);
      expect(grant.level).toBeLessThanOrEqual(REPRESENTATIVE_LEVEL_MAX);
    }

    // Levels are pinned to the representative level of the step's campaign
    // level, so they are monotone in aggression and never maxed.
    for (const grant of [...high.weapons, ...high.powerUps]) {
      expect(grant.level).toBe(representativeLevel(high.campaignLevel));
    }
    expect(levelSum(high)).toBeGreaterThan(levelSum(low));
    expect(levelSum(mid)).toBeGreaterThanOrEqual(levelSum(low));
    expect(levelSum(high)).toBeGreaterThanOrEqual(levelSum(mid));
  });

  it('draws different loadouts for different seeds', () => {
    const signatures = new Set(
      [1, 2, 3, 4, 5, 6, 7, 8].map((seed) =>
        JSON.stringify(selectLoadout({ seed, aggression: 2 })),
      ),
    );

    expect(signatures.size).toBeGreaterThan(1);
  });
});

// ── Representative level ──────────────────────────────────────────────

describe('representative level', () => {
  it('maps campaign level 1 to 1 and MAX_LEVEL to the cap', () => {
    expect(representativeLevel(1)).toBe(1);
    expect(representativeLevel(MAX_LEVEL)).toBe(REPRESENTATIVE_LEVEL_MAX);
    expect(REPRESENTATIVE_LEVEL_MAX).toBeLessThan(MAX_LEVEL);
  });

  it('clamps out-of-range campaign levels', () => {
    expect(representativeLevel(0)).toBe(1);
    expect(representativeLevel(-4)).toBe(1);
    expect(representativeLevel(MAX_LEVEL + 5)).toBe(REPRESENTATIVE_LEVEL_MAX);
  });

  it('is monotone across the campaign ladder', () => {
    const levels = Array.from({ length: MAX_LEVEL }, (_, index) =>
      representativeLevel(index + 1),
    );

    for (let index = 1; index < levels.length; index += 1) {
      expect(levels[index]).toBeGreaterThanOrEqual(levels[index - 1]);
    }
    expect(levels[levels.length - 1]).toBeGreaterThan(levels[0]);
  });
});

// ── Enemy mix ─────────────────────────────────────────────────────────

describe('seeded enemy mix', () => {
  it('sums exactly to the step enemy count using roster archetypes', () => {
    for (const count of [50, 51, 150, 401]) {
      const mix = selectEnemyMix({ seed: 99, count, stepIndex: 2 });

      expect(
        mix.entries.reduce((sum, entry) => sum + entry.count, 0),
      ).toBe(count);
      expect(mix.seed).toBe(99);
      expect(mix.stepIndex).toBe(2);

      for (const entry of mix.entries) {
        expect(SWEEP_ARCHETYPE_KEYS).toContain(entry.archetype);
        expect(entry.count).toBeGreaterThan(0);
      }

      // Every step mixes shooting and diving behaviour.
      expect(
        mix.entries.some(
          (entry) => entry.archetype === 'diver' && entry.count > 0,
        ),
      ).toBe(true);
      expect(
        mix.entries.some(
          (entry) => entry.archetype !== 'diver' && entry.count > 0,
        ),
      ).toBe(true);
    }
  });

  it('reports the diving share as the diver count fraction', () => {
    const count = 150;
    const mix = selectEnemyMix({ seed: 99, count, stepIndex: 2 });
    const divers = mix.entries
      .filter((entry) => entry.archetype === 'diver')
      .reduce((sum, entry) => sum + entry.count, 0);

    expect(mix.divingProportion).toBeCloseTo(divers / count, 10);
    expect(mix.divingProportion).toBeGreaterThan(0);
    expect(mix.divingProportion).toBeLessThan(1);
  });

  it('is identical for the same seed, count and step', () => {
    const options = { seed: 4242, count: 200, stepIndex: 3 };

    expect(selectEnemyMix(options)).toEqual(selectEnemyMix(options));
  });

  it('varies the diving proportion across steps', () => {
    const proportions = Array.from({ length: 20 }, (_, stepIndex) =>
      selectEnemyMix({ seed: SEED, count: 150, stepIndex }).divingProportion,
    );

    expect(new Set(proportions.map((value) => value.toFixed(6))).size).toBeGreaterThan(
      1,
    );
  });
});

// ── Step evaluation and summary ───────────────────────────────────────

describe('step evaluation', () => {
  it('fails a step strictly below 30 average FPS', () => {
    const atThreshold = measuredStep(0, 50, SWEEP_MIN_AVERAGE_FPS);
    expect(atThreshold.verdict).toBe('playable');
    expect(atThreshold.measurement.averageFps).toBe(SWEEP_MIN_AVERAGE_FPS);

    const below = measuredStep(0, 50, SWEEP_MIN_AVERAGE_FPS - 0.1);
    expect(below.verdict).toBe('failure');

    // The evaluated result carries the step's plan, loadout, mix and numbers.
    expect(below.plan.enemyCount).toBe(50);
    expect(below.loadout).toEqual(loadoutFor());
    expect(below.mix.stepIndex).toBe(0);
    expect(below.measurement).toEqual({
      minFps: SWEEP_MIN_AVERAGE_FPS - 4.1,
      averageFps: SWEEP_MIN_AVERAGE_FPS - 0.1,
      maxFps: SWEEP_MIN_AVERAGE_FPS + 3.9,
    });
  });
});

describe('sweep summary', () => {
  it('reports the first failure, the last playable load and the headline', () => {
    const steps = [
      measuredStep(0, 50, 58),
      measuredStep(1, 100, 44),
      measuredStep(2, 150, 28),
      measuredStep(3, 200, 21),
    ];

    const summary = summariseSweep(steps, 'ceiling');

    expect(summary.stopReason).toBe('below-threshold');
    expect(summary.playableEnemyCount).toBe(100);
    expect(summary.failure?.enemyCount).toBe(150);
    expect(summary.headline).toBe(
      'playable to 100 enemies; first failure at 150 with average 28.0 FPS',
    );

    // Rows stop at the failure point; later steps are not summarised.
    expect(summary.rows.map((row) => row.enemyCount)).toEqual([50, 100, 150]);
    expect(summary.rows.map((row) => row.verdict)).toEqual([
      'playable',
      'playable',
      'failure',
    ]);

    // A row carries the table's fields: loadout, mix, min/average/max, verdict.
    const failing = summary.rows[2];
    expect(failing.weapons).toEqual(steps[2].loadout.weapons);
    expect(failing.powerUps).toEqual(steps[2].loadout.powerUps);
    expect(failing.mix).toEqual(steps[2].mix);
    expect(failing.minFps).toBe(24);
    expect(failing.averageFps).toBe(28);
    expect(failing.maxFps).toBe(32);
  });

  it('reports no failure when the ceiling stopped the sweep', () => {
    const steps = [measuredStep(0, 50, 60), measuredStep(1, 100, 55)];

    const summary = summariseSweep(steps, 'ceiling');

    expect(summary.stopReason).toBe('ceiling');
    expect(summary.failure).toBeNull();
    expect(summary.playableEnemyCount).toBe(100);
    expect(summary.headline).toBe(
      'playable to 100 enemies; no failure within the sweep',
    );
    expect(summary.rows).toHaveLength(2);
  });

  it('reports no failure when the run budget stopped the sweep', () => {
    const summary = summariseSweep([measuredStep(0, 50, 60)], 'budget');

    expect(summary.stopReason).toBe('budget');
    expect(summary.failure).toBeNull();
    expect(summary.playableEnemyCount).toBe(50);
    expect(summary.headline).toBe(
      'playable to 50 enemies; no failure before the run budget',
    );
  });

  it('reports a null playable load when the first step fails', () => {
    const summary = summariseSweep(
      [measuredStep(0, 50, 18), measuredStep(1, 100, 12)],
      'ceiling',
    );

    expect(summary.stopReason).toBe('below-threshold');
    expect(summary.playableEnemyCount).toBeNull();
    expect(summary.failure?.enemyCount).toBe(50);
    expect(summary.rows.map((row) => row.enemyCount)).toEqual([50]);
    expect(summary.headline).toContain('first failure at 50');
  });
});

// ── Host-band comparability (AH-0MXT7UVYH0094U16 red; AH-0MXT7V50S002MCDV green) ──────────────

/**
 * Host-comparability guard contract for the sweep summary (this item, red;
 * implementation sibling AH-0MXT7V50S002MCDV).
 *
 * The 2026-12-18 re-run published `playable to 0 enemies` on a host at 1-min
 * load 15.8 while the recorded reference sweep ran at 1-min load 3.22 — the
 * noise-floor rule (`docs/PERFORMANCE.md` § Noise floor) only compares frame
 * times within one host load band, so an out-of-band sweep must say so in its
 * own verdict instead of reading as a regression against the reference.
 *
 * These specs were authored as `it.fails` markers (the repo's
 * red-before/green-after convention, the same one the planner and driver
 * contracts above used): each marker records a red expectation against the
 * current two-argument `summariseSweep`. The implementing sibling widens
 * `summariseSweep` with the host context, adds `hostComparable` / `hostBand`
 * to the summary and flips each marker back to `it`.
 *
 * The pinned contract:
 *
 * - the band threshold is a named constant (`SWEEP_HOST_BAND_MAX_LOAD1`,
 *   8) beside the other sweep constants, stated once;
 * - an in-band run (1-min load average within the reference band) yields
 *   `hostComparable: true` with no caveat and an unchanged headline;
 * - an out-of-band run yields `hostComparable: false` plus a `hostBand`
 *   block naming the run's load average, the band bound and the reference
 *   sweep's commit/date (`docs/perf/sweep-reference.json`), while the
 *   measured per-step FPS and the measured ceiling are still reported and
 *   the planner's headline keeps its measured form (the driver prefixes it);
 * - a run with no host context defaults to host-comparable (an unknown host
 *   is not an out-of-band host).
 */

/** The run-host context the contract extends `summariseSweep` with. */
interface SweepHostContext {
  /** The host's 1-minute load average at verdict time. */
  readonly loadAverage1min: number;
  /**
   * The run's maximum per-step 1-minute load average (AH-0MXWPTDRO004PQA5),
   * or `null` when no step reported one; judged against the same band.
   */
  readonly maxStepLoadAverage1min?: number | null;
}

/**
 * The summary shape the contract adds — optional fields so the red specs
 * typecheck against the current `SweepSummary`, which does not carry them
 * yet. The implementing sibling makes them part of the shipped type.
 */
type HostBandedSummary = SweepSummary & {
  readonly hostComparable?: boolean;
  readonly hostBand?: {
    readonly runLoadAverage1min?: number;
    readonly maxLoadAverage1min?: number;
    readonly maxStepLoadAverage1min?: number | null;
    readonly referenceCommit?: string;
    readonly referenceStartedAt?: string;
  };
};

/**
 * `summariseSweep` as the contract extends it: a third, optional host
 * context. Typed locally so the red specs stay typecheck-clean against the
 * current two-argument signature (the cast is inert once the sibling ships
 * the widened parameter).
 */
const summariseWithHost = summariseSweep as unknown as (
  steps: readonly SweepStepResult[],
  planStopReason: 'ceiling' | 'budget',
  hostContext?: SweepHostContext,
) => HostBandedSummary;

/** The committed reference sweep the band and its provenance derive from. */
function referenceSweep(): { commit: string; startedAt: string } {
  const file = path.resolve(process.cwd(), 'docs/perf/sweep-reference.json');
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

describe('sweep host-band comparability', () => {
  it('names the band threshold as a constant beside the sweep constants', () => {
    // Namespace access: the export does not exist yet, and a static named
    // import of a missing export would break the whole file at load time.
    expect(
      (sweepPlanModule as Record<string, unknown>).SWEEP_HOST_BAND_MAX_LOAD1,
    ).toBe(8);
  });

  it('reports an in-band run as host-comparable with an unchanged headline', () => {
    const steps = [measuredStep(0, 50, 58), measuredStep(1, 100, 27)];

    const summary = summariseWithHost(steps, 'ceiling', {
      loadAverage1min: 6.2,
    });

    expect(summary.hostComparable).toBe(true);
    expect(summary.stopReason).toBe('below-threshold');
    expect(summary.playableEnemyCount).toBe(50);
    expect(summary.headline).toBe(
      'playable to 50 enemies; first failure at 100 with average 27.0 FPS',
    );
    // The measured per-step figures are unaffected.
    expect(summary.rows.map((row) => row.averageFps)).toEqual([58, 27]);
  });

  it('caveats an out-of-band run while still reporting the measured figures', () => {
    const reference = referenceSweep();
    // The 2026-12-18 re-run's shape: every step fails on a busy host.
    const steps = [measuredStep(0, 50, 7.2), measuredStep(1, 100, 4.1)];

    const summary = summariseWithHost(steps, 'ceiling', {
      loadAverage1min: 15.8,
    });

    expect(summary.hostComparable).toBe(false);
    expect(summary.hostBand).toBeDefined();
    expect(summary.hostBand?.runLoadAverage1min).toBe(15.8);
    expect(summary.hostBand?.maxLoadAverage1min).toBe(8);
    // The band names the reference sweep it is derived from.
    expect(summary.hostBand?.referenceCommit).toBe(reference.commit);
    expect(summary.hostBand?.referenceStartedAt).toBe(reference.startedAt);

    // The measurement is still recorded — only the comparison is invalidated:
    // the per-step FPS and the measured ceiling are still reported, and the
    // planner's headline keeps its measured form (the driver prefixes it).
    expect(summary.stopReason).toBe('below-threshold');
    expect(summary.playableEnemyCount).toBeNull();
    expect(summary.failure?.enemyCount).toBe(50);
    expect(summary.rows[0].averageFps).toBe(7.2);
    expect(summary.headline).toBe(
      'playable to 0 enemies; first failure at 50 with average 7.2 FPS',
    );
  });

  it('treats a run exactly at the band threshold as in-band', () => {
    const summary = summariseWithHost([measuredStep(0, 50, 60)], 'ceiling', {
      loadAverage1min: 8,
    });

    expect(summary.hostComparable).toBe(true);
  });

  // ── Per-step host load (AH-0MXWPTDRO004PQA5) ────────────────────────────
  //
  // A run that starts on a quiet host and then competes with other agents'
  // suites mid-run must not read as comparable: the gate judges the run's
  // maximum per-step 1-minute load alongside the launch load.

  it('marks a quiet-launch / busy-step run non-comparable on the per-step maximum', () => {
    // The 2026 verification evidence: launch load 2.49, a later step at 9.5.
    const steps = [measuredStep(0, 50, 58), measuredStep(1, 100, 27)];

    const summary = summariseWithHost(steps, 'ceiling', {
      loadAverage1min: 2.49,
      maxStepLoadAverage1min: 9.5,
    });

    expect(summary.hostComparable).toBe(false);
    expect(summary.hostBand?.runLoadAverage1min).toBe(2.49);
    expect(summary.hostBand?.maxStepLoadAverage1min).toBe(9.5);
    expect(summary.hostBand?.maxLoadAverage1min).toBe(8);

    // The measured figures are unaffected — only the comparison is.
    expect(summary.rows.map((row) => row.averageFps)).toEqual([58, 27]);
    expect(summary.headline).toBe(
      'playable to 50 enemies; first failure at 100 with average 27.0 FPS',
    );
  });

  it('treats a per-step load exactly at the band threshold as in-band', () => {
    const summary = summariseWithHost([measuredStep(0, 50, 60)], 'ceiling', {
      loadAverage1min: 2.49,
      maxStepLoadAverage1min: 8,
    });

    expect(summary.hostComparable).toBe(true);
  });

  it('keeps a run without per-step host data on the launch-load judgement', () => {
    // Field absent entirely (today's callers): unchanged launch-load behaviour.
    const withoutField = summariseWithHost([measuredStep(0, 50, 60)], 'ceiling', {
      loadAverage1min: 2.49,
    });
    expect(withoutField.hostComparable).toBe(true);
    expect(withoutField.hostBand?.maxStepLoadAverage1min).toBeNull();

    // Explicit null (the harness reported no per-step host block): same.
    const withNull = summariseWithHost([measuredStep(0, 50, 60)], 'ceiling', {
      loadAverage1min: 2.49,
      maxStepLoadAverage1min: null,
    });
    expect(withNull.hostComparable).toBe(true);
    expect(withNull.hostBand?.maxStepLoadAverage1min).toBeNull();
  });

  it('defaults a run without host context to host-comparable', () => {
    const summary = summariseSweep([measuredStep(0, 50, 60)], 'ceiling');

    expect((summary as HostBandedSummary).hostComparable).toBe(true);
  });
});
