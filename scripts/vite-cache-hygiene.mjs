#!/usr/bin/env node
/**
 * Read-only Vite dep-cache hygiene report (AH-0MY6DIUJB005X60J).
 *
 * Reports how much orphaned `deps_temp_*` debris has accumulated in the
 * shared `node_modules/.vite` dep cache — count and total bytes — and
 * **never mutates anything**. Unlike `scripts/clean-vite-cache.mjs`, this
 * script has no `--apply`, no delete and no rename path at all: classification
 * comes from `classifyCacheEntries` (no duplicated logic) and the report is
 * safe to run while other agents' suites are mid-run against the shared cache.
 *
 * Removal remains the sole job of `clean-vite-cache.mjs --apply`.
 */

import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  DEFAULT_CACHE_DIR,
  TEMP_PREFIX,
  classifyCacheEntries,
  formatBytes,
} from './clean-vite-cache.mjs';

const USAGE =
  `Usage: node scripts/vite-cache-hygiene.mjs [--cache <dir>] [--json]\n` +
  `Read-only: this report never deletes or modifies cache entries.\n` +
  `To remove orphaned ${TEMP_PREFIX}* directories use scripts/clean-vite-cache.mjs --apply.`;

/**
 * Builds the read-only hygiene report for a Vite cache directory.
 *
 * @param {{ cacheDir?: string }} [options]
 * @returns {{
 *   cacheDir: string,
 *   exists: boolean,
 *   readOnly: true,
 *   tempCount: number,
 *   tempBytes: number,
 *   orphanDirs: Array<{ name: string, bytes: number }>,
 *   preserved: string[],
 *   other: string[],
 * }}
 */
export function reportCacheHygiene({ cacheDir = DEFAULT_CACHE_DIR } = {}) {
  const entries = classifyCacheEntries(cacheDir);
  return {
    cacheDir: entries.cacheDir,
    exists: entries.exists,
    readOnly: true,
    tempCount: entries.tempCount,
    tempBytes: entries.tempBytes,
    orphanDirs: entries.tempDirs.map((entry) => ({ name: entry.name, bytes: entry.bytes })),
    preserved: entries.preserved,
    other: entries.other,
  };
}

/**
 * Parses CLI arguments (exported for tests).
 * Any flag that suggests mutation is rejected outright — this script is
 * read-only by construction.
 */
export function parseArgs(argv) {
  const args = {
    cacheDir: DEFAULT_CACHE_DIR,
    json: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--cache') {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) {
        throw new Error('--cache requires a directory argument');
      }
      args.cacheDir = resolve(value);
      i += 1;
    } else if (arg === '--json') {
      args.json = true;
    } else if (arg === '--help' || arg === '-h') {
      args.help = true;
    } else {
      throw new Error(
        `Unknown argument: ${arg} (this report is read-only; use scripts/clean-vite-cache.mjs --apply to remove orphaned ${TEMP_PREFIX}* directories)`,
      );
    }
  }
  return args;
}

/** CLI entry point. Returns a process exit code. */
export function main(argv = process.argv.slice(2), { logger = console } = {}) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    logger.error(error.message);
    logger.error(USAGE);
    return 2;
  }
  if (args.help) {
    logger.log(USAGE);
    return 0;
  }

  const report = reportCacheHygiene({ cacheDir: args.cacheDir });

  if (args.json) {
    logger.log(JSON.stringify(report, null, 2));
  } else if (!report.exists) {
    logger.log(`No Vite cache at ${report.cacheDir} — 0 orphaned ${TEMP_PREFIX}* dir(s).`);
  } else {
    logger.log(
      `${report.tempCount} orphaned ${TEMP_PREFIX}* dir(s) (${formatBytes(report.tempBytes)})` +
        ` in ${report.cacheDir}; read-only report, nothing removed.`,
    );
  }
  return 0;
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (invokedDirectly) {
  process.exitCode = main();
}
