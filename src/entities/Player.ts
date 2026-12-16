/**
 * Player ship entity — a single Graphics object rendering the neon
 * geometric hull (invariant hexagon in the four-directional scheme; a
 * concave-rear hexagon that points along the direction of travel in the
 * Asteroids scheme) and (while thrusting) flames on the
 * engines opposing the thrust.
 *
 * Rendering is delegated to Phaser.GameObjects.Graphics so the ship is
 * one display-list object; physics is delegated to a pluggable movement
 * model (`utils/movementModel.ts`) selected by the control scheme.
 *
 * Two control schemes are supported (AH-0MTF0EFNZ000RPVD):
 * - `fourDirectional` (default): WASD/arrows map to up/down/left/right
 *   thrust; four cardinal engine ports fire flames opposite the thrust.
 * - `asteroids`: W/Up = forward thrust in the ship's facing direction,
 *   A/Left and D/Right rotate the ship; three engines render (main rear
 *   thruster + two 70% forward-side thrusters) and fire key-specifically
 *   (forward→main, turnLeft→rightSide, turnRight→leftSide), visually
 *   rotating with the hull. (AH-0MTFORPJ2003RWWQ)
 *
 * Ship tuning values (size, colours, flame, thrust, max speed, scheme)
 * come from the config module (`core/config.ts`) — either injected at
 * construction or loaded from saved config — and can be live-updated via
 * `setConfig`. `setScheme` swaps the movement model and input shape at
 * runtime (AC3).
 *
 * The engine flames are animated per port: each flame grows from length 0
 * toward its component-scaled max `shipSize × thrustFlameLength × scale`
 * at a rate proportional to `thrustAcceleration`, and decays at 4× that
 * rate when its engine stops firing. A change of the pressed keys while
 * still thrusting (e.g. turning) restarts every flame as a fresh burst
 * from length 0 so a direction change is immediately legible; releasing
 * all keys keeps the decay path so the flames shrink away naturally.
 * The animation is driven per-frame from the delta time in `preUpdate`
 * (pure model in `utils/flame.ts`), so it is framerate-independent and
 * re-targets the current config live.
 *
 * Weapon system: the ship auto-fires all active weapons (GDD §2.3) in
 * the direction of movement — the current velocity heading, or the most
 * recent non-zero heading when stationary. Weapons are **cumulative and
 * timed** (GDD §4.4 revision): the permanent cannon plus every collected
 * weapon power-up (Spread/Dual/Rapid), each with its own independent
 * 10-second countdown from the moment of collection, after which it
 * silently expires and stops firing. The heading + bullet-pattern math
 * lives in `utils/weapons.ts`; the Player exposes `getHeading()`,
 * `equipWeapon()` (adds), `resetWeapon()` (clears timed weapons),
 * `tickWeaponTimers()`, and a shared **beat clock** that gates bullet
 * emission.
 *
 * Weapons are also **constantly upgradable** (parent AH-0MUPMPCB2009J54J):
 * each weapon carries a run-scoped **level** split into a **permanent**
 * component (hold-full rewards, plus the levels bought in the hangar and
 * granted at deployment by the buy-to-upgrade path — GDD §8.2, parent
 * AH-0MWHW4ALS0039JFU) and a **temporary** component (field pickups, tied to
 * the weapon's 10 s timed window) — AH-0MUX802450085VZZ.
 * A field pickup's temporary level is cleared when the weapon times out;
 * `getWeaponLevel()` (HUD/def) reports the effective level while
 * `getWeaponLevels()` (the hold-full choice) reports permanent levels only.
 * `getWeaponDef()` returns a level-resolved definition; `resetWeapon`
 * clears timed activations and their temporary stacks while keeping
 * permanent levels, and `resetWeaponLevels()` clears both on run restart.
 *
 * Fire timing is an **Euclidean onset cadence** on a shared lattice
 * (AH-0MVYA1V8Z009SHMR, epic AH-0MVYA1JFK003RLAW): each active weapon plays
 * the `(k, n, rotation)` rhythm its upgrade ladder resolves for its level
 * (`utils/weaponLevels.ts`), and `tryFire` returns a weapon only on an onset
 * tick of that pattern (`utils/euclid.ts`). Patterns are irregular by design
 * — consecutive gaps differ — but every onset is an exact tick of one shared
 * 16th-note lattice, so simultaneously active weapons stay phase-locked and
 * never drift relative to collection time or frame rate. A weapon collected
 * mid-bar fires on its pattern's next onset, and an upgrade morph changes the
 * pattern only on a bar downbeat. The grid math is pure (`utils/beat.ts`);
 * the clock advances with game time and pauses with the game.
 *
 * NOTE: instantiate with `scene.add.existing(player)` — like all Phaser
 * GameObjects, a Graphics built via `new` is not on the display list
 * until added to the scene.
 *
 * Per-frame updates use `preUpdate(time, delta)`: Phaser 4's UpdateList
 * invokes `preUpdate` (not `update`) on update-list members, and
 * `add.existing` only registers objects that define `preUpdate`.
 */

import Phaser from 'phaser';

import { loadShipConfig, ShipConfig } from '../core/config';

import {
  MovementState,
  MovementConfig,
} from '../utils/movement';
import { updateFlameLength } from '../utils/flame';
import {
  getThrusterProfile,
  type ThrusterHumProfile,
} from '../utils/thrusterProfile';
import { stopThrusterSound, updateThrusterSound } from '../audio/effects';
import {
  AsteroidsModel,
  ControlInput,
  ControlSchemeType,
  FourDirectionalModel,
  MovementModel,
} from '../utils/movementModel';
import {
  WeaponId,
  WEAPON_CATALOGUE,
  isTimedWeapon,
  computeHeading,
  weaponFireRateMs,
  type WeaponDefinition,
} from '../utils/weapons';
import {
  resolveWeaponAtLevel,
  resolveWeaponDefinition,
  resolveWeaponPattern,
  quantiseFireRateMs,
  SIXTEENTH_NOTE_STEP_MS,
  type EuclideanPattern,
} from '../utils/weaponLevels';
import {
  euclidPattern,
  nextOnsetTick,
  type EuclidPattern,
} from '../utils/euclid';
import {
  EVOLVED_WEAPON_IDS,
  resolveEvolvedWeaponDefinition,
  resolveEvolvedWeaponPattern,
  resolveWeaponEvolution,
  type EvolvedWeaponId,
  type EvolutionTransition,
  type WeaponEvolutionReason,
} from '../utils/weaponEvolutions';
import {
  BeatClock,
  SIXTEENTH_NOTE_SUBDIVISIONS,
  beatSubdivisionMs,
  createBeatClock,
  nextTick,
} from '../utils/beat';
import { loadRules, type GameRules } from '../core/rules';
import { PLAYER_BULLET_SPEED, WEAPON_TIMEOUT_MS } from '../core/constants';
import { type PowerUpId } from '../powerups/types';
import { PowerUpLevelStore } from '../powerups/powerUpLevels';

/** Floating-point slack (ms) when comparing the beat clock against a grid tick. */
const BEAT_EPSILON_MS = 1e-6;

/**
 * 16th-note lattice steps in one 4-beat bar (`4 beats x 4 steps`). Upgrade
 * morphs land on a multiple of this many steps from the clock anchor — the
 * bar downbeat — so a pattern never changes shape mid-bar
 * (AH-0MVYA1V8Z009SHMR).
 */
const STEPS_PER_FIRE_BAR = SIXTEENTH_NOTE_SUBDIVISIONS * 4;

/**
 * An active fire pattern: the resolved `(k, n, rotation, stepMs)` data plus
 * its precomputed onset set on the tile.
 */
interface ActiveFirePattern {
  /** The effective pattern: authored shape on the live lattice. */
  readonly pattern: EuclideanPattern;
  /** The tile's onset steps, precomputed by the shared Euclidean module. */
  readonly tile: EuclidPattern;
}

/**
 * An upgrade morph queued for the next bar downbeat: the pattern that will
 * replace the active one, and the exact lattice tick it becomes active on.
 */
interface PendingFirePattern {
  /** The pattern to activate. */
  readonly pattern: EuclideanPattern;
  /** Bar-downbeat tick (ms, absolute beat time) the morph lands on. */
  readonly effectiveAtMs: number;
}

/**
 * The live evolution one player sounds (epic AH-0MWL7OWPF003E4TP, field tier
 * AH-0MWU7BAXI003HBP3): the resolved evolved weapon, the two base ids it
 * consumes, why it is live and the cadence it plays.
 */
interface EvolutionSchedule {
  /** The evolved weapon the one resolver reported live. */
  readonly evolvedId: EvolvedWeaponId;
  /** The two catalogue halves the evolved weapon replaces. */
  readonly baseIds: readonly WeaponId[];
  /** Why it is live: a timed field overlap or a permanently owned pair. */
  readonly reason: Exclude<WeaponEvolutionReason, 'none' | 'not-purchased'>;
  /** Evolution level the cadence was resolved at. */
  readonly level: number;
  /** The evolved pattern on the live lattice. */
  readonly pattern: EuclideanPattern;
}

/**
 * A pending evolution change — a stop, a swap between pairings or a level
 * morph — queued for the next bar downbeat so the pattern never changes shape
 * mid-bar (epic AC6). A `null` target means the fusion stops.
 */
interface PendingEvolution {
  /** The evolution to adopt, or `null` to stop it. */
  readonly target: EvolutionSchedule | null;
  /** Bar-downbeat tick (ms, absolute beat time) the change lands on. */
  readonly effectiveAtMs: number;
}

export interface PlayerConfig {
  x: number;
  y: number;
  /** Ship tuning values; defaults to the saved config when omitted. */
  config?: ShipConfig;
}

/**
 * Geometry of one engine port on the hull. Positions are expressed as
 * unit offsets from the hull centre (scaled by `r = shipSize / 2` at
 * draw time); `nx`/`ny` is the port's outward normal — the direction
 * its flame shoots in the ship's local frame (which rotates with the
 * hull in the Asteroids scheme). `arcStart`/`arcEnd` are the Phaser
 * arc angles (radians, 0 = right, positive = clockwise) of the small
 * quarter-circle indicator drawn at the port, centred on the outward
 * direction. `size` scales the whole thruster visual (1 = full,
 * 0.7 = 70% — the Asteroids forward-side thrusters, AC2).
 */
interface EnginePortDef {
  port: string;
  dx: number;
  dy: number;
  nx: number;
  ny: number;
  arcStart: number;
  arcEnd: number;
  size: number;
}

/** 4-directional scheme: cardinal engine ports (opportunity Q3a). */
const FOUR_DIR_ENGINES: ReadonlyArray<EnginePortDef> = [
  // top port — outward normal (0, -1): fires when thrusting down
  { port: 'top', dx: 0, dy: -1, nx: 0, ny: -1, arcStart: -Math.PI * 0.75, arcEnd: -Math.PI * 0.25, size: 1 },
  // bottom port — outward normal (0, +1): fires when thrusting up
  { port: 'bottom', dx: 0, dy: 1, nx: 0, ny: 1, arcStart: Math.PI * 0.25, arcEnd: Math.PI * 0.75, size: 1 },
  // left port — outward normal (-1, 0): fires when thrusting right
  { port: 'left', dx: -1, dy: 0, nx: -1, ny: 0, arcStart: Math.PI * 0.75, arcEnd: Math.PI * 1.25, size: 1 },
  // right port — outward normal (+1, 0): fires when thrusting left
  { port: 'right', dx: 1, dy: 0, nx: 1, ny: 0, arcStart: -Math.PI * 0.25, arcEnd: Math.PI * 0.25, size: 1 },
];

/**
 * Asteroids scheme: four engines in the ship's local frame (nose = +x,
 * which rotates to the facing angle via the Graphics rotation). One main
 * rear thruster opposite the direction of travel, two smaller (70%)
 * forward-side thrusters further forward on the hull (AC2), plus a
 * full-size nose retro-thruster at the hull front that fires while
 * reversing (AC4, AH-0MV13LYCL006LB6J).
 */
const ASTEROIDS_ENGINES: ReadonlyArray<EnginePortDef> = [
  // main rear thruster — opposite the nose (+x); flame shoots backward
  { port: 'main', dx: -1, dy: 0, nx: -1, ny: 0, arcStart: Math.PI * 0.75, arcEnd: Math.PI * 1.25, size: 1 },
  // forward-side thrusters — further forward on the hull, 70% size
  { port: 'leftSide', dx: 0.35, dy: -0.8, nx: -0.7071, ny: -0.7071, arcStart: -Math.PI, arcEnd: -Math.PI * 0.5, size: 0.7 },
  { port: 'rightSide', dx: 0.35, dy: 0.8, nx: -0.7071, ny: 0.7071, arcStart: Math.PI * 0.5, arcEnd: Math.PI, size: 0.7 },
  // nose retro-thruster — at the hull front (nose, +x) with a +x outward
  // normal, so its flame shoots forward while reversing (AC4). It is not
  // drawn unless a reverse key fires it (AC3), and the model suppresses
  // it entirely when `asteroidsReverseEnabled` is false.
  { port: 'nose', dx: 1, dy: 0, nx: 1, ny: 0, arcStart: -Math.PI * 0.25, arcEnd: Math.PI * 0.25, size: 1 },
];

/** Effective movement config: shared physics + scheme-specific rotation. */
type PlayerMovementConfig = MovementConfig & {
  rotationSpeed: number;
  rotationAcceleration: number;
  rotationDeceleration: number;
  /** Asteroids reverse-thruster master toggle (AH-0MV13LY0R006ZO6D). */
  reverseEnabled: boolean;
  /** Reverse-thrust acceleration (px/s²), independent of forward thrust. */
  reverseAcceleration: number;
  /** Speed cap (px/s) reachable under reverse thrust. */
  reverseMaxSpeed: number;
};

/**
 * Depth of the Asteroids hull's concave rear notch, as a fraction of the
 * hull circumradius `r`. The notch is an **inward** cut: the rear edge's
 * mid vertex is pulled this far toward the hull centre along +x, staying
 * inside the circumradius so the bounding circle (and the `shipSize / 2`
 * semantics) is unchanged. A producer re-audit of AH-0MV78PAX3002MO20
 * required the rear inset to be at least 2× the original subtle 0.2r
 * depth, so it is now 0.4r — still an inward cut well short of the hull
 * centre, never an arrowhead. The four-directional scheme keeps its
 * invariant regular hexagon (no notch).
 */
const ASTEROIDS_REAR_NOTCH_DEPTH_FACTOR = 0.4;

/**
 * The player ship renders as a cyan hexagon (flat top/bottom, centred at
 * its origin) drawn stroke-only in the neon palette (GDD §7.2). The hull
 * is **scheme-dependent** (AH-0MV78PAX3002MO20):
 * - `fourDirectional`: the invariant regular hexagon is retained. A
 *   regular hexagon is invariant under 60° rotation, so the hull never
 *   implies a heading — in a thrust-based scheme each axis is a valid
 *   forward, so thrust direction is read from the engine flames, not the
 *   silhouette.
 * - `asteroids`: the hexagon's rear edge (-x, opposite the nose) is cut
 *   into a **concave** V-notch (midpoint inset ≈ 40% of the circumradius),
 *   so the silhouette points along the
 *   direction of travel while turning and thrusting. The whole object
 *   (hull + engines) rotates by the facing angle so the cue visibly follows
 *   the heading (AC2); stationary keeps the most recent heading.
 * All outer hull vertices keep the `shipSize / 2` circumradius (the notch
 * is an inward cut) and the engine ports stay in the same local frame
 * (AC3).
 */
export class Player extends Phaser.GameObjects.Graphics {
  private _movementState: MovementState & { facing?: number; angularVelocity?: number };
  private _input: ControlInput;
  /** The active pluggable movement model for the current scheme (AC5). */
  private _model!: MovementModel;
  private _scheme: ControlSchemeType = 'fourDirectional';
  /** Animated flame length per engine port in px (0 = no flame drawn). */
  private _flameLens: Record<string, number> = {};
  /**
   * Optional fractional thrust components (dx positive = right, dy
   * positive = down), set via {@link setThrustComponents} for
   * analog/partial input (4-directional scheme only). When null, the
   * boolean {@link _input} drives engine selection (scale 1.0 per axis).
   */
  private _componentThrust: { dx: number; dy: number } | null = null;
  private _config: PlayerMovementConfig;

  /**
   * Nominal movement config (the ship's tuned physics). The live `_config`
   * mirrors these values; there is no run-time movement scaling any more
   * (Speed Boost is weapons-only — AH-0MWLU8A7P001O391).
   */
  private _baseConfig: PlayerMovementConfig;

  /** Current live fire-rate multiplier (1 = normal, 1.5 = Speed Boost boosted). */
  private _fireRateMultiplier = 1;

  // ── Weapon system (AC1–AC4) ─────────────────────────────────────
  // Cumulative model: the permanent cannon plus any collected timed
  // weapons (Spread/Dual/Rapid), each with its own independent 10 s
  // countdown from collection. Fire timing is each weapon's Euclidean
  // pattern on one shared lattice (AH-0MVYA1V8Z009SHMR), phase-locked to a
  // shared beat clock (AH-0MUAYB8EH005RJ8B) rather than per-weapon
  // free-running cooldowns.

  /** Permanent weapons — always active, never expire (cannon + chosen permanents). */
  private readonly _permanentWeapons: Set<WeaponId> = new Set(['cannon']);
  /** Collected timed weapons → remaining lifetime in ms (10 s each, independent countdown). */
  private _weaponTimers: Map<WeaponId, number> = new Map();
  /**
   * Run-scoped **permanent** weapon level (hold-full grants only, parent
   * AH-0MUPMPCB2009J54J). Uncollected weapons are absent (level 0 = base).
   * Permanent grants never expire and are cleared only by
   * {@link resetWeaponLevels} on run restart (AC7).
   */
  private _permanentWeaponGrants: Map<WeaponId, number> = new Map();
  /**
   * Active **temporary** weapon stacks (field pickups). Each field pickup
   * adds one stack tied to the weapon's 10 s timed window; the stack is
   * cleared when the window expires in {@link tickWeaponTimers}, so a field
   * pickup's level never persists after the weapon times out
   * (AH-0MUX802450085VZZ).
   */
  private _tempWeaponStacks: Map<WeaponId, number> = new Map();
  /** Run-scoped power-up level store — every collection levels the power-up (parent AH-0MUV5CLVO002ZHS9). */
  private _powerUpLevelStore: PowerUpLevelStore = new PowerUpLevelStore();
  /**
   * Absolute beat-clock time (ms, an onset tick of the weapon's Euclidean
   * pattern) of each active weapon's next shot
   * (AH-0MVYA1V8Z009SHMR).
   */
  private _weaponNextShot: Map<WeaponId, number> = new Map();
  /** Beat-clock time (ms, an onset tick) of each active weapon's most recent shot. */
  private _weaponLastShot: Map<WeaponId, number> = new Map();
  /**
   * The Euclidean fire pattern currently sounding for each active weapon,
   * resolved from the ladder for its live level and scaled onto the live
   * lattice (AH-0MVYA1V8Z009SHMR).
   */
  private _weaponPatterns: Map<WeaponId, ActiveFirePattern> = new Map();
  /**
   * Upgrade morphs waiting for the next bar downbeat. A pattern change never
   * takes effect mid-bar: the new `(k, n, rotation)` is queued here and
   * activated on the bar boundary (AH-0MVYA1V8Z009SHMR).
   */
  private _weaponPendingPatterns: Map<WeaponId, PendingFirePattern> =
    new Map();

  // ── Weapon evolutions (epic AH-0MWL7OWPF003E4TP, field tier) ─────
  // The one resolver (`utils/weaponEvolutions.ts`) decides whether a pairing
  // is live. While it is, the two halves do **not** fire their own patterns;
  // the evolved cadence fires instead on the same shared lattice.

  /** The evolution currently sounding (`null` when no pairing is live). */
  private _evolutionSounding: EvolutionSchedule | null = null;
  /**
   * Evolutions the fleet **bought** in the hangar and this run may fuse
   * (AH-0MX4WTJVP009TPT5). Granted by the deployment
   * ({@link grantPurchasedEvolutions}); empty means nothing evolved, so no
   * pairing fires however high its halves' levels are.
   */
  private _purchasedEvolutions: Set<EvolvedWeaponId> = new Set();
  /** The sounding evolution's active pattern and precomputed onset tile. */
  private _evolutionActive: ActiveFirePattern | null = null;
  /** Absolute beat time (ms, an evolved onset tick) of the next evolved shot. */
  private _evolutionNextShot = Number.POSITIVE_INFINITY;
  /** Beat-clock time (ms) of the most recent evolved shot. */
  private _evolutionLastShot: number | undefined = undefined;
  /**
   * A stop/swap/morph waiting for the next bar downbeat. A fusion never
   * changes shape mid-bar, and an expiry stops only on the boundary so the
   * halves revert in time (epic AC3/AC6).
   */
  private _evolutionPending: PendingEvolution | null = null;
  /** The evolved weapon that fired during the most recent `tryFire` call. */
  private _evolutionFiredThisFrame: EvolvedWeaponId | null = null;
  /**
   * Latched fusion event (an evolved weapon became live), consumed once by
   * {@link Player.consumeEvolutionTransition}. Latched — never reset by
   * `tryFire` — so a fusion completed by a weapon collection (`_readyFire`)
   * survives until the shared fire path reads it.
   */
  private _evolutionFused: EvolvedWeaponId | null = null;
  /**
   * Latched expiry event (a field-tier fusion reverted on the bar downbeat),
   * consumed once by {@link Player.consumeEvolutionTransition}.
   */
  private _evolutionExpired: EvolvedWeaponId | null = null;
  /**
   * Live game rules — the tempo of the shared beat grid (defaults to the
   * persisted rules) and the legacy per-weapon subdivisions. The Euclidean
   * ladder owns the fire cadence, so `weaponSubdivisions` no longer gates
   * firing; it survives as the nominal interval reported by
   * {@link Player.getFireInterval} for the hold-full metronome
   * (AH-0MVYA1V8Z009SHMR).
   */
  private _rules: GameRules = loadRules();
  /** Shared beat clock driving phase-locked auto-fire (anchored at player start). */
  private _beatClock: BeatClock = createBeatClock({ bpm: this._rules.beatBpm });
  /** Most-recently collected weapon (primary view); falls back to cannon. */
  private _primaryWeapon: WeaponId = 'cannon';
  /** Most-recent heading in radians (fallback when stationary). */
  private _lastHeading: number | null = null;
  /** Default heading in radians when the ship has never moved (0 = right). */
  private _defaultHeading = 0;

  // Visual tuning — runtime-updatable (constructor or setConfig).
  private _shipSize: number;
  private _shipColor: number;
  private _flameColor: number;
  private _flameInnerColor: number;
  private _flameLength: number;

  constructor(scene: Phaser.Scene, config: PlayerConfig) {
    super(scene, { x: config.x, y: config.y });

    this._movementState = { x: config.x, y: config.y, vx: 0, vy: 0, facing: 0, angularVelocity: 0 };
    this._input = { up: false, down: false, left: false, right: false };

    // Use the injected config, else fall back to the saved config
    // (which itself falls back to the built-in defaults).
    const ship = config.config ?? loadShipConfig();

    this._shipSize = ship.shipSize;
    this._shipColor = ship.shipColor;
    this._flameColor = ship.thrustFlameColor;
    this._flameInnerColor = ship.thrustFlameInnerColor;
    this._flameLength = ship.thrustFlameLength;
    this._baseConfig = {
      thrust: ship.thrustAcceleration,
      maxSpeed: ship.maxSpeed,
      friction: ship.frictionDeceleration,
      rotationSpeed: ship.asteroidsRotationSpeed,
      rotationAcceleration: ship.asteroidsRotationAcceleration,
      rotationDeceleration: ship.asteroidsRotationDeceleration,
      reverseEnabled: ship.asteroidsReverseEnabled,
      reverseAcceleration: ship.asteroidsReverseThrustAcceleration,
      reverseMaxSpeed: ship.asteroidsReverseMaxSpeed,
    };
    this._config = { ...this._baseConfig };

    // Set up the model and scheme directly (avoids double-draw in the
    // constructor — `setScheme` calls `_redraw` internally).
    this._scheme = ship.controlScheme;
    this._model =
      ship.controlScheme === 'asteroids'
        ? new AsteroidsModel()
        : new FourDirectionalModel();
    this._input =
      ship.controlScheme === 'asteroids'
        ? { forward: false, turnLeft: false, turnRight: false }
        : { up: false, down: false, left: false, right: false };
    this._flameLens = {};
    for (const port of this._engines()) this._flameLens[port.port] = 0;

    // Anchor the permanent cannon's first shot on its Euclidean pattern's
    // first onset at t=0.
    this._readyFire('cannon');

    this._redraw();
  }

  // ── Engine port layout ───────────────────────────────────────────

  /** The engine port definitions for the active scheme. */
  private _engines(): ReadonlyArray<EnginePortDef> {
    return this._scheme === 'asteroids' ? ASTEROIDS_ENGINES : FOUR_DIR_ENGINES;
  }

  // ── Drawing helpers ──────────────────────────────────────────────

  private _half(multiplier: number): number {
    return (this._shipSize / 2) * multiplier;
  }

  /**
   * Redraws the whole ship (body, plus flame when one is visible).
   *
   * The hull is a hexagon whose circumradius is `shipSize / 2`, preserving
   * `shipSize` semantics for physics-adjacent callers. The four-directional
   * scheme draws the invariant regular hexagon; the Asteroids scheme cuts a
   * concave V-notch (midpoint inset ≈ 40% of the circumradius) into the rear
   * (-x) edge so the silhouette points
   * in the direction of travel (AC1). Every outer vertex stays on the
   * circumradius circle — the notch is an inward cut that never expands the
   * bounding circle (AC3).
   */
  private _redraw(): void {
    this.clear();
    this.lineStyle(2, this._shipColor, 1);

    const r = this._half(1);
    const sx = (r * Math.sqrt(3)) / 2; // r·cos(30°) — half-width
    const sy = r / 2; // r·sin(30°) — corner y-offset
    this.beginPath();
    this.moveTo(0, -r);
    this.lineTo(sx, -sy);
    this.lineTo(sx, sy);
    this.lineTo(0, r);
    this.lineTo(-sx, sy);
    if (this._scheme === 'asteroids') {
      // Concave rear edge (AC1): the straight -x edge is replaced by a
      // clearly visible inward V-notch (one interior vertex on the -x
      // side), so the hull has a forward cue that rotates with the facing.
      // The notch vertex stays inside the circumradius (bounding circle
      // unchanged, AC3).
      this.lineTo(-sx + r * ASTEROIDS_REAR_NOTCH_DEPTH_FACTOR, 0);
    }
    this.lineTo(-sx, -sy);
    this.lineTo(0, -r); // explicit closing edge back to the top vertex
    this.closePath();
    this.strokePath();

    // Small engine ports at the scheme's hull positions. Each is a
    // quarter-circle arc facing outward — the visual socket that engine
    // flames originate from (AC2). Port radius ≈ shipSize × 0.08 × size
    // (small but visible at default shipSize=20 → ~1.6px).
    const portR = this._shipSize * 0.08;
    for (const p of this._engines()) {
      this.arc(p.dx * r, p.dy * r, portR * p.size, p.arcStart, p.arcEnd, false);
    }

    this._drawFlame();
  }

  /**
   * Draws a flame from every engine port that is currently firing, each
   * animated length scaled by its thrust component (AC2/AC5).
   *
   * Each flame is anchored at its engine's port on the hull perimeter
   * (never the hull centre) and shoots along the port's outward normal —
   * i.e. away from the ship, opposite the thrust that fires it. In the
   * Asteroids scheme the normal is expressed in the ship's local frame,
   * so the flame rotates with the hull. Only ports with a visible
   * animated length draw anything, so no thrust input means no flames at
   * all (AC3).
   */
  private _drawFlame(): void {
    for (const port of this._engines()) {
      const flameLen = this._flameLens[port.port];
      if (flameLen > 0) {
        this._drawPortFlame(port, flameLen);
      }
    }
  }

  /** Draws one engine's flame (outer + inner triangle) at a port. */
  private _drawPortFlame(port: EnginePortDef, flameLen: number): void {
    const r = this._half(1);
    const ox = port.dx * r;
    const oy = port.dy * r;
    const nx = port.nx;
    const ny = port.ny;

    const tipX = ox + nx * flameLen;
    const tipY = oy + ny * flameLen;

    // Perpendicular for wing spread — scaled by the thruster size so the
    // forward-side (70%) thrusters render smaller flames (AC2).
    const wing = this._half(0.6) * port.size;
    const px = -ny * wing;
    const py = nx * wing;

    this.lineStyle(2, this._flameColor, 1);
    this.beginPath();
    this.moveTo(ox + px, oy + py);
    this.lineTo(tipX, tipY);
    this.lineTo(ox - px, oy - py);
    this.closePath();
    this.strokePath();

    // Inner flame — slightly smaller, brighter
    const innerWing = this._half(0.4) * port.size;
    const ipx = -ny * innerWing;
    const ipy = nx * innerWing;

    this.lineStyle(1, this._flameInnerColor, 1);
    this.beginPath();
    this.moveTo(ox + ipx, oy + ipy);
    this.lineTo(tipX, tipY);
    this.lineTo(ox - ipx, oy - ipy);
    this.closePath();
    this.strokePath();
  }

  // ── Input ────────────────────────────────────────────────────────

  /**
   * Sets the current control input. Accepts either input shape —
   * 4-directional `{ up, down, left, right }` or Asteroids
   * `{ forward, turnLeft, turnRight }` — the active model interprets
   * the shape matching its scheme (AC5).
   */
  setInput(input: ControlInput): void {
    const prev = { ...this._input };

    this._input = { ...input };

    // Boolean keys take over from any fractional component thrust.
    this._componentThrust = null;

    // A change in the set of pressed keys restarts the thrust flames as
    // a fresh burst from length 0 — but only while the ship is still
    // thrusting afterwards (a new direction is held). Releasing all
    // keys keeps the decay path so the flames shrink away naturally.
    const keysChanged = !this._inputsEqual(prev, input);
    if (keysChanged && this._model.getEngineActivity(
      this._movementState,
      input,
      null,
      this._config,
    ).length > 0) {
      for (const port of this._engines()) this._flameLens[port.port] = 0;
    }
  }

  getInput(): ControlInput {
    return { ...this._input };
  }

  private _inputsEqual(a: ControlInput, b: ControlInput): boolean {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const k of keys) {
      if ((a as unknown as Record<string, boolean>)[k]
        !== (b as unknown as Record<string, boolean>)[k]
      ) {
        return false;
      }
    }
    return true;
  }

  /**
   * Feeds fractional thrust components so each flame scales by its
   * component (e.g. up 0.5 + right 1.0 → a half-length bottom flame and
   * a full-length left flame). Maps to the same engine-firing rule as
   * {@link setInput} (the engine whose outward normal opposes each
   * component fires). 4-directional scheme only — a subsequent
   * {@link setInput} call takes over.
   */
  setThrustComponents(dx: number, dy: number): void {
    this._componentThrust = { dx, dy };
  }

  /**
   * Returns a copy of the current movement state (position + velocity,
   * plus facing when the active scheme tracks one). Exposed for tests
   * and the scene's magnet/speed integrations.
   */
  getMovementState(): MovementState & { facing?: number; angularVelocity?: number } {
    return { ...this._movementState };
  }

  // ── Control scheme (AC3, AC5) ────────────────────────────────────

  /**
   * Returns the active control scheme.
   */
  getScheme(): ControlSchemeType {
    return this._scheme;
  }

  /**
   * Swaps the pluggable movement model to `scheme`, resetting the input
   * to the scheme's neutral state and the flame animation to zero, then
   * re-draws. The ship keeps its position/velocity; only the control
   * interpretation (and the visual engine layout) changes.
   */
  setScheme(scheme: ControlSchemeType): void {
    if (scheme === this._scheme) {
      // Early return — no scheme change, no redraw needed here.
      // Callers (e.g. setConfig) perform their own redraw for tuning
      // changes, so we never double-draw.
      return;
    }
    this._scheme = scheme;
    this._model = scheme === 'asteroids' ? new AsteroidsModel() : new FourDirectionalModel();
    // Reset the input to the scheme-appropriate neutral shape.
    this._input = scheme === 'asteroids'
      ? { forward: false, turnLeft: false, turnRight: false }
      : { up: false, down: false, left: false, right: false };
    this._componentThrust = null;
    // Facing state: keep any existing velocity/position, reset facing
    // to 0 so the ship starts pointing right in Asteroids mode (and
    // zero the angular velocity so no residual spin carries over).
    this._movementState = { ...this._movementState, facing: 0, angularVelocity: 0 };
    // Reset flame animation for the current engine layout.
    this._flameLens = {};
    for (const port of this._engines()) this._flameLens[port.port] = 0;
    this.setRotation(0);
    this._redraw();
  }

  // ── Config ───────────────────────────────────────────────────────

  /**
   * Live-updates the ship's tuning values: physics (thrust, max speed,
   * rotation speed), scheme and rendering (size, colours, flame length),
   * re-drawing immediately.
   */
  setConfig(config: ShipConfig): void {
    this._shipSize = config.shipSize;
    this._shipColor = config.shipColor;
    this._flameColor = config.thrustFlameColor;
    this._flameInnerColor = config.thrustFlameInnerColor;
    this._flameLength = config.thrustFlameLength;
    this._baseConfig = {
      thrust: config.thrustAcceleration,
      maxSpeed: config.maxSpeed,
      friction: config.frictionDeceleration,
      rotationSpeed: config.asteroidsRotationSpeed,
      rotationAcceleration: config.asteroidsRotationAcceleration,
      rotationDeceleration: config.asteroidsRotationDeceleration,
      reverseEnabled: config.asteroidsReverseEnabled,
      reverseAcceleration: config.asteroidsReverseThrustAcceleration,
      reverseMaxSpeed: config.asteroidsReverseMaxSpeed,
    };
    this._applyBaseConfig();
    // Loading a saved config restores its control scheme (AC4). If the
    // scheme changed, setScheme already redrew with the new engine
    // layout; otherwise we redraw here for the tuning changes.
    const schemeChanged = config.controlScheme !== this._scheme;
    this.setScheme(config.controlScheme);
    if (!schemeChanged) {
      this._redraw();
    }
  }

  /**
   * Applies a live fire-rate multiplier (Speed Boost: +50% rate of fire).
   * The live lattice step is divided by `multiplier`, so the ship's patterns
   * play `multiplier`× as fast while keeping their authored shape — and every
   * active weapon is re-anchored on the new lattice so shots stay phase-locked
   * (no drift) after the change. 1 = normal fire rate.
   *
   * A fire-rate multiplier is a **tempo** change of the player's own rhythm,
   * never an upgrade morph, so it takes effect immediately; upgrade morphs are
   * the ones queued to a bar downbeat (AH-0MVYA1V8Z009SHMR).
   */
  setFireRateMultiplier(multiplier: number): void {
    if (this._fireRateMultiplier === multiplier) return;
    this._fireRateMultiplier = multiplier;
    const now = this._beatClock.now();
    for (const weaponId of this.getActiveWeapons()) {
      this._refreshPattern(weaponId, now);
    }
    this._refreshEvolution(now);
  }

  /**
   * Applies live game rules (the shared beat tempo) and re-anchors every
   * active weapon's pattern on the new lattice, so a tempo change immediately
   * changes the firing cadence (AH-0MUAYB8EH005RJ8B, AH-0MVYA1V8Z009SHMR).
   * Mirrors the `setConfig` hot-reload pattern.
   *
   * The per-weapon `weaponSubdivisions` rule no longer gates firing: the
   * Euclidean ladder owns the cadence. It survives as the legacy nominal
   * interval reported by {@link Player.getFireInterval}.
   */
  setRules(rules: GameRules): void {
    this._rules = rules;
    const now = this._beatClock.now();
    for (const weaponId of this.getActiveWeapons()) {
      this._refreshPattern(weaponId, now);
    }
    this._refreshEvolution(now);
  }

  /**
   * Current live fire-rate multiplier (1 = normal, 1.5 = Speed Boost boosted).
   * Exposed so scenes and tests can verify the applied multiplier without
   * inferring it from fire timing.
   */
  getFireRateMultiplier(): number {
    return this._fireRateMultiplier;
  }

  /**
   * Current effective movement config (the nominal ship tuning). Exposed for
   * tests and the scene's magnet/speed integrations.
   */
  getMovementConfig(): MovementConfig {
    const { thrust, maxSpeed, friction } = this._config;
    return { thrust, maxSpeed, friction };
  }

  /**
   * Whether the ship's reverse (retro) thruster is enabled
   * (AH-0MV1J0OHP0072XA5 · AC4).  Read by the demo-bot snapshot so the bot
   * respects the player's thruster configuration.
   */
  isReverseEnabled(): boolean {
    return this._config.reverseEnabled;
  }

  /**
   * The ship's live rotation tuning (Asteroids scheme): top speed, spin-up and
   * spin-down rates. Exposed so the demo bot can predict its **stop heading**
   * with the ship's actual physics instead of hard-coding rotation constants
   * (AH-0MV1DUSM2005HL98 · AC1).
   */
  getRotationConfig(): {
    rotationSpeed: number;
    rotationAcceleration: number;
    rotationDeceleration: number;
  } {
    const { rotationSpeed, rotationAcceleration, rotationDeceleration } =
      this._config;
    return { rotationSpeed, rotationAcceleration, rotationDeceleration };
  }

  /**
   * The ship's live thruster physics — forward `thrustAcceleration`,
   * `maxSpeed` and `frictionDeceleration` plus the reverse trio
   * (`reverseEnabled` / `reverseAcceleration` / `reverseMaxSpeed`). Exposed so
   * the demo-bot snapshot can carry the player's actual tuning instead of
   * hard-coded physics (AH-0MV85WFWD0029DL7 · AC1). Reads the live/effective
   * `_config` like {@link getRotationConfig}, and
   * uses the `ShipConfig`-term field names so the snapshot shape matches the
   * player's tuning UI.
   */
  getThrusterConfig(): {
    thrustAcceleration: number;
    maxSpeed: number;
    frictionDeceleration: number;
    reverseEnabled: boolean;
    reverseAcceleration: number;
    reverseMaxSpeed: number;
  } {
    const {
      thrust,
      maxSpeed,
      friction,
      reverseEnabled,
      reverseAcceleration,
      reverseMaxSpeed,
    } = this._config;
    return {
      thrustAcceleration: thrust,
      maxSpeed,
      frictionDeceleration: friction,
      reverseEnabled,
      reverseAcceleration,
      reverseMaxSpeed,
    };
  }

  /**
   * The speed (px/s) of the ship's **primary travelling shot** — the shared
   * `PLAYER_BULLET_SPEED` every travelling player projectile flies at. Exposed
   * so the demo-bot snapshot can carry the ship's live projectile speed into
   * the aim solve's time of flight instead of the bot's enemy-bullet
   * assumption (AH-0MWR04ZDU0005O8J · AC2). Pod (orbit) weapons fire slower
   * (300 px/s) and are accepted as within the aim error of this primary shot.
   */
  getProjectileSpeed(): number {
    return PLAYER_BULLET_SPEED;
  }

  /**
   * The ship's **effective weapon reach** (px) — the farthest a shot from the
   * current active loadout can still connect (AH-0MWPOET5A002IPTP ·
   * fire-discipline remediation).
   *
   * The demo bot uses it to be aware of the range of its weapons: a target
   * beyond this reach cannot be hit, so holding station and firing at it is
   * firing at nothing. The value is the **maximum** reach among the active
   * weapons, because the ship auto-fires every active weapon together:
   *
   * - a travelling shot reaches `PLAYER_BULLET_SPEED × bulletLifetime`
   *   (every travelling player projectile flies at the shared speed);
   * - a hitscan beam reaches its authored `hitscan.length`;
   * - a random-detonation AOE (mortar) reaches
   *   `aoe.projectileSpeed × bulletLifetime`;
   * - an instant `'onFire'` AOE (nova/arc) resolves at the ship, so its reach
   *   is its effect radius.
   *
   * A level-resolved definition already carries the level multipliers through
   * {@link getWeaponDef}, so levelling a weapon extends its reach here too.
   * Exposed through the structural `BotPlayerSource` seam so `src/ai` never
   * hard-codes a weapon constant.
   */
  getEffectiveWeaponRange(): number {
    let reach = 0;
    for (const weaponReach of this.getWeaponReaches()) {
      if (weaponReach > reach) {
        reach = weaponReach;
      }
    }
    return reach;
  }

  /**
   * The **per-weapon reach** (px) of every active weapon, in
   * {@link getActiveWeapons} order (AH-0MXLUFQ5C005ZID4). Uses the same
   * per-weapon reach rules as {@link getEffectiveWeaponRange} (travelling
   * shots, hitscan beams, random-detonation AOE and instant AOE) and the same
   * level-resolved {@link getWeaponDef}, so a `bulletLifetime` upgrade moves
   * the affected entries. Non-finite reaches are omitted; an empty active
   * loadout returns an empty array. The scalar getter remains the maximum
   * over this list, and the bot layer reads it only through the structural
   * snapshot seam.
   */
  getWeaponReaches(): number[] {
    const reaches: number[] = [];
    for (const weaponId of this.getActiveWeapons()) {
      const def = this.getWeaponDef(weaponId);
      const weaponReach = def.hitscan
        ? def.hitscan.length
        : def.aoe
          ? def.aoe.trigger === 'onRandom'
            ? (def.aoe.projectileSpeed ?? PLAYER_BULLET_SPEED) *
              def.bulletLifetime
            : def.aoe.radius
          : PLAYER_BULLET_SPEED * def.bulletLifetime;
      if (Number.isFinite(weaponReach)) {
        reaches.push(weaponReach);
      }
    }
    return reaches;
  }

  /**
   * Copies the nominal config into the live config. There is no run-time
   * movement scaling any more (Speed Boost is weapons-only), so this is a
   * plain assignment rather than a multiplier application.
   */
  private _applyBaseConfig(): void {
    this._config = { ...this._baseConfig };
  }

  // ── Heading ──────────────────────────────────────────────────────

  /**
   * Returns the ship's current heading in radians (0 = right,
   * positive = clockwise). In the Asteroids scheme this is the ship's
   * facing angle (the direction its nose points, AC1); in the
   * 4-directional scheme it is derived from the current velocity vector,
   * falling back to the most recent non-zero heading when stationary
   * (AC1, GDD §2.3).
   *
   * @returns Heading in radians.
   */
  getHeading(): number {
    const facing = this._model.getFacing(this._movementState);
    if (facing !== null) return this._normaliseAngle(facing);
    this._lastHeading = computeHeading(
      this._movementState.vx,
      this._movementState.vy,
      this._lastHeading,
      this._defaultHeading,
    );
    return this._lastHeading;
  }

  /**
   * Sets the heading the ship reports **while it has never moved** (the
   * stationary fallback), in radians (`0` = right/east, positive clockwise).
   *
   * The shipped game never needs this — the player steers, so a real
   * movement history always exists. A *captured* scene takes no input, so the
   * ship stays at the constructor default (0 = right) and every shot flies
   * sideways past the enemies above it; a capture setup sets this so the
   * stationary ship aims up the screen (AH-0MVTJW9JW002PHJG). Non-finite
   * values are ignored.
   *
   * @param radians — the stationary heading in radians.
   */
  setDefaultHeading(radians: number): void {
    if (!Number.isFinite(radians)) return;
    this._defaultHeading = radians;
    // The fallback only applies when no movement history exists; seed the
    // "last heading" too so a ship that has not moved yet reports it now.
    this._lastHeading = radians;
    // The rotating (Asteroids) model reports the movement state's `facing`
    // (`?? 0`, i.e. right) instead of the fallback, and a stationary ship
    // keeps it at its initial 0 — face the configured heading there too.
    this._movementState = { ...this._movementState, facing: radians };
  }

  private _normaliseAngle(angle: number): number {
    return ((angle % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  }

  // ── Weapon collection (AC1–AC4) ─────────────────────────────────

  /**
   * Returns the ids of all currently active weapons — the permanent
   * cannon plus every collected timed weapon that has not yet expired
   * (cannon first, then collected weapons in collection order). AC1.
   */
  getActiveWeapons(): WeaponId[] {
    return [...this._permanentWeapons, ...this._weaponTimers.keys()];
  }

  /**
   * Returns true when the given weapon is currently active (in the
   * collection, or the permanent cannon).
   */
  hasWeapon(weaponId: WeaponId): boolean {
    return this._permanentWeapons.has(weaponId) || this._weaponTimers.has(weaponId);
  }

  /**
   * Collects a weapon power-up: **adds** it to the active set with a
   * fresh 10-second countdown (AC1, AC2 — collection is cumulative, no
   * replacement). Re-collecting an already-active timed weapon resets
   * only that weapon's own timer; other weapons are unaffected. The
   * cannon is permanent and collecting it is a no-op.
   *
   * @param weaponId — The weapon power-up to add ('spread' | 'dual' | 'rapid').
   * @param permanent — When true, the weapon is granted **permanently** for
   *   the current run (used by the hold-full choice) and never expires; when
   *   false, the pickup adds a **temporary** stack tied to the weapon's own
   *   timed window (AH-0MUX802450085VZZ).
   *
   * **Per-upgrade TTL rule (parent AH-0MVSTKGC3003OMAC).** Every field pickup
   * — weapon or power-up — opens a temporary level window, and the window
   * length is a property of the item, never one global constant. A weapon's
   * TTL is its own 10 s window ({@link WEAPON_TIMEOUT_MS}, surfaced through
   * `resolveWeaponTemporaryWindow` so a future weapon definition can declare
   * its own); the power-ups resolve theirs through `resolveTemporaryWindow`
   * (their level-resolved effect duration for the timed kinds, catalogue
   * `temporaryWindow` data for the instant kinds). No kind is exempt.
   *
   * A field pickup's temporary level is cleared when the weapon times out
   * ({@link tickWeaponTimers}); a permanent grant survives the run. Only
   * {@link resetWeaponLevels} clears the permanent level, on run restart.
   *
   * **A permanent grant never strands a temporary stack (AC3,
   * AH-0MVUGI4IC006PUS5).** The weapon's temporary window is carried by
   * `_weaponTimers`; a permanent weapon has no window at all (`∞` in the
   * HUD), so the permanent branch **clears the weapon's temporary stacks at
   * grant time** — the immediate-clear strategy, not keep-the-window. The
   * effective level is unchanged by the clear (the grant itself already
   * raised the permanent component by one), and the level can no longer sit
   * one stack above the permanent grant for the rest of the run.
   */
  equipWeapon(weaponId: WeaponId, permanent = false): void {
    if (!isTimedWeapon(weaponId)) {
      return; // cannon is always active and never times out (AC2)
    }
    if (!WEAPON_CATALOGUE[weaponId]) {
      return;
    }
    // Defence in depth: a temporary stack is only valid while the window that
    // expires it exists, so drop any orphan before this collection.
    this._reconcileTemporaryWeaponStacks();
    if (permanent) {
      // A hold-full reward raises the **permanent** level for the run: the
      // weapon is active forever with no countdown (AC2). The permanent
      // grant also **clears the temporary stacks** (AC3): keeping them would
      // make a still-open field pickup permanent, because this branch stops
      // the only timer that could expire it. The effective level is
      // unchanged — permanent +1, temporary −1.
      this._permanentWeaponGrants.set(
        weaponId,
        this.getPermanentWeaponLevel(weaponId) + 1,
      );
      this._permanentWeapons.add(weaponId);
      this._clearTemporaryWeaponStacks(weaponId);
      this._primaryWeapon = weaponId;
      this._readyFire(weaponId);
      return;
    }
    // A field pickup raises the **temporary** level only, tied to the
    // weapon's fresh independent 10 s countdown (AC1/AC2). When the window
    // expires the stack is cleared (see {@link tickWeaponTimers}).
    this._addTemporaryWeaponStack(weaponId);
    this._primaryWeapon = weaponId;
    this._readyFire(weaponId);
  }

  /**
   * The **single writer** of a temporary weapon level (AC3,
   * AH-0MVUGI4IC006PUS5): a temporary stack is always added together with the
   * 10 s window that will expire it, so no collection path can create one
   * without a window.
   */
  private _addTemporaryWeaponStack(weaponId: WeaponId): void {
    this._tempWeaponStacks.set(
      weaponId,
      this.getTempWeaponStacks(weaponId) + 1,
    );
    this._weaponTimers.set(weaponId, WEAPON_TIMEOUT_MS);
  }

  /**
   * Clears a weapon's temporary level **and** the window that tracks it —
   * the permanent-grant strategy (AC3). Leaving either behind would make a
   * field pickup permanent (a stack with no window never expires) or leave a
   * stray countdown on a permanent weapon (a window with no stack).
   */
  private _clearTemporaryWeaponStacks(weaponId: WeaponId): void {
    this._tempWeaponStacks.delete(weaponId);
    this._weaponTimers.delete(weaponId);
    this._weaponNextShot.delete(weaponId);
    this._weaponLastShot.delete(weaponId);
  }

  /**
   * Defensive guard for the temporary-level invariant (AC3): every temporary
   * weapon stack must have an open window to expire it. A future third write
   * path that adds a stack without a timer would otherwise make the field
   * pickup permanent for the rest of the run, so any such orphan is dropped
   * here instead. Called from {@link equipWeapon} and
   * {@link tickWeaponTimers}; never a new counter, just a reconciliation of
   * the two existing maps.
   */
  private _reconcileTemporaryWeaponStacks(): void {
    for (const id of [...this._tempWeaponStacks.keys()]) {
      if (this._weaponTimers.has(id)) continue;
      this._tempWeaponStacks.delete(id);
    }
  }

  /**
   * Clears all timed weapons (Spread, Dual, Rapid), leaving only the
   * permanent cannon (AC4 — Reset power-up). The Reset power-up itself
   * is never a weapon and is never added to the active set.
   *
   * Also clears any hold-full choice weapons granted permanently for the
   * run — a Reset returns the ship to the bare cannon, but its **permanent
   * level** is retained so re-collecting it later resumes at the earned
   * strength.
   *
   * **Temporary levels are cleared** (AH-0MUX802450085VZZ): a Reset ends the
   * active timed windows, so the temporary (field-pickup) stacks tied to
   * them go with them. **Permanent levels are retained** (AC6) and only a
   * run restart clears them ({@link resetWeaponLevels}).
   */
  resetWeapon(): void {
    this._weaponTimers.clear();
    this._weaponNextShot.clear();
    this._weaponLastShot.clear();
    this._weaponPatterns.clear();
    this._weaponPendingPatterns.clear();
    // A Reset ends every active timed window, so a field fusion ends with it.
    this._clearEvolution();
    // A Reset ends every active timed window, so the temporary levels tied to
    // those windows go with them; the permanent levels are retained (AC6).
    this._tempWeaponStacks.clear();
    this._permanentWeapons.clear();
    this._permanentWeapons.add('cannon');
    this._primaryWeapon = 'cannon';
    this._readyFire('cannon');
  }

  /**
   * Returns the **effective** run-scoped level of a weapon: `0` for a
   * never-collected weapon (the base, un-upgraded state), otherwise
   * `permanentGrants + tempStacks`. The effect path and the HUD readout use
   * this so a live field pickup strengthens the weapon while it lasts
   * (AC1/AC5).
   *
   * @param weaponId — The weapon whose level to read.
   */
  getWeaponLevel(weaponId: WeaponId): number {
    return (
      this.getPermanentWeaponLevel(weaponId) +
      this.getTempWeaponStacks(weaponId)
    );
  }

  /** The number of **permanent** (hold-full) grants of `weaponId` (AC4). */
  getPermanentWeaponLevel(weaponId: WeaponId): number {
    return this._permanentWeaponGrants.get(weaponId) ?? 0;
  }

  /** The number of active **temporary** (field-pickup) stacks of `weaponId`. */
  getTempWeaponStacks(weaponId: WeaponId): number {
    return this._tempWeaponStacks.get(weaponId) ?? 0;
  }

  /**
   * Snapshot of every weapon the player **permanently** owns this run, with
   * its permanent level (id → level ≥ 1). Used by the hold-full choice to
   * offer weapon level-ups that reflect only permanent progress (parent
   * AH-0MUPMPCB2009J54J, AC4). A field-only weapon is omitted, so it is
   * still offered as `★ New`.
   */
  getWeaponLevels(): Array<{ id: WeaponId; level: number }> {
    return [...this._permanentWeaponGrants.entries()]
      .filter(([, level]) => level > 0)
      .map(([id, level]) => ({ id, level }));
  }

  /**
   * Snapshot of every weapon with an **active temporary stack** (a field
   * pickup whose 10 s window has not expired). Used by the six-slot cap: a
   * temporary stack occupies a slot while it lasts (parent AH-0MVLIJT3M005HPHF,
   * producer Q4a). The cannon never appears here — `equipWeapon` ignores it.
   */
  getTempWeaponIds(): WeaponId[] {
    return [...this._tempWeaponStacks.entries()]
      .filter(([, stacks]) => stacks > 0)
      .map(([id]) => id);
  }

  /**
   * The **resolver level** for a weapon: the number of *upgrades* applied,
   * i.e. `collections − 1` (AC8). The first collection unlocks the weapon at
   * its base stats (level 1 = base, matching the pre-leveling timed-drop
   * behaviour); each further collection applies the next upgrade.
   */
  private _weaponUpgradeIndex(weaponId: WeaponId): number {
    return Math.max(0, this.getWeaponLevel(weaponId) - 1);
  }

  /**
   * Clears every weapon level (permanent **and** temporary) back to base —
   * the run-scoped reset performed on run restart (AC6/AC7). Distinct from
   * {@link resetWeapon}, which clears timed activations and only their
   * temporary stacks while deliberately retaining permanent levels.
   */
  resetWeaponLevels(): void {
    this._permanentWeaponGrants.clear();
    this._tempWeaponStacks.clear();
    // A run restart clears a permanently owned fusion exactly as it clears the
    // other owned weapons (epic AC4).
    this._clearEvolution();
  }

  /**
   * Collects a power-up: increments its run-scoped level (every
   * collection levels the power-up up, parent AH-0MUV5CLVO002ZHS9).
   * For `permanent` (hold-full) rewards, the permanent-grant count
   * also increments — relevant for Magnet/Mineral Scoop hybrid semantics.
   *
   * @param id — The power-up collected.
   * @param permanent — True for a hold-full permanent reward.
   * @returns The new collection level.
   */
  collectPowerUp(id: PowerUpId, permanent = false): number {
    return this._powerUpLevelStore.collect(id, permanent);
  }

  /**
   * Removes **every** run-scoped trace of power-up `id` — its permanent and
   * temporary level, pooled consumable charges, in-flight recharge timers and
   * ownership flag.
   *
   * A setup/gym-layer operation: the power-up levelling gym uses it to drop one
   * six-slot kind so a manually assigned control can take the slot
   * (AH-0MW82M3LB007OQG6 AC3). It delegates straight to the single
   * {@link PowerUpLevelStore} so no scene re-implements the clear and the
   * six-slot accounting sees the slot genuinely free.
   */
  removePowerUp(id: PowerUpId): void {
    this._powerUpLevelStore.remove(id);
  }

  /** The run-scoped collection level of `id` (0 when never collected). */
  getPowerUpLevel(id: PowerUpId): number {
    return this._powerUpLevelStore.getLevel(id);
  }

  /**
   * The player's single run-scoped power-up level store. Scenes inject this
   * **same instance** into their `EffectsRegistry` so the effect path and the
   * hold-full choice consume one level model with no double-counting
   * (AH-0MUV5CLW6005VF7K, Q1=A).
   */
  getPowerUpLevelStore(): PowerUpLevelStore {
    return this._powerUpLevelStore;
  }

  /**
   * Snapshot of every power-up the player has collected this run, with its
   * current level (id → level ≥ 1). Used by the hold-full choice to offer
   * power-up level-ups that reflect the run's progress (AH-0MUV5CLVO002ZHS9).
   * A never-collected power-up is omitted (level 0).
   */
  getPowerUpLevels(): Array<{ id: PowerUpId; level: number }> {
    return this._powerUpLevelStore.getLevels();
  }

  /**
   * Snapshot of every power-up with an active **temporary** (field-pickup)
   * stack — the temporary half of the six-slot occupancy view (parent
   * AH-0MVLIJT3M005HPHF, producer Q4a). Derived from the single power-up level
   * store, never counted separately.
   */
  getTempPowerUpIds(): PowerUpId[] {
    return this._powerUpLevelStore.getTempPowerUpIds();
  }

  /**
   * Clears every power-up level back to base — the run-scoped reset
   * performed on run restart. Distinct from {@link resetWeapon}, which
   * clears only timed *activations* and deliberately retains levels.
   */
  resetPowerUpLevels(): void {
    this._powerUpLevelStore.reset();
  }

  /**
   * Returns the most-recently collected timed weapon, or 'cannon' when
   * no timed weapons are active. Backward-compatible single-weapon view
   * (used by scene audio cues and legacy callers).
   */
  getEquippedWeapon(): WeaponId {
    return this._primaryWeapon;
  }

  /**
   * Returns the **level-resolved** weapon definition for a given weapon id,
   * defaulting to the most-recently collected weapon (backward-compatible
   * no-arg form) (AC4).
   *
   * A weapon at level 0/1 returns the base catalogue definition unchanged
   * (AC8): the first collection unlocks the weapon at its base stats, and
   * each *further* collection applies the next upgrade. At upgrade index ≥ 1
   * the scalar and pattern variables are applied to a copy: `fireRateMs`
   * (quantised to the beat grid), `offsets` (projectile count / spread),
   * `bulletSize` and `bulletLifetime` multipliers, and the AOE descriptor's
   * `radius` for AOE weapons.
   *
   * @param weaponId — Weapon to look up (defaults to the primary weapon).
   */
  getWeaponDef(weaponId?: WeaponId): WeaponDefinition {
    const id = weaponId ?? this._primaryWeapon;
    return resolveWeaponDefinition(id, this._weaponUpgradeIndex(id));
  }

  /**
   * Advances every timed weapon's countdown by `dtMs` milliseconds and
   * removes (silently drops) any weapon whose 10-second timer has fully
   * elapsed — it stops firing immediately (AC2, AC5). The permanent
   * cannon never expires. Safe no-op with no timed weapons active.
   *
   * @param dtMs — Delta time in milliseconds.
   */
  tickWeaponTimers(dtMs: number): void {
    // The guard runs before the early return so an orphaned stack is dropped
    // even when no window is left to tick (AC3, AH-0MVUGI4IC006PUS5).
    this._reconcileTemporaryWeaponStacks();
    if (dtMs <= 0 || this._weaponTimers.size === 0) return;
    for (const [id, remaining] of [...this._weaponTimers]) {
      const next = remaining - dtMs;
      if (next <= 0) {
        this._weaponTimers.delete(id);
        this._weaponNextShot.delete(id);
        this._weaponLastShot.delete(id);
        // The weapon stops sounding, so its pattern (and any morph queued for
        // it) is retired with it; a re-collection resolves a fresh pattern
        // from the level in force then (AH-0MVYA1V8Z009SHMR).
        this._weaponPatterns.delete(id);
        this._weaponPendingPatterns.delete(id);
        // The timed window has expired, so its temporary level is removed;
        // the permanent level (if any) reverts the effective level (AC1).
        this._tempWeaponStacks.delete(id);
        if (this._primaryWeapon === id) {
          // Fall back to the most recently collected remaining weapon.
          const stillActive = [...this._weaponTimers.keys()];
          this._primaryWeapon = stillActive.length > 0
            ? stillActive[stillActive.length - 1]
            : 'cannon';
        }
      } else {
        this._weaponTimers.set(id, next);
      }
    }
    // A half expiring can end a field fusion: re-read the resolver so the
    // evolved weapon stops on the next bar downbeat and the surviving half
    // reverts to its own pattern (epic AC3).
    this._refreshEvolution(this._beatClock.now());
  }

  // ── Auto-fire emission (AC1–AC3) ─────────────────────────────────

  /**
   * Legacy **nominal** fire interval for a weapon in ms — its configured beat
   * subdivision (`weaponSubdivisions` + `beatBpm` from the game rules),
   * scaled by the live fire-rate multiplier (Speed Boost: `/1.5` fires
   * 50 % more often).
   *
   * The Euclidean ladder owns the real cadence (AH-0MVYA1V8Z009SHMR): a
   * patterned weapon fires on the irregular onsets returned by
   * {@link Player.getFirePattern}, not on this interval. The value survives as
   * the nominal rate the hold-full overlay's ghost metronome paces against, so
   * that shipped feature keeps a stable phase reference.
   */
  private _effectiveInterval(weaponId: WeaponId): number {
    const baseInterval = weaponFireRateMs(
      weaponId,
      this._rules.weaponSubdivisions,
      this._rules.beatBpm,
    );
    // Weapon leveling raises the fire rate on each *upgrade* (the second and
    // later collections; the first collection is base — AC8). Divide by the
    // upgrade's fire-rate multiplier, then re-quantise so the leveled cadence
    // stays on the shared beat grid (parent AH-0MUPMPCB2009J54J). At upgrade
    // index 0 the multiplier is 1 and the base interval is already on-grid,
    // so this is a no-op and the existing cadence (and Speed Boost behaviour) is
    // unchanged.
    const upgradeIndex = this._weaponUpgradeIndex(weaponId);
    const levelMultiplier =
      upgradeIndex > 0
        ? resolveWeaponAtLevel(weaponId, upgradeIndex).fireRate
        : 1;
    const leveledInterval = quantiseFireRateMs(
      baseInterval / levelMultiplier,
      this._rules.beatBpm,
    );
    return leveledInterval / this._fireRateMultiplier;
  }

  /**
   * The legacy **nominal** fire interval (ms) for `weaponId`, derived from
   * the configured BPM/subdivision and scaled by the live fire-rate
   * multiplier (see {@link Player._effectiveInterval}). Exposed so the
   * hold-full metronome and tests can read the nominal cadence directly; the
   * authoritative cadence is the weapon's Euclidean pattern
   * ({@link Player.getFirePattern}).
   */
  getFireInterval(weaponId: WeaponId): number {
    return this._effectiveInterval(weaponId);
  }

  /**
   * The Euclidean fire pattern `patternFor(weaponId, level)` currently
   * sounding for `weaponId`: `{ k, n, rotation, stepMs }` as a pure function
   * of the weapon's ladder level (AH-0MVYA291J000CK64, consumed here by
   * AH-0MVYA1V8Z009SHMR).
   *
   * `k`, `n` and `rotation` are the authored ladder shape; `stepMs` is the
   * live lattice step, scaled from the shared 16th-note grid by the configured
   * tempo (`beatBpm`) and the live fire-rate multiplier. Every shot the weapon
   * fires lands on one of this pattern's onset ticks, and the result is
   * deterministic: the same weapon + level on the same grid always returns the
   * same value.
   *
   * `undefined` before the weapon has been scheduled (e.g. an inactive
   * weapon).
   */
  getFirePattern(weaponId: WeaponId): EuclideanPattern | undefined {
    return this._weaponPatterns.get(weaponId)?.pattern;
  }

  /**
   * The upgrade morph queued for `weaponId`, if any: the pattern that will
   * replace the active one and the bar-downbeat tick it lands on.
   * Observable so the bar-boundary morph rule is directly verifiable rather
   * than inferred from shot timing.
   */
  getPendingFirePattern(
    weaponId: WeaponId,
  ): { pattern: EuclideanPattern; effectiveAtMs: number } | undefined {
    const pending = this._weaponPendingPatterns.get(weaponId);
    if (!pending) return undefined;
    return {
      pattern: { ...pending.pattern },
      effectiveAtMs: pending.effectiveAtMs,
    };
  }

  // ── Weapon evolution observables (field tier) ───────────────────

  /**
   * Grants the fleet's **bought** evolutions to this run
   * (AH-0MX4WTJVP009TPT5).
   *
   * A purchased evolution is a permission, not a loadout entry: the one
   * resolver fuses it only while both halves are live, and the owned/field tier
   * still decides how long the fusion survives. Only authored evolved ids are
   * accepted, so corrupt launch data can never invent a "purchased" fusion;
   * repeated grants (a resumed deployment replaying the same payload) converge
   * on the same set.
   *
   * @param ids — the evolved ids the hangar sold.
   */
  grantPurchasedEvolutions(ids: readonly EvolvedWeaponId[]): void {
    for (const id of ids) {
      if ((EVOLVED_WEAPON_IDS as readonly string[]).includes(id)) {
        this._purchasedEvolutions.add(id);
      }
    }
    // No schedule update is needed here: `_refreshEvolution` re-resolves the
    // live evolution every frame, so a grant that opens a fusion (both halves
    // already live) is adopted on the next frame exactly as a weapon grant is.
  }

  /** The bought evolutions this run may fuse, in authored order. */
  getPurchasedEvolutions(): EvolvedWeaponId[] {
    return EVOLVED_WEAPON_IDS.filter((id) => this._purchasedEvolutions.has(id));
  }

  /**
   * The evolution **currently sounding**: the evolved weapon the one resolver
   * reported live, the two catalogue halves it consumes and why it is live
   * (`'field'` overlap or `'owned'` pair). `null` when no pairing is live.
   *
   * During the bar-downbeat wait after an expiry this still reports the
   * **sounding** evolution (the evolved weapon keeps firing until the
   * boundary), so {@link Player.getPendingEvolution} carries the queued stop.
   */
  getActiveEvolution(): {
    evolvedId: EvolvedWeaponId;
    baseIds: WeaponId[];
    reason: Exclude<WeaponEvolutionReason, 'none' | 'not-purchased'>;
  } | null {
    const sounding = this._evolutionSounding;
    if (!sounding) return null;
    return {
      evolvedId: sounding.evolvedId,
      baseIds: [...sounding.baseIds],
      reason: sounding.reason,
    };
  }

  /**
   * The evolution change queued for the next bar downbeat, if any. A `null`
   * `evolvedId` means the fusion is stopping; the sounding evolution is still
   * {@link Player.getActiveEvolution} until `effectiveAtMs`.
   */
  getPendingEvolution(): {
    evolvedId: EvolvedWeaponId | null;
    effectiveAtMs: number;
  } | undefined {
    const pending = this._evolutionPending;
    if (!pending) return undefined;
    return {
      evolvedId: pending.target?.evolvedId ?? null,
      effectiveAtMs: pending.effectiveAtMs,
    };
  }

  /**
   * The evolved cadence currently sounding, on the live lattice (tempo and
   * Speed Boost applied). `undefined` when no evolution is sounding.
   */
  getEvolutionFirePattern(): EuclideanPattern | undefined {
    return this._evolutionActive?.pattern;
  }

  /**
   * Beat-clock time (ms) of the most recent evolved shot — always an exact
   * onset tick of the evolved pattern on the shared lattice.
   */
  getEvolutionLastShotTime(): number | undefined {
    return this._evolutionLastShot;
  }

  /**
   * Beat-clock time (ms) of the next scheduled evolved shot — always an exact
   * onset tick of the evolved pattern.
   */
  getEvolutionNextShotTime(): number | undefined {
    return Number.isFinite(this._evolutionNextShot)
      ? this._evolutionNextShot
      : undefined;
  }

  /**
   * The evolved weapon that fired during the most recent {@link Player.tryFire}
   * call, or `null`. The shared fire path reads this to spawn the fused
   * projectile through exactly the same dispatch as a catalogue weapon.
   */
  getEvolutionFired(): EvolvedWeaponId | null {
    return this._evolutionFiredThisFrame;
  }

  /**
   * Consumes and clears one latched fusion/expiry transition, if any. The
   * shared fire path calls this after {@link Player.tryFire} to deliver each
   * transition exactly once (epic AC7): a `'fusion'` when an evolved weapon
   * became live, an `'expiry'` when a field-tier fusion reverted on the bar
   * downbeat. A fusion latched by a weapon collection survives until this is
   * read, so no transition is lost to `tryFire`'s per-frame reset.
   *
   * The fusion slot is consumed before the expiry slot, so a same-frame
   * revert-then-fuse reports the new weapon first.
   */
  consumeEvolutionTransition(): EvolutionTransition | null {
    if (this._evolutionFused !== null) {
      const evolvedId = this._evolutionFused;
      this._evolutionFused = null;
      return { kind: 'fusion', evolvedId };
    }
    if (this._evolutionExpired !== null) {
      const evolvedId = this._evolutionExpired;
      this._evolutionExpired = null;
      return { kind: 'expiry', evolvedId };
    }
    return null;
  }

  /**
   * The catalogue definition an evolved weapon fires through the shared fire
   * path: the primary half's projectile with the evolved name/colour and a
   * **single** forward shot, so a fusion never raises damage instances per
   * cadence tick (epic AC5).
   *
   * @param evolvedId - The evolved weapon to resolve.
   */
  getEvolvedWeaponDef(evolvedId: EvolvedWeaponId): WeaponDefinition {
    const level =
      this._evolutionSounding?.evolvedId === evolvedId
        ? this._evolutionSounding.level
        : 0;
    return resolveEvolvedWeaponDefinition(evolvedId, level, this._rules.beatBpm);
  }

  /**
   * Advances the shared beat clock by `dt` seconds and returns the ids of
   * the weapons that fired this frame — i.e. whose next scheduled **onset**
   * has been reached (AC1, AH-0MVYA1V8Z009SHMR).
   *
   * Each active weapon is a Euclidean rhythm: its next shot is the next onset
   * tick of its pattern at/after the current clock time, on the shared lattice
   * (`utils/euclid.ts`). Shots are therefore irregular by design and always
   * land on an exact lattice tick — never on an interval grid. All active
   * weapons share one clock and one lattice, so their onsets stay phase-locked
   * and never drift (AC2). A weapon collected mid-bar waits for its pattern's
   * next onset to fire (AC3).
   *
   * An upgrade morph is applied on a **bar downbeat** before this frame's
   * onset check, so a pattern never changes shape mid-bar; the shot is
   * attributed to the onset tick it was due on and the following onset is
   * scheduled, so phase cannot drift even across dropped frames (no catch-up
   * burst is emitted for missed onsets).
   *
   * @param dt — Delta time in seconds since the last call.
   * @returns The ids of the weapons that fired this frame.
   */
  tryFire(dt: number): WeaponId[] {
    this._evolutionFiredThisFrame = null;
    const now = this._beatClock.advance(dt * 1000);
    // Reconcile the evolved weapon first: a fusion starting suppresses the two
    // halves on this same frame, and a stop/swap lands only on a bar downbeat.
    this._refreshEvolution(now);
    const fired: WeaponId[] = [];
    // The sounding evolution consumes both halves: they do not also fire their
    // own patterns while the evolved weapon is live (epic AC3).
    const fusedBases = this._evolutionSounding?.baseIds;
    const suppressed = fusedBases ? new Set(fusedBases) : null;
    for (const weaponId of this.getActiveWeapons()) {
      if (suppressed?.has(weaponId)) continue;
      // Apply any morph whose bar downbeat has arrived, and adopt a changed
      // tempo, before deciding whether an onset is due this frame.
      this._refreshPattern(weaponId, now);
      let next = this._weaponNextShot.get(weaponId);
      if (next === undefined) {
        next = this._nextOnsetAtOrAfter(weaponId, now);
        this._weaponNextShot.set(weaponId, next);
      }
      if (next <= now + BEAT_EPSILON_MS) {
        fired.push(weaponId);
        // The shot fired on the onset it was due on — always an exact tick.
        this._weaponLastShot.set(weaponId, next);
        // Advance past the onset that just fired (`now` can be a hair *before*
        // it when the epsilon snap attributed a crossing frame to that tick, so
        // `max` guarantees strict progress and never a duplicate shot on the
        // same onset). Starting from `now` also means a missed onset is dropped
        // rather than emitted as a catch-up burst.
        this._weaponNextShot.set(
          weaponId,
          this._nextOnsetStrictlyAfter(weaponId, Math.max(now, next)),
        );
      }
    }
    // Fire the evolved weapon on its own onsets when one is sounding.
    if (this._evolutionActive && this._evolutionSounding) {
      const next = this._evolutionNextShot;
      if (next <= now + BEAT_EPSILON_MS) {
        this._evolutionFiredThisFrame = this._evolutionSounding.evolvedId;
        this._evolutionLastShot = next;
        this._evolutionNextShot = this._nextEvolutionOnsetStrictlyAfter(
          Math.max(now, next),
        );
      }
    }
    return fired;
  }

  /**
   * Anchors one weapon's first shot on its pattern (next onset at/after now)
   * and queues any level morph for the next bar downbeat
   * (AH-0MVYA1V8Z009SHMR).
   */
  private _readyFire(weaponId: WeaponId): void {
    const now = this._beatClock.now();
    this._refreshPattern(weaponId, now);
    if (!this._weaponNextShot.has(weaponId)) {
      this._weaponNextShot.set(
        weaponId,
        this._nextOnsetAtOrAfter(weaponId, now),
      );
    }
    // A collection can complete a pairing: re-read the one resolver so the
    // evolved rhythm starts (or a half's expiry is queued) at once.
    this._refreshEvolution(now);
  }

  // ── Euclidean fire-pattern scheduling (AH-0MVYA1V8Z009SHMR) ─────

  /**
   * Resolves the weapon's pattern for its live level onto the live lattice:
   * the authored ladder `(k, n, rotation)` at its tempo-scaled step, divided by
   * the live fire-rate multiplier.
   */
  private _resolveFirePattern(weaponId: WeaponId): EuclideanPattern {
    const authored = resolveWeaponPattern(
      weaponId,
      this._weaponUpgradeIndex(weaponId),
    );
    // Ladder rungs are authored on the shared 16th-note lattice, so a tempo
    // change scales every step by the same ratio (no second grid).
    const tempoScale =
      beatSubdivisionMs(SIXTEENTH_NOTE_SUBDIVISIONS, this._rules.beatBpm) /
      SIXTEENTH_NOTE_STEP_MS;
    const multiplier =
      Number.isFinite(this._fireRateMultiplier) &&
      this._fireRateMultiplier > 0
        ? this._fireRateMultiplier
        : 1;
    return {
      k: authored.k,
      n: authored.n,
      rotation: authored.rotation,
      stepMs: (authored.stepMs * tempoScale) / multiplier,
    };
  }

  /** Identity of a pattern's shape — the part an upgrade morph changes. */
  private _shapeKey(pattern: EuclideanPattern): string {
    return `${pattern.k}/${pattern.n}/${pattern.rotation}`;
  }

  /**
   * Whether `timeMs` is at/after the next bar downbeat of the live lattice —
   * the boundary an upgrade morph may land on.
   */
  private _nextBarDownbeat(timeMs: number, stepMs: number): number {
    return nextTick(
      timeMs,
      STEPS_PER_FIRE_BAR * stepMs,
      this._beatClock.anchorMs,
    );
  }

  /**
   * Makes `pattern` the weapon's active pattern and re-anchors its next shot
   * on `fromMs` (usually now, or the bar downbeat a morph landed on).
   */
  private _setActivePattern(
    weaponId: WeaponId,
    pattern: EuclideanPattern,
    fromMs: number,
  ): void {
    this._weaponPatterns.set(weaponId, {
      pattern,
      tile: euclidPattern(pattern.k, pattern.n, pattern.rotation),
    });
    this._weaponNextShot.set(
      weaponId,
      this._nextOnsetAtOrAfter(weaponId, fromMs),
    );
  }

  /**
   * Reconciles a weapon's active pattern with its live level and lattice.
   *
   * - No active pattern (first schedule) → activate immediately: a new weapon
   *   sounds its rhythm from its next onset.
   * - A different `(k, n, rotation)` (level up/down) → queue the morph for the
   *   next **bar downbeat** and keep sounding the old pattern until then, so a
   *   pattern never changes shape mid-bar.
   * - The same shape on a different lattice (tempo / Speed Boost) → adopt the
   *   new step at once; a tempo change is not a morph.
   *
   * @returns True when the active pattern was (re)anchored this call.
   */
  private _refreshPattern(weaponId: WeaponId, now: number): boolean {
    const desired = this._resolveFirePattern(weaponId);
    const active = this._weaponPatterns.get(weaponId);

    if (!active) {
      this._setActivePattern(weaponId, desired, now);
      return true;
    }

    const pending = this._weaponPendingPatterns.get(weaponId);
    if (pending) {
      const desiredShape = this._shapeKey(desired);
      let queued = pending;
      if (this._shapeKey(pending.pattern) !== desiredShape) {
        // A second upgrade arrived before the boundary: the newest shape wins,
        // still on a bar downbeat (the queued one if it is still ahead).
        queued = {
          pattern: desired,
          effectiveAtMs:
            pending.effectiveAtMs > now + BEAT_EPSILON_MS
              ? pending.effectiveAtMs
              : this._nextBarDownbeat(now, desired.stepMs),
        };
      } else if (pending.pattern.stepMs !== desired.stepMs) {
        // The lattice changed before the boundary: re-anchor the queued morph
        // on the new grid rather than firing it early.
        queued = {
          pattern: desired,
          effectiveAtMs: this._nextBarDownbeat(now, desired.stepMs),
        };
      }
      if (queued !== pending) {
        this._weaponPendingPatterns.set(weaponId, queued);
      }
      // Keep the sounding pattern on the live lattice while it waits.
      this._adoptLiveStep(weaponId, desired, now);
      if (now + BEAT_EPSILON_MS >= queued.effectiveAtMs) {
        this._weaponPendingPatterns.delete(weaponId);
        this._setActivePattern(weaponId, queued.pattern, queued.effectiveAtMs);
        return true;
      }
      return false;
    }

    if (this._shapeKey(active.pattern) !== this._shapeKey(desired)) {
      this._weaponPendingPatterns.set(weaponId, {
        pattern: desired,
        effectiveAtMs: this._nextBarDownbeat(now, desired.stepMs),
      });
      return false;
    }

    if (active.pattern.stepMs !== desired.stepMs) {
      this._setActivePattern(weaponId, desired, now);
      return true;
    }
    return false;
  }

  /** Re-anchors the active pattern on a changed lattice (tempo / Speed Boost). */
  private _adoptLiveStep(
    weaponId: WeaponId,
    desired: EuclideanPattern,
    now: number,
  ): void {
    const active = this._weaponPatterns.get(weaponId);
    if (!active || active.pattern.stepMs === desired.stepMs) return;
    this._setActivePattern(
      weaponId,
      { ...active.pattern, stepMs: desired.stepMs },
      now,
    );
  }

  /**
   * The weapon's next onset tick at/after `timeMs` — the scheduling primitive
   * for a Euclidean cadence. `Infinity` when no pattern is active.
   */
  private _nextOnsetAtOrAfter(weaponId: WeaponId, timeMs: number): number {
    const active = this._weaponPatterns.get(weaponId);
    if (!active) return Number.POSITIVE_INFINITY;
    return nextOnsetTick(
      timeMs,
      active.tile,
      active.pattern.stepMs,
      this._beatClock.anchorMs,
    );
  }

  /**
   * The weapon's next onset tick **strictly after** `timeMs` — used after a
   * shot so the onset that just fired is never repeated. `nextOnsetTick` is
   * "at or after", so an exact onset tick is advanced one lattice step first.
   */
  private _nextOnsetStrictlyAfter(
    weaponId: WeaponId,
    timeMs: number,
  ): number {
    const active = this._weaponPatterns.get(weaponId);
    if (!active) return Number.POSITIVE_INFINITY;
    const onset = nextOnsetTick(
      timeMs,
      active.tile,
      active.pattern.stepMs,
      this._beatClock.anchorMs,
    );
    if (onset > timeMs) return onset;
    return nextOnsetTick(
      timeMs + active.pattern.stepMs / 2,
      active.tile,
      active.pattern.stepMs,
      this._beatClock.anchorMs,
    );
  }

  // ── Evolution scheduling (field tier, AH-0MWU7BAXI003HBP3) ───────

  /**
   * Reads the **one** evolution resolver for the player's current active /
   * permanent weapon set and resolves the cadence a live fusion plays on the
   * live lattice. `null` when no pairing is live.
   *
   * The evolution level is the **minimum upgrade index** of the two halves, so
   * a fusion is never richer than the weaker half that earned it.
   */
  private _resolveEvolutionSchedule(): EvolutionSchedule | null {
    const resolution = resolveWeaponEvolution({
      activeWeaponIds: this.getActiveWeapons(),
      permanentWeaponLevels: this.getWeaponLevels(),
      purchasedEvolvedIds: [...this._purchasedEvolutions],
    });
    // `not-purchased` reports *why* nothing fused; only a live `owned`/`field`
    // resolution has an evolved id to sound.
    if (
      !resolution.evolvedId ||
      (resolution.reason !== 'owned' && resolution.reason !== 'field')
    ) {
      return null;
    }
    const level = this._evolutionLevelFor(resolution.baseIds);
    const authored = resolveEvolvedWeaponPattern(
      resolution.evolvedId,
      level,
      this._rules.beatBpm,
    );
    return {
      evolvedId: resolution.evolvedId,
      baseIds: [...resolution.baseIds],
      reason: resolution.reason,
      level,
      pattern: this._scaleEvolutionStep(authored),
    };
  }

  /** The evolution level: the weaker half's upgrade index (`collections − 1`). */
  private _evolutionLevelFor(baseIds: readonly WeaponId[]): number {
    if (baseIds.length === 0) return 0;
    return Math.min(
      ...baseIds.map((weaponId) => this._weaponUpgradeIndex(weaponId)),
    );
  }

  /** Scales the evolved step by the live fire-rate multiplier (Speed Boost). */
  private _scaleEvolutionStep(
    pattern: EuclideanPattern,
  ): EuclideanPattern {
    const multiplier =
      Number.isFinite(this._fireRateMultiplier) &&
      this._fireRateMultiplier > 0
        ? this._fireRateMultiplier
        : 1;
    return { ...pattern, stepMs: pattern.stepMs / multiplier };
  }

  /** True when two schedules are the same evolution of the same shape. */
  private _sameEvolution(
    first: EvolutionSchedule | null,
    second: EvolutionSchedule | null,
  ): boolean {
    const firstId = first?.evolvedId ?? null;
    const secondId = second?.evolvedId ?? null;
    if (firstId !== secondId) return false;
    if (!first || !second) return true;
    return this._shapeKey(first.pattern) === this._shapeKey(second.pattern);
  }

  /**
   * Reconciles the sounding evolution with the resolver's answer.
   *
   * - **Start** (none → live) happens at once, like a freshly collected weapon:
   *   the fusion sounds from its next onset and the halves stop firing that
   *   same frame.
   * - **Stop / swap / shape morph** is queued for the next **bar downbeat**, so
   *   a pattern never changes shape mid-bar and an expiry stops in time with
   *   the lattice; the sounding pattern keeps firing until then (epic AC3/AC6).
   * - A **tempo / Speed Boost** change only rescales the step and re-anchors
   *   immediately — a tempo change is not a morph.
   * - A **stronger claim on the same rhythm** (a second hold-full grant turns a
   *   field overlap into an owned pair, or a run restart hands the owned pair
   *   back to the field tier) is adopted in place: the pattern does not morph,
   *   so there is nothing to wait a bar downbeat for, and the reported `reason`
   *   never lags the ownership that earned it (epic AC4).
   */
  private _refreshEvolution(now: number): void {
    const due = this._evolutionPending;
    if (due && now + BEAT_EPSILON_MS >= due.effectiveAtMs) {
      this._evolutionPending = null;
      const wasSounding = this._evolutionSounding;
      this._commitEvolution(due.target, due.effectiveAtMs);
      if (due.target === null) {
        // A field-tier fusion reverted to its halves on the bar downbeat:
        // latch the expiry for the shared fire path (epic AC7).
        if (wasSounding) this._evolutionExpired = wasSounding.evolvedId;
      } else if (wasSounding?.evolvedId !== due.target.evolvedId) {
        // A different evolved weapon became live (a swap): latch the new
        // fusion so the old one is never reported as a plain revert.
        this._evolutionFused = due.target.evolvedId;
      }
    }

    const desired = this._resolveEvolutionSchedule();
    const current = this._evolutionSounding;

    const pending = this._evolutionPending;
    if (pending) {
      if (!this._sameEvolution(pending.target, desired)) {
        // The world moved on again before the boundary: re-target the change
        // (still on a bar downbeat).
        const stepMs =
          (desired ?? current)?.pattern.stepMs ??
          beatSubdivisionMs(
            SIXTEENTH_NOTE_SUBDIVISIONS,
            this._rules.beatBpm,
          );
        this._evolutionPending = {
          target: desired,
          effectiveAtMs: this._nextBarDownbeat(now, stepMs),
        };
      } else if (
        desired &&
        pending.target &&
        pending.target.pattern.stepMs !== desired.pattern.stepMs
      ) {
        // The lattice changed before the boundary: re-anchor the queued change
        // on the new grid rather than firing it early.
        this._evolutionPending = {
          target: desired,
          effectiveAtMs: this._nextBarDownbeat(now, desired.pattern.stepMs),
        };
      }
      if (current && desired) this._adoptLiveEvolutionStep(desired, now);
      return;
    }

    if (this._sameEvolution(current, desired)) {
      if (current && desired) {
        // Same evolved weapon and same rhythm: keep firing, but adopt the
        // schedule so `reason` / `level` track the ownership in force now.
        this._evolutionSounding = desired;
        if (current.pattern.stepMs !== desired.pattern.stepMs) {
          this._setEvolutionActive(desired, now);
        }
      }
      return;
    }

    if (current === null && desired !== null) {
      // A fusion became live this frame (not waiting for a downbeat): latch
      // it so the shared fire path can fire the distinct fusion cue.
      this._evolutionFused = desired.evolvedId;
      this._setEvolutionActive(desired, now);
      return;
    }

    const stepMs =
      (desired ?? current)?.pattern.stepMs ??
      beatSubdivisionMs(SIXTEENTH_NOTE_SUBDIVISIONS, this._rules.beatBpm);
    this._evolutionPending = {
      target: desired,
      effectiveAtMs: this._nextBarDownbeat(now, stepMs),
    };
  }

  /** Makes `schedule` the sounding evolution and anchors its next onset. */
  private _setEvolutionActive(
    schedule: EvolutionSchedule,
    fromMs: number,
  ): void {
    this._evolutionSounding = schedule;
    this._evolutionActive = {
      pattern: schedule.pattern,
      tile: euclidPattern(
        schedule.pattern.k,
        schedule.pattern.n,
        schedule.pattern.rotation,
      ),
    };
    this._evolutionNextShot = nextOnsetTick(
      fromMs,
      this._evolutionActive.tile,
      schedule.pattern.stepMs,
      this._beatClock.anchorMs,
    );
  }

  /** Re-anchors the sounding evolved pattern on a changed lattice. */
  private _adoptLiveEvolutionStep(
    desired: EvolutionSchedule,
    now: number,
  ): void {
    if (
      !this._evolutionActive ||
      this._evolutionActive.pattern.stepMs === desired.pattern.stepMs
    ) {
      return;
    }
    this._setEvolutionActive(desired, now);
  }

  /**
   * Commits a pending change: stop the fusion and revert the halves that are
   * still active, or adopt the new evolved schedule. A half that is still live
   * but no longer consumed by the fusion is re-anchored on the boundary tick so
   * it reverts to its own pattern in time (epic AC3).
   */
  private _commitEvolution(
    target: EvolutionSchedule | null,
    atMs: number,
  ): void {
    const previous = this._evolutionSounding;
    const nextBases = new Set<WeaponId>(target?.baseIds ?? []);
    for (const baseId of previous?.baseIds ?? []) {
      if (nextBases.has(baseId)) continue;
      if (this.hasWeapon(baseId)) {
        this._setActivePattern(
          baseId,
          this._resolveFirePattern(baseId),
          atMs,
        );
      }
    }
    if (target) {
      this._setEvolutionActive(target, atMs);
    } else {
      this._evolutionSounding = null;
      this._evolutionActive = null;
      this._evolutionNextShot = Number.POSITIVE_INFINITY;
    }
  }

  /**
   * The evolved weapon's next onset tick **strictly after** `timeMs`, so the
   * onset that just fired is never repeated (mirrors the per-weapon helper).
   */
  private _nextEvolutionOnsetStrictlyAfter(timeMs: number): number {
    const active = this._evolutionActive;
    if (!active) return Number.POSITIVE_INFINITY;
    const onset = nextOnsetTick(
      timeMs,
      active.tile,
      active.pattern.stepMs,
      this._beatClock.anchorMs,
    );
    if (onset > timeMs) return onset;
    return nextOnsetTick(
      timeMs + active.pattern.stepMs / 2,
      active.tile,
      active.pattern.stepMs,
      this._beatClock.anchorMs,
    );
  }

  /** Clears every evolution field (run restart, Reset, grid swap). */
  private _clearEvolution(): void {
    this._evolutionSounding = null;
    this._evolutionActive = null;
    this._evolutionNextShot = Number.POSITIVE_INFINITY;
    this._evolutionLastShot = undefined;
    this._evolutionPending = null;
    this._evolutionFiredThisFrame = null;
    // Drop any latched fusion/expiry transition too: a grid swap / run
    // restart must never deliver a stale cue to the new run (epic AC7).
    this._evolutionFused = null;
    this._evolutionExpired = null;
  }

  /**
   * The shared beat clock driving phase-locked auto-fire
   * (AH-0MUAYB8EH005RJ8B). Scenes read/share this single instance so player
   * fire is anchored to one grid and the clock advances with game time.
   */
  getBeatClock(): BeatClock {
    return this._beatClock;
  }

  /**
   * Replaces the beat clock — e.g. with a scene-owned shared instance — and
   * re-anchors every active weapon's pattern on the new grid so phase-locking
   * is preserved. Patterns are re-resolved immediately: a grid swap is not an
   * upgrade morph and must not wait for a bar downbeat on a grid it is leaving.
   */
  setBeatClock(clock: BeatClock): void {
    this._beatClock = clock;
    this._weaponLastShot.clear();
    this._weaponPatterns.clear();
    this._weaponPendingPatterns.clear();
    // Re-anchor the evolution on the new grid too — a grid swap is not a
    // morph and must not wait for a bar downbeat on the grid it is leaving.
    this._clearEvolution();
    for (const weaponId of this.getActiveWeapons()) {
      this._readyFire(weaponId);
    }
  }

  /**
   * Beat-clock time (ms) of `weaponId`'s most recent shot — always an exact
   * onset tick of its Euclidean pattern. Observable so tests and scene
   * harnesses can verify every emitted shot lands on the pattern without
   * inferring it from bullet timing.
   */
  getLastShotTime(weaponId: WeaponId): number | undefined {
    return this._weaponLastShot.get(weaponId);
  }

  /**
   * Beat-clock time (ms) of `weaponId`'s next scheduled shot — always an
   * exact onset tick of its Euclidean pattern. Observable for scheduling
   * tests.
   */
  getNextShotTime(weaponId: WeaponId): number | undefined {
    return this._weaponNextShot.get(weaponId);
  }

  // ── Scene lifecycle ──────────────────────────────────────────────

  /**
   * Called by Phaser's UpdateList each frame (Phaser 4 invokes
   * `preUpdate(time, delta)` — not `update()` — for update-list
   * members; `delta` is in milliseconds). Advances each engine's flame
   * animation with the frame delta so growth/shrink is
   * framerate-independent (AC4).
   *
   * Each engine the active movement model reports as firing grows toward
   * its component-scaled max length (`shipSize × thrustFlameLength ×
   * scale`, AC5); an engine that stops firing decays at 4× the growth
   * rate, so turning leaves no flame behind at the old port. In the
   * Asteroids scheme the forward engines (main + two 70% forward-side)
   * fire at full scale while forward thrust is held (AC2), and the nose
   * retro-thruster fires while reversing (AC4).
   *
   * Also drives the thruster hum (AH-0MTFOSOHN001Q620) via
   * `getEngineSoundLevel(state, input, thrustAcceleration)` →
   * `updateThrusterSound(level, profile)`: a single ship-level hum scaled
   * proportionally to thrustAcceleration so the slider is audible. The
   * profile is derived from the firing-engine list already computed above
   * (`getThrusterProfile`): any side engine (turn/strafe) selects the
   * quieter, one-semitone-higher side voice, side-wins over forward
   * (AH-0MV78QUIX001EZN2). Safe no-op without an AudioContext (headless
   * tests, autoplay).
   */
  preUpdate(_time: number, delta: number): void {
    const dt = delta / 1000;

    // Engines the current thrust fires, with their component scales
    // (fractional components when set, else the boolean keys at 1.0).
    const firing = this._model.getEngineActivity(
      this._movementState,
      this._input,
      this._componentThrust,
      this._config,
    );
    const scales: Record<string, number> = {};
    for (const port of this._engines()) scales[port.port] = 0;
    for (const f of firing) scales[f.engine] = f.scale;

    let changed = false;
    const baseMax = this._shipSize * this._flameLength;
    for (const port of this._engines()) {
      const scale = scales[port.port];
      const size = port.size;
      // While firing, the flame animates toward the component-scaled max
      // (AC5) scaled by the thruster's own size (70% for the forward-side
      // thrusters, AC2); when not firing, it decays toward 0 at 4× the
      // growth rate (maxLength = baseMax so the decay rate matches a
      // full-strength flame and never stalls at maxLength 0).
      const maxLength = scale > 0 ? baseMax * scale * size : baseMax;
      const nextLen = updateFlameLength(
        this._flameLens[port.port],
        {
          thrusting: scale > 0,
          maxLength,
          thrustAcceleration: this._config.thrust,
        },
        dt,
      );
      if (nextLen !== this._flameLens[port.port]) changed = true;
      this._flameLens[port.port] = nextLen;
    }

    // Redraw only when the visual could have changed: an engine length
    // moved (growing or decaying). Turning at full flame changes which
    // engines fire, so the affected lengths move on the next frame.
    if (changed) {
      this._redraw();
    }

    // Drive the thruster hum from the movement model level. One call per
    // frame regardless of flame changes — the audio module's gain envelope
    // handles fade-in/decay internally; 0 silences and decays the hum,
    // retriggering ramps from the current gain so rapid toggling is clean.
    try {
      const level = this._model.getEngineSoundLevel(
        this._movementState,
        this._input,
        this._config.thrust,
      );
      // Side thrust (Asteroids turn / fourDirectional strafe) uses the
      // quieter, one-semitone-higher profile so manoeuvring is legible by
      // ear; side-wins when a side engine fires alongside forward. The
      // classification is shared, so the game and every gym agree.
      const profile: ThrusterHumProfile = getThrusterProfile(firing);
      updateThrusterSound(level, profile);
    } catch {
      // Never crash the game loop on an audio error.
    }
  }

  /**
   * Largest current animated flame length across all engines in px
   * (0 = no flame drawn). Kept for backward compatibility with the
   * single-flame API; prefer {@link getFlameLengths} for per-engine state.
   */
  getFlameLength(): number {
    return Math.max(...Object.values(this._flameLens));
  }

  /**
   * Current animated flame length per engine port in px (0 = no flame).
   * Exposed as observable state so tests can verify per-engine
   * animation (and per-component scaling) without pixel assertions.
   */
  getFlameLengths(): Record<string, number> {
    return { ...this._flameLens };
  }

  /** Apply a physics tick and update the transform. */
  physicsTick(dt: number, width: number, height: number): void {
    this._movementState = this._model.tick(
      this._movementState,
      this._input,
      dt,
      width,
      height,
      this._config,
    );
    // Asteroids scheme: rotate the hull (and engines) to the facing
    // angle. 4-directional scheme returns null → rotation 0.
    const facing = this._model.getFacing(this._movementState);
    this.setRotation(facing ?? 0);
    this.setPosition(this._movementState.x, this._movementState.y);
  }

  /**
   * Applies a bounded external drag (px/s) for one frame — the Galaga
   * tractor-beam pull (AH-0MV01EFII008298D). The ship is displaced by
   * `(vx, vy) * dt` on top of its own motion and the transform is updated,
   * so a beam can drag the ship off course without altering its
   * thrust/friction physics. The caller bounds the magnitude (see
   * `src/scenes/core/captureBeam.ts`); because the default `MAX_SPEED`
   * (175 px/s) exceeds the default bounded pull speed (90 px/s), a thrusting
   * player can always escape.
   *
   * @param vx - External drag velocity x (px/s), bounded by the caller.
   * @param vy - External drag velocity y (px/s), bounded by the caller.
   * @param dt - Frame delta in seconds.
   */
  applyExternalDrag(vx: number, vy: number, dt: number): void {
    if ((vx === 0 && vy === 0) || dt === 0) return;
    this._movementState = {
      ...this._movementState,
      x: this._movementState.x + vx * dt,
      y: this._movementState.y + vy * dt,
    };
    this.setPosition(this._movementState.x, this._movementState.y);
  }

  /**
   * Relocates the ship to (x, y) with zero velocity and no flame — the
   * respawn behaviour used by scenes after the player takes a hit.
   * Also silences any active thruster hum (AC5 — no orphaned audio on
   * destroy/respawn or scene switch).
   */
  respawn(x: number, y: number): void {
    this._movementState = { x, y, vx: 0, vy: 0, facing: 0, angularVelocity: 0 };
    this.setRotation(0);
    this.setPosition(x, y);
    for (const port of this._engines()) this._flameLens[port.port] = 0;
    try { stopThrusterSound(); } catch { /* ignore */ }
  }

  /**
   * Respawns the player at the **current** position and facing, with
   * velocity zeroed — used for the in-place respawn after a hit.
   * Preserves the ship's facing and rotation so the ship does not
   * appear to "snap" to a default direction (AC3).
   */
  respawnInPlace(): void {
    const facing = this._movementState.facing ?? 0;
    this._movementState = {
      x: this._movementState.x,
      y: this._movementState.y,
      vx: 0,
      vy: 0,
      facing,
      angularVelocity: 0,
    };
    this.setRotation(facing);
    this.setPosition(this._movementState.x, this._movementState.y);
    for (const port of this._engines()) this._flameLens[port.port] = 0;
    try { stopThrusterSound(); } catch { /* ignore */ }
  }

  /**
   * Stops the thruster hum — call on scene shutdown / scene switch so
   * no hum survives beyond the ship's lifecycle (AC5).
   * Safe no-op if no hum is active.
   */
  stopThrusterAudio(): void {
    try { stopThrusterSound(); } catch { /* ignore */ }
  }

  /**
   * Phaser lifecycle hook: called when the GameObject is destroyed.
   * Ensures the thruster hum is stopped so no AudioNodes survive.
   * Mirrors the respawn path (AC5).
   */
  override destroy(fromScene?: boolean): void {
    try { stopThrusterSound(); } catch { /* ignore */ }
    try { super.destroy(fromScene); } catch { /* ignore — no displayList in tests */ }
  }
}