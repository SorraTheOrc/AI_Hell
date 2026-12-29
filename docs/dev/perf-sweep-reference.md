# Performance-sweep reference (`scripts/perf-sweep.mjs`)

> **Audience:** developers maintaining the enemy-count sweep tooling.
> **Purpose:** reference for `perf-sweep` and `perf:sweep` — module
> boundaries, planner contract, verdict schema, exit codes and extension
> points.
> **Contract-owner:** AH-0MY1KXXM5003779I (docs) ·
> implementation AH-0MW5IUEX1004AZRH.

## Overview

`perf-sweep` turns the pure sweep planner into an unattended measurement: it
plans a sequence of enemy loads in 50-enemy steps, measures each step once with
a seeded representative loadout and shoot/dive mix, stops at the first step
whose average FPS is below 30 (the previous step is the last playable load, or
a ceiling/budget stop), then writes a verdict JSON naming the scene, seed,
host, commit and per-step report paths.

`npm run perf:sweep` is the registered package-script alias for
`node scripts/perf-sweep.mjs`. The user-facing run guide and option table live
in [PERFORMANCE.md § Enemy-count sweep](../PERFORMANCE.md#enemy-count-sweep).

## Key files

| File | Role |
|---|---|
| `scripts/perf-sweep.mjs` | CLI and orchestration shell: parsing, Vite/Playwright boot, measurement loop, verdict write and human table. |
| `src/perf/sweepPlan.ts` | Pure, Phaser-free planner: step list, seeded loadout and mix, stop rule, host comparability and summary. |
| `src/perf/sweepPlan.test.ts` | Unit specs for the planner in the fast `unit` project. |
| `scripts/perf-sweep.test.ts` | Specs for the shell with injected `planner`/`measure` seams — no browser, Playwright or Vite booted. |
| `scripts/measure-performance.mjs` | Measurement harness `perf-sweep` wraps; supplies `measurePerformance` and `hostSnapshot`. |
| `src/scenes/gym/GymPerformance.ts` | Parameterised stress gym the sweep drives; its archetype roster is mirrored as `SWEEP_ARCHETYPE_KEYS` and asserted equal. |
| `.pi/skills/perf-sweep/SKILL.md` | The `perf-sweep` skill that guides a sweep run and interprets the verdict. |

## Planner contract

- Steps start at `SWEEP_START_COUNT` (50) and grow by `SWEEP_COUNT_STEP` (50)
  up to `SWEEP_COUNT_CEILING` (400), truncated before a step would push the
  cumulative run past `SWEEP_RUN_BUDGET_MS` (30 min).
- Each step gets a seeded representative loadout (one weapon from every broad
  category plus at least one power-up, under the six-slot cap, with non-maxed
  levels derived from the configured aggression) and a seeded shoot/dive mix
  whose diving proportion varies per step.
- A step fails when its average FPS is below `SWEEP_MIN_AVERAGE_FPS` (30);
  exactly 30 stays playable. Ceiling and budget stops carry their own stop
  reason.
- The planner is pure and Phaser-free so it runs in the fast `unit` project;
  the scene-side seams (parameterised enemy count, loadout application,
  per-step mix) are covered against `GymPerformance`.

## Options and defaults

The CLI defaults mirror the planner constants (keep them in sync when a
constant changes).

| Option | Default | Meaning |
|---|---|---|
| `--seed N` | derived per run | Run seed for the loadout and mix streams; recorded in the verdict. |
| `--aggression N` | `5` | Hex aggression whose campaign level the loadout levels derive from. |
| `--seconds N` | `15` | Measured window per step; rejected below the 15 s minimum. |
| `--warmup N` | `5` | Scene-settling seconds before each measured window. |
| `--ceiling N` | `400` | Hard upper bound on a planned step. |
| `--budget N` | `30` | Total-run budget in minutes. |
| `--cpu-throttle N` | `1` | Pass-through CPU throttle factor. |
| `--scene KEY` | `GymPerformance` | Registered scene key to measure. |
| `--out FILE` | `perf-output/sweep-<ts>.json` | Verdict JSON path (directory is gitignored). |
| `--json` | off | Emit the verdict JSON on stdout instead of the table. |
| `-h`, `--help` | — | Show usage text and exit 0. |

## Verdict schema

The verdict JSON sets `schemaVersion: 1` (`SWEEP_VERDICT_SCHEMA_VERSION`) and
`mode: "as-played"` (`SWEEP_MODE`), plus `scene`, `seed`, `aggression`,
`cpuThrottle`, `startedAt`, `host`, `commit`, `hostComparable`, `hostBand`,
`stopReason`, `headline`, `playableEnemyCount`, `out` and the per-step results
(enemy count, warm-up and duration, diver share, min/average/max FPS, loadout
and levels, mix, the step's host 1-minute load average
`hostLoadAverage1min` — `null` when the harness reported none — and verdict).
Each step's raw harness report is written next to
the verdict and its path recorded.

A run is also labelled against the host-comparability band: the gate judges
**both** the launch 1-minute load average and the run's maximum per-step
1-minute load average (`hostBand.maxStepLoadAverage1min`) against
`SWEEP_HOST_BAND_MAX_LOAD1`. An out-of-band run is still recorded and written
(exit 0) with
`hostComparable: false`; only comparison against the reference sweep is
invalidated. A run whose steps reported no host load keeps the launch-load
judgement.

## Exit codes

| Code | Meaning |
|---|---|
| `0` | Completed sweep (including a `hostComparable: false` run) or `--help`. |
| `1` | Failed run (`SweepRunError` — e.g. measurement failed or reported no average FPS); no partial verdict is published. |
| `2` | Usage error (`SweepArgsError` — unknown option, missing value or out-of-range value). |

## Injected seams and tests

`runSweep` receives its two side-effecting collaborators as dependencies — the
planner and `measure(setup)` — and `main(argv, deps, io)` accepts injectable
dependencies and I/O. In production the planner loads through Vite
`ssrLoadModule('/src/perf/sweepPlan.ts')` and `measure` wraps
`measurePerformance`; specs inject a scripted fake, so no spec boots a browser,
Playwright or Vite.

## Extension points

- Add a scene by registering its scene key and providing the same
  parameterised seams `GymPerformance` exposes (enemy count, loadout, mix);
  pass it with `--scene`.
- Update planner constants in `src/perf/sweepPlan.ts` and the matching CLI
  defaults in `scripts/perf-sweep.mjs` together; the shell exports its
  defaults so a spec can assert the pairing.
- When adding an enemy archetype, update both the scene roster and
  `SWEEP_ARCHETYPE_KEYS` (the roster-equality assertion keeps them aligned).
- Extend the verdict by bumping `SWEEP_VERDICT_SCHEMA_VERSION` and updating
  `scripts/perf-sweep.d.mts`.

## Related

- [PERFORMANCE.md § Enemy-count sweep](../PERFORMANCE.md#enemy-count-sweep)
- [README.md](../../README.md) — capability summary and `npm run perf:sweep`
- [perf-sweep skill](../../.pi/skills/perf-sweep/SKILL.md)
- [measure-performance.mjs](../../scripts/measure-performance.mjs)
