/**
 * Core game constants for AI_Hell (GDD §6.4).
 *
 * Canvas and rendering constants are declared here directly.
 * Ship physics constants are re-exported from `config.ts` (the single
 * source of truth), so the gym scene and Player can load tuned values
 * at runtime while existing imports keep working unchanged.
 *
 * This module must stay a **leaf** (no imports): the CSV codec reaches it
 * through `configDefaults`, and the weapon catalogue parses its CSV at module
 * load. A `constants → rules → weapons → csv → configDefaults → constants`
 * cycle would re-enter the codec before its tables are initialised
 * (AH-0MW0Q1EYJ007RRFI). `rules.ts` therefore seeds its defaults from these
 * literals, never the other way round.
 */

// ── Canvas ──────────────────────────────────────────────────────────

export const GAME_WIDTH = 960;
export const GAME_HEIGHT = 540;
export const GAME_BACKGROUND_COLOR = '#000000';

// ── Shared background layer (parent AH-0MVIB7PD50029ZY1) ────────────

/**
 * Render depth of the full-canvas background (photo or solid fallback).
 *
 * Well below the gameplay layer (depth 0) and the juice layers (−10…−7) so the
 * neon vector art, every bullet and the player always draw on top of the
 * backdrop (parent AC1/AC4).
 */
export const BACKGROUND_DEPTH = -1000;

/**
 * Render depth of the readability dim overlay: above the photo
 * ({@link BACKGROUND_DEPTH}) and below the juice layers (−10) and gameplay
 * (0), so the dimming never covers enemies, bullets or the ship.
 */
export const BACKGROUND_DIM_DEPTH = -950;

/** Alpha of the readability dim overlay drawn over the background photo. */
export const BACKGROUND_DIM_ALPHA = 0.45;

/** Colour of the readability dim overlay (`#rrggbb`). */
export const BACKGROUND_DIM_COLOR = '#000000';

/**
 * Solid colour drawn when a level's background texture is unavailable (null
 * = no solid fallback; the scene's configured background shows through).
 *
 * Deliberately the same constant the game config uses, so a scene that has no
 * photo shows exactly the background colour it always had.
 */
export const BACKGROUND_FALLBACK_COLOR: string | null =
  GAME_BACKGROUND_COLOR;

/**
 * Render depth of the hyperspace warp transition layers
 * (parent AH-0MVIB7PD50029ZY1, slice AH-0MVSEBCNC005G7XW).
 *
 * Above the background photo ({@link BACKGROUND_DEPTH}) and its dim overlay
 * ({@link BACKGROUND_DIM_DEPTH}) but below the juice layers (−10) and gameplay
 * (0): the converging streaks, the distortion rings and the white flash read as
 * part of the backdrop, so enemies, bullets and the ship always stay legible on
 * top of the warp.
 */
export const BACKGROUND_WARP_DEPTH = -900;

// ── Asteroid render layer (AH-0MVBJDP72004VXE5) ─────────────────────

/**
 * Render depth of asteroid entities — the **lowest foreground gameplay
 * layer** (AH-0MVBJDP72004VXE5).
 *
 * Strictly below the gameplay baseline (`0`), so a drifting rock always draws
 * behind the player ship, every other enemy, bullets, minerals and power-ups;
 * and strictly above the background photo, its dim overlay and the hyperspace
 * warp layers ({@link BACKGROUND_DEPTH}, {@link BACKGROUND_DIM_DEPTH},
 * {@link BACKGROUND_WARP_DEPTH}), so the rock still reads as distant
 * foreground scenery rather than disappearing behind the backdrop.
 *
 * Applied **once** on the shared `Asteroid` container
 * (`src/entities/Asteroid.ts`), so every spawn path — the scheduled hazard
 * (`createAsteroidFromEvent`), `PlayScene.spawnAsteroidAt`, the shared
 * `splitAsteroid` children and every gym spawn — inherits the identical value
 * and can never drift (gym↔game parity). Only the container's own scene depth
 * changes; the intra-container body/force-field/explosion depths are untouched.
 *
 * `-1` is the only simple integer in the open interval
 * (`BACKGROUND_WARP_DEPTH`, `0`); if another foreground layer is later
 * introduced between the backdrop and the gameplay baseline, this constant is
 * the single place to re-tune.
 */
export const ASTEROID_DEPTH = -1;

// ── Level transitions ───────────────────────────────────────────────

/**
 * Seconds between a wave/level wipe and the next spawn (GDD §3 — level
 * structure).
 *
 * This is the single source of truth: `PlayScene` re-exports it for its
 * existing importers, and VFX modules derive their own durations from it (the
 * hyperspace warp, `src/vfx/backgroundWarp.ts`, is exactly
 * `LEVEL_TRANSITION_SECONDS` long) so the effect can never outlive the
 * transition pause. It lives here rather than in `PlayScene` because scenes
 * import VFX modules, so a VFX module importing `PlayScene` would create an
 * import cycle (AH-0MVSEBCNC005G7XW AC1).
 */
export const LEVEL_TRANSITION_SECONDS = 1.5;

// ── Movement Physics (GDD §2.2) — default values ───────────────────
// `config.ts` derives `DEFAULT_CONFIG` from these literals (kept here as a
// leaf module so the CSV-backed config store can import the config modules
// without a `constants → config → store → enemyConfig → constants` cycle).
// Runtime-tuned values are read via `loadShipConfig()`.

/** Acceleration applied each second when a thrust direction is held (px/s²). */
export const THRUST_ACCELERATION = 300;

/** Absolute speed cap to prevent unbounded acceleration (px/s). */
export const MAX_SPEED = 175;

/** Ship size used for visual rendering and physics bounds (px). */
export const SHIP_SIZE = 20;

/** Thrust flame length multiplier relative to ship size. */
export const THRUST_FLAME_LENGTH = 0.75;

/** Ship colour — neon cyan per the GDD art direction. */
export const SHIP_COLOR = 0x00ffff;

/** Thrust flame colour — hot orange/yellow. */
export const THRUST_FLAME_COLOR = 0xff8c00;

/** Inner flame colour — bright yellow. */
export const THRUST_FLAME_INNER_COLOR = 0xffff00;

/** Linear deceleration rate when no thrust is applied (px/s²). */
export const FRICTION_DECELERATION = 100;

// ── Power-up lifecycle (GDD §4.4, GymPowerUpsUtility gym) ─────────────────

/** Time in seconds for a power-up drop to grow from scale 0 to full size. */
export const POWER_UP_GROW_DURATION = 0.5;

/** Time in seconds for a power-up drop to shrink from full size to 0. */
export const POWER_UP_SHRINK_DURATION = 0.5;

/** Total lifetime of a power-up drop from spawn to despawn (seconds). 12.5 s = 2.5× the original 5 s. */
export const POWER_UP_LIFETIME = 12.5;

/** Collection threshold: drops are collectible only above this percentage of full size (3). */
export const POWER_UP_COLLECTION_THRESHOLD = 3;

/**
 * Default interval between power-up spawns in a round-robin cycle (seconds).
 *
 * The single source of truth: `rules.ts` seeds
 * `DEFAULT_POWER_UP_SPAWN_INTERVAL` / `DEFAULT_RULES.powerUpSpawnInterval`
 * from this literal (GDD §4.4). It stays here rather than in `rules.ts` so
 * this module remains a leaf and the weapon-catalogue CSV parse cannot form a
 * module cycle through `configDefaults` (AH-0MW0Q1EYJ007RRFI).
 */
export const POWER_UP_SPAWN_INTERVAL = 12.5;

/**
 * Number of **permanent** loadout slots shared by power-up and weapon kinds
 * (parent AH-0MVLIJT3M005HPHF). The first six distinct kinds taken as
 * permanent rewards define the run's build; once all six are occupied, only
 * owned kinds plus catalogue entries flagged `availableWhenSlotsFull` may be
 * drawn or offered. Field pickups never consume a slot, and the permanent
 * cannon / the `reset` utility are never counted because they cannot be
 * permanently granted.
 *
 * A named constant rather than a `GameRules` field on purpose (assumption A4):
 * it is a structural rule, not a tunable.
 */
export const POWER_UP_SLOT_CAP = 6;

/**
 * The **ceiling** of a run's permanent loadout slots (parent
 * AH-0MWEUSVJ1007EXJY, slice AH-0MY7ZCJ2Z003F8WT).
 *
 * {@link POWER_UP_SLOT_CAP} stays the documented **base**: the six slots every
 * deployment flies. This constant is the most a run can ever hold — base 6 plus
 * at most **two** hull upgrade bays (`HullRunStats.upgradeBays`), authored on a
 * hull and resolved by the pure economy rule `hangarEquipmentCap`.
 *
 * The ceiling is two, not open-ended: the catalogue still ships more distinct
 * counted kinds than eight, so even a maxed hull forces a loadout choice, while
 * leaving headroom for exactly one further stacking reward.
 */
export const MAX_EQUIPMENT_SLOTS = 8;

/** Base radius of a power-up drop on the field (px), scaled by its lifecycle scale. 16 px = half of the doubled 32 px size (AH-0MTG5MGPZ00986B4). */
export const POWER_UP_DROP_SIZE = 16;

/**
 * Minimum centre-to-centre distance kept between live power-up drops on
 * the field (px). Drops at the full 32 px size must not overlap, so the
 * separation is strictly greater than 2 × POWER_UP_DROP_SIZE
 * (AH-0MU7JTFM5000R4ME).
 */
export const POWER_UP_DROP_MIN_SEPARATION = 40;

// ── Power-up drop bubble visuals (GDD §4.4, §7.1) ─────────────────
// Tunable feel constants for the glowing bubble drawn around every
// on-field drop (AH-0MTG5MGPZ00986B4). The bubble is the collection
// boundary too (AH-0MTVYCM2N002NKE4): the ship collects a drop as soon as
// its hull touches the crisp ring, so `POWER_UP_BUBBLE_RADIUS_FACTOR`
// tunes both the visual and the pickup radius. Scenes derive the radius
// via `dropCollectRadius()` in `src/powerups/icons.ts` rather than
// recomputing it.

/**
 * Bubble ring radius as a multiple of the drop size (1.4× the drop).
 * Also the collection-radius multiplier: the pickup boundary is the crisp
 * neon ring, not the drop icon edge.
 */
export const POWER_UP_BUBBLE_RADIUS_FACTOR = 1.4;

/** Stroke width (px) of the bubble ring. */
export const POWER_UP_BUBBLE_STROKE_WIDTH = 2;

/** Alpha of the bubble's soft outer glow halo (0–1). */
export const POWER_UP_BUBBLE_GLOW_ALPHA = 0.35;

// ── Magnet (GDD §4.4) ────────────────────────────────────────────

/** Base magnet/scoop radius as a multiple of the ship size (1×). */
export const MAGNET_RADIUS_BASE_MULTIPLIER = 1;

/** Each magnet stack adds this fraction of the base radius (+50%). */
export const MAGNET_RADIUS_PER_STACK = 0.5;

/** Speed (px/s) at which the magnet pulls on-screen drops toward the ship. */
export const MAGNET_ATTRACTION_SPEED = 120;

// ── Blocked-drop discard (parent AH-0MW0UAQ23005AC9L) ─────────────
// A drop the six-slot collection gate refuses sticks to the ship, is then
// thrown away and disappears at the screen edge. The stepper lives once in
// `src/scenes/core/blockedDropDiscard.ts`, so the game and every gym that
// spawns drops share the same window and throw speed.

/**
 * Seconds a blocked drop sticks to the ship before it is thrown away.
 * Measured as accumulated frame `dt` from the first frame the blocked drop
 * overlaps the ship (producer Q1a).
 */
export const BLOCKED_DROP_STICK_SECONDS = 1.5;

/**
 * Speed (px/s) at which a discarded blocked drop travels away from the ship.
 * Producer-approved default from the parent's risk assumptions.
 */
export const BLOCKED_DROP_THROW_SPEED = 400;

// ── Smart Bomb (Defender homage, AH-0MV1BIWP9003EHRQ; re-balanced in AH-0MV8GPGBL009M0D8) ─

/**
 * Smart Bomb pulse radius base as a multiple of `SHIP_SIZE` (10× = 200 px).
 * The re-balanced pulse (AH-0MV8GPGBL009M0D8) is a modest ship-centred
 * area — 10× the ship — not a screen-wide clear.
 */
export const SMART_BOMB_RADIUS_SHIP_MULTIPLIER = 10;

/** Smart Bomb pulse radius growth per level, as a fraction of the base (+2 %). */
export const SMART_BOMB_RADIUS_PER_LEVEL = 0.02;

/** Smart Bomb pulse radius cap as a multiple of the base (2× = 400 px). */
export const SMART_BOMB_RADIUS_CAP_MULTIPLIER = 2;

/** Permanent smart-bomb pulse interval at level 0 (seconds): 30 s on the first grant. */
export const SMART_BOMB_INTERVAL_BASE_SECONDS = 30;

/** Permanent smart-bomb pulse interval shortening per level (seconds): −2 s per level. */
export const SMART_BOMB_INTERVAL_PER_LEVEL_SECONDS = 2;

/** Permanent smart-bomb pulse interval floor (seconds): never faster than once per 10 s. */
export const SMART_BOMB_INTERVAL_FLOOR_SECONDS = 10;

// ── Orbital Strike (AH-0MVCRC1Q0007JAV1; cadence AH-0MVRE6N08001TE4V) ─
//
// The permanent strike's cadence is expressed in **whole beats of the shared
// 80 BPM grid** (`src/utils/beat.ts`), not in whole seconds: the bolt is an
// audible event, so it must land on the same pulse the rest of the game's
// cues are quantised to (one beat = 750 ms; `DEFAULT_BPM`).

/**
 * Orbital Strike interval at level 0, in beats of the shared 80 BPM grid:
 * **9 beats = 6.75 s** on the first grant — the producer's "around every
 * 7 seconds" (AH-0MVRE6N08001TE4V), snapped DOWN to the nearest whole beat so
 * a bolt always lands on the grid.
 */
export const STRIKE_INTERVAL_BEATS_BASE = 9;

/** Orbital Strike interval shortening per level, in beats (−1 beat = −0.75 s). */
export const STRIKE_INTERVAL_BEATS_PER_LEVEL = 1;

/**
 * Orbital Strike interval floor, in beats: never faster than once per
 * **3 beats (2.25 s)**, reached six upgrades after the first grant.
 */
export const STRIKE_INTERVAL_BEATS_FLOOR = 3;

// ── Mining Laser onset rungs (AH-0MW9QMNYP006ZO6T, AH-0MXHFL5SG006EXCF) ──
//
// The permanent Mining Laser's levelled cadence is an **onset ladder** on the
// shared 16-step tile of the 80 BPM lattice, never an interval: a level adds
// onsets to the rhythm the laser already plays, so it can enrich the groove
// but can never shorten the step between shots. The tile is one bar of
// sixteenth notes (`SIXTEENTH_NOTE_SUBDIVISIONS` in `src/utils/beat.ts` is 4
// per beat, so 4 beats × 4 = 16 steps). `E(k, n)` is the maximally even
// Euclidean rhythm of `k` onsets over the `n`-step tile
// (`src/utils/euclid.ts`), phase-shifted by `rotation` steps.

/**
 * One authored onset rung: the resolver level (`0` = first grant) at which
 * the rung becomes active, and the `(k, n, rotation)` shape it plays from
 * then on. No step duration is authored — the step is always the shared
 * sixteenth-note lattice, scaled only by the live tempo.
 */
export interface MiningLaserOnsetRung {
  /** Resolver level this rung becomes active at (`0` = first grant). */
  readonly level: number;
  /** Onsets per tile (`0 <= k <= n`). */
  readonly k: number;
  /** Steps per tile — the shared 16-step (one bar) lattice. */
  readonly n: number;
  /** Phase shift in steps (`0 <= rotation < n`). */
  readonly rotation: number;
}

/**
 * Steps in one onset tile: **16** — one bar of the shared sixteenth-note
 * lattice (four beats × four steps).
 */
export const MINING_LASER_ONSET_TILE_STEPS = 16;

/**
 * The Mining Laser's onset ledger: **`k = 4 → 8 → 12 → 16` over `n = 16`** at
 * resolver levels `0, 1, 2, 3` (the shipped saturation level), i.e. +4 onsets
 * per upgrade, holding at the all-onsets rung above level 3.
 *
 * Level 0 keeps the shipped one-shot-per-beat feel (`E(4, 16)` fires on steps
 * 0, 4, 8 and 12) and level 3 re-expresses the old one-step interval floor as
 * **every** onset of the tile. Each intermediate rung is the maximally even
 * Euclidean tile for its onset count, so a level adds beats to the groove
 * rather than firing faster.
 */
export const MINING_LASER_ONSET_RUNGS: readonly MiningLaserOnsetRung[] = [
  { level: 0, k: 4, n: MINING_LASER_ONSET_TILE_STEPS, rotation: 0 },
  { level: 1, k: 8, n: MINING_LASER_ONSET_TILE_STEPS, rotation: 0 },
  { level: 2, k: 12, n: MINING_LASER_ONSET_TILE_STEPS, rotation: 0 },
  { level: 3, k: 16, n: MINING_LASER_ONSET_TILE_STEPS, rotation: 0 },
];

// ── UI ───────────────────────────────────────────────────────────────

/** Render depth of the standalone HUD — above gameplay objects. */
export const HUD_DEPTH = 1000;

/**
 * Canonical URL of the project's public GitHub repository
 * (AH-0MUZI83EO003WVTG). Single source of truth for the main-menu GitHub
 * link's click target; the link displays the official GitHub mark plus the
 * "GitHub" label (AH-0MV1BI9I70048V7M). Fork maintainers point this at
 * their own repository.
 */
export const GITHUB_REPO_URL = 'https://github.com/SorraTheOrc/AI_Hell';

// ── Entity collision hit radii (GDD §2.6) ──────────────────────────

/**
 * Gameplay buffer (px) added to each entity's visual half-size when
 * computing its hit radius for circle-vs-circle collision. Covers
 * visual stroke thickness and small visual uncertainty.
 *
 * Increase to make enemies easier to hit; decrease for tighter,
 * "pixel-perfect" feel. Default: 2 px.
 */
export const HIT_RADIUS_BUFFER_PX = 2;

// ── Weapon power-ups (GDD §4.4, GymWeapons gym) ────────────────────

/**
 * Total lifetime of a weapon power-up drop from spawn to despawn
 * (seconds).  Longer than non-combat drops (7 s vs 5 s) to give
 * the player more time to see and collect weapon patterns.
 */
export const WEAPON_DROP_LIFETIME = 7;

/** Collection threshold percentage — weapon drops are collectible
 * only above this percentage of full size (3).
 */
export const WEAPON_COLLECTION_THRESHOLD = POWER_UP_COLLECTION_THRESHOLD;

/**
 * Duration (ms) each weapon power-up (Spread, Dual, Rapid) stays active
 * after collection before it times out and stops firing (GDD §4.4).
 * 10 000 ms = 10 s, from the moment of collection, per weapon. The
 * permanent cannon has no timer and never expires.
 *
 * This is the **default** field-pickup weapon temporary window; it is
 * surfaced through `resolveWeaponTemporaryWindow` in
 * `src/powerups/powerUpLevels.ts` (alongside the power-up per-upgrade TTL
 * resolver) so a future weapon definition can declare its own window
 * (AH-0MVUGI3Q4009MW6A). The value itself is unchanged.
 */
export const WEAPON_TIMEOUT_MS = 10000;

/** Base radius of a weapon drop on the field (px), scaled by lifecycle.
 * Mirrors `POWER_UP_DROP_SIZE` (16 px — half the doubled 32 px size)
 * so weapon drops render at the same size as non-combat drops.
 */
export const WEAPON_DROP_SIZE = POWER_UP_DROP_SIZE;

/** Bullet speed in px/s for player weapons. */
export const PLAYER_BULLET_SPEED = 350;

/** Bullet radius in px for all player weapons. */
export const PLAYER_BULLET_RADIUS = 3;

/** Seconds the player stays invulnerable (and blinks) after respawning from a hit. */
export const PLAYER_RESPAWN_INVULNERABLE = 1.5;

/**
 * Radius (px) of the shared death-blast clear around the player's death point
 * (AH-0MYBO3S4K002Y7GG). Derived from {@link GAME_HEIGHT} (`GAME_HEIGHT / 6`,
 * 90 px at the 540 px design height) so the clear scales with the playfield
 * and the game and every gym clear the same area.
 */
export const PLAYER_DEATH_CLEAR_RADIUS = GAME_HEIGHT / 6;

/**
 * Default spawn position for the keyboard-controlled player in the
 * Enemy Gym scenes: centre screen, clear of HUD elements and enemy
 * formations. The player ship is clearly visible on scene boot.
 */
export const PLAYER_SPAWN = { x: 480, y: 270 } as const;

// ── Combat gym — threat-coupled power-ups (GDD §4.4, GymPowerUpsCombat) ─

/** Shield base duration in seconds (15 s; absorptions level separately). */
export const COMBAT_SHIELD_DURATION = 15;

// ── Force Field (Gradius homage, AH-0MV1BIX1W006XF95) ────────────────

/**
 * Force Field active-bubble radius as a multiple of `SHIP_SIZE` (1.8×).
 * The bubble is the reflection boundary: an enemy bullet that enters it is
 * bounced back as a player-owned bullet, so the radius is shared by the
 * gameplay test and the code-drawn bubble visual (AH-0MV1BIX1W006XF95).
 */
export const FORCE_FIELD_RADIUS_FACTOR = 1.8;

/**
 * Neon aquamarine colour shared by the Force Field bubble, its reflected
 * bullets and its code-drawn drop icon (Gradius homage,
 * AH-0MV1BIX1W006XF95).
 */
export const FORCE_FIELD_COLOR = 0x33ffcc;

/**
 * Lifetime in seconds of a bullet reflected by the Force Field. Long enough
 * for the bounced shot to cross the arena back toward its source, finite so
 * reflected bullets never accumulate forever.
 */
export const FORCE_FIELD_REFLECT_LIFETIME = 1.5;

/**
 * Phase Shift duration in seconds (1.5 s, pass-through). Applied
 * automatically when the player is in danger and a charge is available
 * (parent AH-0MUIYX1EE008FVS8).
 */
export const PHASE_DURATION = 1.5;

/**
 * Cooldown (seconds) after a Phase Shift expires before it may auto-trigger
 * again. Combined with the danger-cleared gate, this stops a permanent Phase Shift
 * from becoming perpetual invincibility (Q2).
 */
export const PHASE_REARM_COOLDOWN = 0.5;

/** Safe radius around a teleport candidate: no enemy/bullet within this disc (px). ~3× ship size. */
export const TELEPORT_SAFE_RADIUS = SHIP_SIZE * 3;

// ── Teleport tunnel VFX (AH-0MWW50H0B002U6XU, slice AH-0MWWDJ3Q1000CAE3) ──

/**
 * Render depth of the teleport-tunnel container — above the gameplay baseline
 * (`0`), so the tunnel reads as a transit overlay the ship moves through,
 * while staying below the death flash and phase-shift juice layers (−10).
 */
export const TELEPORT_TUNNEL_DEPTH = 50;

/**
 * Length of the tunnel-grow phase (seconds).
 *
 * During this phase the world slows to ¼ speed and the ship is not steerable;
 * the tunnel grows from zero length to its full destination length.
 *
 * Retimed by the producer's post-review note (2026-11-29, "slow everything
 * down"): the original ≈ 0.75 s read as a blink, so the grow beat is now a
 * deliberate ~1.8 s. The three durations are exported tunables so the pacing
 * can be re-tuned without touching the seam.
 */
export const TELEPORT_TUNNEL_GROW_PHASE_SECONDS = 1.8;

/**
 * Length of the tunnel-transit phase (seconds).
 *
 * The ship travels the full tunnel at normal speed.
 */
export const TELEPORT_TUNNEL_TRANSIT_PHASE_SECONDS = 1.4;

/**
 * Length of the tunnel-collapse phase (seconds).
 *
 * The tunnel collapses with a descending SFX tone.
 */
export const TELEPORT_TUNNEL_COLLAPSE_PHASE_SECONDS = 1.0;

/**
 * Total teleport-tunnel duration (seconds) — grow + transit + collapse.
 *
 * Derived from the three phase constants so it is never a duplicated literal.
 */
export const TELEPORT_TUNNEL_DURATION_SECONDS =
  TELEPORT_TUNNEL_GROW_PHASE_SECONDS +
  TELEPORT_TUNNEL_TRANSIT_PHASE_SECONDS +
  TELEPORT_TUNNEL_COLLAPSE_PHASE_SECONDS;

/** Absolute start of the grow phase (seconds from tunnel start). */
export const TELEPORT_TUNNEL_GROW_START_SECONDS = 0;

/** Absolute start of the transit phase (grow phase's end). */
export const TELEPORT_TUNNEL_TRANSIT_START_SECONDS =
  TELEPORT_TUNNEL_GROW_START_SECONDS +
  TELEPORT_TUNNEL_GROW_PHASE_SECONDS;

/** Absolute start of the collapse phase (transit phase's end). */
export const TELEPORT_TUNNEL_COLLAPSE_START_SECONDS =
  TELEPORT_TUNNEL_TRANSIT_START_SECONDS +
  TELEPORT_TUNNEL_TRANSIT_PHASE_SECONDS;

/**
 * Whether the swirl layer renders (helical vortex lines that sell the tunnel).
 */
export const TELEPORT_TUNNEL_ENABLE_SWIRL = true;

/**
 * Whether the rib (cross-section ring) layer renders (rings that grow along the
 * tunnel length to sell the wormhole volume).
 */
export const TELEPORT_TUNNEL_ENABLE_RIBS = true;

/**
 * Whether the core-glow layer renders (a soft radial gradient at the tunnel
 * entrance that fades as the ship departs).
 */
export const TELEPORT_TUNNEL_ENABLE_GLOW = true;

/**
 * Hard cap on the number of swirl lines drawn — keeps the effect bounded.
 */
export const TELEPORT_TUNNEL_MAX_SWIRLS = 60;

/** Number of swirl helical lines drawn per tunnel (≤ {@link TELEPORT_TUNNEL_MAX_SWIRLS}). */
export const TELEPORT_TUNNEL_SWIRL_COUNT = 48;

/** Number of concentric rib rings drawn per tunnel. */
export const TELEPORT_TUNNEL_RIB_COUNT = 16;

/**
 * Number of full helical waves each swirl line traces along the tunnel length
 * (the wormhole "twist" count). Higher values twist tighter.
 */
export const TELEPORT_TUNNEL_SWIRL_WAVES = 2.5;

/** Minimum swirl stroke width (px). */
export const TELEPORT_TUNNEL_SWIRL_MIN_WIDTH = 1;

/** Maximum swirl stroke width (px). */
export const TELEPORT_TUNNEL_SWIRL_MAX_WIDTH = 2.5;

/** Colour of the swirl helical lines — bright cyan (wormhole interior).
 *
 * Matches the player-ship cyan palette so the tunnel reads as a transit
 * corridor the ship can see through.
 */
export const TELEPORT_TUNNEL_SWIRL_COLOR = 0x00ccff;

/** Peak alpha of the swirl lines during the grow phase.
 *
 * Fades to 0 during collapse.
 */
export const TELEPORT_TUNNEL_SWIRL_ALPHA_GROW = 0.85;

/** Colour of the rib rings — slightly deeper violet than the swirl,
 *
 * so the rings sell the tunnel volume without clashing with the helical lines.
 */
export const TELEPORT_TUNNEL_RIB_COLOR = 0x6644cc;

/** Peak alpha of the rib rings during grow.
 *
 * Fades to 0 during collapse.
 */
export const TELEPORT_TUNNEL_RIB_ALPHA_GROW = 0.6;

/** Colour of the entrance glow — bright white-cyan.
 *
 * Used only during the grow phase to sell the portal opening.
 */
export const TELEPORT_TUNNEL_GLOW_COLOR = 0xeeeeff;

/** Peak alpha of the entrance glow during grow.
 *
 * Fades to 0 during collapse.
 */
export const TELEPORT_TUNNEL_GLOW_ALPHA = 0.7;

/** Radius of the tunnel cross-section (px). Controls tunnel "thickness".
 *
 * Derived from ship size so it scales with the ship.
 */
export const TELEPORT_TUNNEL_RADIUS = SHIP_SIZE * 2;

/**
 * The teleport time-scale factor applied to the world during the grow phase.
 *
 * ¼ speed — enemies, bullets, hazards, wave timers, effect clocks and HUD
 * countdowns are all scaled by this factor. The tunnel transit itself runs at
 * real time (1×) so the ship reaches the destination predictably.
 */
export const TELEPORT_GROW_TIME_SCALE = 0.25;

/**
 * Overall camera zoom reached during the teleport cinematic (1 = native).
 *
 * The shared seam eases the main camera from 1× to this zoom across the grow
 * phase, holds it through transit and eases back to exactly 1× across the
 * collapse, so the whole playfield is framed again before control returns
 * (producer post-review note, 2026-11-29: "zoom in on the teleport action as it
 * happens then zoom back out again to the full view"). The zoom is centred on
 * the tunnel midpoint, clamped so the zoomed viewport never leaves the arena.
 */
export const TELEPORT_TUNNEL_ZOOM = 1.5;

/**
 * The large on-screen word shown for the whole teleport cinematic (grow,
 * transit and collapse), per the producer's post-review note (2026-11-29).
 */
export const TELEPORT_TUNNEL_LABEL_TEXT = 'Teleporting';

/** Render depth of the centred "Teleporting" label (above the tunnel, below
 * the HUD at {@link HUD_DEPTH}). */
export const TELEPORT_TUNNEL_LABEL_DEPTH = 120;

/** Font size (px) of the "Teleporting" label at native camera zoom. */
export const TELEPORT_TUNNEL_LABEL_FONT_PX = 64;

/** Seconds the "Teleporting" label takes to fade in at the start of the
 * sequence and to fade out before the sequence ends. */
export const TELEPORT_TUNNEL_LABEL_FADE_SECONDS = 0.25;

/**
 * Shared re-arm window (ms) after a shielded enemy's force field absorbs a
 * player ram (epic AH-0MVJ8W4GE007OMNT AC2, operator Q6 = B;
 * AH-0MVM8GUZG008AWSU).
 *
 * Without a re-arm, a player holding the ram position would drain the whole
 * field frame-by-frame — one field hit per overlapping frame, so even a
 * 5-hit field would evaporate in a fraction of a second. With it, the ram
 * consumes **exactly one field hit per contact**: while the window is open
 * a fresh overlap consumes nothing (both sides survive), and once the field
 * is down the pre-existing contact rule (both destroyed,
 * AH-0MTV7JOLU006W8PT) applies unchanged.
 *
 * Deliberately distinct from the post-hit player invulnerability window
 * (which would also grant blink immunity); the field re-arm only gates ram
 * absorption, and only for enemies that still carry a field.
 */
export const ENEMY_FIELD_RAM_REARM_MS = 500;

/** Hit-response invulnerability after a flash/reset with no lives (seconds). */
export const COMBAT_HIT_INVULNERABLE_DURATION = 0.8;

/** Blink half-period while invulnerable after a hit (seconds). */
export const COMBAT_HIT_BLINK_INTERVAL = 0.1;

// ── Danger detection (parent AH-0MUIYX1EE008FVS8) ─────────────────
// Inputs to the automatic Phase Shift trigger. Danger is the
// combined count of hostile bodies + hostile bullets whose centre lies
// within DANGER_RADIUS of the ship; reaching DANGER_THREAT_THRESHOLD
// makes the player "in danger". Producer decisions Q1 (combined count,
// 40 px radius, threshold 3) and Q5 (all hostile archetypes count;
// player bullets and minerals do not).

/**
 * Danger radius (px): hostile threats within this centre-to-centre
 * distance of the ship count toward the danger threshold. 2 × SHIP_SIZE
 * = 40 px.
 */
export const DANGER_RADIUS = 2 * SHIP_SIZE;

/**
 * Combined hostile-threat count at (or above) which an automatic Phase
 * Shift triggers (Q1).
 */
export const DANGER_THREAT_THRESHOLD = 3;

// ── Player hit VFX (AH-0MU3VQ0JR009CSIN) ──────────────────────────

/** Peak scale factor for the player-hit scale pulse VFX (1.5× normal). */
export const PLAYER_HIT_SCALE_PEAK = 1.5;

/** Duration of the player-hit scale pulse: expand + contract cycle (seconds). */
export const PLAYER_HIT_SCALE_PULSE_DURATION = 0.4;

// ── Minerals (AH-0MUBVGI62004ED9Q) ─────────────────────────────────

/**
 * Half-size (radius) of a mineral collectable in px. Small gold dot —
 * noticeably smaller than the ship (SHIP_SIZE/2) for visual clarity.
 */
export const MINERAL_SIZE = 5;

/** Mineral body colour — gold (hex). */
export const MINERAL_COLOR = 0xccaa33;

/**
 * Salvage bonus mineral body colour — orange (hex, AH-0MVJ72I8O0009T09).
 *
 * While the Salvage bounty window is active (AH-0MVH80ZJ7009W18Z) the shared
 * kill seam scatters extra minerals at a destroyed ship's wreck; those bonus
 * drops render this orange so the player can see the bounty paying out, while
 * every ordinary mineral stays gold (`MINERAL_COLOR`). The orange dots also pay
 * {@link MINERAL_SALVAGE_VALUE} minerals each (AH-0MXC4TYA00085A56), so the
 * colour marks both the bounty and its bonus payout.
 *
 * Picked outside the existing palettes that could read as hostile or pickup:
 * enemy bullets are red `0xff4444` / orange `0xffaa00` / deep-orange
 * `0xff6600`, the thrust flame is `0xff8c00`, the Frenzy power-up bubble is
 * neon-orange `0xff8800` and the boss phase bar uses `0xffcc00`/`0xff8800`.
 * At hue ≈ 22° (gold is ≈ 48°), with a soft blue component for legibility, it
 * reads as a distinct "carrot" orange on the black starfield.
 */
export const MINERAL_SALVAGE_COLOR = 0xff7a2e;

/**
 * Minerals one Salvage bounty dot is worth when collected or absorbed
 * (AH-0MXC4TYA00085A56).
 *
 * Orange Salvage dots (AH-0MVJ72I8O0009T09) each pay
 * {@link MINERAL_SALVAGE_VALUE} (3) minerals — three times the ordinary gold
 * dot (`mineralCollectAmount`, 1) — so the Salvage upgrade reads as a
 * meaningfully rewarding payout. This supersedes the original cosmetic-only
 * decision of AH-0MVJ72I8O0009T09, which preserved value 1. Fixed named
 * constant beside the colour (no `rules.ts` tunable, no persisted-rules
 * migration).
 */
export const MINERAL_SALVAGE_VALUE = 3;

/**
 * Red mineral **deposit** body colour (hex, AH-0MVJ79739008396I).
 *
 * A destroyed ship whose resolved re-drop count reaches
 * {@link MINERAL_DEPOSIT_THRESHOLD} leaves a single red deposit instead of a
 * scatter of gold dots: the deposit replaces the whole payout and is worth
 * {@link MINERAL_DEPOSIT_VALUE} minerals. Red is otherwise unused by the
 * mineral economy (gold `MINERAL_COLOR`, orange `MINERAL_SALVAGE_COLOR`), so a
 * red dot uniquely means "one big payout".
 */
export const MINERAL_DEPOSIT_COLOR = 0xff1744;

/**
 * Resolved re-drop count at which a destroyed ship leaves one red
 * {@link MINERAL_DEPOSIT_COLOR} deposit instead of individual gold minerals
 * (AH-0MVJ79739008396I).
 *
 * The comparison uses the **post-bonus** resolved count —
 * `mineralRedropCount(rng)` (absorbed minerals plus the random additive bonus,
 * rounded) and, while the Salvage bounty window is active, its level-resolved
 * bonus. At or above this threshold the single deposit replaces the **entire**
 * payout, so any surplus is intentionally lost.
 */
export const MINERAL_DEPOSIT_THRESHOLD = 10;

/**
 * Minerals a single red deposit is worth when collected by the player or
 * absorbed by an enemy (AH-0MVJ79739008396I). Fixed — deliberately not a
 * `rules.ts` tunable, so the deposit needs no persisted-rules migration.
 */
export const MINERAL_DEPOSIT_VALUE = 10;

/**
 * Render depth for mineral collectables — above regular gameplay
 * objects (body/graphics depth 1) but below UI elements.
 */
export const MINERAL_DEPTH = 2;

/**
 * Maximum scatter radius (px) for mineral drops re-spawned when an enemy
 * carrying minerals is destroyed. Each drop lands somewhere within this
 * radius of the explosion site.
 */
export const MINERAL_REDROP_SCATTER_RADIUS = 40;

/**
 * Multiplier applied to every standard mineral kill-drop (parent
 * AH-0MWB9LCED004K67Y).
 *
 * Doubles the mineral yield from small asteroids and enemy re-drops so the
 * field feels twice as rich and hold-full power-up choices arrive roughly
 * twice as fast. Defined here as a single, auditable constant consumed by
 * `resolveMineralKillDrops` (small-asteroid branch) and
 * `BaseEnemy.mineralRedropCount`, so the game and every gym stay in parity
 * (gym↔game parity, repo `AGENTS.md`).
 *
 * Deposit threshold/value (`MINERAL_DEPOSIT_THRESHOLD` / `MINERAL_DEPOSIT_VALUE`),
 * the Salvage bounty scatter and the Mystery UFO spill are **not** doubled
 * — they are out of scope for this change and intentionally unaffected.
 */
export const MINERAL_DROP_MULTIPLIER = 2;
