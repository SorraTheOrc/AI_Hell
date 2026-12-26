/**
 * Weapon catalogue + heading-relative angle math (GDD §2.3, §4.4).
 *
 * The classic-arcade weapons (`wave_laser`, `ricochet`, `cluster`, `options`)
 * are the implemented weapon picks from the research catalogue
 * `docs/CLASSIC_POWERUP_WEAPON_RESEARCH.md` (epic AH-0MV14SO0G0095IJ4), which
 * records each concept's source game, adaptation, catalogue seam and gym.
 *
 * Provides pure, unit-testable weapon definitions — each with a pattern
 * (relative angle offsets), fire rate, bullet colour, and bullet shape —
 * plus utilities to convert a heading into absolute bullet angles and
 * velocities.
 *
 * Weapons are **cumulative and timed** (GDD §4.4 revision): collecting a
 * weapon power-up (Spread, Dual, Rapid) **adds** it to the ship's active
 * set for **10 seconds** (each with its own independent countdown from the
 * moment of collection), after which it expires and stops firing. The
 * **cannon** is the permanent starting weapon — always active, never
 * expires; a **reset** power-up clears all timed weapons, leaving only the
 * cannon.
 *
 * Five conventional/beam weapons:
 * - **cannon** — single bullet straight ahead (permanent default starting weapon)
 * - **spread** — 3-bullet fan at -30° / 0° / +30° relative to heading (timed)
 * - **dual**   — 2 bullets offset perpendicular (±90°) to heading (timed)
 * - **rapid**  — single bullets at a much higher fire rate (timed)
 * - **wave_laser** — a single red **hitscan beam** whose direction is drawn
 *   from the scene RNG (biased toward the nearest enemy): it deals exactly 1
 *   damage to the first enemy it intercepts and stops there, or runs its
 *   short extent (240 px at level 0, wrapping at the arena edges) when nothing
 *   intercepts it (R-Type homage, timed; see
 *   {@link WeaponDefinition.hitscan})
 * - **ricochet** — a single shot that reflects off the arena edges up to a
 *   budget of bounces (Centipede homage, timed; see
 *   {@link WeaponDefinition.bounce})
 * - **cluster** — a single missile that splits once, on impact or expiry,
 *   into a radial cluster of warheads (Missile Command MIRV homage, timed;
 *   see {@link WeaponDefinition.splits})
 * - **options** — orbiting satellite pods that each fire radially outward
 *   along their own orbit direction (Gradius Options homage, timed; see
 *   {@link WeaponDefinition.orbit})
 *
 * Distances use **radians** for math (Phaser convention, positive =
 * clockwise); the scene-facing helpers (`createBulletsFromHeading`,
 * `angleToVelocity`) accept heading in **degrees** for readability.
 *
 * Fire rates are **beat subdivisions** (AH-0MUAYB8EH005RJ8B): each weapon's
 * interval is an exact fraction of the shared 80 BPM beat period, derived
 * from the pure beat-clock module (`utils/beat.ts`) rather than hard-coded.
 * This keeps every current and future weapon on-grid by construction, and
 * `isOnBeatGrid` is the catalogue-wide invariant that guards it.
 *
 * ## Data source (AH-0MW0Q1EYJ007RRFI)
 *
 * The runtime catalogue is **loaded from the committed CSVs**
 * (`src/data/weapons.csv` + `src/data/weapon-patterns.csv`) at module load,
 * following the same ladder as `enemy-configs.csv` and `ship-config.csv`:
 * the parsed CSV is the source of truth and the TypeScript literal below
 * ({@link DEFAULT_WEAPON_CATALOGUE}) is only the per-weapon fallback for a
 * missing or invalid row. Editing a CSV cell therefore changes the game with
 * no TypeScript edit; the Vite build inlines the files (`?raw`), so
 * production stays read-only with no runtime fetch.
 *
 * ## Cadence ownership
 *
 * `subdivisions`/`fireRateMs` are the **legacy nominal** cadence: level-stat
 * quantisation and the hold-full ghost metronome interval only. The **live**
 * fire cadence is the Euclidean ladder resolved by `resolveWeaponPattern`
 * (`utils/weaponLevels.ts`), whose authored data is `src/data/weapon-levels.json`
 * (migrated from the in-code ladders by AH-0MW0Q1TQV009M8AO). A dev-only
 * diagnostic (`utils/weaponDataDiagnostics.ts`) reports any disagreement, so
 * the split is visible instead of folklore.
 */

import {
  bundledWeaponPatternsCsv,
  bundledWeaponsCsv,
} from '../core/bundledConfig';
import { parseWeaponCatalogue } from '../core/csv';
import type { HexMatchupVerdict } from '../core/hangarWar/hexMatchup';
import {
  DEFAULT_BPM,
  beatSubdivisionMs,
} from './beat';
import {
  applyWeaponCatalogueGuards,
  type WeaponCatalogueGuardResult,
  type WeaponCatalogueInvariantReport,
} from './weaponCatalogue';

// ── Weapon IDs ───────────────────────────────────────────────────────

/**
 * Unique weapon identifiers. `'cannon'` is the starting weapon; the
 * `'reset'` drop type returns the ship to it (not a weapon itself).
 *
 * The `'nova' | 'mortar' | 'arc'` ids are the **area-of-effect (AOE)**
 * family (parent AH-0MUOOB3OR001V8CD): each carries an {@link AoEDescriptor}
 * that the shared combat core reads to resolve its area effect.
 */
export type WeaponId =
  | 'cannon'
  | 'spread'
  | 'dual'
  | 'rapid'
  | 'wave_laser'
  | 'ricochet'
  | 'cluster'
  | 'options'
  | 'nova'
  | 'mortar'
  | 'arc'
  // New area weapon (F3, parent AH-0MXEIDMD40018VSV): an onFire expanding
  // ground-wave ring with a larger radius than Nova for the same low 1-hit
  // damage.
  | 'quake'
  // New area weapon (F4, parent AH-0MXEIDMD40018VSV): an onRandom pair of
  // small detonations sampled within range, mirroring the Mortar seam.
  | 'depth_charge'
  // Net-new (epic AH-0MVCC8XSS007P01Z, AH-0MVCRC52P001YIPW): ordinary
  // catalogue weapons spread across the campaign's later levels.
  | 'rear_guard'
  | 'broadside'
  | 'railgun'
  | 'shard_swarm'
  | 'heavy_slug';

// ── Weapon category ─────────────────────────────────────────────────

/**
 * First-class weapon **category** metadata (F1, parent AH-0MXEIDMD40018VSV):
 * every catalogue weapon carries exactly one, so later features can reason
 * about the rapid / long / area families without hard-coding membership
 * lists.
 *
 * - `'rapid'` — high-cadence bullet-stream weapons (spread, dual, rapid,
 *   shard_swarm, options).
 * - `'long'` — single-target, range-dominant weapons (wave_laser, ricochet,
 *   cluster, railgun, heavy_slug).
 * - `'area'` — area-of-effect weapons (nova, mortar, arc, quake, depth_charge).
 * - `'exempt'` — weapons deliberately outside the three families (cannon,
 *   rear_guard, broadside): the classification exists so the omission is
 *   explicit, never accidental.
 *
 * Authored as data (`category` in `src/data/weapons.csv`); the confirmed
 * classification is pinned by `src/data/weaponsCsvSeed.test.ts`.
 */
export type WeaponCategory = 'rapid' | 'long' | 'area' | 'exempt';

/** Every weapon category, in a stable display order. */
export const WEAPON_CATEGORY_IDS: readonly WeaponCategory[] = [
  'rapid',
  'long',
  'area',
  'exempt',
];

/**
 * The SFX (and cadence) register a drawn weapon category speaks in
 * (F5, parent AH-0MXEIDMD40018VSV).
 *
 * - `'high'` — rapid: dense high-subdivision rhythms and bright hi-hat /
 *   cowbell / triangle fire cues.
 * - `'mid'` — long: sparse mid-subdivision rhythms and snare / tom fire cues.
 * - `'low'` — area: spaced onsets and bass-drum fire cues.
 *
 * `exempt` weapons (`cannon`, `rear_guard`, `broadside`) are deliberately
 * outside the three families and carry no category register (`null`).
 */
export type WeaponCategoryRegister = 'high' | 'mid' | 'low';

/** The category → register mapping shared by the cadence and SFX guards. */
export const WEAPON_CATEGORY_REGISTERS: Readonly<
  Record<WeaponCategory, WeaponCategoryRegister | null>
> = Object.freeze({
  rapid: 'high',
  long: 'mid',
  area: 'low',
  exempt: null,
});

// ── AOE descriptors ─────────────────────────────────────────────────

/**
 * When an area-of-effect weapon resolves its effect:
 * - `'onFire'` — the area resolves at the ship the instant the weapon fires
 *   (e.g. an expanding nova ring or a chaining arc — no travelling shot).
 * - `'onRandom'` — the area resolves immediately at one or more points
 *   sampled uniformly at random within the weapon's effective range, centred
 *   on the ship (no travelling shot, no forward bias; e.g. the Mortar).
 * - `'screenPulse'` — a non-weapon, once-per-activation screen-wide pulse
 *   (the Defender Smart Bomb power-up, AH-0MV1BIWP9003EHRQ). It is resolved
 *   by the shared power-up pulse path via {@link AoEDescriptor}, reusing the
 *   same target-selection and effect-application seam as the AOE weapons.
 */
export type AoETrigger = 'onFire' | 'onRandom' | 'screenPulse';

/**
 * Declarative orbit-emitter descriptor attached to the Gradius Options weapon
 * (AH-0MV1BIVVK0043TEM). The shared combat core reads it to spawn and drive
 * the orbiting satellite pods identically in the game and every gym — the
 * descriptor carries only data, never behaviour. The pure pod geometry lives
 * in `scenes/core/optionsEscort.ts`.
 */
export interface OrbitDescriptor {
  /**
   * Level-resolved number of orbiting pods (base grown by the
   * `projectileCount` upgrade, capped at {@link OPTIONS_MAX_PODS}).
   */
  pods: number;
  /** Orbit radius (px) of the pods around the ship. */
  radius: number;
}

/**
 * Declarative area-of-effect descriptor attached to an AOE weapon
 * (parent AH-0MUOOB3OR001V8CD). The shared combat core reads it once and
 * resolves the effect identically in the game and every gym — the descriptor
 * carries only data, never behaviour.
 */
export interface AoEDescriptor {
  /** When the area effect resolves (see {@link AoETrigger}). */
  trigger: AoETrigger;
  /** Effect radius in pixels, measured from the effect origin. */
  radius: number;
  /** Whether the effect damages enemies inside the radius. */
  damagesEnemies: boolean;
  /** Whether the effect clears enemy bullets inside the radius. */
  clearsEnemyBullets: boolean;
  /**
   * Hit points each affected enemy takes per resolution (default 1). The
   * AOE weapons omit this (one hit per blast); the Defender Smart Bomb
   * resolves a level-derived value so a single screen pulse can chip a
   * multi-hit enemy harder (AH-0MV1BIWP9003EHRQ).
   */
  damage?: number;
  /**
   * Maximum number of additional targets an `'onFire'` effect may chain to
   * after the primary target (0/undefined = no chaining). Reserved for the
   * Arc weapon's chain mechanic.
   */
  chains?: number;
  /**
   * Projectile speed (px/s). For an `'onRandom'` weapon the field is
   * **required** and supplies the range basis: the random detonation points
   * are sampled within `projectileSpeed × def.bulletLifetime` px of the ship.
   * An `'onFire'` descriptor never launches a projectile, so the field is
   * ignored for it.
   */
  projectileSpeed?: number;
}

/**
 * The AOE weapon ids, in catalogue order. Exposed so dispatch and tests can
 * iterate the family without hard-coding the membership list.
 */
export const AOE_WEAPON_IDS: readonly WeaponId[] = [
  'nova',
  'mortar',
  'arc',
  'quake',
  'depth_charge',
];

/** Returns true when `id` is an AOE weapon (carries an {@link AoEDescriptor}). */
export function isAoeWeapon(id: WeaponId): boolean {
  return AOE_WEAPON_IDS.includes(id);
}

/**
 * Returns true when the weapon is a timed power-up (Spread, Dual, Rapid)
 * — collected weapons that expire after `WEAPON_TIMEOUT_MS`. The cannon
 * is the only permanent weapon (never expires).
 */
export function isTimedWeapon(id: WeaponId): boolean {
  return id !== 'cannon';
}

// ── Tunable weapon constants (fire rates, bullet tuning) ────────────

/**
 * Shots per beat for each weapon — the musical subdivision that defines
 * its fire rate. The cannon is double-time (2/beat, 160 BPM); spread and
 * dual are half-time (0.5/beat, one shot every 2 beats); rapid is
 * three-per-beat (3/beat, 240 BPM). These are the **defaults**; the live
 * values are configurable through `core/rules.ts` (`weaponSubdivisions`), and
 * every fire rate is derived from them so it is an exact subdivision of the
 * beat period (AH-0MUAYB8EH005RJ8B).
 */
export type WeaponSubdivisions = Record<WeaponId, number>;

/**
 * **Code fallback** shots-per-beat for each weapon. The runtime default is
 * {@link DEFAULT_WEAPON_SUBDIVISIONS}, derived from the parsed
 * `src/data/weapons.csv`; this table is only used when a row is missing or
 * invalid, and to derive {@link DEFAULT_WEAPON_CATALOGUE}'s `fireRateMs`
 * values.
 *
 * The four conventional weapons are integral or reciprocal subdivisions
 * (cannon 2, spread 0.5, dual 0.5, rapid 3). The AOE family fires **slower
 * than the beat**, so its entries are fractional subdivisions: Nova fires
 * once every 4 beats (`0.25`), Mortar once every 2 beats (`0.5`) and Arc once
 * per beat (`1`). `beatSubdivisionMs` accepts any positive number, and every
 * derived rate stays an exact subdivision/multiple of the beat, so the
 * on-grid invariant holds for the whole catalogue.
 *
 * The non-cannon entries carry the **level-0 output trim**
 * (AH-0MVWAVKS0005P9VN): each weapon's level-0 output is cut to ≤ 60 % of its
 * pre-change baseline, realised by **slowing the on-beat cadence** (the
 * identity-preserving lever) rather than deleting a pattern bullet, bounce or
 * pierce budget. The Wave Laser's cadence was slowed a second time by the
 * curve-flattening work (AH-0MVWAVL6R001UI60) because the beam's cadence is
 * its only output axis (see its entry below). The cannon's `2` is frozen —
 * its level-0 values may never change. The realised percentage per weapon is
 * recorded in the strength budget block beside `WEAPON_CATALOGUE` (baselines)
 * and in the committed post-change table in `utils/weapons.test.ts`
 * (`LEVEL0_TRIMMED`), which pins both the output and the share.
 */
export const CODE_WEAPON_SUBDIVISIONS: WeaponSubdivisions = {
  // FROZEN: the cannon's level-0 values never move.
  cannon: 2,
  // 1/beat → 0.5/beat: 50 % of the pre-change level-0 output.
  spread: 0.5,
  // 1/beat → 0.5/beat: 50 %.
  dual: 0.5,
  // 6/beat → 3/beat: 50 % (the 1.5× cannon ceiling binds exactly).
  rapid: 3,
  // 1/beat → 0.5/beat: 25 % of the pre-change baseline. The beam has no
  // projectile/AOE lever (fixed 1 hit, no budget), so its cadence is its only
  // output axis; the flattened fire-rate curve (AH-0MVWAVL6R001UI60) left its
  // saturated cadence at 2/beat (66.7 % of the pre-change level cap), so the
  // level-0 cadence was halved to stay inside the ≤ 50 % level-cap ceiling.
  wave_laser: 0.5,
  // 1/beat → 0.5/beat: 50 %, so the 2-bounce budget stays intact.
  ricochet: 0.5,
  // 0.5/beat → 0.25/beat: 50 %, so the split payload stays intact.
  cluster: 0.25,
  // 1/beat → 0.5/beat: 50 %, so both orbiting pods stay.
  options: 0.5,
  // Unchanged: the AOE trim is the radius, not the cadence.
  nova: 0.25,
  mortar: 0.5,
  arc: 1,
  // Quake fires once every four beats (0.25), matching Nova's spaced
  // low-register area cadence so its larger radius stays inside the budget.
  quake: 0.25,
  // Depth Charge fires its pair once every four beats (0.25), keeping the
  // low-register area cadence while the pair splits coverage across two
  // smaller detonations.
  depth_charge: 0.25,
  // 2/beat → 1/beat: 50 %.
  rear_guard: 1,
  // 0.5/beat → 0.25/beat: 50 %.
  broadside: 0.25,
  // Unchanged — already at 20 % since the level-0 budget became 1
  // (AH-0MVY0A23A009MRK3).
  railgun: 0.25,
  // 1/beat → 0.5/beat: 50 %, so the five-shard fan stays intact.
  shard_swarm: 0.5,
  // 0.5/beat → 0.25/beat: 50 %.
  heavy_slug: 0.25,
};

/**
 * Parsed-at-boot view of the bundled weapon CSVs: the source of the runtime
 * catalogue and of {@link DEFAULT_WEAPON_SUBDIVISIONS}.
 *
 * `csv.ts` only type-imports this module, so the parse is not a runtime
 * module cycle. Parsing happens once, here, and never throws: a malformed
 * file yields an empty/partial `catalogue` plus diagnostics, and every
 * missing id falls back to {@link DEFAULT_WEAPON_CATALOGUE}.
 */
const WEAPON_CSV_DATA = parseWeaponCatalogue(
  bundledWeaponsCsv,
  bundledWeaponPatternsCsv,
);

/** Default cannon subdivision (2 shots per beat) — code fallback value. */
export const WEAPON_CANNON_SUBDIVISION = CODE_WEAPON_SUBDIVISIONS.cannon;
/** Default spread subdivision (0.5 shots per beat → 1500 ms at 80 BPM) — code fallback value. */
export const WEAPON_SPREAD_SUBDIVISION = CODE_WEAPON_SUBDIVISIONS.spread;
/** Default dual subdivision (0.5 shots per beat → 1500 ms at 80 BPM) — code fallback value. */
export const WEAPON_DUAL_SUBDIVISION = CODE_WEAPON_SUBDIVISIONS.dual;
/** Default rapid subdivision (3 shots per beat → 250 ms at 80 BPM) — code fallback value. */
export const WEAPON_RAPID_SUBDIVISION = CODE_WEAPON_SUBDIVISIONS.rapid;
/** Default wave-laser subdivision (0.5 shots per beat → 1500 ms at 80 BPM) — code fallback value. */
export const WEAPON_WAVE_LASER_SUBDIVISION =
  CODE_WEAPON_SUBDIVISIONS.wave_laser;
/** Default ricochet subdivision (0.5 shots per beat → 1500 ms at 80 BPM) — code fallback value. */
export const WEAPON_RICOCHET_SUBDIVISION =
  CODE_WEAPON_SUBDIVISIONS.ricochet;
/**
 * Default cluster-missile subdivision (once every 4 beats → 3000 ms at
 * 80 BPM) — code fallback value. The slow cadence is what the split payload
 * pays for.
 */
export const WEAPON_CLUSTER_SUBDIVISION =
  CODE_WEAPON_SUBDIVISIONS.cluster;
/**
 * Default Options subdivision (0.5 shots per beat → 1500 ms at 80 BPM) —
 * code fallback value. The pods fire on the same half-beat cadence as the
 * spread/dual weapons.
 */
export const WEAPON_OPTIONS_SUBDIVISION =
  CODE_WEAPON_SUBDIVISIONS.options;
/** Default Nova subdivision (once every 4 beats → 3000 ms at 80 BPM) — code fallback value. */
export const WEAPON_NOVA_SUBDIVISION = CODE_WEAPON_SUBDIVISIONS.nova;
/** Default Mortar subdivision (once every 2 beats → 1500 ms at 80 BPM) — code fallback value. */
export const WEAPON_MORTAR_SUBDIVISION = CODE_WEAPON_SUBDIVISIONS.mortar;
/** Default Arc subdivision (once per beat → 750 ms at 80 BPM) — code fallback value. */
export const WEAPON_ARC_SUBDIVISION = CODE_WEAPON_SUBDIVISIONS.arc;
/** Default Quake subdivision (once every 4 beats → 3000 ms at 80 BPM) — code fallback value. */
export const WEAPON_QUAKE_SUBDIVISION = CODE_WEAPON_SUBDIVISIONS.quake;
/** Default Depth Charge subdivision (once every 4 beats → 3000 ms at 80 BPM) — code fallback value. */
export const WEAPON_DEPTH_CHARGE_SUBDIVISION =
  CODE_WEAPON_SUBDIVISIONS.depth_charge;
/** Default Rear Guard subdivision (1 shot per beat → 750 ms at 80 BPM) — code fallback value. */
export const WEAPON_REAR_GUARD_SUBDIVISION =
  CODE_WEAPON_SUBDIVISIONS.rear_guard;
/** Default Broadside subdivision (once every 4 beats → 3000 ms at 80 BPM) — code fallback value. */
export const WEAPON_BROADSIDE_SUBDIVISION =
  CODE_WEAPON_SUBDIVISIONS.broadside;
/** Default Railgun subdivision (once every 4 beats → 3000 ms at 80 BPM) — code fallback value. */
export const WEAPON_RAILGUN_SUBDIVISION = CODE_WEAPON_SUBDIVISIONS.railgun;
/** Default Shard Swarm subdivision (0.5 shots per beat → 1500 ms at 80 BPM) — code fallback value. */
export const WEAPON_SHARD_SWARM_SUBDIVISION =
  CODE_WEAPON_SUBDIVISIONS.shard_swarm;
/** Default Heavy Slug subdivision (once every 4 beats → 3000 ms at 80 BPM) — code fallback value. */
export const WEAPON_HEAVY_SLUG_SUBDIVISION =
  CODE_WEAPON_SUBDIVISIONS.heavy_slug;

/**
 * Derives a weapon's fire interval (ms) from a subdivision of the beat:
 * `beatPeriodMs(bpm) / subdivisions`. Every rate is therefore an exact
 * subdivision of the beat by construction, so the catalogue-wide on-grid
 * invariant holds for any configured BPM/subdivisions (AH-0MUAYB8EH005RJ8B).
 *
 * @param weaponId - The weapon whose interval to derive.
 * @param subdivisions - Shots per beat per weapon (defaults to the catalogue).
 * @param bpm - Tempo in beats per minute (default 80).
 */
export function weaponFireRateMs(
  weaponId: WeaponId,
  subdivisions: WeaponSubdivisions = DEFAULT_WEAPON_SUBDIVISIONS,
  bpm: number = DEFAULT_BPM,
): number {
  const count =
    subdivisions[weaponId] ?? DEFAULT_WEAPON_SUBDIVISIONS[weaponId];
  return beatSubdivisionMs(count, bpm);
}

/**
 * Fire rate interval for the cannon (ms between shots) — 2 shots per beat
 * of the default 80 BPM grid (375 ms).
 */
export const WEAPON_CANNON_FIRE_RATE = beatSubdivisionMs(WEAPON_CANNON_SUBDIVISION);

/**
 * Fire rate interval for the spread weapon (ms) — 1 shot per beat (750 ms).
 */
export const WEAPON_SPREAD_FIRE_RATE = beatSubdivisionMs(WEAPON_SPREAD_SUBDIVISION);

/**
 * Fire rate interval for the dual weapon (ms) — 1 shot per beat (750 ms).
 */
export const WEAPON_DUAL_FIRE_RATE = beatSubdivisionMs(WEAPON_DUAL_SUBDIVISION);

/**
 * Fire rate interval for the rapid weapon (ms) — 6 shots per beat (125 ms),
 * the fastest weapon on the grid.
 */
export const WEAPON_RAPID_FIRE_RATE = beatSubdivisionMs(WEAPON_RAPID_SUBDIVISION);

/**
 * Fire rate interval for the R-Type wave laser (ms) — 1 shot per beat
 * (750 ms at the default 80 BPM). Deliberately slow so the beam reads as a
 * committed, aimed shot rather than a rapid stream.
 */
export const WEAPON_WAVE_LASER_FIRE_RATE = beatSubdivisionMs(
  WEAPON_WAVE_LASER_SUBDIVISION,
);

/**
 * Fire rate interval for the Centipede ricochet (ms) — 1 shot per beat
 * (750 ms at the default 80 BPM). A measured cadence so each bank shot is a
 * deliberate aimed reflection rather than a spray.
 */
export const WEAPON_RICOCHET_FIRE_RATE = beatSubdivisionMs(
  WEAPON_RICOCHET_SUBDIVISION,
);

/**
 * Fire rate interval for the Missile Command cluster missile (ms) — 1 shot
 * every 2 beats (1500 ms at the default 80 BPM). Slow and committed: each
 * shell is a deliberate split payload rather than a stream of fire.
 */
export const WEAPON_CLUSTER_FIRE_RATE = beatSubdivisionMs(
  WEAPON_CLUSTER_SUBDIVISION,
);

/**
 * Fire rate interval for the Gradius Options escort (ms) — 1 shot per beat
 * (750 ms at the default 80 BPM). Every pod fires on this cadence.
 */
export const WEAPON_OPTIONS_FIRE_RATE = beatSubdivisionMs(
  WEAPON_OPTIONS_SUBDIVISION,
);

/**
 * Fire rate interval for the Nova AOE weapon (ms) — 1 shot every 4 beats
 * (3000 ms at the default 80 BPM). Slow and defensive: a sparse pulse that
 * clears the ship's immediate surroundings.
 */
export const WEAPON_NOVA_FIRE_RATE = beatSubdivisionMs(WEAPON_NOVA_SUBDIVISION);

/**
 * Fire rate interval for the Mortar AOE weapon (ms) — 1 shot every 2 beats
 * (1500 ms at the default 80 BPM). The blast resolves at a random point
 * within range on fire.
 */
export const WEAPON_MORTAR_FIRE_RATE = beatSubdivisionMs(WEAPON_MORTAR_SUBDIVISION);

/**
 * Fire rate interval for the Arc AOE weapon (ms) — 1 shot per beat (750 ms at
 * the default 80 BPM), the fastest AOE cadence.
 */
export const WEAPON_ARC_FIRE_RATE = beatSubdivisionMs(WEAPON_ARC_SUBDIVISION);
/**
 * Fire rate interval for the Quake AOE weapon (ms) — 1 shot every 4 beats
 * (3000 ms at the default 80 BPM). A spaced low-register ground wave.
 */
export const WEAPON_QUAKE_FIRE_RATE = beatSubdivisionMs(WEAPON_QUAKE_SUBDIVISION);
/**
 * Fire rate interval for the Depth Charge AOE weapon (ms) — 1 pair every 4
 * beats (3000 ms at the default 80 BPM). A spaced low-register double blast.
 */
export const WEAPON_DEPTH_CHARGE_FIRE_RATE = beatSubdivisionMs(
  WEAPON_DEPTH_CHARGE_SUBDIVISION,
);
/** Fire rate interval for the Rear Guard (ms) — 2 shots per beat (375 ms). */
export const WEAPON_REAR_GUARD_FIRE_RATE = beatSubdivisionMs(
  WEAPON_REAR_GUARD_SUBDIVISION,
);
/** Fire rate interval for the Broadside (ms) — once every 2 beats (1500 ms). */
export const WEAPON_BROADSIDE_FIRE_RATE = beatSubdivisionMs(
  WEAPON_BROADSIDE_SUBDIVISION,
);
/** Fire rate interval for the Railgun (ms) — once every 4 beats (3000 ms). */
export const WEAPON_RAILGUN_FIRE_RATE = beatSubdivisionMs(
  WEAPON_RAILGUN_SUBDIVISION,
);
/** Fire rate interval for the Shard Swarm (ms) — once per beat (750 ms). */
export const WEAPON_SHARD_SWARM_FIRE_RATE = beatSubdivisionMs(
  WEAPON_SHARD_SWARM_SUBDIVISION,
);
/** Fire rate interval for the Heavy Slug (ms) — once every 2 beats (1500 ms). */
export const WEAPON_HEAVY_SLUG_FIRE_RATE = beatSubdivisionMs(
  WEAPON_HEAVY_SLUG_SUBDIVISION,
);

/** Bullet speed in pixels per second (used by all weapons). */
export const BULLET_SPEED = 350;

/** Per-bullet perpendicular offset (px) for the Dual weapon's side-by-side pattern. */
export const DUAL_SIDE_OFFSET = 8;

/**
 * Per-weapon bullet lifetime (seconds). Bullets wrap across all four screen
 * edges while alive and are destroyed once this many seconds elapse; the
 * effective range is therefore `BULLET_SPEED × bulletLifetime`. Each weapon
 * is tuned independently (AH-0MU960UTE001PTV0); the base lifetimes were
 * halved to bring engagements closer and reduce on-screen bullet saturation
 * (AH-0MUU131PU006O7ZD). Because `resolveWeaponDefinition` applies the level
 * multipliers to these base values, every weapon's range at every level is
 * halved too.
 */
export const WEAPON_BULLET_LIFETIME = {
  /** Cannon — long reach for the default weapon (~262 px). */
  cannon: 0.75,
  /** Spread — slightly shorter than cannon (~245 px). */
  spread: 0.7,
  /** Dual — matches spread (~245 px). */
  dual: 0.7,
  /** Rapid — short reach balanced by its high fire rate (~131 px). */
  rapid: 0.375,
  /**
   * Wave laser — the beam's **visible duration** (0.3 s, AC4): the hitscan ray
   * resolves at launch and the beam column is held for this long. The beam's
   * *extent* is authored separately (`hitscan.length`, 240 px at level 0). The
   * travelling-bullet path never applies to it.
   */
  wave_laser: 0.3,
  /**
   * Ricochet — a long reach so the shot can reach a wall and bank back
   * (~560 px); the bounce budget, not the lifetime, bounds the number of
   * wall reflections.
   */
  ricochet: 1.6,
  /**
   * Cluster missile — a moderate reach (~315 px) so the shell can travel a
   * little before its split; the warhead spread, not the range, is its
   * identity.
   */
  cluster: 0.9,
  /**
   * Options pods — a modest reach (~245 px) matching the spread/dual; the pod
   * count (not the range) is the weapon's identity.
   */
  options: 0.7,
  /** Nova — the ring resolves instantly; no travelling bullet. */
  nova: 0.25,
  /**
   * Mortar — supplies the random-detonation range basis
   * (`projectileSpeed × lifetime` = 180 px at level 0); no travelling shell.
   */
  mortar: 1.0,
  /** Arc — the bolt resolves instantly; no travelling bullet. */
  arc: 0.25,
  /** Quake — the ground-wave ring resolves instantly; no travelling bullet. */
  quake: 0.25,
  /**
   * Depth Charge — supplies the random-detonation range basis
   * (`projectileSpeed × lifetime` = 180 px at level 0); no travelling shell.
   */
  depth_charge: 1.0,
  /**
   * Rear Guard — matches the cannon's reach (~262 px); its identity is the
   * backward coverage, not range.
   */
  rear_guard: 0.75,
  /** Broadside — a generous reach (~280 px) for the perpendicular pair. */
  broadside: 0.8,
  /**
   * Railgun — a very long reach (~490 px) so the tracer crosses the arena; the
   * slow cadence and the levelled pass-through budget are its identity.
   */
  railgun: 1.4,
  /** Shard Swarm — short reach (~193 px); the fan density is its identity. */
  shard_swarm: 0.55,
  /**
   * Heavy Slug — a long, slow reach (~420 px); the heavy size and slow cadence
   * are its identity.
   */
  heavy_slug: 1.2,
} as const;

// ── Bullet visual definitions ───────────────────────────────────────

/** Bullet colour constants — neon palette matching the project aesthetic. */
export const BULLET_COLORS = {
  /** Default cannon bullet — bright cyan. */
  cannon: 0x00ffff,
  /** Spread weapon bullet — warm orange. */
  spread: 0xffaa00,
  /** Dual weapon bullet — vivid magenta. */
  dual: 0xff00ff,
  /** Rapid weapon bullet — electric yellow. */
  rapid: 0xffff00,
  /**
   * Wave laser beam — pure red, the single-beam identity (AC1). Deliberately a
   * brighter, purer red than the Heavy Slug's deep `0xff2222`, and the two
   * never share a shape (a full-width column vs a heavy round shell).
   */
  wave_laser: 0xff0000,
  /** Ricochet pellet — neon green, distinct from every other weapon. */
  ricochet: 0x33ff66,
  /** Cluster missile / warheads — neon hot pink, distinct from every weapon. */
  cluster: 0xff3366,
  /**
   * Options pod bullets — neon aquamarine, distinct from the cannon's cyan
   * and the ricochet's green.
   */
  options: 0x00ffcc,
  /** Nova ring / projectile — pale cyan. */
  nova: 0x66ffff,
  /** Mortar shell / blast — deep orange. */
  mortar: 0xff6600,
  /** Arc chaining bolt — electric purple. */
  arc: 0xcc66ff,
  /** Quake ground wave — warm earth amber, distinct from every other weapon. */
  quake: 0xddaa55,
  /** Depth Charge — deep sea blue, distinct from every other weapon. */
  depth_charge: 0x3388ff,
  /** Rear Guard — warm rose, matching its backward-covering shot. */
  rear_guard: 0xff5599,
  /** Broadside — bright teal, matching its perpendicular pair. */
  broadside: 0x44ffdd,
  /** Railgun — sky blue, matching its long piercing tracer. */
  railgun: 0x66aaff,
  /** Shard Swarm — lime, matching its narrow shard fan. */
  shard_swarm: 0xc0ff33,
  /** Heavy Slug — deep red, matching its slow heavy shell. */
  heavy_slug: 0xff2222,
};

/**
 * AOE effect radii (px) — the single source of truth read by the catalogue
 * descriptors and (later) the distinctive VFX helpers. Halved alongside the
 * conventional bullet ranges so AOE coverage is tighter and more positional
 * (AH-0MUU131PU006O7ZD), then trimmed to ≤ 60 % of that level-0 coverage by
 * the non-cannon output trim (AH-0MVWAVKS0005P9VN).
 *
 * The trim is realised as the **largest whole-pixel radius whose area stays
 * inside the 60 % bound**, so a target that is not representable at an integer
 * radius never rounds up: Nova 45 → 34 px (57.1 %), Mortar 35 → 27 px
 * (59.5 %). Coverage is `radius² × cadence`, so the radius is the AOE family's
 * output lever and its cadence is untouched.
 *
 * **Quake and Arc are deliberate, producer-approved exceptions**
 * (AH-0MXTO6GDK003K79Y): Quake's base radius rose 40 → 50 px (~25 % more
 * reach) so the ground wave visibly out-reaches Nova's defensive pulse, and
 * Arc rose 46 → 56 px so it stays the longest AOE. The level-0 output ceiling
 * (`WEAPON_STRENGTH_BUDGET.level0BaselineShare`) was raised 0.6 → 1.0 with
 * them; the shipped CSV `aoeRadius` cells carry the same values.
 */
export const AOE_RADII = {
  /** Nova ring radius — a defensive pulse around the ship (57.1 % of 45 px). */
  nova: 34,
  /** Mortar blast radius — a focused detonation at the impact point (59.5 % of 35 px). */
  mortar: 27,
  /** Arc chaining reach — the longest AOE, spanning nearby targets (56 px, 87.1 % of 60 px; producer-approved exception, AH-0MXTO6GDK003K79Y). */
  arc: 56,
  /** Quake ground-wave radius — larger than Nova's defensive pulse (50 px, 92.5 % of 52 px; producer-approved exception, AH-0MXTO6GDK003K79Y). */
  quake: 50,
  /**
   * Depth Charge — small individual detonation radius (18 px). Two blasts
   * per shot keep the pair's combined coverage below Mortar's single blast.
   */
  depth_charge: 18,
} as const;

// ── Cluster/MIRV split tuning ───────────────────────────────────────

/**
 * Base number of warheads a cluster missile splits into before leveling — the
 * un-upgraded cluster size. The `splitCount` weapon-level variable grows the
 * effective count toward its finite spec cap (3). A cluster always spawns at
 * least two warheads, so the base weapon already reads as a split payload.
 *
 * The warheads fan **evenly around the full 360° circle** with a constant
 * +90° phase offset from the missile's heading (shared `splitProjectile`
 * seam): at this base count of 2 they split to 90°/270° — perpendicular,
 * never straight ahead (0°) or backwards (180°).
 */
export const CLUSTER_BASE_WARHEADS = 2;

/**
 * Warhead lifetime (seconds) once a cluster missile splits. Short, so the
 * radial spray covers a burst of nearby space and then expires rather than
 * saturating the arena with long-lived bullets.
 */
export const CLUSTER_WARHEAD_LIFETIME = 0.4;

/**
 * Warhead radius as a fraction of the spawned projectile's radius. Smaller
 * than the parent missile so the split reads as a cluster of fragments.
 */
export const CLUSTER_WARHEAD_RADIUS_SCALE = 0.7;

/**
 * Radius (px) of the code-drawn split-burst VFX spawned at the split point,
 * scaled to the number of warheads by the shared VFX helper.
 */
export const CLUSTER_SPLIT_BURST_RADIUS = 24;

// ── Gradius Options orbit tuning ────────────────────────────────────

/**
 * Base number of orbiting pods before leveling — the un-upgraded Options
 * escort. The `projectileCount` weapon-level variable adds one pod per point,
 * capped at {@link OPTIONS_MAX_PODS}.
 */
export const OPTIONS_BASE_PODS = 2;

/**
 * Hard cap on the number of orbiting pods. Keeps the orbit legible (and the
 * per-frame spawn cost bounded) as `projectileCount` grows toward its spec cap.
 */
export const OPTIONS_MAX_PODS = 6;

/**
 * Orbit radius (px) of the pods around the ship. Shallow enough that the pods
 * read as an escort rather than a separate formation.
 */
export const OPTIONS_ORBIT_RADIUS = 28;

/**
 * Time (ms) for one full pod orbit revolution. A slow, readable circle so the
 * player can steer the escort.
 *
 * Deliberately not a whole-number multiple of the Options fire interval
 * (`WEAPON_OPTIONS_FIRE_RATE`, 750 ms at 80 BPM): 750 / 2000 = 0.375 rotates
 * per trigger, so beat-triggered volleys aim in different radial directions
 * instead of re-aiming identically (`isOptionsOrbitTriggerAligned`,
 * AH-0MV5DFBVW002J2XO).
 */
export const OPTIONS_ORBIT_PERIOD_MS = 2000;

/** Radius (px) of a code-drawn pod. */
export const OPTIONS_POD_RADIUS = 4;

/**
 * Pod bullet speed (px/s) — slower than the shared `BULLET_SPEED` so the pod
 * shots read as a lighter escort than the main gun.
 */
export const OPTIONS_POD_BULLET_SPEED = 300;

/**
 * Bullet shape type — determines how the bullet is drawn.
 *
 * Extends the original `'circle' | 'line'` pair into the full code-drawn
 * shape family consumed by the shared bullet-shape rendering seam
 * (`src/utils/bulletVisuals.ts`, parent AH-0MV8228MD009UBF7):
 *
 * - `circle` — filled disc (legacy name, renders exactly like `disc`)
 * - `disc` — filled disc
 * - `line` — line/beam (the Wave Laser and Dual must render as a beam)
 * - `teardrop` — teardrop/streak
 * - `missile` — capsule + nose + fins
 * - `ring` — hollow ring
 * - `shell` — two-tone round shell with a hot core
 * - `heavy-shell` — the Tank's large two-tone shell with a slow breathing glow
 *   (AH-0MV822DF60001EPA)
 * - `shard` — the Diver's sharp splinter/arrowhead, spine-glint shimmer
 *   (AH-0MV822D2U000LRFV)
 * - `bolt` — jagged bolt
 * - `phaser-bolt` — the Phaser's crisply-edged hexagonal bolt with a bright
 *   velocity-aligned core streak (AH-0MV822DRX009RYUB)
 * - `fleck` — the Swarm's tiny fast cometary fleck, massed-fire micro-shard
 *   (AH-0MV822E4T006F37Y)
 * - `dart` — the Raider's slim sharp-nosed dart with a short trail
 *   (AH-0MV822EH800780GI)
 * - `boss-pellet` — the Boss spread pattern's dense pellet with a menacing
 *   concentric ring accent (AH-0MV822ETD008LLZX)
 * - `spiral-pellet` — the Boss spiral pattern's pellet carrying the boss
 *   phase colour, with a short spiral-wake arc (AH-0MV822F5J006WFR0)
 * - `pulse-ring` — the Boss pulse pattern's slow wide pulse ring
 *   (AH-0MV822FHN005PK37)
 * - `tracer` — the Boss desperation burst's bright velocity-aligned tracer
 *   (AH-0MV822FTS00156F5)
 * - `warhead` — the OrbitalStrike's falling shell with a fiery tail
 *   (AH-0MV822GIO005B685)
 * - `diamond` — four-point rhombus
 * - `spark` — four-point star
 * - `chevron` — forward-opening V
 *
 * The catalogue assigns one distinct shape per weapon so every weapon is
 * visually unique in flight (`canonicalShape` collapses the `circle`/`disc`
 * alias so the roster test never counts them as two signatures).
 *   projectile-identity roster and the RosterTest-guarded per-weapon visual
 */
export type BulletShape =
  | 'circle'
  | 'disc'
  | 'line'
  | 'teardrop'
  | 'missile'
  | 'ring'
  | 'shell'
  | 'heavy-shell'
  | 'shard'
  | 'bolt'
  | 'phaser-bolt'
  | 'fleck'
  | 'dart'
  | 'boss-pellet'
  | 'spiral-pellet'
  | 'pulse-ring'
  | 'tracer'
  | 'warhead'
  | 'diamond'
  | 'spark'
  | 'chevron'
  | 'pellet'
  | 'mine';

// ── Weapon definition ───────────────────────────────────────────────

/**
 * A single weapon definition: human-readable name, relative angle
 * offsets (the shot pattern, in radians), fire rate in milliseconds,
 * bullet colour, shape, and size multiplier.
 */
/**
 * Wave-laser beam extent at level 0 (px) — **25 % of the pre-tuning full
 * arena width** (960 → 240 px), so an unobstructed shot is a short,
 * close-range beam rather than a screen-wide sniper line
 * (AH-0MW10J31B0053E56). The existing Range (`bulletLifetime`) ladder still
 * grows it, so the top of the ladder approaches ~528 px.
 *
 * The arena width itself is `GAME_WIDTH` in `core/constants`; the number is
 * mirrored here as a plain literal because `core/constants` imports
 * `core/rules`, which imports this catalogue — importing it back would create
 * a module cycle. `hitscanBeam.test.ts` pins the value and the 25 % ratio.
 */
export const WAVE_LASER_BEAM_LENGTH = 240;

/**
 * Hitscan-beam descriptor — the Wave Laser's dedicated ray seam
 * (AH-0MVREBUJ5004HDRQ, AC11). When present the shot does **not** spawn a
 * travelling `PlayerBullet`: the shared combat core resolves an instant ray
 * along the ship's heading (`scenes/core/hitscanBeam`), deals exactly 1 damage
 * to the first entity it intercepts where it stops, and renders the beam for
 * `duration` seconds. The descriptor carries only data, never behaviour.
 */
export interface HitscanDescriptor {
  /**
   * Total ray length (px) travelled before the beam stops, wrapping at the
   * arena edges. 240 px at level 0 — a quarter of the 960 px arena width
   * (AH-0MW10J31B0053E56) — so an unobstructed shot is a short beam rather
   * than a screen-wide line. Weapon leveling grows it through the
   * `bulletLifetime` (range) upgrade.
   */
  length: number;
  /** Seconds the resolved beam stays visible after launch (AC4). */
  duration: number;
  /**
   * Probability (0–1) that a shot is aimed at the **nearest living enemy**
   * instead of a uniform 360° direction (AH-0MW10J31B0053E56). `0` fires
   * uniformly, `1` always aims (when a living enemy exists); with no living
   * enemy every shot is uniform. Authored as data (`hitscanAimBias` in
   * `src/data/weapons.csv`) so a designer can tune it, and grown with weapon
   * level through the `homing` upgrade curve by `resolveWeaponDefinition`.
   */
  aimBias: number;
}

export interface WeaponDefinition {
  /** Unique weapon ID (e.g. `'cannon'`). */
  id: WeaponId;
  /** Human-readable display name. */
  name: string;
  /**
   * One-line player-facing effect description (GDD §4.4). Rendered by the
   * gym help overlay so help copy cannot drift from the catalogue.
   */
  description: string;
  /**
   * First-class weapon **category** (F1, parent AH-0MXEIDMD40018VSV): the
   * family the weapon belongs to. Exactly one per weapon — never absent and
   * never two — so a feature can never mistake an unclassified weapon for an
   * exempt one. Authored as `category` in `src/data/weapons.csv`.
   */
  category: WeaponCategory;
  /** Relative angle offsets in radians — each fires at `heading + offset`. */
  offsets: ReadonlyArray<number>;
  /**
   * Per-bullet positional offset (px) **perpendicular** to the heading
   * (one per pattern bullet; defaults to 0s). Lets a pattern place
   * parallel bullets side-by-side offset across the direction of travel
   * (e.g. Dual) without changing their flight angles.
   */
  sideOffsets?: ReadonlyArray<number>;
  /**
   * Milliseconds between shots, derived from the authored CSV
   * `subdivisions` cell (`beatPeriodMs / subdivisions`).
   *
   * This is the **legacy nominal** cadence (level-stat quantisation and the
   * hold-full ghost metronome). The **live** fire cadence is the Euclidean
   * ladder resolved by `resolveWeaponPattern` in `utils/weaponLevels.ts`,
   * whose authored data is `src/data/weapon-levels.json`; see
   * {@link DEFAULT_WEAPON_SUBDIVISIONS} and the module header.
   */
  fireRateMs: number;
  /** Bullet colour (Phaser integer). */
  bulletColor: number;
  /** Bullet visual shape. */
  bulletShape: BulletShape;
  /**
   * Elongation multiplier for elongated shapes (line/teardrop/missile/bolt/
   * chevron): the bullet's long axis is `radius × length` px. Absent → the
   * shared shape's default (`DEFAULT_SHAPE_LENGTH` in `bulletVisuals.ts`).
   * Visual metadata only (AH-0MV8228MD009UBF7).
   */
  bulletShapeLength?: number;
  /**
   * Optional neon rim/outline colour (Phaser integer) for shapes that
   * support a rim (disc/shell/teardrop/diamond/spark/ring). Visual metadata
   * only (AH-0MV8228MD009UBF7).
   */
  bulletRim?: number;
  /**
   * Stroke-thickness multiplier for stroked shapes (line/ring/bolt/chevron);
   * `1` uses the default 2 px stroke. Visual metadata only
   * (AH-0MV8228MD009UBF7).
   */
  bulletThickness?: number;
  /** Bullet radius multiplier relative to the default. */
  bulletSize: number;
  /**
   * Additional bullet-radius multiplier granted by **weapon leveling**
   * (parent AH-0MUPMPCB2009J54J). `1`/absent on a base definition; a
   * level-resolved definition carries the level's `bulletSize` upgrade so the
   * shared combat core can grow the bullet without changing the base visual
   * size (AC8).
   */
  levelBulletSize?: number;
  /**
   * Bullet lifetime in seconds. The bullet wraps across all four screen
   * edges while alive and expires once this elapses; effective range is
   * `BULLET_SPEED × bulletLifetime` (AH-0MU960UTE001PTV0).
   */
  bulletLifetime: number;
  /**
   * Base **hit-point budget** a fired bullet may deal before it is consumed
   * (the Railgun's pass-through seam, AH-0MV1BIUSJ0090W92). The bullet spends
   * one budget point per hit point of damage: it passes through the ships it
   * destroys and spends its remaining budget on the ships behind them.
   * `0`/absent means an ordinary single-hit bullet.
   *
   * A bullet's effective budget is this base value plus the weapon's
   * level-resolved `maxHitPoints` upgrade (from `weaponLevels.ts`); the shared
   * combat core tracks already-damaged enemies so each is charged once (see
   * `resolveWeaponDefinition`). The Wave Laser no longer carries a budget —
   * its hitscan beam is fixed at 1 damage and stops at the first intercept
   * (AH-0MVREBUJ5004HDRQ). The Railgun's base budget is **1**
   * (AH-0MVY0A23A009MRK3): a level-0 tracer spends its single hit point on the
   * first enemy it meets and is consumed, so the pass-through is earned from
   * level 1 (budget 2) onward rather than shipped at level 0.
   */
  maxHitPoints?: number;
  /**
   * Base **wall-bounce budget** — how many times a fired bullet reflects off
   * the arena edges before it expires instead of wrapping (Centipede ricochet
   * homage, AH-0MV1BIV5L005NJAI). `undefined`/absent means an ordinary
   * wrapping bullet (the default four-edge wrap). `0` is a degenerate value
   * (expires on the first wall contact).
   *
   * A bullet's effective budget is this base value plus the weapon's
   * level-resolved `bounce` upgrade (from `weaponLevels.ts`), clamped to that
   * variable's spec cap; the shared player-bullet step reflects the velocity
   * component at the edge, decrements the budget, and expires the bullet once
   * the budget is spent (see `resolveWeaponDefinition` and
   * `PlayerBullet.advance`).
   */
  bounce?: number;
  /**
   * Base **split warhead count** — how many radial warheads a fired
   * projectile splits into exactly once, on the first enemy/bullet impact or
   * on lifetime expiry (Missile Command cluster/MIRV homage,
   * AH-0MV1BIVIJ007KYXU). `undefined`/absent means an ordinary bullet that
   * never splits. `0` is a degenerate value (no warheads spawned).
   *
   * A projectile's effective warhead count is this base value grown by the
   * weapon's level-resolved `splitCount` upgrade (from `weaponLevels.ts`),
   * clamped to that variable's finite spec cap; the shared combat-core split
   * seam reads the field and spawns the warheads identically in the game and
   * every gym (see `resolveWeaponDefinition` and
   * `CombatCoreScene.splitProjectile`).
   */
  splits?: number;
  /**
   * Orbit-emitter descriptor — the Gradius Options companion-entity seam
   * (AH-0MV1BIVVK0043TEM). When present the weapon does **not** use its
   * `offsets` pattern: the shared combat core spawns `orbit.pods` satellite
   * pods that orbit the ship and each fires a bullet radially outward along its
   * own orbit direction through the ordinary `PlayerBullet` path. Absent on
   * every conventional weapon.
   *
   * `pods` is the **level-resolved** pod count: {@link resolveWeaponDefinition}
   * grows the base count with the `projectileCount` upgrade, clamped to
   * `OPTIONS_MAX_PODS`, so the game and every gym read one count.
   */
  orbit?: OrbitDescriptor;
  /**
   * Area-of-effect descriptor (absent for conventional weapons). When
   * present the shared combat core dispatches the area effect through the
   * AOE seam rather than treating the shot as an ordinary bullet
   * (parent AH-0MUOOB3OR001V8CD).
   */
  aoe?: AoEDescriptor;
  /**
   * Hitscan-beam descriptor (absent for every other weapon). When present the
   * shot resolves as an instant ray through the shared `scenes/core/
   * hitscanBeam` seam instead of spawning a travelling bullet
   * (AH-0MVREBUJ5004HDRQ; wave laser only).
   */
  hitscan?: HitscanDescriptor;
  /**
   * Optional short fading trail drawn behind the bullet in flight
   * (AH-0MV8228YW0050IXS). Value is the tail length as a multiplier of the
   * bullet radius, measured behind the shape's trailing edge. The shared
   * bullet-shape seam draws a tapering fade when present; absent → no trail.
   * Visual metadata only — never affects flight.
   */
  bulletTrail?: number;
  /**
   * Optional animated exhaust-flame length, as a multiplier of the bullet
   * radius (AH-0MV822B1B0048UZT). Drawn as a flickering two-tone flame behind
   * the missile's tail through the shared bullet-shape seam; the flame length
   * shimmers with the bullet's elapsed time so a missile reads as powered in
   * flight. Absent → no flame (the default for every non-missile weapon).
   * Visual metadata only — never affects flight.
   */
  bulletFlame?: number;
  /**
   * Optional clean launch-cue VFX spawned at the muzzle when this weapon
   * fires (AH-0MV8228YW0050IXS). The shared combat core spawns it once per
   * shot through the shared spawn path, so the game and every gym show the
   * same flash. Absent → no muzzle flash.
   */
  muzzleFlash?: MuzzleFlashSpec;
  /**
   * Optional distinct impact feedback for when this weapon's shot connects
   * (AH-0MV8228YW0050IXS): a coloured impact flash plus a baked hit cue,
   * resolved through the shared impact seam. Absent → the generic impact
   * flash with no per-weapon hit sound.
   */
  impactFx?: ImpactFxSpec;
}

/**
 * Muzzle-flash VFX spec (AH-0MV8228YW0050IXS) — the clean launch cue a
 * weapon shows at the ship when it fires. Consumed by the shared muzzle-FX
 * helper (`src/vfx/muzzleFlash.ts`) through the shared combat-core spawn
 * path.
 */
export interface MuzzleFlashSpec {
  /** Flash colour (Phaser integer). */
  color: number;
  /** Flash core radius (px). */
  radius: number;
  /** Flash fade duration (seconds). */
  duration: number;
}

/**
 * Per-weapon impact-feedback spec (AH-0MV8228YW0050IXS) — the distinct
 * flash + hit sound that plays when this weapon's shot connects, resolved
 * through the shared impact seam in `CombatScene`. The cue is a baked
 * ToneForge cue export name from `src/audio/effects.ts`.
 */
export interface ImpactFxSpec {
  /** Impact flash colour (Phaser integer). */
  color: number;
  /** Impact flash radius (px). */
  radius: number;
  /** Impact flash duration (seconds). */
  duration: number;
  /** Baked ToneForge impact cue export name (e.g. `playCannonImpactSound`). */
  cue: string;
  /**
   * Optional impact **shape** discriminator (AH-0MWL88YYO0053DWH).
   *
   * Absent means `'circle'`, so every shipped per-weapon spec is unchanged and
   * renders exactly as before. The hex-matchup state specs below add a shape
   * so effective/resisted feedback is distinguishable **without colour** (the
   * repo's colour-vision-deficiency policy) — a bright shard burst for an
   * effective hit, a dull spall ring for a resisted one.
   */
  shape?: ImpactFxShape;
}

/**
 * Impact-flash shape (AH-0MWL88YYO0053DWH). `'circle'` is today's per-weapon
 * flash; `'shard'` is the bright critical burst and `'spall'` the dull resisted
 * ring, so the three matchup states are separable with colour removed.
 */
export type ImpactFxShape = 'circle' | 'shard' | 'spall';

/**
 * The bright, sharp **effective** impact spec (AH-0MWL88YYO0053DWH) — the B
 * presentation half of producer decision Q1 = A + B.
 *
 * Deliberately differs from every neutral per-weapon spec in **shape as well
 * as colour**: a larger, hotter flash drawn as a shard burst. Its cue is the
 * dedicated baked `playMatchupEffectiveImpactSound` (played at the raised
 * playback rate in `MATCHUP_IMPACT_STATE_CUES`), never a re-bake of the
 * weapon's own cue.
 */
export const MATCHUP_EFFECTIVE_IMPACT_FX: ImpactFxSpec = {
  color: 0xfff6cc,
  radius: 13,
  duration: 0.2,
  cue: 'playMatchupEffectiveImpactSound',
  shape: 'shard',
};

/**
 * The dull, grey **resisted** impact spec (AH-0MWL88YYO0053DWH) — the wrong
 * tool must look like it *clanged off armour*, never like a broken gun.
 *
 * A small, short-lived spall ring (no bright filled core), distinct in shape
 * and colour from the effective burst, with the dedicated baked
 * `playMatchupResistedImpactSound` played at a lowered playback rate.
 */
export const MATCHUP_RESISTED_IMPACT_FX: ImpactFxSpec = {
  color: 0x8a8f99,
  radius: 8,
  duration: 0.22,
  cue: 'playMatchupResistedImpactSound',
  shape: 'spall',
};

/**
 * Resolves the impact spec for a weapon's shot in one matchup state
 * (AH-0MWL88YYO0053DWH).
 *
 * `neutral` returns `base` **unchanged and by reference**, so today's
 * per-weapon `impactFx` (and therefore neutral feedback) is byte-identical.
 * `effective` / `resisted` return their published state specs. A `base` that
 * is absent (a weapon with no per-weapon impact metadata) stays absent: the
 * state feedback layers on top of a weapon's own impact identity rather than
 * inventing one.
 *
 * @param base — the weapon's own `impactFx` (may be absent).
 * @param state — the resolved hex matchup verdict for the shot.
 */
export function resolveImpactStateFx(
  base: ImpactFxSpec | undefined,
  state: HexMatchupVerdict,
): ImpactFxSpec | undefined {
  if (base === undefined) return undefined;
  if (state === 'effective') return MATCHUP_EFFECTIVE_IMPACT_FX;
  if (state === 'resisted') return MATCHUP_RESISTED_IMPACT_FX;
  return base;
}

// ── Weapon catalogue ────────────────────────────────────────────────

/**
 * The complete weapon catalogue — cannon plus the three weapon
 * power-ups (spread, dual, rapid).
 *
 * Spread uses a 3-bullet fan (-30°, 0°, +30°). Dual fires 2 bullets
 * perpendicular to the heading (±90°). Rapid fires single bullets fast.
 */
/**
 * ── Weapon strength budget (parent AH-0MVRENEME004FS8T, AC1/AC2) ───────
 *
 * The catalogue's balance intent lives here, beside the numbers it
 * constrains. `utils/weaponStrength.ts` is the **executable** definition of a
 * weapon's output at a given level — the single place the arithmetic lives;
 * `utils/weapons.test.ts` asserts the level-0 budget against the literal
 * pre-change baselines below, and `utils/weaponLevels.test.ts` asserts the
 * level-1 / level-cap ceilings.
 *
 * **Cadence is the live Euclidean ladder** (`resolveWeaponPattern`), not the
 * catalogue's nominal `subdivisions`. AH-0MW23FEDK006BRHK found the level-0
 * trim had only reached the nominal table, re-timed every affected ladder and
 * switched this measurement to the cadence the game actually plays, so the
 * percentages below describe the shipped game.
 *
 * ### Output definition per family
 *
 * - **projectile** weapons — single-target **hits/s**:
 *   `pattern bullets per shot × shots/s`.
 * - **pierce** budget weapons — **hit-point budget × hits/s**
 *   (the railgun's pass-through depth).
 * - **bounce** budget weapons — **bounce depth × hits/s**, i.e.
 *   `(1 + bounce) × shots/s` targets per pellet (the ricochet).
 * - **split** payloads — the missile plus every radial warhead
 *   (`CLUSTER_BASE_WARHEADS` and its level growth) **× hits/s**.
 * - **orbit** (Options) — **pod count × shots/s** (every pod fires once per
 *   trigger).
 * - **AOE** family (nova, mortar, arc) — **coverage area × cadence**:
 *   `radius² × shots/s` in `px²/s` (`π` is a constant scale factor and
 *   cancels in every budget ratio).
 *
 * ### Budget ceilings (producer answers Q1 = A, Q2 = A)
 *
 * - **Level 0:** every **non-cannon** weapon's output is **≤ 60 %** of its
 *   pre-change baseline below, and no non-cannon weapon's single-target
 *   output exceeds **1.5× the cannon's** (the cannon cap takes precedence
 *   where 60 % is still too strong; since the cadence re-time the closest
 *   weapon, `rapid`, sits at 1.44×).
 * - **Level 1:** a resolved weapon's output is **≤ 2.5×** its own level-0
 *   output.
 * - **Level cap (saturated):** **≤ 50 %** of the pre-change saturated output.
 *   The cannon pattern saturated at ≈72 hits/s (9 bullets at 8 shots/s), so
 *   the post-change cap is ≤ 36 hits/s.
 *
 * The ceilings are expressed in code as `WEAPON_STRENGTH_BUDGET`
 * (`utils/weaponStrength.ts`). Where an exact 60 % is not representable on
 * the beat grid / with integer counts, the nearest on-grid value **at or
 * below** the target is used and the realised percentage is pinned per weapon
 * by the committed post-change table in `weapons.test.ts` (`LEVEL0_TRIMMED`)
 * and documented in GDD §4.4.2.
 *
 * ### Pre-change level-0 baselines (frozen fixture, never re-derived)
 *
 * Measured from the catalogue at the epic intake (80 BPM beat grid,
 * `DEFAULT_WEAPON_SUBDIVISIONS` × pattern count × hit budget), relative to the
 * cannon. These literal numbers are committed as the test fixture in
 * `weapons.test.ts`; the cannon row is **frozen** (its level-0 values may
 * never change).
 *
 * | Weapon | Pattern at L0 | Shots/s | Output | × cannon |
 * |---|---|---|---|---|
 * | cannon (frozen) | 1 bullet | 2.67 | 2.67 hits/s | 1.00× |
 * | spread | 3-bullet fan ±30° | 1.33 | 4.00 hits/s | 1.50× |
 * | dual | 2 parallel bullets | 1.33 | 2.67 hits/s | 1.00× |
 * | rapid | 1 bullet, 6/beat | 8.00 | 8.00 hits/s | 3.00× |
 * | wave_laser | 1 beam (2 HP then) | 1.33 | 2.67 hits/s | 1.00× |
 * | ricochet | 1 pellet, 2 wall bounces | 1.33 | 4.00 hits/s | 1.50× |
 * | cluster | missile + 2 warheads | 0.67 | 2.00 hits/s | 0.75× |
 * | options | 2 orbiting pods | 1.33 | 2.67 hits/s | 1.00× |
 * | nova | AOE ring, 45 px | 0.33 | 675 px²/s | role-defined |
 * | mortar | AOE, 35 px, random point | 0.67 | 817 px²/s | role-defined |
 * | arc | AOE + chain, 60 px | 1.33 | 4800 px²/s | role-defined |
 * | rear_guard | 1 backward bullet | 2.67 | 2.67 hits/s | 1.00× |
 * | broadside | 2 perpendicular bullets | 0.67 | 1.33 hits/s | 0.50× |
 * | railgun | 1 tracer (5 HP then) | 0.33 | 1.67 hits/s | 0.63× |
 * | shard_swarm | 5-shard fan ±15° | 1.33 | 6.67 hits/s | 2.50× |
 * | heavy_slug | 1 oversized slug | 0.67 | 0.67 hits/s | 0.25× |
 *
 * The wave-laser and railgun rows are the intake measurement (a 2 HP beam and
 * a 5 HP budget); both budgets were lowered afterwards by their own work items
 * (AH-0MVREBUJ5004HDRQ, AH-0MVY0A23A009MRK3), so their shipped output already
 * sits below the ceiling. Baselines are frozen history — they are never
 * re-derived from the shipped data, or a regression in the catalogue would be
 * invisible.
 *
 * Weapons are **cumulative**, so a run's total output is the sum of every
 * active weapon plus the cannon — a single pick is not the unit of power.
 *
 * This literal is the **code fallback** for the data-driven catalogue
 * (AH-0MW0Q1EYJ007RRFI): the runtime {@link WEAPON_CATALOGUE} is built from the
 * parsed `src/data/weapons.csv` + `src/data/weapon-patterns.csv` and only
 * reads an entry here when that weapon's CSV row is missing or invalid.
 */
export const DEFAULT_WEAPON_CATALOGUE: Record<WeaponId, WeaponDefinition> = {
  cannon: {
    id: 'cannon',
    name: 'Cannon',
    description: 'Permanent default weapon — one bullet straight ahead.',
    category: 'exempt',
    offsets: [0],
    fireRateMs: WEAPON_CANNON_FIRE_RATE,
    bulletColor: BULLET_COLORS.cannon,
    // The Cannon shot is a compact neon disc: a white-hot neon rim around
    // the cyan core makes the plain fill read as a bright compact disc
    // (AH-0MV8228YW0050IXS). Visual metadata only — same disc shape as
    // before, no behaviour change.
    bulletShape: 'circle',
    bulletRim: 0xffffff,
    // Short fading trail behind the disc, drawn through the shared seam
    // (AH-0MV8228YW0050IXS).
    bulletTrail: 3.5,
    // Clean muzzle flash at the ship when the cannon fires (shared spawn
    // path — AH-0MV8228YW0050IXS).
    muzzleFlash: { color: BULLET_COLORS.cannon, radius: 7, duration: 0.12 },
    // Distinct cyan impact flash + baked hit cue when the shot connects
    // (shared impact seam — AH-0MV8228YW0050IXS).
    impactFx: {
      color: BULLET_COLORS.cannon,
      radius: 9,
      duration: 0.16,
      cue: 'playCannonImpactSound',
    },
    bulletSize: 1,
    bulletLifetime: WEAPON_BULLET_LIFETIME.cannon,
  },
  spread: {
    id: 'spread',
    name: 'Spread',
    description: 'Adds a 3-bullet fan (−30°/0°/+30°).',
    category: 'rapid',
    offsets: [(-30 * Math.PI) / 180, 0, (30 * Math.PI) / 180],
    fireRateMs: WEAPON_SPREAD_FIRE_RATE,
    bulletColor: BULLET_COLORS.spread,
    // The Spread shot is the catalogue's warm-amber diamond: a small
    // glowing disc-like gem in the spread colour. The shape family stays
    // `diamond` (the roster guard assigns one unique family per weapon — the
    // `disc` family belongs to the cannon), so the "small disc" read comes
    // from the warm neon rim + brief fading trail + soft muzzle/impact
    // (AH-0MV8229B9009DQGA). Visuals-only metadata; flight unchanged.
    bulletShape: 'diamond',
    // Warm amber rim picks the diamond out of the neon field as a compact
    // glowing gem/disc (AH-0MV8229B9009DQGA).
    bulletRim: 0xffdd66,
    // Brief fading trail — three short tapering segments behind the diamond
    // via the shared bullet-shape seam (AH-0MV8229B9009DQGA).
    bulletTrail: 2.2,
    // Soft muzzle flash / launch cue at the ship when the spread fires
    // (shared combat-core spawn path — AH-0MV8229B9009DQGA).
    muzzleFlash: { color: BULLET_COLORS.spread, radius: 7, duration: 0.14 },
    // Distinct amber impact flash + baked hit cue when a spread shot
    // connects (shared impact seam — AH-0MV8229B9009DQGA).
    impactFx: {
      color: BULLET_COLORS.spread,
      radius: 9,
      duration: 0.16,
      cue: 'playSpreadImpactSound',
    },
    bulletSize: 0.8,
    bulletLifetime: WEAPON_BULLET_LIFETIME.spread,
  },
  dual: {
    id: 'dual',
    name: 'Dual',
    description: 'Adds two side-by-side bullets.',
    category: 'rapid',
    // Two parallel bullets, side-by-side across the direction of travel:
    // both fly at heading + 0° but are launched offset perpendicular to
    // the heading by ±DUAL_SIDE_OFFSET px.
    offsets: [0, 0],
    sideOffsets: [-DUAL_SIDE_OFFSET, DUAL_SIDE_OFFSET],
    fireRateMs: WEAPON_DUAL_FIRE_RATE,
    bulletColor: BULLET_COLORS.dual,
    // Two parallel short beams — the Dual reads as side-by-side pulse bars.
    // A slightly chunkier stroke and a short fading wake make the twin bars
    // read as solid pulse bars (never dots), distinctly lighter than the
    // Wave Laser's long piercing beam (AH-0MV8229NM009CZOA). Visual metadata
    // only — flight unchanged.
    bulletShape: 'line',
    bulletShapeLength: 2,
    bulletThickness: 1.6,
    // Short fading trail behind each bar — the twin bars leave a brief
    // magenta wake in flight (AH-0MV8229NM009CZOA).
    bulletTrail: 1.6,
    // Quick launch flash at the ship when the dual fires — short so the
    // fast twin volley stays clean (shared combat-core spawn path,
    // AH-0MV8229NM009CZOA).
    muzzleFlash: { color: BULLET_COLORS.dual, radius: 6, duration: 0.1 },
    // Distinct magenta impact flash + baked twin-snap hit cue when either
    // bar connects (shared impact seam — AH-0MV8229NM009CZOA).
    impactFx: {
      color: BULLET_COLORS.dual,
      radius: 8,
      duration: 0.14,
      cue: 'playDualImpactSound',
    },
    bulletSize: 0.9,
    bulletLifetime: WEAPON_BULLET_LIFETIME.dual,
  },
  rapid: {
    id: 'rapid',
    name: 'Rapid',
    description: 'Adds single bullets at a much higher fire rate.',
    category: 'rapid',
    offsets: [0],
    fireRateMs: WEAPON_RAPID_FIRE_RATE,
    bulletColor: BULLET_COLORS.rapid,
    // The Rapid shot reads as a small, fast staccato flare: the catalogue's
    // `spark` primitive (four-point star, the dedicated rapid-fire flare in
    // `bulletVisuals.ts`) at the smallest 0.7× scale, ringed white-hot so it
    // reads as a compact bright dot/star at 6 shots/beat stream pace
    // (AH-0MV822A03006UT2P). The `disc` family deliberately stays with the
    // cannon — the roster guard assigns one shape family per weapon, so the
    // "small fast disc" read comes from the white rim + short trail +
    // staccato flash + yellow impact, exactly the spread child's convention
    // (AH-0MV8229B9009DQGA). Visual metadata only — flight unchanged.
    bulletShape: 'spark',
    // White-hot neon rim — the small spark reads as a bright hot core with a
    // white halo at stream pace (AH-0MV822A03006UT2P).
    bulletRim: 0xffffff,
    // Short fading trail — brief, so the staccato stream stays clean instead
    // of painting long smears (shared trail seam, AH-0MV822A03006UT2P).
    bulletTrail: 1.8,
    // Staccato muzzle flash / launch cue — short and crisp (the shortest in
    // the catalogue) so rapid volleys stay readable (shared combat-core
    // spawn path — AH-0MV822A03006UT2P).
    muzzleFlash: { color: BULLET_COLORS.rapid, radius: 5, duration: 0.07 },
    // Distinct yellow impact flash + baked rapid-hit cue when a shot connects
    // (shared impact seam — AH-0MV822A03006UT2P).
    impactFx: {
      color: BULLET_COLORS.rapid,
      radius: 7,
      duration: 0.1,
      cue: 'playRapidImpactSound',
    },
    bulletSize: 0.7,
    bulletLifetime: WEAPON_BULLET_LIFETIME.rapid,
  },
  wave_laser: {
    id: 'wave_laser',
    name: 'Wave Laser',
    description:
      'Adds a short red laser beam that fires in a random direction biased toward the nearest enemy and deals 1 damage to the first enemy it hits.',
    category: 'long',
    // A single beam per shot, never a fan or a pair (AC1). Its direction is
    // drawn per shot from the scene RNG, biased toward the nearest enemy,
    // rather than always following the ship's heading (AH-0MW10J31B0053E56).
    offsets: [0],
    fireRateMs: WEAPON_WAVE_LASER_FIRE_RATE,
    bulletColor: BULLET_COLORS.wave_laser,
    // The beam is drawn as a red column along the resolved ray
    // (`vfx/hitscanBeam`); the `line` shape keeps the catalogue-wide visual
    // identity consistent for the roster docs and any bullet-path renderer
    // (AH-0MV8228MD009UBF7).
    bulletShape: 'line',
    bulletShapeLength: 7,
    bulletRim: 0xffffff,
    bulletThickness: 3,
    bulletSize: 1.2,
    bulletLifetime: WEAPON_BULLET_LIFETIME.wave_laser,
    // Hitscan ray (AH-0MVREBUJ5004HDRQ; retuned by AH-0MW10J31B0053E56): the
    // shot resolves instantly, deals 1 damage at the first intercept and
    // stops; with nothing in the way it runs its short 240 px extent, wrapping
    // at the arena edges. Its direction is drawn per shot from the scene RNG —
    // aimed at the nearest enemy with probability `aimBias`, otherwise uniform
    // over 360° — and the bias grows with weapon level. The beam column is
    // visible for 0.3 s. There is no damage budget (fixed 1 damage at every
    // level) and no travelling projectile.
    hitscan: {
      length: WAVE_LASER_BEAM_LENGTH,
      duration: WEAPON_BULLET_LIFETIME.wave_laser,
      aimBias: 0.5,
    },
    // Wide red muzzle flash / launch cue at the ship when the wave laser
    // fires — a substantial burst befitting the long beam it launches
    // (AH-0MV822ACO007CEZF). The flash is wider than the cannon's to match
    // the beam identity.
    muzzleFlash: { color: BULLET_COLORS.wave_laser, radius: 12, duration: 0.15 },
    // Distinct red impact flash + baked hit cue where the beam stops
    // (shared impact seam — AH-0MV822ACO007CEZF).
    impactFx: {
      color: BULLET_COLORS.wave_laser,
      radius: 12,
      duration: 0.18,
      cue: 'playWaveLaserImpactSound',
    },
  },
  ricochet: {
    id: 'ricochet',
    name: 'Ricochet',
    description:
      'Adds edge-bouncing shots that ricochet off the arena walls.',
    category: 'long',
    // A single aimed pellet along the ship's heading; it reflects at the edges.
    offsets: [0],
    fireRateMs: WEAPON_RICOCHET_FIRE_RATE,
    bulletColor: BULLET_COLORS.ricochet,
    bulletShape: 'teardrop',
    bulletSize: 0.8,
    bulletLifetime: WEAPON_BULLET_LIFETIME.ricochet,
    // Short fading trail behind the teardrop, drawn through the shared seam
    // (AH-0MV8228YW0050IXS).
    bulletTrail: 2,
    // Neon rim around the teardrop body — makes the green pellet pop.
    bulletRim: 0xffffff,
    // Clean muzzle flash at the ship when the ricochet fires (shared spawn
    // path — AH-0MV8228YW0050IXS).
    muzzleFlash: { color: BULLET_COLORS.ricochet, radius: 7, duration: 0.12 },
    // Distinct green impact flash + baked hit cue on wall bounce and enemy
    // hit (shared impact seam — AH-0MV8228YW0050IXS).
    impactFx: {
      color: BULLET_COLORS.ricochet,
      radius: 9,
      duration: 0.16,
      cue: 'playRicochetImpactSound',
    },
    // Base wall-bounce budget: the pellet reflects off two walls before it
    // expires on the next contact. The `bounce` level variable grows it
    // toward the spec cap (4).
    bounce: 2,
  },
  cluster: {
    id: 'cluster',
    name: 'Cluster Missile',
    description:
      'Adds a missile that splits into a radial cluster of warheads.',
    category: 'long',
    // A single aimed missile along the ship's heading; it splits once.
    offsets: [0],
    fireRateMs: WEAPON_CLUSTER_FIRE_RATE,
    bulletColor: BULLET_COLORS.cluster,
    bulletShape: 'missile',
    bulletSize: 0.9,
    bulletLifetime: WEAPON_BULLET_LIFETIME.cluster,
    // In-flight identity (AH-0MV822B1B0048UZT): a small missile with a
    // flickering exhaust flame, a white-hot neon rim and a short fading
    // smoke trail. All visual metadata — flight (speed, lifetime, splits)
    // is unchanged.
    bulletFlame: 1.6,
    bulletTrail: 2.4,
    bulletRim: 0xffffff,
    // Launch puff at the ship when the cluster missile fires (shared spawn
    // path — AH-0MV8228YW0050IXS): the clean muzzle flash the shared helper
    // draws reads as the missile's launch smoke puff.
    muzzleFlash: { color: BULLET_COLORS.cluster, radius: 9, duration: 0.16 },
    // Distinct hot-pink impact flash + baked hit cue when a shell connects
    // (shared impact seam — AH-0MV8228YW0050IXS).
    impactFx: {
      color: BULLET_COLORS.cluster,
      radius: 10,
      duration: 0.18,
      cue: 'playClusterImpactSound',
    },
    // Base split payload: the missile bursts into two radial warheads on the
    // first impact/expiry. The shared split seam fans them perpendicular to
    // the heading (90°/270° at this base count) and the `splitCount` level
    // variable grows the warhead count toward its spec cap (3), dividing the
    // full 360° circle evenly at every level.
    splits: CLUSTER_BASE_WARHEADS,
  },
  options: {
    id: 'options',
    name: 'Options',
    description:
      'Adds orbiting satellite pods that each fire radially outward, in the direction of the orb.',
    category: 'rapid',
    // The orbit descriptor drives pod firing; the single `[0]` offset is a
    // harmless fallback (the shared core never reads the pattern for an
    // orbit weapon).
    offsets: [0],
    fireRateMs: WEAPON_OPTIONS_FIRE_RATE,
    bulletColor: BULLET_COLORS.options,
    bulletShape: 'chevron',
    // In-flight identity (AH-0MV822BDN008IYL6): a small angular pod shot —
    // the shared seam's `chevron` family (the catalogue assigns this unique
    // family to the Options, so its shots read as pod darts, never as the
    // main gun's disc) — with its own pale-aqua neon rim (its own tint, light
    // against the main gun's cyan disc), and a short faint fading trail.
    // All visual metadata; the orbit/fire behaviour is unchanged.
    bulletRim: 0xd9fff2,
    // Light trail behind the pod shot — short and faint so the six-pod
    // rotating volley stays readable (shared bullet-trail seam).
    bulletTrail: 2.0,
    // Clean aqua launch flash / launch cue at the ship when the Options
    // volley fires (shared combat-core spawn path — the same VFX every
    // weapon shows at its muzzle).
    muzzleFlash: { color: BULLET_COLORS.options, radius: 6, duration: 0.12 },
    // Distinct aqua impact flash + baked hit cue when a pod shot connects
    // (shared impact seam), so the escort's hits read and sound distinct
    // from the main gun.
    impactFx: {
      color: BULLET_COLORS.options,
      radius: 8,
      duration: 0.15,
      cue: 'playOptionsImpactSound',
    },
    // Smaller than the cannon's bullet: the pods multiply firepower rather
    // than matching the main gun.
    bulletSize: 0.8,
    bulletLifetime: WEAPON_BULLET_LIFETIME.options,
    // Two pods by default; the `projectileCount` level variable adds one pod
    // each, clamped to OPTIONS_MAX_PODS by resolveWeaponDefinition.
    orbit: {
      pods: OPTIONS_BASE_PODS,
      radius: OPTIONS_ORBIT_RADIUS,
    },
  },
  nova: {
    id: 'nova',
    name: 'Nova',
    description:
      'AOE: an expanding ring around the ship damages every enemy and clears bullets within its radius.',
    category: 'area',
    // The onFire ring resolves at the ship; no travelling bullet is spawned.
    offsets: [0],
    fireRateMs: WEAPON_NOVA_FIRE_RATE,
    bulletColor: BULLET_COLORS.nova,
    bulletShape: 'ring',
    // Fire feel (AH-0MV822BPT002GF17): a bright pale-cyan launch flash at the
    // ship when the ring shockwave expands — the shared combat-core muzzle
    // flash path drives it from this metadata, so the game and every gym
    // show the same launch cue. The ring shockwave itself is the expanding
    // onFire AOE VFX (`spawnNovaRing` via the shared AOE seam), and the
    // baked nova impact cue plays the instant the ring expands (impact
    // through the shared AOE VFX path). All visual/feel metadata only.
    muzzleFlash: { color: BULLET_COLORS.nova, radius: 10, duration: 0.16 },
    bulletSize: 1.2,
    bulletLifetime: WEAPON_BULLET_LIFETIME.nova,
    aoe: {
      trigger: 'onFire',
      radius: AOE_RADII.nova,
      damagesEnemies: true,
      clearsEnemyBullets: true,
    },
  },
  mortar: {
    id: 'mortar',
    name: 'Mortar',
    description:
      'AOE: detonates at a random point within range, damaging enemies and clearing bullets in a blast.',
    category: 'area',
    offsets: [0],
    fireRateMs: WEAPON_MORTAR_FIRE_RATE,
    bulletColor: BULLET_COLORS.mortar,
    // In-flight identity (AH-0MV822C250051OVN): the catalogue's `shell`
    // primitive — a two-tone round shell with a hot core — is the Mortar's
    // unique shape family (assigned to no other weapon), so each shot reads
    // as an arcing shell rather than the main gun's disc. The arcing shell
    // identity is carried as the weapon's declared visual in the roster and
    // drawn as a wispy arcing trail + bright blast flash through the shared
    // AOE detonation seam (`spawnMortarBurst`). All visual metadata; the
    // instant onRandom resolution, range, damage and fire cadence are
    // unchanged.
    bulletShape: 'shell',
    // Fire feel (AH-0MV822C250051OVN): a hot deep-orange launch flash at the
    // ship when the shell fires — the shared combat-core muzzle-flash path
    // drives it from this metadata, so the game and every gym show the same
    // launch cue.
    muzzleFlash: { color: BULLET_COLORS.mortar, radius: 9, duration: 0.16 },
    bulletSize: 1.1,
    bulletLifetime: WEAPON_BULLET_LIFETIME.mortar,
    aoe: {
      trigger: 'onRandom',
      radius: AOE_RADII.mortar,
      damagesEnemies: true,
      clearsEnemyBullets: true,
      projectileSpeed: 180,
    },
  },
  arc: {
    id: 'arc',
    name: 'Arc',
    description:
      'AOE: a chaining bolt strikes the nearest enemy and arcs to nearby targets, clearing bullets along the path.',
    category: 'area',
    // The onFire chain resolves immediately; no travelling bullet.
    offsets: [0],
    fireRateMs: WEAPON_ARC_FIRE_RATE,
    bulletColor: BULLET_COLORS.arc,
    bulletShape: 'bolt',
    // Fire feel (AH-0MV822CE7004MQ14): a bright electric-purple launch flash
    // at the ship when the bolt fires — the shared combat-core muzzle-flash
    // path drives it from this metadata, so the game and every gym show the
    // same launch cue. The bolt itself (jagged lightning between targets) is
    // drawn by the shared chain VFX (`spawnArcChain`) through the shared AOE
    // seam.
    muzzleFlash: { color: BULLET_COLORS.arc, radius: 10, duration: 0.16 },
    // Connect feedback (AH-0MV822CE7004MQ14): a distinct electric impact
    // flash at each chained target plus the newly baked arc impact cue,
    // routed through the shared impact seam so the game and every gym
    // connect identically. Visual/feel metadata only — the instant onFire
    // chain resolution, damage, bullet clearing and cadence are unchanged.
    impactFx: {
      color: BULLET_COLORS.arc,
      radius: 9,
      duration: 0.16,
      cue: 'playArcImpactSound',
    },
    bulletSize: 0.9,
    bulletLifetime: WEAPON_BULLET_LIFETIME.arc,
    aoe: {
      trigger: 'onFire',
      radius: AOE_RADII.arc,
      damagesEnemies: true,
      clearsEnemyBullets: true,
      chains: 2,
    },
  },
  // ── New area weapon (F3, parent AH-0MXEIDMD40018VSV) ─────────────
  //
  // An `onFire` expanding ground-wave ring centred on the ship: a larger
  // radius than Nova for the same low 1-hit damage, so it trades pinpoint
  // coverage for area denial. Low-register bass-drum feel.
  quake: {
    id: 'quake',
    name: 'Quake',
    description:
      'AOE: an expanding ground-wave ring around the ship damages every enemy and clears bullets within its larger radius.',
    category: 'area',
    // The onFire ring resolves at the ship; no travelling bullet is spawned.
    offsets: [0],
    fireRateMs: WEAPON_QUAKE_FIRE_RATE,
    bulletColor: BULLET_COLORS.quake,
    // In-flight identity: the shared `pulse-ring` primitive (a slow wide
    // pulse ring) reads as a ground wave rather than Nova's plain `ring`.
    bulletShape: 'pulse-ring',
    // Low-register launch flash at the ship when the ground wave expands —
    // the shared combat-core muzzle-flash path drives it from this metadata,
    // so the game and every gym show the same launch flash.
    muzzleFlash: { color: BULLET_COLORS.quake, radius: 11, duration: 0.16 },
    bulletSize: 1.3,
    bulletLifetime: WEAPON_BULLET_LIFETIME.quake,
    aoe: {
      trigger: 'onFire',
      radius: AOE_RADII.quake,
      damagesEnemies: true,
      clearsEnemyBullets: true,
    },
  },
  // ── New area weapon (F4, parent AH-0MXEIDMD40018VSV) ─────────────
  //
  // An `onRandom` pair of small detonations sampled within range, mirroring
  // the Mortar seam but two low-damage blasts. Low-register bass-drum feel.
  depth_charge: {
    id: 'depth_charge',
    name: 'Depth Charge',
    description:
      'AOE: two small detonations at random points within range, each damaging enemies and clearing bullets in a small blast.',
    category: 'area',
    // Two pattern bullets = two detonations per shot through the shared
    // onRandom seam (which fires one detonation per pattern offset).
    offsets: [0, 0],
    fireRateMs: WEAPON_DEPTH_CHARGE_FIRE_RATE,
    bulletColor: BULLET_COLORS.depth_charge,
    // In-flight identity: the shared `warhead` primitive (a falling shell
    // with a fiery tail) reads as a depth-charge canister, distinct from
    // Mortar's plain `shell`.
    bulletShape: 'warhead',
    // Low-register launch flash at the ship when the pair fires — the shared
    // combat-core muzzle-flash path drives it from this metadata, so the game
    // and every gym show the same launch flash.
    muzzleFlash: { color: BULLET_COLORS.depth_charge, radius: 8, duration: 0.14 },
    bulletSize: 0.9,
    bulletLifetime: WEAPON_BULLET_LIFETIME.depth_charge,
    aoe: {
      trigger: 'onRandom',
      radius: AOE_RADII.depth_charge,
      damagesEnemies: true,
      clearsEnemyBullets: true,
      projectileSpeed: 180,
    },
  },
  // ── Net-new weapons (epic AH-0MVCC8XSS007P01Z) ────────────────────
  //
  // AH-0MVCRC52P001YIPW adds five net-new weapons beyond the original 11.
  // They are ordinary catalogue weapons reachable through the normal
  // hold-full choice and field drop paths (there is no run-scoped unlock
  // gate), but they are not members of the starting drop rotation, so
  // `WEAPON_DROP_ORDER` deliberately still cycles spread → dual → rapid.
  // Every one uses an existing shared firing seam (pattern offsets / damage
  // budget), so the game and every gym fire them through identical core code.
  rear_guard: {
    id: 'rear_guard',
    name: 'Rear Guard',
    description: 'Adds a backward shot that covers the ship\u2019s tail.',
    category: 'exempt',
    // A single shot directly behind the heading — the catalogue's only
    // rearward weapon, complementing the forward-facing cannon family.
    offsets: [Math.PI],
    fireRateMs: WEAPON_REAR_GUARD_FIRE_RATE,
    bulletColor: BULLET_COLORS.rear_guard,
    // A compact trailing pellet, distinct from every other weapon's shape.
    bulletShape: 'pellet',
    bulletRim: 0xffd0e0,
    bulletTrail: 1.6,
    bulletSize: 0.9,
    bulletLifetime: WEAPON_BULLET_LIFETIME.rear_guard,
    // Launch cue (AH-0MVV0WN96007TU9J): a compact rose flash at the hull. The
    // Rear Guard is a single rearward pellet, so its launch pop stays smaller
    // and shorter than the Cannon's 7 px / 0.12 s forward flash — it reads as
    // a muted push behind the ship rather than a second forward shot. Spawned
    // by the shared combat-core muzzle-flash path from this metadata, so the
    // game and every gym show the same launch cue with no per-scene code.
    // Visual metadata only.
    muzzleFlash: {
      color: BULLET_COLORS.rear_guard,
      radius: 6,
      duration: 0.11,
    },
    // Connect feedback (AH-0MVV0WN96007TU9J): a rose impact flash plus the
    // baked soft rose pop, routed through the shared impact seam so a Rear
    // Guard connect no longer falls back to the generic warm-white flash with
    // no hit sound. Shorter and softer than the Cannon's 9 px / 0.16 s crack,
    // matching the single compact pellet. Visual/feel metadata only — the
    // rearward offset, cadence, lifetime and bullet identity are unchanged.
    impactFx: {
      color: BULLET_COLORS.rear_guard,
      radius: 8,
      duration: 0.13,
      cue: 'playRearGuardImpactSound',
    },
  },
  broadside: {
    id: 'broadside',
    name: 'Broadside',
    description: 'Adds two shots perpendicular to the heading (left and right).',
    category: 'exempt',
    // A perpendicular pair — no forward shot at all, so the weapon is a
    // distinct tactical trade (wide coverage, no nose coverage).
    offsets: [(-90 * Math.PI) / 180, (90 * Math.PI) / 180],
    fireRateMs: WEAPON_BROADSIDE_FIRE_RATE,
    bulletColor: BULLET_COLORS.broadside,
    // Sleek darts read as the sideways lances leaving the hull.
    bulletShape: 'dart',
    bulletShapeLength: 2.4,
    bulletThickness: 1.4,
    bulletTrail: 1.4,
    bulletSize: 0.9,
    bulletLifetime: WEAPON_BULLET_LIFETIME.broadside,
    // Launch cue (AH-0MVV0WNOX0078G9G): a teal flash at the hull sized for the
    // perpendicular pair — 9 px, wider than the Cannon's 7 px forward pop (and
    // inside the shipped 5–12 px ceiling), so the launch reads as a wide
    // two-sided gesture. The two-sided read comes from the baked fire cue's
    // opposing sweeps plus this wide radius, not from a second spawn hook: the
    // shared combat-core muzzle-flash path spawns exactly one flash per shot
    // input from this metadata, so the game and every gym show the same launch
    // cue with no per-scene code. Visual metadata only.
    muzzleFlash: {
      color: BULLET_COLORS.broadside,
      radius: 9,
      duration: 0.12,
    },
    // Connect feedback (AH-0MVV0WNOX0078G9G): a teal impact flash plus the
    // baked short teal dart tick, routed through the shared impact seam so a
    // Broadside connect no longer falls back to the generic warm-white flash
    // with no hit sound. The short 0.12 s fade keeps a left/right pair
    // connecting in the same frame readable as one hit without adding a new
    // throttle (the shipped per-cue voice limiter covers the audio side).
    // Visual/feel metadata only — the perpendicular offsets, cadence, lifetime
    // and bullet identity are unchanged.
    impactFx: {
      color: BULLET_COLORS.broadside,
      radius: 8,
      duration: 0.12,
      cue: 'playBroadsideImpactSound',
    },
  },
  railgun: {
    id: 'railgun',
    name: 'Railgun',
    description:
      'Adds a slow, long-range tracer that pierces a line once it is upgraded.',
    category: 'long',
    // A single aimed shot along the heading, the slowest and heaviest cadence
    // in the catalogue; the shared damage-budget curve is what grows it from a
    // heavy single shot into a line piercer.
    offsets: [0],
    fireRateMs: WEAPON_RAILGUN_FIRE_RATE,
    bulletColor: BULLET_COLORS.railgun,
    // A long bright tracer reads as the rail's streak.
    bulletShape: 'tracer',
    bulletShapeLength: 8,
    bulletRim: 0xe0f0ff,
    bulletThickness: 2.2,
    bulletTrail: 4.5,
    bulletSize: 1.15,
    bulletLifetime: WEAPON_BULLET_LIFETIME.railgun,
    // Base damage budget of 1 (AH-0MVY0A23A009MRK3): the tracer spends its
    // single hit point on the first enemy it meets and is consumed, so a
    // level-0 rail is a precise, heavy single shot. The shared `maxHitPoints`
    // curve grants the first extra hit point at level 1 (budget 2), which is
    // when the line-piercing begins; the slow cadence pays for the depth.
    maxHitPoints: 1,
    // Launch cue (AH-0MVQ6C1YL003HU9K): a heavy sky-blue flash at the hull when
    // the shot leaves the rail — larger than the cannon's pop and smaller than
    // the wave laser's wide flare. The shared combat-core muzzle-flash path
    // spans it from this metadata, so the game and every gym show the same
    // launch cue with no per-scene code. Visual metadata only.
    muzzleFlash: { color: BULLET_COLORS.railgun, radius: 10, duration: 0.14 },
    // Connect feedback (AH-0MVMIGVCE004VSNA): a sky-blue impact flash sized to
    // the heavy tracer plus the newly baked railgun hit cue, routed through the
    // shared impact seam so the game and every gym connect identically instead
    // of falling back to the generic warm-white flash. Visual/feel metadata
    // only — cadence, offsets, lifetime, speed and the pass-through budget are
    // unchanged.
    impactFx: {
      color: BULLET_COLORS.railgun,
      radius: 10,
      duration: 0.16,
      cue: 'playRailgunImpactSound',
    },
  },
  shard_swarm: {
    id: 'shard_swarm',
    name: 'Shard Swarm',
    description: 'Adds a tight five-shard fan (±15°).',
    category: 'rapid',
    // A narrow five-way fan: denser than spread but with a much tighter arc,
    // so it reads as a shotgun burst rather than a broad fan.
    offsets: [
      (-15 * Math.PI) / 180,
      (-7.5 * Math.PI) / 180,
      0,
      (7.5 * Math.PI) / 180,
      (15 * Math.PI) / 180,
    ],
    fireRateMs: WEAPON_SHARD_SWARM_FIRE_RATE,
    bulletColor: BULLET_COLORS.shard_swarm,
    // Small angular shards — the swarm's identity in flight.
    bulletShape: 'shard',
    bulletShapeLength: 1.6,
    bulletTrail: 1.2,
    bulletSize: 0.72,
    bulletLifetime: WEAPON_BULLET_LIFETIME.shard_swarm,
    // Launch cue (AH-0MVV0WMTE0007NGS): a lime flash at the hull sized for a
    // five-shard burst — a touch larger than the cannon's single-shot pop so
    // the fan reads as a burst, and well inside the shipped 5–12 px /
    // 0.07–0.16 s band. The shared combat-core muzzle-flash path spawns it
    // from this metadata, so the game and every gym show the same launch cue
    // with no per-scene code. Visual metadata only.
    muzzleFlash: {
      color: BULLET_COLORS.shard_swarm,
      radius: 8,
      duration: 0.12,
    },
    // Connect feedback (AH-0MVV0WMTE0007NGS): a lime impact flash plus the
    // baked glassy shard hit cue, routed through the shared impact seam so a
    // Shard Swarm connect no longer falls back to the generic warm-white flash
    // with no hit sound. The short 0.12 s fade keeps a five-shard volley
    // readable as one hit without adding a new throttle (the shipped per-cue
    // voice limiter covers the audio side). Visual/feel metadata only —
    // cadence, offsets, lifetime and bullet identity are unchanged.
    impactFx: {
      color: BULLET_COLORS.shard_swarm,
      radius: 8,
      duration: 0.12,
      cue: 'playShardSwarmImpactSound',
    },
  },
  heavy_slug: {
    id: 'heavy_slug',
    name: 'Heavy Slug',
    description: 'Adds one huge, slow, long-range slug per shot.',
    category: 'long',
    offsets: [0],
    fireRateMs: WEAPON_HEAVY_SLUG_FIRE_RATE,
    bulletColor: BULLET_COLORS.heavy_slug,
    // The catalogue's heaviest round: a thick shell at the largest scale.
    bulletShape: 'heavy-shell',
    bulletThickness: 3,
    bulletRim: 0xffb0b0,
    bulletTrail: 2.4,
    bulletSize: 1.7,
    bulletLifetime: WEAPON_BULLET_LIFETIME.heavy_slug,
    // Launch cue (AH-0MVV0WO4M001KEDG): the heaviest flash of the set — deep
    // red at the 12 px shipped ceiling (a documented tie with the Wave Laser's
    // 12 px flare; every other weapon is strictly smaller), 0.16 s fade. One
    // flash per shot input via the shared combat-core muzzle-flash path, so
    // the game and every gym show the same launch cue with no per-scene code.
    // Visual metadata only — cadence, offsets, lifetime and bullet identity
    // are unchanged.
    muzzleFlash: {
      color: BULLET_COLORS.heavy_slug,
      radius: 12,
      duration: 0.16,
    },
    // Connect feedback (AH-0MVV0WO4M001KEDG): a deep-red impact flash plus
    // the baked dull thud cue, routed through the shared impact seam so a
    // Heavy Slug connect no longer falls back to the generic warm-white flash
    // with no hit sound. The largest impact radius of the set, at the 12 px
    // ceiling with a 0.16 s fade (epic AC8 — at, never above, the budget).
    // Visual/feel metadata only — the shell's behaviour is unchanged.
    impactFx: {
      color: BULLET_COLORS.heavy_slug,
      radius: 12,
      duration: 0.16,
      cue: 'playHeavySlugImpactSound',
    },
  },
};

// ── Runtime catalogue: CSV source of truth + code fallback ──────────

/**
 * Every valid weapon id, in catalogue order, derived from
 * {@link DEFAULT_WEAPON_CATALOGUE}.
 *
 * The runtime catalogue comes from data, so `Record` key exhaustiveness no
 * longer types the shipped roster. This explicit list (and the literal's
 * `Record<WeaponId, WeaponDefinition>` type) keeps the roster compile-checked:
 * adding an id to the `WeaponId` union without a fallback entry is a type
 * error, and `weaponsCatalogueLoad.test.ts` asserts the runtime ids cover the
 * list.
 */
export const WEAPON_IDS: readonly WeaponId[] = Object.keys(
  DEFAULT_WEAPON_CATALOGUE,
) as WeaponId[];

/** What the module-load CSV parse resolved, and what fell back to code. */
export interface WeaponCatalogueLoadReport {
  /** Ids whose definition came from the parsed CSV. */
  resolvedFromCsv: readonly WeaponId[];
  /** Ids whose CSV row was missing/invalid, resolved from the code default. */
  resolvedFromFallback: readonly WeaponId[];
  /** Flat codec diagnostics (empty for the committed seed). */
  errors: readonly string[];
}

/**
 * The result of parsing the bundled weapon CSVs at module load.
 *
 * Exposed so a boot-time self-check can surface a typo that silently fell back
 * to code, and so tests can prove the CSV — not the TypeScript literal — built
 * the runtime catalogue.
 */
export const WEAPON_CATALOGUE_LOAD_REPORT: WeaponCatalogueLoadReport = {
  resolvedFromCsv: WEAPON_IDS.filter(
    (id) => WEAPON_CSV_DATA.catalogue[id] !== undefined,
  ),
  resolvedFromFallback: WEAPON_IDS.filter(
    (id) => WEAPON_CSV_DATA.catalogue[id] === undefined,
  ),
  errors: [...WEAPON_CSV_DATA.errors],
};

/**
 * Builds the runtime catalogue: the parsed CSV row per weapon, falling back to
 * {@link DEFAULT_WEAPON_CATALOGUE} for that id only when its row is missing or
 * invalid. Weapons with a valid row stay CSV-driven.
 *
 * The build then runs the runtime invariant guard
 * (`utils/weaponCatalogue.ts`, AH-0MW0Q1FT1002Q6NJ): a weapon whose parsed data
 * violates a roster invariant (off-beat rate, duplicate colour/shape family,
 * out-of-range magnitude) is replaced by its code default, so a hand edit can
 * never ship a broken roster. The fallback applies in every environment — the
 * game and the gyms must run the same roster — and the findings are surfaced
 * in a dev server by `utils/weaponDataDiagnostics.ts`.
 */
function buildWeaponCatalogue(): WeaponCatalogueGuardResult {
  const unguarded = {} as Record<WeaponId, WeaponDefinition>;
  for (const id of WEAPON_IDS) {
    unguarded[id] =
      WEAPON_CSV_DATA.catalogue[id] ?? DEFAULT_WEAPON_CATALOGUE[id];
  }
  return applyWeaponCatalogueGuards(unguarded, DEFAULT_WEAPON_CATALOGUE);
}

const WEAPON_CATALOGUE_BUILD = buildWeaponCatalogue();

/**
 * What the runtime invariant guard found while building the catalogue, and
 * which weapons it repaired from the code default. Empty for the committed
 * seed; a dev-server boot logs every finding once via
 * `utils/weaponDataDiagnostics.ts`.
 */
export const WEAPON_CATALOGUE_INVARIANT_REPORT: WeaponCatalogueInvariantReport =
  WEAPON_CATALOGUE_BUILD.report;

/**
 * The shipped weapon catalogue, built at module load from
 * `src/data/weapons.csv` + `src/data/weapon-patterns.csv` with a per-weapon
 * code fallback. Same exported name and type as before the CSV migration, so
 * every consumer is unchanged.
 */
export const WEAPON_CATALOGUE: Record<WeaponId, WeaponDefinition> =
  WEAPON_CATALOGUE_BUILD.catalogue;

/**
 * The weapon ids in each category, in catalogue order (F1, parent
 * AH-0MXEIDMD40018VSV). Derived from the runtime {@link WEAPON_CATALOGUE} so a
 * designer's CSV edit or a guard fallback cannot leave these lists stale, and
 * because the `Record<WeaponCategory, …>` type makes every category exhaustive.
 *
 * The lists partition {@link WEAPON_IDS}: every weapon appears in exactly one
 * category (`src/data/weaponsCsvSeed.test.ts` pins the partition).
 */
export const WEAPON_CATEGORY_WEAPONS: Readonly<
  Record<WeaponCategory, readonly WeaponId[]>
> = {
  rapid: WEAPON_IDS.filter(
    (id) => WEAPON_CATALOGUE[id].category === 'rapid',
  ),
  long: WEAPON_IDS.filter(
    (id) => WEAPON_CATALOGUE[id].category === 'long',
  ),
  area: WEAPON_IDS.filter(
    (id) => WEAPON_CATALOGUE[id].category === 'area',
  ),
  exempt: WEAPON_IDS.filter(
    (id) => WEAPON_CATALOGUE[id].category === 'exempt',
  ),
};

/**
 * Returns the {@link WeaponCategory} of a catalogue weapon. The single accessor
 * for callers that need a weapon's category (a later feature's dispatch seam),
 * read from the runtime catalogue so it always reflects the shipped CSV.
 */
export function weaponCategory(id: WeaponId): WeaponCategory {
  return WEAPON_CATALOGUE[id].category;
}

/**
 * The SFX register for a weapon's category, or `null` for an `exempt` weapon.
 * Read from the runtime catalogue so a CSV category edit is reflected here.
 */
export function weaponCategoryRegister(
  id: WeaponId,
): WeaponCategoryRegister | null {
  return WEAPON_CATEGORY_REGISTERS[weaponCategory(id)];
}

/**
 * Default shots-per-beat for each weapon, **derived from the parsed
 * `src/data/weapons.csv`** (`subdivisions` column) with a per-weapon fallback
 * to {@link CODE_WEAPON_SUBDIVISIONS}.
 *
 * Deriving the table (rather than hand-maintaining a second literal) means a
 * designer's fire-rate edit is not silently overridden by a stale code
 * default: a changed `subdivisions` cell changes `DEFAULT_RULES.weaponSubdivisions`
 * (`core/rules.ts` seeds from this table) on the next boot. A persisted user
 * override in the rules store still wins at runtime and remains a local,
 * uncommitted setting. These values are the **legacy nominal** cadence — the
 * live fire cadence is the Euclidean ladder (see the module header).
 *
 * A weapon whose authored row the runtime invariant guard rejected runs the
 * code-default definition, so its nominal cadence falls back with it (below);
 * otherwise `weaponFireRateMs` would keep reporting the rejected rate.
 */
export const DEFAULT_WEAPON_SUBDIVISIONS: WeaponSubdivisions =
  resolveDefaultWeaponSubdivisions(
    WEAPON_CATALOGUE_INVARIANT_REPORT.resolvedFromFallback,
  );

/**
 * Builds the nominal subdivision table from the authored CSV cells, restoring
 * the code-default value for every weapon the invariant guard rejected so the
 * nominal surface and the runtime definition cannot disagree.
 */
function resolveDefaultWeaponSubdivisions(
  rejectedIds: readonly WeaponId[],
): WeaponSubdivisions {
  const table: WeaponSubdivisions = {
    ...CODE_WEAPON_SUBDIVISIONS,
    ...WEAPON_CSV_DATA.subdivisions,
  };
  for (const id of rejectedIds) {
    table[id] = CODE_WEAPON_SUBDIVISIONS[id];
  }
  return table;
}

/**
 * Formats the catalogue-load self-check as one actionable message, or `null`
 * when the CSV resolved every weapon with no diagnostics.
 *
 * Kept pure so the dev-only boot warning (`utils/weaponDataDiagnostics.ts`)
 * and its tests share the exact wording a developer sees.
 */
export function formatWeaponCatalogueLoadWarning(
  report: WeaponCatalogueLoadReport,
): string | null {
  if (
    report.resolvedFromFallback.length === 0 &&
    report.errors.length === 0
  ) {
    return null;
  }
  const lines = [
    'Weapon catalogue load self-check: the runtime catalogue did not resolve ' +
      'cleanly from src/data/weapons.csv.',
  ];
  if (report.resolvedFromFallback.length > 0) {
    lines.push(
      `Resolved from the code fallback instead of CSV: ${report.resolvedFromFallback.join(', ')}.`,
    );
  }
  if (report.errors.length > 0) {
    lines.push('CSV diagnostics:', ...report.errors.map((error) => `  ${error}`));
  }
  return lines.join('\n');
}

/**
 * The **Reset** drop — not a weapon itself, but one of the weapon-pool
 * drops: collecting it clears every timed weapon, leaving only the
 * permanent cannon. Given a catalogue-style entry so gym help can show
 * it alongside the weapons with a single source of truth.
 */
export interface ResetDropDefinition {
  /** Drop identifier (`'reset'`). */
  id: 'reset';
  /** Human-readable display name. */
  name: string;
  /** One-line player-facing effect description. */
  description: string;
}

/** The Reset drop entry (GDD §4.4). */
export const RESET_DROP: ResetDropDefinition = {
  id: 'reset',
  name: 'Reset',
  description: 'Clears all timed weapons, leaving only the Cannon.',
};

/**
 * Looks up a weapon definition by ID.
 * @throws Error if the ID is not in the catalogue.
 */
export function getWeaponById(id: WeaponId): WeaponDefinition {
  const def = WEAPON_CATALOGUE[id];
  if (!def) {
    throw new Error(`Unknown weapon: ${id}`);
  }
  return def;
}

// ── Beat-grid invariant ─────────────────────────────────────────────

// The beat-grid predicate lives in the runtime guard's leaf module
// (`utils/weaponCatalogue.ts`) and is re-exported here so every existing
// consumer and test keeps importing it from the catalogue module.
export { isOnBeatGrid } from './weaponCatalogue';

// ── Round-robin drop order ──────────────────────────────────────────

/** The weapon-drop spawn order: spread → dual → rapid (reset handled separately). */
const WEAPON_DROP_ORDER: readonly WeaponId[] = ['spread', 'dual', 'rapid'];

/**
 * Returns a new array with the weapon-drop spawn order (spread → dual → rapid).
 */
export function weaponDropOrder(): WeaponId[] {
  return [...WEAPON_DROP_ORDER];
}

/**
 * Generates a round-robin weapon sequence of the given length.
 * Cycles spread → dual → rapid → spread → …
 *
 * @param count - Total number of spawns to generate.
 * @returns An array of weapon IDs in spawn order.
 */
export function weaponRoundRobin(count: number): WeaponId[] {
  return Array.from({ length: count }, (_, i) => WEAPON_DROP_ORDER[i % WEAPON_DROP_ORDER.length]);
}

// ── Heading math ─────────────────────────────────────────────────────

/**
 * Converts a velocity vector (vx, vy) into a heading in radians
 * (0 = right, positive = clockwise) — the same convention as Phaser's
 * angle system. Uses `atan2(vy, vx)`; zero velocity yields 0.
 *
 * @param vx - Horizontal velocity component.
 * @param vy - Vertical velocity component.
 * @returns Heading angle in radians.
 */
export function headingFromVelocity(vx: number, vy: number): number {
  return Math.atan2(vy, vx);
}

/**
 * Computes the absolute angle for a bullet given the ship's heading and
 * a relative offset: `absoluteAngle = heading + offset`.
 *
 * @param heading - The ship's heading in radians.
 * @param offset - The pattern offset in radians (relative to heading).
 * @returns Absolute angle in radians.
 */
export function absoluteAngle(heading: number, offset: number): number {
  return heading + offset;
}

/**
 * Derives a bullet velocity from an absolute angle and the bullet speed.
 *
 * @param angle - Absolute angle in radians.
 * @param speed - Bullet speed in px/s.
 * @returns Velocity vector { vx, vy }.
 */
export function bulletVelocity(
  angle: number,
  speed: number,
): { vx: number; vy: number } {
  return {
    vx: Math.cos(angle) * speed,
    vy: Math.sin(angle) * speed,
  };
}

/**
 * Converts a heading/angle in degrees to a velocity vector.
 *
 * @param angleDeg - Angle in degrees (0 = right, positive = clockwise).
 * @param speed - Bullet speed in px/s.
 * @returns Velocity vector { vx, vy }.
 */
export function angleToVelocity(
  angleDeg: number,
  speed: number,
): { vx: number; vy: number } {
  return bulletVelocity((angleDeg * Math.PI) / 180, speed);
}

/**
 * Gets bullet creation data for one shot from a weapon at a given
 * heading (radians). Returns the absolute angle (radians) and colour
 * for the bullet at `bulletIndex` in the pattern.
 *
 * @param weapon - The weapon definition.
 * @param heading - The ship's heading in radians.
 * @param bulletIndex - Which bullet in the pattern (0-based).
 * @returns Bullet descriptor, or `null` if out of range.
 */
export interface BulletForShot {
  vx: number;
  vy: number;
  color: number;
  shape: BulletShape;
  /** World-position offset (px) from the ship, applied perpendicular to heading. */
  offsetX: number;
  /** World-position offset (px) from the ship, applied perpendicular to heading. */
  offsetY: number;
}

/**
 * Gets bullet creation data for one shot from a weapon at a given
 * heading (radians). Returns velocity, colour/shape, and the bullet's
 * perpendicular positional offset.
 *
 * @param weapon - The weapon definition.
 * @param heading - The ship's heading in radians.
 * @param bulletIndex - Which bullet in the pattern (0-based).
 * @returns Bullet descriptor, or `null` if out of range.
 */
export function bulletForShot(
  weapon: WeaponDefinition,
  heading: number,
  bulletIndex: number,
): BulletForShot | null {
  if (bulletIndex < 0 || bulletIndex >= weapon.offsets.length) {
    return null;
  }
  const offset = weapon.offsets[bulletIndex];
  const angle = absoluteAngle(heading, offset);
  const vel = bulletVelocity(angle, BULLET_SPEED);
  // Perpendicular unit vector to the heading: (-sin h, cos h).
  const side = weapon.sideOffsets?.[bulletIndex] ?? 0;
  return {
    vx: vel.vx,
    vy: vel.vy,
    color: weapon.bulletColor,
    shape: weapon.bulletShape,
    offsetX: -Math.sin(heading) * side,
    offsetY: Math.cos(heading) * side,
  };
}

/**
 * Gets all bullet creation data for one shot from a weapon at a given
 * heading (radians).
 *
 * @param weapon - The weapon definition.
 * @param heading - The ship's heading in radians.
 * @returns Array of bullet descriptors.
 */
export function allBulletsForShot(
  weapon: WeaponDefinition,
  heading: number,
): BulletForShot[] {
  const result: BulletForShot[] = [];
  for (let i = 0; i < weapon.offsets.length; i++) {
    const bullet = bulletForShot(weapon, heading, i);
    if (bullet) result.push(bullet);
  }
  return result;
}

/**
 * Creates bullet descriptors for the given weapon fired at the ship's
 * current position, with heading in **degrees** (scene-facing helper).
 *
 * @param weapon - The weapon definition.
 * @param headingDeg - The ship's heading in degrees (0 = right, clockwise).
 * @param x - Ship world x position.
 * @param y - Ship world y position.
 * @returns Bullet descriptors ({ x, y, angleDeg, color }).
 */
export function createBulletsFromHeading(
  weapon: WeaponDefinition,
  headingDeg: number,
  x: number,
  y: number,
): Array<{ x: number; y: number; angleDeg: number; color: number }> {
  const headingRad = (headingDeg * Math.PI) / 180;
  return weapon.offsets.map((offset, i) => {
    const angleDeg = headingDeg + (offset * 180) / Math.PI;
    const side = weapon.sideOffsets?.[i] ?? 0;
    return {
      // Position offset perpendicular to the heading (side-by-side bullets).
      x: x - Math.sin(headingRad) * side,
      y: y + Math.cos(headingRad) * side,
      angleDeg,
      color: weapon.bulletColor,
    };
  });
}

// ── Heading fallback ─────────────────────────────────────────────────

/**
 * Computes a heading (radians) from the current velocity, falling back
 * to a default heading when the ship is stationary (speed ≈ 0).
 *
 * @param vx - Current horizontal velocity.
 * @param vy - Current vertical velocity.
 * @param lastHeading - The most recent non-zero heading (fallback).
 * @param defaultHeading - Default heading when no movement history exists (0 = right).
 * @returns A valid heading in radians.
 */
export function computeHeading(
  vx: number,
  vy: number,
  lastHeading: number | null,
  defaultHeading: number = 0,
): number {
  const speed = Math.sqrt(vx * vx + vy * vy);
  if (speed > 0.01) {
    return headingFromVelocity(vx, vy);
  }
  // Ship is stationary — fall back to last heading or the default.
  return lastHeading ?? defaultHeading;
}