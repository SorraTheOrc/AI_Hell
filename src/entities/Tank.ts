/**
 * Tank enemy entity (GDD §4.1 — E3 Tank).
 *
 * Renders as a larger, hexagonal/blocky neon-orange shape. Flies the shared
 * `strafe` movement path (AH-0MXCE2EP9003COUD): it slowly descends a fixed
 * distance, slowly traverses sideways in a seeded direction, then holds that
 * offset for the rest of the wave — an R-Type-inspired descend-and-hold that
 * reads as deliberate and anchoring rather than a sideways slide. Acts as an
 * immovable obstacle / formation anchor.
 *
 * 1 HP — destroyed by a single bullet, plays an explosion animation, and
 * is removed. Tanks never collide with each other (GDD §2.6).
 *
 * At Level 4+ (simulated by shoot mode) the Tank fires radial bursts —
 * 8–12 projectiles in all directions at slower intervals than other
 * enemy types.
 */

import Phaser from 'phaser';

import { createBullet } from './bulletUtils';
import { BaseEnemy, BaseEnemyConfig } from './BaseEnemy';
import {
  playTankAdvanceCue,
  playTankFireSound,
} from '../audio/effects';
import { resolveEnemyBulletVisual } from '../utils/bulletVisuals';
import { spawnEnemyMuzzleFlash } from '../vfx/enemyMuzzleFlash';
import { FormationOffset } from '../utils/formations';
import { type ExplosionHandle } from '../vfx/explosionParticles';
import type { MovementPathSpec } from '../scenes/core/movementPaths';
import type {
  BulletMovementHandle,
  BulletMovementSpec,
} from '../scenes/core/bulletMovement';

export type { FormationOffset } from '../utils/formations';

export { buildRectFormationOffsets } from '../utils/formations';
// ── Visual / behaviour tuning (per GDD §4.1) ────────────────────────

/** Orange body colour per GDD §4.1 art direction. */
export const TANK_COLOR = 0xff6600;

/** Half-size of the tank — larger than Scout (SCOUT_SIZE = 16). */
export const TANK_SIZE = 28;

/** Radial-burst bullet colour (amber, distinct from the orange body). */
export const TANK_BULLET_COLOR = 0xffaa00;

/** Bullet radius in px. */
export const TANK_BULLET_SIZE = 4;

/** Bullet speed in px/s. */
export const TANK_BULLET_SPEED = 75;

/** Number of projectiles in a radial burst (8–12 range). */
export const TANK_BURST_COUNT = 10;

/** Milliseconds between radial bursts — slower than Scout's 1200 ms. */
export const TANK_FIRE_INTERVAL = 2400;

/** Seconds a Tank holds its formation position before moving. */
export const TANK_HOLD_POSITION_SECONDS = 2.5;

/** Formation drift speed — slower than Scout (40 px/s). */
export const TANK_FORMATION_DRIFT_SPEED = 18;

// ── Shared movement path: strafe descend-and-hold (AH-0MXCE2EP9003COUD) ──
//
// The Tank flies on the shared movement-path seam
// (`src/scenes/core/movementPaths.ts`) instead of its old local
// `tank-hold-move` component: it descends a fixed distance, traverses
// sideways, then holds. The speeds are deliberately slow (slower than the
// generic strafe defaults) to retain the Tank's anchoring cadence. The path
// is attached through `config.movementPath`, so the game (`PlayScene`) and
// every gym position the Tank through the one `advanceMovementPath` call and
// run identical code.

/** Fixed descend distance (px, toward the bottom of the playfield). */
export const TANK_STRAFE_DESCEND_PX = 40;

/** Fixed lateral traverse distance (px). */
export const TANK_STRAFE_TRAVERSE_PX = 60;

/** Slow descend speed (px/s): ~2.9 s for the full descend. */
export const TANK_STRAFE_DESCEND_SPEED_PX_PER_SECOND = 14;

/** Slow lateral traverse speed (px/s): ~3 s for the full traverse. */
export const TANK_STRAFE_TRAVERSE_SPEED_PX_PER_SECOND = 20;

/**
 * The Tank's default shared movement-path spec: the slow `strafe`
 * descend → traverse → hold path. The lateral direction is seeded once per
 * entity from the entity's own `rng` (params omit `direction`).
 */
export const TANK_MOVEMENT_PATH: readonly MovementPathSpec[] = Object.freeze([
  {
    id: 'strafe',
    params: {
      descendPx: TANK_STRAFE_DESCEND_PX,
      traversePx: TANK_STRAFE_TRAVERSE_PX,
      descendSpeed: TANK_STRAFE_DESCEND_SPEED_PX_PER_SECOND,
      traverseSpeed: TANK_STRAFE_TRAVERSE_SPEED_PX_PER_SECOND,
    },
  },
]);

export interface TankConfig {
  x: number;
  y: number;
  /** Offset within the rectangular formation. */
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
  /**
   * Chance (fraction `0.0`–`1.0`) that this tank fires when the interval
   * elapses (per shot cycle). Defaults to `1.0` (current behaviour). A
   * failed roll consumes the cycle with no bullets.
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
   * Explicit movement component id (AH-0MXCF2Q1F0054NCU). The Tank has no
   * default component any more — its motion is the shared movement path
   * (`movementPath`, slow strafe, AH-0MXCE2EP9003COUD) — so this attaches
   * any registered component id (e.g. `tank-hold-move`) when set.
   */
  movementId?: string;
  /**
   * Shared movement-path layer (AH-0MXCE29Y80029ADH). Defaults to
   * {@link TANK_MOVEMENT_PATH} (slow descend → traverse → hold); pass an
   * explicit spec or `[]` to override (e.g. a zero-offset reference probe
   * in tests).
   */
  movementPath?: MovementPathSpec | readonly MovementPathSpec[];
}

/**
 * A bullet fired by a tank in a radial burst.
 */
export interface TankBullet {
  readonly graphics: Phaser.GameObjects.Image;
  readonly color: number;
  /**
   * Per-frame animation hook (the heavy shell's slow glow) consumed by the
   * shared enemy-bullet lifecycle, so the glow breathes identically in the
   * game and every gym. It animates the cached-texture sprite's scale/alpha
   * (AH-0MV822DF60001EPA, AH-0MW2DAY2L004QSKF).
   */
  redraw?: (elapsed: number) => void;
  vx: number;
  vy: number;
  /** Bullet lifetime in seconds (AH-0MU960UTE001PTV0). */
  lifetime: number;
  /** Elapsed time since creation (seconds). */
  elapsed: number;
  /** Seeded movement component driving the shell's path (AH-0MXC4421N000KJ76). */
  movement?: BulletMovementHandle;
}

export class Tank extends BaseEnemy {
  // ── Tank-specific fields ─────────────────────────────────────────

  private readonly _burstCount: number;

  // ── Construction ─────────────────────────────────────────────────

  constructor(scene: Phaser.Scene, config: TankConfig) {
    const baseConfig: BaseEnemyConfig = {
      formationOffset: config.formationOffset,
      size: config.size ?? TANK_SIZE,
      color: config.color ?? TANK_COLOR,
      bulletColor: config.bulletColor ?? TANK_BULLET_COLOR,
      bulletSize: config.bulletSize ?? TANK_BULLET_SIZE,
      bulletSpeed: config.bulletSpeed ?? TANK_BULLET_SPEED,
      bulletLifetime: config.bulletLifetime,
      bulletMovement: config.bulletMovement,
      fireInterval: config.fireInterval ?? TANK_FIRE_INTERVAL,
      shotProbability: config.shotProbability,
      health: config.health,
      forceFieldHits: config.forceFieldHits,
      wrapAware: config.wrapAware,
      rng: config.rng,
      movementPath: config.movementPath ?? TANK_MOVEMENT_PATH,
    };
    // The Tank no longer registers a local movement component by default
    // (AH-0MXCE2EP9003COUD): its default motion is the shared strafe path
    // above. An explicit `movementId` still attaches a registered component
    // (AH-0MXCF2Q1F0054NCU).
    super(
      scene,
      config.x,
      config.y,
      baseConfig,
      config.movementId ? { archetype: 'tank', id: config.movementId } : undefined,
    );

    this._burstCount = config.burstCount ?? TANK_BURST_COUNT;

    // Draw the unique shape and add shared graphics in canonical order.
    this._drawBody();
    this.addSharedGraphics();
  }

  /** VFX pattern name for Tank explosions. */
  /** Archetype key (`'tank'`), matching the scene's enemy key. */
  override get archetype(): string {
    return 'tank';
  }

  protected getExplosionPatternName(): string {
    return 'tank';
  }

  // ── Drawing ──────────────────────────────────────────────────────

  protected _drawBody(): void {
    this.bodyGraphics.clear();
    const half = this._size / 2;

    // Style MUST be applied AFTER clear(): Graphics is command-buffered and
    // clear() wipes any styles queued before it. Without this the outer
    // hexagon was stroked with Phaser's leftover module-global stroke tint
    // (GraphicsWebGLRenderer's `strokeTint` is not reset per object), so the
    // first-rendered tank's colour leaked from whatever rendered previously —
    // it changed with the player's per-frame thrust flames and appeared to
    // move to the next alive tank on destruction (AH-0MTVYBL2L0085G6G).
    // Matches the Scout/Diver/Swarm pattern (docs/ENEMY_DESIGN_AND_IMPLEMENTATION.md §4.2).
    this.bodyGraphics.lineStyle(2.5, this._color, 1);

    // Hexagon pointing right (blocky/tank-like silhouette).
    this.bodyGraphics.beginPath();
    this.bodyGraphics.moveTo(half, 0);             // right tip
    this.bodyGraphics.lineTo(half * 0.6, -half);    // top-right
    this.bodyGraphics.lineTo(-half * 0.4, -half);   // top-left
    this.bodyGraphics.lineTo(-half, -half * 0.5);   // far-left-top
    this.bodyGraphics.lineTo(-half, half * 0.5);    // far-left-bottom
    this.bodyGraphics.lineTo(-half * 0.4, half);    // bottom-left
    this.bodyGraphics.lineTo(half * 0.6, half);     // bottom-right
    this.bodyGraphics.closePath();
    this.bodyGraphics.strokePath();

    // Inner detail lines for a "blocky" look.
    this.bodyGraphics.lineStyle(1, this._color, 0.5);
    this.bodyGraphics.moveTo(half * 0.2, -half * 0.6);
    this.bodyGraphics.lineTo(half * 0.2, half * 0.6);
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

  get shootEnabled(): boolean {
    return this._shootEnabled;
  }

  set shootEnabled(value: boolean) {
    this._shootEnabled = value;
    if (!value) this._lastFireTime = 0;
  }

  /** Legacy formation drift speed (px/s); retained for the explicit
   * `tank-hold-move` component parity. */
  get driftSpeed(): number {
    return TANK_FORMATION_DRIFT_SPEED;
  }

  // ── Behaviour ────────────────────────────────────────────────────

  /**
   * Fires a radial burst if shoot mode is on, alive, and interval elapsed.
   * Returns the bullets spawned (0 if no shot fired).
   */
  tryFireRadialBurst(now: number): TankBullet[] {
    if (!this._shootEnabled || !this._alive) return [];
    if (now - this._lastFireTime < this._fireInterval) return [];
    // Per-cycle probability gate: consume the cycle first so a failed roll
    // cannot retry-until-success within the same cycle.
    this._lastFireTime = now;
    if (!(this._rng() < this._shotProbability)) return [];

    // Two-phase audio tell: mechanical whine (advance cue) → cannon thump.
    playTankAdvanceCue();
    playTankFireSound();

    // The shared Tank radial projectile identity (AH-0MV822DF60001EPA): every
    // shell is a heavy shell — a larger two-tone body with a white-hot core
    // and a slow breathing glow — drawn through the shared bullet-shape seam
    // with an ember trail. Because EVERY scene drives this same
    // `tryFireRadialBurst` through `fireForEnemy`, the shell's shape, glow,
    // trail and launch pop are identical in the game and every gym
    // (gym↔game parity by construction). Firing logic, speed, interval, count
    // and pattern are unchanged — this is visuals/feel only.
    const visual = resolveEnemyBulletVisual('tank');

    // One shared launch pop at the Tank's body for the whole burst: the
    // volley is a single fire event (one cue+thump pair), so it gets one
    // amber fire VFX rather than ten stacked pops. Spawned through the shared
    // `src/vfx/enemyMuzzleFlash` helper (cheap Graphics primitive, self-
    // cleaning tween). `heading` 0 — a radial burst has no single aim
    // direction, so the pop is direction-agnostic like the burst itself.
    if (visual.muzzle) {
      spawnEnemyMuzzleFlash(this.scene, this.x, this.y, 0, visual.muzzle);
    }

    const bullets: TankBullet[] = [];
    for (let i = 0; i < this._burstCount; i++) {
      const angle = (Math.PI * 2 * i) / this._burstCount;
      const vx = Math.cos(angle) * this._bulletSpeed;
      const vy = Math.sin(angle) * this._bulletSpeed;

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
        angle,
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
}
