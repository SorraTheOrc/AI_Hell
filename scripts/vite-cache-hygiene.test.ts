/**
 * Hermetic tests for the read-only Vite dep-cache hygiene entry point
 * (`scripts/vite-cache-hygiene.mjs`), work item AH-0MY6DIUJB005X60J.
 *
 * A temporary cache fixture stands in for the real shared
 * `node_modules/.vite`, so the tests never touch the real cache. Every
 * mutating path is proved absent: the fixture tree is snapshotted before
 * and after each run and must be byte-for-byte identical.
 *
 * @vitest-environment node
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';

import {
  main,
  parseArgs,
  reportCacheHygiene,
} from './vite-cache-hygiene.mjs';

let cacheDir: string;

/** Populates `dir` with orphans plus valid pre-bundles and other entries. */
function seedCache(dir: string, orphans: string[] = ['deps_temp_beef', 'deps_temp_cafe']) {
  mkdirSync(join(dir, 'deps'), { recursive: true });
  writeFileSync(join(dir, 'deps', 'a.js'), 'export const a = 1;');
  mkdirSync(join(dir, 'deps_ssr'), { recursive: true });
  mkdirSync(join(dir, 'vitest'), { recursive: true });
  writeFileSync(join(dir, 'vitest', 'entry.json'), '{}');
  for (const orphan of orphans) {
    const payload = orphan === 'deps_temp_beef' ? 'x'.repeat(1024) : 'y'.repeat(512);
    mkdirSync(join(dir, orphan, 'nested'), { recursive: true });
    writeFileSync(join(dir, orphan, 'nested', 'chunk.js'), payload);
  }
}

/**
 * Snapshots every path under `dir` (relative path → kind + size + mtime), so
 * a run can be proven to have left the cache completely untouched.
 */
function snapshotTree(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (current: string) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = join(current, entry.name);
      const rel = relative(dir, full);
      if (entry.isDirectory()) {
        out[rel] = 'dir';
        walk(full);
      } else if (entry.isFile()) {
        const st = statSync(full);
        out[rel] = `file:${st.size}:${st.mtimeMs}`;
      }
    }
  };
  walk(dir);
  return out;
}

beforeEach(() => {
  cacheDir = mkdtempSync(join(tmpdir(), 'aihell-vite-hygiene-'));
});

afterEach(() => {
  rmSync(cacheDir, { recursive: true, force: true });
});

describe('reportCacheHygiene', () => {
  it('reports orphan count and total bytes via classifyCacheEntries (AC1)', () => {
    seedCache(cacheDir);

    const report = reportCacheHygiene({ cacheDir });

    expect(report.exists).toBe(true);
    expect(report.tempCount).toBe(2);
    expect(report.tempBytes).toBe(1024 + 512);
    expect(report.orphanDirs.map((entry) => entry.name)).toEqual([
      'deps_temp_beef',
      'deps_temp_cafe',
    ]);
    expect(report.preserved).toEqual(['deps', 'deps_ssr']);
    expect(report.other).toEqual(['vitest']);
  });

  it('reports a missing cache directory gracefully as zero orphans', () => {
    const report = reportCacheHygiene({ cacheDir: join(cacheDir, 'does-not-exist') });

    expect(report.exists).toBe(false);
    expect(report.tempCount).toBe(0);
    expect(report.tempBytes).toBe(0);
    expect(report.orphanDirs).toEqual([]);
  });

  it('counts an empty cache as clean', () => {
    const report = reportCacheHygiene({ cacheDir });

    expect(report.exists).toBe(true);
    expect(report.tempCount).toBe(0);
    expect(report.tempBytes).toBe(0);
  });

  it('never mutates the cache (AC1 read-only guarantee)', () => {
    seedCache(cacheDir);
    const before = snapshotTree(cacheDir);

    reportCacheHygiene({ cacheDir });

    expect(snapshotTree(cacheDir)).toEqual(before);
  });
});

describe('parseArgs', () => {
  it('defaults to human-readable report of the default cache', () => {
    const args = parseArgs([]);

    expect(args.json).toBe(false);
    expect(args.help).toBe(false);
    expect(args.cacheDir).toMatch(/node_modules[/\\]\.vite$/);
  });

  it('parses --cache and --json', () => {
    const args = parseArgs(['--cache', 'x/y', '--json']);

    expect(args.json).toBe(true);
    expect(args.cacheDir.endsWith('x/y')).toBe(true);
  });

  it.each(['--apply', '--force', '--delete', '--nuke'])(
    'has no mutation path: rejects %s',
    (flag) => {
      expect(() => parseArgs([flag])).toThrow(/Unknown argument/);
      expect(() => parseArgs([flag])).toThrow(/read-only/);
    },
  );

  it('rejects an unknown argument', () => {
    expect(() => parseArgs(['--wat'])).toThrow(/Unknown argument/);
  });

  it('rejects --cache without a directory', () => {
    expect(() => parseArgs(['--cache'])).toThrow(/--cache requires a directory argument/);
  });
});

describe('main', () => {
  it('prints a human-readable report, returns 0 and leaves the cache untouched', () => {
    seedCache(cacheDir, ['deps_temp_beef']);
    const before = snapshotTree(cacheDir);
    const calls: string[] = [];

    const code = main(['--cache', cacheDir], { logger: capture(calls) });

    expect(code).toBe(0);
    const output = calls.join('\n');
    expect(output).toContain('1 orphaned deps_temp_* dir(s)');
    expect(output).toContain('1.0 KB');
    expect(output).toContain(cacheDir);
    expect(snapshotTree(cacheDir)).toEqual(before);
    expect(existsSync(join(cacheDir, 'deps_temp_beef'))).toBe(true);
  });

  it('--json prints a machine-readable report (AC4) and mutates nothing', () => {
    seedCache(cacheDir, ['deps_temp_beef']);
    const before = snapshotTree(cacheDir);
    const calls: string[] = [];

    const code = main(['--json', '--cache', cacheDir], { logger: capture(calls) });

    expect(code).toBe(0);
    const parsed = JSON.parse(calls[0]);
    expect(parsed.exists).toBe(true);
    expect(parsed.tempCount).toBe(1);
    expect(parsed.tempBytes).toBe(1024);
    expect(parsed.orphanDirs).toEqual([{ name: 'deps_temp_beef', bytes: 1024 }]);
    expect(parsed.readOnly).toBe(true);
    expect(snapshotTree(cacheDir)).toEqual(before);
  });

  it('reports a missing cache gracefully with exit 0', () => {
    const missing = join(cacheDir, 'nope');
    const calls: string[] = [];

    const code = main(['--cache', missing], { logger: capture(calls) });

    expect(code).toBe(0);
    expect(calls.join('\n')).toMatch(/No Vite cache/);
  });

  it('--json reports exists:false with zero orphans for a missing cache', () => {
    const missing = join(cacheDir, 'nope');
    const calls: string[] = [];

    const code = main(['--json', '--cache', missing], { logger: capture(calls) });

    expect(code).toBe(0);
    const parsed = JSON.parse(calls[0]);
    expect(parsed.exists).toBe(false);
    expect(parsed.tempCount).toBe(0);
    expect(parsed.tempBytes).toBe(0);
  });

  it('returns usage error (2) for an unknown or mutating flag', () => {
    const calls: string[] = [];

    const code = main(['--apply'], { logger: capture(calls) });

    expect(code).toBe(2);
    expect(calls.join('\n')).toMatch(/Unknown argument/);
    expect(calls.join('\n')).toMatch(/read-only/i);
  });

  it('--help prints usage and returns 0', () => {
    const calls: string[] = [];

    const code = main(['--help'], { logger: capture(calls) });

    expect(code).toBe(0);
    expect(calls.join('\n')).toMatch(/Usage: node scripts\/vite-cache-hygiene\.mjs/);
  });
});

/** Builds a minimal Console-like spy collecting every call. */
function capture(calls: string[]) {
  return {
    log: (message: string) => void calls.push(String(message)),
    warn: (message: string) => void calls.push(String(message)),
    error: (message: string) => void calls.push(String(message)),
  } as unknown as Console;
}
