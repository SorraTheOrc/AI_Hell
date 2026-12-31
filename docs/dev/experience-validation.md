# Experience validation — developer reference

Developer reference for the human-experience validation workflow
(AH-0MV7WVHU0000U775). The user-facing description — the intended-experience
targets, the tolerance rule, the report shape and the scheduling recipe — lives
in [`docs/EXPERIENCE_VALIDATION.md`](../EXPERIENCE_VALIDATION.md).

## Pieces

| Piece | Path | Role |
|---|---|---|
| Pure core | `src/ai/eval/experienceTargets.ts` | Targets schema/parse, metric measurement and the band comparison (`measureExperienceMetric`, tolerance rule, `ExperienceValidationReport`). No filesystem or CLI access. |
| CLI shell | `scripts/validate-experience.mjs` | Thin Node shell over the core: argument parsing, JSON/Markdown report writer, exit codes. |
| Targets artifact | `src/data/experience-targets.json` | The committed, versioned target bands (`targetsVersion`, `EXPERIENCE_TARGETS_SCHEMA_VERSION`). |
| Tests | `scripts/validate-experience.test.ts`, `src/ai/eval/experienceTargets.test.ts` | CLI shell (argument parsing, artifact writing, exit codes) and the pure metric/band maths. |

## CLI contract

```bash
# Validate a recorded human session or a bot batch against the targets.
node scripts/validate-experience.mjs recordings/balance-stats.json
node scripts/validate-experience.mjs eval-output/balance-report.json --json

# Re-baseline the targets artifact from a bot batch instead of validating.
node scripts/validate-experience.mjs --baseline eval-output/balance-report.json
```

- Input is a `BalanceReport` (`kind: 'balance'`) — the same report
  `npm run evaluate -- --batch` and the recording pipeline write.
- Output artifacts are written under `--out` (default `experience-out/`, which
  is git-ignored): a versioned JSON report plus a Markdown summary.
- Exit codes: `0` every tracked metric is in band (or the baseline was
  derived), `1` at least one tracked metric drifted beyond its band, `2`
  usage/input error.
- `--targets` / `--targets-out` / `--targets-version` override the artifact
  path and the derived `targetsVersion`; the default derived version is the
  next after the current file.

## Adding or retuning a band

1. Re-baseline with `--baseline <bot-batch-report.json>` (or edit the band by
   hand) and commit the updated `src/data/experience-targets.json`.
2. Update the narrative in [`docs/EXPERIENCE_VALIDATION.md`](../EXPERIENCE_VALIDATION.md)
   § *The bands* and, if the intended experience itself changed, GDD §2.7.
3. Run `npm --silent test` (the `unit` + `integration` suite) — the core's
   tolerance and version rules are pinned by
   `src/ai/eval/experienceTargets.test.ts`.
