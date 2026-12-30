/**
 * Shared base class for regular enemy entities.
 *
 * Extracts ~60 % of boilerplate shared across Scout, Diver, Tank, Phaser and
 * Swarm: construction state, destruction teardown, explosion handling,
 * hit-radius calculation, body visibility, aim-target management, and
 * formation-position calculation.
 *
 * Each concrete subclass still defines:
 * - its own config type with type-specific fields / defaults
 * - its `_drawBody()` implementation (unique shape)
 * - its movement modifier (wiggle, dive state machine, hold/move, orbit, drift)
 * - its firing pattern (`tryFire*` methods)
 *
 * @module src/entities/BaseEnemy
 */

import Phaser from 'phaser';

import type {
  EnemyWeaponCadence,
  EnemyWeaponHost,
} from './enemyWeapons';
import { HIT_RADIUS_BUFFER_PX } from '../core/constants';
import type { EliteBehaviour } from '../core/eliteVocabulary';
import type { EliteSplitBurstState } from '../scenes/core/eliteMechanics';
import { resolveMineralRedropCount } from '../core/mineralPayout';
import { loadRules } from '../core/rules';
import { playEnemyForceFieldBreakSound } from '../audio/effects';
import {
  playEnemyDestructionSound,
  type EnemyDestructionAudioContext,
} from '../audio/enemyDestructionAudio';
import { resolveEnemyFireWeapon } from './enemyFire';
import {
  drawEnemyForceFieldBubble,
  ENEMY_FORCE_FIELD_BREAK_RADIUS_FACTOR,
  ENEMY_FORCE_FIELD_RADIUS_FACTOR,
  spawnEnemyForceFieldBreakFlash,
} from '../scenes/core/CombatEffectVisuals';
import {
  FormationOffset,
  FormationPosition,
  computeFormationPosition,
} from '../utils/formations';
import { resolvePatterns, spawnExplosionParticles } from '../vfx/explosionParticles';
import type { ExplosionHandle } from '../vfx/explosionParticles';
import {
  bakeEnemyBodyTexture,
  enemyBodyExtent,
} from '../utils/enemyBodyTextures';
import { Mineral, scatterDoubledMineralDrops } from './Mineral';
import {
  ENEMY_MOVEMENT_REGISTRY,
  movementComponentIdForArchetype,
} from '../scenes/core/enemyMovement';
import {
  createMovementPathRun,
  type MovementPathRun,
  type MovementPathSpec,
} from '../scenes/core/movementPaths';
import {
  createBulletMovement,
  type BulletMovementHandle,
  type BulletMovementSpec,
} from '../scenes/core/bulletMovement';
import type {
  MovementHandle,
  MovementState,
  MovementVector,
} from '../scenes/core/movementComponent';

/**
 * Ring count of the elite's aura + rim treatment
 * (AH-0MWU666IS008JOR3 AC5). Two concentric rings give the elite a shape cue
 * that survives a grayscale render — the treatment never relies on colour
 * alone.
 */
export const ELITE_AURA_RING_COUNT = 2;

/** Inner (rim) ring radius as a multiple of the hull size. */
export const ELITE_AURA_INNER_RADIUS_FACTOR = 0.95;

/** Outer (aura) ring radius as a multiple of the hull size. */
export const ELITE_AURA_OUTER_RADIUS_FACTOR = 1.35;

/** Warm aura colour: distinct from every archetype body hue. */
export const ELITE_AURA_COLOR = 0xffe066;

/** The short-lived hull tag an elite carries while it lives (AC4/AC5). */
export const ELITE_TAG_TEXT = 'ELITE';

/** The elite tag's text colour (white on a black badge, legible desaturated). */
export const ELITE_TAG_TEXT_COLOR = '#ffffff';

/** The elite tag's badge background (a filled shape, not hue, carries it). */
export const ELITE_TAG_BACKGROUND_COLOR = '#000000';

/** The tag's vertical offset above the hull centre (px), scaled by size. */
export const ELITE_TAG_OFFSET_FACTOR = 1.35;

/** Read-only structural view of a live elite decoration (test/telemetry seam). */
export interface EliteDecorationState {
  /** Aura + rim rings currently drawn (`0` once the elite dies). */
  readonly rings: number;
  /** Tag text (`''` before an elite is decorated). */
  readonly tagText: string;
  /** Whether the tag is currently visible. */
  readonly tagVisible: boolean;
  /** Tag offset above the hull centre (px); `0` before it exists. */
  readonly tagOffsetY: number;
}

/**
 * A body rendered from a **pre-baked shared frame** (a texture atlas).
 *
 * Returned by {@link BaseEnemy.bakedBodyFrame} by subclasses that render from a
 * shared palette instead of a per-silhouette bake (currently the asteroid
 * palette, `src/utils/asteroidTextures.ts`). The entity renders as one plain
 * `Image` pointing at the frame, so every instance shares the atlas texture and
 * Phaser batches them into a single texture bind.
 */
export interface BakedBodyFrame {
  /** Texture key of the shared atlas. */
  readonly textureKey: string;
  /** Frame name inside that atlas. */
  readonly frame: string;
  /** On-screen width (px) — the cell scaled to the entity's own size. */
  readonly displayWidth: number;
  /** On-screen height (px). */
  readonly displayHeight: number;
}

/**
 * Minimal shared config fields accepted by every regular enemy subclass.
 * Type-specific fields (burst count, pause duration, etc.) live on the
 * subclass's config type.
 */
export interface BaseEnemyConfig {
  /** Position within the formation. */
  formationOffset: FormationOffset;
  /** Entity visual half-size in px. */
  size?: number;
  /** Body colour (hex number). */
  color?: number;
  /** Bullet colour (hex number). */
  bulletColor?: number;
  /** Bullet radius in px. */
  bulletSize?: number;
  /** Bullet speed in px/s. */
  bulletSpeed?: number;
  /**
   * Bullet lifetime in seconds (bullets wrap and expire; AH-0MU960UTE001PTV0).
   * Defaults to 1.5 s when omitted.
   */
  bulletLifetime?: number;
  /** Minimum milliseconds between fire attempts. */
  fireInterval?: number;
  /** Probability that a fire cycle produces a shot (0–1). */
  shotProbability?: number;
  /** Burst / radial-spoke count (shared weapon-host field). */
  burstCount?: number;
  /**
   * Hit points before the enemy is destroyed (data-driven; AH-0MUI820PM0038HS2).
   * Defaults to `1` so every single-hit archetype is unchanged.
   */
  health?: number;
  /**
   * Remaining enemy force-field hits at spawn (epic AH-0MVJ8W4GE007OMNT AC2;
   * AH-0MVM8GUZG008AWSU). The count is resolved once by the pure
   * `enemyForceFieldHits(level, config)` helper and threaded through the
   * spawn path — the entity never evaluates the level curve itself.
   *
   * Defaults to `0` (unshielded), so an entity constructed without a field is
   * byte-for-byte today's behaviour: `health` is the only thing a hit touches.
   */
  forceFieldHits?: number;
  /**
   * Whether this enemy is aware of the playfield seam (AH-0MV9G3DZ9003P7P8).
   * Absent resolves to `true` — seam-awareness is the default — while the
   * classic arcade exclusions (`march`, `centipede`) carry an explicit
   * `false`. Scenes must read the resolved {@link BaseEnemy.wrapAware}
   * accessor rather than re-parsing the raw config.
   */
  wrapAware?: boolean;
  /** Random-number generator (defaults to `Math.random`). */
  rng?: () => number;
  /**
   * Bullet movement pattern (AH-0MXC4421N000KJ76): the shared
   * `MovementComponent` pattern that drives this enemy's fired bullets
   * (`constant` by default → the shipped straight line). Firing methods pass
   * it, seeded from the entity's own `rng`, onto each bullet's `movement`
   * handle so a bullet can weave/sine without a second movement engine.
   */
  bulletMovement?: BulletMovementSpec;
  /**
   * Shared movement-path layer (AH-0MXCE29Y80029ADH): one path, or a list of
   * paths, from the shared movement-path vocabulary
   * (`src/scenes/core/movementPaths.ts`). Every formation-positioning scene
   * adds the path offset on top of the base drift via `advanceMovementPath`,
   * and the per-entity run is seeded once here from {@link rng}. Absent = no
   * path layer (today's behaviour byte-for-byte).
   */
  movementPath?: MovementPathSpec | readonly MovementPathSpec[];
}

/**
 * Movement-component wiring supplied by a concrete archetype
 * (AH-0MXCF2Q1F0054NCU).
 *
 * Passed as the optional fifth `super()` argument rather than through
 * `BaseEnemyConfig` because the pre-seed context can reference
 * archetype-only constructor arguments (the Swarm's cluster index) that no
 * shared config field carries.
 */
export interface EnemyMovementSetup {
  /**
   * Archetype key used to resolve the default component from the shared
   * {@link ARCHETYPE_MOVEMENT_IDS} map (e.g. `'scout'`).
   */
  archetype: string;
  /**
   * Explicit component id (from the archetype's `movementId` config field)
   * overriding the archetype default.
   */
  id?: string;
  /**
   * Deterministic pre-seed context merged into the component state before
   * it seeds — the values only this entity knows (a Phaser's offset-derived
   * orbit phase, a Diver's configured pause/dive tuning, a Swarm's cluster
   * index). It lets the component stay faithful without an extra rng draw.
   */
  seed?: MovementState;
}

/**
 * Abstract base for all regular (non-Boss) enemy entities.
 *
 * Extends `Phaser.GameObjects.Container` directly — Phaser 3 requires
 * Container inheritance for display-list children.
 */
export abstract class BaseEnemy extends Phaser.GameObjects.Container {
  // ── Shared state (declared here, initialised in subclass constructors) ─

  /** Whether the enemy is currently alive (not yet destroyed). */
  protected _alive = true;

  /** Whether the enemy is allowed to fire. */
  protected _shootEnabled = false;

  /** Timestamp of the last fire attempt (ms). */
  protected _lastFireTime = 0;

  /** Whether a two-phase fire telegraph is currently in progress. */
  protected _isTelling = false;

  /** Clock value when the current fire telegraph started. */
  protected _tellStartTime = 0;

  /**
   * Shared weapon-layer cadence state (AH-0MXCCKK16008EMUC variety pass):
   * radial volley counter and coordinated staggered-burst cursor. Read and
   * written only through the bridged `EnemyWeaponCadence` host.
   */
  protected _weaponVolleyIndex = 0;
  protected _weaponBurstRemaining = 0;
  protected _weaponNextBurstShotTime = 0;
  protected _weaponBurstBaseSpread = 0;

  /** Configured burst / radial-spoke count (defaults to 1). */
  protected readonly _burstCount: number;

  /** Position within the formation, assigned from config. */
  protected readonly formationOffset: FormationOffset;

  // ── Graphics (shared across all regular enemies) ────────────────────

  /** Body rendering layer — unique shape drawn by each subclass. */
  protected readonly bodyGraphics: Phaser.GameObjects.Graphics;

  /**
   * The baked body sprite that is actually rendered, or `null` when the scene
   * cannot bake textures (stub/headless scenes) and {@link bodyGraphics} is
   * attached to this container instead (AH-0MW2IRYAH0055WCN).
   *
   * The body silhouette never changes after construction, so it is baked once
   * per distinct silhouette into a cached canvas texture and drawn as one
   * batched sprite instead of re-walking and re-tessellating a Graphics
   * command buffer on every frame — see `src/utils/enemyBodyTextures.ts`.
   */
  protected bodyImage: Phaser.GameObjects.Image | null = null;

  /** Separate explosion particle layer. */
  protected readonly explosionGraphics: Phaser.GameObjects.Graphics;

  /**
   * Shared enemy force-field bubble layer (epic AH-0MVJ8W4GE007OMNT AC3,
   * AH-0MVM8GW7W004SI0E). Drawn by the shared
   * `drawEnemyForceFieldBubble` helper so the game and every gym render the
   * barrier identically; cleared once the field breaks.
   */
  protected readonly forceFieldGraphics: Phaser.GameObjects.Graphics;

  /** Live particle-explosion handles (SHUTDOWN-safe teardown in destroy()). */
  protected readonly explosionHandles: ExplosionHandle[] = [];

  // ── Common config fields (with shared defaults) ────────────────────

  /** Entity visual half-size in px. */
  protected readonly _size: number;

  /** Body colour (hex number). */
  protected readonly _color: number;

  /** Bullet colour (hex number). */
  protected readonly _bulletColor: number;

  /** Bullet radius in px. */
  protected readonly _bulletSize: number;

  /** Bullet speed in px/s. */
  protected readonly _bulletSpeed: number;

  /** Bullet lifetime in seconds (wrap + expiry; AH-0MU960UTE001PTV0). */
  protected readonly _bulletLifetime: number;

  /** Configured bullet movement pattern (`undefined` → visual identity default). */
  protected readonly _bulletMovement: BulletMovementSpec | undefined;

  /** Minimum milliseconds between fire attempts. */
  protected readonly _fireInterval: number;

  /** Probability that a fire cycle produces a shot (0–1). */
  protected readonly _shotProbability: number;

  /**
   * Remaining hit points before destruction (data-driven). Initialised from
   * `config.health` and decremented by {@link takeDamage}; defaults to `1`.
   */
  protected _health: number;

  /**
   * The configured hit pool this hull spawned with (`config.health`, default
   * `1`). Read-only after construction, unlike {@link _health}: consumers read
   * it as the hull's authored size (a one-hit chaff versus a multi-hit elite).
   * It no longer gates the hex matchup charge — every enemy in a hex honours
   * the strength/weakness rule, chaff included (AH-0MXB0M3JA008X1X2, which
   * supersedes the AH-0MWL5376H001WJFZ Q2 scope guard). Never decremented:
   * the remaining hull is {@link _health} and the remaining barrier is
   * {@link _forceFieldHits}.
   */
  protected readonly _maxHealth: number;

  /**
   * Remaining force-field hits (epic AH-0MVJ8W4GE007OMNT AC2). Absorbed
   * before the hull: {@link takeDamage} decrements this while it is above
   * zero and only then touches {@link _health}. Initialised from
   * `config.forceFieldHits` (default `0` = unshielded) so no entity gains a
   * field by accident.
   */
  protected _forceFieldHits: number;

  /**
   * Field hits at full strength (the value the entity spawned with), used to
   * brighten the shared bubble ring with the remaining hits. `0` for an
   * unshielded enemy.
   */
  protected _forceFieldMaxHits: number;

  /**
   * Whether the shared force-field bubble is currently drawn. Mirrors the
   * helper's return value so tests/consumers can read the bubble state
   * without pixel assertions.
   */
  protected _forceFieldBubbleDrawn = false;

  /**
   * Latches `true` on the hit that spends the last field hit and never flips
   * back — the single, exactly-once "field broke" signal shared by every
   * consumer (feedback, audio, scenes).
   */
  protected _forceFieldBroken = false;

  /**
   * Whether the most recent {@link takeDamage} hit was absorbed by the force
   * field rather than the hull. `false` for unshielded enemies and after the
   * field has broken.
   */
  protected _lastHitAbsorbed = false;

  /** Random-number generator. */
  protected readonly _rng: () => number;

  /**
   * Live view of this enemy's registered movement component, or `null` for
   * archetypes that keep their own `applyFormationPosition` override
   * (AH-0MXCF2Q1F0054NCU).
   */
  private _movementHandle: MovementHandle | null = null;

  /**
   * This entity's shared movement-path run (AH-0MXCE29Y80029ADH), seeded once
   * from `config.movementPath` through the seeded rng, or `undefined` when
   * the entity carries no path.
   */
  private readonly _movementPathRun?: MovementPathRun;

  /**
   * Resolved seam-awareness flag (AH-0MV9G3DZ9003P7P8): `true` unless the
   * config explicitly opts out. This is the one value scenes read through the
   * {@link wrapAware} accessor — no duplicated parsing anywhere else.
   */
  protected readonly _wrapAware: boolean;

  /**
   * The elite behaviour this spawn carries (AH-0MWU665XK000ZT4S), resolved
   * from `config.eliteBehaviour`; `undefined` for an ordinary enemy. The
   * shared kill finalisation reads it through the {@link eliteBehaviour}
   * accessor to dispatch the one bounded death behaviour.
   */
  protected _eliteBehaviour: EliteBehaviour | undefined = undefined;

  /**
   * The elite aura + rim layer (AH-0MWU666IS008JOR3 AC5). Created lazily when
   * the shared spawn seam elevates this hull; drawn as two concentric rings so
   * the treatment reads in a grayscale render, never by colour alone.
   */
  protected _eliteGraphics: Phaser.GameObjects.Graphics | null = null;

  /**
   * The short-lived `ELITE` tag that tracks the hull (AC4). A container child,
   * so it follows the enemy's position automatically and is hidden with the
   * body the instant the elite dies.
   */
  protected _eliteTag: Phaser.GameObjects.Text | null = null;

  /** Whether the elite aura/tag are currently drawn. */
  protected _eliteDecorationActive = false;

  /**
   * The transient outward burst a `splitter` elite's child leaves the wreck
   * with (AH-0MWZERK75006FD3B), or `undefined` for every other spawn. The
   * shared `eliteMechanics` dispatcher seeds it through
   * {@link setEliteSplitBurst}; each scene's existing position pass adds its
   * `stepEliteSplitBurst` offset to the slot it already derives, so the
   * impulse needs no movement class and no per-scene copy.
   */
  protected _eliteSplitBurst: EliteSplitBurstState | undefined = undefined;

  // ── Abstract method: pattern name for explosion VFX ────────────────

  /**
   * Returns the VFX pattern name used by `spawnExplosionParticles` for
   * this enemy type (e.g. `'scout'`, `'diver'`, `'tank'`, `'phaser'`, `'swarm'`).
   */
  protected abstract getExplosionPatternName(): string;

  // ── Constructor ────────────────────────────────────────────────────

  /**
   * Create the shared base. Subclasses call `super()` with `scene, x, y, config`
   * then set up their type-specific fields and graphics.
   *
   * @param scene — Phaser scene
   * @param x — initial x position
   * @param y — initial y position
   * @param config — shared config fields (type-specific fields are subclass-only)
   * @param movement — optional movement-component wiring; omit for archetypes
   *   that keep their own formation seam
   */
  constructor(
    scene: Phaser.Scene,
    x: number,
    y: number,
    config: BaseEnemyConfig,
    movement?: EnemyMovementSetup,
  ) {
    super(scene, x, y);

    this.formationOffset = config.formationOffset;
    this._size = config.size ?? 16;
    this._color = config.color ?? 0x000000;
    this._bulletColor = config.bulletColor ?? 0xffffff;
    this._bulletSize = config.bulletSize ?? 3;
    this._bulletSpeed = config.bulletSpeed ?? 100;
    this._bulletLifetime = config.bulletLifetime ?? 1.5;
    this._bulletMovement = config.bulletMovement;
    this._fireInterval = config.fireInterval ?? 937.5;
    this._shotProbability = config.shotProbability ?? 1.0;
    this._burstCount = config.burstCount ?? 1;
    this._health = config.health ?? 1;
    this._maxHealth = this._health;
    this._forceFieldHits = sanitiseForceFieldHits(config.forceFieldHits);
    this._forceFieldMaxHits = this._forceFieldHits;
    this._wrapAware = config.wrapAware ?? true;
    this._rng = config.rng ?? Math.random;

    // Shared movement-path layer (AH-0MXCE29Y80029ADH): seeded once from the
    // entity's own seeded rng in spec order, so two seeded runs replay
    // identically and an entity with no path draws nothing.
    this._movementPathRun = config.movementPath
      ? createMovementPathRun(config.movementPath, this._rng)
      : undefined;

    // Movement-component seam (AH-0MXCF2Q1F0054NCU): resolve the archetype's
    // component (an explicit config override wins) and create its per-entity
    // registration now, so the subclass's own construction draws stay in the
    // same order they always were.
    if (movement) {
      const id = movement.id ?? movementComponentIdForArchetype(movement.archetype);
      if (!id) {
        throw new Error(
          `BaseEnemy: no movement component registered for archetype "${movement.archetype}"`,
        );
      }
      this._movementHandle = ENEMY_MOVEMENT_REGISTRY.create(
        id,
        this._rng,
        movement.seed,
      );
    }

    // Shared graphics — created here but NOT added to the container.
    // Each subclass adds them in the correct render order (body first,
    // then explosion) to preserve the original visual layering.
    this.bodyGraphics = scene.add.graphics();
    this.explosionGraphics = scene.add.graphics();
    this.explosionGraphics.setDepth(2);
    this.forceFieldGraphics = scene.add.graphics();
  }

  /**
   * The enemy's drawn body silhouette layers, in render order.
   *
   * These are the `Graphics` objects the subclass drew in `_drawBody()` and
   * they remain readable after the body is baked into a texture
   * (AH-0MW2IRYAH0055WCN): they are the record the baked sprite was produced
   * from, and the place tests assert the drawn commands and styles on. Only
   * when the scene cannot bake textures are they rendered directly.
   */
  get bodyLayers(): readonly Phaser.GameObjects.Graphics[] {
    return [this.bodyGraphics];
  }

  /**
   * Adds the shared body + explosion graphics to this container in the
   * canonical render order (body first, explosion second). Subclasses
   * with extra graphics layers call this before adding their own layers.
   */
  protected addSharedGraphics(): void {
    this.bodyGraphics.setDepth(1);
    this._addStaticBodyLayer([this.bodyGraphics]);
    // The force-field bubble sits over the hull (depth between body and
    // explosion) so a shielded enemy always reads "barrier around ship".
    this.forceFieldGraphics.setDepth(1.5);
    this.add(this.forceFieldGraphics);
    this.add(this.explosionGraphics);
    this._drawForceFieldBubble();
  }

  /**
   * Attaches the enemy's **static** body layer(s) to this container.
   *
   * The silhouette is drawn once by the subclass into `sources` and then baked
   * into a cached canvas texture (AH-0MW2IRYAH0055WCN), so the per-frame cost
   * is one batched sprite draw instead of a full Graphics pipeline pass. When
   * the scene cannot bake textures the `Graphics` layers are attached directly
   * — byte-for-byte the pre-change rendering.
   *
   * @param sources — the static `Graphics` layers that make up the body, in
   *   render order (their command buffers are baked as one composite)
   */
  protected _addStaticBodyLayer(
    sources: readonly Phaser.GameObjects.Graphics[],
  ): void {
    const scene = this.scene as Phaser.Scene | undefined;
    const sharedFrame = this.bakedBodyFrame();
    if (sharedFrame && scene) {
      const image = scene.add.image(
        0,
        0,
        sharedFrame.textureKey,
        sharedFrame.frame,
      );
      image.setDisplaySize(sharedFrame.displayWidth, sharedFrame.displayHeight);
      image.setDepth(1);
      this.add(image);
      this.bodyImage = image;
      // The drawn silhouette is kept as the record (tests/debug) but is never
      // rendered again; the shared atlas frame is what is drawn.
      for (const source of sources) source.removeFromDisplayList();
      return;
    }
    const baked = bakeEnemyBodyTexture(
      scene,
      sources,
      enemyBodyExtent(this._size),
    );
    if (!baked || !scene) {
      for (const source of sources) this.add(source);
      return;
    }
    const image = scene.add.image(0, 0, baked.key);
    image.setDepth(1);
    this.add(image);
    this.bodyImage = image;
    // The bake sources are kept alive (they are the silhouette's record and
    // subclasses still address them) but never rendered again.
    for (const source of sources) source.removeFromDisplayList();
  }

  /**
   * Body frame from a **shared, pre-baked atlas**, or `null` (the default) to
   * bake this entity's own drawn silhouette via
   * {@link bakeEnemyBodyTexture}.
   *
   * Overridden by subclasses whose silhouettes come from a bounded shared
   * palette (the asteroid field, AH-0MW5088LA007XYQM): rendering every instance
   * from one texture means one texture bind for the whole field instead of one
   * texture per unique silhouette, and it never consumes the per-silhouette
   * `MAX_BAKED_ENEMY_BODY_TEXTURES` budget.
   */
  protected bakedBodyFrame(): BakedBodyFrame | null {
    return null;
  }

  // ── Force-field bubble (AC3, AH-0MVM8GW7W004SI0E) ──────────────────

  /**
   * Re-draws the shared enemy force-field bubble layer from the current field
   * state, delegating the drawing to `drawEnemyForceFieldBubble`. Called when
   * the shared layers are attached and after every absorbed hit, so the ring
   * dims as the field is spent.
   */
  protected _drawForceFieldBubble(): void {
    this._forceFieldBubbleDrawn = drawEnemyForceFieldBubble(
      this.forceFieldGraphics,
      { x: 0, y: 0 },
      this._size,
      this._forceFieldHits,
      this._forceFieldMaxHits,
    );
  }

  /**
   * Removes the bubble layer without destroying it (field broken or enemy
   * destroyed). The graphics object is reused if the enemy is re-drawn.
   */
  protected _clearForceFieldBubble(): void {
    this._forceFieldBubbleDrawn = false;
    this.forceFieldGraphics.clear();
  }

  /**
   * Runs the once-per-field **break** feedback (AC3): clears the bubble and
   * plays the distinct break flash + registered audio cue. Called from
   * {@link takeDamage} on the hit that spends the last field hit, so the
   * game and every gym (all routed through the same `takeDamage()` seam) get
   * identical feedback.
   */
  protected _breakForceField(): void {
    this._clearForceFieldBubble();
    const scene = this.scene as Phaser.Scene | undefined;
    if (!scene) return;
    const bubbleRadius =
      (this._size / 2) * ENEMY_FORCE_FIELD_RADIUS_FACTOR;
    spawnEnemyForceFieldBreakFlash(scene, this.x, this.y, {
      radius: bubbleRadius * ENEMY_FORCE_FIELD_BREAK_RADIUS_FACTOR,
    });
    playEnemyForceFieldBreakSound();
  }

  // ── Subclass hook: draw unique body shape ──────────────────────────

  /**
   * Each subclass overrides this to draw its unique body shape
   * (chevron, dart, hexagon, ring, diamond). Called once during
   * construction and optionally re-called if the body needs redrawing.
   */
  protected abstract _drawBody(): void;

  // ── Shared lifecycle ───────────────────────────────────────────────

  /**
   * Mark this enemy as destroyed: set alive flag, hide body, trigger explosion.
   * This is the single entry point for destruction — the scene calls it
   * when the enemy collides with a player bullet. Subclasses may override
   * `hideBody()` to hide type-specific graphics.
   */
  destroySelf(scale = 1): void {
    if (!this._alive) return;
    // Pre-destruction seam (AH-0MWZERK75006FD3B): the owning scene applies the
    // elite's on-death behaviour here — on the lethal blow, while the hull is
    // still visible — so a `splitter`'s children visibly burst out of the
    // doomed elite and the hull then explodes. A structural optional call: a
    // host without the seam (test doubles, non-combat scenes) is unchanged.
    this._notifyBeforeDestroy();
    this.destroySilently();
    this.playExplosion(scale);
  }

  /**
   * The shared destruction-audio seam (`playDestructionAudio?()`), consumed by
   * `PlayScene` and every gym through the shared combat core
   * (AH-0MXCCKKOS005GRWU, parent AH-0MXBYUK0W004CJVD AC4).
   *
   * Resolves this enemy's configured weapon id (data-driven from the CSV, or
   * the legacy archetype fallback) and hands it, with the archetype, to the
   * centralised audio mapping (`audio/enemyDestructionAudio`) so the kill
   * plays the right destruction family — mine/seeker/laser for the net-new
   * weapons, the existing Diver/Boss cues, or the generic fallback. No scene
   * branches on archetype or weapon, so the game and every gym sound
   * identically.
   */
  playDestructionAudio(context?: EnemyDestructionAudioContext): void {
    const weaponId =
      context?.weaponId ?? resolveEnemyFireWeapon(this.archetype).id;
    playEnemyDestructionSound({
      archetype: context?.archetype ?? this.archetype,
      weaponId,
    });
  }

  /**
   * Mark this enemy as destroyed **without** its own explosion VFX.
   *
   * This is the shared "removed from play, no reward" seam for callers that
   * play their own burst at the same position — currently the mini-boss death
   * sweep (`spawnMiniBossDeathSweep`, AH-0MVROELN600410GP), whose staggered
   * cascade would otherwise be doubled by every swept enemy exploding twice.
   * It does exactly what {@link destroySelf} does minus the particles: alive
   * flag cleared, body hidden, force-field bubble cleared. It never awards
   * score, drops or telemetry — that only happens in the scene's kill path.
   */
  destroySilently(): void {
    if (!this._alive) return;
    this._alive = false;
    this.hideBody();
    // The elite's aura and tag are part of the hull's read: they disappear on
    // the lethal hit, exactly when the enemy dies (AH-0MWU666IS008JOR3 AC4).
    this._hideEliteDecoration();
    // A destroyed enemy never leaves its barrier hovering in the arena —
    // cleared here so every subclass (including those overriding hideBody) is
    // covered.
    this._clearForceFieldBubble();
  }

  /**
   * Hook for subclasses to hide body graphics on destruction.
   * The default implementation hides `bodyGraphics` and the baked body sprite.
   */
  protected hideBody(): void {
    this.bodyGraphics.setAlpha(0);
    this.bodyImage?.setAlpha(0);
  }

  /**
   * Play the destruction explosion animation.
   * Audio is played by the scene at destruction time, not here
   * (design doc §7).
   *
   * @param scale — explosion geometry scale factor (1 = normal; the wave
   *   time-limit penalty uses 10, AH-0MU7JTG9R002ZWA6).
   */
  playExplosion(scale = 1): void {
    // Belt-and-braces null-scene guard (AH-0MTPLHLZ3006MOC4): a destroyed
    // display-list child has `scene === undefined`; animating it here would
    // dereference undefined. Normal single-run destruction keeps the old
    // behaviour exactly (the guard never triggers on a live object).
    if (!this.scene) return;
    const scene = this.scene as Phaser.Scene;
    const handle = spawnExplosionParticles(
      scene,
      this.x,
      this.y,
      this._color,
      this._size,
      { patterns: resolvePatterns(this.getExplosionPatternName()), scale, kind: 'enemy' },
    );
    if (handle) this.explosionHandles.push(handle);
  }

  /**
   * Apply one hit of damage. The **force field absorbs hits before the hull**
   * (epic AH-0MVJ8W4GE007OMNT AC2): while the field carries hits, this
   * decrements the field, leaves `health` untouched, reports the hit as
   * absorbed and keeps the enemy alive — yet still returns the remaining
   * **hull** health so every existing caller keeps working unchanged. The hit
   * that spends the last field hit is the last absorbed hit and latches
   * {@link forceFieldBroken} exactly once.
   *
   * Only once the field is down does the hull take damage as before:
   * {@link _health} is decremented and {@link destroySelf} runs on the last
   * hit point, so the shared player-bullet collision path finalises the kill
   * exactly once on the lethal blow. A hit against an already-destroyed enemy
   * is a no-op.
   *
   * Every player damage source (bullet, damage-budget beam, AOE, Smart Bomb, Orbital
   * Strike, Frenzy bonus hits) already routes through this single seam, so the
   * field depletes identically for all of them — there is no parallel damage
   * path.
   *
   * @returns the remaining hit points after this hit (`0` when destroyed).
   */
  takeDamage(): number {
    if (!this._alive) return 0;
    if (this._forceFieldHits > 0) {
      this._forceFieldHits -= 1;
      this._lastHitAbsorbed = true;
      if (this._forceFieldHits === 0) {
        this._forceFieldBroken = true;
        this._breakForceField();
      } else {
        // The barrier survived: redraw so its brightness tracks the spent hit.
        this._drawForceFieldBubble();
      }
      return this._health;
    }
    this._lastHitAbsorbed = false;
    this._health -= 1;
    if (this._health <= 0) {
      this._health = 0;
      this.destroySelf();
    }
    return this._health;
  }

  /**
   * Hands this hull to its scene's pre-destruction seam, if it has one
   * (AH-0MWZERK75006FD3B). Called from {@link destroySelf} before the body is
   * hidden, so an elite's children spawn from a still-visible wreck.
   */
  private _notifyBeforeDestroy(): void {
    const host = this.scene as unknown as
      | { onEnemyBeforeDestroyed?: (enemy: unknown) => void }
      | undefined;
    host?.onEnemyBeforeDestroyed?.(this);
  }

  /**
   * Seats the transient outward burst a `splitter` elite's child leaves the
   * wreck with (AH-0MWZERK75006FD3B). Set only by a scene's
   * `spawnEliteSplitChild` seam, from the state the shared dispatcher created,
   * so the geometry is never re-derived per scene.
   *
   * @param burst — the deterministic burst state for this child.
   */
  setEliteSplitBurst(burst: EliteSplitBurstState): void {
    this._eliteSplitBurst = burst;
  }

  /**
   * The live outward burst of a `splitter` elite's child, or `undefined` for
   * every other spawn. The scene's position pass reads it once per frame
   * through `stepEliteSplitBurst`.
   */
  get eliteSplitBurst(): EliteSplitBurstState | undefined {
    return this._eliteSplitBurst;
  }

  /**
   * Whether this enemy is aware of the playfield seam (AH-0MV9G3DZ9003P7P8).
   * The single resolved accessor every scene reads; an absent config resolves
   * to `true` (seam-awareness is the default) and only the explicit seed
   * exclusions (`march`, `centipede`) carry `false`.
   */
  get wrapAware(): boolean {
    return this._wrapAware;
  }

  /**
   * This entity's shared movement-path run (AH-0MXCE29Y80029ADH), or
   * `undefined` when it carries no path. Scenes read it in their positioning
   * pass and add `advanceMovementPath(run, dt)` to the formation base.
   */
  get movementPathRun(): MovementPathRun | undefined {
    return this._movementPathRun;
  }

  /** Remaining hit points before destruction. */
  get health(): number {
    return this._health;
  }

  /**
   * The elite behaviour this spawn carries (AH-0MWU665XK000ZT4S), or
   * `undefined` for an ordinary enemy. A per-spawn elevation: the shared
   * spawn seam sets it only for the wave's elite, so the shared kill
   * finalisation can dispatch exactly one bounded death behaviour.
   */
  get eliteBehaviour(): EliteBehaviour | undefined {
    return this._eliteBehaviour;
  }

  /**
   * Marks this spawn as the wave's elite, once, through the shared spawn seam
   * (`createEnemyFromConfig`) — never by a scene writing the field directly.
   * The shared kill finalisation reads the resolved value and dispatches the
   * one bounded death behaviour (`_applyEliteDeathBehaviour`).
   *
   * @param behaviour — the authored behaviour the spawn carries.
   */
  setEliteBehaviour(behaviour: EliteBehaviour): void {
    this._eliteBehaviour = behaviour;
    this._attachEliteDecoration();
  }

  /**
   * Structural view of the elite decoration (AH-0MWU666IS008JOR3 AC4/AC5).
   *
   * Exposed so tests and telemetry can read the legibility cues without pixel
   * sampling: the ring count is the shape cue that survives a grayscale
   * render, and the tag's text/offset prove it tracks the hull.
   */
  get eliteDecoration(): EliteDecorationState {
    return {
      rings: this._eliteDecorationActive ? ELITE_AURA_RING_COUNT : 0,
      tagText: this._eliteTag?.text ?? '',
      tagVisible: this._eliteTag?.visible ?? false,
      tagOffsetY: this._eliteTag?.y ?? 0,
    };
  }

  /**
   * Draws the elite aura + rim and creates the hull-tracking `ELITE` tag once
   * (AH-0MWU666IS008JOR3 AC4/AC5). Idempotent: a second elevation (never
   * expected through the shared spawn seam) does not stack layers.
   */
  protected _attachEliteDecoration(): void {
    if (this._eliteDecorationActive) return;
    const scene = this.scene as Phaser.Scene | undefined;
    if (!scene) return;

    const graphics = scene.add.graphics();
    graphics.setDepth(0.5);
    graphics.lineStyle(2, ELITE_AURA_COLOR, 0.9);
    const ringCount: number = ELITE_AURA_RING_COUNT;
    for (let ring = 0; ring < ringCount; ring += 1) {
      const span = ELITE_AURA_OUTER_RADIUS_FACTOR - ELITE_AURA_INNER_RADIUS_FACTOR;
      const factor =
        ringCount <= 1
          ? ELITE_AURA_OUTER_RADIUS_FACTOR
          : ELITE_AURA_INNER_RADIUS_FACTOR + (span * ring) / (ringCount - 1);
      graphics.strokeCircle(0, 0, this._size * factor);
    }
    this.add(graphics);
    this._eliteGraphics = graphics;

    const tag = scene.add
      .text(0, -this._size * ELITE_TAG_OFFSET_FACTOR - 8, ELITE_TAG_TEXT, {
        fontFamily: 'monospace',
        fontSize: '10px',
        color: ELITE_TAG_TEXT_COLOR,
        backgroundColor: ELITE_TAG_BACKGROUND_COLOR,
        padding: { x: 3, y: 1 },
      })
      .setOrigin(0.5);
    tag.setDepth(3);
    this.add(tag);
    this._eliteTag = tag;
    this._eliteDecorationActive = true;
  }

  /** Hides the elite decoration the instant the hull dies (AC4). */
  protected _hideEliteDecoration(): void {
    if (!this._eliteDecorationActive) return;
    this._eliteDecorationActive = false;
    this._eliteGraphics?.clear();
    this._eliteGraphics?.setVisible(false);
    this._eliteTag?.setVisible(false);
  }

  /**
   * The configured hit pool this hull spawned with (read-only). Used by the
   * shared hex-matchup charge to leave chaff (`health` = 1) at today's damage
   * under every verdict.
   */
  get maxHealth(): number {
    return this._maxHealth;
  }

  /**
   * Remaining force-field hits (read-only; `0` when unshielded or broken).
   * The field absorbs hits before the hull — see {@link takeDamage}.
   */
  get forceFieldHits(): number {
    return this._forceFieldHits;
  }

  /** Whether this enemy still carries a force field (`forceFieldHits > 0`). */
  get hasForceField(): boolean {
    return this._forceFieldHits > 0;
  }

  /**
   * Whether the shared enemy force-field bubble is currently drawn (AC3).
   * True while the field is up, false once it breaks or the enemy is
   * destroyed.
   */
  get forceFieldBubbleVisible(): boolean {
    return this._forceFieldBubbleDrawn;
  }

  /** Whether the most recent hit was absorbed by the force field. */
  get lastHitAbsorbed(): boolean {
    return this._lastHitAbsorbed;
  }

  /**
   * Whether the force field has been broken. Latches `true` on the hit that
   * spends the last field hit and never flips back.
   */
  get forceFieldBroken(): boolean {
    return this._forceFieldBroken;
  }

  /** Hit radius for collision detection. */
  getHitRadius(): number {
    return Math.ceil(this._size / 2 + HIT_RADIUS_BUFFER_PX);
  }

  /**
   * Creates the per-bullet movement handle for a shot this enemy fires
   * (AH-0MXC4421N000KJ76).
   *
   * The pattern resolves from the entity's configured `bulletMovement`
   * (which wins) or the identity's `movement` default; an absent spec returns
   * `undefined` so the bullet keeps the shipped `constant` straight line and
   * no rng is drawn. A seeded pattern seeds its phase from this entity's own
   * `rng` (AC5), so a seeded run replays identically.
   */
  protected createBulletMovementHandle(
    vx: number,
    vy: number,
    visual?: { movement?: BulletMovementSpec },
  ): BulletMovementHandle | undefined {
    const spec = this._bulletMovement ?? visual?.movement;
    if (spec === undefined) return undefined;
    return createBulletMovement(spec, { vx, vy }, this._rng);
  }

  /**
   * The archetype's bullet colour. Read by shared behaviours that fire through
   * the scene's enemy-bullet seam (the volatile elite death burst,
   * AH-0MWU665XK000ZT4S) so their shots carry the hull's own identity.
   */
  get bulletColor(): number {
    return this._bulletColor;
  }

  /** Whether the body graphics is currently visible. */
  get bodyVisible(): boolean {
    return this.bodyGraphics.alpha > 0 && this.bodyGraphics.visible;
  }

  /** Whether the enemy is alive. */
  get alive(): boolean {
    return this._alive;
  }

  /**
   * The enemy archetype key (e.g. `'scout'`, `'diver'`, `'asteroid'`).
   *
   * Matches the `enemyKey` used by the scene/formation data and is exposed
   * for read-only consumers such as the bot snapshot builder
   * (`src/ai/botSnapshot.ts`). Concrete subclasses override it with their
   * canonical key; an unknown subclass falls back to `'unknown'` so the
   * value is always a string.
   */
  get archetype(): string {
    return 'unknown';
  }

  // ── Mineral accounting (AH-0MUBVGI62004ED9Q) ─────────────────────

  /** Number of minerals this enemy has absorbed. */
  private _mineralCount = 0;

  /** Number of minerals this enemy has absorbed (for tests/scene wiring). */
  get mineralCount(): number {
    return this._mineralCount;
  }

  /**
   * Absorb one mineral, adding its worth to the tracked count. `value` is the
   * mineral's value — 1 for an ordinary dot, `MINERAL_DEPOSIT_VALUE` (10) for
   * a red deposit (AH-0MVJ79739008396I) — so absorbing a deposit is
   * equivalent to absorbing ten single minerals and the enemy's own later
   * re-drop resolves at the deposit threshold. Asteroids override this as a
   * no-op — they are excluded from mineral collection.
   *
   * @param value — minerals the absorbed collectable is worth (defaults 1).
   */
  collectMineral(value = 1): void {
    this._mineralCount += value;
  }

  /**
   * Number of minerals to re-drop when this enemy is destroyed — the
   * collected count plus a random additive bonus drawn from
   * [`mineralRedropBonusMin`, `mineralRedropBonusMax`] (defaults
   * 0.25–1.25), rounded to the nearest integer and multiplied by
   * `MINERAL_DROP_MULTIPLIER` (parent AH-0MWB9LCED004K67Y). The result may
   * exceed the collected count (there is no upper cap); an enemy that
   * collected nothing still draws the bonus and may occasionally drop
   * minerals (when `round(bonus) × 2` is 2).
   *
   * @param rng — random-number generator (defaults to `Math.random`);
   *   injected by tests for deterministic bounds checking. Exactly one
   *   draw is taken per call.
   */
  mineralRedropCount(rng: () => number = Math.random): number {
    const rules = loadRules();
    // The doubled-count formula lives in the Phaser-free
    // `src/core/mineralPayout.ts` module so the headless arena can model the
    // exact same rule (AH-0MWT5CQMH004ZXQK). The bonus bounds stay injectable
    // so a live gym rules edit still applies.
    return resolveMineralRedropCount(
      this._mineralCount,
      rng,
      rules.mineralRedropBonusMin,
      rules.mineralRedropBonusMax,
    );
  }

  /**
   * Spawn the re-dropped minerals scattered at the explosion site. Each drop
   * lands within {@link MINERAL_REDROP_SCATTER_RADIUS} px of `(x, y)`. Returns
   * the spawned minerals, or an empty array when nothing is to be re-dropped
   * (or the enemy is no longer attached to a scene).
   *
   * The doubled count (see {@link mineralRedropCount}) is laid out by the
   * shared `scatterDoubledMineralDrops` helper, which mirrors each drop across
   * the wreck so the doubling is visible without consuming extra RNG draws —
   * keeping this legacy path in exact parity with the shared kill-drop rule.
   *
   * @param x — explosion-site x position
   * @param y — explosion-site y position
   * @param rng — random-number generator (defaults to `Math.random`)
   */
  spawnMineralDrops(
    x: number,
    y: number,
    rng: () => number = Math.random,
  ): Mineral[] {
    const count = this.mineralRedropCount(rng);
    const scene = this.scene as Phaser.Scene | undefined;
    if (!scene) return [];
    // Shared scatter maths (single definition in Mineral.ts, also used by the
    // shared kill-drop rule) keeps the RNG draw order unchanged.
    return scatterDoubledMineralDrops(scene, x, y, count, rng);
  }

  /** Whether the enemy is allowed to fire. */
  get shootEnabled(): boolean {
    return this._shootEnabled;
  }

  /** Set whether the enemy is allowed to fire. */
  set shootEnabled(value: boolean) {
    this._shootEnabled = value;
  }

  /**
   * Public host adapter for the pluggable enemy-weapon layer
   * (AH-0MXCCKGLV000DE22): the shared dispatcher and the entity's delegating
   * `tryFire*` methods both build the weapon host through this seam, so any
   * registered weapon can be assigned to any archetype by config alone.
   */
  enemyWeaponHost(): EnemyWeaponHost {
    const self = this;
    const cadence: EnemyWeaponCadence = {
      get lastFireTime() {
        return self._lastFireTime;
      },
      set lastFireTime(value: number) {
        self._lastFireTime = value;
      },
      get isTelling() {
        return self._isTelling;
      },
      set isTelling(value: boolean) {
        self._isTelling = value;
      },
      get tellStartTime() {
        return self._tellStartTime;
      },
      set tellStartTime(value: number) {
        self._tellStartTime = value;
      },
      get volleyIndex() {
        return self._weaponVolleyIndex;
      },
      set volleyIndex(value: number) {
        self._weaponVolleyIndex = value;
      },
      get burstRemaining() {
        return self._weaponBurstRemaining;
      },
      set burstRemaining(value: number) {
        self._weaponBurstRemaining = value;
      },
      get nextBurstShotTime() {
        return self._weaponNextBurstShotTime;
      },
      set nextBurstShotTime(value: number) {
        self._weaponNextBurstShotTime = value;
      },
      get burstBaseSpread() {
        return self._weaponBurstBaseSpread;
      },
      set burstBaseSpread(value: number) {
        self._weaponBurstBaseSpread = value;
      },
    };
    const scene = (this.scene ?? null) as Phaser.Scene | null;
    const defaultTarget = {
      x: scene?.scale?.width !== undefined ? scene.scale.width / 2 : 480,
      y: scene?.scale?.height !== undefined ? scene.scale.height - 40 : 500,
    };
    return {
      scene,
      x: this.x,
      y: this.y,
      // Live source for tracking beams: the laser's origin follows the firing
      // enemy while its destination stays fixed (AH-0MYA3MBTV005QEY3).
      source: this,
      shootEnabled: this._shootEnabled,
      alive: this._alive,
      fireInterval: this._fireInterval,
      shotProbability: this._shotProbability,
      rng: this._rng,
      bulletSpeed: this._bulletSpeed,
      bulletLifetime: this._bulletLifetime,
      burstCount: this._burstCount,
      bulletColor: this._bulletColor,
      bulletSize: this._bulletSize,
      target: defaultTarget,
      cadence,
      wrapAware: this._wrapAware,
      createBulletMovementHandle: (vx, vy, visual) =>
        this.createBulletMovementHandle(vx, vy, visual),
      ...this.weaponHostOverrides(),
    };
  }

  /**
   * Subclass hook: archetype-specific weapon-host fields (aim target, bullet
   * visual identity, tell side effects). Base fields are filled by
   * {@link enemyWeaponHost}.
   */
  protected weaponHostOverrides(): Partial<EnemyWeaponHost> {
    return {};
  }

  // ── Spawn animation state (wormhole entry) ────────────────────────

  /** Whether this enemy is currently in its spawn animation. */
  protected _isSpawning = false;

  /** True while the enemy is still growing from the wormhole spawn. */
  get isSpawning(): boolean {
    return this._isSpawning;
  }

  /**
   * Sets the spawn animation state.  When `true`, the enemy is protected
   * from collisions and cannot fire; the scene drives the visual growth
   * animation each frame via {@link updateSpawnAnimation}.
   *
   * @param value - Whether the enemy is spawning.
   */
  setSpawning(value: boolean): void {
    this._isSpawning = value;
  }

  /**
   * Full destruction teardown. Each subclass overrides `destroyGraphics()`
   * to destroy its type-specific graphics objects; the base class handles
   * the shared ones.
   */
  destroy(fromScene?: boolean): void {
    this.destroyGraphics();
    this.explosionGraphics.destroy();
    this.forceFieldGraphics.destroy();
    this._hideEliteDecoration();
    this._eliteGraphics?.destroy();
    this._eliteGraphics = null;
    this._eliteTag?.destroy();
    this._eliteTag = null;
    for (const handle of this.explosionHandles) handle.destroy();
    this.explosionHandles.length = 0;
    // Drop the movement registration so a long run does not accumulate one
    // entry per enemy that ever existed (AH-0MXCF2Q1F0054NCU).
    if (this._movementHandle) {
      ENEMY_MOVEMENT_REGISTRY.release(this._movementHandle.entityId);
      this._movementHandle = null;
    }
    super.destroy(fromScene);
  }

  /**
   * Hook for subclasses to destroy type-specific graphics.
   * The default implementation destroys only `bodyGraphics`.
   */
  protected destroyGraphics(): void {
    this.bodyGraphics.destroy();
    this.bodyImage?.destroy();
    this.bodyImage = null;
  }

  // ── Formation position ─────────────────────────────────────────────

  /**
   * The registry id of the movement component currently driving this enemy,
   * or `null` for archetypes that keep their own formation seam.
   */
  get movementId(): string | null {
    return this._movementHandle?.componentId ?? null;
  }

  /**
   * Swaps this enemy's live movement component at runtime
   * (AH-0MXCF2Q1F0054NCU AC4). The registry replaces the component state and
   * seeds it afresh, so the new motion starts on the next tick with no stale
   * phase from the previous component.
   *
   * @throws Error when this enemy has no movement registration or `id` is not
   *   registered.
   */
  set movementId(id: string) {
    const handle = this._movementHandle;
    if (!handle) {
      throw new Error('BaseEnemy.movementId: this enemy has no movement component');
    }
    ENEMY_MOVEMENT_REGISTRY.swap(handle.entityId, id);
  }

  /** This enemy's live component state, or `null` when unwired. */
  protected get movementState(): MovementState | null {
    return this._movementHandle?.state ?? null;
  }

  /**
   * The single formation-position seam every wired archetype shares
   * (AH-0MXCF2Q1F0054NCU AC1).
   *
   * Per frame it writes the live inputs the component needs into its state,
   * advances the registered component by `dt`, applies the returned offset to
   * {@link movementOrigin} and calls `setPosition`. Archetypes customise the
   * seam through {@link prepareMovementState}, {@link movementOrigin} and
   * {@link afterMovement} — never by overriding this method.
   *
   * An unwired entity (no `movement` setup) keeps the pre-component default:
   * it sits exactly on its formation slot.
   */
  applyFormationPosition(
    baseX: number,
    baseY: number,
    dt: number,
    spacingX: number,
    spacingY: number,
  ): void {
    if (!this._alive) return;

    const handle = this._movementHandle;
    if (!handle) {
      const base = this.computeFormationPosition(baseX, baseY, spacingX, spacingY);
      this.setPosition(base.x, base.y);
      return;
    }

    this.prepareMovementState(handle.state, baseX, baseY, spacingX, spacingY);
    const offset = handle.step(dt);
    const origin = this.movementOrigin(baseX, baseY, spacingX, spacingY);
    this.setPosition(origin.x + offset.x, origin.y + offset.y);
    this.afterMovement(offset, dt, baseX, baseY, spacingX, spacingY);
  }

  /**
   * Writes this frame's live inputs (formation base, spacing, aim target,
   * externally-mutated rotation) into the movement component state. The
   * component contract's `step(state, dt)` carries no extra arguments, so
   * per-frame inputs live in the state object. Default: no inputs needed.
   */
  protected prepareMovementState(
    _state: MovementState,
    _baseX: number,
    _baseY: number,
    _spacingX: number,
    _spacingY: number,
  ): void {
    // No-op by default: most components only need `dt` and their own state.
  }

  /**
   * The point the component's offset is applied to. Defaults to this enemy's
   * formation slot; a component that returns absolute coordinates (the
   * Diver's dive path) anchors at the origin instead, and a component that
   * returns an orbit around the formation centre (the Phaser) anchors at the
   * raw formation base.
   */
  protected movementOrigin(
    baseX: number,
    baseY: number,
    spacingX: number,
    spacingY: number,
  ): MovementVector {
    return this.computeFormationPosition(baseX, baseY, spacingX, spacingY);
  }

  /**
   * Per-frame hook for archetype behaviour that is not movement itself —
   * audio played on a state-machine transition, a rotation derived from the
   * drift direction, the firing tell drawn after positioning. Runs after the
   * position has been applied, exactly where the old per-class overrides ran
   * their extra logic.
   */
  protected afterMovement(
    _offset: MovementVector,
    _dt: number,
    _baseX: number,
    _baseY: number,
    _spacingX: number,
    _spacingY: number,
  ): void {
    // No-op by default.
  }

  /**
   * Compute the base formation position for this enemy.
   * Each subclass adds its own movement modifier on top.
   */
  computeFormationPosition(
    baseX: number,
    baseY: number,
    spacingX: number,
    spacingY: number,
  ): FormationPosition {
    return computeFormationPosition(
      baseX, baseY,
      this.formationOffset,
      spacingX, spacingY,
    );
  }

  /** Current formation offset (copy). */
  get offset(): FormationOffset {
    return { ...this.formationOffset };
  }
}

/**
 * Resolves an authored force-field hit count to a usable non-negative
 * integer. Non-finite/negative values resolve to `0` (unshielded) — a
 * defensive guard so a corrupt config can never fabricate a shield.
 */
function sanitiseForceFieldHits(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return 0;
  }
  return Math.floor(value);
}
