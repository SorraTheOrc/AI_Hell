/**
 * Bullet movement components — the shared `MovementComponent` registry for
 * projectiles (AH-0MXC4421N000KJ76).
 *
 * Projectiles used to advance by hard-coded `vx * dt` / `vy * dt`
 * integration inside the shared lifecycle (`scenes/core/bulletLifecycle.ts`),
 * so every shot was a straight line. This module registers bullet movement
 * patterns in the **same** `MovementComponent` contract the enemies use
 * (`scenes/core/movementComponent.ts`): a pure, seeded `step(state, dt) →
 * {x, y}` policy keyed by an `id`. The lifecycle steps the bullet's
 * component instead of integrating `vx`/`vy` itself, so the bullet's path
 * **is** its component — one code path for enemies and bullets (AC1).
 *
 * | Pattern | Character | State contract |
 * |---------|-----------|----------------|
 * | `constant` | straight line from `vx`/`vy` (the shipped default) | `vx`, `vy` |
 * | `weave` | forward travel plus a lateral sinusoid perpendicular to the heading | `vx`, `vy`, seeded `phase`, `amplitude` (px), `frequency` (rad/s) |
 * | `sine` | the heading sweeps sinusoidally around the launch angle at constant speed | `vx`, `vy`, seeded `phase`, `amplitude` (rad), `frequency` (rad/s) |
 * | `accelerate` | forward travel along the launch heading, speed ramps up to a bounded ceiling | `vx`, `vy`, `acceleration` (px/s²), `maxSpeed` (px/s) |
 *
 * ## `step` returns a displacement
 *
 * The shared contract returns a `{x, y}` vector; for a bullet it is the
 * **displacement in px for that tick**, which the lifecycle adds to the
 * view position before applying the unchanged wrap/fade/expiry semantics.
 * `constant` therefore returns exactly `{ x: vx * dt, y: vy * dt }`, keeping
 * every existing projectile byte-for-byte on its current trajectory (AC3).
 *
 * ## Determinism (AC5)
 *
 * `weave` and `sine` seed their initial phase from the injected `rng` — the
 * firing entity's existing seeded seam — via `seedState`. `constant` never
 * draws from the rng, so wiring bullets onto the component registry does not
 * perturb any existing enemy's rng sequence. Both non-straight patterns
 * preserve the launch heading at `t = 0` and derive everything else from
 * their seeded phase, so a seeded run replays identically.
 *
 * ## Why a lightweight handle instead of a registry entity
 *
 * `MovementComponentRegistry.create` tracks a long-lived entity (for runtime
 * swaps and release-on-destroy), which suits enemies. Bullets are numerous
 * and short-lived, so a per-bullet registry entity would churn the shared
 * map on every spawn/expiry. `createBulletMovement` resolves the component
 * from the shared registry and holds a per-bullet state object + handle
 * directly; the contract, seeding and pattern definitions are still shared.
 *
 * @module scenes/core/bulletMovement
 */

import {
  MovementComponentRegistry,
  type MovementComponent,
  type MovementRng,
  type MovementState,
  type MovementVector,
} from './movementComponent';

// ── Pattern ids ─────────────────────────────────────────────────────

/** Straight-line bullet movement (constant velocity from `vx`/`vy`). */
export const BULLET_CONSTANT_ID = 'constant';
/** Forward travel with a lateral sinusoid perpendicular to the heading. */
export const BULLET_WEAVE_ID = 'weave';
/** Heading sweeps sinusoidally around the launch angle at constant speed. */
export const BULLET_SINE_ID = 'sine';
/** Forward travel along the launch heading whose speed ramps up (bounded). */
export const BULLET_ACCELERATE_ID = 'accelerate';

/** The default bullet movement pattern — every existing shot is straight. */
export const DEFAULT_BULLET_MOVEMENT_ID = BULLET_CONSTANT_ID;

/** Every registered bullet pattern id, in registration order. */
export const BULLET_MOVEMENT_PATTERN_IDS: readonly string[] = Object.freeze([
  BULLET_CONSTANT_ID,
  BULLET_WEAVE_ID,
  BULLET_SINE_ID,
  BULLET_ACCELERATE_ID,
]);

// ── Tuning defaults ─────────────────────────────────────────────────

/** Default weave amplitude perpendicular to the heading (px). */
export const BULLET_WEAVE_AMPLITUDE_PX = 28;
/** Default weave angular frequency (rad/s). */
export const BULLET_WEAVE_FREQUENCY_RAD_PER_SECOND = 6;
/** Default sine heading deviation (radians, ~0.5 = ~29°). */
export const BULLET_SINE_AMPLITUDE_RAD = 0.5;
/** Default sine heading-sweep angular frequency (rad/s). */
export const BULLET_SINE_FREQUENCY_RAD_PER_SECOND = 5;
/** Default acceleration for the `accelerate` pattern (px/s²). */
export const BULLET_ACCELERATE_ACCELERATION_PX_S2 = 60;
/** Default speed ceiling as a multiple of the launch speed for `accelerate`. */
export const BULLET_ACCELERATE_MAX_SPEED_MULTIPLIER = 2;

/** Tuning shared by the seeded bullet patterns (`weave`, `sine`, `accelerate`). */
export interface BulletMovementParams {
  /**
   * Deviation magnitude: px for `weave` (lateral amplitude), radians for
   * `sine` (peak heading deviation from the launch angle).
   */
  amplitude?: number;
  /** Angular frequency in rad/s. */
  frequency?: number;
  /** Initial phase in radians; seeded from the rng when omitted. */
  phase?: number;
  /** Acceleration for `accelerate` (px/s², finite non-negative). */
  acceleration?: number;
  /** Speed ceiling for `accelerate` (px/s); defaults to launch speed × 2. */
  maxSpeed?: number;
}

/** Data-driven bullet-path selection (config field `bulletMovement`). */
export interface BulletMovementSpec {
  /** Registered pattern id (`constant`, `weave`, `sine`, …). */
  readonly pattern: string;
  /** Optional pattern tuning (see {@link BulletMovementParams}). */
  readonly params?: BulletMovementParams;
}

/** Live per-bullet view of its movement component. */
export interface BulletMovementHandle {
  /** Id of the registered component driving this bullet. */
  readonly componentId: string;
  /** The bullet's own component state (never shared between bullets). */
  readonly state: MovementState;
  /** Advances one tick and returns the displacement for it (px). */
  step(dt: number): MovementVector;
}

// ── Helpers ─────────────────────────────────────────────────────────

/**
 * Deterministic fallback rng for a moving-pattern bullet created without a
 * seeded source (e.g. a plain bullet object that only carries a pattern id).
 * Never `Math.random()`: the phase then resolves to π, which is stable across
 * replays. Firing code passes the entity's seeded rng so phases vary per run.
 */
const FALLBACK_RNG: MovementRng = () => 0.5;

/** Clamps a step to a finite non-negative duration (moving-pattern safety). */
function finiteStep(dt: number): number {
  return Number.isFinite(dt) && dt > 0 ? dt : 0;
}

/** One seeded uniform value in `[0, 1)`; a non-finite draw resolves to `0`. */
function seededUnit(rng: MovementRng): number {
  const value = rng();
  return Number.isFinite(value) ? value : 0;
}

function numberOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** Writes the launch kinematics (`speed`, `heading`) from `vx`/`vy`. */
function seedKinematics(state: MovementState): void {
  const vx = numberOr(state['vx'], 0);
  const vy = numberOr(state['vy'], 0);
  state['speed'] = Math.hypot(vx, vy);
  state['heading'] = Math.atan2(vy, vx);
}

// ── Components ──────────────────────────────────────────────────────

/**
 * `constant` — the shipped straight line. Returns exactly `vx * dt` /
 * `vy * dt` with no rng draw, so every existing projectile keeps its
 * current trajectory to the last bit (AC3).
 */
const constantBulletMovement: MovementComponent = {
  id: BULLET_CONSTANT_ID,
  step(state, dt) {
    const vx = numberOr(state['vx'], 0);
    const vy = numberOr(state['vy'], 0);
    return { x: vx * dt, y: vy * dt };
  },
};

/**
 * `weave` — forward travel along the launch heading at the launch speed plus
 * a lateral sinusoid perpendicular to it.
 *
 * The lateral **displacement** relative to the launch line is
 * `amplitude · (sin(phase) − sin(phase₀))`, returned as a per-tick delta so
 * the path is a smooth sinusoid that starts exactly on the launch line (no
 * first-frame jump). `phase₀` is seeded from the rng when the config omits
 * `phase`, so the oscillation's direction is deterministic per run.
 */
const weaveBulletMovement: MovementComponent = {
  id: BULLET_WEAVE_ID,
  seedState(state, rng) {
    seedKinematics(state);
    const amplitude = numberOr(
      state['amplitude'],
      BULLET_WEAVE_AMPLITUDE_PX,
    );
    const frequency = numberOr(
      state['frequency'],
      BULLET_WEAVE_FREQUENCY_RAD_PER_SECOND,
    );
    const phase =
      typeof state['phase'] === 'number'
        ? (state['phase'] as number)
        : seededUnit(rng) * Math.PI * 2;
    state['amplitude'] = amplitude;
    state['frequency'] = frequency;
    state['phase'] = phase;
    state['phase0'] = phase;
    state['lastOffset'] = amplitude * Math.sin(phase);
  },
  step(state, dt) {
    const step = finiteStep(dt);
    const amplitude = numberOr(state['amplitude'], BULLET_WEAVE_AMPLITUDE_PX);
    const frequency = numberOr(
      state['frequency'],
      BULLET_WEAVE_FREQUENCY_RAD_PER_SECOND,
    );
    const heading = numberOr(state['heading'], 0);
    const speed = numberOr(state['speed'], 0);
    const phase = numberOr(state['phase'], 0) + frequency * step;
    state['phase'] = phase;
    const offset = amplitude * Math.sin(phase);
    const deltaOffset = offset - numberOr(state['lastOffset'], offset);
    state['lastOffset'] = offset;
    const forward = speed * step;
    const cos = Math.cos(heading);
    const sin = Math.sin(heading);
    return {
      x: cos * forward - sin * deltaOffset,
      y: sin * forward + cos * deltaOffset,
    };
  },
};

/**
 * `sine` — the heading sweeps sinusoidally around the launch angle:
 * `angle(t) = heading + amplitude · (sin(phase) − sin(phase₀))`, with
 * constant launch speed. The bullet starts along its launch heading and then
 * curves; `phase₀` is seeded from the rng when the config omits `phase`.
 */
const sineBulletMovement: MovementComponent = {
  id: BULLET_SINE_ID,
  seedState(state, rng) {
    seedKinematics(state);
    const amplitude = numberOr(state['amplitude'], BULLET_SINE_AMPLITUDE_RAD);
    const frequency = numberOr(
      state['frequency'],
      BULLET_SINE_FREQUENCY_RAD_PER_SECOND,
    );
    const phase =
      typeof state['phase'] === 'number'
        ? (state['phase'] as number)
        : seededUnit(rng) * Math.PI * 2;
    state['amplitude'] = amplitude;
    state['frequency'] = frequency;
    state['phase'] = phase;
    state['phase0'] = phase;
  },
  step(state, dt) {
    const step = finiteStep(dt);
    const amplitude = numberOr(state['amplitude'], BULLET_SINE_AMPLITUDE_RAD);
    const frequency = numberOr(
      state['frequency'],
      BULLET_SINE_FREQUENCY_RAD_PER_SECOND,
    );
    const baseHeading = numberOr(state['heading'], 0);
    const speed = numberOr(state['speed'], 0);
    const phase = numberOr(state['phase'], 0) + frequency * step;
    state['phase'] = phase;
    const phase0 = numberOr(state['phase0'], 0);
    const angle =
      baseHeading + amplitude * (Math.sin(phase) - Math.sin(phase0));
    return {
      x: Math.cos(angle) * speed * step,
      y: Math.sin(angle) * speed * step,
    };
  },
};

/**
 * `accelerate` — forward travel along the launch heading at a speed that
 * ramps up by `acceleration` px/s² each tick, clamped to `maxSpeed` px/s.
 *
 * The launch heading is preserved (no curve) and the speed is bounded, so an
 * accelerating shot is readable and cannot exceed its configured ceiling.
 * Draws no rng: the path is deterministic from launch kinematics and params.
 */
const accelerateBulletMovement: MovementComponent = {
  id: BULLET_ACCELERATE_ID,
  seedState(state) {
    seedKinematics(state);
    const speed = numberOr(state['speed'], 0);
    const acceleration = Math.max(
      0,
      numberOr(state['acceleration'], BULLET_ACCELERATE_ACCELERATION_PX_S2),
    );
    const configuredMax = numberOr(
      state['maxSpeed'],
      speed * BULLET_ACCELERATE_MAX_SPEED_MULTIPLIER,
    );
    state['acceleration'] = acceleration;
    state['maxSpeed'] = Math.max(speed, configuredMax);
  },
  step(state, dt) {
    const step = finiteStep(dt);
    const heading = numberOr(state['heading'], 0);
    const acceleration = Math.max(
      0,
      numberOr(state['acceleration'], BULLET_ACCELERATE_ACCELERATION_PX_S2),
    );
    const speed = numberOr(state['speed'], 0);
    const maxSpeed = Math.max(
      speed,
      numberOr(
        state['maxSpeed'],
        speed * BULLET_ACCELERATE_MAX_SPEED_MULTIPLIER,
      ),
    );
    const nextSpeed = Math.min(maxSpeed, speed + acceleration * step);
    state['speed'] = nextSpeed;
    return {
      x: Math.cos(heading) * nextSpeed * step,
      y: Math.sin(heading) * nextSpeed * step,
    };
  },
};

// ── Registry ────────────────────────────────────────────────────────

/**
 * Builds a registry with every bullet movement component registered.
 *
 * Exposed for tests and for any future isolated registry; bullets consume
 * the shared {@link BULLET_MOVEMENT_REGISTRY}.
 */
export function createBulletMovementRegistry(): MovementComponentRegistry {
  const registry = new MovementComponentRegistry();
  registry.register(constantBulletMovement);
  registry.register(weaveBulletMovement);
  registry.register(sineBulletMovement);
  registry.register(accelerateBulletMovement);
  return registry;
}

/**
 * The one bullet movement registry consumed by the shared bullet lifecycle
 * in the game and every gym (gym↔game parity, AGENTS.md).
 */
export const BULLET_MOVEMENT_REGISTRY = createBulletMovementRegistry();

// ── Per-bullet handle ───────────────────────────────────────────────

class BulletMovementHandleImpl implements BulletMovementHandle {
  constructor(
    private readonly component: MovementComponent,
    readonly state: MovementState,
  ) {}

  get componentId(): string {
    return this.component.id;
  }

  step(dt: number): MovementVector {
    return this.component.step(this.state, dt);
  }
}

/**
 * Creates a bullet's movement handle for `spec` from the shared registry.
 *
 * `kinematics` carries the bullet's launch velocity (`vx`/`vy`), merged into
 * the component's fresh state as the pre-seed context so the launch heading
 * and speed stay exact. `rng` is the firing entity's seeded seam (only the
 * seeded patterns draw from it; `constant` never does).
 *
 * @throws Error for an unregistered pattern id — fail loud so a new pattern
 *   is registered before it is configured.
 */
export function createBulletMovement(
  spec: BulletMovementSpec | undefined,
  kinematics: { vx: number; vy: number },
  rng?: MovementRng,
): BulletMovementHandle {
  const patternId = spec?.pattern ?? DEFAULT_BULLET_MOVEMENT_ID;
  const component = BULLET_MOVEMENT_REGISTRY.get(patternId);
  if (!component) {
    throw new Error(
      `createBulletMovement: bullet movement pattern "${patternId}" is not registered`,
    );
  }
  const state: MovementState = {
    vx: kinematics.vx,
    vy: kinematics.vy,
    ...(spec?.params ?? {}),
  };
  component.seedState?.(state, rng ?? FALLBACK_RNG);
  return new BulletMovementHandleImpl(component, state);
}
