/**
 * Sweep driver — test-first contract (AH-0MW5IUEBQ0040VAG, implementation
 * sibling AH-0MW5IUEX1004AZRH).
 *
 * These specs pin the sweep driver's **orchestration** before its bodies
 * exist, so the implementing sibling is driven by explicit expectations rather
 * than by whatever the code happens to do:
 *
 * - **argument parsing** — every documented flag, the shipped defaults (which
 *   mirror the planner's constants), `--seconds` rejecting anything below 15,
 *   and an actionable usage error for an unknown option or a missing value;
 * - **step loop** — 50, 100, 150 … measured in order, exactly once per step,
 *   all steps derived from the one run seed;
 * - **stop rule** — the first step whose **average** FPS is below 30 is the
 *   failure point, the previous step is the last playable load, and the loop
 *   stops measuring at the failure;
 * - **guards** — the loop stops at the ceiling and at the total-run budget,
 *   and a **failed measurement aborts the run** with a `SweepRunError` naming
 *   the step instead of publishing a partial table as a verdict;
 * - **report** — the per-step table (enemy count, loadout ids **and levels**,
 *   shoot/dive mix, min/average/max FPS, verdict) plus the headline, and the
 *   verdict JSON's provenance (scene, steps, seed, host, commit, mode, per-step
 *   raw report paths);
 * - **exit codes** — `0` completed sweep, `1` failed run, `2` usage error.
 *
 * ## Red-by-design convention (now active)
 *
 * These specs were authored as `it.fails` markers (the repo's
 * red-before/green-after convention, the same one the planner contract
 * AH-0MW5IUBGV005IFHM used) against the `scripts/perf-sweep.mjs` skeleton
 * whose bodies threw `not implemented`, so the suite stayed green while each
 * marker recorded a red expectation. The implementing sibling
 * (AH-0MW5IUEX1004AZRH) filled the bodies and flipped each marker back to a
 * plain `it` — every expectation below is live and must pass.
 *
 * ## Injected seams — no browser, Playwright or Vite
 *
 * The driver takes its measurement function and its planner as dependencies:
 * `measure(setup)` is a scripted fake returning canned harness reports, and
 * the planner is the real Phaser-free `src/perf/sweepPlan.ts` module (`runSweep`
 * is the only place the two are composed). No spec boots a browser, a
 * Playwright driver, or a Vite dev server, so the whole file runs in the fast
 * `unit` vitest project.
 */

import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { cliSpawnEnv } from './cliChildEnv';
import * as planner from '../src/perf/sweepPlan';
import type { PerfReport } from './perf-report.mjs';
import {
  SWEEP_DEFAULT_AGGRESSION,
  SWEEP_DEFAULT_BUDGET_MINUTES,
  SWEEP_DEFAULT_CEILING,
  SWEEP_DEFAULT_OUT_DIR,
  SWEEP_DEFAULT_SCENE,
  SWEEP_DEFAULT_SECONDS,
  SWEEP_DEFAULT_WARMUP,
  SWEEP_MODE,
  SWEEP_MIN_SECONDS,
  SWEEP_VERDICT_SCHEMA_VERSION,
  SweepArgsError,
  SweepRunError,
  formatSweepTable,
  main,
  parseSweepArgs,
  runSweep,
  type SweepArgs,
  type SweepDeps,
  type SweepIo,
  type SweepRunReport,
  type SweepStepSetup,
} from './perf-sweep.mjs';

// ── Fixtures ──────────────────────────────────────────────────────────

/** One fixed run seed for every deterministic spec. */
const SEED = 20261107;

/** The fixed run start the injected `startedAt` seam returns. */
const STARTED_AT = '2026-11-07T10:00:00.000Z';

/** The verdict path the fixtures pass through `--out` / `args.out`. */
const OUT = join('/tmp', 'perf-sweep', 'verdict.json');

/** The raw harness-report path the driver derives for a step. */
function stepPath(enemyCount: number): string {
  return join(dirname(OUT), `step-${String(enemyCount).padStart(3, '0')}.json`);
}

/** A harness report whose average FPS is `averageFps` (min/max ±4). */
function perfReport(averageFps: number): PerfReport {
  return {
    schemaVersion: 1,
    scene: SWEEP_DEFAULT_SCENE,
    requestedSeconds: 15,
    warmupSeconds: 5,
    cpuThrottle: 1,
    runtime: { kind: 'browser', electronVersion: null, chromeVersion: 'test' },
    method: 'phaser-game-loop/poststep-frame-delta',
    startedAt: STARTED_AT,
    elapsedSeconds: 15,
    frames: Math.round(averageFps * 15),
    frameTimeMs: { min: null, p50: null, p95: null, max: null, mean: null },
    fps: {
      effective: averageFps,
      min: averageFps - 4,
      max: averageFps + 4,
      mean: averageFps,
      phaserActualFps: averageFps,
    },
    longFrames: { over33Ms: 0, over50Ms: 0, over33Percent: 0, over50Percent: 0 },
    counts: {
      source: 'probe',
      sampleCount: 1,
      peak: { enemies: 50, enemyBullets: 10, playerBullets: 20, minerals: null },
      mean: { enemies: 50, enemyBullets: 10, playerBullets: 20, minerals: null },
      last: { enemies: 50, enemyBullets: 10, playerBullets: 20, minerals: null },
      samples: [],
    },
    webgl: {
      vendor: 'test-vendor',
      renderer: 'test-renderer',
      version: 'webgl2',
      kind: 'software',
    },
    activeSceneKeys: [SWEEP_DEFAULT_SCENE],
    pageErrors: [],
    host: { platform: 'test-host' },
  };
}

/**
 * A scripted fake `measure` seam.
 *
 * Records every setup it receives and returns a canned report per enemy count.
 * A `'fail'` script throws (the harness exited non-zero); a `'no-fps'` script
 * returns a report with no average FPS (an unusable report).
 *
 * `loadAverageByCount` attaches a per-step harness `host` block
 * (`host.loadAverage`) to the report for that enemy count; counts without an
 * entry keep the default host block (no load average), exercising the
 * missing-per-step-host fallback (AH-0MXWPTDRO004PQA5).
 */
function scriptedMeasure(
  fpsByCount: Record<number, number | 'fail' | 'no-fps'>,
  loadAverageByCount: Record<number, number[]> = {},
): { setups: SweepStepSetup[]; measure: SweepDeps['measure'] } {
  const setups: SweepStepSetup[] = [];
  const measure: SweepDeps['measure'] = async (setup) => {
    setups.push(setup);
    const scripted = fpsByCount[setup.enemyCount];
    if (scripted === undefined) {
      throw new Error(`unexpected measurement at ${setup.enemyCount} enemies`);
    }
    if (scripted === 'fail') throw new Error('harness exited with code 1');
    const report = perfReport(scripted === 'no-fps' ? 60 : scripted);
    if (scripted === 'no-fps') report.fps.mean = null;
    const loads = loadAverageByCount[setup.enemyCount];
    if (loads !== undefined) {
      report.host = { platform: 'test-host', loadAverage: loads };
    }
    return report;
  };
  return { setups, measure };
}

/** A capturing file writer: records each path in write order. */
function fileWriter(): {
  files: Map<string, string>;
  order: string[];
  writeFile: (path: string, text: string) => void;
} {
  const files = new Map<string, string>();
  const order: string[] = [];
  return {
    files,
    order,
    writeFile: (path, text) => {
      files.set(path, text);
      order.push(path);
    },
  };
}

/** An in-memory stdout/stderr pair for `main`. */
function capturingIo(): {
  io: SweepIo;
  stdoutText: () => string;
  stderrText: () => string;
} {
  const out: string[] = [];
  const err: string[] = [];
  const io: SweepIo = {
    stdout: { write: (text: string) => void out.push(text) },
    stderr: { write: (text: string) => void err.push(text) },
  };
  return { io, stdoutText: () => out.join(''), stderrText: () => err.join('') };
}

/** A complete {@link SweepArgs} with the shipped defaults, overridable per spec. */
function sweepArgs(overrides: Partial<SweepArgs> = {}): SweepArgs {
  return {
    seed: SEED,
    aggression: SWEEP_DEFAULT_AGGRESSION,
    seconds: SWEEP_DEFAULT_SECONDS,
    warmup: SWEEP_DEFAULT_WARMUP,
    ceiling: SWEEP_DEFAULT_CEILING,
    budgetMinutes: SWEEP_DEFAULT_BUDGET_MINUTES,
    cpuThrottle: 1,
    scene: SWEEP_DEFAULT_SCENE,
    out: OUT,
    json: false,
    ...overrides,
  };
}

/** Complete {@link SweepDeps} with fixed host/commit/startedAt seams. */
function sweepDeps(
  measure: SweepDeps['measure'],
  overrides: Partial<SweepDeps> = {},
): SweepDeps {
  return {
    planner,
    measure,
    writeFile: () => {},
    host: () => ({ platform: 'test-host', cpuCount: 8 }),
    commit: () => 'abc1234',
    startedAt: () => STARTED_AT,
    ...overrides,
  };
}

// ── Argument parsing ──────────────────────────────────────────────────

describe('sweep driver — argument parsing', () => {
  it('parses every documented option', () => {
    const args = parseSweepArgs([
      '--seed',
      '42',
      '--aggression',
      '3',
      '--seconds',
      '20',
      '--warmup',
      '8',
      '--ceiling',
      '250',
      '--budget',
      '45',
      '--cpu-throttle',
      '4',
      '--scene',
      'PlayScene',
      '--out',
      '/tmp/report.json',
      '--json',
    ]);

    expect(args).toEqual({
      seed: 42,
      aggression: 3,
      seconds: 20,
      warmup: 8,
      ceiling: 250,
      budgetMinutes: 45,
      cpuThrottle: 4,
      scene: 'PlayScene',
      out: '/tmp/report.json',
      json: true,
    });
  });

  it('fills the documented defaults and mirrors the planner constants', () => {
    const args = parseSweepArgs([]);

    expect(args.seed).toBeNull();
    expect(args.aggression).toBe(SWEEP_DEFAULT_AGGRESSION);
    expect(args.seconds).toBe(SWEEP_DEFAULT_SECONDS);
    expect(args.warmup).toBe(SWEEP_DEFAULT_WARMUP);
    expect(args.ceiling).toBe(SWEEP_DEFAULT_CEILING);
    expect(args.budgetMinutes).toBe(SWEEP_DEFAULT_BUDGET_MINUTES);
    expect(args.cpuThrottle).toBe(1);
    expect(args.scene).toBe(SWEEP_DEFAULT_SCENE);
    expect(args.out).toBeNull();
    expect(args.json).toBe(false);

    // The CLI defaults are the planner's documented constants — they cannot
    // drift into a second set of sweep numbers.
    expect(args.seconds).toBe(SWEEP_MIN_SECONDS);
    expect(args.seconds).toBe(planner.SWEEP_MIN_SECONDS);
    expect(args.warmup).toBe(planner.SWEEP_WARMUP_SECONDS);
    expect(args.ceiling).toBe(planner.SWEEP_COUNT_CEILING);
    expect(args.budgetMinutes * 60_000).toBe(planner.SWEEP_RUN_BUDGET_MS);
  });

  it('accepts exactly the 15-second minimum window', () => {
    expect(parseSweepArgs(['--seconds', '15']).seconds).toBe(15);
  });

  it('rejects a measured window shorter than 15 seconds', () => {
    expect(() => parseSweepArgs(['--seconds', '14'])).toThrow(SweepArgsError);
    expect(() => parseSweepArgs(['--seconds', '14'])).toThrow(/\b15\b/);
    expect(() => parseSweepArgs(['--seconds', '0'])).toThrow(SweepArgsError);
  });

  it('rejects an unknown option with the actionable usage text', () => {
    expect(() => parseSweepArgs(['--bogus'])).toThrow(SweepArgsError);
    expect(() => parseSweepArgs(['--bogus'])).toThrow(
      /Unknown argument: --bogus/,
    );
    expect(() => parseSweepArgs(['--bogus'])).toThrow(
      /usage: node scripts\/perf-sweep\.mjs/,
    );
  });

  it('rejects a flag that is given no value', () => {
    expect(() => parseSweepArgs(['--seed'])).toThrow(SweepArgsError);
    expect(() => parseSweepArgs(['--seed'])).toThrow(/--seed/);
  });
});

// ── Step loop ─────────────────────────────────────────────────────────

describe('sweep driver — step loop', () => {
  it('measures 50, 100, 150 … in order, exactly once per step', async () => {
    const { setups, measure } = scriptedMeasure({ 50: 60, 100: 55, 150: 45 });
    const files = fileWriter();

    const run = await runSweep(
      sweepArgs({ ceiling: 150 }),
      sweepDeps(measure, { writeFile: files.writeFile }),
    );

    expect(setups.map((setup) => setup.enemyCount)).toEqual([50, 100, 150]);
    expect(setups).toHaveLength(3);
    // One run seed drives every step's loadout and mix.
    expect(setups.every((setup) => setup.seed === SEED)).toBe(true);
    // Every step measures the full load: auto-fire on, minerals off.
    expect(setups.every((setup) => setup.autoFire && !setup.minerals)).toBe(
      true,
    );
    expect(run.report.steps.map((step) => step.index)).toEqual([0, 1, 2]);
    expect(run.report.steps.map((step) => step.enemyCount)).toEqual([
      50, 100, 150,
    ]);
    expect(run.report.steps.map((step) => step.verdict)).toEqual([
      'playable',
      'playable',
      'playable',
    ]);
    expect(run.report.steps.map((step) => step.fps.average)).toEqual([
      60, 55, 45,
    ]);
  });

  it(
    'stops at the first step below 30 average FPS and reports the previous step as playable',
    async () => {
      const { setups, measure } = scriptedMeasure({
        50: 60,
        100: 44,
        150: 25,
        200: 20,
      });

      const run = await runSweep(sweepArgs(), sweepDeps(measure));

      // The failing step ends the sweep — the later step is never measured.
      expect(setups.map((setup) => setup.enemyCount)).toEqual([50, 100, 150]);
      expect(run.summary.stopReason).toBe('below-threshold');
      expect(run.summary.playableEnemyCount).toBe(100);
      expect(run.summary.failure?.enemyCount).toBe(150);
      expect(run.report.steps.at(-1)?.verdict).toBe('failure');
      expect(run.summary.headline).toBe(
        'playable to 100 enemies; first failure at 150 with average 25.0 FPS',
      );
    },
  );

  it('walks the whole plan to the ceiling when every step is playable', async () => {
    const { setups, measure } = scriptedMeasure({
      50: 60,
      100: 60,
      150: 60,
      200: 60,
    });

    const run = await runSweep(
      sweepArgs({ ceiling: 200 }),
      sweepDeps(measure),
    );

    expect(setups.map((setup) => setup.enemyCount)).toEqual([
      50, 100, 150, 200,
    ]);
    expect(run.summary.stopReason).toBe('ceiling');
    expect(run.summary.failure).toBeNull();
    expect(run.summary.headline).toBe(
      'playable to 200 enemies; no failure within the sweep',
    );
  });

  it('aborts at the total-run budget without measuring an unaffordable step', async () => {
    const { setups, measure } = scriptedMeasure({});

    // 60 s window + 30 s warm-up = 90 s per step; a 1-minute budget fits none.
    const run = await runSweep(
      sweepArgs({ seconds: 60, warmup: 30, budgetMinutes: 1 }),
      sweepDeps(measure),
    );

    expect(setups).toHaveLength(0);
    expect(run.plan.steps).toHaveLength(0);
    expect(run.plan.stopReason).toBe('budget');
    expect(run.summary.stopReason).toBe('budget');
    expect(run.summary.headline).toBe(
      'playable to 0 enemies; no failure before the run budget',
    );
    expect(run.report.steps).toEqual([]);
  });

  it('delegates every sweep decision to the injected planner', async () => {
    const calls = {
      plan: 0,
      loadout: 0,
      mix: 0,
      evaluate: 0,
      summarise: 0,
    };
    const countingPlanner: SweepDeps['planner'] = {
      planSweepSteps: (options) => {
        calls.plan += 1;
        return planner.planSweepSteps(options);
      },
      selectLoadout: (options) => {
        calls.loadout += 1;
        return planner.selectLoadout(options);
      },
      selectEnemyMix: (options) => {
        calls.mix += 1;
        return planner.selectEnemyMix(options);
      },
      evaluateStep: (input) => {
        calls.evaluate += 1;
        return planner.evaluateStep(input);
      },
      summariseSweep: (steps, reason) => {
        calls.summarise += 1;
        return planner.summariseSweep(steps, reason);
      },
    };
    const { measure } = scriptedMeasure({ 50: 60, 100: 25 });

    const run = await runSweep(
      sweepArgs(),
      sweepDeps(measure, { planner: countingPlanner }),
    );

    // Two measured steps, one plan, one summary: the driver makes no decision
    // of its own — the stop rule and headline are the planner's.
    expect(calls).toEqual({
      plan: 1,
      loadout: 2,
      mix: 2,
      evaluate: 2,
      summarise: 1,
    });
    expect(run.report.headline).toBe(run.summary.headline);
  });
});

// ── A failed measurement must abort, not publish ──────────────────────

describe('sweep driver — a failed measurement aborts the run', () => {
  it('rejects with a SweepRunError naming the step and writes no verdict', async () => {
    const { measure } = scriptedMeasure({ 50: 60, 100: 'fail' });
    const files = fileWriter();

    const run = runSweep(
      sweepArgs(),
      sweepDeps(measure, { writeFile: files.writeFile }),
    );

    await expect(run).rejects.toThrow(SweepRunError);
    await expect(run).rejects.toThrow(/step 1 \(100 enemies\)/);
    // Only the successful step's raw report was written; no verdict exists.
    expect(files.order).toEqual([stepPath(50)]);
    expect(files.files.has(OUT)).toBe(false);
  });

  it(
    'rejects an unusable measurement report instead of publishing a partial verdict',
    async () => {
      const { measure } = scriptedMeasure({ 50: 60, 100: 'no-fps' });
      const files = fileWriter();

      const run = runSweep(
        sweepArgs(),
        sweepDeps(measure, { writeFile: files.writeFile }),
      );

      await expect(run).rejects.toThrow(SweepRunError);
      await expect(run).rejects.toThrow(/step 1 \(100 enemies\)/);
      expect(files.files.has(OUT)).toBe(false);
    },
  );
});

// ── The table and the verdict JSON ────────────────────────────────────

describe('sweep driver — table and JSON report', () => {
  it('formats a per-step table with loadout levels, mix, FPS and verdict plus the headline', async () => {
    const { measure } = scriptedMeasure({ 50: 60, 100: 55, 150: 25 });

    const run = await runSweep(sweepArgs(), sweepDeps(measure));

    expect(run.table).toContain(
      'playable to 100 enemies; first failure at 150 with average 25.0 FPS',
    );
    expect(run.table).toContain('150');
    expect(run.table).toContain('playable');
    expect(run.table).toContain('failure');

    // Every row carries the loadout ids and their (non-maxed) levels.
    for (const step of run.report.steps) {
      for (const grant of [
        ...step.setup.loadout.weapons,
        ...step.setup.loadout.powerUps,
      ]) {
        expect(run.table).toContain(`${grant.id} L${grant.level}`);
      }
    }

    // The rows carry the seeded shoot/dive mix and the FPS figures.
    const failureRow = run.report.steps[run.report.steps.length - 1];
    expect(run.table).toContain(
      `${Math.round(failureRow.setup.mix.divingProportion * 100)}%`,
    );
    expect(run.table).toContain('25.0');
    expect(run.table).toContain(`verdict: ${run.outPath}`);
    // The table is the exported formatter's output, not a second copy.
    expect(formatSweepTable(run.report)).toBe(run.table);
  });

  it('records the provenance fields and each step raw report path', async () => {
    const { measure } = scriptedMeasure({ 50: 60, 100: 25 });

    const run = await runSweep(
      sweepArgs({ seed: 42, aggression: 3 }),
      sweepDeps(measure),
    );
    const report = run.report;

    expect(report.schemaVersion).toBe(SWEEP_VERDICT_SCHEMA_VERSION);
    expect(report.mode).toBe(SWEEP_MODE);
    expect(report.scene).toBe(SWEEP_DEFAULT_SCENE);
    expect(report.seed).toBe(42);
    expect(report.aggression).toBe(3);
    expect(report.cpuThrottle).toBe(1);
    expect(report.startedAt).toBe(STARTED_AT);
    expect(report.host).toEqual({ platform: 'test-host', cpuCount: 8 });
    expect(report.commit).toBe('abc1234');
    expect(report.stopReason).toBe('below-threshold');
    expect(report.playableEnemyCount).toBe(50);
    expect(report.out).toBe(OUT);

    const [first, second] = report.steps;
    expect(first.reportFile).toBe(stepPath(50));
    expect(second.reportFile).toBe(stepPath(100));
    // Loadout (with levels), mix, FPS and the step's setup are recorded.
    expect(first.enemyCount).toBe(50);
    expect(first.setup.loadout.weapons.length).toBeGreaterThan(0);
    expect(first.setup.loadout.weapons[0].level).toBeGreaterThan(0);
    expect(first.setup.loadout.baseWeapon).toBe('cannon');
    expect(first.setup.mix.entries.length).toBeGreaterThan(0);
    expect(first.fps).toEqual({ min: 56, average: 60, max: 64 });
    expect(second.fps.average).toBe(25);
    expect(first.webgl?.renderer).toBe('test-renderer');
  });

  it('writes each raw step report and the verdict JSON through the injected writer', async () => {
    const files = fileWriter();
    const { measure } = scriptedMeasure({ 50: 60, 100: 25 });

    const run = await runSweep(
      sweepArgs(),
      sweepDeps(measure, { writeFile: files.writeFile }),
    );

    expect(files.order).toEqual([stepPath(50), stepPath(100), run.outPath]);

    const verdictText = files.files.get(run.outPath);
    expect(verdictText).toBeDefined();
    const verdict = JSON.parse(verdictText as string) as SweepRunReport;
    expect(verdict.scene).toBe(SWEEP_DEFAULT_SCENE);
    expect(verdict.steps).toHaveLength(2);
    expect(verdict.headline).toBe(run.summary.headline);

    // The raw per-step file is that step's harness report.
    const rawText = files.files.get(stepPath(50));
    expect(rawText).toBeDefined();
    const raw = JSON.parse(rawText as string) as PerfReport;
    expect(raw.fps.mean).toBe(60);
  });

  it('derives one seed and a perf-output verdict path when both are omitted', async () => {
    const files = fileWriter();
    const { setups, measure } = scriptedMeasure({ 50: 25 });

    const run = await runSweep(
      sweepArgs({ seed: null, out: null }),
      sweepDeps(measure, { writeFile: files.writeFile }),
    );

    expect(Number.isInteger(run.seed)).toBe(true);
    expect(run.seed).toBeGreaterThanOrEqual(0);
    expect(run.report.seed).toBe(run.seed);
    expect(setups[0].seed).toBe(run.seed);
    expect(run.outPath.startsWith(`${SWEEP_DEFAULT_OUT_DIR}/`)).toBe(true);
    expect(run.outPath).toMatch(/^perf-output\/sweep-.+\.json$/);
    expect(run.report.out).toBe(run.outPath);
  });
});

// ── Exit codes ────────────────────────────────────────────────────────

describe('sweep driver — exit codes', () => {
  it('returns 0 for a completed sweep and prints the table by default', async () => {
    const { measure } = scriptedMeasure({ 50: 60, 100: 60, 150: 60 });
    const capture = capturingIo();

    const code = await main(
      ['--seed', '42', '--ceiling', '150', '--out', OUT],
      sweepDeps(measure),
      capture.io,
    );

    expect(code).toBe(0);
    expect(capture.stdoutText()).toContain(
      'playable to 150 enemies; no failure within the sweep',
    );
    // The human mode prints the table, not the JSON document.
    expect(capture.stdoutText()).not.toContain('"schemaVersion"');
    expect(capture.stderrText()).toBe('');
  });

  it('returns 0 and emits the verdict JSON on stdout with --json', async () => {
    const { measure } = scriptedMeasure({ 50: 25 });
    const capture = capturingIo();

    const code = await main(
      ['--seed', '42', '--json', '--out', OUT],
      sweepDeps(measure),
      capture.io,
    );

    expect(code).toBe(0);
    const verdict = JSON.parse(capture.stdoutText()) as SweepRunReport;
    expect(verdict.mode).toBe(SWEEP_MODE);
    expect(verdict.scene).toBe(SWEEP_DEFAULT_SCENE);
    expect(verdict.steps[0].verdict).toBe('failure');
  });

  it('returns 2 with the usage text for an unknown option', async () => {
    const capture = capturingIo();

    const code = await main(
      ['--bogus'],
      sweepDeps(scriptedMeasure({}).measure),
      capture.io,
    );

    expect(code).toBe(2);
    expect(capture.stderrText()).toContain('Unknown argument: --bogus');
    expect(capture.stderrText()).toContain('usage: node scripts/perf-sweep.mjs');
    expect(capture.stdoutText()).toBe('');
  });

  it('returns 2 for a measured window below 15 seconds', async () => {
    const capture = capturingIo();

    const code = await main(
      ['--seconds', '14'],
      sweepDeps(scriptedMeasure({}).measure),
      capture.io,
    );

    expect(code).toBe(2);
    expect(capture.stderrText()).toContain('--seconds');
    expect(capture.stdoutText()).toBe('');
  });

  it('returns 1 with a clear error when a measurement fails, publishing no verdict', async () => {
    const { measure } = scriptedMeasure({ 50: 'fail' });
    const files = fileWriter();
    const capture = capturingIo();

    const code = await main(
      ['--seed', '42', '--out', OUT],
      sweepDeps(measure, { writeFile: files.writeFile }),
      capture.io,
    );

    expect(code).toBe(1);
    expect(capture.stderrText()).toContain('error');
    expect(capture.stderrText()).toContain('step 0 (50 enemies)');
    expect(capture.stdoutText()).toBe('');
    expect(files.files.has(OUT)).toBe(false);
  });
});

// ── Host-band guard (AH-0MXT7UVYH0094U16 red; AH-0MXT7V50S002MCDV green) ──────────────────────

/**
 * Host-comparability guard contract for the sweep driver (this item, red;
 * implementation sibling AH-0MXT7V50S002MCDV).
 *
 * An out-of-band run (the 2026-12-18 re-run: 1-min load 15.8 against a
 * reference sweep recorded at 3.22) must stay a recorded measurement — the
 * verdict JSON is still written and the process still exits `0` — but it must
 * say so instead of publishing a ceiling that reads as a comparison with the
 * recorded reference sweep: one caveat line naming the run load and the
 * reference band, and a headline prefix.
 *
 * Authored as `it.fails` markers (the repo's red-before/green-after
 * convention): each records a red expectation against the current driver,
 * which copies the host snapshot into the report without judging it. The
 * implementing sibling adds the guard and flips each marker back to `it`.
 */
describe('sweep driver — host-band guard', () => {
  it('writes the verdict, exits 0 and caveats an out-of-band host', async () => {
    const writer = fileWriter();
    const { measure } = scriptedMeasure({ 50: 7.2 });
    const { io, stdoutText, stderrText } = capturingIo();
    const deps = sweepDeps(measure, {
      writeFile: writer.writeFile,
      host: () => ({
        platform: 'test-host',
        cpuCount: 16,
        loadAverage: [15.8, 14.85, 15.22],
      }),
    });

    const exitCode = await main(
      ['--seed', String(SEED), '--out', OUT, '--ceiling', '50'],
      deps,
      io,
    );

    // The measurement is still recorded — only the comparison is invalidated.
    expect(exitCode).toBe(0);
    const verdict = JSON.parse(writer.files.get(OUT) ?? 'null');
    expect(verdict).not.toBeNull();
    expect(verdict.steps[0].fps.average).toBe(7.2);
    expect(verdict.playableEnemyCount).toBeNull();
    expect(verdict.hostComparable).toBe(false);
    expect(verdict.hostBand).toBeDefined();
    expect(verdict.hostBand.runLoadAverage1min).toBe(15.8);
    // Namespace access through a cast: the constant does not exist yet, and
    // a direct property access would break `tsc --noEmit` for the red specs.
    const bandMax = (planner as Record<string, unknown>)
      .SWEEP_HOST_BAND_MAX_LOAD1;
    expect(verdict.hostBand.maxLoadAverage1min).toBe(bandMax);
    expect(bandMax).toBe(8);

    // One caveat line naming the run load and the reference band.
    const output = `${stdoutText()}${stderrText()}`;
    const caveatLines = output
      .split('\n')
      .filter((line) => /caveat/i.test(line));
    expect(caveatLines).toHaveLength(1);
    expect(caveatLines[0]).toContain('15.8');
    expect(caveatLines[0]).toContain(String(bandMax));

    // The headline is prefixed so the measured ceiling cannot be read as a
    // comparison with the reference sweep: something precedes the phrase on
    // the headline line, and the line itself carries the non-comparability.
    const headlineLine = output
      .split('\n')
      .find((line) => line.includes('playable to 0 enemies'));
    expect(headlineLine).toBeDefined();
    expect(headlineLine?.indexOf('playable to 0 enemies')).toBeGreaterThan(
      '[sweep] '.length,
    );
    expect(headlineLine).toMatch(/not comparable/i);
  });

  it('keeps an in-band run uncaveated and the headline unchanged', async () => {
    const writer = fileWriter();
    const { measure } = scriptedMeasure({ 50: 46.7, 100: 27.3 });
    const { io, stdoutText, stderrText } = capturingIo();
    const deps = sweepDeps(measure, {
      writeFile: writer.writeFile,
      host: () => ({
        platform: 'test-host',
        cpuCount: 16,
        loadAverage: [3.22, 6.27, 4.73],
      }),
    });

    const exitCode = await main(
      ['--seed', String(SEED), '--out', OUT, '--ceiling', '100'],
      deps,
      io,
    );

    expect(exitCode).toBe(0);
    const verdict = JSON.parse(writer.files.get(OUT) ?? 'null');
    expect(verdict.hostComparable).toBe(true);

    const output = `${stdoutText()}${stderrText()}`;
    expect(output).not.toMatch(/caveat/i);
    // The headline line starts with the measured verdict — no prefix.
    expect(output).toContain(
      '[sweep] playable to 50 enemies; first failure at 100 with average 27.3 FPS',
    );
  });

  // ── Per-step host load (AH-0MXWPTDRO004PQA5) ────────────────────────────

  it('carries the per-step host load into the verdict and gates on the run maximum', async () => {
    const writer = fileWriter();
    const { measure } = scriptedMeasure(
      { 50: 46.7, 100: 27.3 },
      { 50: [1.2, 1.35, 1.4], 100: [9.5, 8.9, 7.1] },
    );
    const { io, stdoutText, stderrText } = capturingIo();
    const deps = sweepDeps(measure, {
      writeFile: writer.writeFile,
      // Quiet at launch; the host got busy mid-run.
      host: () => ({
        platform: 'test-host',
        cpuCount: 16,
        loadAverage: [2.49, 2.3, 2.1],
      }),
    });

    const exitCode = await main(
      ['--seed', String(SEED), '--out', OUT, '--ceiling', '100'],
      deps,
      io,
    );

    expect(exitCode).toBe(0);
    const verdict = JSON.parse(writer.files.get(OUT) ?? 'null');
    expect(verdict).not.toBeNull();
    // Each step row carries that step's host 1-minute load.
    expect(verdict.steps[0].hostLoadAverage1min).toBe(1.2);
    expect(verdict.steps[1].hostLoadAverage1min).toBe(9.5);
    // The run maximum drives the gate alongside the launch load.
    expect(verdict.hostBand.runLoadAverage1min).toBe(2.49);
    expect(verdict.hostBand.maxStepLoadAverage1min).toBe(9.5);
    expect(verdict.hostComparable).toBe(false);

    // The caveat line names the offending per-step load and the band.
    const output = `${stdoutText()}${stderrText()}`;
    const caveatLines = output
      .split('\n')
      .filter((line) => /caveat/i.test(line));
    expect(caveatLines).toHaveLength(1);
    expect(caveatLines[0]).toContain('9.5');
    expect(caveatLines[0]).toContain('8');

    // The headline is prefixed with the non-comparability marker.
    const headlineLine = output
      .split('\n')
      .find((line) => line.includes('playable to 50 enemies'));
    expect(headlineLine).toBeDefined();
    expect(headlineLine?.indexOf('playable to 50 enemies')).toBeGreaterThan(
      '[sweep] '.length,
    );
    expect(headlineLine).toMatch(/not comparable/i);
  });

  it('degrades to launch-load behaviour when the harness reports no per-step host load', async () => {
    const writer = fileWriter();
    // No per-step host load block: the report's default host carries none.
    const { measure } = scriptedMeasure({ 50: 46.7, 100: 27.3 });
    const { io, stdoutText } = capturingIo();
    const deps = sweepDeps(measure, {
      writeFile: writer.writeFile,
      host: () => ({
        platform: 'test-host',
        cpuCount: 16,
        loadAverage: [3.22, 6.27, 4.73],
      }),
    });

    const exitCode = await main(
      ['--seed', String(SEED), '--out', OUT, '--ceiling', '100'],
      deps,
      io,
    );

    expect(exitCode).toBe(0);
    const verdict = JSON.parse(writer.files.get(OUT) ?? 'null');
    expect(verdict.hostComparable).toBe(true);
    expect(verdict.hostBand.runLoadAverage1min).toBe(3.22);
    expect(verdict.hostBand.maxStepLoadAverage1min).toBeNull();
    expect(verdict.steps[0].hostLoadAverage1min).toBeNull();
    expect(verdict.steps[1].hostLoadAverage1min).toBeNull();
    expect(stdoutText()).not.toMatch(/caveat/i);
  });
});

// ── Direct invocation (the shell contract) ──────────────────────────

describe('sweep driver — direct invocation forwards argv (AH-0MW6CORAZ001FZZ3)', () => {
  /** The script the `npm run perf:sweep` entry runs. */
  const scriptPath = resolve(process.cwd(), 'scripts/perf-sweep.mjs');

  /**
   * Run the script exactly as the shell does (`node scripts/perf-sweep.mjs
   * <args>`). A regression that drops argv (the reported bug) starts the
   * default sweep — Vite plus a headless Chromium for a 30-minute budget — so
   * the timeout turns that hang into a fast, obvious failure instead of a
   * stuck suite.
   */
  function runShell(...args: string[]) {
    return spawnSync(process.execPath, [scriptPath, ...args], {
      encoding: 'utf8',
      env: cliSpawnEnv(),
      timeout: 20_000,
    });
  }

  it('prints the usage text and exits 0 for --help, without booting a browser', () => {
    const result = runShell('--help');

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('usage: node scripts/perf-sweep.mjs');
    expect(result.stdout).toContain('--ceiling N');
    expect(result.stderr).toBe('');
  });

  it('reports a usage error for an unknown shell flag instead of running the sweep', () => {
    const result = runShell('--bogus');

    expect(result.status).toBe(2);
    expect(result.stderr).toContain('Unknown argument: --bogus');
    expect(result.stdout).toBe('');
  });
});
