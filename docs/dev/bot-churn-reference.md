# Bot-churn measurement reference (`scripts/bot-churn.mjs`)

> **Audience:** developers maintaining the bot-churn measurement tool.
> **Purpose:** reference for `bot-churn` — its arms, report shape, compare
> contract, exit codes and extension points.
> **Contract-owner:** AH-0MY1KXXM5003779I (docs) ·
> implementation AH-0MWXMI93200916Z7.

## Overview

`scripts/bot-churn.mjs` flies the shipped competent brain over the shipped
campaign on fixed seeds and reports the bot's **movement** quality and
**collection** figures: purposefulness (committed-goal switch rate, mean hold),
turn churn (turn duty cycle, flips, reversals, forward toggles, reverse
presses), turn press shape and power-up/enemy/mineral totals.

The measurement is deterministic — seeded arena, pure folds, no wall clock — so
a re-run reproduces every figure byte for byte. The user-facing workflow and
counter table live in
[EVALUATION.md § Campaign churn measurement](../EVALUATION.md#campaign-churn-measurement).

## Key files

| File | Role |
|---|---|
| `scripts/bot-churn.mjs` | CLI shell: argument parsing, arm selection, report write/print and compare verdict. |
| `src/ai/eval/botChurn.ts` | `measureBotChurn`, `churnRegressions`, `PRE_CHANGE_KILL_SWITCHES` and report types. |
| `src/ai/eval/purposefulness.ts` | Pure purposefulness folds (`goalSwitchRate`, `meanHoldSeconds`). |
| `src/ai/eval/turnChurn.ts` | Pure turn-churn and press-shape folds (`summariseTurnChurn`). |
| `src/ai/eval/index.ts` | The `core` surface `scripts/evaluate.mjs` loads (`loadCore`). |
| `src/data/bot-tuning.json` | Bot-tuning presets; `--human-preset` reads the named preset's flat `human` block, `--preset` reads both blocks. |
| `scripts/bot-churn-args.test.ts` | Argument-parser and CLI edge-case tests. |

## Options

| Option | Default | Meaning |
|---|---|---|
| `--seeds <count>` | `3` | Fly seeds `1..count`; must be a positive integer. |
| `--ticks <count>` | `18000` | Ticks per run (the batch campaign window at 60 Hz); positive integer. |
| `--pre-change` | off | Fly the pre-change arm with the documented kill switches applied. |
| `--tunable <k>=<v>` | — | Override one competent tunable for the arm; repeatable, value must be numeric. |
| `--human-preset <name>` | — | Fly the named bot-tuning preset's human block from `src/data/bot-tuning.json`. |
| `--preset <name>` | — | Fly the named bot-tuning preset's full configuration (both `competent` and `human` blocks) from `src/data/bot-tuning.json`. |
| `--wave-clock` | off | Supply the full-campaign mode's timed-wave clock (`WAVE_TIME_LIMIT_SECONDS` per wave, `active: true`) to the policy snapshot instead of `wave: null`. |
| `--compare <path>` | — | Compare against a previously written `churn-report.json`; no new run. |
| `--out <dir>` | — | Write `churn-report.json` into this directory. |
| `--json` | off | Print the report JSON instead of the table. |
| `-h`, `--help` | — | Show the usage text and exit 0. |

## Arms

- **Shipped** (default) — the compiled default tunables.
- **Pre-change** (`--pre-change`) — the same code with
  `PRE_CHANGE_KILL_SWITCHES` applied: opportunistic payoff, threat-pressure
  urgency, on-route diversion and the thin-screen collection licence
  (`collectionLicenceBodyThreshold = 0`) zeroed. These are the documented
  kill switches the before/after tables are measured with.
- **Preset** (`--preset <name>`) — loads both the named preset's `competent`
  overrides and its `human` block, so a shipped configuration (e.g. `Default`)
  can be measured end to end; `--tunable` overrides still apply on top, so
  `--preset Default --tunable collectionLicenceBodyThreshold=0` is the
  shipped preset's licence-off arm.
- **Wave clock** (`--wave-clock`) — opt-in campaign timed-wave signal
  (`campaignWaveClock`) so the collection licence can be measured; absent it
  every existing arm keeps the historic `wave: null` snapshot byte-identical.
- **Tunable override** (`--tunable k=v`) — spreads over the arm's tunables, so
  a single mechanism can be isolated (e.g. `--tunable onRouteDiversionWeight=0`).
- **Human preset** (`--human-preset <name>`) — hands the preset's flat `human`
  block to the governor as `humanInput`, so the run measures the human-input
  configuration the game actually plays for that preset. Unknown presets or a
  preset without a `human` block fail fast.

## Report and compare contract

The report JSON carries `seeds`, `ticks`, `dt`, `pooled` (mean counters across
seeds) and per-seed `runs` with `collection`, `purposefulness`, `turnChurn` and
`press` groups. `--out <dir>` writes `<dir>/churn-report.json`; without `--out`
nothing is written.

`--compare <baseline>` compares the candidate report against the baseline,
reading `<out>/churn-report.json` when `--out` was given, otherwise
`eval-output/churn-candidate/churn-report.json`. It first refuses a baseline
whose `seeds`, `ticks` or `dt` differ from the candidate's, then runs
`core.churnRegressions(baseline.pooled, candidate.pooled)`. Any regressed
counter is listed on stderr as `group.key: baseline -> candidate`.

## Exit codes

| Code | Meaning |
|---|---|
| `0` | Completed run, `--help`, or a compare with no regression. |
| `1` | Argument/validation error, unknown preset, mismatched compare, regressed counter or runtime failure. |

## Extension points

- Add a counter in the pure fold that owns it (`src/ai/eval/purposefulness.ts`
  or `src/ai/eval/turnChurn.ts`), surface it through `measureBotChurn` /
  `churnRegressions` in `src/ai/eval/botChurn.ts`, then extend
  `formatBotChurnTable` in the shell.
- Keep the folds pure, seeded and free of wall-clock reads so the deterministic
  byte-for-byte claim holds.
- Tests inject collaborators or call the parser/folds directly; keep
  `parseBotChurnArgs` exported so the CLI surface stays unit-tested without
  booting the game.

## Related

- [EVALUATION.md § Campaign churn measurement](../EVALUATION.md#campaign-churn-measurement)
- [BOT_FRAMEWORK.md](../BOT_FRAMEWORK.md)
- [scripts/evaluate.mjs](../../scripts/evaluate.mjs) — the evaluation core the shell loads.
