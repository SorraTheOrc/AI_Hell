/**
 * Scout enemy entity (GDD §4.1 — E1 Scout).
 *
 * Renders as a small, angular neon-green chevron. Flies in a V-formation
 * with other scouts (formation geometry is defined by the offset passed
 * from the scene). At Level 4+ (simulated by shoot mode) it fires aimed
 * shots toward a target position.
 *
 * 1 HP — destroyed by a single bullet, plays an explosion animation, and
 * is removed. Scouts never collide with each other (GDD §2.6): the scene
 * does not install any collision between scouts.
 *
 * Audio (GDD §7.3): each aimed shot is telegraphed by a ≥ 500 ms advance
 * cue (two-phase tell); the cue flows directly into the sharp Scout fire
 * sound with no dead gap — both are scheduled at tell start, with the
 * fire sound landing exactly at the cue's end (Tank-style no-gap
 * treatment). Destruction audio is owned by the base scene
 * (`playDestructionSound()`), not by this entity (no double-play).
 * Both helpers live in `src/audio/effects.ts` and degrade to safe no-ops
 * without an AudioContext.
 */

import Phaser from 'phaser';

import { createBullet } from './bulletUtils';
import { BaseEnemy, BaseEnemyConfig } from './BaseEnemy';
import { GAME_HEIGHT, GAME_WIDTH } from '../core/constants';
import { aimVectorToTarget, type WrapWorld } from '../scenes/core/enemyTargeting';
import { FormationOffset } from '../utils/formations';
import { resolveEnemyBulletVisual } from '../utils/bulletVisuals';
import type { EnemyBulletArchetype } from '../utils/bulletVisuals';
import { spawnEnemyMuzzleFlash } from '../vfx/enemyMuzzleFlash';
import { playScoutAdvanceCue, playScoutFireSound } from '../audio/effects';
import { type ExplosionHandle } from '../vfx/explosionParticles';
import type { MovementPathSpec } from '../scenes/core/movementPaths';
import type {
  BulletMovementHandle,
  BulletMovementSpec,
} from '../scenes/core/bulletMovement';

export type { FormationOffset } from '../utils/formations';

export { buildVFormationOffsets } from '../utils/formations';

// ── Visual / behaviour tuning (per GDD §4.1) ────────────────────────

/** Neon-green body colour per GDD §4.1 art direction. */
export const SCOUT_COLOR = 0x00ff00;

/** Half-size of the scout (the chevron spans SCOUT_SIZE px). */
export const SCOUT_SIZE = 16;

/** Aimed-bullet colour (red, distinct from the green body). */
export const SCOUT_BULLET_COLOR = 0xff4444;

/** Bullet radius in px. */
export const SCOUT_BULLET_SIZE = 3;

/** Bullet speed in px/s. */
export const SCOUT_BULLET_SPEED = 100;

/** Milliseconds a scout waits between aimed shots. */
export const SCOUT_FIRE_INTERVAL = 1200;

// ── Shared movement path (AH-0MXCE2E58004JS1U) ──────────────────────
//
// The Scout flies on the shared movement-path seam
// (`src/scenes/core/movementPaths.ts`, AH-0MXCE29Y80029ADH) instead of its
// old local 2 px `scout-wiggle` component: a subtle lateral `weave` with an
// occasional Galaxian-style `swoop` sortie that leaves the slot and eases
// back to it. The path is attached through `config.movementPath`, so the
// game (`PlayScene`) and every gym position the Scout through the one
// `advanceMovementPath` call and run identical code.

/**
 * Subtle lateral weave amplitude (px). The deep sine travel is the shared
 * `weave` step, not an archetype-local wiggle: noticeably wider than the
 * old ±2 px wiggle, while staying well inside one formation column so the
 * V-formation still reads as a V.
 */
export const SCOUT_WEAVE_AMPLITUDE_X_PX = 8;

/** Weave angular frequency (rad/s); a gentle drift like the old wiggle rate. */
export const SCOUT_WEAVE_FREQUENCY_RAD_PER_SECOND = 2.0;

/**
 * The Scout's default shared movement-path spec: the subtle `weave` plus a
 * periodic `swoop` sortie (default 0.9 s arc, 4–8 s seeded gap, 60 px / 24 px
 * peaks — wide enough to read as a break-away, returning exactly to the
 * slot). Seeded once per entity from the entity's own `rng`.
 */
export const SCOUT_MOVEMENT_PATH: readonly MovementPathSpec[] = Object.freeze([
  {
    id: 'weave',
    params: {
      amplitudeX: SCOUT_WEAVE_AMPLITUDE_X_PX,
      frequency: SCOUT_WEAVE_FREQUENCY_RAD_PER_SECOND,
    },
  },
  { id: 'swoop' },
]);

/**
 * The playfield wrap model consumed by the shared aim maths — the same
 * period enemy bullets wrap on (`GAME_WIDTH` × `GAME_HEIGHT`).
 */
const PLAYFIELD: WrapWorld = { width: GAME_WIDTH, height: GAME_HEIGHT };

/**
 * Advance audio cue duration (ms) — the per-entity tell before each
 * aimed shot. At least 500 ms lead time per GDD §7.3 and at most the
 * fire interval so cues never overlap shots. Mirrors the Phaser tell
 * (PHASER_ADVANCE_CUE_DURATION = 600) and the Scout analog in
 * src/audio/effects.ts (`SCOUT_ADVANCE_CUE_DURATION = 0.6` s, used by
 * `playScoutAdvanceCue()` and to schedule the fire sound at the cue's
 * end — keep both at 600 ms / 0.6 s).
 */
export const SCOUT_ADVANCE_CUE_DURATION = 600;

export interface ScoutConfig {
  x: number;
  y: number;
  /** Offset within the V-formation; the scene computes absolute position. */
  formationOffset: FormationOffset;
  /** Optional config-driven overrides; when absent the hard-coded defaults are used (no regression). */
  size?: number;
  color?: number;
  bulletColor?: number;
  bulletSize?: number;
  bulletSpeed?: number;
  /** Bullet lifetime in seconds (wrap + expiry; AH-0MU960UTE001PTV0). */
  bulletLifetime?: number;
  /**
   * Bullet movement pattern (AH-0MXC4421N000KJ76): any registered shared
   * bullet movement component (`constant`, `weave`, `sine`, …). Absent → the
   * bullet identity's default (straight `constant` for the Scout family).
   */
  bulletMovement?: BulletMovementSpec;
  fireInterval?: number;
  /**
   * Chance (fraction `0.0`–`1.0`) that this scout fires when the interval
   * elapses (per shot cycle). Defaults to `1.0` (current behaviour). A
   * failed roll consumes the cycle — no tell cue, no shot.
   */
  shotProbability?: number;
  /**
   * Hit points before the enemy is destroyed (data-driven;
   * AH-0MUI820PM0038HS2). Defaults to `1` (single-hit).
   */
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
   * Explicit movement component id (AH-0MXCF2Q1F0054NCU). The Scout has no
   * default component any more — its motion is the shared movement path
   * (`movementPath`, weave + swoop, AH-0MXCE2E58004JS1U) — so this attaches
   * any registered component id (e.g. `scout-wiggle`) when set.
   */
  movementId?: string;
  /**
   * Shared movement-path layer (AH-0MXCE29Y80029ADH). Defaults to
   * {@link SCOUT_MOVEMENT_PATH} (weave + periodic swoop); pass an explicit
   * spec or `[]` to override (e.g. a zero-offset reference probe in tests).
   */
  movementPath?: MovementPathSpec | readonly MovementPathSpec[];
}

/**
 * A bullet fired by a scout. Drawn as a small alien pellet (shared
 * Scout/Invader projectile identity — AH-0MV822CQL005R4MM) and travelled
 * purely from physics (no collision with anything), wrapping across the
 * screen edges until its per-type lifetime elapses.
 */
export interface ScoutBullet {
  /** The bullet's view: a sprite of its shape's cached texture. */
  readonly graphics: Phaser.GameObjects.Image;
  readonly color: number;
  vx: number;
  vy: number;
  /** Bullet lifetime in seconds (AH-0MU960UTE001PTV0). */
  lifetime: number;
  /** Elapsed time since creation (seconds). */
  elapsed: number;
  /**
   * Per-frame redraw hook (the pellet's faint pulse) consumed by the shared
   * enemy-bullet lifecycle — present on the identity bullet, absent for
   * legacy bullets created without a shape (AH-0MV822CQL005R4MM).
   */
  redraw?: (elapsed: number) => void;
  /**
   * Seeded movement component driving this bullet's path
   * (AH-0MXC4421N000KJ76). Absent → the shared lifecycle uses the `constant`
   * component from `vx`/`vy` (the shipped straight line).
   */
  movement?: BulletMovementHandle;
}

export class Scout extends BaseEnemy {
  // ── Scout-specific fields ────────────────────────────────────────

  private _tellStartTime = 0;
  private _isTelling = false;
  /** Current aim target. */
  protected readonly target: Phaser.Math.Vector2;

  // ── Construction ─────────────────────────────────────────────────

  constructor(scene: Phaser.Scene, config: ScoutConfig) {
    // Extract shared config fields for the base class, applying the
    // Scout-specific defaults for any omitted field.
    const baseConfig: BaseEnemyConfig = {
      formationOffset: config.formationOffset,
      size: config.size ?? SCOUT_SIZE,
      color: config.color ?? SCOUT_COLOR,
      bulletColor: config.bulletColor ?? SCOUT_BULLET_COLOR,
      bulletSize: config.bulletSize ?? SCOUT_BULLET_SIZE,
      bulletSpeed: config.bulletSpeed ?? SCOUT_BULLET_SPEED,
      bulletLifetime: config.bulletLifetime,
      fireInterval: config.fireInterval ?? SCOUT_FIRE_INTERVAL,
      shotProbability: config.shotProbability,
      health: config.health,
      forceFieldHits: config.forceFieldHits,
      wrapAware: config.wrapAware,
      rng: config.rng,
      bulletMovement: config.bulletMovement,
      movementPath: config.movementPath ?? SCOUT_MOVEMENT_PATH,
    };
    // The Scout no longer registers a local movement component by default
    // (AH-0MXCE2E58004JS1U): its default motion is the shared weave + swoop
    // path above. An explicit `movementId` still attaches a registered
    // component (AH-0MXCF2Q1F0054NCU).
    super(
      scene,
      config.x,
      config.y,
      baseConfig,
      config.movementId ? { archetype: 'scout', id: config.movementId } : undefined,
    );

    this.target = new Phaser.Math.Vector2(
      scene.scale.width / 2,
      scene.scale.height - 40,
    );

    // Scout-specific initialisation — draw the unique shape and add the
    // shared graphics in the canonical render order (body then explosion).
    this._drawBody();
    this.addSharedGraphics();
  }

  /** Archetype key (`'scout'`), matching the scene's enemy key. */
  override get archetype(): string {
    return 'scout';
  }

  /**
   * The enemy bullet-identity archetype resolved by the shared aimed-shot
   * fire seam (`tryFireAimedBullet`) — `'scout'` for the Scout, overridden
   * by subclasses that share the aimed-shot path but need their own
   * projectile identity (e.g. the Raider, AH-0MV822EH800780GI). The
   * overridable seam keeps the game ↔ gym shared fire path single and
   * parity-safe while letting each archetype resolve its own look.
   */
  protected get bulletVisualArchetype(): EnemyBulletArchetype {
    return 'scout';
  }

  /** VFX pattern name for Scout explosions. */
  protected getExplosionPatternName(): string {
    return 'scout';
  }

  // ── Drawing ──────────────────────────────────────────────────────

  protected _drawBody(): void {
    this.bodyGraphics.clear();
    const half = this._size / 2;

    // Style must be set AFTER clear(): Graphics is command-buffered and
    // clear() wipes any styles queued before it (it only re-applies the
    // default white 1px stroke). The original code called lineStyle()
    // before clear(), so the chevron was stroked with the default style
    // and rendered invisible in a real browser (headless tests cannot
    // see pixels, so the suite stayed green).
    this.bodyGraphics.lineStyle(2, this._color, 1);

    // Angular chevron pointing down (inverted player-ship silhouette).
    this.bodyGraphics.beginPath();
    this.bodyGraphics.moveTo(0, half);
    this.bodyGraphics.lineTo(half, -half * 0.4);
    this.bodyGraphics.lineTo(0, -half * 0.2);
    this.bodyGraphics.lineTo(-half, -half * 0.4);
    this.bodyGraphics.closePath();
    this.bodyGraphics.strokePath();
  }

  /** Live particle-explosion handles (copy — for tests/SHUTDOWN checks). */
  getExplosionHandles(): ExplosionHandle[] {
    return this.explosionHandles.slice();
  }

  // ── Public state ─────────────────────────────────────────────────

  /** Effective config-driven size (for tests). */
  get effectiveSize(): number { return this._size; }
  /** Effective config-driven body colour. */
  get effectiveColor(): number { return this._color; }

  /** Whether this scout currently fires aimed shots. */
  get shootEnabled(): boolean {
    return this._shootEnabled;
  }

  /** Whether the scout is currently in its firing tell (advance cue) state. */
  get isTelling(): boolean {
    return this._isTelling;
  }

  /** Enable/disable aimed firing (simulates Level 4+ behaviour). */
  set shootEnabled(value: boolean) {
    this._shootEnabled = value;
    if (!value) {
      this._lastFireTime = 0;
      this._isTelling = false;
      this._tellStartTime = 0;
    }
  }

  // ── Aim target ──────────────────────────────────────────────────

  /** The position aimed at when firing. */
  get aimTarget(): Phaser.Math.Vector2 {
    return this.target.clone();
  }

  /**
   * Live aim tracking: retargets aimed shots to the player's current
   * position (replaces the fixed bottom-centre stand-in used as default).
   */
  setAimTarget(x: number, y: number): void {
    this.target.set(x, y);
  }

  // ── Behaviour ────────────────────────────────────────────────────

  /**
   * Fires an aimed shot toward the target if shoot mode is on, the scout
   * is alive, and the fire interval has elapsed. Returns the bullet on
   * success, null otherwise (no shot) — lets the scene stay unaware of
   * firing policy.
   *
   * Two-phase tell (mirrors the Phaser entity, GDD §7.3): once the fire
   * interval elapses the first call STARTS the tell — plays the ≥ 500 ms
   * advance audio cue and returns no bullet; a later call made after the
   * tell duration completes fires the shot and plays the Scout fire sound
   * exactly once. This telegraphes aimed shots so players can react.
   */
  tryFireAimedBullet(now: number): ScoutBullet | null {
    // Belt-and-braces null-scene guard (AH-0MTVYBELZ000EZ1Y): when a scene is
    // restarted the old display-list children have `scene === undefined`;
    // ticking them here would dereference undefined (crash).
    if (!this.scene) return null;
    if (!this._shootEnabled || !this._alive) return null;
    if (now - this._lastFireTime < this._fireInterval) return null;

    if (this._isTelling) {
      // Still inside the tell window — the shot has not been announced
      // for the full ≥ 500 ms lead yet; wait for the cue to complete.
      if (now - this._tellStartTime < SCOUT_ADVANCE_CUE_DURATION) return null;
      // Tell complete → fire this shot now.
      this._isTelling = false;
      this._tellStartTime = 0;
      this._lastFireTime = now;
    } else {
      // Interval elapsed, not telling — roll the shot probability at the
      // decision point BEFORE starting the tell. A failed roll consumes
      // the cycle and never plays an advance cue that would produce no
      // shot (constraint: tell/RNG interaction).
      if (!(this._rng() < this._shotProbability)) {
        this._lastFireTime = now;
        return null;
      }
      // Start the tell (advance cue).
      // Schedule cue + fire sound back-to-back: the fire sound is
      // scheduled at currentTime + SCOUT_ADVANCE_CUE_DURATION so it
      // lands exactly as the cue ends, flowing with no dead gap.
      this._isTelling = true;
      this._tellStartTime = now;
      playScoutAdvanceCue();
      playScoutFireSound();
      return null;
    }

    // Seam-aware aim (AH-0MVKXBTNJ003F1TC, parent AH-0MV9G3DZ9003P7P8): the
    // launch heading follows the shortest wrapped path when this archetype is
    // wrap-aware, so the shot leaves one edge and arrives from the opposite
    // edge exactly as the wrapping bullet does. A non-aware archetype
    // (`wrapAware: false`, e.g. march) returns the raw deltas untouched —
    // bit-identical to the pre-wrap direct aim. The maths lives once in the
    // shared `aimVectorToTarget` helper, so every archetype sharing this
    // fire seam (Scout, march, Raider) inherits it without a per-class copy.
    const { dx, dy, distance: dist, heading } = aimVectorToTarget(
      this,
      this.target,
      this.wrapAware,
      PLAYFIELD,
    );
    // The shared Scout/Invader projectile identity (AH-0MV822CQL005R4MM): a
    // small alien pellet with an enemy-tinted core and a faint pulse, plus
    // its green launch pop — resolved from the shared identity registry and
    // drawn through the shared bullet-shape seam. Because EVERY scene drives
    // this same `tryFireAimedBullet` through `fireForEnemy`, the pellet's
    // shape, pulse, trail and launch pop are identical in the game and every
    // gym (gym↔game parity by construction). Firing logic, speed, interval
    // and lifetime are unchanged — this is visuals/feel only.
    const visual = resolveEnemyBulletVisual(this.bulletVisualArchetype);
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
    // Fire VFX / launch cue: the shared enemy fire-time launch pop at the
    // scout's body, spawned through the shared `src/vfx/enemyMuzzleFlash`
    // helper from this shared fire seam (cheap Graphics primitive, self-
    // cleaning tween).
    if (visual.muzzle) {
      spawnEnemyMuzzleFlash(this.scene, this.x, this.y, heading, visual.muzzle);
    }

    const vx = (dx / dist) * this._bulletSpeed;
    const vy = (dy / dist) * this._bulletSpeed;
    // Bullet path component (AH-0MXC4421N000KJ76): seeded from this entity's
    // rng when the configured/identity pattern is a moving one; absent for
    // the shipped constant shots, so no rng draw and no path change.
    const movement = this.createBulletMovementHandle(vx, vy, visual);

    return {
      graphics,
      color,
      redraw,
      vx,
      vy,
      lifetime: this._bulletLifetime,
      elapsed: 0,
      ...(movement === undefined ? {} : { movement }),
    };
  }
}

