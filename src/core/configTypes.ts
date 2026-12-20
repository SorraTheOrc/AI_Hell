/**
 * Shared configuration types (AH-0MTZWZ9TE009CVUA).
 *
 * Leaf module (type-only imports; no runtime imports) so the CSV codec and the
 * Vite plugin can use the config shapes without pulling in `configStore.ts`
 * (whose `?raw` CSV imports would break the Vite config loader).
 */

// Type-only import: `eliteVocabulary.ts` is itself a leaf module (it imports
// nothing at runtime), so this introduces no module cycle.
import type { EliteBehaviour } from './eliteVocabulary';

// ── Enemy shot-pattern / formation-kind enums ──────────────────────

export type EnemyShotPattern =
  | 'none'
  | 'aimed'
  | 'spread'
  | 'radial'
  | 'orbital'
  | 'coordinated';

// Single source of truth for formation kinds lives in `src/utils/formations.ts`
// (`EnemyFormationKind`). Re-exported here so callers can import from either
// place without creating a circular dep (both are leaf modules).
export type EnemyFormationKind =
  | 'v'
  | 'diver'
  | 'rect'
  | 'swarm'
  | 'orbital'
  | 'single'
  | 'march';

// ── Enemy classification enums (AH-0MV29NWI1007NKN7) ───────────────
// Two orthogonal, wave-design-facing groupings that sit above the
// low-level `formationKind` / `shotPattern` axes. They describe each
// archetype's movement/attack role and are consumed by the wave balance
// rules (R1–R4; AH-0MV29XQ0H009P9WP, AH-0MVSE6XIO007BXYM) in
// `src/core/waveBalance.ts`.

/**
 * Coarse behavioural movement class of an enemy archetype
 * (AH-0MV29NWI1007NKN7):
 *
 * - `formation` — coordinated/patterned movement, no independent pursuit.
 * - `diver` — a formation that breaks off into a targeted dive.
 * - `chaser` — homes on the live player.
 * - `patroller` — independent path that may commit to an attack run.
 * - `roamer` — independent trajectory/hazard that ignores the player.
 */
export type EnemyMovementClass =
  | 'formation'
  | 'diver'
  | 'chaser'
  | 'patroller'
  | 'roamer';

/**
 * Coarse behavioural attack class of an enemy archetype
 * (AH-0MV29NWI1007NKN7).
 *
 * **Contact invariant:** every enemy damages the player on contact, so this
 * field describes the archetype's *ranged/special* attack only — `contact`
 * means contact-only (no ranged/special attack), while the others name the
 * ranged/special weapon the archetype uses.
 */
export type EnemyAttackClass =
  | 'contact'
  | 'projectile'
  | 'beam'
  | 'area';

/**
 * JSON-serializable enemy archetype. Only persisted fields are present
 * here; per-entity animation/runtime state (e.g. wiggle phase, dive
 * progress, return phase) is NOT serialized.
 */
export interface EnemyConfig {
  /** Stable, slug key — also the localStorage suffix (lowercase, hyphenated). */
  key: string;
  /** Human-readable name shown in the gym index / editor panel. */
  displayName: string;

  // Formation / placement
  /** Which builder to use from `src/utils/formations.ts`. */
  formationKind: EnemyFormationKind;
  /** Enemy count in the formation. */
  count: number;
  /** Horizontal spacing between formation slots (px). */
  spacingX: number;
  /** Vertical spacing between formation slots (px). */
  spacingY: number;
  /** Rightward drift speed of the formation (px/s). */
  driftSpeed: number;
  /**
   * Horizontal step distance (px) for the `march` formation (Space Invaders
   * archetype, AH-0MV01EDZS0005R20). Neutral for other formations; absent
   * values fall back to `DEFAULT_MARCH_STEP` at the movement site.
   */
  marchStep?: number;
  /**
   * Vertical drop (px) applied on every arena-edge reversal of the `march`
   * formation (Space Invaders archetype, AH-0MV01EDZS0005R20). Neutral for
   * other formations; absent values fall back to `DEFAULT_MARCH_DROP`.
   */
  marchDrop?: number;
  /**
   * Whether this archetype is aware of the playfield seam (the four-edge
   * wrap-around world; AH-0MV9G3DZ9003P7P8). Defaults to **`true`** — the
   * seam-aware behaviour is the out-of-the-box default, so most enemies aim
   * across the shortest wrapped path and fly over an edge instead of being
   * clamped. The classic arcade set pieces opt out explicitly — the `march`
   * seed config and the `centipede` seed-default exclusion both set `false`:
   * Space Invaders reverses and drops at the arena edge, and the Centipede
   * weaves within bounds, so both must keep their bounded, wall-respecting
   * movement. An absent value resolves to `true`; scenes read the resolved
   * flag through the single `BaseEnemy.wrapAware` accessor, never by
   * re-parsing this config.
   */
  wrapAware?: boolean;
  /**
   * Tractor-beam lifetime (ms) for the Galaga capturer archetype
   * (AH-0MV01EFII008298D). Neutral for other archetypes; absent values fall
   * back to `DEFAULT_BEAM_DURATION_MS` at the beam site.
   */
  beamDuration?: number;
  /**
   * Bounded tractor-beam pull speed (px/s) for the Galaga capturer archetype
   * (AH-0MV01EFII008298D). The pull is bounded so the player can always
   * out-thrust it and escape; neutral for other archetypes.
   */
  pullStrength?: number;
  /**
   * Number of grunts released per spawn group by the Robotron homing-horde
   * spawner (AH-0MV01EKTL001NRE6). Neutral for other archetypes; absent
   * values fall back to `HORDE_DEFAULT_GROUP_SIZE` at the spawner site. The
   * horde's total size is the archetype's existing `count`, and its homing
   * speed is the existing `driftSpeed` (see `docs/CLASSIC_ENEMY_RESEARCH.md`
   * §5 difficulty inputs).
   */
  hordeGroupSize?: number;
  /**
   * Seconds between homing-horde spawn groups (AH-0MV01EKTL001NRE6). Neutral
   * for other archetypes; absent values fall back to
   * `HORDE_DEFAULT_SPAWN_INTERVAL_SECONDS` at the spawner site.
   */
  hordeSpawnInterval?: number;
  /**
   * Committed attack-run speed (px/s) for the Defender raider archetype
   * (AH-0MV01EM7U0033W7L). Neutral for other archetypes; absent values fall
   * back to `RAIDER_ATTACK_SPEED` at the movement site. The raider's patrol
   * speed uses the existing `driftSpeed` field.
   */
  attackSpeed?: number;
  /**
   * Distance (px) within which the Defender raider commits to an attack run
   * (AH-0MV01EM7U0033W7L). Neutral for other archetypes; absent values fall
   * back to `RAIDER_COMMIT_RANGE` at the movement site.
   */
  commitRange?: number;
  /**
   * Fixed dive speed (px/s) for the `diver` dive archetype
   * (AH-0MW0TY1AY003TDFC AC3). Neutral for other archetypes; absent values
   * fall back to the code default (320 px/s) at the dive site.
   */
  diveSpeed?: number;
  /**
   * Number of horizontal traffic lanes for the Frogger `lane-traffic`
   * archetype (AH-0MV01EPM40008N8T). Neutral for other archetypes; absent
   * values fall back to `LANE_TRAFFIC_DEFAULT_LANE_COUNT` at the spawner site.
   */
  laneCount?: number;
  /**
   * Vertical gap (px) between traffic lanes for the Frogger `lane-traffic`
   * archetype (AH-0MV01EPM40008N8T). Neutral for other archetypes; absent
   * values fall back to `LANE_TRAFFIC_DEFAULT_LANE_SPACING` at the spawner
   * site. The within-lane gap uses the existing `spacingX` field and the lane
   * speed uses the existing `driftSpeed` field.
   */
  laneSpacing?: number;
  /** Initial base position (px). */
  startX: number;
  startY: number;
  /**
   * Minimum spawn X (px) for this enemy archetype. When `startXMin` differs
   * from `startXMax`, each wave group selects a random base X within
   * `[startXMin, startXMax]`. When they are equal (or absent), the base
   * equals `startX` — preserving the current single-point behaviour.
   */
  startXMin?: number;
  /**
   * Maximum spawn X (px) for this enemy archetype. See {@link startXMin}.
   */
  startXMax?: number;
  /**
   * Minimum spawn Y (px) for this enemy archetype. When `startYMin` differs
   * from `startYMax`, each wave group selects a random base Y within
   * `[startYMin, startYMax]`. When they are equal (or absent), the base
   * equals `startY` — preserving the current single-point behaviour.
   */
  startYMin?: number;
  /**
   * Maximum spawn Y (px) for this enemy archetype. See {@link startYMin}.
   */
  startYMax?: number;

  // Entity health
  /**
   * Hit points before the enemy is destroyed. Data-driven (AH-0MUI820PM0038HS2);
   * defaults to `1` so every single-hit archetype is unchanged. Values must be
   * positive integers — the CSV codec validates and coerces invalid input.
   */
  health: number;

  // Force-field layer (AH-0MVM8GRQ8006HGPK)
  /**
   * Campaign level at which this archetype first gains a force field;
   * `0` means **never shielded**. The neutral default is `0`, so every
   * existing enemy is unshielded (and the shipped campaign is behaviourally
   * unchanged at level 1). Resolved by `enemyForceFieldHits()` in
   * `src/core/enemyForceField.ts`.
   */
  forceFieldStartLevel: number;
  /**
   * Force-field hits when the field first appears (at
   * `forceFieldStartLevel`). The neutral default is `1`; inert while
   * `forceFieldStartLevel` is `0`.
   */
  forceFieldStartHits: number;
  /**
   * Force-field hits at the campaign maximum level (level 10). The neutral
   * default is `1`; inert while `forceFieldStartLevel` is `0`. The resolved
   * value is always clamped to `[0, 5]`.
   */
  forceFieldMaxHits: number;

  // Entity visuals / motion
  /** Body radius / half-size in px. */
  size: number;
  /** Body colour as a 0xRRGGBB number. */
  color: number;
  /** Bullet/body details for the entity type. */
  bulletColor: number;
  bulletSize: number;

  // Shot / bullet behaviour (shared across entity seam)
  shotPattern: EnemyShotPattern;
  /**
   * Enemy weapon id (AH-0MXCCKGLV000DE22, parent AH-0MXBYUK0W004CJVD AC1):
   * resolves to one definition in `src/entities/enemyWeapons.ts` (cadence,
   * projectile construction, telegraph, visual identity, SFX hooks). Validated
   * against the registered weapon ids; an absent/blank cell defaults from the
   * effective `shotPattern` (unknown pattern → `aimed`), and an unknown or
   * custom value (e.g. a stale `Save As` key) falls back safely to `aimed`.
   */
  weaponId?: string;
  /** Milliseconds between volleys (entity-level fire interval). */
  fireInterval: number;
  /** Bullet speed (px/s). */
  bulletSpeed: number;
  /** Bullet lifetime in seconds. */
  bulletLifetime: number;
  /** Burst / radial-spoke count. */
  burstCount: number;
  /** Chance (fraction `0.0`–`1.0`) that an individual enemy fires per cycle. */
  shotProbability: number;

  // Behavioural classification (AH-0MV29NWI1007NKN7)
  /**
   * Coarse behavioural movement class used by the wave balance rules
   * (R1/R2; AH-0MV29XQ0H009P9WP) — one of
   * `formation | diver | chaser | patroller | roamer`. See
   * {@link EnemyMovementClass}. An absent CSV value coerces to `formation`.
   */
  movementClass: EnemyMovementClass;
  /**
   * Coarse behavioural attack class used by the wave balance rules (R3;
   * AH-0MV29XQ0H009P9WP) — one of `contact | projectile | beam | area`. The
   * contact invariant means every enemy still damages the player on contact,
   * so `contact` denotes contact-only. An absent CSV value is derived from
   * the effective `shotPattern` (`none` → `contact`, otherwise
   * `projectile`); see {@link EnemyAttackClass}.
   */
  attackClass: EnemyAttackClass;

  // Elite (anomaly) variant axis (AH-0MWU664T300140IL)
  /**
   * Elite behaviour id — one of the bounded
   * `ELITE_BEHAVIOURS` in `src/core/eliteVocabulary.ts`
   * (`splitter | reinforced | volatile`). Optional: an absent or blank CSV
   * cell is **neutral**, so an ordinary enemy keeps today's behaviour
   * byte-for-byte. An unknown id, or an elite declared on an uncounted
   * hazard archetype, fails loudly when the config is loaded
   * (`configStore.loadEnemyConfig`), never later at spawn.
   */
  eliteBehaviour?: EliteBehaviour;
  /**
   * Extra hit points an elite carries on top of its ordinary `health`
   * (AH-0MWU664T300140IL). Optional and neutral when absent; a present
   * value must be a positive integer in `[1, 3]`, validated loudly at load.
   */
  eliteBonusHp?: number;

  /**
   * Extensible passthrough — future tuning axes can be added here without
   * breaking JSON compatibility. Unknown fields are preserved on merge.
   */
  [extra: string]: unknown;
}

/**
 * Resolved inclusive spawn band for one axis. `min === max` denotes the
 * legacy scalar behaviour (no randomness).
 */
export interface SpawnRange {
  min: number;
  max: number;
}

/**
 * Resolves an enemy archetype's effective spawn range on a single axis.
 *
 * Backward compatibility (AH-0MUKCLXLW0032R67): when the optional `min`/`max`
 * bounds are absent, the scalar `start` value is used for that bound, so
 * callers never need null checks and legacy configs keep spawning at exactly
 * `start`. Reversed bounds (`min > max`) are normalised by swapping so the
 * returned {@link SpawnRange} always satisfies `min <= max`.
 *
 * @param start — scalar legacy base position on this axis (px).
 * @param min — optional configured minimum bound (px).
 * @param max — optional configured maximum bound (px).
 */
export function resolveSpawnRange(
  start: number,
  min: number | undefined,
  max: number | undefined,
): SpawnRange {
  const lo = min ?? start;
  const hi = max ?? start;
  return lo <= hi ? { min: lo, max: hi } : { min: hi, max: lo };
}

/**
 * Picks a value inside a {@link SpawnRange} using the supplied RNG.
 *
 * A degenerate range (`min === max`) returns `min` verbatim so a zero-width
 * band never advances the RNG stream — this keeps the legacy scalar path
 * fully deterministic. The RNG is expected to return a value in `[0, 1)`.
 *
 * @param range — inclusive `[min, max]` band (already normalised).
 * @param rng — RNG returning a fraction in `[0, 1)`.
 */
export function pickInRange(range: SpawnRange, rng: () => number): number {
  if (range.max <= range.min) return range.min;
  return range.min + rng() * (range.max - range.min);
}

// ── Difficulty-curve config ─────────────────────────────────────────

/**
 * Legacy per-level source selector for a difficulty-curve level
 * (AH-0MUH7Q6HN0006QPD). Superseded by the per-wave {@link DifficultyGeneration}
 * column (AH-0MUJSUQD8003FSUT), but still honoured when `generation` is absent:
 * `scripted` maps to `fixed` and `generated` maps to `curve`.
 */
export type DifficultySource = 'generated' | 'scripted';

/**
 * Per-wave generation mode for a difficulty-curve wave
 * (AH-0MUJSUQD8003FSUT). One campaign can mix the three modes:
 *
 * - **`curve`** (default) — the runtime auto-sequencer builds the wave from
 *   its `targetDifficulty` once; the composition is then fixed for the run.
 * - **`fixed`** — the wave uses the hand-authored static `LEVELS` composition
 *   verbatim and is never passed to the sequencer.
 * - **`dynamic`** — the wave is rebuilt by the sequencer from its curve at
 *   run start, seeded from the run's seed, so successive runs differ while
 *   remaining reproducible for a given seed.
 *
 * An absent value defaults to `curve`, so existing files (including the
 * legacy 4-column form) keep working unchanged.
 */
export type DifficultyGeneration = 'curve' | 'fixed' | 'dynamic';

/**
 * One (level, wave) row of the data-driven difficulty curve
 * (AH-0MUH6LEYY0054E63). The curve length of a level (its number of rows)
 * defines that level's wave count; `levelName` supplies the level's theme
 * name. Kept in this leaf module so the CSV codec and the Vite plugin can
 * use the shape without pulling in `configStore.ts`.
 */
export interface DifficultyCurveRow {
  /** 1-based level number (the configured campaign skeleton is data-driven). */
  level: number;
  /** Human-readable level theme name, e.g. `The Core`. */
  levelName: string;
  /** 1-based wave number within the level. */
  wave: number;
  /** Target difficulty score for this wave (0–100, same scale as the sequencer). */
  targetDifficulty: number;
  /**
   * Per-wave generation mode (AH-0MUJSUQD8003FSUT). Defaults to `curve` when
   * absent. A `fixed` wave ignores `targetDifficulty` (its composition comes
   * from the static `LEVELS` definition); `curve` and `dynamic` waves both use
   * it, with `dynamic` applying a seeded variation at run start.
   */
  generation?: DifficultyGeneration;
  /**
   * Legacy per-level source selector (AH-0MUH7Q6HN0006QPD), honoured only when
   * `generation` is absent: `scripted` maps to `fixed`, `generated` to
   * `curve`. Kept so older config files keep loading; new files should use the
   * per-wave `generation` column instead.
   *
   * @deprecated Use {@link DifficultyCurveRow.generation} instead.
   */
  source?: DifficultySource;
}

// ── Ship config ─────────────────────────────────────────────────────

export type ControlScheme = 'fourDirectional' | 'asteroids';

export interface ShipConfig {
  /** Acceleration applied each second a thrust direction is held (px/s²). */
  thrustAcceleration: number;
  /** Absolute speed cap to prevent unbounded acceleration (px/s). */
  maxSpeed: number;
  /** Ship size used for visual rendering and physics bounds (px). */
  shipSize: number;
  /** Thrust flame length multiplier relative to ship size. */
  thrustFlameLength: number;
  /** Ship colour — neon cyan per the GDD art direction. */
  shipColor: number;
  /** Thrust flame colour — hot orange/yellow. */
  thrustFlameColor: number;
  /** Inner flame colour — bright yellow. */
  thrustFlameInnerColor: number;
  /** Linear deceleration rate (px/s²) when no direction keys are held; 0 = zero friction. */
  frictionDeceleration: number;
  /** Control scheme: 'fourDirectional' (WASD → thrust) or 'asteroids' (W → forward, A/S → turn). */
  controlScheme: ControlScheme;
  /** Rotation speed in radians/s for the Asteroids control scheme. */
  asteroidsRotationSpeed: number;
  /**
   * Angular acceleration (rad/s²) for the Asteroids scheme: how quickly the
   * turn rate ramps up to `asteroidsRotationSpeed` while a turn key is held.
   * Default 12 rad/s².
   */
  asteroidsRotationAcceleration: number;
  /**
   * Angular deceleration (rad/s²) for the Asteroids scheme: how quickly the
   * turn rate ramps back to zero on release (or a direction change).
   * Default 60 rad/s².
   */
  asteroidsRotationDeceleration: number;
  /**
   * Master on/off switch for the Asteroids-scheme reverse thruster
   * (AH-0MV13LXOR001X15X). When `false`, S / ↓ apply no reverse acceleration
   * and render no reverse flame; forward thrust and turning are unaffected.
   * Default `true`.
   */
  asteroidsReverseEnabled: boolean;
  /**
   * Reverse-thrust acceleration (px/s²) applied opposite the ship's facing
   * while a reverse key is held under the Asteroids scheme
   * (AH-0MV13LXOR001X15X). Independent of the forward `thrustAcceleration`.
   * Default 200 px/s².
   */
  asteroidsReverseThrustAcceleration: number;
  /**
   * Speed cap (px/s) reachable under reverse thrust (AH-0MV13LXOR001X15X),
   * independent of the forward `maxSpeed`. Default 120 px/s.
   */
  asteroidsReverseMaxSpeed: number;
}
