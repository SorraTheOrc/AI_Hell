/**
 * Diver enemy entity (GDD §4.2 — E2 Diver).
 *
 * Renders as a medium, dart-shaped neon-yellow entity. Periodically breaks
 * from formation and dives toward the player position along a parabolic
 * arc (diagonal — x and y follow the full quadratic bezier from the
 * formation slot to the player's position at dive start), pauses at the
 * attack end, then re-forms. There is **no return glide**: when the pause
 * elapses the Diver latches a re-anchor request through the shared
 * `consumeFormationReanchor()` seam, and the owning scene re-bases the whole
 * unit's origin so the Diver's slot coincides with its attack-end position
 * while every other unit shifts by the same delta (GDD §4.1 — E2).
 *
 * During the pause the diver smoothly rotates its container
 * to visually face the player (nose points toward the target). The dart
 * sprite is drawn with its nose pointing "up" (negative y) so that the
 * container rotation aligns the nose toward the player.
 *
 * 1 HP — destroyed by a single bullet, plays an explosion animation, and
 * is removed. Divers never collide with each other (GDD §2.6).
 *
 * At Level 4+ (simulated by shoot mode) the Diver fires short-burst spread
 * shots — 3–5 projectiles at slight angles — during its dive trajectory.
 */

import Phaser from 'phaser';

import { createBullet } from './bulletUtils';
import { resolveEnemyBulletVisual } from '../utils/bulletVisuals';
import { spawnEnemyMuzzleFlash } from '../vfx/enemyMuzzleFlash';
import { BaseEnemy, BaseEnemyConfig } from './BaseEnemy';
import type {
  BulletMovementHandle,
  BulletMovementSpec,
} from '../scenes/core/bulletMovement';
import { GAME_HEIGHT } from '../core/constants';
import {
  playDiverDestructionSound,
  playDiverDiveStartSound,
  playDiveSound,
  stopDiveSound,
  playDiverFireSound,
} from '../audio/effects';
import {
  FormationOffset,
  type FormationReanchorRequest,
} from '../utils/formations';
import { type ExplosionHandle } from '../vfx/explosionParticles';
import {
  computeDiveArcLength as computeDiveArcLengthPure,
  computeDivePoint as computeDivePointPure,
  computeFacingRotation as computeFacingRotationPure,
  diveDurationForPath as diveDurationForPathPure,
  DIVER_DIVE_SPEED,
  DIVER_PAUSE_DURATION_MS,
  DiverState,
  type DiverStateMachineState,
} from '../scenes/core/diverStateMachine';
import type { MovementState } from '../scenes/core/movementComponent';

export type { FormationOffset } from '../utils/formations';

export { buildDiverFormationOffsets } from '../utils/formations';

// The formation/dive/pause tuning and enum live in the movement component
// module (their single source of truth); re-exported here so the entity's
// public API is unchanged (AH-0MXCF2Q1F0054NCU).
export {
  DIVER_DIVE_APEX_FRACTION,
  DIVER_DIVE_SPEED,
  DIVER_HOLD_FORMATION_SECONDS,
  DIVER_PAUSE_DURATION_MS as DIVER_PAUSE_DURATION,
  DiverState,
  MIN_DIVE_DURATION,
} from '../scenes/core/diverStateMachine';

// ── Visual / behaviour tuning (per GDD §4.1 + §4.2) ─────────────────

/** Yellow body colour per GDD §4.1 art direction. */
export const DIVER_COLOR = 0xffff00;

/** Half-size of the diver — medium between Scout (16) and Tank (28). */
export const DIVER_SIZE = 18;

/** Spread-shot bullet colour (light yellow, distinct from the yellow body). */
export const DIVER_BULLET_COLOR = 0xffee88;

/** Bullet radius in px. */
export const DIVER_BULLET_SIZE = 3;

/** Bullet speed in px/s. */
export const DIVER_BULLET_SPEED = 110;

/** Number of projectiles in a spread burst (3–5 range). */
export const DIVER_BURST_COUNT = 4;

/** Angle spread between the outermost projectiles in a burst (radians). */
export const DIVER_BURST_SPREAD_ANGLE = Math.PI / 6; // 30° total spread

/** Milliseconds between spread bursts — faster than Tank. */
export const DIVER_FIRE_INTERVAL = 1000;

/** Formation drift speed — slightly faster than Tank. */
export const DIVER_FORMATION_DRIFT_SPEED = 30;


export interface DiverConfig {
  x: number;
  y: number;
  /** Offset within the formation. */
  formationOffset: FormationOffset;
  size?: number;
  color?: number;
  bulletColor?: number;
  bulletSize?: number;
  bulletSpeed?: number;
  /** Bullet lifetime in seconds (wrap + expiry; AH-0MU960UTE001PTV0). */
  bulletLifetime?: number;
  /** Bullet movement pattern (AH-0MXC4421N000KJ76); absent → straight `constant`. */
  bulletMovement?: BulletMovementSpec;
  fireInterval?: number;
  burstCount?: number;
  /** Custom pause duration in ms at the bottom of the dive arc. Defaults to 500 ms. */
  pauseDuration?: number;
  /**
   * Chance (fraction `0.0`–`1.0`) that this diver fires when the interval
   * elapses (per shot cycle). Defaults to `1.0` (current behaviour). The
   * gate sits at the interval check so a failed roll does not corrupt
   * dive state.
   */
  shotProbability?: number;
  /**
   * Hit points before the enemy is destroyed (data-driven;
   * AH-0MUI820PM0038HS2). Defaults to `1` (single-hit).
   */
  /**
   * Fixed dive speed (px/s) for the dive arc (AH-0MW0TY1AY003TDFC AC3).
   * Absent resolves to the `DIVER_DIVE_SPEED` (320 px/s) code default, so a
   * blank CSV cell or an omitted gym slider degrades to the same tuned value
   * the game ships with.
   */
  diveSpeed?: number;
  /**
   * Remaining enemy force-field hits at spawn (epic AH-0MVJ8W4GE007OMNT
   * AC2; resolved once by `enemyForceFieldHits`). Defaults to `0`
   * (unshielded), so an entity built without a field behaves exactly as
   * today.
   */
  forceFieldHits?: number;
  health?: number;
  /** Injectable random source for the per-cycle shot roll (defaults to `Math.random`). */
  /**
   * Whether this enemy is aware of the playfield seam (AH-0MV9G3DZ9003P7P8).
   * Absent resolves to `true` (seam-awareness is the default); the classic
   * arcade exclusions (`march`, `centipede`) carry an explicit `false` via
   * the shared factory thread.
   */
  wrapAware?: boolean;
  rng?: () => number;
  /**
   * Explicit movement component id (AH-0MXCF2Q1F0054NCU). Defaults to the
   * Diver's mapped `diver-state-machine` component; any registered component
   * id may be attached instead.
   */
  movementId?: string;
}

/**
 * A bullet fired by a diver in a spread burst. Renders as a sharp shard
 * (the Diver's spread-burst projectile identity — AH-0MV822D2U000LRFV) and
 * travels purely from physics (no collision with anything), wrapping across
 * the screen edges until its lifetime elapses.
 */
export interface DiverBullet {
  /** The bullet's view: a sprite of its shape's cached texture. */
  readonly graphics: Phaser.GameObjects.Image;
  readonly color: number;
  /**
   * Per-frame redraw hook (the shard's sweeping spine glint) consumed by the
   * shared enemy-bullet lifecycle, so the shimmer breathes identically in the
   * game and every gym (AH-0MV822D2U000LRFV). Present on the identity shard,
   * absent for legacy bullets created without a shape.
   */
  redraw?: (elapsed: number) => void;
  vx: number;
  vy: number;
  /** Bullet lifetime in seconds (AH-0MU960UTE001PTV0). */
  lifetime: number;
  /** Elapsed time since creation (seconds). */
  elapsed: number;
  /** Seeded movement component driving the shard's path (AH-0MXC4421N000KJ76). */
  movement?: BulletMovementHandle;
}

/**
 * Diver (GDD §4.1 E2): breaks formation and dives along a quadratic-bezier
 * parabolic arc toward the player's position snapshotted at dive start, then
 * pauses at the attack end and re-anchors the Diver group.
 *
 * Movement is resolved by the registered `diver-state-machine` component
 * (`scenes/core/diverStateMachine`, AH-0MXCF2Q1F0054NCU): the base
 * `applyFormationPosition` seam steps it, and this entity's
 * `prepareMovementState`/`afterMovement` hooks supply the live formation/aim
 * inputs and run the non-movement side effects (dive audio and the re-anchor
 * latch) on the component's state transitions.
 *
 * Dive timing is **fixed-speed and distance-proportional**
 * (AH-0MW0TY1AY003TDFC): at dive start the component measures the bezier
 * **arc length** (`computeDiveArcLength`, 32 numerically sampled chords —
 * counted rather than the straight start→target distance so the apex
 * excursion is not undercounted) and sets
 * `_diveDuration = max(pathLength / diveSpeed, MIN_DIVE_DURATION)`
 * (`diveDurationForPath`). `diveSpeed` is data-driven (the CSV `diveSpeed`
 * column, **320 px/s** code default), so the arc is traversed at a constant
 * along-path speed: a close dive completes faster than a full-height one
 * instead of creeping. The `MIN_DIVE_DURATION` floor (0.15 s) keeps a dive
 * started on top of the player from teleporting in a single frame. The arc
 * shape and the FORMATION → DIVING → PAUSING → FORMATION lifecycle are
 * unchanged.
 */
export class Diver extends BaseEnemy {
  // ── Diver-specific fields ────────────────────────────────────────

  private readonly target: Phaser.Math.Vector2;
  /**
   * Mirror of the movement component's `_state`, kept on the entity so
   * `behaviourState`, the audio transitions and destroy-time teardown read a
   * plain field. The component state remains the source of truth.
   */
  private _state = DiverState.FORMATION;
  /**
   * Latched when the pause elapses: the owning scene consumes this to re-base
   * the whole unit so this Diver's slot coincides with its attack end. While
   * un-consumed the Diver holds itself at the attack-end position.
   */
  private _pendingReanchor: FormationReanchorRequest | null = null;
  /**
   * Tracks whether a sustained dive sound is active (for no-leak on destroy).
   */
  private _diveSoundActive = false;
  /**
   * Mirror of the component's formation-hold timer (seconds). Kept on the
   * entity and written back into the state each tick so scene-side code can
   * force an immediate dive (the gym↔game live-aim equivalence guard sets
   * this field directly), exactly as it could before the component seam.
   */
  private _holdTimer = 0;
  /**
   * Mirror of the component's snapshotted dive target. Kept as entity fields
   * because the gym↔game live-aim equivalence guard
   * (`CombatScene.equivalence.test.ts`) reads them directly to prove both
   * scenes snapshot the same player position.
   */
  private _diveTargetX = 0;
  private _diveTargetY = 0;
  /** Pause duration in seconds (configured or default). */
  private readonly _pauseDuration: number;
  /**
   * Resolved dive speed (px/s): the configured `diveSpeed`, or the
   * `DIVER_DIVE_SPEED` (320 px/s) code default when omitted.
   */
  private readonly _diveSpeed: number;
  private readonly _burstCount: number;

  // ── Construction ─────────────────────────────────────────────────

  constructor(scene: Phaser.Scene, config: DiverConfig) {
    const pauseDurationSeconds =
      (config.pauseDuration ?? DIVER_PAUSE_DURATION_MS) / 1000;
    // Fixed dive speed (AH-0MW0TY1AY003TDFC AC3): apply the 320 px/s code
    // default when the config omits it, so an absent CSV cell / gym slider
    // degrades to the shipped tuning.
    const diveSpeed = config.diveSpeed ?? DIVER_DIVE_SPEED;
    const baseConfig: BaseEnemyConfig = {
      formationOffset: config.formationOffset,
      size: config.size ?? DIVER_SIZE,
      color: config.color ?? DIVER_COLOR,
      bulletColor: config.bulletColor ?? DIVER_BULLET_COLOR,
      bulletSize: config.bulletSize ?? DIVER_BULLET_SIZE,
      bulletSpeed: config.bulletSpeed ?? DIVER_BULLET_SPEED,
      bulletLifetime: config.bulletLifetime,
      bulletMovement: config.bulletMovement,
      fireInterval: config.fireInterval ?? DIVER_FIRE_INTERVAL,
      shotProbability: config.shotProbability,
      health: config.health,
      forceFieldHits: config.forceFieldHits,
      wrapAware: config.wrapAware,
      rng: config.rng,
    };
    super(scene, config.x, config.y, baseConfig, {
      archetype: 'diver',
      id: config.movementId,
      // The dive state machine needs this entity's formation slot, tuning and
      // spawn position to seed the same lifecycle it always had. Passing them
      // as the pre-seed context keeps the ship's rng draw count unchanged.
      seed: {
        _formationOffset: { ...config.formationOffset },
        _pauseDuration: pauseDurationSeconds,
        _diveSpeed: diveSpeed,
        _playfieldHeight: GAME_HEIGHT,
        x: config.x,
        y: config.y,
      },
    });

    this._burstCount = config.burstCount ?? DIVER_BURST_COUNT;
    this._pauseDuration = pauseDurationSeconds;
    this._diveSpeed = diveSpeed;
    this.target = new Phaser.Math.Vector2(
      scene.scale.width / 2,
      scene.scale.height - 40,
    );

    // Draw the unique shape and add shared graphics in canonical order.
    this._drawBody();
    this.addSharedGraphics();
  }

  /** VFX pattern name for Diver explosions. */
  /** Archetype key (`'diver'`), matching the scene's enemy key. */
  override get archetype(): string {
    return 'diver';
  }

  protected getExplosionPatternName(): string {
    return 'diver';
  }

  // ── Drawing ──────────────────────────────────────────────────────

  protected _drawBody(): void {
    this.bodyGraphics.clear();
    // Style must be set AFTER clear(): Graphics is command-buffered and
    // clear() wipes any styles queued before it (it only re-applies the
    // default white 1px stroke). The original code called lineStyle()
    // before clear(), so the dart was stroked with the default style
    // and rendered invisible in a real browser (headless tests cannot
    // see pixels, so the suite stayed green).
    this.bodyGraphics.lineStyle(2, this._color, 1);
    const half = this._size / 2;

    // Dart shape — elongated chevron pointing "up" (nose at negative y in
    // local space). Positive container rotation then aligns the nose toward
    // the target (desired = atan2(dx, -dy)).
    this.bodyGraphics.beginPath();
    this.bodyGraphics.moveTo(0, -half);            // nose tip (up)
    this.bodyGraphics.lineTo(half * 0.5, half);  // bottom-right wing
    this.bodyGraphics.lineTo(0, half * 0.3);     // notch
    this.bodyGraphics.lineTo(-half * 0.5, half); // bottom-left wing
    this.bodyGraphics.closePath();
    this.bodyGraphics.strokePath();
  }

  /** Live particle-explosion handles (copy — for tests/SHUTDOWN checks). */
  getExplosionHandles(): ExplosionHandle[] {
    return this.explosionHandles.slice();
  }

  // ── Public state ─────────────────────────────────────────────────

  get effectiveSize(): number { return this._size; }
  get effectiveColor(): number { return this._color; }
  get effectiveBurstCount(): number { return this._burstCount; }

  /**
   * The resolved dive speed (px/s) used for the dive arc — the configured
   * `diveSpeed` or the `DIVER_DIVE_SPEED` (320 px/s) code default
   * (AH-0MW0TY1AY003TDFC AC3).
   */
  get diveSpeed(): number {
    return this._diveSpeed;
  }

  get shootEnabled(): boolean {
    return this._shootEnabled;
  }

  set shootEnabled(value: boolean) {
    this._shootEnabled = value;
    if (!value) this._lastFireTime = 0;
  }

  /** Current behaviour state (formation, diving or pausing). */
  get behaviourState(): DiverState {
    return this._state;
  }

  /**
   * Optional entity seam (shared by `FormationSceneEntity` / `EnemyEntity`):
   * the owning scene calls this each frame and, when it returns a request,
   * re-bases the whole unit's origin so this Diver's formation slot coincides
   * with its attack-end position (every other unit shifts by the same delta).
   * Returns and clears the pending request, so it fires exactly once. A
   * destroyed Diver never returns a request.
   */
  consumeFormationReanchor(): FormationReanchorRequest | null {
    if (!this.alive) {
      this._pendingReanchor = null;
      return null;
    }
    const request = this._pendingReanchor;
    this._pendingReanchor = null;
    return request;
  }

  /** The position aimed at when diving (defaults to the bottom-centre stand-in). */
  get aimTarget(): Phaser.Math.Vector2 {
    return this.target.clone();
  }

  /**
   * The player position snapshotted at the current dive's start (read-only).
   * An in-flight dive keeps this target even if the aim moves.
   */
  get diveTarget(): { x: number; y: number } {
    return { x: this._diveTargetX, y: this._diveTargetY };
  }

  /**
   * Computes the container rotation that points the diver's nose (local
   * -y / up) toward the target position. Exposed for tests and
   * observability. 0 = up, PI/2 = right, PI = down.
   */
  static computeFacingRotation(
    fromX: number,
    fromY: number,
    toX: number,
    toY: number,
  ): number {
    return computeFacingRotationPure(fromX, fromY, toX, toY);
  }

  /**
   * Live aim tracking: retargets the dive to the player's current position.
   * The dive snapshots this position at dive start, so aim changes mid-dive
   * do not alter an in-flight dive.
   */
  setAimTarget(x: number, y: number): void {
    this.target.set(x, y);
  }

  /** Speed at which this diver's formation drifts (px/s). */
  get driftSpeed(): number {
    return DIVER_FORMATION_DRIFT_SPEED;
  }

  // ── Optional destruction-audio seam ──────────────────────────────

  /**
   * Plays the Diver-specific destruction sound.
   *
   * Implements the optional `playDestructionAudio?()` seam on
   * `FormationSceneEntity`. The base `GymFormationScene` prefers this
   * over the shared `playDestructionSound()`, so the diver's destruction
   * sound plays exactly once per destruction (no double-play).
   *
   * `playExplosion()` intentionally does NOT call any audio — the base
   * scene owns destruction audio timing (design doc §7).
   */
  playDestructionAudio(): void {
    playDiverDestructionSound();
  }

  // ── Behaviour ────────────────────────────────────────────────────

  /**
   * Hides the body and silences any sustained dive sound (prevents
   * oscillator leak on destruction).
   */
  protected hideBody(): void {
    super.hideBody();
    if (this._diveSoundActive) {
      stopDiveSound();
      this._diveSoundActive = false;
    }
  }

  /**
   * Fires a spread burst if shoot mode is on, alive, and interval elapsed.
   * Returns the bullets spawned (0 if no shot fired).
   * The burst fires downward toward the default player position.
   */
  tryFireSpreadBurst(now: number): DiverBullet[] {
    if (!this._shootEnabled || !this._alive) return [];
    if (now - this._lastFireTime < this._fireInterval) return [];
    // Per-cycle probability gate at the interval check: consume the cycle
    // first so a failed roll produces no burst and leaves dive state
    // untouched (the Diver fires via tryFireSpreadBurst alongside its dive
    // cycle, so the gate must not sit inside the dive handlers).
    this._lastFireTime = now;
    if (!(this._rng() < this._shotProbability)) return [];

    const bullets: DiverBullet[] = [];
    // Play the fire sound exactly once per spread burst (not per
    // projectile — the 3-5 bullet volley shares a single sound).
    playDiverFireSound();

    // The shared Diver projectile identity (AH-0MV822D2U000LRFV): every
    // shard is a sharp splinter/arrowhead echoing this enemy's dart body and
    // diving arc — drawn through the shared bullet-shape seam with a neon
    // rim, a short fading trail and a sweeping time-driven spine glint.
    // Because EVERY scene fires this same `tryFireSpreadBurst` through the
    // shared `fireForEnemy` seam, the shard's shape, glint, trail and launch
    // pop are identical in the game and every gym (gym↔game parity by
    // construction). Firing logic, speed, interval, spread pattern and
    // burst count are unchanged — this is visuals/feel only.
    const visual = resolveEnemyBulletVisual('diver');

    // One shared launch pop at the Diver's body for the whole burst: the
    // volley is a single fire event (one cue per burst), so it gets one
    // pale-yellow fire VFX rather than N stacked pops. Spawned through the
    // shared `src/vfx/enemyMuzzleFlash` helper (cheap Graphics primitive,
    // self-cleaning tween). The volley flies generally downward, so the
    // pop's aim spike points down (heading π/2) like the central shard.
    if (visual.muzzle) {
      spawnEnemyMuzzleFlash(this.scene, this.x, this.y, Math.PI / 2, visual.muzzle);
    }

    // Aim direction: straight down (toward bottom-centre / player).
    const baseAngle = 0; // straight down in screen coords (y increases downward)

    for (let i = 0; i < this._burstCount; i++) {
      // Distribute projectiles evenly across the spread angle.
      const t = (i / (this._burstCount - 1 || 1)) * 2 - 1; // -1 to +1
      const angle = baseAngle + t * (DIVER_BURST_SPREAD_ANGLE / 2);

      const vx = Math.sin(angle) * this._bulletSpeed;
      const vy = Math.cos(angle) * this._bulletSpeed;
      // Each shard flies nose-first along its own spread heading (the
      // shared seam rotates the Graphics to `angle`).
      const heading = Math.atan2(vy, vx);

      const { graphics, color, redraw } = createBullet({
        scene: this.scene,
        color: this._bulletColor,
        size: this._bulletSize,
        x: this.x,
        y: this.y,
        shape: visual.shape,
        length: visual.length,
        rimColor: visual.rimColor,
        thickness: visual.thickness,
        alpha: visual.alpha,
        tail: visual.tail,
        angle: heading,
      });

      const movement = this.createBulletMovementHandle(vx, vy, visual);
      bullets.push({
        graphics,
        color,
        redraw,
        vx,
        vy,
        lifetime: this._bulletLifetime,
        elapsed: 0,
        ...(movement === undefined ? {} : { movement }),
      });
    }
    return bullets;
  }

  /**
   * Returns the formation-relative target position for this diver.
   */
  getFormationPosition(
    baseX: number,
    baseY: number,
    spacingX: number,
    spacingY: number,
  ): Phaser.Math.Vector2 {
    const base = this.computeFormationPosition(baseX, baseY, spacingX, spacingY);
    return new Phaser.Math.Vector2(base.x, base.y);
  }

  /**
   * Computes the parabolic dive trajectory point at a given progress (0–1).
   * The curve starts at (startX, startY), peaks at (apexX, apexY), and
   * ends at (targetX, targetY). Delegates to the movement component module
   * so the entity and the component share one arc definition.
   */
  static computeDivePoint(
    startX: number,
    startY: number,
    apexX: number,
    apexY: number,
    targetX: number,
    targetY: number,
    progress: number,
  ): Phaser.Math.Vector2 {
    const point = computeDivePointPure(
      startX, startY, apexX, apexY, targetX, targetY, progress,
    );
    return new Phaser.Math.Vector2(point.x, point.y);
  }

  /**
   * Approximates the arc length (px) of the dive's quadratic-bezier path by
   * numerically sampling it at 32 equal-parameter steps and summing the
   * chord lengths — the apex excursion is counted rather than under-counted
   * by a straight start→target distance. Delegates to the component module.
   */
  static computeDiveArcLength(
    startX: number,
    startY: number,
    apexX: number,
    apexY: number,
    targetX: number,
    targetY: number,
  ): number {
    return computeDiveArcLengthPure(
      startX, startY, apexX, apexY, targetX, targetY,
    );
  }

  /**
   * Per-dive duration (s) for a path of the given arc length at a fixed
   * speed: `max(pathLength / diveSpeed, MIN_DIVE_DURATION)`. The floor
   * guarantees a diver overlapping the player never teleports in a single
   * frame. Delegates to the component module.
   */
  static diveDurationForPath(pathLength: number, diveSpeed: number): number {
    return diveDurationForPathPure(pathLength, diveSpeed);
  }

  // ── Movement seam hooks ──────────────────────────────────────────

  /**
   * Writes this frame's live inputs into the dive state machine: the formation
   * base and spacing, the live aim target, the entity's static tuning and its
   * externally-mutated rotation (tests and teardown may reset it between
   * ticks). The component's `step(state, dt)` carries no arguments, so these
   * values travel through the shared state object.
   */
  protected override prepareMovementState(
    state: MovementState,
    baseX: number,
    baseY: number,
    spacingX: number,
    spacingY: number,
  ): void {
    state['_baseX'] = baseX;
    state['_baseY'] = baseY;
    state['_spacingX'] = spacingX;
    state['_spacingY'] = spacingY;
    state['_targetX'] = this.target.x;
    state['_targetY'] = this.target.y;
    state['_formationOffset'] = { ...this.formationOffset };
    state['_pauseDuration'] = this._pauseDuration;
    state['_diveSpeed'] = this._diveSpeed;
    state['_playfieldHeight'] = GAME_HEIGHT;
    state['rotation'] = this.rotation;
    state['_holdTimer'] = this._holdTimer;
  }

  /**
   * The dive component returns absolute world coordinates (its arc runs from
   * an absolute formation slot to an absolute dive target), so the offset is
   * applied to the origin.
   */
  protected override movementOrigin(): { x: number; y: number } {
    return { x: 0, y: 0 };
  }

  /**
   * Runs the dive lifecycle's non-movement side effects after the component
   * has advanced: the FORMATION→DIVING audio pair, the DIVING→PAUSING sound
   * stop, the attack-end re-anchor latch and the component-owned facing
   * rotation. This is exactly the logic the old state-machine handlers ran,
   * driven now by the component's state transitions.
   */
  protected override afterMovement(): void {
    const state = this.movementState as Partial<DiverStateMachineState> | null;
    // Only the dive component carries the diver lifecycle fields; a runtime
    // swap to a different movement component leaves them absent.
    if (!state || typeof state._state !== 'string') return;
    const diverState = state as DiverStateMachineState;

    const previous = this._state;
    const next = diverState._state;
    this._state = next;
    // The component owns the smoothed nose-toward-player rotation, the dive
    // target snapshot and the hold timer; mirror them onto the entity.
    this.rotation = diverState.rotation;
    this._diveTargetX = diverState._diveTargetX;
    this._diveTargetY = diverState._diveTargetY;
    this._holdTimer = diverState._holdTimer;

    if (previous === DiverState.FORMATION && next === DiverState.DIVING) {
      // Dive-start cue exactly once at the transition, then the sustained
      // dive sound for the full dive duration.
      playDiverDiveStartSound();
      playDiveSound();
      this._diveSoundActive = true;
    } else if (previous === DiverState.DIVING && next === DiverState.PAUSING) {
      // Stop the sustained dive sound when the dive ends.
      stopDiveSound();
      this._diveSoundActive = false;
    }

    const request = diverState.pendingReanchor;
    if (request) {
      // Latch the scene-facing request once; the component state is cleared
      // so the request cannot fire twice.
      this._pendingReanchor = {
        offset: { ...request.offset },
        x: request.x,
        y: request.y,
      };
      diverState.pendingReanchor = null;
    }
  }

  destroy(fromScene?: boolean): void {
    // Silence any sustained dive sound to prevent oscillator leak on
    // scene teardown / stop→restart (AH-0MTPLHLZ3006MOC4 precedent).
    if (this._diveSoundActive) {
      stopDiveSound();
      this._diveSoundActive = false;
    }
    super.destroy(fromScene);
  }
}
