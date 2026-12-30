# Test-suite timing measurement procedure

> Child AH-0MVF6XLBQ002GYWQ of the *Reduce full test-suite wall clock* epic
> (AH-0MVF3BESP005ZDAV). Every timing claim anywhere in that epic is made
> through this procedure so the numbers are reproducible and honestly
> load-labelled.

## Why this exists

The cached sanctioned full-suite runs spread 262 s → 415 s (~58 %) purely
with host-load: several agents sharing a 16-core host run suites
concurrently, and each run spawns fork workers over the shared
`node_modules`. **A wall-clock number without its load conditions is
meaningless** — the epic's AC3/AC5 comparisons are only valid when taken
under the same (ideally idle) load and recorded alongside the numbers.

## Run verification suites in an isolated worktree, never in the shared main checkout

A full-suite result is only trustworthy if the checkout did **not** move while
the suite ran. The shared main checkout *does* move: another session's
`implement.py finish` fast-forwards its local `dev` ref (and working tree)
straight after that session pushes. A run that spans such a fast-forward loads
the post-change test file against the pre-change source module (or the reverse)
and can report failures against a commit that never existed.

Observed (AH-0MVVE2QFP002HSUD, 2026-10-30): a `--scope full` run started in the
main checkout at `147f4991` (19:47:49Z) and was fast-forwarded to `40314aeb`
mid-run. It reported 4 failures in `src/utils/bulletVisuals.test.ts` — the
strengthened-shard assertions added by `40314aeb` run against the pre-change
`bulletVisuals.ts` — and minted the critical `test-failure` item
AH-0MVVE2QFP002HSUD. Re-running the same suite in a clean worktree at
`40314aeb` was green (355 files / 8,191 tests).

Framework-side detection of this mixed state (`state_changed_during_run`,
never cached, never triaged) is tracked in `SA-0MVL2NH1G0094FA2` (from
AH-0MVSRO0MM004T450). Until that ships in the installed skill tree, the
operational rule is:

- Run verification suites (any run whose result you will trust or cache) from
the work item's worktree under `.worklog/worktrees/`, not from the shared main
checkout.
- Treat a red result whose failing test file is newer than the source it
exercises — or whose run started and finished on different commits — as a
**mixed-state** artefact, not a defect: re-run from a clean worktree before
triaging or filing a `test-failure` item.

## The dev-push full-suite gate (pre-push hook)

The full suite runs **at the dev push**, not during implementation: pushes to
`refs/heads/dev` or `refs/heads/main` are gated by the committed
[`.githooks/pre-push`](../../.githooks/pre-push) hook, which invokes the
canonical runner as

```bash
run_tests.py --scope full --strict-git-env --project-root <root> \
  --gate-commit <pushed sha>
```

Feature-branch, tag and `refs/worklog/data` pushes run no tests — the worktree
already ran changed-scope validation. The gate is **bound to the pushed
commit** (`--gate-commit`): the runner resolves a checkout whose `HEAD` is that
commit with no dirty paths (in place when possible, otherwise a clean
`git worktree list` checkout) and refuses the push when no such checkout
exists, so a green verdict can never describe a different tree. The run is
recorded in the per-repo test cache under the git state it validated, and the
hook mirrors the resolved checkout's cache entries into the main checkout's
`.worklog/cache` so post-push verification and audits can read them.

### Why the gate must stay installed

After a successful dev push, `implement.py finish` performs a **read-only**
post-push verification: it looks up the cached full-suite verdict for the
pushed tree and refuses the terminal `completed`/`in_review` transition when
no valid entry exists, reporting `verdict=missing` and filing a critical
`test-failure` item named `post-push full-suite verification: no valid
full-suite cache entry`. That refusal is correct — the entry only exists
because the pre-push gate ran.

AH-0MW28RGA6008DFT1 is exactly that shape: this repository still shipped the
pre-gate **v2** hook (branch policy + context budget + worklog sync, no test
gate), so the suite never ran at push time and `finish` refused. The durable
fix is the gate-enforcing hook now committed; the refusal's remediation (run
the suite through the test skill, then re-run `finish`, which is idempotent on
the no-diff path) remains the recovery for a bypassed gate.

Keep the hook current — `wl doctor upgrade --dry-run` lists outdated hooks —
and treat a `missing` verdict as **infrastructure**, not a failing test: check
whether the push bypassed the gate (`TEST_SCOPE_SKIP=1`, `git push
--no-verify`, an outdated hook) before triaging anything. The gate's behaviour
is pinned by `scripts/pre-push-gate.test.ts`, which executes the hook in a
temporary repository with a stub runner.

## Tracked-CSV write safety in tests

The suite must never write the tracked config CSVs (`src/data/ship-config.csv`,
`enemy-configs.csv`, `difficulty-curves.csv`) in **any** checkout — not the
active worktree, and above all not the shared main checkout (which a worktree
suite could reach through a stray dev server: the store issues **relative**
`/api/csv/...` fetches, and happy-dom resolves those against
`http://localhost:3000`). A leaked write both trips the implement dirty-tree
gate on later sessions and can silently clobber an operator's tuned config
(AH-0MVKYQWSW0067F12). Four layers enforce it; keep all four when adding tests:

1. **Plugin root isolation** (`vite/plugins/configCsvPlugin.ts`): the root comes
   from the Vite-resolved `server.config.root` (explicit `root` option for
   fixtures), never `process.cwd()`, and any target that escapes it is refused
   with **403** before any I/O.
2. **Store test-mode guard** (`configStore.isTestMode()`): under vitest
   (`MODE === 'test'`) `saveShipConfig` / `saveEnemyConfig` /
   `saveDifficultyCurves` are registry-only — no fetch, no disk I/O. A test that
   wants the *real* write path (e.g. the plugin/temp-root pipeline) must pin
   `vi.stubEnv('MODE', 'development')` and install the bridge (below).
3. **Default CSV fetch guard** (`src/test/csvFetchBridge.ts`, installed by
   `src/test/setup.ts` for the integration project): non-CSV requests and
   **absolute** CSV URLs (which name their target deliberately, e.g. a test's
   own ephemeral `127.0.0.1:<port>` server) pass through, but an un-bridged
   **relative** `/api/csv/...` fetch **rejects without network I/O**, naming the
   calling test file and the remedy. A test exercising real CSV traffic opts in
   with `installCsvFetchBridge(baseUrl)` — a per-test
   `vi.stubGlobal`, restored by `vi.unstubAllGlobals()`. Note the bridge crosses
   origins (`localhost:3000` → `127.0.0.1:<port>`), so a bridged test server
   must answer with permissive CORS headers; a real dev server is same-origin
   and needs none. Tests that replace `fetch` themselves are unaffected (their
   stub is the global, so the guard is never consulted).
4. **Suite-run tracked-CSV guard** (`src/test/trackedCsvGuard.globalSetup.ts`,
   registered for both projects in `vitest.config.ts`): sha256-hashes the three
   tracked CSVs in the active checkout **and** the main checkout (located via
   `git rev-parse --git-common-dir`) at suite start and fails the run on
   teardown if any changed. It degrades safely outside git (active checkout
   only) and never writes the watched files.

When a run reports the guard, restore the file in the offending checkout and
fix the writer — never stash or revert another session's work without
permission.

## Hermetic dev telemetry uploads in tests

The game's dev telemetry uploader POSTs to the **relative** endpoint
`/api/telemetry/upload` (at run end and, when streaming, on every flushed
batch). In the happy-dom integration project that relative URL resolves against
`http://localhost:3000`, so an un-mocked upload leaves network I/O in flight
into worker teardown — hundreds of 404/EPIPE lines, and a late console-log RPC
that races vitest's teardown (`EnvironmentTeardownError: Closing rpc while
"onUserConsoleLog" was pending`) and turns an all-green suite into exit 1
(AH-0MY822PAN008MSSO).

The **dev telemetry upload fetch guard** (`src/test/devTelemetryFetchGuard.ts`,
installed by `src/test/setup.ts` for the integration project, on top of the CSV
guard) wraps `globalThis.fetch`: non-telemetry requests and **absolute** upload
URLs (a test's own ephemeral server) pass through unchanged, and any other
relative `/api/telemetry/upload` fetch **rejects without network I/O**, naming
the calling test file and the remedy. Tests that need a real upload inject the
uploader's `fetchImpl` seam or replace the global with
`vi.stubGlobal('fetch', …)` (restored by `vi.unstubAllGlobals()`, which puts the
guard back). The behaviour is pinned by `src/test/devTelemetryFetchGuard.test.ts`.

## Triaging a suite-level exit 1

The suite can exit 1 with **zero failing tests**: the exit code then comes
from an unhandled error during or after worker teardown, not from an
assertion. That is a distinct failure class from a genuine red test, and it
is triaged differently.

### Telling the two apart

- A **real assertion failure** prints vitest's per-file summary line
  `❯ <file> (N tests | M failed)` — it is the first thing after the `RUN`
  banner and it names the failing file and test.
- An **unhandled-error exit** prints the banner followed by ordinary
  passing-test console noise and **no** `❯ <file> (N tests | M failed)` line
  anywhere in the output. No test failed; something in the harness errored.
  The actionable evidence is the **tail of stderr** — the error lands last,
  and in a run whose stdout is thousands of lines of console noise it is
  easy to miss.

Concrete instances of this class: AH-0MY822PAN008MSSO (dev-telemetry uploads
racing worker teardown — fixed at 3c2f9386f by the hermetic upload guard
above), and the incident recorded at commit d74817a51 (tree 222394fd), where
the suite exited 1 from an ephemeral `audit-exec-*` worktree with no failing
test. The triage template (`skill/triage/scripts/check_or_create.py`,
`render_template`) keeps only `stdout[:1000]`, so the filed item carried the
vitest banner plus ordinary passing-test console noise and named nothing.

### First step: one fresh, uncached full-suite run

Triage always starts with **one fresh, uncached full-suite run at the
recorded commit**, through the test skill (never a direct vitest
invocation). A green result closes the item as **non-reproducible** — not as
a code change; there is nothing to fix, and a speculative "fix" is worse
than none. Worked example: the exit 1 recorded at d74817a51 did not
reproduce — a fresh run at d74817a51 in the planning session came back green
(exit 0, cache entry `e3972c2bf75d91dca805bc13c5f2be5f`), and the fresh run
recorded in AH-0MY9ERZFZ002EFQO was green too (dev HEAD 0f7d9ef86, tree
`534ba826f3939bb5a6e23e2fcd8ad90a3e320ee5`, 697 files / 15525 tests, exit 0,
cache entry `dcc53d1489e27de87c5aa043083d2c83`) — even though that run's
stderr still carried the worker-teardown `socket hang up` / ECONNRESET noise
while its exit code and runner verdict stayed green.

### Quote the evidence before it is lost

A run's complete output lives in the main checkout at
`.worklog/cache/<fingerprint>/{stdout,stderr}.txt`. That record is
**ephemeral**: a later green run at the same tree overwrites the entry, and
evidence held only by an ephemeral `audit-exec-*` worktree dies with the
worktree. So quote the relevant stderr tail — and the absence of the vitest
summary line — onto the work item **before** the cache entry is overwritten
or the worktree is removed.

## Current state (post-split, deterministic boot default)

Since child AH-0MVF6XQIC005RY3P the harness boots **deterministically by
default** (no opt-in flag): `bootScene()` / `bootCombat()` advance the scene by
fixed-delta `game.step` calls instead of a `setTimeout(150)` wall-clock sleep,
and the legacy real-time path is deleted (guarded by
`src/test/deterministicBootGuard.test.ts`). Since AH-0MVF6VZG9000AN6E heavy
suites may share one `Phaser.Game` shell per file via `createReusableBoot()`.
The deterministic boot is **fixed-delta only**: it stops the live
`requestAnimationFrame` loop for the fixed-delta steps and then **resumes** it
(`src/test/gameHarness.ts`), because integration suites drive the scene
themselves afterwards — more below.

### PlayScene boots must also pin the run seed

The harness contract above makes the *boot* deterministic, but it leaves two
sources of variety to the caller, both of which made `src/scenes/PlayScene.test.ts`
intermittently red under full-suite parallel load (AH-0MVX2DKC8001RRM4): the
run seed (unseeded, `PlayScene.create()` draws a fresh one from
`Math.random()`) and the **resumed** live loop (a real frame can run between a
test's `await` points and advance wave timers or spawn release).

So every `boot*` helper that boots a `PlayScene` must obtain its scene through
the file's single shared helper, `bootDeterministic()` in
`src/scenes/PlayScene.test.ts`, which (1) injects an explicit run seed via
`setRunSeed` **before** the restart that `bootSceneWithLevels()` performs, and
(2) calls `game.loop.stop()` after boot so no live frame runs while the test
drives `tick(dt)`. It pins `DETERMINISTIC_RUN_SEED` (1) for every suite. For
the exact boot/seed policy, when to use `setRunSeed` versus `setRng`, and how
to reproduce a failure with a suspect seed, see the helper's doc comment. This is
the same contract as the harness's: deterministic boot is the default, and a
suite that needs a wall-clock-free, reproducible starting state composes the
shared helper rather than booting raw (AH-0MVXWEE3L004SPTC).

**A raw boot in that file now fails a static guard (AH-0MVXWE9K6006L313).**
`src/test/playSceneBootGuard.test.ts` reads `src/scenes/PlayScene.test.ts` as
text (comments and string literals stripped) and fails, by name and line, on
every `boot*` helper — function declaration or const arrow — whose body boots a
`PlayScene` without calling `bootDeterministic()` or `bootSceneWithLevels()`,
and reports the fix in its message. The guard boots no scene and imports only
`node:fs`, `node:path` and `vitest`, so it is deterministic and runs in the
fast `unit` project; a declaration whose body the brace tracker cannot delimit
fails it too, so no helper can escape the check unnoticed.

**A bootstrap that bypasses the helper also escapes its own teardown.** The
demo/attract suites in the same file used to boot straight from `bootScene()`
into a test-local `booted` binding. That shadowed the describe-level binding
the `afterEach` destroys, so each booted run kept its resumed live loop
ticking for the rest of the file and kept republishing the dev-gated
`window.__aiHellRunProgress` page handle (`src/core/runProgress.ts`) at
level 1 / wave 1 over a later run's value — which is how the dev-gated
`startLevel` test came to report `level: 1` after `startLevel(4)` under
full-suite load (AH-0MX0TRJ3I001XR0X). Those suites now boot through
`bootDemoGame()`, which composes `bootDeterministic()`, assigns the
describe-level `booted` and asserts `game.loop.running === false`; the
start-level suite also clears the shared handle in its own `beforeEach`.
The lesson generalises: a test-local boot variable is a teardown leak, and a
`window` handle published by a live loop outlives the test that created it.

**Seed-dependent effect state no longer drives the boss-encounter exact
counts (AH-0MVXXKCOZ003E1UH).** The seed pins the power-up drop rolls, so
whether the player holds Frenzy at the boss *is* seed-determined — seeds
`8`/`16`/`33`/`36`/`86` reproduce the boss phase-advance failure via an
active `frenzy` bonus hit (`frenzyBonusHits() === 1`) that made each player
bullet remove `1 + bonus` phase hits. The exact-count assertions therefore no
longer **depend** on the pinned seed happening to avoid Frenzy: the
`damageBossPhase()` test helper drives the phase boundary from observed boss
state (`getPhaseNumber()`) instead of assuming one HP per bullet, and a
dedicated Frenzy regression test pins the multi-hit condition fail-first, so
a future seed/effect change cannot quietly re-introduce the overshoot.
The suite is split (AH-0MVF6XV87001NSEJ) into `unit` (node env, no DOM/Phaser
inline; the fast TDD loop) and `integration` (happy-dom + `src/test/setup.ts` +
`deps.inline: ['phaser']`); the typed run commands below are registered as
project test types in `.pi/skills_extensions/test/extension.json`
(`unit`/`coverage`/`e2e`), while `--type full` falls back to
`npm --silent test`.

Expectation summary (each figure carries its load; the full rows live on the
epic AH-0MVF3BESP005ZDAV and its final validation child AH-0MVF6W8NC006RT2B):

- **`unit`** — measured **43.5 s** (140 files, 2,497 tests) at load
  26.5/27.4/24.0, **83–101 s** (141 files, 2,517 tests) at load 24–44. The
  former "≤ 60 s on an idle host" target was **dropped by the producer
  (2026-10-20)**: the host is shared, an idle window is not obtainable on
  demand, and the fast loop's *relative* win (seconds, not minutes) is what
  matters. Report the measured figure with its load; do not chase a target.
- **`integration`** — ~250–350 s *loaded*; transform/import dominate (the
  Phaser bundle re-transform per worker; pool/isolate/optimiser experiments
  were measured and rejected — see `vitest.config.ts`).
- **full `npm --silent test`** — measured **346.56 / 370.75 / 408.96 s**
  (280 files, 6,137 tests) at load 12.7–24.7 in the final validation, against
  a pre-epic baseline of 262–415 s (median 314 s). Load alone moves this span
  ~58 %; never compare runs taken under different loads.

### What the suite is expected to cost now (restated target)

The epic's original target — *full suite ≤ 50 % of the 314 s baseline, i.e.
≤ ~150 s* — was **evaluated and redefined by the producer (2026-10-20,
option (a))**. Every lever available under the epic's constraints was used or
measured negative: deterministic boot (C2), the project split (C3), `scripts/`
bounding plus gating the real-ffmpeg promo smoke out of the default suite
(C5/AH-0MVFSNO0G00035AP), removal of all wall-clock waits (C6, completed by AH-0MVFPMT4P005UHZL), per-describe
boot reuse (C7, −17 % of the adopted suites' test phase) and the Phaser
transform experiment (C4, **rejected**: `isolate: false` breaks 78 files /
1,202 tests; `pool: 'threads'` and the optimiser variant are slower). The
remaining cost is the per-file Phaser transform/import under `isolate: true`
(summed `import` 674–789 s per run), which cannot be removed without either
losing test isolation or taking heavy work out of the audit-accepted suite.

The expectation is therefore **qualitative and enforced by tests, not by a
wall-clock number**:

1. **No wall-clock waiting in tests.** Zero `setTimeout`-based boot delays and
   zero wall-clock waits remain; any new one fails
   `src/test/deterministicBootGuard.test.ts` or
   `src/test/wallClockWaitGuard.test.ts` (its allow-list is empty).
2. **Deterministic and repeatable.** Boot is fixed-delta by default; runs pass
   under load without retries. Tests whose *assertions* legitimately take
   seconds of real computation declare an explicit per-file timing budget with
   `vi.setConfig({ testTimeout: … })` instead of inheriting Vitest's 5 s
   default — an inherited default turns shared-host load into a timeout
   failure (see [Per-file timing budgets](#per-file-timing-budgets)).
3. **The default suite excludes real-binary work** (the ~140 s ffmpeg promo
   compile lives in the gated `e2e` type), so the feedback loop pays only for
   assertion work plus the unavoidable Phaser transform.
4. **The fast loop stays sub-minute on a quiet host** (`unit`, ≈43 s measured);
   under shared-host load it degrades with load like everything else, and the
   measured figure is reported with its load rather than against a target.

A future change that wants to halve the wall clock must first take a
producer-authorised scope decision (see the closed item AH-0MVGRR51H008WP2N for
the measured trade-offs of each option).

## The load snapshot

Run before (and, for long runs, after) every measured suite:

```bash
uptime
# or, with the measurement script:
node scripts/measure-suite-timing.mjs --no-run
```

Record the 1/5/15-minute load averages and the CPU count. Target conditions:

- **idle host**: 1-minute load average < 4 on this 16-core host (per the
  epic's resume guidance).
- Any run taken at higher load must be labelled `loaded` and is *not* a
  baseline-valid measurement.

## The measurement commands

1. **Audit-accepted full-suite evidence (always this for gate claims):**

   ```bash
   python3 ~/.pi/agent/skills/test/scripts/run_tests.py --scope full --force
   ```

   This runs through the test skill (the sanctioned route, populates the
   per-repo cache that audits consume). The wall-clock + per-phase figures
   come from the run's cache entry:

   ```bash
   node scripts/measure-suite-timing.mjs --no-run --cache-dir .worklog/cache
   ```

2. **Measured run with load label (timing experiments only):**

   ```bash
   node scripts/measure-suite-timing.mjs                      # default: npm --silent test
   node scripts/measure-suite-timing.mjs --command "<cmd>"    # e.g. a project-scoped run
   node scripts/measure-suite-timing.mjs --json               # machine-readable
   ```

   The script times the command, parses vitest's
   `Test Files / Tests / Duration (transform … environment)` summary and
   prints it next to the load snapshot. It never writes to the repo and is
   not collected as a test.

3. **Unit project fast loop (AH-0MVF6XV87001NSEJ):**

   ```bash
   npm run test:unit                                 # raw: npx vitest run --project unit
   python3 ~/.pi/agent/skills/test/scripts/run_tests.py --type unit --force
   # heavy project alone (Phaser/DOM suites):
   npm run test:integration
   # coverage thresholds (registered as a project test type):
   python3 ~/.pi/agent/skills/test/scripts/run_tests.py --type coverage --force
   ```

   `--type unit`/`--type coverage` use independent cache keys and never
   masquerade as full-suite evidence (parent AC6). The full suite still runs
   the `unit` + `integration` projects (`npm --silent test`), so timings for
   "the suite" remain directly comparable with the baseline rows.

4. **Gated end-to-end suites (not part of the full suite):**

   ```bash
   npm run test:e2e                                   # npx vitest run --project e2e
   python3 ~/.pi/agent/skills/test/scripts/run_tests.py --type e2e --force
   ```

   `*.e2e.test.ts` files run **only** in the `e2e` project (real ffmpeg/ffprobe
   work, ~140 s for the promo compile). They are excluded from `--type full`
   by design (AH-0MVFSNO0G00035AP), so a full-suite timing **excludes** them —
   state which run you are reporting (full vs e2e) whenever you quote a number.

> **Exception note:** item-level timed runs of step 2 invoke `npm test`
> directly. This is the epic's documented "measurement command" exception;
> verification/evidence runs always go through step 1.

## Per-file boot reuse (AH-0MVF6VZG9000AN6E)

Heavy Phaser suites can share one `Phaser.Game` shell for the whole file and
reboot into fresh scene instances per test via `createReusableBoot()`
(`src/test/gameHarness.ts`). Measure a reuse change by running the same file set
on the pre-change tree and the changed tree **under the same load**, comparing
the vitest `tests` phase and per-file test sums (the boot cost lives there), not
just the wall clock — transform/import dominate the wall clock and swamp the
saving.

Measured adoption (four gym suites, concurrent baseline/after runs at load
~33 on 16 cpus): test phase 34.9 s → 28.7 s (**−17 %**); wall clock 52.0 s →
49.6 s (−4 %). Per-boot medians on the same host: fresh 21–78 ms vs reused
11–75 ms (the saving is the removed game construction/destroy; scene
`create()` still runs).

## Per-file timing budgets

Vitest's default `testTimeout` is 5 000 ms and `vitest.config.ts` deliberately
sets no global override, so most tests keep that tight budget. A test whose
assertions are seconds of real computation — the eval-arena batch tests are the
main case (`src/ai/eval/cli.test.ts`, `src/ai/eval/engine.test.ts`, which run a
campaign batch resolving to `DEFAULT_BATCH_TICKS` = 18 000 and a ~100-game
sweep, and `src/ai/eval/arena.test.ts`, whose per-level campaign tests run
four full headless 600-tick arena simulations and stringify every record
stream) — **must declare its own budget** at the top of its file:

```ts
import { vi } from 'vitest';
vi.setConfig({ testTimeout: 30000 });
```

Why: those two files failed the full suite three times on 2026-10-27 at
5.5–6.5 s per test — just past the 5 s default, under shared-host load, with no
assertion failure at all (AH-0MVR8QM89004OQZQ, recurring after
AH-0MVPJETJF009E0S8 was closed as a load-induced flake). The budget is a
*bound*, not a target: 30 s gives ~5x headroom over the observed worst case
while still failing a genuine hang. Do **not** "fix" such a failure by
reducing the work in the test, and do not raise the global default — a global
budget loosens every fast test in the suite.

`src/ai/eval/arena.test.ts` joined the same budget on 2026-10-28 with observed
symptom `Test timed out in 5000ms` (AH-0MVSGJ5N6005U7P6) — the env-arena
member of the environmental-saturation family (AH-0MVSBEIVK003XAFB lineage,
see `src/test/wallClockWaitGuard.test.ts`). Its four 600-tick runs and full
record-stream stringifications were already pinned GREEN and unchanged; the
budget is the only change.

`src/scenes/hangarWarTraversal.integration.test.ts` joined on 2026-11-18
(AH-0MWMNFAHM006UOYF) with the same symptom: each test boots a full Phaser game
and walks the whole attract surface (menu → map → deployment → map, plus the
mini-boss win path), which is several seconds of scene-graph boot and simulated
stepping. It declared no budget, so under full-suite parallel load it was
killed at 5 s with no assertion failure — while the same test passed in 19.7 s
of wall clock when run on its own. File-level budget `30_000`: the traversal's
own bounds (`STEP_FRAMES`, the `until` helper) remain the behavioural contract,
so the budget only stops a *slow* run being reported as a hang.

### Per-test campaign budgets in `src/ai/eval`

A suite whose tests are *mixed* — cheap pure assertions next to one or two real
campaign runs — declares the budget **per test** instead of per file, so the
pure tests keep the tight 5 s default:

```ts
it('extracts non-zero campaign statistics', { timeout: CAMPAIGN_RUN_TIMEOUT_MS }, () => {
```

The campaign budget is `120_000` (the `engine.test.ts` campaign precedent,
AH-0MXHLKWLI007VJ9G) and carries an inline rationale comment saying it is a
load-robust *bound*, never a wall-clock claim. Current inventory (sweep
AH-0MXHV4JAB004G48D, which closed the two load-induced `Test timed out in
5000ms` reds in `balanceStats` and `humanStats` and budgeted the sibling
campaign suites):

| File | Heavy test | Work | Budget |
|---|---|---|---|
| `balanceStats.test.ts` | AC3 campaign statistics | 6,000 ticks, `campaign: true` | 120 s |
| `humanStats.test.ts` | AC4 bot/human comparability | 6,000 ticks, `campaign: true` | 120 s |
| `report.test.ts` | AC2 campaign vs skirmish shapes | 6,000 ticks campaign + 600 skirmish | 120 s |
| `arenaMineralKillDrops.test.ts` | seeded-field sealed cap | 6,000 ticks | 120 s |
| `ringTiming.test.ts` | real-arena evidence runs | up to 18,000 ticks | 300 s (`REAL_ARENA_TIMEOUT_MS`, AH-0MW0M42H1003J8HW) |

`experienceTargets.test.ts` needs none: its `ticks: 18_000` / `campaign: true`
values are *baseline provenance metadata* on a fixture, and no test in that file
drives an arena.

`experienceTargets.test.ts` needs none: its `ticks: 18_000` / `campaign: true`
values are *baseline provenance metadata* on a fixture, and no test in that file
drives an arena.

### Load-robust budgets outside the campaign suites

The same reasoning applies to any test whose assertions are seconds of real
computation, wherever it lives. These were the remaining unbudgeted
heavy-simulation reds of the 2026-12-11 saturated-host window
(AH-0MXHV4JAB004G48D follow-up), each failing with `Test timed out in …ms` and no
assertion message while the 16-core host ran at load average 30–48:

| File | Heavy test / scope | Budget |
|---|---|---|
| `src/ai/eval/arena.test.ts` | four 600-tick per-level campaign runs + full record-stream stringify (file budget) | 120 s (was 30 s, AH-0MXIKPYDC0012AA5) |
| `src/ai/eval/cli.test.ts` | 18,000-tick campaign batch + 100-game sweep (file budget) | 120 s (was 30 s, AH-0MXIKSAQC005Z5CD) |
| `src/ai/framework/competent/competentBot.integration.test.ts` | 32-seed objective sweep: 64 closed-loop micro-simulations (per test) | 120 s (AH-0MXI26XNZ0046SLA) |
| `src/scenes/hangarWarCaptureVerification.test.ts` | Phaser boot + shipped `hex-r1-3` victory harness (file budget) | 120 s (AH-0MXIKST2H00792FY) |
| `src/scenes/hangarWarHexGrantAcceptance.test.ts` | Phaser boot + live hex-grant deployment wins per `it.each` case (file budget) | 120 s (AH-0MXITKPN3005RO5Z) |
| `src/telemetry/devStreamProtocol.test.ts` | ~302 MiB backlog tiled into bounded windows (per test) | 120 s, was 15 s (AH-0MXIKTDK3005H162) |

A budget raised this far is still a *bound*: at 5–10x headroom over an idle
measurement it fails a genuine hang, and the anti-pattern stays the same — never
lower it to "make the suite fast", never shrink the work the test is asserting,
and never raise the global default.

### Subprocess-spawn tests

The same reasoning applies to tests whose work is a **real child process**
(`spawnSync` / `execFileSync` of a `scripts/*.mjs` CLI). Those are not slow
assertions, but under a saturated shared host the child's module graph (the
Vite-SSR loader, Playwright) can take longer to load than the 5 s default, so
the test is killed mid-spawn with a misleading "Test timed out" and no
assertion failure. Declare the budget **per test** (not per file, so the plain
unit tests in the same file keep the tight 5 s default), and keep the child's
own `spawnSync` timeout as the real fail-fast contract:

```ts
it('spawns the real CLI and fails fast', { timeout: 60_000 }, () => {
  const result = spawnSync(process.execPath, [script, '--config', 'missing.json'], {
    encoding: 'utf8',
    timeout: 30_000, // the behavioural bound: exceeding it is a failure
    env: cliSpawnEnv(),
  });
  if (result.error) throw new Error(`spawn failed: ${result.error.message}`);
  expect(result.status).toBe(1);
});
```

Observed cases: the two spawned-CLI tests in
`scripts/capture-gameplay.test.ts` (`--list-scenarios` — AH-0MVE112BV006EDSZ /
AH-0MVE466JU001HR8T; bad-config fail-fast — AH-0MVSAPI66009T6PU, recorded
5 889 ms against the 5 s default) and `scripts/recording-cli.test.ts`, whose
real-entry-point spawns declare `15_000` per test. On an idle host the bad
config child exits in ~1.1 s, so the budget costs nothing in the normal case.
Do not reduce the per-test timeout to "make it fast", and keep the child
bound (30 s) small enough that a genuine hang still fails.

### A behavioural timing claim is never an absolute wall-clock bound around a spawn

The rules above make a slow-but-correct run *survive* the suite: a per-file or
per-test budget is a hang bound, and the spawned-CLI budgets stop a slow module
load being reported as a hang. Neither licenses the opposite mistake — asserting
the **behaviour** as an absolute wall-clock bound around a **spawned process**.
Process startup and host scheduling are not the behaviour under test, so on a
saturated host a correct implementation goes red: the `evaluate-failfast`
incident (AH-0MXJ77I4S001SY8D) asserted
`expect(run.elapsedMs).toBeLessThan(2_000)` around a fail-fast CLI spawn whose
probe costs a few filesystem system calls. Five standalone runs measured
283–343 ms, but one automated run measured **2 401 ms** while a sibling suite
was firing `Test timed out` on the same host — the implementation was already
correct; only the measurement was wrong.

Prove the behaviour structurally instead, and keep one generous time bound that
separates "exited" from "hung":

- the **exit code** the contract names (`2`) and the **diagnostic** on the
  stream it names;
- the **side effect that must not happen** — an untouched balance-CSV digest,
  and `bootAttempts === 0` for the Vite SSR boot a mocked `vite` records;
- an elapsed bound only where **no process is spawned** (in-process `main()`),
  with orders of magnitude of headroom;
- a hang guard (`>= 30 s`) around the spawn, asserted as `signal === null`, so a
  regression fails as a killed child rather than a timing diff.

`scripts/evaluate-failfast.test.ts` is the worked example: the spawn-level cases
assert exit `2`, the `output directory not writable` diagnostic and an untouched
digest under `SPAWN_HANG_GUARD_MS`, and the one elapsed assertion left is
in-process (`IN_PROCESS_BUDGET_MS`, no spawn). The two rules are complements,
not alternatives — the budget answers *how long may this take before it is a
hang?*, structural assertions answer *did it do the right thing?*. A wall-clock
ceiling must never be the answer to the second.

## Flake lineage — SceneNavigation AC4 boss-victory transition

`src/scenes/SceneNavigation.test.ts` › *Scene navigation — Menu → Play →
GameOver → Menu › AC4 — a boss victory also returns to the menu from
GameOverScene* has flaked **four times** through **three distinct
mechanisms**. Each earlier fix was local to one walker, so the next
occurrence regressed on a path the previous patch did not cover. Triage a
fifth occurrence against this list before re-diagnosing from scratch:

| # | Item | Mechanism | Fix |
|---|------|-----------|-----|
| 1 | AH-0MUR0FNCW001SCNE | RNG-sequenced waves + real-time waits made the walk load/timing dependent | deterministic static campaign (`sequencedWavesEnabled: false`) |
| 2 | AH-0MUINWNPI000G6MU | file timeout (5 s default) breached under full-suite parallel load | `vi.setConfig({ testTimeout: 120000 })` |
| 3 | AH-0MV6OEPQG009YKMS | hold-full choice paused the scene **mid-walk** — boss never reached | `reachBoss` + `resolveMineralChoiceIfOpen` in the walker |
| 4 | AH-0MWFJUQCV005SEJ4 (children AH-0MWFLOUVH006GAPT, AH-0MWFLOWI6007WVZI, AH-0MWFLOYBY001POST) | hold-full choice paused the scene **inside the boss-kill / victory-hold window** — win transition never fired (`active=[PlayScene]`) | one shared resolver (`resolveMineralChoiceIfOpen` / `resolveOpenHoldFullChoice`, `src/test/gameHarness.ts`) + `resolveHoldFullChoice` option on `stepGameUntil`/`stepUntil`; exhaustion errors name the blocking state; `PlayScene` never opens a hold-full choice once `runFinished` |

**Rule: a paused-scene stall is diagnosed from the blocking state, not by
raising a timeout.** The exhaustion error from `stepUntil`/`stepGameUntil`
already reports `paused`, `isMineralChoiceOpen()`, run-finished, boss HP/phase
and the transition timer (AH-0MWFLOUVH006GAPT) — read it first. Widen a step
budget only for a *computational* walk that genuinely runs more work per tick
(occurrence 2); never for a stall, because a paused scene ignores time
entirely and a bigger budget just spins longer.

## Recording format

One table row per measured run, in a work-item comment on the epic
(AH-0MVF3BESP005ZDAV):

| Date | Command/scope | Wall clock | Phases (transform/setup/import/tests/environment, worker-summed) | Files | Tests | Load 1/5/15 | Exit |
|------|---------------|-----------:|-----------------------------------------------------------------|------:|------:|-------------|-----:|

Include the `cache_entry` dir for traceability. The phase figures are
summed across parallel workers so they exceed wall clock; they diagnose
*where* time goes, they are not the elapsed time.

## Cache hygiene — orphaned `deps_temp_*` directories (AH-0MVFR1LGB001BIZ7)

`node_modules/.vite` is Vite's dependency-optimisation cache. When a dep
optimisation is interrupted or two runs collide, Vite leaves a partially
written `deps_temp_<hash>` directory behind. These are pure cache debris —
only the finished `deps/` (and `deps_ssr/`) pre-bundles are usable — but they
accumulate (95 dirs / 158 MB at intake), waste disk, and slow directory scans.

### Why the cache is shared across worktrees

On this host every worktree under `.worklog/worktrees/` materialises its
`node_modules` as a **link farm** into the main checkout's `node_modules`
(see the implement skill's worktree notes). The `.vite` dep cache therefore
lives once, in `<main-checkout>/node_modules/.vite`, and is read by the game,
the gyms, and every concurrent agent's test suite. Deleting it from one
worktree deletes it for everyone.

Because of that sharing, an opportunistic `rm -rf node_modules/.vite` is
**forbidden**: another agent's suite or dev server may be mid-run against
that cache, and removing it underneath them corrupts the run. Cleanup must go
through the quiescence-guarded script.

### The cleanup script

```bash
# Read-only by default: reports the orphaned deps_temp_* count and bytes.
node scripts/clean-vite-cache.mjs

# Remove only deps_temp_* and print the reclaimed bytes.
node scripts/clean-vite-cache.mjs --apply

# Machine-readable result for tooling.
node scripts/clean-vite-cache.mjs --json
```

Behaviour (covered by `scripts/clean-vite-cache.test.ts`):

- **`--dry-run` is the default.** It reports the orphaned `deps_temp_*`
  count and total bytes and removes nothing.
- **`--apply` removes only `deps_temp_*` directories.** The valid `deps/`
  and `deps_ssr/` pre-bundles and any other entry (e.g. `vitest/`) are never
  touched. It prints the bytes reclaimed.
- **Quiescence guard.** `--apply` refuses while any `vite`/`vitest` process
  is alive on the host (the shared cache may be in use), and also refuses,
  fail-closed, when the process table cannot be read. `--force` overrides the
  guard for an operator who is certain the cache is idle.

### Read-only hygiene report (AH-0MY6DIUJB005X60J)

For the safe reporting half of the cache-hygiene story there is a dedicated
read-only entry point — it has **no mutation path at all** (no `--apply`, no
delete, no rename), so it can run at any time, even while other agents'
suites are mid-run against the shared cache:

```bash
# Human-readable: orphaned deps_temp_* count and total bytes.
node scripts/vite-cache-hygiene.mjs

# Machine-readable report for tooling / periodic hygiene workflows.
node scripts/vite-cache-hygiene.mjs --json
```

- **Read-only guarantee.** Classification reuses `classifyCacheEntries` from
  `scripts/clean-vite-cache.mjs` (no duplicated logic); nothing under the
  cache directory is ever written, renamed or deleted. Any flag that suggests
  mutation (e.g. `--apply`) is rejected as an unknown argument with exit 2.
- **Missing cache directory.** Reported gracefully (`exists: false`, zero
  orphans, exit 0) rather than an error.
- **Removal stays elsewhere.** Deleting orphaned `deps_temp_*` directories
  remains the sole job of `scripts/clean-vite-cache.mjs --apply` (above),
  with its quiescence guard.
- Covered by `scripts/vite-cache-hygiene.test.ts` (hermetic temp fixtures;
  snapshots the fixture tree before and after to prove nothing mutates).

### Verifying a clean apply (AC4)

After `--apply` on an **idle** host, run the unit project — the cache
regenerates cleanly and the suite is green:

```bash
node scripts/clean-vite-cache.mjs --apply
npx vitest run --project unit
```

On a busy host (a dev server or another agent's suite running) the script
deliberately refuses instead of deleting; that refusal is the guard working
as intended, not a failure. The unit project is the cheapest check that a
regenerated dep cache is healthy; the full suite still runs at the dev-push
gate.

## FAQs

- **Why do the phase sums exceed the wall clock?** Workers run in parallel;
  vitest reports per-worker sums.
- **Can I compare a loaded run with an idle run?** No. Re-measure under the
  target condition or the 58 % spread invalidates the comparison.
- **No `npm test` tweaks?** The suite entry point stays `npm test`; the
  script only *measures* it.
