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

import { BaseEnemy, BaseEnemyConfig } from './BaseEnemy';
import { fireEnemyWeapon, type EnemyWeaponHost } from './enemyWeapons';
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

/**
 * Milliseconds between coordinated burst volleys (8 × 187.5 ms 16th steps =
 * one beat at 80 BPM).
 */
export const SWARM_BURST_INTERVAL = 1500;

/** How many distinct clusters to divide a swarm into. */
export const SWARM_CLUSTER_COUNT = 3;

// ── Shared movement path: tight repeating spiral (AH-0MYAIN24X003UT2E) ──
//
// The Swarm keeps its `swarm-cluster-drift` component (the retained tight
// cluster weave) and layers the shared structural `spiral` path from
// `src/scenes/core/movementPaths.ts` through `config.movementPath`. The free
// spiral winds its radius in and out about the spawn anchor, so the Swarm
// reads as a fast clustered swirl instead of a formation slide. The game
// (`PlayScene`) and every gym position a Swarm through the one
// `advanceMovementPath` call and run identical code, so parity is structural.

/**
 * The Swarm's default shared movement-path spec: the free `spiral`
 * structural shape, anchored at spawn. The initial spiral angle is seeded
 * once per entity from its own `rng`, so two Swarms swirl out of step and a
 * seeded run replays identically.
 */
export const SWARM_MOVEMENT_PATH: readonly MovementPathSpec[] = Object.freeze([
  { id: 'spiral' },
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
   * Staggered fleck count per coordinated burst volley (AH-0MXCCKK16008EMUC).
   * The shipped `swarm` CSV row authors 3; a direct construction defaults to
   * 1 to preserve the historical single-fleck entity behaviour.
   */
  burstCount?: number;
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
   * {@link SWARM_MOVEMENT_PATH} (free `spiral` shape layered on the retained
   * cluster drift); pass an explicit spec or `[]` to override (e.g. a
   * cluster-drift-only reference probe in tests).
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
      burstCount: config.burstCount ?? 1,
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
   * Fires a coordinated burst fleck through the shared pluggable enemy-weapon
   * layer (AH-0MXCCKGLV000DE22). Returns a single bullet (or null).
   */
  tryFireBurstBullet(now: number): SwarmBullet | null {
    const fired = fireEnemyWeapon('coordinated', this.enemyWeaponHost(), now);
    return (fired[0] ?? null) as SwarmBullet | null;
  }

  /** Archetype-specific weapon-host fields (aim target). */
  protected override weaponHostOverrides(): Partial<EnemyWeaponHost> {
    return { target: this.target };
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
