/**
 * Swarm enemy entity (GDD §4.1 — E5 Swarm).
 *
 * Renders as a small, diamond-shaped neon-blue entity that moves in tight,
 * fast-moving clusters with sudden direction changes. Groups of 3–5 enemies
 * slide past one another, split and rejoin — creating the unpredictable,
 * chaotic cluster movement that defines the E5 Swarm.
 *
 * 1 HP — destroyed by a single bullet, plays an explosion animation.
 * At Level 4+ (simulated by shoot mode) Swarms fire coordinated burst shots:
 * multiple entities fire simultaneously toward a shared target direction.
 *
 * Swarms never collide with each other (GDD §2.6).
 */

import Phaser from 'phaser';

import { createBullet } from './bulletUtils';
import { BaseEnemy, BaseEnemyConfig } from './BaseEnemy';
import { playSwarmBurstSound } from '../audio/effects';
import { resolveEnemyBulletVisual } from '../utils/bulletVisuals';
import { spawnEnemyMuzzleFlash } from '../vfx/enemyMuzzleFlash';
import { FormationOffset } from '../utils/formations';
import { type ExplosionHandle } from '../vfx/explosionParticles';
import type { MovementState, MovementVector } from '../scenes/core/movementComponent';
import type { MovementPathSpec } from '../scenes/core/movementPaths';
import type {
  BulletMovementHandle,
  BulletMovementSpec,
} from '../scenes/core/bulletMovement';

export type { FormationOffset } from '../utils/formations';

export { buildSwarmClusterOffsets } from '../utils/formations';

// ── Visual / behaviour tuning (per GDD §4.1) ────────────────────────

/** Neon-blue body colour per GDD §4.1 art direction. */
export const SWARM_COLOR = 0x0066ff;

/** Full corner-to-corner span of the diamond in px (drawing uses ±SWARM_SIZE/2 offsets). */
export const SWARM_SIZE = 15;

/** Coordinated-burst bullet colour (cyan, distinct from the blue body). */
export const SWARM_BULLET_COLOR = 0x00ccff;

/** Bullet radius in px. */
export const SWARM_BULLET_SIZE = 3;

/** Bullet speed in px/s for coordinated bursts. */
export const SWARM_BULLET_SPEED = 90;

/** Milliseconds between coordinated burst volleys. */
export const SWARM_BURST_INTERVAL = 900;

/** How many distinct clusters to divide a swarm into. */
export const SWARM_CLUSTER_COUNT = 3;

// ── Shared movement path: bounce entry + slot-swap churn (AH-0MXCE2FSZ0020NUF) ──
//
// The Swarm keeps its `swarm-cluster-drift` component (the retained tight
// cluster weave) and layers the shared Galaxian-style `bounce` cluster entry
// and Galaga-style `slot-swap` churn from
// `src/scenes/core/movementPaths.ts` through `config.movementPath`. The game
// (`PlayScene`) and every gym position a Swarm through the one
// `advanceMovementPath` call and run identical code, so parity is structural.

/**
 * Idle before the bounce entry begins (seconds) — the wormhole spawn window
 * (1 s open + 1.5 s growth) so the bank lands with the swarm rather than
 * playing out invisibly during transit.
 */
export const SWARM_BOUNCE_ENTRY_DELAY_SECONDS = 2.5;

/** Duration of one bounce entry (seconds). */
export const SWARM_BOUNCE_DURATION_SECONDS = 0.8;

/** Lateral depth of the bounce entry bank (px). */
export const SWARM_BOUNCE_DISTANCE_X_PX = 54;

/** Vertical curve of the bounce entry bank (px); the shared step traces ±half. */
export const SWARM_BOUNCE_DISTANCE_Y_PX = 22;

/**
 * One-way slot-swap time (seconds). A full swap cycle is 2× this = 2.5 s,
 * matching the spawn window so the churn starts cleanly on landing.
 */
export const SWARM_SLOT_SWAP_SECONDS = 1.25;

/** Partner-slot delta on x (px) — one Swarm formation column (28 px spacing). */
export const SWARM_SLOT_SWAP_PARTNER_X_PX = 28;

/** Partner-slot delta on y (px) — same row. */
export const SWARM_SLOT_SWAP_PARTNER_Y_PX = 0;

/**
 * The Swarm's default shared movement-path spec: a bounce cluster entry plus
 * slot-swap churn layered on the retained cluster drift. Every parameter is
 * explicit (no rng draws) so the entity's existing seeded cluster-drift draw
 * order — and therefore its coordinated-burst firing rolls — is unchanged;
 * the run is still created through the seeded `createMovementPathRun` seam.
 * The slot-swap starts at phase 0 and the bounce waits out the spawn window,
 * so neither path snaps the swarm on landing.
 */
export const SWARM_MOVEMENT_PATH: readonly MovementPathSpec[] = Object.freeze([
  {
    id: 'bounce',
    params: {
      delaySeconds: SWARM_BOUNCE_ENTRY_DELAY_SECONDS,
      durationSeconds: SWARM_BOUNCE_DURATION_SECONDS,
      distanceX: SWARM_BOUNCE_DISTANCE_X_PX,
      distanceY: SWARM_BOUNCE_DISTANCE_Y_PX,
      directionX: 1,
      directionY: 1,
    },
  },
  {
    id: 'slot-swap',
    params: {
      swapSeconds: SWARM_SLOT_SWAP_SECONDS,
      partnerX: SWARM_SLOT_SWAP_PARTNER_X_PX,
      partnerY: SWARM_SLOT_SWAP_PARTNER_Y_PX,
      phaseSeconds: 0,
    },
  },
]);

export interface SwarmConfig {
  x: number;
  y: number;
  /** Offset within the swarm formation; the scene computes absolute position. */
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
  /**
   * Chance (fraction `0.0`–`1.0`) that this member fires when the burst
   * interval elapses (per shot cycle). Defaults to `1.0` (current
   * behaviour). A failed roll consumes the cycle with no bullet.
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
   * Explicit movement component id (AH-0MXCF2Q1F0054NCU). Defaults to the
   * Swarm's mapped `swarm-cluster-drift` component; any registered component
   * id may be attached instead.
   */
  movementId?: string;
  /**
   * Shared movement-path layer (AH-0MXCE29Y80029ADH). Defaults to
   * {@link SWARM_MOVEMENT_PATH} (bounce entry + slot-swap churn layered on the
   * retained cluster drift, AH-0MXCE2FSZ0020NUF); pass an explicit spec or `[]`
   * to override (e.g. a cluster-drift-only reference probe in tests).
   */
  movementPath?: MovementPathSpec | readonly MovementPathSpec[];
}

/**
 * A bullet fired by a swarm member during a coordinated burst volley.
 * Renders as a tiny fast cometary fleck (the Swarm's burst projectile
 * identity — AH-0MV822E4T006F37Y) and travels toward the target.
 */
export interface SwarmBullet {
  /** The bullet's view: a sprite of its shape's cached texture. */
  readonly graphics: Phaser.GameObjects.Image;
  readonly color: number;
  vx: number;
  vy: number;
  /** Bullet lifetime in seconds (AH-0MU960UTE001PTV0). */
  lifetime: number;
  /** Elapsed time since creation (seconds). */
  elapsed: number;
  /** Seeded movement component driving the fleck's path (AH-0MXC4421N000KJ76). */
  movement?: BulletMovementHandle;
}

/**
 * A Swarm enemy entity that moves in tight, fast-moving clusters with
 * sudden direction changes.
 */
export class Swarm extends BaseEnemy {
  // ── Swarm-specific fields ────────────────────────────────────────

  private readonly target: Phaser.Math.Vector2;
  /** Which cluster this member belongs to (0..SWARM_CLUSTER_COUNT-1). */
  private readonly clusterIdx: number;

  // ── Construction ─────────────────────────────────────────────────

  constructor(
    scene: Phaser.Scene,
    config: SwarmConfig,
    clusterIndex: number,
  ) {
    const baseConfig: BaseEnemyConfig = {
      formationOffset: config.formationOffset,
      size: config.size ?? SWARM_SIZE,
      color: config.color ?? SWARM_COLOR,
      bulletColor: config.bulletColor ?? SWARM_BULLET_COLOR,
      bulletSize: config.bulletSize ?? SWARM_BULLET_SIZE,
      bulletSpeed: config.bulletSpeed ?? SWARM_BULLET_SPEED,
      bulletLifetime: config.bulletLifetime,
      bulletMovement: config.bulletMovement,
      fireInterval: config.fireInterval ?? SWARM_BURST_INTERVAL,
      shotProbability: config.shotProbability,
      health: config.health,
      forceFieldHits: config.forceFieldHits,
      wrapAware: config.wrapAware,
      rng: config.rng,
      movementPath: config.movementPath ?? SWARM_MOVEMENT_PATH,
    };
    super(scene, config.x, config.y, baseConfig, {
      archetype: 'swarm',
      id: config.movementId,
      // The drift component seeds the split timer, cluster phase and bias
      // from the rng in exactly the order this constructor always did; the
      // cluster index is entity knowledge, passed as the pre-seed context.
      seed: { clusterIndex },
    });

    this.clusterIdx = clusterIndex;

    // Aim target is bottom-centre (simulated player position).
    this.target = new Phaser.Math.Vector2(
      scene.scale.width / 2,
      scene.scale.height - 40,
    );

    // Draw the unique shape and add shared graphics in canonical order.
    this._drawBody();
    this.addSharedGraphics();
  }

  /** VFX pattern name for Swarm explosions. */
  /** Archetype key (`'swarm'`), matching the scene's enemy key. */
  override get archetype(): string {
    return 'swarm';
  }

  protected getExplosionPatternName(): string {
    return 'swarm';
  }

  // ── Drawing ──────────────────────────────────────────────────────

  /**
   * Draws a diamond shape (square rotated 45°) centred at (0, 0).
   * Style is applied AFTER clear() (see note in _drawBody).
   */
  protected _drawBody(): void {
    this.bodyGraphics.clear();
    const half = this._size / 2;

    // lineStyle MUST come after clear() — Graphics is command-buffered and
    // clear() wipes prior styles (project gotcha, see §4.2 of the enemy doc).
    this.bodyGraphics.lineStyle(2, this._color, 1);
    this.bodyGraphics.fillStyle(this._color, 0.35);

    // Diamond: top → right → bottom → left → close.
    this.bodyGraphics.beginPath();
    this.bodyGraphics.moveTo(0, -half);
    this.bodyGraphics.lineTo(half, 0);
    this.bodyGraphics.lineTo(0, half);
    this.bodyGraphics.lineTo(-half, 0);
    this.bodyGraphics.closePath();
    this.bodyGraphics.fillPath();
    this.bodyGraphics.strokePath();
  }

  /** Live particle-explosion handles (copy — for tests/SHUTDOWN checks). */
  getExplosionHandles(): ExplosionHandle[] {
    return this.explosionHandles.slice();
  }

  // ── Public state ─────────────────────────────────────────────────

  get shootEnabled(): boolean {
    return this._shootEnabled;
  }

  set shootEnabled(value: boolean) {
    this._shootEnabled = value;
    if (!value) this._lastFireTime = 0;
  }

  /** The position aimed at when firing (defaults to the bottom-centre stand-in). */
  get aimTarget(): Phaser.Math.Vector2 {
    return this.target.clone();
  }

  /**
   * Live aim tracking: retargets the coordinated burst to the player's
   * current position (replaces the fixed bottom-centre stand-in default).
   */
  setAimTarget(x: number, y: number): void {
    this.target.set(x, y);
  }

  get effectiveSize(): number { return this._size; }
  get effectiveColor(): number { return this._color; }

  get clusterIndex(): number {
    return this.clusterIdx;
  }

  // ── Behaviour ────────────────────────────────────────────────────

  /**
   * Fires a coordinated burst volley: multiple swarm members fire
   * simultaneously toward the target. Returns a single bullet (the
   * scene collects from every entity and the volley is the result
   * of all entities returning bullets in the same frame).
   *
   * The bullet travels in a direction shared by all members of the
   * volley (toward the target position), so the "coordinated burst"
   * is a set of bullets fanning slightly from each emitter position.
   *
   * The bullet is created immediately once the burst interval elapses;
   * the scene plays the volley-level burst sound at the point of shooting.
   */
  tryFireBurstBullet(now: number): SwarmBullet | null {
    if (!this._shootEnabled || !this._alive) return null;
    if (now - this._lastFireTime < this._fireInterval) return null;
    // Per-cycle probability gate: consume the cycle first so a failed roll
    // cannot retry-until-success within the same cycle (average volley
    // density = shotProbability × member count per cycle for the swarm).
    this._lastFireTime = now;
    if (!(this._rng() < this._shotProbability)) return null;

    // Swarm coordinated burst: single buzzing whoosh per volley.
    playSwarmBurstSound();

    // The shared Swarm projectile identity (AH-0MV822E4T006F37Y): each
    // member's shot is a tiny fast cometary fleck — a small elongated tear
    // with a white-hot leading glint, a pointed tail, a cyan rim and a short
    // fading trail — drawn through the shared bullet-shape seam. Because
    // EVERY scene drives this same `tryFireBurstBullet` through `fireForEnemy`,
    // the fleck's shape, rim, trail and launch pop are identical in the game
    // and every gym (gym↔game parity by construction). Firing logic, speed,
    // interval and spread are unchanged — visuals/feel only.
    const visual = resolveEnemyBulletVisual('swarm');

    const dx = this.target.x - this.x;
    const dy = this.target.y - this.y;
    const baseAngle = Math.atan2(dy, dx);
    // Spread angle: ±~17° around the aim direction for a tight burst.
    const spread = (this._rng() - 0.5) * 0.3;
    const angle = baseAngle + spread;

    // One shared launch pop at the member's body per shot (each member is
    // its own emitter, so each fleck gets its own tiny cyan pop — cheap).
    // Spawned through the shared `src/vfx/enemyMuzzleFlash` helper (cheap
    // Graphics primitive, self-cleaning tween), aimed along the spread
    // heading so the pop's spike points where the fleck flies.
    if (visual.muzzle) {
      spawnEnemyMuzzleFlash(this.scene, this.x, this.y, angle, visual.muzzle);
    }

    const { graphics, color } = createBullet({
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

    const vx = Math.cos(angle) * this._bulletSpeed;
    const vy = Math.sin(angle) * this._bulletSpeed;
    const movement = this.createBulletMovementHandle(vx, vy, visual);
    return {
      graphics,
      color,
      vx,
      vy,
      lifetime: this._bulletLifetime,
      elapsed: 0,
      ...(movement === undefined ? {} : { movement }),
    };
  }

  /**
   * Writes the per-frame formation spacing into the drift component state —
   * the cluster-drift amplitudes are fractions of the slot spacing, which the
   * contract's `step(state, dt)` cannot receive directly.
   */
  protected override prepareMovementState(
    state: MovementState,
    _baseX: number,
    _baseY: number,
    spacingX: number,
    spacingY: number,
  ): void {
    state['spacingX'] = spacingX;
    state['spacingY'] = spacingY;
  }

  /**
   * Tilts the diamond along the drift direction, exactly as the old
   * `applyFormationPosition` tail did — a visual read of the motion, not the
   * motion itself.
   */
  protected override afterMovement(offset: MovementVector): void {
    this.bodyGraphics.rotation = Math.atan2(offset.y, offset.x) * 0.15;
  }
}
