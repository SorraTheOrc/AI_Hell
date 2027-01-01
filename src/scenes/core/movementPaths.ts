/**
 * Shared movement-path vocabulary (AH-0MXCE29Y80029ADH, AH-0MYAIN1MD008QCAT).
 *
 * The formation enemies used to move on one shared global horizontal
 * oscillation (`driftX` in `PlayScene` / `GymLevel`): every archetype traced
 * the same hand. This module is the single, pure, seeded home for the six
 * confirmed **flight paths** that layer on top of that retained base drift:
 *
 * | Path | Character |
 * |------|-----------|
 * | `weave` | lateral sinusoidal travel (configurable amplitude / frequency) |
 * | `swoop` | periodic curved break-away sortie that rejoins the slot |
 * | `loop` | figure-eight excursion that returns to the slot |
 * | `strafe` | descend a fixed distance, traverse, then hold |
 * | `bounce` | curved bank in from an edge that settles on the slot |
 * | `slot-swap` | ease over to a partner slot and back, over time |
 *
 * ## Structural path shapes (epic AH-0MYA3O5SQ00179KN)
 *
 * The enemy-movement-variation epic extends the vocabulary with five
 * **structural** shapes that replace the shared `driftX` slide for the free
 * archetypes (anchored at spawn rather than at a formation slot):
 *
 * | Path | Character |
 * |------|-----------|
 * | `diagonal-run` | constant-speed diagonal travel reflecting in a travel box |
 * | `vertical-patrol` | purely vertical oscillation about the spawn anchor |
 * | `spiral` | tight repeating spiral whose radius winds in and out |
 * | `circular-orbit` | continuous constant-radius circular orbit |
 * | `diagonal-wave` | diagonal travel with a faster perpendicular weave |
 *
 * `MOVEMENT_PATH_ANCHOR_MODE` publishes each path's `free`/`tethered`
 * classification for the scene wiring and the roster guards.
 *
 * ## Archetype ownership (epic AH-0MXBYRJ1G005YWRW, AH-0MYA3O5SQ00179KN)
 *
 * The four upgraded formation archetypes and three net-new path owners each
 * attach their one unique shape through `config.movementPath` (mirrored in
 * GDD §4.1, `docs/ENEMY_DESIGN_AND_IMPLEMENTATION.md` and
 * `docs/GYM_PARITY.md`). The free archetypes fly their shape anchored at
 * spawn; the tethered ones return exactly to their formation slot, and the
 * eighth (`march`) keeps its own tethered grid-stepping descent:
 *
 * | Archetype | Mode | Unique shape (shared path) | Entity |
 * |-----------|------|----------------------------|--------|
 * | **Scout** (upgraded) | free | `diagonal-run` | `Scout` |
 * | **Tank** (upgraded) | free | `vertical-patrol` | `Tank` |
 * | **Phaser** (upgraded) | free | `circular-orbit` (on its retained orbital ring) | `Phaser` |
 * | **Swarm** (upgraded) | free | `spiral` (on its retained cluster drift) | `Swarm` |
 * | **Sine Waver** (net-new) | free | `diagonal-wave` | `SineWaver` |
 * | **Swooper** (net-new) | tethered | `swoop` excursion returning to its slot | `Swooper` |
 * | **Looper** (net-new) | tethered | `loop` figure-eight returning to its slot, continuous | `Looper` |
 * | **march** (classic) | tethered | grid-stepping descent (`MARCH_PATH_ID`, no per-entity path) | `marchFormation.ts` |
 *
 * The six legacy paths (`weave`, `swoop`, `loop`, `strafe`, `bounce`,
 * `slot-swap`) stay registered and tethered for explicit configs and the
 * never-defaulted movement components.
 *
 * ## Layering, not replacement
 *
 * A path produces an **offset** relative to its anchor base. The scenes —
 * `PlayScene._moveEnemies`, `GymLevel._moveEnemies` and
 * `GymFormationScene.tick` — all call
 * {@link resolveMovementPathBase}`(entity.movementPathRun, formationBaseX/Y,
 * spawnBaseX/Y, out)` to pick the base and then
 * {@link advanceMovementPath}`(entity.movementPathRun, dt)` for the offset,
 * so the game and every gym run the same path code (gym↔game parity,
 * AGENTS.md). A **free** path anchors at the entity's spawn base (the shared
 * `driftX` slide is dropped for it); a **tethered** path (or no path) keeps
 * the live formation base (`startX + driftX` / march state) byte-for-byte as
 * before. `BaseEnemy` owns the per-entity run, seeded once at construction
 * from the entity's existing seeded `rng` seam (`createMovementPathRun`), so
 * two seeded runs replay identically.
 *
 * ## No per-frame allocation
 *
 * `createMovementPathRun` allocates once at spawn. Each frame
 * {@link advanceMovementPath} mutates the run's own state / scratch offset
 * and returns that same object (or the frozen {@link ZERO_PATH_OFFSET} when
 * the entity carries no path), so a scene's hot loop allocates nothing.
 *
 * ## Relation to the movement components (§2.8)
 *
 * The movement-component registry (`scenes/core/movementComponent.ts`) owns
 * an archetype's *local body motion* (the Scout wiggle, the Phaser orbit, …).
 * A movement path is the *formation-layer flight path* the scene applies on
 * top of the base drift; the two compose without either owning the other.
 * A run can hold several paths (order is the seed order), e.g. a `weave`
 * with a periodic `swoop`.
 *
 * @module scenes/core/movementPaths
 */

import type { MovementRng } from './movementComponent';

// ── Vocabulary ──────────────────────────────────────────────────────

/** The six confirmed movement paths plus the five structural shapes. */
export type MovementPathId =
  | 'weave'
  | 'swoop'
  | 'loop'
  | 'strafe'
  | 'bounce'
  | 'slot-swap'
  | 'diagonal-run'
  | 'vertical-patrol'
  | 'spiral'
  | 'circular-orbit'
  | 'diagonal-wave';

/** Every path id, in vocabulary order (legacy six, then structural five). */
export const MOVEMENT_PATH_IDS: readonly MovementPathId[] = Object.freeze([
  'weave',
  'swoop',
  'loop',
  'strafe',
  'bounce',
  'slot-swap',
  'diagonal-run',
  'vertical-patrol',
  'spiral',
  'circular-orbit',
  'diagonal-wave',
]);

/** Whether a path is free (anchored at spawn) or tethered to a formation slot. */
export type MovementPathAnchorMode = 'free' | 'tethered';

/**
 * Free-vs-tethered classification for every path id.
 *
 * The structural shapes are **free**: they anchor at the entity's spawn point
 * and never return to a formation slot. The legacy six stay **tethered**.
 */
export const MOVEMENT_PATH_ANCHOR_MODE: Readonly<
  Record<MovementPathId, MovementPathAnchorMode>
> = Object.freeze({
  weave: 'tethered',
  swoop: 'tethered',
  loop: 'tethered',
  strafe: 'tethered',
  bounce: 'tethered',
  'slot-swap': 'tethered',
  'diagonal-run': 'free',
  'vertical-patrol': 'free',
  spiral: 'free',
  'circular-orbit': 'free',
  'diagonal-wave': 'free',
});

/** A 2D offset in px relative to the formation slot. */
export interface MovementPathOffset {
  x: number;
  y: number;
}

/** Returned while an entity carries no path: no offset, never allocated. */
export const ZERO_PATH_OFFSET: Readonly<MovementPathOffset> = Object.freeze({
  x: 0,
  y: 0,
});

/** Clamps a frame delta to a finite non-negative step in seconds. */
function frameStep(dt: number): number {
  return Number.isFinite(dt) && dt > 0 ? dt : 0;
}

/** One seeded uniform value in `[0, 1)`; a non-finite draw resolves to `0`. */
function seededUnit(rng: MovementRng): number {
  const value = rng();
  return Number.isFinite(value) ? value : 0;
}

/** A seeded `±1` direction (coin flip). */
function seededDirection(rng: MovementRng): 1 | -1 {
  return seededUnit(rng) < 0.5 ? -1 : 1;
}

// ── weave ───────────────────────────────────────────────────────────

/** Default lateral weave amplitude (px). */
export const WEAVE_AMPLITUDE_X_PX = 12;
/** Default vertical weave amplitude (px); 0 is a purely lateral weave. */
export const WEAVE_AMPLITUDE_Y_PX = 0;
/** Default angular frequency (rad/s). */
export const WEAVE_FREQUENCY_RAD_PER_SECOND = 2.4;

/** Data-driven weave tuning. */
export interface WeaveParams {
  /** Lateral amplitude (px). */
  amplitudeX?: number;
  /** Vertical amplitude (px); `y` samples a 2× harmonic. */
  amplitudeY?: number;
  /** Angular frequency (rad/s). */
  frequency?: number;
  /** Initial phase offset (radians); seeded when omitted. */
  phase?: number;
}

/** Per-entity weave state. */
export interface WeaveState {
  /** Current phase in radians, advanced every frame. */
  phase: number;
  amplitudeX: number;
  amplitudeY: number;
  frequency: number;
}

/** Seeds a weave state from the injected rng (drawn only when `phase` is omitted). */
export function seedWeave(rng: MovementRng, params: WeaveParams = {}): WeaveState {
  return {
    phase: params.phase ?? seededUnit(rng) * Math.PI * 2,
    amplitudeX: params.amplitudeX ?? WEAVE_AMPLITUDE_X_PX,
    amplitudeY: params.amplitudeY ?? WEAVE_AMPLITUDE_Y_PX,
    frequency: params.frequency ?? WEAVE_FREQUENCY_RAD_PER_SECOND,
  };
}

/**
 * Advances a weave by `dt` and writes the offset into `out`.
 * `x = amplitudeX·sin(phase)`, `y = amplitudeY·sin(2·phase)` (the 2× harmonic
 * gives a flat lateral weave when `amplitudeY` is 0, an ellipse otherwise).
 */
export function stepWeave(
  state: WeaveState,
  dt: number,
  out: MovementPathOffset,
): void {
  state.phase += state.frequency * frameStep(dt);
  out.x = Math.sin(state.phase) * state.amplitudeX;
  out.y = Math.sin(state.phase * 2) * state.amplitudeY;
}

// ── swoop ───────────────────────────────────────────────────────────

/** Default duration of one swoop sortie (seconds). */
export const SWOOP_DURATION_SECONDS = 0.9;
/** Minimum seeded gap between sorties (seconds). */
export const SWOOP_INTERVAL_MIN_SECONDS = 4;
/** Width of the seeded gap range between sorties (seconds). */
export const SWOOP_INTERVAL_RANGE_SECONDS = 4;
/** Default lateral peak of a sortie (px). */
export const SWOOP_PEAK_X_PX = 60;
/** Default vertical peak of a sortie (px). */
export const SWOOP_PEAK_Y_PX = 24;

/** Data-driven swoop tuning. */
export interface SwoopParams {
  /** Idle gap between sorties (seconds); seeded in `[4, 8)` when omitted. */
  intervalSeconds?: number;
  /** Duration of one sortie (seconds). */
  durationSeconds?: number;
  /** Lateral peak displacement (px). */
  peakX?: number;
  /** Vertical peak displacement (px). */
  peakY?: number;
  directionX?: 1 | -1;
  directionY?: 1 | -1;
}

/** Per-entity swoop state machine (idle ↔ active sortie). */
export interface SwoopState {
  elapsed: number;
  interval: number;
  duration: number;
  peakX: number;
  peakY: number;
  dirX: 1 | -1;
  dirY: 1 | -1;
  active: boolean;
}

/** Seeds a swoop state; the initial gap and direction come from the rng. */
export function seedSwoop(rng: MovementRng, params: SwoopParams = {}): SwoopState {
  return {
    elapsed: 0,
    interval:
      params.intervalSeconds ??
      SWOOP_INTERVAL_MIN_SECONDS +
        seededUnit(rng) * SWOOP_INTERVAL_RANGE_SECONDS,
    duration: params.durationSeconds ?? SWOOP_DURATION_SECONDS,
    peakX: params.peakX ?? SWOOP_PEAK_X_PX,
    peakY: params.peakY ?? SWOOP_PEAK_Y_PX,
    dirX: params.directionX ?? seededDirection(rng),
    dirY: params.directionY ?? 1,
    active: false,
  };
}

/**
 * Advances a swoop by `dt` and writes the offset into `out`.
 *
 * Idle until `interval` elapses, then one sortie eases out along a
 * `sin(π·progress)` arc to `(peakX, peakY)` and back to the slot exactly at
 * `duration`. Each completed sortie flips the lateral side, so successive
 * break-aways mirror instead of repeating.
 */
export function stepSwoop(
  state: SwoopState,
  dt: number,
  out: MovementPathOffset,
): void {
  const step = frameStep(dt);
  out.x = 0;
  out.y = 0;
  state.elapsed += step;
  if (!state.active) {
    if (state.elapsed >= state.interval) {
      state.active = true;
      state.elapsed = 0;
    }
    return;
  }
  const progress = state.duration > 0 ? state.elapsed / state.duration : 1;
  if (progress >= 1) {
    state.active = false;
    state.elapsed = 0;
    state.dirX = state.dirX === 1 ? -1 : 1;
    return;
  }
  const arc = Math.sin(Math.PI * progress);
  out.x = state.dirX * state.peakX * arc;
  out.y = state.dirY * state.peakY * arc;
}

// ── loop ────────────────────────────────────────────────────────────

/** Default duration of one loop excursion (seconds). */
export const LOOP_PERIOD_SECONDS = 2.4;
/** Default lateral loop radius (px). */
export const LOOP_RADIUS_X_PX = 36;
/** Default vertical loop radius (px). */
export const LOOP_RADIUS_Y_PX = 22;

/** Data-driven loop tuning. */
export interface LoopParams {
  /** Duration of one loop excursion (seconds). */
  periodSeconds?: number;
  /** Idle gap between loops (seconds); `0` loops continuously. */
  intervalSeconds?: number;
  radiusX?: number;
  radiusY?: number;
  /** Initial cycle progress (`0`–`1`); seeded when omitted. */
  phase?: number;
}

/** Per-entity loop state. */
export interface LoopState {
  elapsed: number;
  period: number;
  interval: number;
  radiusX: number;
  radiusY: number;
  active: boolean;
}

/** Seeds a loop state from the injected rng (phase drawn when omitted). */
export function seedLoop(rng: MovementRng, params: LoopParams = {}): LoopState {
  const interval = params.intervalSeconds ?? 0;
  const period = params.periodSeconds ?? LOOP_PERIOD_SECONDS;
  const phase = params.phase ?? seededUnit(rng);
  const continuous = interval <= 0;
  return {
    elapsed: continuous ? phase * period : 0,
    period,
    interval,
    radiusX: params.radiusX ?? LOOP_RADIUS_X_PX,
    radiusY: params.radiusY ?? LOOP_RADIUS_Y_PX,
    active: continuous,
  };
}

/**
 * Advances a loop by `dt` and writes the offset into `out`.
 *
 * One excursion traces a figure-eight (`x = Rx·sin θ`,
 * `y = (Ry/2)·sin 2θ`, `θ = 2π·progress`) that leaves and rejoins the slot at
 * exactly zero offset, so it never accumulates drift. `intervalSeconds > 0`
 * inserts an idle gap between excursions (the loop is a periodic sortie);
 * `0` loops continuously.
 */
export function stepLoop(
  state: LoopState,
  dt: number,
  out: MovementPathOffset,
): void {
  out.x = 0;
  out.y = 0;
  state.elapsed += frameStep(dt);
  if (!state.active) {
    if (state.elapsed >= state.interval) {
      state.active = true;
      state.elapsed = 0;
    }
    return;
  }
  if (state.elapsed >= state.period) {
    state.elapsed = 0;
    state.active = state.interval <= 0;
    return;
  }
  const theta = (Math.PI * 2 * state.elapsed) / state.period;
  out.x = Math.sin(theta) * state.radiusX;
  out.y = (Math.sin(theta * 2) * state.radiusY) / 2;
}

// ── strafe ──────────────────────────────────────────────────────────

/** Default descend distance (px, toward the bottom of the playfield). */
export const STRAFE_DESCEND_PX = 40;
/** Default lateral traverse distance (px). */
export const STRAFE_TRAVERSE_PX = 60;
/** Default descend speed (px/s). */
export const STRAFE_DESCEND_SPEED_PX_PER_SECOND = 40;
/** Default lateral traverse speed (px/s). */
export const STRAFE_TRAVERSE_SPEED_PX_PER_SECOND = 70;

/** The three strafe phases, in order. */
export type StrafePhase = 'descend' | 'traverse' | 'hold';

/** Data-driven strafe tuning. */
export interface StrafeParams {
  descendPx?: number;
  traversePx?: number;
  descendSpeed?: number;
  traverseSpeed?: number;
  /** Traverse direction (`-1` left, `+1` right); seeded when omitted. */
  direction?: 1 | -1;
}

/** Per-entity strafe state: the accumulated held offset plus the live phase. */
export interface StrafeState {
  phase: StrafePhase;
  offsetX: number;
  offsetY: number;
  descendPx: number;
  traversePx: number;
  descendSpeed: number;
  traverseSpeed: number;
  direction: 1 | -1;
}

/** Seeds a strafe state from the injected rng (direction drawn when omitted). */
export function seedStrafe(rng: MovementRng, params: StrafeParams = {}): StrafeState {
  return {
    phase: 'descend',
    offsetX: 0,
    offsetY: 0,
    descendPx: params.descendPx ?? STRAFE_DESCEND_PX,
    traversePx: params.traversePx ?? STRAFE_TRAVERSE_PX,
    descendSpeed: params.descendSpeed ?? STRAFE_DESCEND_SPEED_PX_PER_SECOND,
    traverseSpeed: params.traverseSpeed ?? STRAFE_TRAVERSE_SPEED_PX_PER_SECOND,
    direction: params.direction ?? seededDirection(rng),
  };
}

/**
 * Advances a strafe by `dt` and writes the offset into `out`.
 *
 * Descends `descendPx` at `descendSpeed`, then traverses `traversePx` at
 * `traverseSpeed` in `direction`, then holds that offset forever. The offset
 * is bounded by exactly those two distances (never overshoots on a large
 * frame).
 */
export function stepStrafe(
  state: StrafeState,
  dt: number,
  out: MovementPathOffset,
): void {
  const step = frameStep(dt);
  if (state.phase === 'descend') {
    const remaining = Math.max(0, state.descendPx - state.offsetY);
    state.offsetY += Math.min(remaining, state.descendSpeed * step);
    if (state.offsetY >= state.descendPx) state.phase = 'traverse';
  } else if (state.phase === 'traverse') {
    const travelled = Math.abs(state.offsetX);
    const remaining = Math.max(0, state.traversePx - travelled);
    const move = Math.min(remaining, state.traverseSpeed * step);
    state.offsetX += state.direction * move;
    if (travelled + move >= state.traversePx) state.phase = 'hold';
  }
  out.x = state.offsetX;
  out.y = state.offsetY;
}

// ── bounce ──────────────────────────────────────────────────────────

/** Default duration of one bounce entry (seconds). */
export const BOUNCE_DURATION_SECONDS = 0.8;
/** Default lateral depth of the bank (px). */
export const BOUNCE_DISTANCE_X_PX = 54;
/** Default vertical curve of the bank (px). */
export const BOUNCE_DISTANCE_Y_PX = 22;

/** Data-driven bounce tuning. */
export interface BounceParams {
  /** Seconds to hold on the slot before the bank begins (default 0). */
  delaySeconds?: number;
  durationSeconds?: number;
  distanceX?: number;
  distanceY?: number;
  directionX?: 1 | -1;
  directionY?: 1 | -1;
}

/** Per-entity bounce state. */
export interface BounceState {
  elapsed: number;
  /** Idle hold before the bank begins (seconds). */
  delay: number;
  duration: number;
  distanceX: number;
  distanceY: number;
  dirX: 1 | -1;
  dirY: 1 | -1;
  settled: boolean;
}

/** Seeds a bounce state from the injected rng (directions drawn when omitted). */
export function seedBounce(rng: MovementRng, params: BounceParams = {}): BounceState {
  return {
    elapsed: 0,
    delay: params.delaySeconds ?? 0,
    duration: params.durationSeconds ?? BOUNCE_DURATION_SECONDS,
    distanceX: params.distanceX ?? BOUNCE_DISTANCE_X_PX,
    distanceY: params.distanceY ?? BOUNCE_DISTANCE_Y_PX,
    dirX: params.directionX ?? seededDirection(rng),
    dirY: params.directionY ?? 1,
    settled: false,
  };
}

/**
 * Advances a bounce by `dt` and writes the offset into `out`.
 *
 * Holds at the slot for `delay` seconds (an entry can wait out a spawn
 * transit), then one curved bank: `x = dirX·dx·sin(πp)` goes out and back
 * while `y = (dirY·dy/2)·sin(2πp)` curves one way then the other, returning
 * to the slot and **settling** there at `progress = 1`. Once settled no trig
 * runs again.
 */
export function stepBounce(
  state: BounceState,
  dt: number,
  out: MovementPathOffset,
): void {
  out.x = 0;
  out.y = 0;
  if (state.settled) return;
  state.elapsed += frameStep(dt);
  if (state.elapsed < state.delay) return;
  const bankElapsed = state.elapsed - state.delay;
  const progress = state.duration > 0 ? bankElapsed / state.duration : 1;
  if (progress >= 1) {
    state.settled = true;
    return;
  }
  const arc = Math.sin(Math.PI * progress);
  out.x = state.dirX * state.distanceX * arc;
  out.y = (state.dirY * state.distanceY * Math.sin(Math.PI * 2 * progress)) / 2;
}

// ── slot-swap ───────────────────────────────────────────────────────

/** Default seconds for the one-way move to the partner slot. */
export const SLOT_SWAP_SECONDS = 1.2;
/** Default partner slot offset on x (px) — one formation column. */
export const SLOT_SWAP_PARTNER_X_PX = 48;
/** Default partner slot offset on y (px). */
export const SLOT_SWAP_PARTNER_Y_PX = 0;

/** Data-driven slot-swap tuning. */
export interface SlotSwapParams {
  /** Seconds for the one-way move to the partner slot (the cycle is 2×). */
  swapSeconds?: number;
  /** Partner slot delta from the entity's own slot on x (px). */
  partnerX?: number;
  /** Partner slot delta from the entity's own slot on y (px). */
  partnerY?: number;
  /** Initial position in the cycle (seconds); seeded when omitted. */
  phaseSeconds?: number;
}

/** Per-entity slot-swap state. */
export interface SlotSwapState {
  elapsed: number;
  swapSeconds: number;
  partnerX: number;
  partnerY: number;
}

/** Seeds a slot-swap state from the injected rng (cycle phase drawn when omitted). */
export function seedSlotSwap(
  rng: MovementRng,
  params: SlotSwapParams = {},
): SlotSwapState {
  const swapSeconds = params.swapSeconds ?? SLOT_SWAP_SECONDS;
  return {
    elapsed:
      params.phaseSeconds ?? seededUnit(rng) * swapSeconds * 2,
    swapSeconds,
    partnerX: params.partnerX ?? SLOT_SWAP_PARTNER_X_PX,
    partnerY: params.partnerY ?? SLOT_SWAP_PARTNER_Y_PX,
  };
}

/** Smoothstep easing `0 → 0`, `1 → 1` with zero slope at both ends. */
function slotSwapEase(t: number): number {
  return t * t * (3 - 2 * t);
}

/**
 * Advances a slot-swap by `dt` and writes the offset into `out`.
 *
 * Ping-pongs between the entity's own slot (`0`) and the partner slot delta
 * (`partnerX`, `partnerY`) over a `2 × swapSeconds` cycle with smoothstep
 * easing, so the exchange reads as a formation reshuffle rather than a snap.
 * The offset is bounded between the two slots.
 */
export function stepSlotSwap(
  state: SlotSwapState,
  dt: number,
  out: MovementPathOffset,
): void {
  state.elapsed += frameStep(dt);
  const cycle = state.swapSeconds * 2;
  if (!(cycle > 0)) {
    out.x = 0;
    out.y = 0;
    return;
  }
  const t = ((state.elapsed % cycle) + cycle) % cycle;
  const progress =
    t < state.swapSeconds ? t / state.swapSeconds : 2 - t / state.swapSeconds;
  const eased = slotSwapEase(progress);
  out.x = state.partnerX * eased;
  out.y = state.partnerY * eased;
}

// ── diagonal-run ────────────────────────────────────────────────────

/** Default travel speed along the diagonal (px/s). */
export const DIAGONAL_RUN_SPEED_PX_PER_SECOND = 120;
/** Default travel angle (radians); π/4 is a 45° diagonal lane cross. */
export const DIAGONAL_RUN_ANGLE_RADIANS = Math.PI / 4;
/** Default half-width of the reflecting travel box (px). */
export const DIAGONAL_RUN_BOUND_X_PX = 120;
/** Default half-height of the reflecting travel box (px). */
export const DIAGONAL_RUN_BOUND_Y_PX = 80;

/** Data-driven diagonal-run tuning. */
export interface DiagonalRunParams {
  /** Travel speed along the diagonal (px/s). */
  speed?: number;
  /** Travel angle (radians). */
  angle?: number;
  /** Half-width of the reflecting travel box (px). */
  boundX?: number;
  /** Half-height of the reflecting travel box (px). */
  boundY?: number;
  /** Normalised initial x in `[0, 1)` across the box; seeded when omitted. */
  startXFraction?: number;
  /** Normalised initial y in `[0, 1)` across the box; seeded when omitted. */
  startYFraction?: number;
}

/** Per-entity diagonal-run state. */
export interface DiagonalRunState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  boundX: number;
  boundY: number;
}

/** Seeds a diagonal run from the injected rng (position fractions when omitted). */
export function seedDiagonalRun(
  rng: MovementRng,
  params: DiagonalRunParams = {},
): DiagonalRunState {
  const speed = params.speed ?? DIAGONAL_RUN_SPEED_PX_PER_SECOND;
  const angle = params.angle ?? DIAGONAL_RUN_ANGLE_RADIANS;
  const boundX = params.boundX ?? DIAGONAL_RUN_BOUND_X_PX;
  const boundY = params.boundY ?? DIAGONAL_RUN_BOUND_Y_PX;
  const fx = params.startXFraction ?? seededUnit(rng);
  const fy = params.startYFraction ?? seededUnit(rng);
  return {
    x: (fx * 2 - 1) * boundX,
    y: (fy * 2 - 1) * boundY,
    vx: Math.cos(angle) * speed,
    vy: Math.sin(angle) * speed,
    boundX,
    boundY,
  };
}

/**
 * Advances a diagonal run by `dt` and writes the offset into `out`.
 *
 * Constant-speed straight travel at the configured angle, reflecting off the
 * travel box walls so the run crosses the lane repeatedly without leaving
 * the playfield. Position snaps to the wall on the reflecting frame so the
 * speed magnitude stays constant frame to frame.
 */
export function stepDiagonalRun(
  state: DiagonalRunState,
  dt: number,
  out: MovementPathOffset,
): void {
  const step = frameStep(dt);
  state.x += state.vx * step;
  if (state.x > state.boundX) {
    state.x = state.boundX;
    state.vx = -Math.abs(state.vx);
  } else if (state.x < -state.boundX) {
    state.x = -state.boundX;
    state.vx = Math.abs(state.vx);
  }
  state.y += state.vy * step;
  if (state.y > state.boundY) {
    state.y = state.boundY;
    state.vy = -Math.abs(state.vy);
  } else if (state.y < -state.boundY) {
    state.y = -state.boundY;
    state.vy = Math.abs(state.vy);
  }
  out.x = state.x;
  out.y = state.y;
}

// ── vertical-patrol ─────────────────────────────────────────────────

/** Default vertical patrol amplitude about the anchor (px). */
export const VERTICAL_PATROL_AMPLITUDE_PX = 48;
/** Default patrol angular frequency (rad/s). */
export const VERTICAL_PATROL_FREQUENCY_RAD_PER_SECOND = 2;

/** Data-driven vertical-patrol tuning. */
export interface VerticalPatrolParams {
  /** Vertical amplitude about the anchor (px). */
  amplitudePx?: number;
  /** Angular frequency (rad/s). */
  frequency?: number;
  /** Initial phase (radians); seeded when omitted. */
  phase?: number;
}

/** Per-entity vertical-patrol state. */
export interface VerticalPatrolState {
  phase: number;
  amplitudePx: number;
  frequency: number;
}

/** Seeds a vertical patrol from the injected rng (phase drawn when omitted). */
export function seedVerticalPatrol(
  rng: MovementRng,
  params: VerticalPatrolParams = {},
): VerticalPatrolState {
  return {
    phase: params.phase ?? seededUnit(rng) * Math.PI * 2,
    amplitudePx: params.amplitudePx ?? VERTICAL_PATROL_AMPLITUDE_PX,
    frequency: params.frequency ?? VERTICAL_PATROL_FREQUENCY_RAD_PER_SECOND,
  };
}

/**
 * Advances a vertical patrol by `dt` and writes the offset into `out`.
 * `x` is identically zero (the entity never leaves its column) while `y`
 * oscillates about the anchor.
 */
export function stepVerticalPatrol(
  state: VerticalPatrolState,
  dt: number,
  out: MovementPathOffset,
): void {
  state.phase += state.frequency * frameStep(dt);
  out.x = 0;
  out.y = Math.sin(state.phase) * state.amplitudePx;
}

// ── spiral ──────────────────────────────────────────────────────────

/** Default inner radius of the repeating spiral (px). */
export const SPIRAL_RADIUS_MIN_PX = 8;
/** Default outer radius of the repeating spiral (px). */
export const SPIRAL_RADIUS_MAX_PX = 32;
/** Default angular speed around the anchor (rad/s). */
export const SPIRAL_ANGULAR_SPEED_RAD_PER_SECOND = 8;
/** Radial wind cycles per revolution (the radius winds in and out). */
export const SPIRAL_RADIAL_RATIO = 0.5;

/** Data-driven spiral tuning. */
export interface SpiralParams {
  /** Inner radius of the spiral (px). */
  radiusMin?: number;
  /** Outer radius of the spiral (px). */
  radiusMax?: number;
  /** Angular speed around the anchor (rad/s). */
  angularSpeed?: number;
  /** Radial wind cycles per revolution. */
  radialRatio?: number;
  /** Initial angle (radians); seeded when omitted. */
  phase?: number;
}

/** Per-entity spiral state. */
export interface SpiralState {
  theta: number;
  radiusMin: number;
  radiusMax: number;
  angularSpeed: number;
  radialRatio: number;
}

/** Seeds a spiral from the injected rng (angle drawn when omitted). */
export function seedSpiral(
  rng: MovementRng,
  params: SpiralParams = {},
): SpiralState {
  return {
    theta: params.phase ?? seededUnit(rng) * Math.PI * 2,
    radiusMin: params.radiusMin ?? SPIRAL_RADIUS_MIN_PX,
    radiusMax: params.radiusMax ?? SPIRAL_RADIUS_MAX_PX,
    angularSpeed: params.angularSpeed ?? SPIRAL_ANGULAR_SPEED_RAD_PER_SECOND,
    radialRatio: params.radialRatio ?? SPIRAL_RADIAL_RATIO,
  };
}

/**
 * Advances a spiral by `dt` and writes the offset into `out`.
 * The angle rotates at `angularSpeed` while the radius winds between
 * `radiusMin` and `radiusMax` at `radialRatio` cycles per revolution, so the
 * path loops around the spawn anchor without repeating a fixed circle.
 */
export function stepSpiral(
  state: SpiralState,
  dt: number,
  out: MovementPathOffset,
): void {
  state.theta += state.angularSpeed * frameStep(dt);
  const mid = (state.radiusMax + state.radiusMin) / 2;
  const amplitude = (state.radiusMax - state.radiusMin) / 2;
  const radius = mid + amplitude * Math.sin(state.theta * state.radialRatio);
  out.x = Math.cos(state.theta) * radius;
  out.y = Math.sin(state.theta) * radius;
}

// ── circular-orbit ──────────────────────────────────────────────────

/** Default orbit radius about the anchor (px). */
export const CIRCULAR_ORBIT_RADIUS_PX = 40;
/** Default orbital angular speed (rad/s). */
export const CIRCULAR_ORBIT_ANGULAR_SPEED_RAD_PER_SECOND = 4;

/** Data-driven circular-orbit tuning. */
export interface CircularOrbitParams {
  /** Orbit radius about the anchor (px). */
  radiusPx?: number;
  /** Orbital angular speed (rad/s). */
  angularSpeed?: number;
  /** Initial angle (radians); seeded when omitted. */
  phase?: number;
}

/** Per-entity circular-orbit state. */
export interface CircularOrbitState {
  theta: number;
  radiusPx: number;
  angularSpeed: number;
}

/** Seeds a circular orbit from the injected rng (angle drawn when omitted). */
export function seedCircularOrbit(
  rng: MovementRng,
  params: CircularOrbitParams = {},
): CircularOrbitState {
  return {
    theta: params.phase ?? seededUnit(rng) * Math.PI * 2,
    radiusPx: params.radiusPx ?? CIRCULAR_ORBIT_RADIUS_PX,
    angularSpeed:
      params.angularSpeed ?? CIRCULAR_ORBIT_ANGULAR_SPEED_RAD_PER_SECOND,
  };
}

/**
 * Advances a circular orbit by `dt` and writes the offset into `out`.
 * The radius is identically constant, unlike the winding spiral.
 */
export function stepCircularOrbit(
  state: CircularOrbitState,
  dt: number,
  out: MovementPathOffset,
): void {
  state.theta += state.angularSpeed * frameStep(dt);
  out.x = Math.cos(state.theta) * state.radiusPx;
  out.y = Math.sin(state.theta) * state.radiusPx;
}

// ── diagonal-wave ───────────────────────────────────────────────────

/** Default diagonal travel speed (px/s). */
export const DIAGONAL_WAVE_TRAVEL_SPEED_PX_PER_SECOND = 120;
/** Default diagonal travel angle (radians). */
export const DIAGONAL_WAVE_TRAVEL_ANGLE_RADIANS = Math.PI / 7;
/** Default half-width of the reflecting travel box (px). */
export const DIAGONAL_WAVE_BOUND_X_PX = 120;
/** Default half-height of the reflecting travel box (px). */
export const DIAGONAL_WAVE_BOUND_Y_PX = 60;
/** Default perpendicular weave amplitude (px). */
export const DIAGONAL_WAVE_WEAVE_AMPLITUDE_PX = 18;
/** Default perpendicular weave angular frequency (rad/s). */
export const DIAGONAL_WAVE_WEAVE_FREQUENCY_RAD_PER_SECOND = 6;

/** Data-driven diagonal-wave tuning. */
export interface DiagonalWaveParams {
  /** Diagonal travel speed (px/s). */
  travelSpeed?: number;
  /** Diagonal travel angle (radians). */
  travelAngle?: number;
  /** Half-width of the reflecting travel box (px). */
  boundX?: number;
  /** Half-height of the reflecting travel box (px). */
  boundY?: number;
  /** Perpendicular weave amplitude (px). */
  weaveAmplitude?: number;
  /** Perpendicular weave angular frequency (rad/s). */
  weaveFrequency?: number;
  /** Normalised initial x in `[0, 1)` across the box; seeded when omitted. */
  startXFraction?: number;
  /** Normalised initial y in `[0, 1)` across the box; seeded when omitted. */
  startYFraction?: number;
  /** Initial weave phase (radians); seeded when omitted. */
  weavePhase?: number;
}

/** Per-entity diagonal-wave state. */
export interface DiagonalWaveState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  boundX: number;
  boundY: number;
  weavePhase: number;
  weaveAmplitude: number;
  weaveFrequency: number;
}

/** Seeds a diagonal wave from the injected rng (fractions/phase when omitted). */
export function seedDiagonalWave(
  rng: MovementRng,
  params: DiagonalWaveParams = {},
): DiagonalWaveState {
  const speed =
    params.travelSpeed ?? DIAGONAL_WAVE_TRAVEL_SPEED_PX_PER_SECOND;
  const angle = params.travelAngle ?? DIAGONAL_WAVE_TRAVEL_ANGLE_RADIANS;
  const boundX = params.boundX ?? DIAGONAL_WAVE_BOUND_X_PX;
  const boundY = params.boundY ?? DIAGONAL_WAVE_BOUND_Y_PX;
  const fx = params.startXFraction ?? seededUnit(rng);
  const fy = params.startYFraction ?? seededUnit(rng);
  return {
    x: (fx * 2 - 1) * boundX,
    y: (fy * 2 - 1) * boundY,
    vx: Math.cos(angle) * speed,
    vy: Math.sin(angle) * speed,
    boundX,
    boundY,
    weavePhase: params.weavePhase ?? seededUnit(rng) * Math.PI * 2,
    weaveAmplitude:
      params.weaveAmplitude ?? DIAGONAL_WAVE_WEAVE_AMPLITUDE_PX,
    weaveFrequency:
      params.weaveFrequency ?? DIAGONAL_WAVE_WEAVE_FREQUENCY_RAD_PER_SECOND,
  };
}

/**
 * Advances a diagonal wave by `dt` and writes the offset into `out`.
 * Travel crosses the reflecting box on a diagonal (like the diagonal run),
 * while `y` carries a faster perpendicular weave so the entity rides a wave
 * along its diagonal lane.
 */
export function stepDiagonalWave(
  state: DiagonalWaveState,
  dt: number,
  out: MovementPathOffset,
): void {
  const step = frameStep(dt);
  state.x += state.vx * step;
  if (state.x > state.boundX) {
    state.x = state.boundX;
    state.vx = -Math.abs(state.vx);
  } else if (state.x < -state.boundX) {
    state.x = -state.boundX;
    state.vx = Math.abs(state.vx);
  }
  state.y += state.vy * step;
  if (state.y > state.boundY) {
    state.y = state.boundY;
    state.vy = -Math.abs(state.vy);
  } else if (state.y < -state.boundY) {
    state.y = -state.boundY;
    state.vy = Math.abs(state.vy);
  }
  state.weavePhase += state.weaveFrequency * step;
  out.x = state.x;
  out.y = state.y + Math.sin(state.weavePhase) * state.weaveAmplitude;
}

// ── Run wiring (the scene-facing seam) ──────────────────────────────

/** A path declaration: an id plus its optional path-specific tuning. */
export type MovementPathSpec =
  | { readonly id: 'weave'; readonly params?: WeaveParams }
  | { readonly id: 'swoop'; readonly params?: SwoopParams }
  | { readonly id: 'loop'; readonly params?: LoopParams }
  | { readonly id: 'strafe'; readonly params?: StrafeParams }
  | { readonly id: 'bounce'; readonly params?: BounceParams }
  | { readonly id: 'slot-swap'; readonly params?: SlotSwapParams }
  | { readonly id: 'diagonal-run'; readonly params?: DiagonalRunParams }
  | { readonly id: 'vertical-patrol'; readonly params?: VerticalPatrolParams }
  | { readonly id: 'spiral'; readonly params?: SpiralParams }
  | { readonly id: 'circular-orbit'; readonly params?: CircularOrbitParams }
  | { readonly id: 'diagonal-wave'; readonly params?: DiagonalWaveParams };

/** A seeded, per-entity path instance inside a {@link MovementPathRun}. */
export type MovementPathEntry =
  | { readonly id: 'weave'; readonly state: WeaveState }
  | { readonly id: 'swoop'; readonly state: SwoopState }
  | { readonly id: 'loop'; readonly state: LoopState }
  | { readonly id: 'strafe'; readonly state: StrafeState }
  | { readonly id: 'bounce'; readonly state: BounceState }
  | { readonly id: 'slot-swap'; readonly state: SlotSwapState }
  | { readonly id: 'diagonal-run'; readonly state: DiagonalRunState }
  | { readonly id: 'vertical-patrol'; readonly state: VerticalPatrolState }
  | { readonly id: 'spiral'; readonly state: SpiralState }
  | { readonly id: 'circular-orbit'; readonly state: CircularOrbitState }
  | { readonly id: 'diagonal-wave'; readonly state: DiagonalWaveState };

/**
 * One entity's composed movement-path run.
 *
 * `x`/`y` are the latest combined offset (the object is reused each frame —
 * no per-frame allocation). `scratch` is the run's private reusable per-entry
 * offset; it never escapes the run.
 */
export interface MovementPathRun extends MovementPathOffset {
  readonly entries: readonly MovementPathEntry[];
  readonly scratch: MovementPathOffset;
  /**
   * The path's offset at spawn (t = 0), computed once when the run is seeded.
   * Free-path scenes subtract this from the spawn base so the entity starts
   * exactly on its spawn slot instead of popping to the path's seeded phase.
   */
  readonly initialX: number;
  readonly initialY: number;
}

/** Seeds one path entry from the injected rng. */
export function createMovementPathEntry(
  spec: MovementPathSpec,
  rng: MovementRng,
): MovementPathEntry {
  switch (spec.id) {
    case 'weave':
      return { id: 'weave', state: seedWeave(rng, spec.params) };
    case 'swoop':
      return { id: 'swoop', state: seedSwoop(rng, spec.params) };
    case 'loop':
      return { id: 'loop', state: seedLoop(rng, spec.params) };
    case 'strafe':
      return { id: 'strafe', state: seedStrafe(rng, spec.params) };
    case 'bounce':
      return { id: 'bounce', state: seedBounce(rng, spec.params) };
    case 'slot-swap':
      return { id: 'slot-swap', state: seedSlotSwap(rng, spec.params) };
    case 'diagonal-run':
      return { id: 'diagonal-run', state: seedDiagonalRun(rng, spec.params) };
    case 'vertical-patrol':
      return {
        id: 'vertical-patrol',
        state: seedVerticalPatrol(rng, spec.params),
      };
    case 'spiral':
      return { id: 'spiral', state: seedSpiral(rng, spec.params) };
    case 'circular-orbit':
      return {
        id: 'circular-orbit',
        state: seedCircularOrbit(rng, spec.params),
      };
    case 'diagonal-wave':
      return { id: 'diagonal-wave', state: seedDiagonalWave(rng, spec.params) };
  }
}

/** Steps one path entry by `dt`, writing its offset into `out`. */
export function stepMovementPathEntry(
  entry: MovementPathEntry,
  dt: number,
  out: MovementPathOffset,
): void {
  switch (entry.id) {
    case 'weave':
      stepWeave(entry.state, dt, out);
      return;
    case 'swoop':
      stepSwoop(entry.state, dt, out);
      return;
    case 'loop':
      stepLoop(entry.state, dt, out);
      return;
    case 'strafe':
      stepStrafe(entry.state, dt, out);
      return;
    case 'bounce':
      stepBounce(entry.state, dt, out);
      return;
    case 'slot-swap':
      stepSlotSwap(entry.state, dt, out);
      return;
    case 'diagonal-run':
      stepDiagonalRun(entry.state, dt, out);
      return;
    case 'vertical-patrol':
      stepVerticalPatrol(entry.state, dt, out);
      return;
    case 'spiral':
      stepSpiral(entry.state, dt, out);
      return;
    case 'circular-orbit':
      stepCircularOrbit(entry.state, dt, out);
      return;
    case 'diagonal-wave':
      stepDiagonalWave(entry.state, dt, out);
      return;
  }
}

/**
 * Creates one entity's movement-path run from one or more path specs.
 *
 * Seeded **once** at spawn from the injected rng (`createSeededRng` in a run,
 * the entity's own seeded rng in `BaseEnemy`), in spec order — the only
 * allocation in the run's lifetime.
 */
export function createMovementPathRun(
  specs: MovementPathSpec | readonly MovementPathSpec[],
  rng: MovementRng,
): MovementPathRun {
  const list: readonly MovementPathSpec[] = Array.isArray(specs)
    ? (specs as readonly MovementPathSpec[])
    : [specs as MovementPathSpec];
  const entries = list.map((spec) => createMovementPathEntry(spec, rng));
  // Seed the run's t = 0 offset once (stepping every entry with dt = 0 leaves
  // its seeded state untouched) so free-path scenes can cancel the initial
  // phase against the spawn base and the entity starts exactly on its slot.
  const scratch: MovementPathOffset = { x: 0, y: 0 };
  let initialX = 0;
  let initialY = 0;
  for (const entry of entries) {
    stepMovementPathEntry(entry, 0, scratch);
    initialX += scratch.x;
    initialY += scratch.y;
  }
  return {
    entries,
    scratch: { x: 0, y: 0 },
    x: initialX,
    y: initialY,
    initialX,
    initialY,
  };
}

/**
 * The one scene-facing movement-path step: advances `run` by `dt` and returns
 * its combined offset.
 *
 * - `run === undefined` returns the frozen {@link ZERO_PATH_OFFSET}
 *   (an entity with no path is positioned from the formation base alone,
 *   byte-for-byte the pre-path behaviour).
 * - Otherwise the run's entries are stepped in order into the run's own
 *   scratch offset, summed into `run.x` / `run.y`, and `run` itself is
 *   returned — the same object every frame (allocation-free hot loop).
 */
export function advanceMovementPath(
  run: MovementPathRun | undefined,
  dt: number,
): Readonly<MovementPathOffset> {
  if (run === undefined) return ZERO_PATH_OFFSET;
  let x = 0;
  let y = 0;
  const scratch = run.scratch;
  for (const entry of run.entries) {
    stepMovementPathEntry(entry, dt, scratch);
    x += scratch.x;
    y += scratch.y;
  }
  run.x = x;
  run.y = y;
  return run;
}

// ── Free/tethered anchoring (the scene-facing base rule) ────────────

/**
 * Whether a movement-path run is **free** (anchored at the entity's spawn
 * point) rather than tethered to a formation slot.
 *
 * A run with no entries is tethered (the pre-path behaviour: the entity sits
 * on its formation slot). A mixed run is tethered whenever any entry is
 * tethered, so layering a slot-anchored excursion can never silently drag a
 * free path out of its anchor.
 */
export function isFreeMovementPathRun(
  run: MovementPathRun | undefined,
): boolean {
  if (run === undefined || run.entries.length === 0) return false;
  for (const entry of run.entries) {
    if (MOVEMENT_PATH_ANCHOR_MODE[entry.id] !== 'free') return false;
  }
  return true;
}

/**
 * Resolves the base a movement-path offset is added to, writing it into `out`
 * (the caller's reusable scratch — allocation-free hot loop):
 *
 * - a **free** run anchors at the spawn base (`spawnBaseX`, `spawnBaseY`), so
 *   the entity flies its shape from where it spawned and the formation's
 *   `driftX` slide is dropped for it;
 * - a **tethered** run (or no run) uses the live formation base
 *   (`formationBaseX`, `formationBaseY`), byte-for-byte the pre-epic
 *   behaviour.
 *
 * Shared by `PlayScene`, `GymLevel` and `GymFormationScene` so the game and
 * every gym resolve the free/tethered base identically (AGENTS.md parity).
 */
export function resolveMovementPathBase(
  run: MovementPathRun | undefined,
  formationBaseX: number,
  formationBaseY: number,
  spawnBaseX: number,
  spawnBaseY: number,
  out: MovementPathOffset,
): MovementPathOffset {
  if (isFreeMovementPathRun(run)) {
    out.x = spawnBaseX;
    out.y = spawnBaseY;
  } else {
    out.x = formationBaseX;
    out.y = formationBaseY;
  }
  return out;
}

// ── Free-path archetypes (the shipped roster) ────────────────────────

/**
 * The five archetypes that fly a **free** structural path
 * (AH-0MYAIN24X003UT2E, AH-0MYAIN37B0072UMH).
 *
 * This is the one shared answer to "which shipped archetypes own a free path?",
 * consumed by the bot hazard layer (`isAnchoredHazardArchetype` in
 * `src/ai/framework/enemyMovementClass.ts`), which must know that these
 * archetypes no longer drift as a formation even though their CSV
 * `movementClass` stays `formation` (the class column drives wave balance).
 *
 * **Drift guard.** `src/entities/enemyMovementWiring.test.ts` asserts this
 * table names exactly the archetypes whose entity classes default to a *free*
 * path (`Scout`, `Tank`, `Phaser`, `Swarm`, `Sine Waver`) on the same shape id,
 * so the table and the shipped defaults cannot diverge.
 */
export type FreePathArchetype =
  | 'scout'
  | 'tank'
  | 'phaser'
  | 'swarm'
  | 'sine-waver';

/** Each free-path archetype's unique structural shape. */
export const FREE_PATH_ARCHETYPE_PATH_ID: Readonly<
  Record<FreePathArchetype, MovementPathId>
> = Object.freeze({
  scout: 'diagonal-run',
  tank: 'vertical-patrol',
  phaser: 'circular-orbit',
  swarm: 'spiral',
  'sine-waver': 'diagonal-wave',
});

/** Every free-path archetype, in vocabulary order. */
export const FREE_PATH_ARCHETYPES: readonly FreePathArchetype[] =
  Object.freeze([
    'scout',
    'tank',
    'phaser',
    'swarm',
    'sine-waver',
  ]);

/**
 * Whether `archetype` is one of the shipped free-path archetypes — an enemy
 * that flies a bounded shape about its spawn anchor and never returns to a
 * formation slot.
 *
 * An unknown, empty or absent archetype is never free (own-property lookup, so
 * inherited keys such as `constructor` cannot match).
 */
export function isFreePathArchetype(
  archetype: string | null | undefined,
): archetype is FreePathArchetype {
  if (!archetype) return false;
  return Object.prototype.hasOwnProperty.call(
    FREE_PATH_ARCHETYPE_PATH_ID,
    archetype,
  );
}
