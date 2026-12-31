#!/usr/bin/env node
/**
 * Campaign churn / purposefulness measurement shell
 * (AH-0MWXMI93200916Z7 · AC1/AC6).
 *
 * Flies the shipped competent brain over the shipped campaign on fixed seeds
 * and reports the purposefulness (committed-goal switch rate, mean hold) and
 * turn-churn counters (turn duty cycle, flips, reversals, forward toggles,
 * reverse presses) alongside the collection figures (power-ups, enemies
 * destroyed, avoidable hits, minerals per minute).
 *
 * Two documented arms:
 *
 * ```bash
 * # shipped brain (the candidate)
 * node scripts/bot-churn.mjs --out eval-output/churn-candidate
 *
 * # pre-change brain: the same code with the opportunistic payoff, the
 * # threat-pressure urgency and the on-route diversion zeroed (the documented
 * # kill switches)
 * node scripts/bot-churn.mjs --pre-change --out eval-output/churn-baseline
 *
 * # fail when any AC5/AC6 counter regressed in the candidate arm
 * node scripts/bot-churn.mjs --compare eval-output/churn-baseline/churn-report.json
 * ```
 *
 * The measurement is deterministic (seeded arena, pure folds, no wall clock),
 * so a re-run reproduces the figures byte for byte. The counters are the same
 * folds the test suite pins (`src/ai/eval/purposefulness`,
 * `src/ai/eval/turnChurn`).
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadCore } from './evaluate.mjs';

const USAGE = `Usage: node scripts/bot-churn.mjs [options]

Fly the shipped campaign with the competent bot and report the purposefulness
and turn-churn counters (AH-0MWXMI93200916Z7 AC1/AC6).

Options:
  --seeds <count>     Seeds 1..count (default 3)
  --ticks <count>     Ticks per run (default 18000, the batch campaign window)
  --pre-change        Fly the pre-change arm (opportunistic payoff,
                      threat-pressure urgency and on-route diversion zeroed
                      kill switches)
  --tunable <k>=<v>   Override one competent tunable for the arm (repeatable),
                      e.g. --tunable onRouteDiversionWeight=0 for the
                      isolated on-route pre-change arm
  --human-preset <n>  Fly the human block of the named bot-tuning preset in
                      src/data/bot-tuning.json (e.g. "Default"), so the run
                      measures the configuration the game actually plays
  --preset <n>        Fly the named bot-tuning preset's full configuration
                      (both the competent and human blocks) from
                      src/data/bot-tuning.json (e.g. "Default")
  --wave-clock        Supply the campaign's timed-wave clock to the policy
                      snapshot (the arena campaign normally reports wave: null)
  --compare <path>    Compare against a previously written churn-report.json and
                      exit 1 when any counter regressed (no new run)
  --out <dir>         Write churn-report.json into this directory
  --json              Print the report JSON instead of the table
  --help              Show this help
`;

/** Parses the CLI arguments into an options object. */
export function parseBotChurnArgs(argv) {
  const options = {
    seeds: 3,
    ticks: null,
    preChange: false,
    tunables: {},
    compare: null,
    humanPreset: null,
    preset: null,
    waveClock: false,
    out: null,
    json: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      i += 1;
      if (i >= argv.length) throw new Error(`${arg} requires a value`);
      return argv[i];
    };
    switch (arg) {
      case '--seeds':
        options.seeds = Number(next());
        break;
      case '--ticks':
        options.ticks = Number(next());
        break;
      case '--pre-change':
        options.preChange = true;
        break;
      case '--tunable': {
        const spec = next();
        const index = spec.indexOf('=');
        if (index <= 0 || index === spec.length - 1) {
          throw new Error('--tunable must be <key>=<value>');
        }
        const key = spec.slice(0, index).trim();
        const value = Number(spec.slice(index + 1));
        if (!key || !Number.isFinite(value)) {
          throw new Error(`--tunable must be <key>=<number>: ${spec}`);
        }
        options.tunables[key] = value;
        break;
      }
      case '--human-preset':
        options.humanPreset = next();
        break;
      case '--preset':
        options.preset = next();
        break;
      case '--wave-clock':
        options.waveClock = true;
        break;
      case '--compare':
        options.compare = next();
        break;
      case '--out':
        options.out = next();
        break;
      case '--json':
        options.json = true;
        break;
      case '--help':
      case '-h':
        options.help = true;
        break;
      default:
        throw new Error(`Unknown option: ${arg}`);
    }
  }
  if (!Number.isInteger(options.seeds) || options.seeds < 1) {
    throw new Error('--seeds must be a positive integer');
  }
  if (options.ticks !== null && (!Number.isInteger(options.ticks) || options.ticks < 1)) {
    throw new Error('--ticks must be a positive integer');
  }
  return options;
}

/**
 * Reads one bot-tuning preset's `human` block from the bundled baseline.
 *
 * The block is already a flat map of `BotHumanInputTunables` names, and the
 * governor fills any key it does not carry from its own compiled defaults, so
 * handing this straight to `measureBotChurn` flies exactly the human-input
 * configuration the game plays for that preset (AH-0MXLSTZFM0086W20 · AC4).
 */
function readPresetConfig(name) {
  const blob = JSON.parse(readFileSync('src/data/bot-tuning.json', 'utf8'));
  const config = (blob.configs ?? []).find((entry) => entry.name === name);
  if (!config) {
    throw new Error(`No bot-tuning preset named "${name}" in src/data/bot-tuning.json`);
  }
  return config;
}

function readPresetHumanInput(name) {
  const config = readPresetConfig(name);
  const human = config.values?.human;
  if (!human || typeof human !== 'object') {
    throw new Error(`Bot-tuning preset "${name}" carries no human block`);
  }
  return human;
}

/** Renders the pooled figures as a stable, readable table. */
export function formatBotChurnTable(report, armLabel) {
  const lines = [];
  lines.push(
    `Churn report — ${armLabel} — seeds ${report.seeds.join(',')} × ${report.ticks} ticks`,
  );
  lines.push('');
  lines.push('Collection (mean per deployment)');
  lines.push(`  power-ups            ${report.pooled.collection.powerUps}`);
  lines.push(`  enemies destroyed    ${report.pooled.collection.enemiesDestroyed}`);
  lines.push(`  avoidable hits       ${report.pooled.collection.avoidableHits}`);
  lines.push(`  minerals             ${report.pooled.collection.minerals}`);
  lines.push(`  minerals / minute    ${report.pooled.collection.mineralsPerMinute}`);
  lines.push('');
  lines.push('Purposefulness (mean)');
  lines.push(`  goal switch rate     ${report.pooled.purposefulness.goalSwitchRate}`);
  lines.push(`  mean hold (s)        ${report.pooled.purposefulness.meanHoldSeconds}`);
  lines.push('');
  lines.push('Turn churn (mean)');
  lines.push(`  turn duty cycle      ${report.pooled.turnChurn.turnDutyCycle}`);
  lines.push(`  turn flips           ${report.pooled.turnChurn.turnFlips}`);
  lines.push(`  turn reversals       ${report.pooled.turnChurn.turnReversals}`);
  lines.push(`  forward toggles      ${report.pooled.turnChurn.forwardToggles}`);
  lines.push(`  reverse presses      ${report.pooled.turnChurn.reversePresses}`);
  lines.push('');
  lines.push('Turn press shape (mean)');
  lines.push(`  turn presses         ${report.pooled.press.turnPresses}`);
  lines.push(
    `  mean press (s)       ${report.pooled.press.turnPressMeanSeconds}`,
  );
  lines.push(
    `  shortest press (s)   ${report.pooled.press.turnPressMinSeconds}`,
  );
  lines.push(`  short presses        ${report.pooled.press.turnShortPresses}`);
  lines.push('');
  lines.push('Per seed');
  for (const run of report.runs) {
    lines.push(
      `  seed ${run.seed}: powerUps ${run.collection.powerUps}, enemies ${run.collection.enemiesDestroyed}, ` +
        `avoidableHits ${run.collection.avoidableHits}, minerals/min ${run.collection.mineralsPerMinute}, ` +
        `switches/s ${run.purposefulness.goalSwitchRate}, hold ${run.purposefulness.meanHoldSeconds}s, ` +
        `duty ${run.turnChurn.turnDutyCycle}, reversals ${run.turnChurn.turnReversals}, ` +
        `forwardToggles ${run.turnChurn.forwardToggles}, reversePresses ${run.turnChurn.reversePresses}, ` +
        `turnPresses ${run.turnChurn.turnPresses}, meanPress ${run.turnChurn.turnPressMeanSeconds}s, ` +
        `minPress ${run.turnChurn.turnPressMinSeconds}s, shortPresses ${run.turnChurn.turnShortPresses}`,
    );
  }
  return lines.join('\n');
}

/**
 * Compares the candidate report against a saved baseline report. Returns the
 * regression list and a human-readable verdict.
 */
export function compareBotChurnReports(baselineReport, candidateReport, regressionsOf) {
  for (const key of ['seeds', 'ticks', 'dt']) {
    const before = JSON.stringify(baselineReport[key]);
    const after = JSON.stringify(candidateReport[key]);
    if (before !== after) {
      throw new Error(`Refusing to compare different sweeps: ${key} ${before} ≠ ${after}`);
    }
  }
  const regressions = regressionsOf(baselineReport.pooled, candidateReport.pooled);
  return { regressions };
}

/** CLI entry point; returns the process exit code. */
export async function main(argv) {
  const options = parseBotChurnArgs(argv);
  if (options.help) {
    process.stdout.write(USAGE);
    return 0;
  }
  const core = await (await loadCore()).core;

  if (options.compare !== null) {
    const baseline = JSON.parse(readFileSync(options.compare, 'utf8'));
    const candidate = JSON.parse(
      options.out !== null
        ? readFileSync(resolve(options.out, 'churn-report.json'), 'utf8')
        : readFileSync('eval-output/churn-candidate/churn-report.json', 'utf8'),
    );
    const { regressions } = compareBotChurnReports(baseline, candidate, core.churnRegressions);
    if (regressions.length > 0) {
      process.stderr.write('AC5/AC6 churn regression(s) — these counters regressed:\n');
      for (const row of regressions) {
        process.stderr.write(
          `  ${row.group}.${row.key}: ${row.baseline} → ${row.candidate}\n`,
        );
      }
      return 1;
    }
    process.stdout.write('AC5/AC6 churn counters: no regression against the baseline arm\n');
    return 0;
  }

  await core.hydrateBalanceConfig();
  const presetConfig =
    options.preset !== null ? readPresetConfig(options.preset) : null;
  const presetValues =
    presetConfig !== null ? core.coerceTuningValues(presetConfig.values) : null;
  const presetTunables =
    presetValues !== null ? core.toCompetentOverrides(presetValues) : {};
  const tunables = {
    ...presetTunables,
    ...(options.preChange ? core.PRE_CHANGE_KILL_SWITCHES : {}),
    ...options.tunables,
  };
  const humanInput =
    presetValues !== null
      ? core.toHumanOverrides(presetValues)
      : options.humanPreset !== null
        ? readPresetHumanInput(options.humanPreset)
        : null;
  const report = core.measureBotChurn({
    seeds: Array.from({ length: options.seeds }, (_, index) => index + 1),
    ...(options.ticks !== null ? { ticks: options.ticks } : {}),
    ...(Object.keys(tunables).length > 0 ? { tunables } : {}),
    ...(options.waveClock ? { waveClock: true } : {}),
    ...(humanInput !== null ? { humanInput } : {}),
  });
  const armLabel =
    `${options.preChange ? 'pre-change (kill switches)' : 'shipped'}` +
    `${options.preset !== null ? ` · preset ${options.preset}` : ''}` +
    `${options.humanPreset !== null ? ` · preset ${options.humanPreset}` : ''}` +
    `${options.waveClock ? ' · wave clock' : ''}`;
  const json = `${JSON.stringify(report, null, 2)}\n`;
  if (options.out !== null) {
    mkdirSync(options.out, { recursive: true });
    writeFileSync(resolve(options.out, 'churn-report.json'), json);
  }
  process.stdout.write(options.json ? json : `${formatBotChurnTable(report, armLabel)}\n`);
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (error) => {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      process.exit(1);
    },
  );
}
