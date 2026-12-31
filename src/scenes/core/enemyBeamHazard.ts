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
 * - **Geometry** is a capsule test (segment from origin to the fixed
 *   destination endpoint, widened by `width / 2 + targetRadius`). A tracked
 *   source moves the origin while the destination stays locked
 *   (AH-0MYA3MBTV005QEY3). Beams **do not wrap**
 *   across the arena seam (unlike straight bullets), so a beam leaving the
 *   right edge never hits a wrapped point on the left.
 * - **Contact dwell** — a live beam must stay in continuous contact with the
 *   ship for {@link BEAM_CONTACT_DAMAGE_MS} (0.4 s) before damage lands; the
 *   dwell resets the moment contact breaks.
 * - **Damage once** — {@link EnemyBeamHazardHandle.tryConsumeHit} answers true
 *   at most once per activation, and only while the beam is live.
 * - **Tell guidance** — the shared charge-tell schedule
 *   ({@link beamTellFlashOn}, {@link beamTellWidthPx}) flashes at an
 *   accelerating rate from every 0.5 s and widens the lane band towards the
 *   lethal width, so the VFX and its tests read one schedule.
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

/**
 * A live 2D point read each hazard step (e.g. the firing enemy's position) so
 * the beam source tracks the emitter while the destination stays fixed
 * (AH-0MYA3MBTV005QEY3). Structural and Phaser-free; reading it allocates
 * nothing.
 */
export interface EnemyBeamSourcePoint {
  readonly x: number;
  readonly y: number;
}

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
  /**
   * Optional live source point: when set, the hazard's origin follows it on
   * every step while the destination endpoint (`endX`/`endY`) stays fixed at
   * the aim point locked at creation.
   */
  readonly source?: EnemyBeamSourcePoint;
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
 * Minimum continuous contact (ms) between a live beam and the ship before the
 * hit lands (AH-0MYA3MBTV005QEY3 review: 0.4 s). Contact is accumulated by
 * {@link EnemyBeamHazardHandle.tryConsumeHit} frame by frame and resets when
 * contact breaks, so a glancing clip never costs a life.
 */
export const BEAM_CONTACT_DAMAGE_MS = 400;

/**
 * First charge-tell flash interval (s): the lane guide flashes every half
 * second when the tell begins (AH-0MYA3MBTV005QEY3 review).
 */
export const BEAM_TELL_FLASH_INITIAL_INTERVAL_S = 0.5;

/** Ratio each successive flash interval shrinks by — the rate accelerates. */
export const BEAM_TELL_FLASH_DECAY = 0.75;

/** Floor for the flash interval (s): the fastest the guide ever flashes. */
export const BEAM_TELL_FLASH_MIN_INTERVAL_S = 0.1;

/** Fraction of each flash period the guide sits at full flash brightness. */
export const BEAM_TELL_FLASH_DUTY = 0.5;

/**
 * Minimum width (px) of the charge-tell lane band (AH-0MYA3MBTV005QEY3 AC2):
 * the tell shows the lethal lane as a clear band, never a hairline. The band
 * widens from this floor to the lethal beam width as the shot nears.
 */
export const BEAM_TELL_MIN_WIDTH_PX = 4;

/**
 * Interval (s) of the `flashIndex`-th charge-tell flash: starts at
 * {@link BEAM_TELL_FLASH_INITIAL_INTERVAL_S} (0.5 s) and shrinks by
 * {@link BEAM_TELL_FLASH_DECAY} down to the
 * {@link BEAM_TELL_FLASH_MIN_INTERVAL_S} floor, so the guide flashes at an
 * increasing rate as the beam nears. Deterministic and allocation-free.
 */
export function beamTellFlashIntervalSeconds(flashIndex: number): number {
  const index =
    Number.isFinite(flashIndex) && flashIndex > 0 ? Math.floor(flashIndex) : 0;
  const interval =
    BEAM_TELL_FLASH_INITIAL_INTERVAL_S *
    Math.pow(BEAM_TELL_FLASH_DECAY, index);
  return interval > BEAM_TELL_FLASH_MIN_INTERVAL_S
    ? interval
    : BEAM_TELL_FLASH_MIN_INTERVAL_S;
}

/** Elapsed tell time (s) at which the `flashIndex`-th flash begins. */
function beamTellFlashStartSeconds(flashIndex: number): number {
  const index =
    Number.isFinite(flashIndex) && flashIndex > 0 ? Math.floor(flashIndex) : 0;
  let start = 0;
  for (let i = 0; i < index; i += 1) {
    start += beamTellFlashIntervalSeconds(i);
  }
  return start;
}

/**
 * Index of the charge-tell flash period containing `elapsedSeconds`
 * (allocation-free, deterministic).
 */
export function beamTellFlashIndexAt(elapsedSeconds: number): number {
  if (!Number.isFinite(elapsedSeconds) || elapsedSeconds <= 0) return 0;
  let start = 0;
  let index = 0;
  while (index < 512) {
    const interval = beamTellFlashIntervalSeconds(index);
    if (elapsedSeconds < start + interval) return index;
    start += interval;
    index += 1;
  }
  return index;
}

/**
 * True while the charge-tell guide is at full flash brightness at
 * `elapsedSeconds` (the first {@link BEAM_TELL_FLASH_DUTY} of each flash
 * period). The rate accelerates over the tell, starting at every half second.
 */
export function beamTellFlashOn(elapsedSeconds: number): boolean {
  const elapsed =
    Number.isFinite(elapsedSeconds) && elapsedSeconds > 0
      ? elapsedSeconds
      : 0;
  const index = beamTellFlashIndexAt(elapsed);
  const start = beamTellFlashStartSeconds(index);
  const interval = beamTellFlashIntervalSeconds(index);
  return elapsed - start < interval * BEAM_TELL_FLASH_DUTY;
}

/**
 * Drawn charge-tell lane-band width (px) at `progress` (0 → 1 across the
 * telegraph): grows from {@link BEAM_TELL_MIN_WIDTH_PX} (clamped to the
 * lethal width) up to the lethal beam width, never wider than the lethal
 * corridor. Non-finite progress resolves to the start width.
 */
export function beamTellWidthPx(progress: number, lethalWidth: number): number {
  const lethal =
    Number.isFinite(lethalWidth) && lethalWidth > 0 ? lethalWidth : 0;
  const start = Math.min(BEAM_TELL_MIN_WIDTH_PX, lethal);
  const clamped = Number.isFinite(progress)
    ? progress <= 0
      ? 0
      : progress >= 1
        ? 1
        : progress
    : 0;
  return start + (lethal - start) * clamped;
}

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
  /** Beam origin x (px) — the live source when one is tracked. */
  readonly originX: number;
  /** Beam origin y (px) — the live source when one is tracked. */
  readonly originY: number;
  /** Live beam heading (radians) from the origin to the fixed destination. */
  readonly angle: number;
  /** Live beam length (px) from the origin to the fixed destination. */
  readonly length: number;
  /** Beam width (px). */
  readonly width: number;
  /** Beam destination x (px) — fixed at creation (no wrap). */
  readonly endX: number;
  /** Beam destination y (px) — fixed at creation (no wrap). */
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
  /** Continuous live contact accumulated (ms) — resets when contact breaks. */
  readonly contactMs: number;
  /** Continuous contact required before a hit lands (ms). */
  readonly contactRequiredMs: number;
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
  private originXValue: number;
  private originYValue: number;
  private angleValue: number;
  private lengthValue: number;
  readonly width: number;
  readonly endX: number;
  readonly endY: number;
  readonly telegraphMs: number;
  readonly durationMs: number;
  hitConsumed = false;
  readonly contactRequiredMs = BEAM_CONTACT_DAMAGE_MS;
  private elapsedMs = 0;
  private lastLiveStepMs = 0;
  private contactMsValue = 0;
  private contactCounted = false;
  private readonly timing: BulletBehaviourHandle;
  private readonly source: EnemyBeamSourcePoint | undefined;

  constructor(spec: EnemyBeamHazardSpec) {
    const finite = (value: unknown, fallback: number): number =>
      typeof value === 'number' && Number.isFinite(value) ? value : fallback;
    this.originXValue = finite(spec.originX, 0);
    this.originYValue = finite(spec.originY, 0);
    this.angleValue = finite(spec.angle, 0);
    this.lengthValue = Math.max(0, finite(spec.length, 0));
    this.width = Math.max(
      0,
      finite(spec.width, DEFAULT_BEAM_HAZARD_WIDTH_PX),
    );
    // The destination is locked at creation: a tracked source moves only the
    // origin, so the segment pivots around this fixed far endpoint.
    this.endX =
      this.originXValue + Math.cos(this.angleValue) * this.lengthValue;
    this.endY =
      this.originYValue + Math.sin(this.angleValue) * this.lengthValue;
    this.telegraphMs = resolveBeamTelegraphMs(spec.telegraphMs);
    this.durationMs = resolveBeamDurationMs(spec.durationMs);
    this.source = spec.source;
    // The beam behaviour handle owns the telegraph → live → over clock, so
    // the static hazard and the travelling beam expire identically.
    this.timing = createBulletBehaviour({
      kind: 'beam',
      telegraphMs: spec.telegraphMs,
      durationMs: spec.durationMs,
    });
  }

  get originX(): number {
    return this.originXValue;
  }

  get originY(): number {
    return this.originYValue;
  }

  get angle(): number {
    return this.angleValue;
  }

  get length(): number {
    return this.lengthValue;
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

  get contactMs(): number {
    return this.contactMsValue;
  }

  step(dt: number): void {
    this.syncSource();
    const stepSeconds = Number.isFinite(dt) && dt > 0 ? dt : 0;
    const stepMs = stepSeconds * 1000;
    const before = this.elapsedMs;
    this.elapsedMs = before + stepMs;
    // Portion of this step that lies inside the live window, so contact
    // dwell never counts telegraph time or over-counts the boundary frame.
    const liveStart = this.telegraphMs;
    const liveEnd = this.telegraphMs + this.durationMs;
    const overlapStart = before > liveStart ? before : liveStart;
    const overlapEnd = this.elapsedMs < liveEnd ? this.elapsedMs : liveEnd;
    this.lastLiveStepMs =
      overlapEnd > overlapStart ? overlapEnd - overlapStart : 0;
    this.contactCounted = false;
    this.timing.step(stepSeconds, 0, 0);
  }

  /**
   * Tracks the optional live source point while keeping the destination
   * endpoint fixed, so the drawn beam, the lethal corridor and the escape
   * geometry stay one segment (allocation-free).
   */
  private syncSource(): void {
    const source = this.source;
    if (source === undefined) return;
    const sx = source.x;
    const sy = source.y;
    if (!Number.isFinite(sx) || !Number.isFinite(sy)) return;
    if (sx === this.originXValue && sy === this.originYValue) return;
    this.originXValue = sx;
    this.originYValue = sy;
    const dx = this.endX - sx;
    const dy = this.endY - sy;
    this.lengthValue = Math.hypot(dx, dy);
    this.angleValue = Math.atan2(dy, dx);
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
    if (distanceSq > radius * radius) {
      // Contact broke: the dwell must be earned again from zero.
      this.contactMsValue = 0;
      return false;
    }
    // One contact sample per frame (the step's live portion); a repeated call
    // within the same frame never double-counts.
    if (!this.contactCounted) {
      this.contactMsValue += this.lastLiveStepMs;
      this.contactCounted = true;
    }
    if (this.contactMsValue < BEAM_CONTACT_DAMAGE_MS) return false;
    this.hitConsumed = true;
    return true;
  }
}

/**
 * Creates a telegraphed enemy-beam hazard for `spec`. The telegraph is
 * clamped up to {@link MIN_BULLET_TELEGRAPH_MS} through the shared beam
 * behaviour; the beam is inert until it is live, needs
 * {@link BEAM_CONTACT_DAMAGE_MS} of continuous contact before damage lands,
 * and consumes at most one hit per activation.
 */
export function createEnemyBeamHazard(
  spec: EnemyBeamHazardSpec,
): EnemyBeamHazardHandle {
  return new EnemyBeamHazardHandleImpl(spec);
}
