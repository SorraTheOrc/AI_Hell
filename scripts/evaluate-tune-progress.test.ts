/**
 * `--tune` observability: per-run progress on stderr and the opt-in
 * bounded-runtime watchdog (AH-0MVSE1OPF008G1SB, parent AH-0MVIKLOOJ0058Z9B).
 *
 * The 2026-10-21 negative probe stalled for 166.6 minutes with **no output at
 * all** between start and the final summary, so the only signal was a silent
 * process. These cases pin the two fixes:
 *
 * 1. one progress line per completed game on **stderr** (stdout stays
 *    byte-identical, so the artifact/print parity and determinism tests are
 *    unaffected) plus the phase transitions;
 * 2. `--watchdog <seconds>` (default `0` = off) aborts the run with a
 *    diagnostic naming the phase and exit code `124`, with the CSV restored —
 *    the accepted limitation (a blocking synchronous sweep cannot be
 *    interrupted) is documented in `docs/BALANCING.md` and `--help`.
 *
 * Every spawned run uses the byte-level **no-op** edit (`boss.health` is
 * already `1`), so the tracked balance CSV is never left partially edited for
 * another test to load — the same reason `scripts/tune-verify.e2e.test.ts` is
 * gated.
 *
 * **Test isolation (`EVAL_TUNE_DATA_ROOT`):** every case here copies the
 * shipped balance CSV into a per-test temp data root and spawns the CLI with
 * `EVAL_TUNE_DATA_ROOT` pointing at it. The edit, journal and digest
 * assertions therefore read and write only that directory — no shared
 * `src/data` mutable state — so a sibling vitest worker holding a journal (or
 * editing the tracked CSV) in the same parallel run can never fail these
 * cases (AH-0MW22FTXP004Z4G5).
 *
 * @vitest-environment node
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { cliSpawnEnv } from './cliChildEnv';
import { EVALUATE_USAGE } from './evaluate.mjs';

const REPO_ROOT = resolve(fileURLToPath(import.meta.url), '../..');
const CLI = resolve(REPO_ROOT, 'scripts/evaluate.mjs');
const SHIPPED_CSV = resolve(REPO_ROOT, 'src/data/enemy-configs.csv');

/** `boss.health` is 1 in the shipped CSV, so this edit is a byte-level no-op. */
const NOOP_SET = ['--set', 'enemy-configs.csv', 'boss.health=1'];

/**
 * Creates a per-test data root in the OS temp dir holding a copy of the
 * shipped balance CSV, and returns the directory. `--tune` is pointed here via
 * `EVAL_TUNE_DATA_ROOT` so its edit and journal never touch `src/data`.
 */
function makeTempDataRoot(): string {
  const dataRoot = mkdtempSync(join(tmpdir(), 'tune-data-'));
  copyFileSync(SHIPPED_CSV, join(dataRoot, 'enemy-configs.csv'));
  return dataRoot;
}

/** Runs the real CLI (with an optional redirected data root) and captures both streams. */
function runCli(args: string[], dataRoot?: string) {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    timeout: 180_000,
    env: cliSpawnEnv(dataRoot ? { EVAL_TUNE_DATA_ROOT: dataRoot } : {}),
  });
  return {
    // The spawned CLI's pid identifies the journal it writes (see
    // `journalsOwnedBy`); a run killed before spawn reports `undefined`.
    pid: result.pid,
    status: result.status,
    signal: result.signal,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };
}

/** md5 of the balance CSV in `dataRoot`, so a failure names the two digests. */
function csvDigest(dataRoot: string): string {
  return createHash('md5').update(readFileSync(join(dataRoot, 'enemy-configs.csv'))).digest('hex');
}

/** The `[tune] …` progress lines, in order. */
function progressLines(stderr: string): string[] {
  return stderr.split('\n').filter((line) => line.startsWith('[tune] '));
}

/**
 * The `*.tune-journal` files written by process `pid` in the per-test
 * `dataRoot`.
 *
 * Because this case spawns the CLI with `EVAL_TUNE_DATA_ROOT`, the journal is
 * written beside the temp CSV, not in the shared `src/data` directory. The
 * recorded `pid` keeps the assertion about **this run** even in a directory
 * shared by another concurrent worker (AH-0MW251IE0006K5DS).
 *
 * A journal is published by an atomic rename, so a visible journal is always a
 * complete one: an unreadable journal is a real failure and counts as owned.
 */
function journalsOwnedBy(pid: number | undefined, dataRoot: string): string[] {
  return readdirSync(dataRoot)
    .filter((file) => file.endsWith('.tune-journal'))
    .filter((file) => {
      try {
        const journal = JSON.parse(readFileSync(join(dataRoot, file), 'utf8')) as { pid?: number };
        return journal.pid === pid;
      } catch {
        return true;
      }
    });
}

describe('--tune per-run progress on stderr (AC1/AC5)', () => {
  it('writes one line per completed run per sweep, and the phase transitions', () => {
    const outDir = mkdtempSync(join(tmpdir(), 'tune-progress-'));
    const dataRoot = makeTempDataRoot();
    const before = csvDigest(dataRoot);
    try {
      const run = runCli(['--tune', ...NOOP_SET, '--games', '3', '--ticks', '200', '--out', outDir], dataRoot);
      expect(run.status, run.stderr).toBe(0);

      const lines = progressLines(run.stderr);
      expect(lines).toEqual([
        '[tune] baseline 1/3 seed=1 policy=competent',
        '[tune] baseline 2/3 seed=2 policy=competent',
        '[tune] baseline 3/3 seed=3 policy=competent',
        '[tune] edit applied: enemy-configs.csv boss.health 1 -> 1',
        '[tune] candidate 1/3 seed=1 policy=competent',
        '[tune] candidate 2/3 seed=2 policy=competent',
        '[tune] candidate 3/3 seed=3 policy=competent',
        '[tune] comparing baseline and candidate',
        '[tune] restoring the edited CSV',
      ]);

      // stdout is the report only: progress never leaks into it (AC5 parity).
      expect(run.stdout).not.toContain('[tune]');
      expect(run.stdout).toContain('Tune comparison');
      // The run still produced its four artifacts and left the CSV untouched.
      expect(readdirSync(outDir).sort()).toEqual([
        'tune-baseline-report.json',
        'tune-candidate-report.json',
        'tune-comparison.json',
        'tune-comparison.txt',
      ]);
      expect(csvDigest(dataRoot)).toBe(before);
    } finally {
      rmSync(outDir, { recursive: true, force: true });
      rmSync(dataRoot, { recursive: true, force: true });
    }
  }, 300_000);
});

describe('--tune redirected data root warning (AC5)', () => {
  it('documents the seam as a test-isolation hook in --help', () => {
    expect(EVALUATE_USAGE).toContain('EVAL_TUNE_DATA_ROOT');
    expect(EVALUATE_USAGE).toMatch(/[Tt]est isolation/);
  });

  it('warns when a value-changing --set targets a redirected data root', () => {
    const outDir = mkdtempSync(join(tmpdir(), 'tune-redirect-warn-'));
    const dataRoot = makeTempDataRoot();
    try {
      const run = runCli([
        '--tune',
        '--set', 'enemy-configs.csv', 'boss.health=7',
        '--games', '1',
        '--ticks', '100',
        '--out', outDir,
      ], dataRoot);
      expect(run.status, run.stderr).toBe(0);
      // The edit lands in the temp root, so the sweep (which reads the
      // bundled store) diverges — the seam says so on stderr.
      expect(run.stderr).toContain('[tune] warning: --set edits a redirected data root');
      expect(run.stderr).toContain('EVAL_TUNE_DATA_ROOT=');
    } finally {
      rmSync(outDir, { recursive: true, force: true });
      rmSync(dataRoot, { recursive: true, force: true });
    }
  }, 300_000);
});

describe('--watchdog bounded-runtime guard (AC2/AC6)', () => {
  it('aborts with exit 124, names the phase and restores the CSV', () => {
    const outDir = mkdtempSync(join(tmpdir(), 'tune-watchdog-'));
    const dataRoot = makeTempDataRoot();
    const before = csvDigest(dataRoot);
    try {
      // A budget far below a real sweep: the deadline is consumed during the
      // first phase, so the run aborts deterministically without a stall.
      const run = runCli([
        '--tune',
        ...NOOP_SET,
        '--games',
        '2',
        '--ticks',
        '200',
        '--out',
        outDir,
        '--watchdog',
        '0.001',
      ], dataRoot);
      expect(run.status, run.stderr).toBe(124);
      expect(run.stderr).toMatch(/tune watchdog expired after [\d.]+ s during /);
      expect(run.stderr).toContain('exit code 124');
      // The guard restores before it exits: no journal of this run, no dirty CSV.
      expect(csvDigest(dataRoot)).toBe(before);
      expect(journalsOwnedBy(run.pid, dataRoot)).toEqual([]);
    } finally {
      rmSync(outDir, { recursive: true, force: true });
      rmSync(dataRoot, { recursive: true, force: true });
    }
  }, 300_000);

  it('is off by default: no watchdog line and no 124 exit', () => {
    const outDir = mkdtempSync(join(tmpdir(), 'tune-watchdog-off-'));
    const dataRoot = makeTempDataRoot();
    try {
      const run = runCli(['--tune', ...NOOP_SET, '--games', '1', '--ticks', '100', '--out', outDir], dataRoot);
      expect(run.status, run.stderr).toBe(0);
      expect(run.stderr).not.toContain('tune watchdog');
    } finally {
      rmSync(outDir, { recursive: true, force: true });
      rmSync(dataRoot, { recursive: true, force: true });
    }
  }, 300_000);

  it('rejects a non-numeric or negative budget with exit 2 and a usage diagnostic', () => {
    for (const bad of ['abc', '-5']) {
      const run = runCli([
        '--tune',
        ...NOOP_SET,
        '--games',
        '1',
        '--ticks',
        '1',
        '--out',
        join(tmpdir(), 'tune-watchdog-bad'),
        '--watchdog',
        bad,
      ]);
      expect(run.status, `${bad}: ${run.stderr}`).toBe(2);
      expect(run.stderr).toContain('--watchdog expects a non-negative number of seconds');
    }
  }, 300_000);
});
