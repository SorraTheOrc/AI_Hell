/**
 * Config store (AH-0MTZWZ9TE009CVUA — task AH-0MUE2MGZM0016U3L).
 *
 * In-memory registry that serves typed `EnemyConfig` / `ShipConfig`
 * synchronously from data loaded out of the committed CSV files, plus the
 * optional sequenced-campaign difficulty curve (`DifficultyCurveRow`,
 * AH-0MUH6LEYY0054E63) from `src/data/difficulty-curves.csv`. At boot
 * {@link loadConfigs} fetches (dev) or reads the bundled (production) CSV,
 * parses and validates it with the CSV codec, and populates the registry.
 *
 * In dev mode, {@link saveEnemyConfig} / {@link saveShipConfig} write back
 * through the Vite dev-server plugin endpoint (`/api/csv/...`) and re-read
 * the CSV so the running scene reflects the persisted values. Production
 * builds are read-only: the write functions are no-ops that report
 * unavailability.
 *
 * The store deliberately has no localStorage dependency — the CSV files
 * are the single source of truth.
 */

import { GAME_WIDTH, GAME_HEIGHT } from './constants';
import {
  DEFAULT_ENEMY_CONFIGS,
  DEFAULT_CONFIG,
  resolveWrapAwareDefault,
} from './configDefaults';
import type {
  DifficultyCurveRow,
  DifficultyGeneration,
  EnemyConfig,
  ShipConfig,
} from './configTypes';
import { levelDifficulty } from './enemyDifficulty';
import { assertEliteArchetype } from './eliteVocabulary';
import { effectiveEnemyWeaponId } from './enemyWeaponIds';
import { LEVELS } from '../waves/Formations';
import {
  parseCsvRows,
  parseDifficultyCurves,
  coerceEnemyConfig,
  coerceShipConfig,
  serializeEnemyConfigs,
  serializeDifficultyCurves,
  serializeShipConfigs,
} from './csv';

// Bundled CSV content — used by production/static builds (read-only).
// Imported dynamically so the Vite config loader (which transitively imports
// this module via the CSV plugin) does not have to resolve `?raw` imports.

// ── Public constants ────────────────────────────────────────────────

/** Project-relative path of the enemy-config CSV. */
export const ENEMY_CSV_PATH = 'src/data/enemy-configs.csv';
/** Project-relative path of the ship-config CSV. */
export const SHIP_CSV_PATH = 'src/data/ship-config.csv';
/** Project-relative path of the difficulty-curve CSV. */
export const DIFFICULTY_CURVES_CSV_PATH = 'src/data/difficulty-curves.csv';
/** Dev-server write endpoint prefix. */
export const CSV_API_PREFIX = '/api/csv/';

/** Result of a config write attempt. */
export interface SaveResult {
  /** True when the write succeeded (or was persisted). */
  ok: boolean;
  /** Human-readable reason when `ok` is false. */
  reason?: string;
}

// ── Registry state ──────────────────────────────────────────────────

interface Registry {
  enemies: Map<string, EnemyConfig>;
  ship: ShipConfig;
  difficultyCurves: DifficultyCurveRow[];
  loaded: boolean;
  source: 'csv' | 'defaults';
}

/** Monotonic revision of the enemy-config registry (bumped on load/save). */
let registryRevision = 0;

/** Monotonic revision of the in-memory config registry. */
export function configRegistryRevision(): number {
  return registryRevision;
}

/** True when `key` is a seed key or present in the loaded registry. */
export function hasEnemyConfig(key: string): boolean {
  return (
    Object.prototype.hasOwnProperty.call(DEFAULT_ENEMY_CONFIGS, key) ||
    getRegistry().enemies.has(key)
  );
}

function createEmptyRegistry(): Registry {
  return {
    enemies: new Map(),
    ship: { ...DEFAULT_CONFIG },
    difficultyCurves: [],
    loaded: false,
    source: 'defaults',
  };
}

// Lazily initialised so importing modules can form a dependency cycle with
// this store without reading `DEFAULT_CONFIG` during a partial evaluation
// (the config modules re-export these accessors).
let registry: Registry | null = null;

function getRegistry(): Registry {
  if (registry === null) registry = createEmptyRegistry();
  return registry;
}

// ── Environment detection ───────────────────────────────────────────

/** True when running under the Vite dev server. */
function isDev(): boolean {
  return import.meta.env.DEV === true;
}

/**
 * True when running under Vite's SSR module loader (the Node shell in
 * `scripts/evaluate.mjs`, or vitest's node environment). In a real SSR run a
 * relative `/api/csv/...` fetch cannot resolve, so the boot loader falls
 * back to the CSVs bundled at build time (AH-0MV81YPBG0028WNM AC5); vitest
 * itself keeps the dev-fetch/default behaviour via the `MODE === 'test'`
 * guard in {@link loadConfigs}.
 */
function isSsr(): boolean {
  return import.meta.env.SSR === true;
}

/**
 * True when running under the vitest test harness (`MODE === 'test'`, which
 * vitest sets by default).
 *
 * Belt-and-braces for the relative `/api/csv/...` save fetch: in the
 * happy-dom integration project a relative fetch resolves against the
 * browser origin (`http://localhost:3000`), so an un-mocked save can reach a
 * stray dev server whose project root is another checkout — a suite running
 * from a worktree could PUT into the **main checkout's** tracked CSVs
 * (AH-0MVKYQWSW0067F12). In test mode the save functions therefore update
 * the in-memory registry only: no fetch, no disk I/O (AH-0MVS9UAU8005SSQR).
 * The plugin's root containment guard
 * (`vite/plugins/configCsvPlugin.ts`) is the second layer of the same
 * defence.
 */
function isTestMode(): boolean {
  return import.meta.env.MODE === 'test';
}

// ── Default difficulty curve (AH-0MUITRZZE000OYQE) ──────────────────

/** Round to two decimal places for stable, comparable curve values. */
function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Default levels whose waves reuse the hand-authored static `LEVELS`
 * composition (AH-0MUJSUTXI008NP8K). Levels 1–3 are the no-fire onboarding
 * section, but the first four campaign waves (L1W1, L1W2, L2W1, L2W2) are
 * overridden to `dynamic` (AH-0MUOCJM0N000RW2B) so the opening varies per run;
 * the remaining onboarding waves stay `fixed`, which keeps the scripted
 * onboarding legible and avoids the degenerate low-target curve output
 * (asteroid-only and 1-count waves) the purely mechanical derivation produced.
 */
const DEFAULT_FIXED_LEVELS: ReadonlySet<number> = new Set([1, 2, 3]);

/**
 * Hand-tuned target overrides (one score per wave) for the curve-generated
 * default levels (AH-0MUJSUTXI008NP8K). Chosen so each wave lands on a
 * sensible, non-degenerate composition and the aggregated difficulty keeps
 * rising across levels. A level without an override falls back to the
 * measured calibration spread.
 *
 * Levels 4–5 re-derived for the post-halving `enemyDifficulty` scores
 * (AH-0MUX60S9L0006NJ0): halving every enemy `bulletSpeed`
 * (AH-0MUWZ5GST003NMFQ) lowered each firing archetype's score by ~0.5–1
 * point (bulletSpeed weight 5/116), which flipped the sequencer's `argmin`
 * to degenerate single-enemy waves at the old targets. The targets below
 * re-select the pre-halving high-quality compositions
 * (`scoutx18`/`diverx18`/`tankx18`, `phaserx12+scoutx18`) while keeping the
 * sequencer's measured error within ±1.0 of the target.
 */
const DEFAULT_TARGET_OVERRIDES: Readonly<Record<number, readonly number[]>> = {
  // Dynamic opening (AH-0MUOCJM0N000RW2B): a narrow ascending band for the
  // first four campaign waves. Levels 1–2 waves 1–2 are `dynamic`, so the
  // targets are the seed base; the per-wave curation keeps the resulting
  // waves varied and non-degenerate.
  //
  // Expanded campaign (AH-0MVCYANT6003SG5C): every level now spans exactly
  // 10 waves (the F1 harness pins 100 rows, 10 per level). All ORIGINAL
  // per-wave targets are preserved verbatim for the pre-existing wave slots
  // (the dynamic openings 6/8/9/10, the fixed calibration rows, and every
  // `curve` row the sequencer generates — so the AC4 enforcement-cost pin and
  // the composed compositions stay unchanged). The new filler + wave-10
  // mini-boss waves are hand-authored (`fixed`), so their targets are purely
  // monotone ladder values that keep the full 100-row curve non-decreasing
  // from 6 at L1W1 to the ~98 campaign peak at L10W10.
  1: [6, 8, 8.2, 8.4, 8.5, 8.6, 8.7, 8.8, 8.9, 8.95],
  2: [9, 10, 10.95, 11.2, 11.5, 11.8, 12.1, 12.4, 12.7, 12.95],
  3: [13, 13.3, 13.6, 13.8, 13.95, 13.95, 13.95, 13.97, 13.98, 13.99],
  4: [14, 22, 27.5, 30, 33, 36, 38, 40, 42, 43.2],
  5: [43.5, 62, 64, 66, 67.5, 68, 68.5, 69, 69.5, 70],
  6: [71, 74, 77, 80, 80, 80, 80, 80, 80, 80],
  7: [80, 82, 84, 86, 86.2, 86.4, 86.6, 86.8, 86.9, 87],
  8: [87, 89, 91, 91, 91, 91, 91, 91, 91, 91],
  9: [91, 93, 95, 95, 95, 95, 95, 95, 95, 95],
  10: [95, 97, 97.1, 97.3, 97.5, 97.7, 97.9, 98, 98.1, 98.3],
};

/**
 * Shape of the campaign levels that exist in the difficulty-curve config but
 * not yet in the static `LEVELS` skeleton (AH-0MV395QHS004SCOR).
 *
 * The default curve is derived from `LEVELS` so that the hand-authored
 * onboarding calibration is preserved, but the extended campaign (levels
 * 6–10) is declared first in the curve config. A descriptor here gives the
 * default curve the level's name and wave count until `Formations.ts` defines
 * the matching static level; once a level number exists in `LEVELS` the
 * descriptor is skipped, so the static definition always wins and the two
 * never double up. Wave counts must match the static definitions so `fixed`
 * showcase waves map to the intended authored composition.
 */
interface DefaultLevelSpec {
  readonly level: number;
  readonly name: string;
  readonly waveCount: number;
}

/**
 * Default shape of levels 6–10 (AH-0MV395QHS004SCOR). Names match the GDD
 * campaign table; wave counts cover each level's featured-archetype showcase
 * waves plus the generated tail.
 */
const DEFAULT_EXTENDED_LEVELS: readonly DefaultLevelSpec[] = [
  { level: 6, name: 'Invasion', waveCount: 10 },
  { level: 7, name: 'Segmented Assault', waveCount: 10 },
  { level: 8, name: 'Gridlock', waveCount: 10 },
  { level: 9, name: 'Orbital Siege', waveCount: 10 },
  { level: 10, name: 'The Gauntlet', waveCount: 10 },
];

/**
 * Per-wave generation-mode overrides for the baked-in default curve
 * (AH-0MUJSUTLA006Q8E1). Used to ship a mixed-mode programme (at least one
 * `curve`, one `fixed` and one `dynamic` wave) so out-of-the-box play
 * exercises the full capability. Keyed by level number then 1-based wave.
 *
 * The first four campaign waves (L1W1, L1W2, L2W1, L2W2) are `dynamic`
 * (AH-0MUOCJM0N000RW2B) so each run opens on a varied mix of existing
 * archetypes; the remaining onboarding waves stay `fixed`, and the level-5
 * wave 2 remains the original mixed-programme dynamic wave.
 *
 * The final mix is **5 `dynamic` + 10 `curve` + 85 `fixed`** waves. The
 * per-wave ledger (mode + one-line reason for all 100 waves) is published in
 * the GDD §3.2 default-campaign note, generated by
 * `npm run generate:mode-ledger` from `src/waves/modeLedger.ts`, and pinned by
 * `src/waves/modeLedger.test.ts`. No filler wave is converted to `dynamic`
 * (recorded in the ledger as a documented no-op).
 */
const DEFAULT_MODE_OVERRIDES: Readonly<
  Record<number, Readonly<Record<number, DifficultyGeneration>>>
> = {
  // Dynamic opening (AH-0MUOCJM0N000RW2B): first two waves of levels 1–2 are
  // `dynamic` so each run opens on a varied mix. All other waves are the
  // hand-authored static composition (`fixed`), including every level's
  // wave-10 mini-boss and the expanded-campaign filler waves
  // (AH-0MVCYANT6003SG5C) — curve-generated only where the sequencer is tuned
  // for it (the pre-existing `curve` rows in levels 4–10).
  1: { 1: 'dynamic', 2: 'dynamic' },
  2: { 1: 'dynamic', 2: 'dynamic' },
  // Level 4 (Firestorm) has no showcase waves: waves 1–3 keep the pre-existing
  // `curve` generation and the filler + mini-boss waves 4–10 are `fixed`.
  4: { 4: 'fixed', 5: 'fixed', 6: 'fixed', 7: 'fixed', 8: 'fixed', 9: 'fixed', 10: 'fixed' },
  5: { 2: 'dynamic', 3: 'fixed', 4: 'fixed', 5: 'fixed', 6: 'fixed', 7: 'fixed', 8: 'fixed', 9: 'fixed', 10: 'fixed' },
  // Levels 6–10 (AH-0MV395QHS004SCOR, expanded by AH-0MVCYANT6003SG5C): each
  // featured archetype debuts on a hand-authored `fixed` wave so its showcase
  // is guaranteed for a given run seed; the pre-existing tail `curve` rows
  // stay generated; every other wave (filler + mini-boss) is `fixed` so the
  // authored composition maps through the campaign builder (a `curve` wave
  // would be re-sequenced and lose the `miniBoss` flag).
  6: { 1: 'fixed', 2: 'fixed', 3: 'curve', 4: 'curve', 5: 'fixed', 6: 'fixed', 7: 'fixed', 8: 'fixed', 9: 'fixed', 10: 'fixed' },
  7: { 1: 'fixed', 2: 'fixed', 3: 'curve', 4: 'curve', 5: 'fixed', 6: 'fixed', 7: 'fixed', 8: 'fixed', 9: 'fixed', 10: 'fixed' },
  8: { 1: 'fixed', 2: 'fixed', 3: 'fixed', 4: 'fixed', 5: 'fixed', 6: 'fixed', 7: 'fixed', 8: 'fixed', 9: 'fixed', 10: 'fixed' },
  9: { 1: 'fixed', 2: 'fixed', 3: 'curve', 4: 'fixed', 5: 'fixed', 6: 'fixed', 7: 'fixed', 8: 'fixed', 9: 'fixed', 10: 'fixed' },
  10: { 1: 'fixed', 2: 'curve', 3: 'fixed', 4: 'fixed', 5: 'fixed', 6: 'fixed', 7: 'fixed', 8: 'fixed', 9: 'fixed', 10: 'fixed' },
};

/**
 * Compute the baked-in default difficulty curve (AH-0MUITRZZE000OYQE;
 * retuned for playability by AH-0MUJSUTXI008NP8K; dynamic opening by
 * AH-0MUOCJM0N000RW2B).
 *
 * Levels 1–3 are the no-fire onboarding section: the first four campaign
 * waves (L1W1, L1W2, L2W1, L2W2) are `dynamic` with retuned opening targets,
 * and the remaining onboarding waves are `fixed` (reusing the hand-authored
 * static `LEVELS` composition). Levels 4–5 are `curve` with hand-tuned targets
 * in {@link DEFAULT_TARGET_OVERRIDES} that keep the generated compositions
 * non-degenerate and the difficulty rising, except the level-5 wave 2
 * `dynamic` mixed-programme wave. Levels 6–10 are appended from
 * {@link DEFAULT_EXTENDED_LEVELS} so the default curve covers the full
 * 10-level campaign (AH-0MV395QHS004SCOR); their featured showcase waves are
 * `fixed` and the tail waves `curve`. Targets are non-decreasing within and
 * across levels.
 *
 * The final mode mix (**5 `dynamic` + 10 `curve` + 85 `fixed`**), with the
 * reason each wave holds its mode, is published as a generated per-wave ledger
 * in the GDD §3.2 default-campaign note (`src/waves/modeLedger.ts`, pinned by
 * `src/waves/modeLedger.test.ts`).
 *
 * Deterministic and pure: the same static campaign always yields the same
 * curve. Used as the fallback whenever the CSV config is missing or
 * malformed.
 */
export function defaultDifficultyCurves(): DifficultyCurveRow[] {
  const rows: DifficultyCurveRow[] = [];
  let previous = 0;

  for (const level of LEVELS) {
    const waveCount = level.waves.length;
    if (waveCount === 0) continue;

    const measured = levelDifficulty(level.waves).score;
    // Never step below the previous level's final target.
    const goal = Math.max(previous, measured);
    const delta = goal - previous;
    const fixed = DEFAULT_FIXED_LEVELS.has(level.level);
    const override = DEFAULT_TARGET_OVERRIDES[level.level];
    let last = previous;

    for (let wi = 0; wi < waveCount; wi++) {
      const fraction = (wi + 1) / waveCount;
      const target = override?.[wi] ?? round2(previous + delta * fraction);
      last = target;
      rows.push({
        level: level.level,
        levelName: level.name,
        wave: wi + 1,
        targetDifficulty: target,
        // Onboarding levels reuse the static composition except for the
        // dynamic opening waves; the rest are curve-generated unless an
        // explicit per-wave override ships a mixed programme
        // (AH-0MUJSUQD8003FSUT, AH-0MUJSUTLA006Q8E1,
        // AH-0MUOCJM0N000RW2B).
        generation:
          DEFAULT_MODE_OVERRIDES[level.level]?.[wi + 1] ??
          (fixed ? 'fixed' : 'curve'),
      });
    }

    previous = last;
  }

  // Levels declared in the curve config but not yet present in the static
  // `LEVELS` skeleton (AH-0MV395QHS004SCOR). Once Formations.ts defines a
  // matching level it is handled by the loop above and its descriptor is
  // skipped here, so the static definition always wins.
  const definedLevels = new Set(LEVELS.map((level) => level.level));
  for (const spec of DEFAULT_EXTENDED_LEVELS) {
    if (definedLevels.has(spec.level)) continue;
    const override = DEFAULT_TARGET_OVERRIDES[spec.level];
    let last = previous;

    for (let wi = 0; wi < spec.waveCount; wi++) {
      // Keep the curve non-decreasing even if a hand-tuned override is ever
      // omitted for a wave.
      const target = Math.max(previous, override?.[wi] ?? previous);
      last = target;
      rows.push({
        level: spec.level,
        levelName: spec.name,
        wave: wi + 1,
        targetDifficulty: target,
        generation: DEFAULT_MODE_OVERRIDES[spec.level]?.[wi + 1] ?? 'curve',
      });
    }

    previous = last;
  }

  return rows;
}

/**
 * Resolve a difficulty-curve CSV into typed rows: valid rows are used, but a
 * file with no rows or any malformed row falls back to
 * {@link defaultDifficultyCurves} so a broken config can never produce an
 * unplayable campaign. Per-wave generation modes may be mixed freely within a
 * level (AH-0MUJSUQD8003FSUT), so no consistency check is applied.
 */
function resolveDifficultyCurves(csv: string): DifficultyCurveRow[] {
  let rawRows: Record<string, string>[];
  try {
    rawRows = parseCsvRows(csv);
  } catch {
    return defaultDifficultyCurves();
  }
  const parsed = parseDifficultyCurves(csv);
  if (parsed.length === 0 || parsed.length !== rawRows.length) {
    return defaultDifficultyCurves();
  }
  return parsed;
}

/** Populate the registry's difficulty curves from raw CSV text (best effort). */
function populateDifficultyFromCsv(csv: string): void {
  getRegistry().difficultyCurves = resolveDifficultyCurves(csv);
}

// ── Generic fallback for unknown keys ───────────────────────────────

function genericEnemyDefault(key: string): EnemyConfig {
  return {
    key,
    displayName: key,
    movementClass: 'formation',
    attackClass: 'projectile',
    formationKind: 'v',
    count: 6,
    spacingX: 26,
    spacingY: 22,
    driftSpeed: 40,
    startX: GAME_WIDTH * 0.25,
    startY: GAME_HEIGHT * 0.5,
    size: 16,
    color: 0x00ff00,
    bulletColor: 0xff4444,
    bulletSize: 3,
    shotPattern: 'aimed',
    weaponId: 'aimed',
    fireInterval: 1125,
    bulletSpeed: 100,
    bulletLifetime: 1.5,
    burstCount: 1,
    shotProbability: 1.0,
    health: 1,
    // Force-field fields are additive durability (AH-0MVM8GRQ8006HGPK);
    // the generic fallback is never shielded.
    forceFieldStartLevel: 0,
    forceFieldStartHits: 1,
    forceFieldMaxHits: 1,
    // Seam-awareness (AH-0MV9G3DZ9003P7P8): resolved from the seed-default
    // exclusion list — `centipede` (no seed/CSV row) resolves `false`; any
    // genuinely new archetype is wrap-aware by default. Single source of
    // truth; no key list ever duplicated elsewhere.
    wrapAware: resolveWrapAwareDefault(key),
  };
}

// ── Boot loader ─────────────────────────────────────────────────────

async function fetchCsv(path: string): Promise<string> {
  // Read through the dev-server plugin endpoint (`/api/csv/...`); in dev the
  // raw `/src/data/...` path is not served by the plugin.
  const res = await fetch(`${CSV_API_PREFIX}${path}`);
  if (!res.ok) {
    throw new Error(`Failed to fetch ${path}: HTTP ${res.status}`);
  }
  return await res.text();
}

/**
 * Populate the registry from raw CSV text. Throws when neither file yields
 * any usable rows so the caller can fall back to defaults.
 */
function populateFromCsv(enemyCsv: string, shipCsv: string): void {
  const enemyRows = parseCsvRows(enemyCsv);
  const shipRows = parseCsvRows(shipCsv);

  const enemies = new Map<string, EnemyConfig>();
  for (const row of enemyRows) {
    const cfg = coerceEnemyConfig(row, DEFAULT_ENEMY_CONFIGS);
    if (cfg.key) enemies.set(cfg.key, cfg);
  }

  if (enemies.size === 0 && shipRows.length === 0) {
    throw new Error('No usable CSV rows found');
  }

  // Enemy CSV unusable → keep the built-in enemy seeds.
  if (enemies.size === 0) {
    for (const [key, cfg] of Object.entries(DEFAULT_ENEMY_CONFIGS)) {
      enemies.set(key, { ...cfg });
    }
  }

  const ship =
    shipRows.length > 0
      ? coerceShipConfig(shipRows[0], DEFAULT_CONFIG)
      : { ...DEFAULT_CONFIG };

  registry = {
    enemies,
    ship,
    difficultyCurves: defaultDifficultyCurves(),
    loaded: true,
    source: 'csv',
  };
  registryRevision++;
}

function populateFromDefaults(): void {
  const enemies = new Map<string, EnemyConfig>();
  for (const [key, cfg] of Object.entries(DEFAULT_ENEMY_CONFIGS)) {
    enemies.set(key, { ...cfg });
  }
  registry = {
    enemies,
    ship: { ...DEFAULT_CONFIG },
    difficultyCurves: defaultDifficultyCurves(),
    loaded: true,
    source: 'defaults',
  };
  registryRevision++;
}

/**
 * Boot loader — reads the CSVs and populates the in-memory registry.
 * Must be awaited before scene construction so sync accessors serve the
 * CSV-backed values from the first frame. Never throws: a failed fetch
 * falls back to the built-in defaults so the game still boots. The
 * difficulty-curve CSV is best-effort and independent of the enemy/ship
 * files, so a missing/unreadable curve config never breaks boot.
 */
export async function loadConfigs(): Promise<void> {
  if (isDev()) {
    try {
      const [enemyCsv, shipCsv] = await Promise.all([
        fetchCsv(ENEMY_CSV_PATH),
        fetchCsv(SHIP_CSV_PATH),
      ]);
      populateFromCsv(enemyCsv, shipCsv);
    } catch {
      // The dev-plugin endpoints need a browser origin. Under Vite SSR
      // outside the vitest harness (e.g. `scripts/evaluate.mjs`, MODE
      // `development`) a relative `/api/csv/...` fetch cannot resolve at all,
      // so read the CSVs bundled at build time instead — the same content the
      // production/static path uses (AH-0MV81YPBG0028WNM AC5). Browser dev
      // sessions and vitest tests keep the built-in default fallback.
      if (isSsr() && import.meta.env.MODE !== 'test') {
        try {
          const bundled = await import('./bundledConfig');
          populateFromCsv(bundled.bundledEnemyCsv, bundled.bundledShipCsv);
          populateDifficultyFromCsv(bundled.bundledDifficultyCurvesCsv);
          return;
        } catch {
          populateFromDefaults();
          return;
        }
      }
      populateFromDefaults();
    }

    try {
      const difficultyCsv = await fetchCsv(DIFFICULTY_CURVES_CSV_PATH);
      populateDifficultyFromCsv(difficultyCsv);
    } catch {
      getRegistry().difficultyCurves = defaultDifficultyCurves();
    }
    return;
  }

  // Production / static build: read the CSVs bundled at build time.
  try {
    const bundled = await import('./bundledConfig');
    populateFromCsv(bundled.bundledEnemyCsv, bundled.bundledShipCsv);
    populateDifficultyFromCsv(bundled.bundledDifficultyCurvesCsv);
  } catch {
    populateFromDefaults();
  }
}

// ── Sync accessors ──────────────────────────────────────────────────

/** Synchronous enemy-config lookup from the in-memory registry. */
export function loadEnemyConfig(key: string): EnemyConfig {
  const stored = getRegistry().enemies.get(key);
  const seed = DEFAULT_ENEMY_CONFIGS[key];
  let resolved: EnemyConfig;
  if (stored) {
    // The seed displayName is authoritative for seed keys: a stale persisted
    // label (e.g. an older "Boss" for the renamed `boss` seed) must not
    // shadow a rename, or the gym index would show two identical labels
    // (AH-0MTV8OV9V002D8B7). Non-seed (Save As) keys keep their own label.
    resolved = seed
      ? { ...stored, displayName: seed.displayName }
      : { ...stored };
  } else if (seed) {
    resolved = { ...seed };
  } else {
    resolved = genericEnemyDefault(key);
  }

  // Resolve the effective enemy weapon id (AH-0MXCCKGLV000DE22): a registered
  // explicit `weaponId` wins; absent/blank or an unknown/stale Save As value
  // falls back to the `shotPattern` default (then `aimed`), so the loaded
  // config always carries a concrete registered id.
  resolved = {
    ...resolved,
    weaponId: effectiveEnemyWeaponId(resolved),
  };

  // Elite (anomaly) variant load-time validation (AH-0MWU664T300140IL AC3):
  // an unknown `eliteBehaviour`, an out-of-range `eliteBonusHp`, or an elite
  // declared on an uncounted hazard archetype fails **here, at load**, never
  // later at spawn. The underlying vocabulary/rule lives once in
  // `eliteVocabulary.ts`.
  assertEliteArchetype(resolved);
  return resolved;
}

/** Synchronous ship-config lookup from the in-memory registry. */
export function loadShipConfig(): ShipConfig {
  return { ...getRegistry().ship };
}

/** Sorted list of every available enemy key (seeds ∪ registry). */
export function listEnemyConfigKeys(): string[] {
  const keys = new Set<string>(Object.keys(DEFAULT_ENEMY_CONFIGS));
  for (const key of getRegistry().enemies.keys()) keys.add(key);
  return [...keys].sort();
}

/** Every available enemy config, mirroring {@link listEnemyConfigKeys}. */
export function loadAllEnemyConfigs(): EnemyConfig[] {
  return listEnemyConfigKeys().map(loadEnemyConfig);
}

/**
 * Synchronous difficulty-curve lookup from the in-memory registry. Falls
 * back to the computed defaults before boot or when the CSV was missing/
 * malformed, so it always returns a usable, non-empty campaign curve.
 * Returns copies so callers cannot mutate the registry.
 */
export function loadDifficultyCurves(): DifficultyCurveRow[] {
  const stored = getRegistry().difficultyCurves;
  const rows = stored.length > 0 ? stored : defaultDifficultyCurves();
  return rows.map((row) => ({ ...row }));
}

// ── Dev write path ──────────────────────────────────────────────────

const WRITE_UNAVAILABLE =
  'Config writes are unavailable in production builds (read-only CSV).';

async function putCsv(path: string, body: string): Promise<SaveResult> {
  try {
    const res = await fetch(`${CSV_API_PREFIX}${path}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'text/csv' },
      body,
    });
    if (!res.ok) {
      return { ok: false, reason: `Write failed with HTTP ${res.status}` };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      reason: err instanceof Error ? err.message : 'Write failed',
    };
  }
}

/** Re-read both CSVs and refresh the registry, ignoring transient failures. */
async function reReadRegistry(): Promise<void> {
  try {
    const [enemyCsv, shipCsv] = await Promise.all([
      fetchCsv(ENEMY_CSV_PATH),
      fetchCsv(SHIP_CSV_PATH),
    ]);
    populateFromCsv(enemyCsv, shipCsv);
  } catch {
    // The write already succeeded; keep the current registry.
  }
  try {
    const difficultyCsv = await fetchCsv(DIFFICULTY_CURVES_CSV_PATH);
    populateDifficultyFromCsv(difficultyCsv);
  } catch {
    // Keep the current difficulty curves.
  }
}

/**
 * Persist an enemy config through the dev-server plugin and refresh the
 * registry. No-op (reporting unavailability) outside dev mode.
 *
 * In test mode (`MODE === 'test'`, see {@link isTestMode}) the save is
 * registry-only: the in-memory registry is updated exactly as on the success
 * path, but no fetch and no disk I/O happen, so tests can never write a
 * tracked CSV.
 */
export async function saveEnemyConfig(config: EnemyConfig): Promise<SaveResult> {
  if (!isDev()) return { ok: false, reason: WRITE_UNAVAILABLE };

  // Build the full CSV (all configs) so the plugin can upsert the row.
  const current = getRegistry();
  const enemies = new Map(current.enemies);
  enemies.set(config.key, { ...config });

  // Test harness: registry-only, no fetch/Disk I/O (see isTestMode).
  if (isTestMode()) {
    registry = { ...current, enemies, loaded: true, source: 'csv' };
    registryRevision++;
    return { ok: true };
  }

  const body = serializeEnemyConfigs([...enemies.values()]);

  const result = await putCsv(ENEMY_CSV_PATH, body);
  if (!result.ok) return result;

  // Only commit the registry change after a successful write.
  registry = { ...current, enemies, loaded: true, source: 'csv' };
  registryRevision++;
  await reReadRegistry();
  return { ok: true };
}

/**
 * Persist the ship config through the dev-server plugin and refresh the
 * registry. No-op (reporting unavailability) outside dev mode.
 *
 * In test mode (`MODE === 'test'`, see {@link isTestMode}) the save is
 * registry-only: the in-memory registry is updated exactly as on the success
 * path, but no fetch and no disk I/O happen, so tests can never write a
 * tracked CSV.
 */
export async function saveShipConfig(config: ShipConfig): Promise<SaveResult> {
  if (!isDev()) return { ok: false, reason: WRITE_UNAVAILABLE };

  // Test harness: registry-only, no fetch/Disk I/O (see isTestMode).
  if (isTestMode()) {
    registry = { ...getRegistry(), ship: { ...config }, loaded: true, source: 'csv' };
    return { ok: true };
  }

  const body = serializeShipConfigs([config]);
  const result = await putCsv(SHIP_CSV_PATH, body);
  if (!result.ok) return result;

  registry = { ...getRegistry(), ship: { ...config }, loaded: true, source: 'csv' };
  await reReadRegistry();
  return { ok: true };
}

/**
 * Persist the difficulty curve through the dev-server plugin. The plugin
 * replaces the file with the supplied rows (the curve has no key to upsert
 * by). No-op (reporting unavailability) outside dev mode.
 *
 * In test mode (`MODE === 'test'`, see {@link isTestMode}) the save is
 * registry-only: the curve is stored with the same `generation`
 * normalisation as the success path, but no fetch and no disk I/O happen, so
 * tests can never write a tracked CSV.
 */
export async function saveDifficultyCurves(
  rows: DifficultyCurveRow[],
): Promise<SaveResult> {
  if (!isDev()) return { ok: false, reason: WRITE_UNAVAILABLE };

  // Test harness: registry-only, no fetch/Disk I/O (see isTestMode).
  if (isTestMode()) {
    // Same normalisation as the success path below, so a test-mode save and
    // a real save + re-read yield identical registry content.
    getRegistry().difficultyCurves = rows.map((row) => ({
      ...row,
      generation: row.generation ?? (row.source === 'scripted' ? 'fixed' : 'curve'),
    }));
    return { ok: true };
  }

  const body = serializeDifficultyCurves(rows);
  const result = await putCsv(DIFFICULTY_CURVES_CSV_PATH, body);
  if (!result.ok) return result;

  // Normalise the stored copies so the registry matches what a re-read of the
  // serialised file (which always writes an explicit `generation`) would yield.
  getRegistry().difficultyCurves = rows.map((row) => ({
    ...row,
    generation: row.generation ?? (row.source === 'scripted' ? 'fixed' : 'curve'),
  }));
  await reReadRegistry();
  return { ok: true };
}

// ── Test / lifecycle helpers ────────────────────────────────────────

/** Reset the registry to its unloaded state. Intended for tests. */
export function resetConfigStore(): void {
  registry = createEmptyRegistry();
  registryRevision++;
}

/**
 * Seed the in-memory registry directly (test seam / non-HTTP hydration).
 * The runtime boot path uses {@link loadConfigs}; callers that need a
 * specific registry state (e.g. scene tests) use this instead.
 */
export function seedConfigStore(
  enemies: EnemyConfig[],
  ship: ShipConfig = DEFAULT_CONFIG,
): void {
  const map = new Map<string, EnemyConfig>();
  for (const cfg of enemies) map.set(cfg.key, { ...cfg });
  registry = {
    enemies: map,
    ship: { ...ship },
    difficultyCurves: defaultDifficultyCurves(),
    loaded: true,
    source: 'csv',
  };
  registryRevision++;
}

/**
 * Seed the in-memory difficulty curves directly (test seam / non-HTTP
 * hydration). An empty array is ignored so the accessor keeps falling back
 * to the computed defaults.
 */
export function seedDifficultyCurves(rows: DifficultyCurveRow[]): void {
  getRegistry().difficultyCurves = rows.map((row) => ({ ...row }));
}
