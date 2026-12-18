/**
 * Weapon level-curve maths + resolver (parent AH-0MUPMPCB2009J54J).
 *
 * Weapons are **constantly upgradable**: every weapon carries a run-scoped
 * integer level, and each level changes a set of tunable variables (fire
 * rate, projectile count, bullet size, AoE radius, …). This module is the
 * single, pure, unit-testable source of truth for that maths:
 *
 * - {@link WeaponUpgradeVariable} — the catalogued variable space (16
 *   variables spanning cadence, pattern, projectile, damage, control and
 *   status domains).
 * - {@link WeaponUpgradeSpec} / {@link WEAPON_UPGRADE_SPECS} — per-variable
 *   base value, finite cap, curve rate (`k`) and MVP/planned classification.
 * - {@link curveValue} — the shared diminishing-returns curve.
 * - {@link resolveWeaponAtLevel} — maps `(weaponId, level)` to a
 *   {@link WeaponLevelStats} snapshot of every variable's effective value.
 *
 * ## Diminishing-returns curve
 *
 * Every variable uses the same **exponential-saturation** curve:
 *
 * ```
 * effective(level) = cap − (cap − base) × e^(−k × level)
 * ```
 *
 * - `effective(0) = base` — level 0 is the un-upgraded value.
 * - `effective(level) → cap` as level → ∞ — levels are unbounded but the
 *   value never exceeds a finite cap (AC5).
 * - The curve is **strictly increasing** while `cap > base` and `k > 0`
 *   and never decreases (AC6).
 *
 * Integer-valued counts (projectile count, maxHitPoints, bounces, chain, split)
 * are rounded to the nearest whole number and clamped to their cap so that
 * they step up and then flatten without ever exceeding the cap.
 *
 * ## Beat-grid quantisation
 *
 * Fire-rate upgrades are quantised to the nearest valid beat subdivision
 * ({@link quantiseSubdivision} / {@link quantiseFireRateMs}) so a leveled
 * weapon always fires on the shared 80 BPM grid: a fast weapon fires at an
 * integer subdivision and a slow weapon at a whole-beat multiple. An
 * off-grid desired rate falls back to the nearest on-grid rate
 * (AH-0MUAYB8EH005RJ8B, AH-0MUQOV9JV00389E7).
 *
 * ## Euclidean cadence ladder
 *
 * The fire cadence itself is a deterministic **Euclidean rhythm**: `k`
 * onsets spread as evenly as possible over `n` steps of `stepMs`, shifted by
 * `rotation` steps ({@link EuclideanPattern}). Each weapon owns an authored
 * ladder of patterns ({@link WEAPON_EUCLIDEAN_LADDERS}) whose rungs become
 * active at curve-derived levels, so a fire-rate upgrade can change the
 * rhythm's **shape and phase** as well as its density. The authored rungs are
 * **data**, not TypeScript: `src/data/weapon-levels.json` holds
 * `{ k, n, rotation }` per rung and {@link CODE_WEAPON_EUCLIDEAN_LADDER_SPECS}
 * is only the fallback for a weapon whose entry is missing or malformed, so a
 * designer retunes a weapon's rhythm evolution without a code edit
 * (AH-0MW0Q1TQV009M8AO). The resolver
 * ({@link resolveWeaponPattern}) is the epic's `patternFor(weaponId, level)`:
 * pure, deterministic and monotonic in onsets-per-minute
 * (AH-0MVYA291J000CK64, parent AH-0MVYA1JFK003RLAW).
 *
 * ## MVP scope
 *
 * This epic targets an MVP-partial vertical slice: the four producer-confirmed
 * variables — {@link WeaponUpgradeVariable} `fireRate`, `projectileCount`,
 * `bulletSize` and `aoeRadius` — are marked `'mvp'`; the remainder are
 * specified here (so the catalogue is complete) but shipped by follow-up
 * work items.
 *
 * Pure and deterministic: no scene, DOM, Phaser or storage coupling.
 */

import {
  WEAPON_CATALOGUE,
  WEAPON_IDS,
  getWeaponById,
  type WeaponId,
  type WeaponDefinition,
} from './weapons';
import { bundledWeaponLevelsJson } from '../core/bundledConfig';
import {
  DENSITY_EPSILON,
  isPositiveWhole,
  parseWeaponLevels,
  type WeaponLadderRung,
  type WeaponLadderParseResult,
} from '../core/weaponLevelsSchema';
import { resolveOptionsPodCount } from '../scenes/core/optionsEscort';
import {
  DEFAULT_BPM,
  MS_PER_MINUTE,
  SIXTEENTH_NOTE_SUBDIVISIONS,
  beatPeriodMs,
  beatSubdivisionMs,
} from './beat';
import { curveValue, formatDelta, type CurveSpec, type UpgradeCurve } from './curve';

// Re-exported so existing importers of this module keep working while the
// maths lives once in `./curve` (single curve implementation — AC4).
export { curveValue, formatDelta };
export type { CurveSpec, UpgradeCurve };

// ── Upgrade variables ───────────────────────────────────────────────

/**
 * The tunable upgrade variable space. Each variable is monotonic
 * non-decreasing in level (a higher level never makes the weapon worse).
 */
export type WeaponUpgradeVariable =
  /** Shots-per-second multiplier (higher = faster). */
  | 'fireRate'
  /** Extra projectiles per shot (integer). */
  | 'projectileCount'
  /** Extra fan half-angle beyond the base pattern, in degrees. */
  | 'spreadAngle'
  /** Bullet radius multiplier. */
  | 'bulletSize'
  /** Bullet speed multiplier. */
  | 'bulletSpeed'
  /** Bullet lifetime (range) multiplier. */
  | 'bulletLifetime'
  /** Damage multiplier. */
  | 'damage'
  /** Total hit points a beam may deal before it is consumed (integer). */
  | 'maxHitPoints'
  /** Extra wall/enemy bounces (integer). */
  | 'bounce'
  /** Homing strength, 0–1. */
  | 'homing'
  /** Area-of-effect radius multiplier. */
  | 'aoeRadius'
  /** Chance per hit of applying a status effect, 0–1. */
  | 'statusChance'
  /** Extra chain jumps after the primary target (integer). */
  | 'chainCount'
  /** Critical-hit chance, 0–1. */
  | 'critChance'
  /** Extra splits spawned on hit/expiry (integer). */
  | 'splitCount'
  /** Knockback force multiplier. */
  | 'knockback';

/**
 * Every upgrade variable, in catalogue order. Iterate this (rather than
 * `Object.keys`) so order and completeness are deterministic.
 */
export const UPGRADE_VARIABLES: readonly WeaponUpgradeVariable[] = [
  'fireRate',
  'projectileCount',
  'spreadAngle',
  'bulletSize',
  'bulletSpeed',
  'bulletLifetime',
  'damage',
  'maxHitPoints',
  'bounce',
  'homing',
  'aoeRadius',
  'statusChance',
  'chainCount',
  'critChance',
  'splitCount',
  'knockback',
];

/** The MVP-visible upgrade variables (producer-confirmed 2026-10-02). */
export const MVP_UPGRADE_VARIABLES: readonly WeaponUpgradeVariable[] = [
  'fireRate',
  'projectileCount',
  'bulletSize',
  'aoeRadius',
  // `homing` is live since AH-0MW10J31B0053E56: it is the Wave Laser's
  // **accuracy** lever (`aimBias` grows with level), so it is no longer a
  // specification-only variable. Its curve keeps the generic "bullets curve
  // toward nearby enemies" description for any future homing weapon; the
  // wave laser consumes the same curve as a probability blend.
  'homing',
];

// ── Upgrade specification ───────────────────────────────────────────

/**
 * Metadata for one upgrade variable: its level-0 value, its finite
 * asymptotic cap, the saturation rate `k`, whether it is a whole-number
 * count, and whether it is part of the MVP slice or merely specified.
 *
 * Extends the shared {@link CurveSpec} so the exponential-saturation maths
 * lives once in `src/utils/curve.ts` (AC4 / single curve implementation).
 */
export interface WeaponUpgradeSpec extends CurveSpec {
  /** The variable this spec describes. */
  variable: WeaponUpgradeVariable;
  /** Short human-readable label (for gym/HUD help). */
  label: string;
  /** One-line description of what the variable does to weapon behaviour. */
  description: string;
  /** `'mvp'` variables ship now; `'planned'` variables are specified only. */
  tier: 'mvp' | 'planned';
  /**
   * Why this cap and saturation rate were chosen — the tuning rationale.
   * Kept beside the numbers so balance intent cannot drift from the values.
   */
  rationale: string;
}

/**
 * The per-variable upgrade catalogue. Values are deliberately conservative:
 * every level is a step, not a spike — the four MVP variables ramp the
 * weapon up over the run (the flattened curve, AH-0MVWAVL6R001UI60) while the
 * remaining variables sit ready for follow-up implementation.
 *
 * Caps/rates are tunable in one place by design (balance work stays here,
 * not scattered through scenes).
 */
export const WEAPON_UPGRADE_SPECS: Record<
  WeaponUpgradeVariable,
  WeaponUpgradeSpec
> = {
  fireRate: {
    variable: 'fireRate',
    label: 'Beats',
    description: 'Adds beats to the weapon\'s firing pattern.',
    rationale:
      'Cadence is the most feel-sensitive variable. The retuned ceiling is ' +
      '2.2× (was 3×) with k=0.12 (was 0.18): level 1 is a step, not a spike ' +
      '(≈1.14×, which mostly quantises to no extra beat step) and the ' +
      'saturated cadence stops at ≈2.2× instead of 3× ' +
      '(AH-0MVWAVL6R001UI60).',
    curve: 'exponential-saturation',
    base: 1,
    cap: 2.2,
    k: 0.12,
    discrete: false,
    tier: 'mvp',
  },
  projectileCount: {
    variable: 'projectileCount',
    label: 'Projectiles',
    description: 'Adds projectiles to every shot.',
    rationale:
      'Extra bullets multiply total damage, so the cap stays deliberately ' +
      'small (4 extra, was 8) and k=0.18 lands exactly one extra bullet at ' +
      'level 1 (round(4·(1−e^−0.18)) = 1) rather than the old +2 spike ' +
      '(AH-0MVWAVL6R001UI60).',
    curve: 'exponential-saturation',
    base: 0,
    cap: 4,
    k: 0.18,
    discrete: true,
    tier: 'mvp',
  },
  spreadAngle: {
    variable: 'spreadAngle',
    label: 'Spread',
    description: 'Widens the shot fan.',
    rationale:
      'Fan width is a coverage/readability tool; 45° is the widest fan ' +
      'that still reads as aimed fire, and k=0.2 widens quickly then plateaus.',
    curve: 'exponential-saturation',
    base: 0,
    cap: 45,
    k: 0.2,
    discrete: false,
    tier: 'planned',
  },
  bulletSize: {
    variable: 'bulletSize',
    label: 'Bullet size',
    description: 'Increases bullet radius.',
    rationale:
      'Larger bullets improve hit probability; 2.0× (was 2.5×) keeps them ' +
      'legible against the neon background and k=0.12 (was 0.16) makes ' +
      'level 1 a step, not a spike (AH-0MVWAVL6R001UI60).',
    curve: 'exponential-saturation',
    base: 1,
    cap: 2,
    k: 0.12,
    discrete: false,
    tier: 'mvp',
  },
  bulletSpeed: {
    variable: 'bulletSpeed',
    label: 'Bullet speed',
    description: 'Bullets travel faster.',
    rationale:
      'Speed trades readability for reach; 1.8× is the fastest still-' +
      'trackable bullet, so k=0.14 is deliberately gentle.',
    curve: 'exponential-saturation',
    base: 1,
    cap: 1.8,
    k: 0.14,
    discrete: false,
    tier: 'planned',
  },
  bulletLifetime: {
    variable: 'bulletLifetime',
    label: 'Range',
    description: 'Bullets live longer (longer effective range).',
    rationale:
      'Range grows with lifetime; 2.2× extends reach without filling the ' +
      'screen with wrapped bullets, and k=0.12 gives a slow ramp.',
    curve: 'exponential-saturation',
    base: 1,
    cap: 2.2,
    k: 0.12,
    discrete: false,
    tier: 'planned',
  },
  damage: {
    variable: 'damage',
    label: 'Damage',
    description: 'Each bullet deals more damage.',
    rationale:
      'Damage is the strongest scalar, so it saturates late and high ' +
      '(4×, k=0.2) — meaningful at every level but never an instant win.',
    curve: 'exponential-saturation',
    base: 1,
    cap: 4,
    k: 0.2,
    discrete: false,
    tier: 'planned',
  },
  maxHitPoints: {
    variable: 'maxHitPoints',
    label: 'Max Hit Points',
    description: 'Beams deal more total damage before being consumed.',
    rationale:
      'A damage budget is very strong in crowds; the cap stays 5 and k=0.10 ' +
      '(was 0.25) places the first extra hit point at level 2 so the level-1 ' +
      'output ceiling is not compounded by the +1 projectile step on the ' +
      'pierce family (railgun; AH-0MVWAVL6R001UI60). ' +
      'The cap is the shared curve asymptote only — the weapon-level clamp ' +
      'was removed, so the budget saturates at ~7 rather than a hard 5 ' +
      '(AH-0MV97RISJ002WR2S).',
    curve: 'exponential-saturation',
    base: 0,
    cap: 5,
    k: 0.1,
    discrete: true,
    tier: 'planned',
  },
  bounce: {
    variable: 'bounce',
    label: 'Bounce',
    description: 'Bullets bounce off walls/enemies more often.',
    rationale:
      'Bounce mainly adds coverage in corridors; the cap stays 4 and k=0.13 ' +
      '(was 0.25) places the first extra bounce at level 2 so level 1 does ' +
      'not double-count against the +1 projectile step on the bounce family ' +
      '(ricochet; AH-0MVWAVL6R001UI60).',
    curve: 'exponential-saturation',
    base: 0,
    cap: 4,
    k: 0.13,
    discrete: true,
    tier: 'planned',
  },
  homing: {
    variable: 'homing',
    label: 'Homing',
    description: 'Bullets curve toward nearby enemies (0–1).',
    rationale:
      'Homing changes aiming feel; 0.9 is a strong-but-imperfect curve and ' +
      'k=0.15 keeps it a late-game payoff rather than an early aim-bot. Since ' +
      'AH-0MW10J31B0053E56 it is also the Wave Laser\u2019s **accuracy** lever: ' +
      '`aimBias` blends with this curve (base 0.5 → ~0.95), so the same ' +
      'late-game payoff governs how often a chaotic shot is aimed.',
    curve: 'exponential-saturation',
    base: 0,
    cap: 0.9,
    k: 0.15,
    discrete: false,
    tier: 'mvp',
  },
  aoeRadius: {
    variable: 'aoeRadius',
    label: 'Area',
    description: 'Increases area-of-effect radius.',
    rationale:
      'Area is the AOE family identity; 2.0× (was 2.5×) is a large but ' +
      'bounded blast, and k=0.12 (was 0.18) gives a visible level-1 gain ' +
      '(≈1.13× radius) without screen-filling rings (AH-0MVWAVL6R001UI60).',
    curve: 'exponential-saturation',
    base: 1,
    cap: 2,
    k: 0.12,
    discrete: false,
    tier: 'mvp',
  },
  statusChance: {
    variable: 'statusChance',
    label: 'Status',
    description: 'Chance to apply a status effect (0–1).',
    rationale:
      'Status procs must stay a bonus, not the primary damage; a 60 % ' +
      'ceiling (k=0.12) keeps them special and bounded.',
    curve: 'exponential-saturation',
    base: 0,
    cap: 0.6,
    k: 0.12,
    discrete: false,
    tier: 'planned',
  },
  chainCount: {
    variable: 'chainCount',
    label: 'Chain',
    description: 'Additional target jumps for chaining weapons.',
    rationale:
      'Chains scale with enemy density; cap 4 extra jumps with k=0.22 ' +
      'grants the first jump at level 1.',
    curve: 'exponential-saturation',
    base: 0,
    cap: 4,
    k: 0.22,
    discrete: true,
    tier: 'planned',
  },
  critChance: {
    variable: 'critChance',
    label: 'Crit',
    description: 'Chance for a critical hit (0–1).',
    rationale:
      'Crit is a damage multiplier in disguise; a 50 % ceiling (k=0.12) ' +
      'constrains expected damage growth across the run.',
    curve: 'exponential-saturation',
    base: 0,
    cap: 0.5,
    k: 0.12,
    discrete: false,
    tier: 'planned',
  },
  splitCount: {
    variable: 'splitCount',
    label: 'Split',
    description: 'Extra fragments spawned on hit/expiry.',
    rationale:
      'Split fragments multiply bullets; cap 3 with k=0.2 keeps fragment ' +
      'counts (and per-frame cost) bounded.',
    curve: 'exponential-saturation',
    base: 0,
    cap: 3,
    k: 0.2,
    discrete: true,
    tier: 'planned',
  },
  knockback: {
    variable: 'knockback',
    label: 'Knockback',
    description: 'Pushes enemies back harder.',
    rationale:
      'Knockback is a control tool rather than a damage source; 3× is ' +
      'enough to push enemies clear, and k=0.18 gives a steady ramp.',
    curve: 'exponential-saturation',
    base: 1,
    cap: 3,
    k: 0.18,
    discrete: false,
    tier: 'planned',
  },
};

// ── Curve maths (shared) ────────────────────────────────────────────
//
// `curveValue` and `formatDelta` live in `src/utils/curve.ts` so weapons
// and power-ups share exactly one exponential-saturation implementation.
// They are re-exported above for existing importers of this module.

// ── Beat-grid quantisation ──────────────────────────────────────────

/**
 * Snaps an arbitrary shots-per-beat **subdivision** to the nearest valid
 * beat subdivision.
 *
 * Valid subdivisions keep fire on the shared beat grid (AC6,
 * AH-0MUAYB8EH005RJ8B):
 * - **Fast** weapons fire at an integer subdivision ≥ 1 (e.g. 2/beat,
 *   3/beat, 4/beat, 6/beat) — the interval is `beatPeriod / n`.
 * - **Slow** weapons fire once every integer number of beats, i.e. at a
 *   reciprocal subdivision `1/n` (1/beat, 1/2-beat, 1/3-beat, …).
 *
 * A desired subdivision of exactly `1` stays `1`. Ties round **up** to the
 * faster cadence (a fire-rate upgrade never slows a weapon down).
 *
 * @param desiredSubdivision - The un-quantised shots-per-beat value.
 * @returns The nearest valid on-grid subdivision.
 */
export function quantiseSubdivision(desiredSubdivision: number): number {
  if (!Number.isFinite(desiredSubdivision) || desiredSubdivision <= 0) {
    return 1;
  }
  if (desiredSubdivision >= 1) {
    return Math.max(1, Math.round(desiredSubdivision));
  }
  // Slower than the beat: snap to the nearest whole-beat multiple (1/n).
  return 1 / Math.max(1, Math.round(1 / desiredSubdivision));
}

/**
 * Quantises an arbitrary fire interval (ms) to the nearest interval that
 * lies on the shared beat grid for `bpm`.
 *
 * This is the fallback required by AC4: when a level-resolved fire rate
 * would be off-grid, the nearest valid subdivision is used instead. The
 * return value always satisfies `isOnBeatGrid`.
 *
 * @param desiredMs - The un-quantised desired interval in ms.
 * @param bpm - Tempo in beats per minute (default 80).
 * @returns The nearest on-grid interval in ms.
 */
export function quantiseFireRateMs(
  desiredMs: number,
  bpm: number = DEFAULT_BPM,
): number {
  const period = beatPeriodMs(bpm);
  if (!Number.isFinite(desiredMs) || desiredMs <= 0) {
    return period; // defensive fallback: one shot per beat
  }
  const subdivision = quantiseSubdivision(period / desiredMs);
  return beatSubdivisionMs(subdivision, bpm);
}

// ── Euclidean cadence ladder (AH-0MVYA291J000CK64) ──────────────────

/**
 * One tile of a **Euclidean fire rhythm**: `k` onsets spread as evenly as
 * possible over `n` steps of `stepMs`, phase-shifted by `rotation` steps.
 *
 * This is the data half of the epic's `patternFor(weaponId, level)`
 * (parent AH-0MVYA1JFK003RLAW). The pure Bjorklund generator that turns
 * `(k, n, rotation)` into onset ticks is `euclidPattern` in
 * `src/utils/euclid.ts` (with the `stepIndexAt` / `isOnset` /
 * `nextOnsetTick` / `nextOnsetDelayMs` lattice helpers); this module owns the
 * per-weapon **ladder** that selects the node.
 *
 * A **degenerate straight** pattern (`k === n`) is all-onsets — one shot per
 * step — so its interval is exactly `stepMs`. That is how a legacy
 * {@link quantiseSubdivision} cadence is represented (see
 * {@link straightEuclidean}), which keeps every shipped fire rate available
 * as an all-onsets subset of the ladder.
 *
 * `k`, `n` and `rotation` are whole numbers of steps; `stepMs` is the step
 * duration in milliseconds. Patterns carry no RNG or wall-clock input, so the
 * same `(weapon, level)` always resolves the same rhythm.
 *
 * **Level invariant:** a level changes onsets, never the step. `k`, `n` and
 * `rotation` are the only level levers — `stepMs` is the shared 16th-note
 * lattice step for every weapon at every level (scaled only by the live
 * tempo), so a weapon upgrade adds beats to the rhythm it already plays and
 * never speeds it up (AH-0MXHFKX2A007EH17).
 */
export interface EuclideanPattern {
  /** Onsets per tile (`1 <= k <= n`). */
  readonly k: number;
  /** Steps per tile (`n > 0`). */
  readonly n: number;
  /** Phase shift in steps (`0 <= rotation < n`). */
  readonly rotation: number;
  /** Duration of one step in milliseconds (`> 0`). */
  readonly stepMs: number;
}

/**
 * One authored rung of a weapon's Euclidean ladder **as stored in data**.
 *
 * Re-exported from {@link ../core/weaponLevelsSchema} (the pure schema module)
 * so the Vite config loader can validate writes without pulling this module's
 * `?raw` bundle imports.
 */
export type { WeaponLadderRung };

/**
 * One rung of a weapon's Euclidean upgrade ladder: the rhythm, the level at
 * which it becomes active, and its effective densities.
 */
export interface WeaponPatternLadderNode {
  /** First weapon level at which this rung is active. */
  readonly minLevel: number;
  /** The rhythm played from {@link minLevel} until the next rung. */
  readonly pattern: EuclideanPattern;
  /** Effective onsets per beat (80 BPM reference) for this rung. */
  readonly onsetsPerBeat: number;
  /** Effective onsets per minute for this rung. */
  readonly onsetsPerMinute: number;
}

/**
 * One step of the shared 16th-note lattice at the default tempo:
 * `beatPeriodMs(80) / 4 = 187.5 ms`. A bar is 16 such steps, and every
 * authored ladder rung tiles a whole number of these steps.
 *
 * At a non-default tempo the step scales with `beatPeriodMs(bpm)`; a rung's
 * `(k, n, rotation)` shape is tempo-independent, so the scheduler only has to
 * scale `stepMs` by the tempo ratio.
 */
export const SIXTEENTH_NOTE_STEP_MS = beatSubdivisionMs(
  SIXTEENTH_NOTE_SUBDIVISIONS,
);

/** Steps in one 4-beat bar of the 16th-note lattice (`4 beats x 4 steps`). */
const STEPS_PER_BAR = SIXTEENTH_NOTE_SUBDIVISIONS * 4;

/** Upper bound on the level scan used to derive ladder thresholds. */
const LADDER_LEVEL_SEARCH_LIMIT = 500;

/** Greatest common divisor, used to normalise a lattice pattern. */
function greatestCommonDivisor(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y > 0) {
    const remainder = x % y;
    x = y;
    y = remainder;
  }
  return x;
}

/**
 * Effective onsets per minute for a pattern: `k * 60_000 / (n * stepMs)`.
 * An invalid pattern resolves to `0` rather than `NaN`/`Infinity`.
 */
export function euclideanOnsetsPerMinute(pattern: EuclideanPattern): number {
  const { k, n, stepMs } = pattern;
  if (
    !Number.isFinite(k) ||
    !Number.isFinite(n) ||
    !Number.isFinite(stepMs) ||
    k <= 0 ||
    n <= 0 ||
    stepMs <= 0
  ) {
    return 0;
  }
  return (k * MS_PER_MINUTE) / (n * stepMs);
}

/**
 * Effective onsets per beat for a pattern at `bpm` (default
 * {@link DEFAULT_BPM}). A 16th-note rung `E(k, 16)` therefore reports `k / 4`
 * onsets per beat at 80 BPM.
 */
export function euclideanOnsetsPerBeat(
  pattern: EuclideanPattern,
  bpm: number = DEFAULT_BPM,
): number {
  const safeBpm = Number.isFinite(bpm) && bpm > 0 ? bpm : DEFAULT_BPM;
  return euclideanOnsetsPerMinute(pattern) / safeBpm;
}

/**
 * True when a tile's onsets are evenly spaced, i.e. `k` divides `n` so every
 * gap is `n / k` steps. Such a pattern is a **straight** (degenerate)
 * cadence that a legacy subdivision can also express exactly.
 */
export function isStraightEuclidean(pattern: EuclideanPattern): boolean {
  return (
    isPositiveWhole(pattern.k) &&
    isPositiveWhole(pattern.n) &&
    pattern.k <= pattern.n &&
    pattern.n % pattern.k === 0
  );
}

/**
 * Interval between adjacent onsets for a **straight** pattern, or `NaN` for
 * an irregular one (whose gaps intentionally differ).
 */
export function euclideanOnsetIntervalMs(pattern: EuclideanPattern): number {
  if (!isStraightEuclidean(pattern) || !(pattern.stepMs > 0)) {
    return Number.NaN;
  }
  return (pattern.n / pattern.k) * pattern.stepMs;
}

/**
 * Builds a pattern on the shared **16th-note lattice**: `k` onsets over `n`
 * steps of {@link SIXTEENTH_NOTE_STEP_MS}, phase-shifted by `rotation` steps.
 * A `n = 16` tile spans one bar; `n = 8` halves the bar so the tile repeats
 * twice per bar (the documented bar-halving shape morph).
 */
export function latticeEuclidean(
  k: number,
  n: number,
  rotation = 0,
): EuclideanPattern {
  return { k, n, rotation, stepMs: SIXTEENTH_NOTE_STEP_MS };
}

/**
 * Builds the **degenerate straight** all-onsets pattern for an on-grid
 * subdivision: `E(n, n)` at a step of `beatPeriodMs(bpm) / subdivision`.
 *
 * For every subdivision this reproduces today's beat-grid cadence exactly
 * (e.g. subdivision `2` → an onset every 375 ms at 80 BPM; subdivision
 * `0.5` → one onset every 1 500 ms), so legacy fire rates remain the
 * all-onsets subset of the ladder. Slow (< 1) subdivisions use a single-step
 * tile whose step is the whole-beat multiple.
 *
 * @param subdivision - Desired shots per beat (any positive number; it is
 *   snapped with {@link quantiseSubdivision} first).
 * @param bpm - Tempo in beats per minute (default 80).
 */
export function straightEuclidean(
  subdivision: number,
  bpm: number = DEFAULT_BPM,
): EuclideanPattern {
  const quantised = quantiseSubdivision(subdivision);
  const steps = quantised >= 1 ? Math.max(1, Math.round(quantised)) : 1;
  return {
    k: steps,
    n: steps,
    rotation: 0,
    stepMs: beatPeriodMs(bpm) / quantised,
  };
}

/**
 * Quantises an arbitrary **desired onsets-per-beat** rate to a Euclidean
 * pattern, mapping the shipped `fireRate` multiplier curve onto the ladder.
 *
 * - A desired rate that is already an on-grid subdivision (including the
 *   slow whole-beat reciprocals) resolves to the degenerate all-onsets form
 *   {@link straightEuclidean}, so it is cadence-identical to today's
 *   `quantiseSubdivision` (legacy parity).
 * - A rate faster than the 16th-note lattice can carry (`> 4` onsets/beat)
 *   also falls back to the nearest legacy subdivision, because v1 patterns
 *   stay on 16th-note steps.
 * - Any other rate snaps to the nearest density representable by one bar of
 *   16 steps (`k = round(desired * 4)`, normalised to lowest terms), e.g.
 *   `2.25` → `E(9, 16)` and `1.5` → `E(3, 8)`.
 *
 * The result is pure and monotonic in `desiredOnsetsPerBeat` (ties round
 * **up**), so a rising fire-rate curve can never produce a slower rhythm.
 *
 * @param desiredOnsetsPerBeat - Desired onsets per beat (e.g. the base
 *   rhythm density times the level's `fireRate` multiplier).
 * @param bpm - Tempo in beats per minute (default 80).
 */
export function quantiseEuclidean(
  desiredOnsetsPerBeat: number,
  bpm: number = DEFAULT_BPM,
): EuclideanPattern {
  const safe =
    Number.isFinite(desiredOnsetsPerBeat) && desiredOnsetsPerBeat > 0
      ? desiredOnsetsPerBeat
      : 1;
  const legacySubdivision = quantiseSubdivision(safe);
  if (Math.abs(safe - legacySubdivision) <= DENSITY_EPSILON) {
    return straightEuclidean(legacySubdivision, bpm);
  }
  if (safe > SIXTEENTH_NOTE_SUBDIVISIONS) {
    return straightEuclidean(legacySubdivision, bpm);
  }
  const onsetsPerBar = safe * SIXTEENTH_NOTE_SUBDIVISIONS;
  const onsets = Math.min(
    STEPS_PER_BAR,
    Math.max(1, Math.round(onsetsPerBar)),
  );
  const divisor = greatestCommonDivisor(onsets, STEPS_PER_BAR);
  return {
    k: onsets / divisor,
    n: STEPS_PER_BAR / divisor,
    rotation: 0,
    stepMs: beatSubdivisionMs(SIXTEENTH_NOTE_SUBDIVISIONS, bpm),
  };
}

/**
 * The authored per-weapon ladder rungs, **before** the curve-derived level
 * thresholds are attached.
 *
 * This is the **code fallback**: the runtime ladders come from
 * `src/data/weapon-levels.json` (see {@link WEAPON_EUCLIDEAN_LADDER_SPECS}),
 * and this literal is used only for a weapon whose JSON entry is missing or
 * malformed — so a typo in the data file can never stop the game from booting.
 *
 * Densities are non-decreasing in authored order; a repeated density is a
 * deliberate shape (bar-halving) or phase (rotation) morph that keeps the
 * density identical.
 *
 * Level 0 is the weapon's shipped cadence density: since the level-0 output
 * trim reached the live ladder (AH-0MW23FEDK006BRHK) it equals the trimmed
 * nominal `subdivisions` in `src/data/weapons.csv` for every weapon whose
 * cadence was re-timed (`spread`/`dual`/`ricochet`/`options` 2/16,
 * `rear_guard` 4/16, `cluster`/`broadside` 1/16, `arc` 4/16, `shard_swarm`
 * 2/16, `heavy_slug` 1/16). Four weapons deliberately keep a level-0 rung
 * that differs from the nominal and are the documented nominal-vs-live
 * divergences: `cannon` 9/16, `rapid` 13/16, `wave_laser` 4/16 and `railgun`
 * 2/16. `wave_laser` was retuned upward for the long-category mid rhythm
 * register (F5, parent AH-0MXEIDMD40018VSV): its level 0 sits at 1 onset/beat
 * and climbs to `E(6,16)`, inside both the level-0 output-trim and level-cap
 * ceilings.
 *
 * Every rung of a re-timed weapon is scaled with its level 0, so the
 * curve-derived `minLevel` thresholds and the producer-approved strength
 * ceilings (`level1GrowthMultiple` 2.5x, `levelCapShareOfPreChange` 50 %)
 * are unchanged; only the absolute density moved.
 */
export const CODE_WEAPON_EUCLIDEAN_LADDER_SPECS: Record<
  WeaponId,
  readonly EuclideanPattern[]
> = {
  // 2.25 onsets/beat rising to the 16th-lattice ceiling of 4.
  cannon: [
    latticeEuclidean(9, 16),
    latticeEuclidean(10, 16),
    latticeEuclidean(13, 16),
    latticeEuclidean(16, 16),
    latticeEuclidean(8, 8), // bar-halving shape morph at equal density
  ],
  // 0.5 onsets/beat (the trimmed nominal) rising to 1 onset/beat.
  spread: [
    latticeEuclidean(2, 16),
    latticeEuclidean(3, 16),
    latticeEuclidean(4, 16),
  ],
  // Phase morph first: the same E(2, 16) density rotated by two steps.
  dual: [
    latticeEuclidean(2, 16),
    latticeEuclidean(2, 16, 2),
    latticeEuclidean(3, 16),
    latticeEuclidean(4, 16),
  ],
  rapid: [
    latticeEuclidean(13, 16),
    latticeEuclidean(14, 16),
    latticeEuclidean(15, 16),
    latticeEuclidean(16, 16),
    latticeEuclidean(8, 8),
  ],
  // Long-category mid rhythm (F5): 1 onset/beat at level 0 (the horizon of
  // the 50 % level-0 output-trim share) rising to E(6,16) = 1.5 onsets/beat
  // (50 % of the frozen level-cap ceiling). The beam has no projectile lever,
  // so its cadence is its only output axis.
  wave_laser: [
    latticeEuclidean(4, 16),
    latticeEuclidean(5, 16),
    latticeEuclidean(6, 16),
  ],
  // Phase morph at equal density, then a faster irregular tile.
  ricochet: [
    latticeEuclidean(2, 16),
    latticeEuclidean(2, 16, 1),
    latticeEuclidean(3, 16),
    latticeEuclidean(4, 16),
  ],
  // 0.25 onsets/beat: one shot every four beats, doubled at level 15.
  cluster: [latticeEuclidean(1, 16), latticeEuclidean(2, 16)],
  options: [
    latticeEuclidean(2, 16),
    latticeEuclidean(3, 16),
    latticeEuclidean(4, 16),
  ],
  nova: [latticeEuclidean(1, 16), latticeEuclidean(2, 16)],
  mortar: [
    latticeEuclidean(2, 16),
    latticeEuclidean(3, 16),
    latticeEuclidean(4, 16),
    latticeEuclidean(5, 16),
  ],
  // The <= 60 % level-0 budget forces the arc off the E(9, 16) superposition
  // onto a straight one-shot-per-beat rung; the phase morph is retained.
  arc: [
    latticeEuclidean(4, 16, 4),
    latticeEuclidean(4, 16, 6), // phase morph at equal density
    latticeEuclidean(5, 16, 6),
    latticeEuclidean(6, 16, 6),
    latticeEuclidean(8, 16),
    latticeEuclidean(4, 8), // bar-halving shape morph at equal density
  ],
  // Low, spaced onsets matching the trimmed nominal 0.25/beat (once every four
  // beats): one onset per bar, doubling at the top of the ladder.
  quake: [latticeEuclidean(1, 16), latticeEuclidean(2, 16)],
  // Depth Charge (F4): the same low, spaced area ladder — one onset per bar,
  // doubling at the top of the ladder.
  depth_charge: [latticeEuclidean(1, 16), latticeEuclidean(2, 16)],
  rear_guard: [
    latticeEuclidean(4, 16),
    latticeEuclidean(5, 16),
    latticeEuclidean(6, 16),
    latticeEuclidean(7, 16),
    latticeEuclidean(8, 16),
    latticeEuclidean(4, 8), // bar-halving shape morph at equal density
  ],
  broadside: [latticeEuclidean(1, 16), latticeEuclidean(2, 16)],
  // The 0.5 onsets/beat level-0 superposition rung is inside the level-0
  // budget (40 % of baseline, 0.33x the cannon), but its old saturated rung
  // E(5,16) breached the <= 50 % level-cap ceiling once the cadence is
  // measured live (55.6 % of the pre-change cap), so the top of the ladder is
  // trimmed to E(3,16) (AH-0MW23FEDK006BRHK).
  railgun: [latticeEuclidean(2, 16), latticeEuclidean(3, 16)],
  // The five-shard fan keeps its payload; the cadence trim takes 10/16 to 2/16.
  shard_swarm: [
    latticeEuclidean(2, 16),
    latticeEuclidean(3, 16),
    latticeEuclidean(4, 16),
    latticeEuclidean(2, 8), // bar-halving shape morph at equal density
  ],
  heavy_slug: [latticeEuclidean(1, 16), latticeEuclidean(2, 16)],
};

// ── Runtime ladder specs: JSON source of truth + code fallback ──────

/**
 * The result of parsing the bundled `src/data/weapon-levels.json` blob.
 *
 * Re-exported from {@link ../core/weaponLevelsSchema} (the pure schema module)
 * so the Vite config loader can validate writes without pulling this module's
 * `?raw` bundle imports.
 */
export type { WeaponLadderParseResult };

/** The parser as well, re-exported for existing callers of this module. */
export { parseWeaponLevels };

/** What the module-load JSON parse resolved from data, and what fell back. */
export interface WeaponLevelsLoadReport {
  /** Ids whose ladder came from `src/data/weapon-levels.json`. */
  resolvedFromJson: readonly WeaponId[];
  /** Ids whose JSON entry was missing/invalid, resolved from the code ladder. */
  resolvedFromFallback: readonly WeaponId[];
  /** Flat parse diagnostics (empty for the committed file). */
  errors: readonly string[];
}

/**
 * The current authored JSON text. Seeded from the bundled file and replaced by
 * the dev reload seam after a Save so the runtime ladders follow the file.
 */
let currentWeaponLevelsJson = bundledWeaponLevelsJson;

/** Parsed view of the current `weapon-levels.json`. */
let WEAPON_LEVELS_JSON_DATA = parseWeaponLevels(
  currentWeaponLevelsJson,
  WEAPON_IDS,
);

/** Builds the load report from a parse result (report order = `WEAPON_IDS`). */
function buildWeaponLevelsLoadReport(
  data: WeaponLadderParseResult,
): WeaponLevelsLoadReport {
  return {
    resolvedFromJson: WEAPON_IDS.filter(
      (weaponId) => data.ladders[weaponId] !== undefined,
    ),
    resolvedFromFallback: WEAPON_IDS.filter(
      (weaponId) => data.ladders[weaponId] === undefined,
    ),
    errors: [...data.errors],
  };
}

/**
 * The result of loading the data-driven ladders.
 *
 * Exposed so the dev boot self-check can surface a typo that silently fell
 * back to code, and so tests can prove the JSON — not the TypeScript
 * literal — built the runtime ladders. Reassigned by the dev reload seam.
 */
export let WEAPON_LEVELS_LOAD_REPORT: WeaponLevelsLoadReport =
  buildWeaponLevelsLoadReport(WEAPON_LEVELS_JSON_DATA);

/**
 * Injects the shared 16th-note step into authored rungs, producing the full
 * {@link EuclideanPattern}s the ladder builder consumes.
 */
function injectLatticeStep(
  rungs: readonly WeaponLadderRung[],
): readonly EuclideanPattern[] {
  return rungs.map(({ k, n, rotation }) => latticeEuclidean(k, n, rotation));
}

/**
 * The effective authored per-weapon ladder rungs: `src/data/weapon-levels.json`
 * per weapon, falling back to {@link CODE_WEAPON_EUCLIDEAN_LADDER_SPECS} for
 * that weapon only when its data entry is missing or malformed.
 *
 * This is the **single authored source of the live fire cadence**; editing a
 * rung here (or in the JSON it loads) changes `resolveWeaponPattern` output
 * with no TypeScript edit. Reassigned in place by the dev reload seam.
 */
function buildWeaponLevelsLadderSpecs(
  data: WeaponLadderParseResult,
): Record<WeaponId, readonly EuclideanPattern[]> {
  return Object.fromEntries(
    WEAPON_IDS.map((weaponId) => {
      const dataRungs = data.ladders[weaponId];
      return [
        weaponId,
        dataRungs === undefined
          ? CODE_WEAPON_EUCLIDEAN_LADDER_SPECS[weaponId]
          : injectLatticeStep(dataRungs),
      ] as const;
    }),
  ) as Record<WeaponId, readonly EuclideanPattern[]>;
}

export let WEAPON_EUCLIDEAN_LADDER_SPECS: Record<
  WeaponId,
  readonly EuclideanPattern[]
> = buildWeaponLevelsLadderSpecs(WEAPON_LEVELS_JSON_DATA);

/**
 * Formats the ladder-load self-check as one actionable message, or `null`
 * when the JSON resolved every weapon with no diagnostics.
 *
 * Kept pure so the dev-only boot warning
 * (`utils/weaponDataDiagnostics.ts`) and its tests share the exact wording a
 * developer sees.
 */
export function formatWeaponLevelsLoadWarning(
  report: WeaponLevelsLoadReport,
): string | null {
  if (
    report.resolvedFromFallback.length === 0 &&
    report.errors.length === 0
  ) {
    return null;
  }
  const lines = [
    'Weapon Euclidean ladder load self-check: the runtime fire cadence did ' +
      'not resolve cleanly from src/data/weapon-levels.json.',
  ];
  if (report.resolvedFromFallback.length > 0) {
    lines.push(
      `Resolved from the code fallback instead of JSON: ${report.resolvedFromFallback.join(', ')}.`,
    );
  }
  if (report.errors.length > 0) {
    lines.push(
      'JSON diagnostics:',
      ...report.errors.map((error) => `  ${error}`),
    );
  }
  return lines.join('\n');
}

/**
 * The onsets-per-beat a weapon's `fireRate` curve **desires** at `level`:
 * the level-0 rhythm density multiplied by the shared exponential-saturation
 * `fireRate` multiplier (base 1×, cap 2.2×, k = 0.12).
 *
 * Level 0 always returns the authored base density, so the curve maps
 * directly onto the ladder without a second tuning table. Invalid levels are
 * clamped to a non-negative whole number.
 *
 * @throws Error when `weaponId` is not in the catalogue.
 */
export function weaponPatternDesiredOnsetsPerBeat(
  weaponId: WeaponId,
  level: number,
): number {
  getWeaponById(weaponId);
  const safeLevel = Number.isFinite(level) ? Math.max(0, Math.floor(level)) : 0;
  const base = euclideanOnsetsPerBeat(
    WEAPON_EUCLIDEAN_LADDER_SPECS[weaponId][0],
  );
  return base * curveValue(WEAPON_UPGRADE_SPECS.fireRate, safeLevel);
}

/** First level whose desired density reaches `density`, or `Infinity`. */
function firstLevelReaching(
  weaponId: WeaponId,
  density: number,
): number {
  for (let level = 0; level <= LADDER_LEVEL_SEARCH_LIMIT; level++) {
    if (
      weaponPatternDesiredOnsetsPerBeat(weaponId, level) >=
      density - DENSITY_EPSILON
    ) {
      return level;
    }
  }
  return Number.POSITIVE_INFINITY;
}

/**
 * Attaches curve-derived level thresholds to an authored ladder.
 *
 * A rung becomes active at the first level the `fireRate` curve's desired
 * density supports it, and never earlier than one level after the previous
 * rung — so equal-density shape and phase morphs are still displayed as
 * distinct upgrade steps. Rungs at or above the curve's 2.2× asymptote are
 * omitted because the exponential curve only approaches that density, never
 * reaches it.
 */
function buildWeaponPatternLadder(
  weaponId: WeaponId,
): readonly WeaponPatternLadderNode[] {
  const spec = WEAPON_EUCLIDEAN_LADDER_SPECS[weaponId];
  const baseDensity = euclideanOnsetsPerBeat(spec[0]);
  const densityCeiling = baseDensity * WEAPON_UPGRADE_SPECS.fireRate.cap;
  const nodes: WeaponPatternLadderNode[] = [];
  let previousMinLevel = -1;
  let previousDensity = Number.NEGATIVE_INFINITY;
  for (const pattern of spec) {
    if (
      !isPositiveWhole(pattern.k) ||
      !isPositiveWhole(pattern.n) ||
      pattern.k > pattern.n
    ) {
      throw new Error(
        `Invalid Euclidean ladder pattern for ${weaponId}: k=${pattern.k}, n=${pattern.n}`,
      );
    }
    if (
      !Number.isInteger(pattern.rotation) ||
      pattern.rotation < 0 ||
      pattern.rotation >= pattern.n
    ) {
      throw new Error(
        `Invalid Euclidean ladder rotation for ${weaponId}: ${pattern.rotation} (n=${pattern.n})`,
      );
    }
    if (!(pattern.stepMs > 0) || !Number.isFinite(pattern.stepMs)) {
      throw new Error(
        `Invalid Euclidean ladder step for ${weaponId}: ${pattern.stepMs}`,
      );
    }
    const density = euclideanOnsetsPerBeat(pattern);
    if (density + DENSITY_EPSILON < previousDensity) {
      throw new Error(
        `Euclidean ladder density decreases for ${weaponId}: ${density} < ${previousDensity}`,
      );
    }
    previousDensity = density;
    if (density >= densityCeiling - DENSITY_EPSILON) {
      continue; // at/above the fire-rate asymptote: unreachable in v1
    }
    const reached = firstLevelReaching(weaponId, density);
    if (!Number.isFinite(reached)) continue;
    const minLevel = Math.max(reached, previousMinLevel + 1);
    previousMinLevel = minLevel;
    nodes.push(
      Object.freeze({
        minLevel,
        pattern: Object.freeze({ ...pattern }),
        onsetsPerBeat: density,
        onsetsPerMinute: euclideanOnsetsPerMinute(pattern),
      }),
    );
  }
  return Object.freeze(nodes);
}

/**
 * Builds the resolved per-weapon Euclidean upgrade ladders from the current
 * {@link WEAPON_EUCLIDEAN_LADDER_SPECS}.
 */
function buildWeaponLevelsLadders(): Readonly<
  Record<WeaponId, readonly WeaponPatternLadderNode[]>
> {
  return Object.freeze(
    Object.fromEntries(
      (Object.keys(WEAPON_EUCLIDEAN_LADDER_SPECS) as WeaponId[]).map(
        (weaponId) => [weaponId, buildWeaponPatternLadder(weaponId)] as const,
      ),
    ) as Record<WeaponId, readonly WeaponPatternLadderNode[]>,
  );
}

/**
 * The resolved per-weapon Euclidean upgrade ladders: every catalogue weapon
 * maps to its rungs in increasing level order, each carrying the pattern, its
 * activation level and its effective densities.
 *
 * The values are documented in the machine-verifiable ledger in
 * [`docs/BALANCING.md`](../../docs/BALANCING.md) and pinned by
 * `src/utils/weaponLevels.test.ts`. Reassigned in place by the dev reload
 * seam so a designer's Save takes effect without a restart.
 */
export let WEAPON_EUCLIDEAN_LADDERS: Readonly<
  Record<WeaponId, readonly WeaponPatternLadderNode[]>
> = buildWeaponLevelsLadders();

// ── Dev reload seam (AH-0MW0WLZ9600693R9) ──────────────────────────

/**
 * Rebuilds every runtime ladder value from `raw` (the file text). Never
 * throws: a malformed blob falls back per weapon exactly like module load.
 * Reassigns the module-level live bindings, so existing importers observe the
 * new ladders on their next read.
 */
function rebuildWeaponLevels(raw: string): WeaponLevelsLoadReport {
  currentWeaponLevelsJson = raw;
  WEAPON_LEVELS_JSON_DATA = parseWeaponLevels(raw, WEAPON_IDS);
  WEAPON_LEVELS_LOAD_REPORT = buildWeaponLevelsLoadReport(
    WEAPON_LEVELS_JSON_DATA,
  );
  WEAPON_EUCLIDEAN_LADDER_SPECS = buildWeaponLevelsLadderSpecs(
    WEAPON_LEVELS_JSON_DATA,
  );
  WEAPON_EUCLIDEAN_LADDERS = buildWeaponLevelsLadders();
  return WEAPON_LEVELS_LOAD_REPORT;
}

/**
 * Dev re-read seam: replaces the runtime ladders with freshly read
 * `weapon-levels.json` text. Called by `weaponLevelsStore` after a successful
 * Save so the running scene plays the saved rhythm without a restart.
 */
export function reloadWeaponLevels(raw: string): WeaponLevelsLoadReport {
  return rebuildWeaponLevels(raw);
}

/**
 * Applies a per-weapon rung override to the current record and rebuilds the
 * runtime ladders in memory (no I/O). Used by the store's test-mode commit and
 * as the fallback when a dev re-read fails after a successful write.
 */
export function overrideWeaponLevelRungs(
  weaponId: WeaponId,
  rungs: readonly WeaponLadderRung[],
): WeaponLevelsLoadReport {
  let record: Record<string, unknown>;
  try {
    record = JSON.parse(currentWeaponLevelsJson) as Record<string, unknown>;
  } catch {
    record = {};
  }
  record[weaponId] = rungs.map(({ k, n, rotation }) => ({ k, n, rotation }));
  return rebuildWeaponLevels(`${JSON.stringify(record, null, 2)}\n`);
}

/** Restores the runtime ladders to the bundled committed baseline. */
export function resetWeaponLevelsToBundled(): WeaponLevelsLoadReport {
  return rebuildWeaponLevels(bundledWeaponLevelsJson);
}

/**
 * Resolves the Euclidean rhythm a weapon plays at `level` — the epic's
 * `patternFor(weaponId, level)`.
 *
 * The result is the last ladder rung whose `minLevel` is at or below the
 * (clamped, whole-number) level. It is a pure function of `(weaponId, level)`:
 * no RNG, no wall-clock reads, and the same inputs always return a fresh but
 * equal `{ k, n, rotation, stepMs }`.
 *
 * Onsets per minute are **monotonic non-decreasing** in level for every
 * weapon because rung densities never decrease and thresholds are derived
 * from the monotonic `fireRate` curve.
 *
 * **Level invariant:** a level changes onsets, never the step. Every resolved
 * pattern carries the shared 16th-note lattice step
 * ({@link SIXTEENTH_NOTE_STEP_MS}, 187.5 ms at 80 BPM) whatever the weapon and
 * whatever the level, so no level can make a weapon fire on a shorter
 * interval; only the onset pattern changes
 * (`src/utils/weaponLevels.test.ts` sweeps the whole catalogue and level range,
 * and the authored-data parsers reject a `stepMs` override).
 *
 * @param weaponId - The weapon to resolve (must be in the catalogue).
 * @param level - The weapon's level (0 = un-upgraded; negative/fractional
 *   values are clamped to a non-negative whole number).
 * @throws Error when `weaponId` is not in the catalogue.
 */
export function resolveWeaponPattern(
  weaponId: WeaponId,
  level: number,
): EuclideanPattern {
  getWeaponById(weaponId);
  const safeLevel = Number.isFinite(level) ? Math.max(0, Math.floor(level)) : 0;
  const ladder = WEAPON_EUCLIDEAN_LADDERS[weaponId];
  let resolved = ladder[0].pattern;
  for (const node of ladder) {
    if (node.minLevel > safeLevel) break;
    resolved = node.pattern;
  }
  return { ...resolved };
}

// ── Resolved stats ──────────────────────────────────────────────────

/**
 * The resolved per-variable values for a weapon at a given level. Field
 * names match {@link WeaponUpgradeVariable}; `fireRateMs` is the derived
 * fire interval (the base interval divided by the `fireRate` multiplier).
 *
 * The value of every field is monotonic non-decreasing in level and never
 * exceeds the corresponding spec cap.
 */
export interface WeaponLevelStats {
  /** The weapon this snapshot describes. */
  weaponId: WeaponId;
  /** The (clamped, whole-number) level the snapshot was resolved at. */
  level: number;
  /** Shots-per-second multiplier (>= 1). */
  fireRate: number;
  /** Extra projectiles per shot. */
  projectileCount: number;
  /** Extra fan half-angle, degrees. */
  spreadAngle: number;
  /** Bullet radius multiplier. */
  bulletSize: number;
  /** Bullet speed multiplier. */
  bulletSpeed: number;
  /** Bullet lifetime (range) multiplier. */
  bulletLifetime: number;
  /** Damage multiplier. */
  damage: number;
  /** Total hit points a beam may deal (damage budget). */
  maxHitPoints: number;
  /** Extra bounces. */
  bounce: number;
  /** Homing strength (0–1). */
  homing: number;
  /** Area-of-effect radius multiplier. */
  aoeRadius: number;
  /** Status-effect chance (0–1). */
  statusChance: number;
  /** Extra chain jumps. */
  chainCount: number;
  /** Critical-hit chance (0–1). */
  critChance: number;
  /** Extra splits. */
  splitCount: number;
  /** Knockback force multiplier. */
  knockback: number;
  /**
   * Derived fire interval (ms): the weapon's base `fireRateMs` divided by
   * {@link WeaponLevelStats.fireRate}, then **quantised to the nearest
   * valid beat subdivision** so the rate always satisfies `isOnBeatGrid`
   * (AC6, AH-0MUAYB8EH005RJ8B). At level 0 this equals the weapon's base
   * interval exactly.
   */
  fireRateMs: number;
  /**
   * The on-grid subdivision backing {@link WeaponLevelStats.fireRateMs}:
   * `beatPeriodMs(80) / fireRateMs`. An integer for fast weapons, a
   * reciprocal `1/n` for whole-beat weapons.
   */
  beatSubdivision: number;
}

// ── Resolver ────────────────────────────────────────────────────────

/**
 * Resolves every upgrade variable for `weaponId` at `level`.
 *
 * The level is clamped to a non-negative whole number (levels are
 * unbounded above). The returned snapshot is pure and deterministic:
 * the same `(weaponId, level)` always yields the same stats.
 *
 * @param weaponId - The weapon to resolve (must be in the catalogue).
 * @param level - The weapon's level (0 = un-upgraded).
 * @returns The resolved per-variable stats.
 * @throws Error when `weaponId` is not in the catalogue.
 */
export function resolveWeaponAtLevel(
  weaponId: WeaponId,
  level: number,
): WeaponLevelStats {
  const definition = getWeaponById(weaponId);
  const safeLevel = Number.isFinite(level) ? Math.max(0, Math.floor(level)) : 0;

  const values = {} as Record<WeaponUpgradeVariable, number>;
  for (const variable of UPGRADE_VARIABLES) {
    values[variable] = curveValue(WEAPON_UPGRADE_SPECS[variable], safeLevel);
  }

  // Fire-rate levels are quantised to the nearest valid beat subdivision so
  // every shot stays on the shared grid (AH-0MUAYB8EH005RJ8B).
  const fireRateMs = quantiseFireRateMs(definition.fireRateMs / values.fireRate);

  return {
    weaponId,
    level: safeLevel,
    ...values,
    fireRateMs,
    beatSubdivision: beatPeriodMs() / fireRateMs,
  };
}

/**
 * Expands a weapon's shot pattern for extra projectiles (the
 * `projectileCount` upgrade) and a wider fan (the `spreadAngle` upgrade).
 *
 * A weapon with no extra projectiles keeps its base pattern exactly. When
 * extra projectiles are present, the bullets are re-distributed as an even
 * angular fan across the base pattern's span plus `spreadAngle` on each side
 * (a single bullet stays on the weapon's base heading).
 *
 * Pure and deterministic so the game and every gym expand identically.
 */
export function expandWeaponPattern(
  base: WeaponDefinition,
  stats: WeaponLevelStats,
): { offsets: number[] } {
  const extra = Math.max(0, Math.round(stats.projectileCount));
  if (extra === 0) {
    return { offsets: [...base.offsets] };
  }
  const total = base.offsets.length + extra;
  const baseMax = base.offsets.reduce((max, o) => Math.max(max, Math.abs(o)), 0);
  const halfSpan = baseMax + (stats.spreadAngle * Math.PI) / 180;
  if (total <= 1) {
    return { offsets: [base.offsets[0] ?? 0] };
  }
  return {
    offsets: Array.from(
      { length: total },
      (_, i) => -halfSpan + (2 * halfSpan * i) / (total - 1),
    ),
  };
}

/**
 * Resolves a weapon at `level` to a **level-resolved `WeaponDefinition`** —
 * the single conversion used by the player and every gym (parent
 * AH-0MUPMPCB2009J54J, parity).
 *
 * At level 0 the base catalogue definition is returned unchanged (AC8). At
 * level ≥ 1 the scalar and pattern upgrade variables are applied to a fresh
 * copy:
 * - `fireRateMs` — quantised to the beat grid,
 * - `offsets` — expanded by `projectileCount`/`spreadAngle`,
 * - `bulletLifetime` — range multiplier,
 * - `levelBulletSize` — bullet-radius upgrade multiplier,
 * - `maxHitPoints` — the base damage budget grown by the level's
 *   `maxHitPoints` upgrade (weapons with a base `maxHitPoints` only, e.g. the
 *   railgun; AH-0MV1BIUSJ0090W92),
 * - `hitscan.length` — the beam's ray extent grown by the level's
 *   `bulletLifetime` (range) upgrade (hitscan weapons only, i.e. the wave
 *   laser, which never gains a damage budget and never widens into a fan —
 *   AH-0MVREBUJ5004HDRQ),
 * - `hitscan.aimBias` — the beam's **accuracy** grown by the level's `homing`
 *   curve: `base + (1 − base) × homing(level)` (0.5 at level 0, ~0.95 at the
 *   top of the ladder; hitscan weapons only, AH-0MW10J31B0053E56),
 * - `bounce` — the base wall-bounce budget grown by the level's `bounce`
 *   upgrade and clamped to its spec cap (weapons with a base `bounce` only,
 *   e.g. the ricochet; AH-0MV1BIV5L005NJAI),
 * - `splits` — the base split warhead count grown by the level's `splitCount`
 *   upgrade and clamped to its spec cap so the **total** warhead count
 *   (base + extras) never exceeds the finite spec cap of 3 (weapons with a
 *   base `splits` only, e.g. the cluster missile; AH-0MV1BIVIJ007KYXU); the
 *   shared `splitProjectile` seam fans the resolved count evenly around the
 *   full 360° circle with a constant +90° phase offset from the heading,
 * - `orbit.pods` — the base pod count grown by the level's `projectileCount`
 *   upgrade and clamped to `OPTIONS_MAX_PODS` (weapons with a base `orbit`
 *   only, e.g. the Gradius Options escort; AH-0MV1BIVVK0043TEM),
 * - `aoe.radius` — area multiplier for AOE weapons.
 *
 * `bulletColor`, `bulletShape` and `sideOffsets` are carried through from the
 * base definition (an expanded pattern is an angular fan, so the base
 * side-by-side offsets are dropped when projectiles are added).
 *
 * @param weaponId - The weapon to resolve (must be in the catalogue).
 * @param level - The weapon's level (0 = un-upgraded).
 */
export function resolveWeaponDefinition(
  weaponId: WeaponId,
  level: number,
): WeaponDefinition {
  const base = getWeaponById(weaponId);
  const safeLevel = Number.isFinite(level) ? Math.max(0, Math.floor(level)) : 0;
  if (safeLevel <= 0) {
    return base;
  }
  const stats = resolveWeaponAtLevel(weaponId, safeLevel);
  const leveled: WeaponDefinition = {
    ...base,
    fireRateMs: stats.fireRateMs,
    // Orbit weapons (the Gradius Options escort) fire from their pods, not
    // from an angular `offsets` fan, so the pattern is never expanded by
    // `projectileCount` (the level variable grows the pod count instead).
    // Hitscan weapons (the wave laser) always fire exactly **one** beam, so
    // their pattern is never expanded either (AC1: one beam per shot, no fan
    // and no pair at any level; AH-0MVREBUJ5004HDRQ).
    offsets:
      base.orbit || base.hitscan
        ? [...base.offsets]
        : expandWeaponPattern(base, stats).offsets,
    bulletLifetime: base.bulletLifetime * stats.bulletLifetime,
    levelBulletSize: stats.bulletSize,
  };
  // Damage-budget weapons (the railgun) opt in with a base budget.
  // Their effective budget is the base value plus the level-resolved
  // `maxHitPoints` upgrade with **no clamp**: growth is governed only by the
  // shared exponential-saturation curve, so the budget saturates near its
  // asymptote (~base + 5) instead of flattening at a hard cap
  // (AH-0MV1BIUSJ0090W92, AH-0MV97RISJ002WR2S). Weapons without a base
  // budget never gain one — the wave laser's hitscan beam is fixed at 1
  // damage and stops at the first intercept at every level
  // (AH-0MVREBUJ5004HDRQ).
  if (base.maxHitPoints !== undefined) {
    leveled.maxHitPoints = base.maxHitPoints + stats.maxHitPoints;
  }
  // Hitscan weapons opt in with a base ray descriptor. The ray's extent grows
  // with the level-resolved `bulletLifetime` (range) upgrade — a longer beam
  // still deals exactly 1 damage and stops at the first intercept — while the
  // visible duration stays the fixed 0.3 s column (AC4). The ray's **accuracy**
  // (`aimBias`) grows with the level-resolved `homing` curve: the base bias is
  // blended toward certainty, so a chaotic level-0 shot becomes an increasingly
  // aimed one at higher levels (0.5 → ~0.95; AH-0MW10J31B0053E56). Weapons
  // without a `hitscan` descriptor never gain one.
  if (base.hitscan) {
    const baseBias = base.hitscan.aimBias;
    leveled.hitscan = {
      ...base.hitscan,
      length: base.hitscan.length * stats.bulletLifetime,
      aimBias: Math.min(1, Math.max(0, baseBias + (1 - baseBias) * stats.homing)),
    };
  }
  // Ricochet-style weapons opt in with a base wall-bounce budget. Their
  // effective budget grows with the level-resolved `bounce` upgrade, clamped
  // to the variable's finite spec cap so it stays bounded (AH-0MV1BIV5L005NJAI).
  // Weapons without a base budget never gain one (they keep wrapping).
  if (base.bounce !== undefined) {
    leveled.bounce = Math.min(
      WEAPON_UPGRADE_SPECS.bounce.cap,
      base.bounce + stats.bounce,
    );
  }
  // Split weapons (the Missile Command cluster missile) opt in with a base
  // warhead count. Their effective count grows with the level-resolved
  // `splitCount` upgrade, clamped to that variable's finite spec cap so the
  // radial spray (and per-frame cost) stays bounded — the cap bounds the
  // *total* warhead count (base 2 + up to 1 extra = max 3), and the shared
  // `splitProjectile` seam fans that count evenly around the heading with a
  // constant +90° phase offset (AH-0MV1BIVIJ007KYXU). Weapons without a base
  // count never split.
  if (base.splits !== undefined) {
    leveled.splits = Math.min(
      WEAPON_UPGRADE_SPECS.splitCount.cap,
      base.splits + stats.splitCount,
    );
  }
  // Orbit weapons (the Gradius Options escort) grow their pod count with the
  // level-resolved `projectileCount` upgrade, clamped to the legibility cap so
  // the escort cannot fill the arena (AH-0MV1BIVVK0043TEM). Weapons without a
  // base orbit descriptor never gain pods.
  if (base.orbit) {
    leveled.orbit = {
      ...base.orbit,
      pods: resolveOptionsPodCount(base.orbit.pods, stats.projectileCount),
    };
  }
  // An expanded pattern is an angular fan; the base parallel offsets no
  // longer line up with the new bullet count.
  delete leveled.sideOffsets;
  if (base.aoe) {
    leveled.aoe = { ...base.aoe, radius: base.aoe.radius * stats.aoeRadius };
  }
  return leveled;
}

/**
 * Returns the level-resolved effective value of a single upgrade variable
 * for a weapon — a convenience wrapper over {@link resolveWeaponAtLevel}.
 *
 * @param weaponId - The weapon to resolve.
 * @param variable - The upgrade variable to read.
 * @param level - The weapon's level.
 */
export function resolveVariable(
  weaponId: WeaponId,
  variable: WeaponUpgradeVariable,
  level: number,
): number {
  return resolveWeaponAtLevel(weaponId, level)[variable];
}

// ── Upgrade-change diff ─────────────────────────────────────────────

/** One upgrade variable's value at two levels, as a caller projects it. */
export interface WeaponLevelChange {
  /** The variable whose (projected) value moved. */
  readonly variable: WeaponUpgradeVariable;
  /** The projected value at the "from" level. */
  readonly from: number;
  /** The projected value at the "to" level. */
  readonly to: number;
}

/**
 * Maps a resolved stats snapshot to the value a caller displays and compares
 * (the raw curve value by default). A caller that shows a derived quantity —
 * the tooltip's onsets-per-beat cadence, for example — projects it here so the
 * diff never claims a change the player cannot see.
 */
export type WeaponLevelProjection = (
  variable: WeaponUpgradeVariable,
  stats: WeaponLevelStats,
) => number;

/**
 * Decides whether one upgrade variable is observable for a weapon at the two
 * compared levels — the per-weapon applicability rule (an AoE weapon alone
 * really gains `aoeRadius`, a bullet fan exists only with extra projectiles,
 * and so on).
 */
export type WeaponLevelApplicability = (
  variable: WeaponUpgradeVariable,
  from: WeaponLevelStats,
  to: WeaponLevelStats,
  definition: WeaponDefinition,
) => boolean;

/** Options for {@link diffWeaponLevelVariables}. */
export interface WeaponLevelDiffOptions {
  /** How a variable's value is read (defaults to the raw curve value). */
  readonly projection?: WeaponLevelProjection;
  /** Which variables count as observable for this weapon (defaults to all). */
  readonly applies?: WeaponLevelApplicability;
}

/**
 * Diffs a weapon's level-resolved stats between two levels — the **single**
 * diff loop behind {@link summariseWeaponLevelChange} and the hangar weapon
 * tooltip (AH-0MX4YBW9Y003F4AS AC4).
 *
 * A variable contributes a change only when its projected value differs
 * between the two levels (never a no-op row), and only when `options.applies`
 * accepts it for this weapon. Order is the caller's `variables` order, so both
 * consumers keep a deterministic, catalogue-ordered listing.
 *
 * @param weaponId - The weapon to compare.
 * @param fromLevel - The starting level.
 * @param toLevel - The level to compare against.
 * @param variables - The variables to consider, in display order.
 * @param options - Optional projection and applicability overrides.
 * @returns One structured change per variable whose value really moved.
 */
export function diffWeaponLevelVariables(
  weaponId: WeaponId,
  fromLevel: number,
  toLevel: number,
  variables: readonly WeaponUpgradeVariable[] = MVP_UPGRADE_VARIABLES,
  options: WeaponLevelDiffOptions = {},
): WeaponLevelChange[] {
  const from = resolveWeaponAtLevel(weaponId, fromLevel);
  const to = resolveWeaponAtLevel(weaponId, toLevel);
  const definition = getWeaponById(weaponId);
  const projection: WeaponLevelProjection =
    options.projection ?? ((variable, stats) => stats[variable]);
  const changes: WeaponLevelChange[] = [];
  for (const variable of variables) {
    if (options.applies !== undefined
      && !options.applies(variable, from, to, definition)) {
      continue;
    }
    const before = projection(variable, from);
    const after = projection(variable, to);
    if (Math.abs(after - before) < 1e-9) {
      continue;
    }
    changes.push({ variable, from: before, to: after });
  }
  return changes;
}

// ── Upgrade-change summariser ───────────────────────────────────────

/**
 * Computes a human-readable upgrade-summary string comparing a weapon's
 * stats at `fromLevel` with those at `toLevel`.
 *
 * Only the MVP-visible variables
 * ({@link MVP_UPGRADE_VARIABLES}) are considered, and only those that can
 * actually change *this* weapon's behaviour:
 *
 * - The core MVP variables apply to every weapon.
 * - `aoeRadius` is only listed for weapons that declare an `aoe`
 *   descriptor (Nova, Mortar, Arc). A non-AoE weapon must never promise an
 *   "Area" gain it cannot deliver (AH-0MVL9P2SF009QFON AC2).
 * - `homing` is only listed for weapons that declare a `hitscan` descriptor
 *   (the Wave Laser), where the curve is the beam's **accuracy** lever; it is
 *   reported as the observable aim-bias gain (`Aim accuracy`). Every other
 *   weapon would otherwise promise a homing gain it cannot deliver
 *   (AH-0MW10J31B0053E56).
 *
 * Each variable that actually changes between the two levels contributes one
 * formatted fragment (see {@link formatDelta}); fragments are joined with
 * `", "`.
 *
 * When no applicable MVP variable changes (the curve has flattened at the
 * cap) the result is the empty string.
 *
 * This is the numeric delta behind the hold-full choice overlay
 * (AH-0MUU1GOAU007RFVR) **and** the mini-boss reward options
 * (AH-0MVL9P2SF009QFON); the level-up surface renders it through
 * {@link weaponLevelChangeCopy}, which appends the changed variables' spec
 * descriptions. The game and every gym consume the same functions so the
 * displayed numbers can never drift from the level maths.
 *
 * @param weaponId - The weapon to compare.
 * @param fromLevel - The current (pre-upgrade) level.
 * @param toLevel   - The next (post-upgrade) level.
 * @returns A summary such as `"+1 Projectiles, +15% Bullet size"`, or
 *   `""` when nothing changes.
 */
export function summariseWeaponLevelChange(
  weaponId: WeaponId,
  fromLevel: number,
  toLevel: number,
): string {
  return weaponLevelChangeFragments(weaponId, fromLevel, toLevel)
    .filter((fragment) => fragment.text !== '')
    .map((fragment) => fragment.text)
    .join(', ');
}

/**
 * One rendered fragment of a weapon level-change summary — the numeric delta
 * for a single upgrade variable that really changed.
 */
interface WeaponLevelChangeFragment {
  /** The upgrade variable the fragment describes. */
  readonly variable: WeaponUpgradeVariable;
  /** The rendered fragment text (empty when the delta is imperceptible). */
  readonly text: string;
}

/**
 * The per-variable fragments behind {@link summariseWeaponLevelChange} and
 * {@link weaponLevelChangeCopy}. Computed once so both read the same
 * applicability rules and the same rendered deltas — the copy can never list
 * a variable the summary does not, or vice versa.
 */
function weaponLevelChangeFragments(
  weaponId: WeaponId,
  fromLevel: number,
  toLevel: number,
): WeaponLevelChangeFragment[] {
  // Applicability is a per-weapon property, so it is resolved once rather
  // than inside the per-variable loop.
  const definition = getWeaponById(weaponId);
  const hasAoe = definition.aoe !== undefined;
  const hasHitscan = definition.hitscan !== undefined;

  const changes = diffWeaponLevelVariables(
    weaponId,
    fromLevel,
    toLevel,
    MVP_UPGRADE_VARIABLES,
    {
      applies: (variable) => {
        // `aoeRadius` only changes the behaviour of weapons with an AoE
        // descriptor; every other weapon would otherwise report a fictional
        // "+N% Area" delta (AH-0MVL9P2SF009QFON AC2).
        if (variable === 'aoeRadius') return hasAoe;
        // `homing` is the Wave Laser's accuracy lever (AH-0MW10J31B0053E56),
        // so it is only reported for weapons that actually consume the curve.
        if (variable === 'homing') return hasHitscan;
        return true;
      },
    },
  );

  const fragments: WeaponLevelChangeFragment[] = [];
  for (const { variable, from, to } of changes) {
    // `homing` is reported as the observable aim-bias gain, not the raw curve
    // value, because that is what the player sees in the beam's behaviour.
    if (variable === 'homing') {
      const fromBias =
        resolveWeaponDefinition(weaponId, fromLevel).hitscan?.aimBias ?? 0;
      const toBias =
        resolveWeaponDefinition(weaponId, toLevel).hitscan?.aimBias ?? 0;
      fragments.push({
        variable,
        text: formatDelta(
          'Aim accuracy',
          toBias - fromBias,
          fromBias,
          false,
        ),
      });
      continue;
    }
    const spec = WEAPON_UPGRADE_SPECS[variable];
    fragments.push({
      variable,
      text: formatDelta(
        spec.label,
        to - from,
        from,
        spec.discrete,
      ),
    });
  }
  return fragments;
}

/**
 * The full player-facing copy for one weapon level-up: the numeric delta
 * summary ({@link summariseWeaponLevelChange}) followed by the upgrade-spec
 * descriptions ({@link WEAPON_UPGRADE_SPECS}[variable].description) of exactly
 * the variables that changed, joined with spaces and separated from the
 * summary by an em dash.
 *
 * This is the copy the level-up surface renders — the hold-full choice overlay
 * and the mini-boss reward both offer weapon-level options through
 * `buildLevelUpOption` — so the label *and* its description come from
 * the single spec source rather than a second hand-written string
 * (AH-0MXHFLEH6000X3G3 AC2).
 *
 * @param weaponId - The weapon to compare.
 * @param fromLevel - The current (pre-upgrade) level.
 * @param toLevel   - The next (post-upgrade) level.
 * @returns e.g. `"+14% Beats, +1 Projectiles — Adds beats to the weapon's
 *   firing pattern. Adds projectiles to every shot."`, or `""` when nothing
 *   applicable changes.
 */
export function weaponLevelChangeCopy(
  weaponId: WeaponId,
  fromLevel: number,
  toLevel: number,
): string {
  const fragments = weaponLevelChangeFragments(
    weaponId,
    fromLevel,
    toLevel,
  ).filter((fragment) => fragment.text !== '');
  const summary = fragments.map((fragment) => fragment.text).join(', ');

  // One description per changed variable, in summary order and deduplicated
  // so a shared description is never repeated.
  const descriptions: string[] = [];
  for (const { variable } of fragments) {
    const description = WEAPON_UPGRADE_SPECS[variable].description;
    if (description !== '' && !descriptions.includes(description)) {
      descriptions.push(description);
    }
  }
  const explanation = descriptions.join(' ');
  if (summary === '') return explanation;
  if (explanation === '') return summary;
  return `${summary} — ${explanation}`;
}

/**
 * The catalogue's base (level-0) definitions. Re-exported here so callers
 * that already depend on the level module can read both from one place
 * without reaching into `weapons.ts` twice.
 */
export const BASE_WEAPON_DEFINITIONS = WEAPON_CATALOGUE;
