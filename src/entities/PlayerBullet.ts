/**
 * Player bullet — a cached-texture sprite projectile with `vx`/`vy`,
 * advanced by the scene each frame and removed when its lifetime elapses.
 *
 * No physics body: a bullet is one sprite of its shape's cached texture (the
 * same cached-texture seam every enemy bullet uses — see
 * `src/utils/bulletTextures.ts`). The scene owns the bullet lifecycle
 * (creation, advancement, lifetime expiry).
 *
 * Bullets wrap around all four screen edges (like the player ship and
 * asteroids) and remain effective within their configured lifetime
 * (AH-0MU960UTE001PTV0).
 *
 * A bullet with a **wall-bounce budget** (`bounces`, the Centipede ricochet
 * homage AH-0MV1BIV5L005NJAI) instead **reflects** off each edge it crosses,
 * decrementing the budget, and expires on the wall contact once the budget is
 * spent — it never wraps. An ordinary bullet leaves `bounces` undefined and
 * keeps the default four-edge wrap. The reflection lives here in the shared
 * entity so the game and every gym bounce identically.
 *
 * Bullet appearance (colour, shape, size) is determined by the weapon
 * that fired it — see `src/utils/weapons.ts`.
 */

import Phaser from 'phaser';
import { GAME_HEIGHT, GAME_WIDTH } from '../core/constants';
import {
  animateBulletView,
  ensureBulletTexture,
  type BulletViewAnimation,
} from '../utils/bulletTextures';
import {
  headingFromVelocity,
  type BulletShape,
  type ImpactFxSpec,
  type WeaponDefinition,
} from '../utils/weapons';
import {
  createBulletMovement,
  type BulletMovementHandle,
} from '../scenes/core/bulletMovement';

/**
 * A single player bullet: a **cached-texture sprite** with position,
 * velocity, and a configurable colour/radius/shape. The scene creates bullets
 * via `createPlayerBullet`, advances them via `advanceAndCull`, and removes
 * them when their lifetime elapses.
 *
 * Bullets wrap across all four screen edges (matching the player ship
 * and asteroid model) and survive until their lifetime expires, unless a
 * wall-bounce budget is set (see {@link PlayerBullet.bounces}).
 *
 * Appearance (colour, shape, size, elongation) is resolved from the
 * weapon that fired it through the shared bullet-shape rendering seam
 * (`src/utils/bulletVisuals.ts`, AH-0MV8228MD009UBF7), so the game and
 * every gym draw the same shot for the same weapon. The shape is baked once
 * per visual spec into a cached texture (`src/utils/bulletTextures.ts`) and
 * the bullet is one sprite of it — no per-bullet Graphics object and no
 * per-frame path triangulation (AH-0MW2DAY2L004QSKF). The bullet orients to
 * its velocity heading — a `'line'` beam travels nose-first, never drawn
 * sideways — and shapes whose drawn parts move with age animate through
 * sprite scale/alpha.
 */
export class PlayerBullet extends Phaser.GameObjects.Image {
  /** Horizontal velocity in px/s (reflected on a wall bounce). */
  vx: number;

  /** Vertical velocity in px/s (reflected on a wall bounce). */
  vy: number;

  /** Bullet radius in px. */
  readonly radius: number;

  /** Bullet colour (Phaser integer). */
  readonly color: number;

  /**
   * Bullet visual shape (from the weapon definition; `'circle'` default).
   * Drawn through the shared bullet-shape seam (AH-0MV8228MD009UBF7).
   */
  readonly shape: BulletShape;

  /**
   * Optional elongation multiplier for elongated shapes
   * (line/teardrop/missile/bolt/chevron). Absent → the shape's default.
   */
  readonly shapeLength: number | undefined;

  /** Optional neon rim/outline colour (Phaser integer). */
  readonly rimColor: number | undefined;

  /** Stroke-thickness multiplier for stroked shapes (default 1). */
  readonly thickness: number | undefined;

  /**
   * Optional short fading trail length, as a multiplier of the bullet radius
   * (AH-0MV8228YW0050IXS). Drawn behind the shape by the shared seam each
   * frame so the shot reads as a compact disc with a fading wake.
   */
  readonly tail: number | undefined;

  /**
   * Optional animated exhaust-flame length, as a multiplier of the bullet
   * radius (AH-0MV822B1B0048UZT). A `missile` shape draws a flickering
   * two-tone flame behind its tail; the shared seam varies the length with
   * the bullet's elapsed time so it reads as powered in flight. `undefined`
   * for every non-missile weapon.
   */
  readonly flame: number | undefined;

  /**
   * Optional per-weapon impact feedback (AH-0MV8228YW0050IXS) — a distinct
   * flash colour/size plus a baked hit cue that the shared impact seam
   * resolves when this bullet connects. `undefined` for bullets with no
   * weapon-specific impact (the generic impact flash, no hit cue). Set by
   * the shared spawn path from the weapon definition, like `maxHitPoints`;
   * never read by flight logic.
   */
  impactFx?: ImpactFxSpec;

  /**
   * The catalogue id of the weapon that fired this shot, set by the shared
   * spawn path alongside {@link impactFx}. It carries the shot's identity into
   * the hit seam so the hex matchup rule (`core/hangarWar/hexMatchup`) can
   * resolve the weapon's verdict against the fought hex — `undefined` for a
   * shot with no weapon identity (which the hit seam reads as neutral).
   *
   * Set on every spawn path (the ordinary bullet, the split warhead and the
   * damage-budget beam — all ordinary `PlayerBullet`s); never read by flight
   * logic.
   */
  weaponId?: string;

  /**
   * The pairing's catalogue ids when this shot is an **evolved** weapon
   * (AH-0MWXJEZET003B2IC), e.g. `['ricochet', 'arc']` for Chain Ricochet.
   *
   * `weaponId` stays the primary half so presentation, impact FX and the
   * shot's catalogue definition keep using it; `baseIds` adds the second
   * half so the hex matchup rule can resolve a verdict against **both**
   * halves (`core/hangarWar/hexMatchup`). `undefined` for a non-evolved shot,
   * which keeps the single-id matchup path byte-for-byte. Never read by
   * flight logic.
   */
  baseIds?: readonly string[];

  /**
   * Bullet lifetime in seconds. The bullet wraps across all four screen
   * edges while alive and is destroyed once this elapses.
   */
  readonly lifetime: number;

  /** Elapsed time (seconds) since this bullet was created. */
  private _elapsed = 0;

  /**
   * Movement component driving this bullet's path (AH-0MXC4421N000KJ76). A
   * player bullet keeps the `constant` component seeded from its `vx`/`vy`
   * (synced before each step so a wall bounce's velocity flip applies on the
   * next tick), so flight advances through the shared component contract
   * rather than a hard-coded integration.
   */
  private readonly _movement: BulletMovementHandle;

  /** How the baked shape moves in flight (`none` → a static sprite). */
  private readonly _animation: BulletViewAnimation = 'none';

  /**
   * Optional callback invoked when the bullet's lifetime expires, before its
   * sprite is destroyed. The shared combat core uses it to split a cluster
   * projectile on expiry; ordinary bullets leave it undefined.
   */
  onExpire?: (bullet: PlayerBullet) => void;

  /**
   * The weapon definition when this bullet is a **splitting** projectile
   * (Missile Command cluster/MIRV homage, AH-0MV1BIVIJ007KYXU). The shared
   * combat core splits it exactly once — on the first impact or on expiry —
   * into `splits` radial warheads; `undefined` for an ordinary bullet.
   */
  splitWeapon?: WeaponDefinition;

  /**
   * True once a splitting projectile has spawned its warheads, so the split
   * resolves at most once even if both the collision and expiry paths observe
   * the same projectile. Never set for an ordinary bullet.
   */
  splitSpawned = false;

  /**
   * Remaining **hit-point budget**: how much damage this beam may still deal
   * before it is consumed (R-Type wave laser, AH-0MV1BIUSJ0090W92,
   * AH-0MV97RISJ002WR2S). Each connecting enemy is charged the damage it
   * actually takes, so a beam blows through the ships it destroys and spends
   * what is left on the ships behind them. `0` for an ordinary single-hit
   * bullet; the shared collision path consumes the bullet once the budget is
   * spent (or the beam hits an enemy it cannot destroy).
   */
  maxHitPoints = 0;

  /**
   * Remaining **wall-bounce budget**: how many arena-edge reflections this
   * bullet may make before it expires on the next wall contact (Centipede
   * ricochet homage, AH-0MV1BIV5L005NJAI). `undefined` means an ordinary
   * bullet that wraps at the edges; a number (including `0`) marks a
   * ricochet bullet that reflects while the budget remains and then expires
   * instead of wrapping.
   */
  bounces?: number;

  /**
   * True once a ricochet bullet has hit a wall with no bounces remaining, so
   * `isExpired()` reports it dead even before its lifetime elapses. Never set
   * for an ordinary (wrapping) bullet.
   */
  private _wallExpired = false;

  /**
   * Optional callback invoked when this ricochet bullet hits a wall and
   * reflects (AH-0MV822AP1006W2F9). The scene uses it to spawn the per-shot
   * impact VFX and SFX on wall bounce. `undefined` for ordinary bullets.
   */
  onWallBounce?: (bullet: PlayerBullet) => void;

  /**
   * Enemies this bullet has already spent damage on. The shared collision
   * path checks membership before applying damage so a budget beam which
   * overlaps the same enemy across frames damages it exactly once.
   */
  readonly damagedEnemies = new Set<object>();

  /**
   * Creates a new bullet sprite of the shape's cached texture. Visuals
   * default to a filled disc (the project's bullet precedent — see
   * ScoutBullet).
   *
   * @param scene - The Phaser scene.
   * @param x - World x position.
   * @param y - World y position.
   * @param vx - Horizontal velocity (px/s).
   * @param vy - Vertical velocity (px/s).
   * @param radius - Bullet radius in px.
   * @param color - Bullet colour (Phaser integer).
   * @param lifetime - Bullet lifetime in seconds (default 0.75 s, matching the
   *   reduced Cannon base range — AH-0MUU131PU006O7ZD).
   */
  constructor(
    scene: Phaser.Scene,
    x: number,
    y: number,
    vx: number,
    vy: number,
    radius: number,
    color: number,
    lifetime: number = 0.75,
    shape: BulletShape = 'circle',
    shapeLength?: number,
    rimColor?: number,
    thickness?: number,
    tail?: number,
    flame?: number,
  ) {
    // The shape's silhouette is baked once per spec and cached in the
    // game's TextureManager, so this is a texture-key lookup for every
    // bullet after the first of its kind.
    const texture = ensureBulletTexture(scene, {
      shape,
      color,
      radius,
      length: shapeLength,
      rimColor,
      thickness,
      tail,
      flame,
    });
    super(scene, x, y, texture.key);
    this._animation = texture.animation;
    this.vx = vx;
    this.vy = vy;
    this.radius = radius;
    this.color = color;
    this.lifetime = lifetime;
    this.shape = shape;
    this.shapeLength = shapeLength;
    this.rimColor = rimColor;
    this.thickness = thickness;
    this.tail = tail;
    this.flame = flame;
    this._movement = createBulletMovement(undefined, { vx, vy });
    this._applyView();
  }

  /**
   * Applies the bullet's view for its current age: orients it to its velocity
   * heading (an elongated shot flies nose-first, and a wall bounce re-orients
   * it) and advances the scale/alpha animation of a time-driven shape.
   *
   * The texture is never re-drawn — the silhouette is static and already
   * baked, so this is a rotation plus, for the handful of animated shapes, a
   * pair of cheap property writes (AH-0MW2DAY2L004QSKF).
   */
  private _applyView(): void {
    this.setRotation(headingFromVelocity(this.vx, this.vy));
    animateBulletView(this, this._animation, this._elapsed);
  }

  /**
   * Advances the bullet by `dt` seconds. An ordinary bullet wraps its
   * position at all four screen edges (matching the player ship / asteroid
   * model); a bullet with a wall-bounce budget (`bounces !== undefined`)
   * instead reflects off each edge it crosses, decrementing the budget, and
   * expires once the budget is spent. Either way the elapsed-time counter is
   * incremented.
   *
   * @param dt - Time step in seconds.
   */
  advance(dt: number): void {
    this._elapsed += dt;
    // Keep the component's launch kinematics in sync with the live velocity
    // (a wall bounce below reflects `vx`/`vy` for the next tick).
    this._movement.state['vx'] = this.vx;
    this._movement.state['vy'] = this.vy;
    const delta = this._movement.step(dt);
    this.x += delta.x;
    this.y += delta.y;
    if (this.bounces === undefined) {
      // Four-edge wrap — leave left → reappear right, etc.
      if (this.x < 0) this.x += GAME_WIDTH;
      if (this.x >= GAME_WIDTH) this.x -= GAME_WIDTH;
      if (this.y < 0) this.y += GAME_HEIGHT;
      if (this.y >= GAME_HEIGHT) this.y -= GAME_HEIGHT;
    } else {
      this._bounceAtEdges();
    }
    this._applyView();
  }

  /**
   * Reflects the bullet off any arena edge it has crossed, mirroring the
   * position back inside the arena and reversing the crossed velocity
   * component. A single wall contact (even at a corner, where both components
   * cross) spends exactly one bounce. When no bounces remain the bullet is
   * marked expired instead of wrapping (AH-0MV1BIV5L005NJAI).
   */
  private _bounceAtEdges(): void {
    let hitWall = false;
    if (this.x < 0) {
      this.x = -this.x;
      this.vx = -this.vx;
      hitWall = true;
    } else if (this.x >= GAME_WIDTH) {
      this.x = 2 * GAME_WIDTH - this.x;
      this.vx = -this.vx;
      hitWall = true;
    }
    if (this.y < 0) {
      this.y = -this.y;
      this.vy = -this.vy;
      hitWall = true;
    } else if (this.y >= GAME_HEIGHT) {
      this.y = 2 * GAME_HEIGHT - this.y;
      this.vy = -this.vy;
      hitWall = true;
    }
    if (!hitWall) return;
    if ((this.bounces ?? 0) > 0) {
      this.bounces = (this.bounces ?? 0) - 1;
    } else {
      this._wallExpired = true;
    }
    // Notify the scene so it can play the edge-flash + hit SFX on bounce.
    this.onWallBounce?.(this);
  }

  /**
   * Returns whether this bullet has expired — either its lifetime has
   * elapsed or a ricochet bullet has exhausted its wall-bounce budget at an
   * edge.
   */
  isExpired(): boolean {
    return this._wallExpired || this._elapsed >= this.lifetime;
  }
}

/**
 * Creates a `PlayerBullet` at the given position with the given
 * velocity, colour, radius, and lifetime.
 *
 * @param scene - The Phaser scene the bullet is added to.
 * @param x - World x position.
 * @param y - World y position.
 * @param color - Bullet colour (Phaser integer).
 * @param radius - Bullet radius in px.
 * @param vx - Horizontal velocity (px/s).
 * @param vy - Vertical velocity (px/s).
 * @param lifetime - Bullet lifetime in seconds (default 0.75 s, matching the
 *   reduced Cannon base range — AH-0MUU131PU006O7ZD).
 * @param shape - Bullet visual shape (`'circle'` default; shapes drawn
 *   through the shared seam, AH-0MV8228MD009UBF7).
 * @param shapeLength - Optional elongation multiplier for elongated shapes.
 * @param rimColor - Optional neon rim/outline colour.
 * @param thickness - Optional stroke-thickness multiplier.
 * @param tail - Optional short fading trail length (× radius; cannon).
 * @param flame - Optional animated exhaust-flame length (× radius; the
 *   cluster missile).
 * @returns The new bullet sprite.
 */
export function createPlayerBullet(
  scene: Phaser.Scene,
  x: number,
  y: number,
  color: number,
  radius: number,
  vx: number,
  vy: number,
  lifetime: number = 0.75,
  shape: BulletShape = 'circle',
  shapeLength?: number,
  rimColor?: number,
  thickness?: number,
  tail?: number,
  flame?: number,
): PlayerBullet {
  const bullet = new PlayerBullet(
    scene,
    x,
    y,
    vx,
    vy,
    radius,
    color,
    lifetime,
    shape,
    shapeLength,
    rimColor,
    thickness,
    tail,
    flame,
  );
  scene.add.existing(bullet);
  return bullet;
}

/**
 * Advances a bullet by `dt` seconds, wrapping its position at all four
 * screen edges, and returns whether it is still alive (lifetime not
 * exhausted). Bullets are never culled by off-screen position — they
 * wrap across the seam and persist until their lifetime elapses.
 *
 * When the lifetime is exhausted the bullet's sprite is destroyed so it is
 * removed from the scene's display list; a bullet
 * that merely stopped advancing (but stayed rendered) was the defect
 * reported in AH-0MU960UTE001PTV0.
 *
 * @param bullet - The bullet to advance.
 * @param dt - Time step in seconds.
 * @returns `true` if the bullet is still alive.
 */
export function advanceAndCull(
  bullet: PlayerBullet,
  dt: number,
): boolean {
  bullet.advance(dt);
  if (bullet.isExpired()) {
    // Notify the expiry callback (used by splitting projectiles) before
    // the sprite is destroyed.
    bullet.onExpire?.(bullet);
    bullet.destroy();
    return false;
  }
  return true;
}
