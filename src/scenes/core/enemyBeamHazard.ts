/**
 * Shared telegraphed enemy-beam hazard (AH-0MXCCKH9S0061NC7, parent
 * AH-0MXBYUK0W004CJVD AC2c).
 *
 * Where a travelling beam bullet (`kind: 'beam'` in
 * [`bulletBehaviour.ts`](./bulletBehaviour.ts)) charges and then goes live in
 * place, the laser weapon's threat is a **stationary hazard segment**: a
 * charge-up telegraph (≥ {@link MIN_BULLET_TELEGRAPH_MS}) aimed along a fixed
 * line, then a short lethal beam of bounded duration that damages **once per
 * activation**. This module owns that hazard's timing, geometry and
 * damage-once latch once, pure and Phaser-free, so `PlayScene` and every gym
 * consume the same hazard rather than each re-deriving a beam's overlap test.
 *
 * - **Timing** is delegated to the shared `beam` behaviour handle
 *   ({@link createBulletBehaviour}), so telegraph clamping, the live window
 *   and expiry cannot drift between the travelling beam and the static hazard.
 * - **Geometry** is a capsule test (segment from origin to `origin + heading ×
 *   length`, widened by `width / 2 + targetRadius`). Beams **do not wrap**
 *   across the arena seam (unlike straight bullets), so a beam leaving the
 *   right edge never hits a wrapped point on the left.
 * - **Damage once** — {@link EnemyBeamHazardHandle.tryConsumeHit} answers true
 *   at most once per activation, and only while the beam is live.
 *
 * Everything is allocation-free per frame: the handle is created at fire time
 * and `step` / `tryConsumeHit` only read and write its own fields.
 *
 * @module scenes/core/enemyBeamHazard
 */

import {
  createBulletBehaviour,
  resolveBeamDurationMs,
  resolveBeamTelegraphMs,
  type BulletBehaviourHandle,
} from './bulletBehaviour';

/** Creation-time description of one enemy-beam hazard. */
export interface EnemyBeamHazardSpec {
  /** Beam origin x (px) — the firing muzzle. */
  readonly originX: number;
  /** Beam origin y (px). */
  readonly originY: number;
  /** Beam heading in radians (0 = +x). */
  readonly angle: number;
  /** Beam length (px) from its origin. */
  readonly length: number;
  /** Beam visual half-width (px); defaults to {@link DEFAULT_BEAM_HAZARD_WIDTH_PX}. */
  readonly width?: number;
  /** Charge tell (ms); clamped up to the shared 500 ms minimum. */
  readonly telegraphMs?: number;
  /** Live duration (ms) after the telegraph. */
  readonly durationMs?: number;
}

/** Default beam width (px) when the spec omits it. */
export const DEFAULT_BEAM_HAZARD_WIDTH_PX = 12;

/**
 * Player reaction budget (ms) used by the beam escape-margin fairness check
 * (AH-0MYA3MBTV005QEY3 AC1): how long a reacting player takes before thrusting.
 */
export const BEAM_REACTION_BUDGET_MS = 250;

/**
 * Distance (px) a ship starting from rest covers in `availableMs` under
 * `acceleration` (px/s²) capped at `maxSpeed` (px/s). Straight-line escape
 * distance used by the shared laser fairness check; non-finite/negative inputs
 * resolve to zero.
 */
export function beamEscapeDistancePx(
  availableMs: number,
  acceleration: number,
  maxSpeed: number,
): number {
  if (!Number.isFinite(availableMs) || availableMs <= 0) return 0;
  if (!Number.isFinite(acceleration) || acceleration <= 0) return 0;
  const cap =
    Number.isFinite(maxSpeed) && maxSpeed > 0 ? maxSpeed : Number.POSITIVE_INFINITY;
  const seconds = availableMs / 1000;
  const timeToCap = cap / acceleration;
  if (seconds <= timeToCap) {
    return 0.5 * acceleration * seconds * seconds;
  }
  return (
    0.5 * acceleration * timeToCap * timeToCap +
    cap * (seconds - timeToCap)
  );
}

/**
 * Hit-corridor half-width (px) of a beam capsule: half the beam width plus the
 * target radius. Shared by the hit test and the escape-margin check so the
 * drawn beam, the lethal corridor and the fairness test cannot drift.
 */
export function beamHitCorridorHalfWidthPx(
  width: number,
  targetRadius: number,
): number {
  const safeWidth = Number.isFinite(width) && width > 0 ? width : 0;
  const safeRadius =
    Number.isFinite(targetRadius) && targetRadius > 0 ? targetRadius : 0;
  return safeWidth * 0.5 + safeRadius;
}

/** Live per-beam hazard handle (spawn-time allocation, allocation-free per frame). */
export interface EnemyBeamHazardHandle {
  /** Beam origin x (px). */
  readonly originX: number;
  /** Beam origin y (px). */
  readonly originY: number;
  /** Beam heading (radians). */
  readonly angle: number;
  /** Beam length (px). */
  readonly length: number;
  /** Beam width (px). */
  readonly width: number;
  /** Beam end x (px) — `originX + cos(angle) × length` (no wrap). */
  readonly endX: number;
  /** Beam end y (px) — `originY + sin(angle) × length` (no wrap). */
  readonly endY: number;
  /** Resolved telegraph (ms), always ≥ the shared minimum. */
  readonly telegraphMs: number;
  /** Resolved live duration (ms). */
  readonly durationMs: number;
  /** Telegraph elapsed (the beam is tell-then-live). */
  readonly armed: boolean;
  /** Telegraph elapsed and still inside the live window. */
  readonly live: boolean;
  /** Past telegraph + duration. */
  readonly expired: boolean;
  /** True once a live overlapping target has consumed the activation's hit. */
  readonly hitConsumed: boolean;
  /** Advances the beam clock by `dt` seconds (allocation-free). */
  step(dt: number): void;
  /**
   * Returns true exactly once per activation when the beam is live and the
   * given circular target overlaps the beam; false otherwise. The hit latch
   * is set before returning true so a second call in the same activation —
   * or in any later live frame — returns false.
   */
  tryConsumeHit(targetX: number, targetY: number, targetRadius: number): boolean;
}

/** Squared distance from a point to a finite segment (no allocation). */
function distanceSqToSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const abx = bx - ax;
  const aby = by - ay;
  const lengthSq = abx * abx + aby * aby;
  let t = 0;
  if (lengthSq > 0) {
    t = ((px - ax) * abx + (py - ay) * aby) / lengthSq;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
  }
  const dx = px - (ax + abx * t);
  const dy = py - (ay + aby * t);
  return dx * dx + dy * dy;
}

class EnemyBeamHazardHandleImpl implements EnemyBeamHazardHandle {
  readonly originX: number;
  readonly originY: number;
  readonly angle: number;
  readonly length: number;
  readonly width: number;
  readonly endX: number;
  readonly endY: number;
  readonly telegraphMs: number;
  readonly durationMs: number;
  hitConsumed = false;
  private readonly timing: BulletBehaviourHandle;

  constructor(spec: EnemyBeamHazardSpec) {
    const finite = (value: unknown, fallback: number): number =>
      typeof value === 'number' && Number.isFinite(value) ? value : fallback;
    this.originX = finite(spec.originX, 0);
    this.originY = finite(spec.originY, 0);
    this.angle = finite(spec.angle, 0);
    this.length = Math.max(0, finite(spec.length, 0));
    this.width = Math.max(
      0,
      finite(spec.width, DEFAULT_BEAM_HAZARD_WIDTH_PX),
    );
    this.endX = this.originX + Math.cos(this.angle) * this.length;
    this.endY = this.originY + Math.sin(this.angle) * this.length;
    this.telegraphMs = resolveBeamTelegraphMs(spec.telegraphMs);
    this.durationMs = resolveBeamDurationMs(spec.durationMs);
    // The beam behaviour handle owns the telegraph → live → over clock, so
    // the static hazard and the travelling beam expire identically.
    this.timing = createBulletBehaviour({
      kind: 'beam',
      telegraphMs: spec.telegraphMs,
      durationMs: spec.durationMs,
    });
  }

  get armed(): boolean {
    return this.timing.armed;
  }

  get live(): boolean {
    return this.timing.live;
  }

  get expired(): boolean {
    return this.timing.armed && !this.timing.live;
  }

  step(dt: number): void {
    this.timing.step(dt, 0, 0);
  }

  tryConsumeHit(
    targetX: number,
    targetY: number,
    targetRadius: number,
  ): boolean {
    if (!this.timing.live || this.hitConsumed) return false;
    const radius = beamHitCorridorHalfWidthPx(this.width, targetRadius);
    const distanceSq = distanceSqToSegment(
      targetX,
      targetY,
      this.originX,
      this.originY,
      this.endX,
      this.endY,
    );
    if (distanceSq > radius * radius) return false;
    this.hitConsumed = true;
    return true;
  }
}

/**
 * Creates a telegraphed enemy-beam hazard for `spec`. The telegraph is
 * clamped up to {@link MIN_BULLET_TELEGRAPH_MS} through the shared beam
 * behaviour; the beam is inert until it is live and consumes at most one hit
 * per activation.
 */
export function createEnemyBeamHazard(
  spec: EnemyBeamHazardSpec,
): EnemyBeamHazardHandle {
  return new EnemyBeamHazardHandleImpl(spec);
}
