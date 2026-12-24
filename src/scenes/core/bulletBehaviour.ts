/**
 * Per-frame enemy-projectile behaviour seam (AH-0MXCCKH9S0061NC7, parent
 * AH-0MXBYUK0W004CJVD AC2/AC5).
 *
 * The shared enemy-bullet lifecycle
 * ([`bulletLifecycle.ts`](./bulletLifecycle.ts)) already owns four-edge wrap,
 * lifetime expiry, the final-20 % fade window and the per-bullet time-scale
 * resolver. A projectile that is not a straight line (a seeking missile, a
 * deployed mine, a telegraphed beam) needs one more thing per frame — a
 * behaviour step — and nothing else. This module is that step: a pure,
 * **allocation-free** handle carried as an optional `behaviour` on a bullet
 * and stepped by the one shared lifecycle, so no scene grows its own
 * projectile update loop.
 *
 * ## Kinds
 *
 * | Kind | Per-frame effect | State |
 * |------|------------------|-------|
 * | `straight` | none — the absent-behaviour fast path | heading fixed |
 * | `homing` | rotates `heading` toward the live target, bounded by `turnRate` rad/s, never overshooting | `heading` |
 * | `mine` | accumulates the arm delay; once armed, latches `triggered`/`live` when the target enters `triggerRadius` | `elapsed`, `armed`, `triggered`, `live` |
 * | `beam` | telegraph tell (≥ {@link MIN_BULLET_TELEGRAPH_MS}), then `live` for `durationMs`, then over | `elapsed`, `armed`, `live` |
 *
 * A bullet's **target** is the live player position, supplied by the scene to
 * `advanceWrappingBullets`; the lifecycle passes the target position
 * **relative to the bullet** (`target - bullet`) so a handle never needs the
 * bullet's own coordinates. With no target nothing steps (behaviour frozen,
 * straight flight) — the safe default.
 *
 * `step(dt, targetX, targetY)` only mutates the handle's own fields: no
 * objects are allocated, no closures are created per frame and no globals are
 * touched, so the hot loop stays allocation-free. Homing steering into the
 * bullet's velocity is applied by the lifecycle (it owns the velocity and the
 * movement component).
 *
 * ## Hard caps (AC4)
 *
 * - {@link MAX_BEHAVIOUR_PROJECTILES} — the most behaviour-driven projectiles
 *   stepped in one `advanceWrappingBullets` call (total concurrent behaviour
 *   projectiles bound). When a frame's list carries more, the **oldest**
 *   behaviour bullets keep their slots (array order) and the newest excess
 *   advance through the unchanged straight path until a slot frees on expiry.
 * - {@link MAX_BEHAVIOUR_STEPS_PER_FRAME} — the most behaviour `step`
 *   invocations one `advanceWrappingBullets` call will perform. Today every
 *   kind takes exactly one step per frame, so the two caps coincide; the
 *   budget is tracked separately so a future multi-step behaviour cannot raise
 *   the per-frame work ceiling without changing this constant.
 *
 * Straight bullets (no behaviour, or an explicit `straight`) never consume
 * cap and stay byte-identical to the pre-seam lifecycle. The caps are pinned
 * by `bulletBehaviour.test.ts` and the behaviour path's per-bullet cost by
 * the hot-loop budget guard in `bulletLifecycle.test.ts`.
 *
 * @module scenes/core/bulletBehaviour
 */

/** The projectile behaviour kinds this seam supports. */
export type BulletBehaviourKind = 'straight' | 'homing' | 'mine' | 'beam';

/** Shared minimum telegraph / arming tell (ms) for readable hazards. */
export const MIN_BULLET_TELEGRAPH_MS = 500;

/** Default homing turn rate (rad/s) when `spec.turnRate` is omitted (~135°/s). */
export const DEFAULT_BULLET_TURN_RATE = Math.PI * 0.75;

/** Default mine arming delay (ms) when `spec.armDelayMs` is omitted. */
export const DEFAULT_MINE_ARM_DELAY_MS = MIN_BULLET_TELEGRAPH_MS;

/** Default mine proximity trigger radius (px). */
export const DEFAULT_MINE_TRIGGER_RADIUS_PX = 40;

/** Default beam live duration (ms) after its telegraph. */
export const DEFAULT_BULLET_BEAM_DURATION_MS = 400;

/** Hard cap: behaviour-driven projectiles stepped per advance call. */
export const MAX_BEHAVIOUR_PROJECTILES = 64;

/** Hard cap: behaviour `step` invocations per advance call. */
export const MAX_BEHAVIOUR_STEPS_PER_FRAME = 64;

/** Creation-time tuning for one projectile behaviour handle. */
export interface BulletBehaviourSpec {
  /** The behaviour kind to run each frame. */
  readonly kind: BulletBehaviourKind;
  /** Homing maximum heading change (rad/s). */
  readonly turnRate?: number;
  /** Mine arming delay (ms). */
  readonly armDelayMs?: number;
  /** Mine proximity trigger radius (px once armed). */
  readonly triggerRadius?: number;
  /** Beam charge tell (ms); clamped up to {@link MIN_BULLET_TELEGRAPH_MS}. */
  readonly telegraphMs?: number;
  /** Beam live duration (ms) once the telegraph elapses. */
  readonly durationMs?: number;
}

/**
 * Live per-bullet behaviour handle carried as `bullet.behaviour`. Created
 * once at spawn (allocation is spawn-time, never hot-path); `step` mutates
 * fields in place.
 */
export interface BulletBehaviourHandle {
  /** The behaviour kind (read once by the lifecycle to decide steering). */
  readonly kind: BulletBehaviourKind;
  /** Resolved beam telegraph (ms), always ≥ {@link MIN_BULLET_TELEGRAPH_MS}. */
  readonly telegraphMs: number;
  /** Resolved mine arming delay (ms). */
  readonly armDelayMs: number;
  /** Resolved mine trigger radius (px). */
  readonly triggerRadius: number;
  /** Resolved homing turn rate (rad/s). */
  readonly turnRate: number;
  /** Current heading (radians; homing rotates it, other kinds keep it). */
  heading: number;
  /** Mine armed / beam telegraph elapsed. */
  armed: boolean;
  /** Mine proximity triggered / beam live. */
  live: boolean;
  /** True once a mine has triggered (latched; never resets). */
  triggered: boolean;
  /**
   * Advances the behaviour one step. `targetX`/`targetY` are the live target
   * position **relative to the bullet**. `dt` is the bullet's scaled step
   * (seconds); non-finite or negative values are treated as zero.
   */
  step(dt: number, targetX: number, targetY: number): void;
}

/** Finite non-negative number or the fallback. */
function finiteOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : fallback;
}

/**
 * Resolves a beam telegraph (ms): the configured value, clamped up to
 * {@link MIN_BULLET_TELEGRAPH_MS}; an absent/invalid value resolves to the
 * minimum. Shared by the beam behaviour and the static enemy-beam hazard so
 * both tell identically.
 */
export function resolveBeamTelegraphMs(telegraphMs: number | undefined): number {
  return Math.max(
    MIN_BULLET_TELEGRAPH_MS,
    finiteOr(telegraphMs, MIN_BULLET_TELEGRAPH_MS),
  );
}

/**
 * Resolves a beam live duration (ms): the configured finite non-negative
 * value or {@link DEFAULT_BULLET_BEAM_DURATION_MS}. Shared by the beam
 * behaviour and the static enemy-beam hazard so both expire identically.
 */
export function resolveBeamDurationMs(durationMs: number | undefined): number {
  return finiteOr(durationMs, DEFAULT_BULLET_BEAM_DURATION_MS);
}

/** The single handle implementation — plain fields, no per-step allocation. */
class BulletBehaviourHandleImpl implements BulletBehaviourHandle {
  readonly kind: BulletBehaviourKind;
  readonly telegraphMs: number;
  readonly armDelayMs: number;
  readonly triggerRadius: number;
  readonly turnRate: number;
  readonly durationMs: number;
  heading: number;
  armed = false;
  live = false;
  triggered = false;
  /** Elapsed behaviour time (ms) for the arming/telegraph clocks. */
  private elapsedMs = 0;

  constructor(spec: BulletBehaviourSpec, initialHeading: number) {
    this.kind = spec.kind;
    this.heading = Number.isFinite(initialHeading) ? initialHeading : 0;
    this.telegraphMs = resolveBeamTelegraphMs(spec.telegraphMs);
    this.armDelayMs = finiteOr(spec.armDelayMs, DEFAULT_MINE_ARM_DELAY_MS);
    this.triggerRadius = finiteOr(
      spec.triggerRadius,
      DEFAULT_MINE_TRIGGER_RADIUS_PX,
    );
    this.turnRate = finiteOr(spec.turnRate, DEFAULT_BULLET_TURN_RATE);
    this.durationMs = resolveBeamDurationMs(spec.durationMs);
  }

  step(dt: number, targetX: number, targetY: number): void {
    const stepSeconds = Number.isFinite(dt) && dt > 0 ? dt : 0;
    switch (this.kind) {
      case 'straight':
        return;
      case 'homing': {
        if (stepSeconds === 0) return;
        const desired = Math.atan2(targetY, targetX);
        // Shortest signed turn toward the target, wrapped to (−π, π].
        const diff = Math.atan2(
          Math.sin(desired - this.heading),
          Math.cos(desired - this.heading),
        );
        const maxTurn = this.turnRate * stepSeconds;
        if (Math.abs(diff) <= maxTurn) {
          // Reaching the target heading never overshoots it.
          this.heading = desired;
        } else {
          this.heading += (diff < 0 ? -1 : 1) * maxTurn;
        }
        return;
      }
      case 'mine': {
        this.elapsedMs += stepSeconds * 1000;
        if (!this.armed && this.elapsedMs >= this.armDelayMs) {
          this.armed = true;
        }
        if (this.armed) {
          const reach = this.triggerRadius;
          if (targetX * targetX + targetY * targetY <= reach * reach) {
            // One-way latch: once triggered the mine stays live.
            this.triggered = true;
            this.live = true;
          }
        }
        return;
      }
      case 'beam': {
        this.elapsedMs += stepSeconds * 1000;
        this.armed = this.elapsedMs >= this.telegraphMs;
        this.live =
          this.armed &&
          this.elapsedMs < this.telegraphMs + this.durationMs;
        return;
      }
    }
  }
}

/**
 * Creates a projectile behaviour handle for `spec` at `initialHeading`
 * (radians, default 0 — the launch heading). Spawn-time allocation only.
 */
export function createBulletBehaviour(
  spec: BulletBehaviourSpec,
  initialHeading = 0,
): BulletBehaviourHandle {
  return new BulletBehaviourHandleImpl(spec, initialHeading);
}
