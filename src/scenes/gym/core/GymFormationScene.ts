/**
 * Shared gym formation-scene base class (refactor of E1–E3 boilerplate).
 *
 * The first three enemy gym scenes (`GymScout`, `GymDiver`, `GymTank`)
 * were built independently and duplicated ~200 lines each: formation
 * spawn loop, EXPLODE/SHOOT HUD buttons, status line, hint line,
 * back-to-index button, formation drift + respawn, per-entity
 * `applyFormationPosition` updates, and bullet collection/advance/
 * wrap + lifetime expiry (now the shared
 * `src/scenes/core/bulletLifecycle.ts` helpers, AH-0MUII3CF00024EDM). This
 * base class encapsulates all of that; each
 * concrete scene supplies only its entity-specific configuration via
 * {@link EnemyFormationConfig}.
 *
 * **Shared combat core:** this class extends
 * {@link CombatScene} (`src/scenes/core/CombatScene.ts`), so collision
 * resolution, player hits, auto-fire, drop collection, teleports and
 * player explosions are the *same code* the shipped `PlayScene` runs.
 * This class supplies the gym participant accessors (`entities`,
 * `bullets`) and config-driven hooks (teleport gate, bullet hit radius,
 * `config.onEntityDestroyed`).
 *
 * **Shared mineral kill-drop rule:** the gym's mineral layer seeds and
 * collects minerals, and its destruction paths (`onEnemyDestroyed` and the
 * EXPLODE button) call the shared `resolveMineralKillPayout` seam from
 * `src/scenes/core/mineralKillDrops.ts` — the *same code* the game runs —
 * so a small asteroid drops one mineral, a non-asteroid enemy re-drops a
 * fraction of the minerals it absorbed and a wreck resolving ≥ 10 leaves one
 * red deposit worth 10 (AH-0MVJ79739008396I), exactly as in `PlayScene`.
 *
 * **Shared power-up drop layer:** the opt-in power-up layer runs the same
 * lifecycle, collection gate, Magnet magnet and per-type pickup cues as the
 * game, via the shared `src/scenes/core/dropLayer.ts` template methods
 * (`_updateDropLayer` etc.); the Bomb ranged bomb pulse is driven by the
 * shared `CombatCoreScene._updateP4Bomb` path. Only the spawn *source*
 * (a timer, not a kill chance) is gym-specific (AH-0MUII3CXX0023H24, gap 4).
 *
 * **Shared mineral collection + hold + choice:** the collection/absorption
 * pass is the shared `collectMinerals` routine (`scenes/core/mineralLayer.ts`),
 * the hold is the shared `MineralHold` model (`core/mineralHold.ts`), and the
 * permanent reward is the shared `applyMineralChoiceReward` helper — the
 * *same code* `PlayScene` runs. The gym therefore adopts the game's
 * overflow-carry semantics (resolving the hold restores
 * `collected − capacity`, not 0) and offers the exact options it applies
 * through `MineralChoiceScene`'s single `onSelect` contract
 * (AH-0MUII3DHM008L7JF, gap 5).
 *
 * **Discovery note:** this file lives in the `core/` subfolder, so the
 * gym index glob (`src/scenes/gym/*.ts`) never lists it as a scene.
 */

import Phaser from 'phaser';

import { CombatScene } from '../../../scenes/core/CombatScene';
import {
  pushAimTargets,
  pushSeekTargets,
} from '../../../scenes/core/enemyTargeting';
import {
  applyPostMotionWrapAll,
  PLAYFIELD_WORLD,
} from '../../../scenes/core/enemyWrap';
import {
  FormationReanchorController,
  type FormationReanchorCandidate,
} from '../../../scenes/core/formationReanchor';
import {
  advanceMovementPath,
  isFreeMovementPathRun,
  resolveMovementPathBase,
  type MovementPathOffset,
  type MovementPathRun,
} from '../../../scenes/core/movementPaths';
import {
  applyPhaseGhost,
  CHRONO_RING_DEPTH,
  drawChronoFieldRing,
  drawForceFieldBubble,
  drawShieldBubble,
  drawThornsAura,
} from '../../core/CombatEffectVisuals';
import {
  GAME_HEIGHT,
  GAME_WIDTH,
  POWER_UP_DROP_SIZE,
  SHIP_SIZE,
} from '../../../core/constants';
import {
  playDestructionSound,
  playSpawnSound,
} from '../../../audio/effects';
import { addBackToIndexButton, addBackToMenuOnEsc } from '../../../utils/gymNavigation';
import {
  computeFormationPosition,
  FormationOffset,
  type FormationReanchorRequest,
} from '../../../utils/formations';
import { Player } from '../../../entities/Player';
import type { MineralChoiceScene } from '../../MineralChoiceScene';
import { buildHoldFullFireSchedule } from '../../core/holdFullFire';
import { PlayerBullet } from '../../../entities/PlayerBullet';
import {
  WasdKeysLike,
} from '../../../utils/input';
import { loadRules } from '../../../core/rules';
import { extraLifeAdaptiveMultiplier } from '../../../core/livesScaling';
import {
  pickInRange,
  resolveSpawnRange,
  type EnemyFormationKind,
} from '../../../core/configTypes';
import {
  advanceMarch,
  computeMarchBounds,
  createMarchState,
  DEFAULT_MARCH_DROP,
  DEFAULT_MARCH_STEP,
  type MarchOptions,
  type MarchState,
} from '../../../scenes/core/marchFormation';
import {
  resolveSpawnTransitTarget,
  type SpawnTransitEntity,
  type SpawnTransitInput,
  type SpawnTransitPoint,
} from '../../core/spawnTransit';
import {
  drawPowerUpDrop,
  drawWeaponDrop,
  dropBubbleRadius,
} from '../../../powerups/icons';
import { PowerUp } from '../../../powerups/PowerUp';
import { EffectsRegistry } from '../../../powerups/effects';
import {
  type CollectAnimationHandle,
} from '../../../powerups/collectAnimation';
import {
  RandomAvoidingPlacement,
  type PlacementContext,
  type PowerUpPlacement,
} from '../../../powerups/placement';
import { type PowerUpSpawner } from '../../../powerups/spawner';
import {
  getPowerUpById,
  isWeaponDrop,
  type DropId,
  type PowerUpId,
  type WeaponDropId,
} from '../../../powerups/types';
import { HUD } from '../../../ui/HUD';
import { combatHudOptions } from '../../core/hudWiring';
import { Mineral } from '../../../entities/Mineral';
import { Asteroid } from '../../../entities/Asteroid';
import {
  advancePlayerBullets,
  advanceWrappingBullets,
} from '../../core/bulletLifecycle';
import { createChronoResolverFor } from '../../core/chronoField';
import {
  resolveMineralKillPayout,
  type MineralKillDropEntity,
} from '../../core/mineralKillDrops';
import {
  rollAsteroidExtraLife,
  type AsteroidKillDropEntity,
} from '../../core/asteroidKillDrops';
import {
  applyMineralChoiceReward,
  collectMinerals,
  isMineralAbsorbingEnemy,
  MineralHold,
  type MineralAbsorbingEnemy,
} from '../../core/mineralLayer';
import {
  randomChoiceStrategy,
  type ChoiceOption,
  type ChoiceStrategy,
} from '../../../powerups/choice';
import { buildOwnedLoadout } from '../../../powerups/ownedLoadout';
import { applySceneSetup, resolveSetupSeed, type SceneSetupState } from '../../core/sceneSetup';
import { createSeededRng } from '../../../core/rng';
import type { EliteBehaviour } from '../../../core/eliteVocabulary';
import type { EliteSpawnModifiers } from '../../../entities/enemyFactory';
import {
  stepEliteSplitBurst,
  type EliteSplitBurstState,
} from '../../core/eliteMechanics';
import {
  WORMHOLE_OPEN_DURATION,
  WormholeController,
  formationExtents,
  getSpawnState,
  placeWavePortal,
  startSpawnAnimation,
  updateSpawnAnimation,
  updateSpawnEmergence,
  type SpawnAnimatable,
} from '../../../vfx/wormholeSpawn';
import { gymBackgroundLevel } from './gymBackground';

/** Contract an enemy entity must satisfy to be driven by the base scene. */
export interface FormationSceneEntity extends Phaser.GameObjects.GameObject {
  /** World-space position (set via `applyFormationPosition`/`setPosition`). */
  x: number;
  y: number;
  /** False once the entity is destroyed (explosion playing). */
  readonly alive: boolean;
  /** Whether the entity currently fires (Level 4+ behaviour toggle). */
  shootEnabled: boolean;
  /** The entity's slot within the formation. */
  readonly offset: FormationOffset;
  /**
   * Optional: the transient outward burst a `splitter` elite's child leaves the
   * wreck with (AH-0MWZERK75006FD3B). Seeded by the shared `eliteMechanics`
   * dispatcher through `setEliteSplitBurst`; the positioning pass below adds
   * its offset to the slot it already derives, so the escape needs no separate
   * movement class. Absent on every ordinary spawn (and on stubs).
   */
  readonly eliteSplitBurst?: EliteSplitBurstState;
  /**
   * Destroys the entity: hides the body, plays the explosion animation.
   * `scale` enlarges the explosion geometry (the wave-timeout penalty uses
   * `WAVE_TIMEOUT_EXPLOSION_SCALE`, 10x). Defaults to 1.
   */
  destroySelf(scale?: number): void;
  /**
   * Set the world-space position. All concrete entities extend
   * `Phaser.GameObjects.Container` and inherit this method.
   */
  setPosition(x: number, y: number): void;
  /**
   * Applies the formation translation for this frame: base + offset
   * (+ any entity-specific animation, e.g. wiggle/dive).
   */
  applyFormationPosition(
    baseX: number,
    baseY: number,
    dt: number,
    spacingX: number,
    spacingY: number,
  ): void;
  /**
   * Optional: the resolved seam-awareness flag (parent AH-0MV9G3DZ9003P7P8,
   * AH-0MVKXBWDY008R0YH). Every `BaseEnemy` exposes it, and a `true` value
   * makes the shared post-motion wrap carry the entity across the playfield
   * edge each frame. Entities that omit it — the Boss (out of scope for
   * seam-awareness) and test stubs — are never wrapped, and the classic
   * arcade exclusions (`march`, `centipede`) carry `false`.
   */
  readonly wrapAware?: boolean;
  /**
   * Optional: this entity's shared movement-path run (AH-0MXCE29Y80029ADH).
   * Every `BaseEnemy` exposes it (a getter returning `undefined` when the
   * entity carries no path); the positioning loop adds
   * `advanceMovementPath(entity.movementPathRun, dt)` to the formation base,
   * the same seam `PlayScene` and `GymLevel` run.
   */
  readonly movementPathRun?: MovementPathRun;
  /**
   * Optional: advances a non-formation (roaming) enemy's own motion for
   * this frame (e.g. Asteroid straight-line drift + four-edge wrap +
   * continuous rotation). Formation enemies omit it — the base scene
   * positions them through `applyFormationPosition`. The scene calls this
   * BEFORE `applyFormationPosition`; roaming entities' formation method is
   * expected to be a no-op.
   */
  updatePosition?(dt: number): void;
  /**
   * Optional: receives the player's live world position so aimed fire
   * (Scout shots, Diver dives, Swarm bursts, Phaser patterns) targets the
   * player each frame instead of the fixed bottom-centre stand-in.
   * Entities that don't aim (e.g. Tank, test stubs) simply omit it — the
   * scene skips the call via optional chaining.
   */
  setAimTarget?(x: number, y: number): void;
  /**
   * Optional: plays the entity-specific destruction sound. When present
   * the base scene prefers it over the shared `playDestructionSound()`,
   * so the entity's destruction sound plays exactly once (no double-play).
   * Entities that omit it fall through to the shared destruction sound,
   * preserving backward-compatible behaviour for Scout / Tank / Swarm /
   * Phaser.
   */
  playDestructionAudio?(
    context?: import('../../../audio/enemyDestructionAudio').EnemyDestructionAudioContext,
  ): void;
  /**
   * Optional: returns a pending re-anchor request when this entity's attack
   * finished (GDD §4.1 — E2 Diver), so the base scene can re-base the whole
   * formation origin and keep every unit's relative offset. The call clears
   * the request (fires once). Other entities omit it and the base scene uses
   * optional chaining.
   */
  consumeFormationReanchor?(): FormationReanchorRequest | null;
  /**
   * Optional multi-hit damage seam (Harvester, GDD §4.1). When present,
   * player-bullet collisions delegate to this instead of `destroySelf()`
   * so the entity can decrement health and only self-destruct when depleted.
   * The entity clears its own `alive` flag on the lethal hit; the base scene
   * then finalises the kill exactly once (destruction audio +
   * `onEnemyDestroyed`) by observing `alive` after the call. Non-lethal hits
   * consume the bullet with no destruction side effects.
   */
  takeDamage?(): number | void | { destroyed: boolean; phaseAdvanced: boolean; phase: number; hpRemaining: number; };
  /**
   * Optional roaming-seek seam (Harvester, GDD §4.1 — E7). When present, the
   * base scene pushes its live mineral field to the entity each frame so a
   * roaming enemy can steer toward the nearest mineral. Defined once on the
   * shared contract and consumed by the game and the gyms; entities that do
   * not seek simply omit it (optional chaining skips them).
   */
  setSeekTargets?(minerals: readonly Mineral[]): void;
  /**
   * Optional: whether the entity is in its wormhole spawn animation.
   * While spawning the entity is protected from collisions and cannot
   * fire. Entities that omit the seam are treated as fully spawned.
   */
  readonly isSpawning?: boolean;
  /**
   * Optional: sets the wormhole spawn-animation state.  Called by the
   * scene when the growth animation starts and finishes.
   */
  setSpawning?(value: boolean): void;
  /** Current horizontal scale (drives the growth animation). */
  readonly scaleX: number;
  /**
   * Hit radius (px) used for circle-vs-circle collision checks.
   *
   * Each entity returns a value proportional to its visual half-size
   * plus `HIT_RADIUS_BUFFER_PX`, so the hit circle matches the visual
   * bounds rather than using the flat default.
   */
  getHitRadius(): number;
}

/** Contract a bullet must satisfy for the base scene to own its lifecycle. */
export interface FormationSceneBullet {
  /**
   * The bullet's view — a cached-texture sprite the scene moves. The Boss
   * pulse-wave ring is a native-resolution `Graphics` stroked circle, so the
   * contract accepts either (AH-0MW80W5ER005E884).
   */
  readonly graphics: Phaser.GameObjects.Image | Phaser.GameObjects.Graphics;
  /** Horizontal speed (px/s). */
  vx: number;
  /** Vertical speed (px/s). */
  vy: number;
  /** Bullet lifetime in seconds (AH-0MU960UTE001PTV0). */
  lifetime: number;
  /** Elapsed time since creation (seconds). */
  elapsed: number;
}

/**
 * Optional player component for a formation scene. When present, the
 * scene spawns the keyboard-controlled `Player` ship (arrows + WASD)
 * at this position and auto-fires its equipped weapon toward the
 * direction of travel — see `EnemyFormationConfig.player`.
 */
export interface PlayerFormationConfig {
  /** Initial spawn x (px). */
  x: number;
  /** Initial spawn y (px). */
  y: number;
}

/** Optional power-up layer configuration for a formation scene. */
export interface PowerUpLayerConfig {
  /**
   * Injectable ID spawner. Defaults to a `WeightedRandomSpawner` over
   * Shield–Magnet plus the weapon drops (spread, dual, rapid, reset) using the
   * game-rules weights.
   */
  spawner?: PowerUpSpawner<DropId>;
  /**
   * Injectable placement strategy. Defaults to `RandomAvoidingPlacement`
   * (seeded from `rng`).
   */
  placement?: PowerUpPlacement;
  /** Injectable RNG used to build the default spawner and placement. */
  rng?: () => number;
  /**
   * Seconds between spawns. Defaults to the interval from the game-rules
   * config (`loadRules().powerUpSpawnInterval`).
   */
  spawnInterval?: number;
  /** Minimum distance from the screen edge for a drop (px). */
  margin?: number;
}

/** A live power-up drop owned by the scene. */
export interface FormationSceneDrop {
  /** The drop's grow → hold → shrink → despawn lifecycle. */
  powerUp: PowerUp;
  /** The power-up ID. */
  id: PowerUpId;
  /** The weapon drop ID (spread/dual/rapid/reset) when this is a weapon drop. */
  weaponDropId?: WeaponDropId;
  /** The unified drop ID (power-up or weapon). */
  dropId: DropId;
  /** Fixed world-space position at spawn time (px). */
  x: number;
  y: number;
  /** The drawn bubble + icon. */
  graphics: Phaser.GameObjects.Graphics;
  /**
   * True once the drop has been collected and is playing its absorb VFX —
   * the overlap gate must not re-collect it (AC5, AH-0MUBYXRFT005Y30S).
   */
  absorbing?: boolean;
}

/** Per-scene configuration for a formation gym scene. */
export interface EnemyFormationConfig<
  TEntity extends FormationSceneEntity,
  TBullet extends FormationSceneBullet,
> {
  /** Phaser scene key, e.g. `GymScout`. */
  sceneKey: string;
  /** Builds the formation offsets for `count` enemies (spawn order). */
  buildOffsets(count: number): FormationOffset[];
  /** Number of enemies in the formation. */
  count: number;
  /** Horizontal spacing between columns (px). */
  spacingX: number;
  /** Vertical spacing between rows (px). */
  spacingY: number;
  /** Forward (rightward) drift speed of the whole formation (px/s). */
  driftSpeed: number;
  /**
   * Formation kind. `march` selects the shared marching policy
   * (Space Invaders archetype, AH-0MV01EDZS0005R20) instead of continuous
   * drift; every other kind (or an absent value) keeps the drift behaviour.
   */
  formationKind?: EnemyFormationKind;
  /** Horizontal step (px) for the `march` formation; see {@link marchStep}. */
  marchStep?: number;
  /** Vertical drop per reversal (px) for the `march` formation. */
  marchDrop?: number;
  /** Initial formation base x. */
  startX: number;
  /** Initial formation base y. */
  startY: number;
  /**
   * Optional spawn-position ranges (AH-0MUKCLXLW0032R67). When a genuine
   * band is configured on an axis the formation base is drawn randomly
   * within it using the shared {@link resolveSpawnRange}/{@link pickInRange}
   * helpers — the same code path as `planGroupSpawns` in the game, so gyms
   * and `PlayScene` cannot diverge. Absent/degenerate ranges keep the
   * scalar `startX`/`startY` base unchanged.
   */
  startXMin?: number;
  startXMax?: number;
  startYMin?: number;
  startYMax?: number;
  /** Status-line label, e.g. `scouts`. */
  statusLabel: string;
  /** Bottom hint line, e.g. `E1 Scout gym — V-formation demo`. */
  hintText: string;
  /**
   * Optional player spawn — when set, the scene adds a keyboard-
   * controlled `Player` ship (arrows + WASD) with auto-fire in the
   * direction of travel. Omit to keep the scene enemy-only.
   */
  player?: PlayerFormationConfig;
  /**
   * Boot the formation with firing already ON (AH-0MVXV0DT50028RF8). When
   * `true`, every spawned entity inherits the HUD SHOOT toggle's ON state, so
   * a scene whose measured scenario is *enemies plus their bullet load* (the
   * performance stress gym) does not need to click SHOOT first. Absent/
   * `false` keeps the historical OFF start; a capture setup's `shootEnabled`
   * scenario parameter is applied afterwards and still wins.
   */
  shootEnabled?: boolean;
  /**
   * Whether the scene seeds the base's 100 demonstration minerals
   * (AH-0MVXV0DT50028RF8). Defaults to `true` (every historical formation
   * gym). A scene that must measure only its gameplay objects — the
   * performance stress gym — sets `false`, so the seeded field cannot add
   * non-target load (or random mineral-absorption behaviour) to the run. The
   * HUD and the mineral hold still exist; only the seeding is skipped.
   */
  minerals?: boolean;
  /**
   * Hit radius (px) of each enemy entity used for player-bullet vs
   * entity collisions. Defaults to {@link DEFAULT_ENTITY_HIT_RADIUS}.
   */
  entityHitRadius?: number;
  /**
   * Hit radius (px) of enemy bullets used for bullet-vs-bullet and
   * bullet-vs-player collisions. Defaults to
   * {@link DEFAULT_BULLET_HIT_RADIUS}.
   */
  bulletHitRadius?: number;
  /**
   * Opt-in power-up layer. When present, the scene spawns power-up drops
   * (one at a time) on the configured interval, choosing the ID through a
   * `PowerUpSpawner` and the position through a `PowerUpPlacement`.
   */
  powerUps?: PowerUpLayerConfig;
  /**
   * Optional elite elevation for this formation (AH-0MWU6673N008FO1D). The
   * gym scenario harness selects one bounded behaviour and elevates **one**
   * spawn — the game elevates exactly one spawn per wave, so the gym mirrors
   * that shape instead of making a whole archetype elite. The spawn keeps its
   * ordinary identity, transit and slot; only the shared `eliteMechanics`
   * modifiers differ. Absent ⇒ every spawn is ordinary (today's behaviour).
   */
  eliteSpawn?: {
    /** Zero-based spawn index in formation order that is the elite. */
    readonly slotIndex: number;
    /** The elite's one bounded behaviour. */
    readonly behaviour: EliteBehaviour;
    /** Authored bonus hit points on top of the archetype's `health` (1–3). */
    readonly bonusHp?: number;
  };
  /** Creates one enemy at the given absolute position with its offset. */
  createEntity(
    scene: Phaser.Scene,
    x: number,
    y: number,
    offset: FormationOffset,
    /**
     * The scene's capture setup, when one was supplied
     * (AH-0MVNW8VNN004FFK1). Passed so a gym can configure **spawn-time**
     * entity state through this one seam — e.g. the boss gyms' hit preview
     * (`setup.bossHitsRemaining` → the entity's existing `initialHp`
     * constructor option, AH-0MVRMFPXF008BG77) — instead of adding a second
     * spawn path that could drift from it.
     */
    setup?: SceneSetupState | null,
    /**
     * The elite elevation for this spawn (AH-0MWU6673N008FO1D), resolved by
     * the base from {@link EnemyFormationConfig.eliteSpawn}. Absent for every
     * ordinary spawn, so a scene's factory call stays byte-for-byte today's
     * behaviour unless its formation authored an elite.
     */
    elite?: EliteSpawnModifiers,
  ): TEntity;
  /** Collects any bullets the entity fires this frame (empty if none). */
  collectBullets(entity: TEntity, now: number): TBullet[];
  /**
   * Optional: called after an entity is destroyed (player bullet, body
   * ram, or the EXPLODE button) once its `destroySelf()` has run. Lets a
   * scene spawn replacement/dynamic entities into the live formation list
   * (e.g. Asteroid split children, GDD §4.1 — E6 Asteroid).
   */
  onEntityDestroyed?(entity: TEntity): void;
  /**
   * Optional wave-timeout duration (seconds). When set and > 0 the scene runs
   * the shared game wave-timeout: on expiry survivors are **kept** (no
   * detonation — the shared helper is now a no-op, AH-0MUNS3ZQ1002DJ9S) and
   * the formation refreshes through the existing wipe→countdown lifecycle,
   * spawning a fresh formation alongside the survivors. Omit (or 0) to
   * disable — used by the boss and by gyms whose entities must not be
   * destroyed (AH-0MUNR5LM1004B223).
   */
  timeoutDuration?: number;
}

/** Monospace neon HUD button style (matches the existing gym HUD). */
const LABEL_STYLE: Phaser.Types.GameObjects.Text.TextStyle = {
  fontFamily: 'monospace',
  fontSize: '14px',
  color: '#00ff00',
  backgroundColor: '#1a1a1a',
  padding: { x: 8, y: 4 },
};

/** Default hit radius (px) of an enemy entity when no config is given. */
const DEFAULT_ENTITY_HIT_RADIUS = 20;

/** Default hit radius (px) of an enemy bullet when no config is given. */
const DEFAULT_BULLET_HIT_RADIUS = 6;

/** Default placement margin (px) from the screen edge for power-up drops. */
const DEFAULT_POWER_UP_PLACEMENT_MARGIN = 24;

/** Blink half-period (s) while the player is invulnerable after a hit. */

/**
 * Generic formation gym scene. Parameterised by entity + bullet types so
 * concrete scenes keep fully-typed accessors (`formationScouts` etc.).
 */
export class GymFormationScene<
  TEntity extends FormationSceneEntity,
  TBullet extends FormationSceneBullet,
> extends CombatScene<TEntity, TBullet, FormationSceneDrop> {
  protected config: EnemyFormationConfig<TEntity, TBullet>;

  protected entities: TEntity[] = [];
  protected bullets: TBullet[] = [];

  /** Keyboard-controlled player ship (null unless `config.player` set). */
  protected player: Player | null = null;

  /**
   * Optional capture-setup loadout/power-up state (AH-0MVNW8VNN004FFK1),
   * applied to the player in `create()` before the first captured frame.
   * `null` ⇒ no setup, so the scene keeps its pre-change behaviour (the
   * formation gyms historically start with the bare cannon).
   */
  protected pendingSetup: SceneSetupState | null = null;

  /**
   * Canonical player spawn (px) — the point {@link setPlayerEnabled}(true)
   * restores. Derived from `config.player` in `create()`; null when the
   * scene has no player component (AH-0MUII3F7Q002O7WX, gap 9).
   */
  protected playerSpawnX: number | null = null;
  protected playerSpawnY: number | null = null;

  protected formationBaseX!: number;
  protected formationBaseY!: number;
  private shootEnabled = false;

  /**
   * Live marching-formation state (Space Invaders archetype,
   * AH-0MV01EDZS0005R20). Non-null only when `config.formationKind` is
   * `march`; drives the shared step/reverse/drop/speed-up policy.
   */
  private marchState: MarchState | null = null;
  /** Full-strength member count for the march speed-up ratio. */
  private marchInitialCount = 0;
  /** Resolved march bounds (px) for the current formation. */
  private marchBounds: { minX: number; maxX: number } = { minX: 0, maxX: 0 };

  /**
   * Single-live-wormhole lifecycle, shared with `PlayScene` (parity,
   * AH-0MV9KHLV8006GMX6): any new formation spawn closes a still-open
   * wormhole first, and close is idempotent across respawns and resets.
   */
  private readonly _wormhole = new WormholeController(this);

  // Wipe → 3s countdown → respawn and the opt-in wave-timeout lifecycle now
  // live in the shared `CombatScene` core (AH-0MUNR5LM1004B223) so every
  // combat scene runs one implementation.

  // UI toggles
  protected shootButton!: Phaser.GameObjects.Text;
  protected explodeButton!: Phaser.GameObjects.Text;
  protected statusText!: Phaser.GameObjects.Text;

  // Power-up layer (opt-in via `config.powerUps`).
  private powerUpsEnabled = false;
  private powerUpDrops: FormationSceneDrop[] = [];
  private powerUpSpawner: PowerUpSpawner<DropId> | null = null;
  private powerUpPlacement: PowerUpPlacement | null = null;
  private powerUpSpawnInterval = 0;
  private powerUpSpawnTimer = 0;
  private powerUpPlacementMargin = DEFAULT_POWER_UP_PLACEMENT_MARGIN;
  private powerUpSpawnCount = 0;
  /**
   * Persisted chance that a destroyed small asteroid additionally drops an
   * Extra Life (AH-0MV6M2M9P0078N4S). Loaded in `_initPowerUpLayer` for
   * every gym — including those without the cadence layer, so GymMinerals
   * still consumes the shared rule.
   */
  private asteroidExtraLifeDropChance = 0;
  /** Shared active-effect registry (effects applied by collected drops). */
  private effectsRegistry = new EffectsRegistry();
  /** Standalone HUD rendering the active effects (null when disabled). */
  private hud: HUD | null = null;
  /** Shared Shield shield-bubble graphics (draws the shared helper output). */
  private shieldBubble: Phaser.GameObjects.Graphics | null = null;
  /** Whether the shield bubble was drawn in the last visual update. */
  private shieldBubbleDrawn = false;
  /** Force Field reflect-bubble graphics (Gradius homage, AH-0MV1BIX1W006XF95). */
  private forceFieldBubble: Phaser.GameObjects.Graphics | null = null;
  /** Thorn Field lime spike aura (AH-0MVJ8YKR70096C6T). */
  private thornsAura: Phaser.GameObjects.Graphics | null = null;
  /** Whether the thorns aura was drawn in the last visual update. */
  private thornsAuraDrawn = false;
  /** Chrono Field active-field ring (AH-0MWWDSBSY0025AE6). */
  private chronoFieldRing: Phaser.GameObjects.Graphics | null = null;
  /** Whether the ring was actually drawn in the last visual update. */
  private chronoFieldRingDrawn = false;

  // ── Formation glide (AH-0MUL15N63003PUDB, D2)

  /**
   * Shared Diver re-anchor + glide controller: the anchor offset and the glide
   * are the same rule `PlayScene` and `GymLevel` run (D2, docs/GYM_PARITY.md).
   */
  private readonly reanchor = new FormationReanchorController();

  // ── Free-path spawn anchors (AH-0MYAIN24X003UT2E)

  /**
   * The formation base each entity was spawned at, captured once in
   * `_spawnFormation` (the portal origin). Free-path entities anchor here so
   * their path shape never rides the formation's `driftX` slide, while
   * tethered entities keep using the live {@link formationBaseX}. A WeakMap
   * so destroyed/respawned entities are collected without bookkeeping.
   */
  private readonly spawnAnchors = new WeakMap<TEntity, MovementPathOffset>();
  /**
   * Reusable base for the shared movement-path anchor rule — allocation-free
   * hot loop.
   */
  private readonly pathBaseScratch: MovementPathOffset = { x: 0, y: 0 };

  // ── Mineral layer (GDD §4.5, AH-0MUBVGI62004ED9Q) ───────────────

  /** Live mineral collectables seeded across the play area. */
  private minerals: Mineral[] = [];
  /** Cumulative minerals seeded since the gym started. */
  private mineralsSeeded = 0;
  /**
   * Run-scoped mineral hold. This is the shared `MineralHold` model
   * (capacity, pick-up amount, overflow carry) that `GameState` also uses,
   * so the gym adopts the game's overflow semantics instead of resetting
   * to 0 (AH-0MUII3DHM008L7JF · AC2).
   */
  private mineralHoldModel = new MineralHold();
  /** Whether the hold-full choice overlay is currently open. */
  private mineralChoiceOpen = false;
  /** The options currently offered by the hold-full choice. */
  private mineralChoiceOptions: ChoiceOption[] = [];
  /** Pluggable choice strategy for the hold-full overlay. */
  private mineralChoiceStrategy: ChoiceStrategy = randomChoiceStrategy;
  /**
   * Scene-level random-number generator for the mineral kill-drop rule.
   * Defaults to `Math.random`; injectable so gym drop tests are deterministic.
   */
  private _sceneRng: () => number = Math.random;

  constructor(config: EnemyFormationConfig<TEntity, TBullet>) {
    super({ key: config.sceneKey });
    this.config = config;
    this._resolveFormationBase();
  }

  /**
   * Positions the formation base, applying any configured spawn range on
   * each axis through the shared `resolveSpawnRange`/`pickInRange` helpers
   * (AH-0MUKCLXLW0032R67). This is the same code path `planGroupSpawns`
   * uses in the game, so gym and `PlayScene` range behaviour cannot diverge.
   * A degenerate/absent range leaves the scalar `startX`/`startY` unchanged.
   */
  protected _resolveFormationBase(): void {
    this.formationBaseX = pickInRange(
      resolveSpawnRange(this.config.startX, this.config.startXMin, this.config.startXMax),
      this._sceneRng,
    );
    this.formationBaseY = pickInRange(
      resolveSpawnRange(this.config.startY, this.config.startYMin, this.config.startYMax),
      this._sceneRng,
    );
    // A fresh base (initial create or respawn) starts with no Diver re-anchor
    // offset, so the Diver group is back on the shared formation base.
    this.reanchor.reset();

    // A marching block (Space Invaders archetype) starts fresh at the
    // resolved base heading right; non-march formations leave the state null
    // and keep the continuous-drift path.
    if (this.config.formationKind === 'march') {
      this.marchInitialCount = this.config.count;
      this.marchBounds = this._marchBounds();
      this.marchState = createMarchState(this.formationBaseX, this.formationBaseY, 1);
    } else {
      this.marchState = null;
    }
  }

  /** Base-position bounds (px) keeping the whole marching block on screen. */
  private _marchBounds(): { minX: number; maxX: number } {
    const offsets = this.config.buildOffsets(this.config.count);
    const maxAbsCol = offsets.reduce(
      (max, offset) => Math.max(max, Math.abs(offset.col)),
      0,
    );
    return computeMarchBounds(maxAbsCol * this.config.spacingX, GAME_WIDTH);
  }

  /** Resolved march tuning for the current config (shared policy options). */
  private _marchOptions(): MarchOptions {
    return {
      step: this.config.marchStep ?? DEFAULT_MARCH_STEP,
      drop: this.config.marchDrop ?? DEFAULT_MARCH_DROP,
      referenceSpeed: this.config.driftSpeed,
      minX: this.marchBounds.minX,
      maxX: this.marchBounds.maxX,
      initialCount: this.marchInitialCount,
    };
  }

  /**
   * Captures an optional capture setup supplied as scene-start data
   * (AH-0MVNW8VNN004FFK1). Phaser passes the director's `scene.start(key,
   * setup)` payload here before `create()`; an absent setup leaves
   * {@link pendingSetup} null so the scene keeps its pre-change state.
   *
   * Formation-gym rosters stay config-driven: a setup can configure loadout
   * and power-ups for these gyms, but not the enemy set (only
   * `GymFodderEnemies` selects its roster from a setup). Recorded as an
   * intentional divergence on AH-0MVNW8VNN004FFK1.
   */
  init(data?: SceneSetupState | null): void {
    this.pendingSetup = data ?? null;
    // Deterministic content (AH-0MVNW90FB003H3KM): a setup seed makes the
    // mineral field, drop cadence and random picks reproducible. A setup-less
    // start leaves the historical `Math.random` default untouched.
    const seed = resolveSetupSeed(data ?? null);
    if (seed !== null) this._sceneRng = createSeededRng(seed);
  }

  /**
   * The gym family's background level — inherited by every formation gym.
   *
   * Gyms adopt the game's shared backdrop but pin the representative level-1
   * photo and never swap/warp it: the one documented decision for the whole
   * family lives in `src/scenes/gym/core/gymBackground.ts` (slice
   * AH-0MVSEC0J0004YNJC), so a formation gym has no background code of its
   * own.
   */
  protected override backgroundLevel(): number | null {
    return gymBackgroundLevel();
  }

  create(): void {
    // Reset shared + scene-owned per-run state so a stop/restart of the
    // same instance starts clean (AH-0MUII3FYN0072QRT, gap 10).
    this.resetRunState();

    // Shared background layer (parent AH-0MVIB7PD50029ZY1, slice
    // AH-0MVSEC0J0004YNJC): the game's backdrop at the fixed representative
    // level, through the same core seam `PlayScene` uses. Created before the
    // player/formation so the backdrop sits behind everything; the layer's
    // depth already guarantees that ordering.
    this._createSceneBackground();

    const { config } = this;

    // ── Player ship (optional per-scene opt-in) ────────────────────
    // The ship and its capture setup are created **before** the formation so
    // an encounter built at spawn time can resolve the player's permanent
    // upgrades (D1: `GymBoss`'s hit pool, `docs/GYM_PARITY.md`). The order is
    // observationally irrelevant to every other gym — player construction and
    // `applySceneSetup` consume no scene RNG and the formation portal is
    // anchored independently of the ship — but it makes the setup state live
    // for `config.createEntity`.
    if (config.player) {
      this.playerSpawnX = config.player.x;
      this.playerSpawnY = config.player.y;
      this.player = new Player(this, {
        x: config.player.x,
        y: config.player.y,
      });
      // Graphics objects are not auto-added to the display list either.
      this.add.existing(this.player);
      this.cursors = this.input.keyboard?.createCursorKeys();
      this.wasd = this.input.keyboard?.addKeys(
        'W,A,S,D',
      ) as WasdKeysLike | undefined;
    }

    // Capture setup loadout/power-ups, applied through the one shared
    // applier so every gym maps a setup to play state identically
    // (AH-0MVNW8VNN004FFK1). No setup ⇒ no change to historical behaviour.
    if (this.pendingSetup) {
      applySceneSetup(
        {
          getPlayer: () => this.player,
          getEffectsRegistry: () => this.getEffectsRegistry(),
        },
        this.pendingSetup,
      );
    }

    // ── Spawn the formation ─────────────────────────────────────────
    const offsets = config.buildOffsets(config.count);
    // Wormhole opens at the formation origin; every entity grows from
    // 1 px to its full size while protected (AC1–AC4, gym parity).
    this._spawnFormation(offsets);
    playSpawnSound();

    // ── Shared Shield/Phase Shift player visuals (parity with PlayScene/gym combat) ──
    // Drawn through the shared CombatEffectVisuals helper so the enemy gym
    // cannot drift from the other scenes (AH-0MUICQC34005QOYF).
    this.shieldBubble = this.add.graphics();
    this.shieldBubble.setDepth(50);
    this.shieldBubbleDrawn = false;
    this.forceFieldBubble = this.add.graphics();
    this.forceFieldBubble.setDepth(51);
    this.thornsAura = this.add.graphics();
    this.thornsAura.setDepth(52);
    // Chrono Field active-field ring — a ground-level field boundary drawn
    // beneath the ship/enemies/bullets (AH-0MWWDSBSY0025AE6).
    this.chronoFieldRing = this.add.graphics();
    this.chronoFieldRing.setDepth(CHRONO_RING_DEPTH);

    // ── Controls (bottom-right HUD, minimal) ───────────────────────
    // AH-0MUAYB7O4009LWBF — repositioned from bottom-left to avoid
    // overlap with the bottom-left anchored gym editor panels.
    this.explodeButton = this._addButton(
      GAME_WIDTH - 120,
      GAME_HEIGHT - 60,
      'EXPLODE',
      LABEL_STYLE,
    );
    this.shootButton = this._addButton(
      GAME_WIDTH - 240,
      GAME_HEIGHT - 60,
      'SHOOT: OFF',
      LABEL_STYLE,
    );

    this.explodeButton.on('pointerdown', () => this.explodeRandom());
    this.shootButton.on('pointerdown', () => this.toggleShooting());

    // Scene-level firing default (AH-0MVXV0DT50028RF8): the performance stress
    // gym boots with firing ON through `config.shootEnabled`. Applied after the
    // formation spawned so every entity inherits the state, and after the HUD
    // exists so the label matches. Absent/false ⇒ the historical OFF start.
    if (config.shootEnabled) {
      this.shootEnabled = true;
      for (const entity of this.entities) entity.shootEnabled = true;
      this.shootButton.setText('SHOOT: ON');
    }

    // Scenario parameter (AH-0MVRMI0Q7001KG4Y): a capture setup may start the
    // formation with firing already on. Applied after the formation spawned so
    // every entity inherits the state, and after the HUD exists so the label
    // matches. Absent ⇒ the historical OFF start (no behaviour change). A
    // setup always wins over the scene-level default above.
    if (typeof this.pendingSetup?.shootEnabled === 'boolean') {
      this.shootEnabled = this.pendingSetup.shootEnabled;
      for (const entity of this.entities) {
        entity.shootEnabled = this.shootEnabled;
      }
      this.shootButton.setText(
        this.shootEnabled ? 'SHOOT: ON' : 'SHOOT: OFF',
      );
    }

    this.statusText = this.add.text(
      GAME_WIDTH - 10,
      GAME_HEIGHT - 36,
      `SCORE: n/a — ${config.statusLabel}: ${this.entities.length}`,
      {
        fontFamily: 'monospace',
        fontSize: '12px',
        color: '#888888',
      },
    ).setOrigin(1, 0);

    // ── Hint line (centred, above the controls) ─────────────────────
    this.add.text(GAME_WIDTH / 2, GAME_HEIGHT - 12, config.hintText, {
      fontFamily: 'monospace',
      fontSize: '12px',
      color: '#555555',
    }).setOrigin(0.5);

    // ── Back to gym index ───────────────────────────────────────────
    addBackToIndexButton(this);

    // ── ESC key — return to main menu (AH-0MU9LRTK3004KR04) ────────
    addBackToMenuOnEsc(this);

    // ── Optional power-up layer (opt-in via config.powerUps) ────────
    this._initPowerUpLayer();

    // ── Mineral layer: seed 100 random minerals + HUD hold bar ─────
    this._initMineralLayer();

    // Ensure any stale countdown state from a prior create() (e.g. after
    // a manual _onRespawn that rebuilt the formation) is cleared so a
    // fresh scene never starts mid-countdown.
    this._cancelRespawnCountdown();

    // Start the opt-in wave-timeout for this run (AH-0MUNR5LM1004B223).
    this.startWaveTimeout();

    // Tear down all scene-owned objects on shutdown so a stop/restart of
    // the same instance leaks nothing (AH-0MUII3FYN0072QRT, gap 10).
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.teardownRunState());
  }

  /**
   * Resets shared per-run state (effects registry + bullet/effect
   * registries via the core) plus this scene's own per-run state:
   * formation, bullets, player, power-up layer, mineral layer, HUD and
   * wipe/countdown. Called at the top of `create()`
   * (AH-0MUII3FYN0072QRT, gap 10).
   */
  protected override resetRunState(): void {
    super.resetRunState();
    this.entities = [];
    this.combatMusicWaveEnemyBudget = null;
    this.bullets = [];
    this.player = null;
    this.playerSpawnX = null;
    this.playerSpawnY = null;
    this.shootEnabled = false;
    this.powerUpsEnabled = false;
    this.powerUpDrops = [];
    this.powerUpSpawner = null;
    this.powerUpPlacement = null;
    this.powerUpSpawnInterval = 0;
    this.powerUpSpawnTimer = 0;
    this.powerUpSpawnCount = 0;
    this.asteroidExtraLifeDropChance = 0;
    this.hud = null;
    this.shieldBubble = null;
    this.shieldBubbleDrawn = false;
    this.forceFieldBubble = null;
    this.thornsAura = null;
    this.thornsAuraDrawn = false;
    this.chronoFieldRing = null;
    this.chronoFieldRingDrawn = false;
    this.minerals = [];
    this.mineralsSeeded = 0;
    this.mineralHoldModel.reset();
    this.mineralChoiceOpen = false;
    this.mineralChoiceOptions = [];
    // Pass the shared `wormholeEffects` registry exactly as `PlayScene` does,
    // so closing on reset removes the live wormhole (and its glow/pulse ring)
    // from the registry instead of leaving it for SHUTDOWN
    // (AH-0MVD2N9MM0007NGZ parity).
    this._wormhole.close(this.wormholeEffects);
    this._resolveFormationBase();
  }

  /**
   * Destroys every scene-owned object on `SHUTDOWN` after the shared core
   * teardown has run, so a stop/restart leaks nothing (AC2).
   */
  protected override teardownRunState(): void {
    super.teardownRunState();
    this._cancelRespawnCountdown();
    // The countdown overlay Text is a display-list child destroyed by the
    // DisplayList shutdown; drop the reference so a restart's respawn
    // creates a fresh overlay on the new display list.
    this.countdownText = null;

    for (const entity of this.entities) entity.destroy(true);
    this.entities = [];

    for (const bullet of this.bullets) bullet.graphics.destroy();
    this.bullets = [];

    // Null-out the player reference so any stale callback does not
    // reach the destroyed ship.
    this.player = null;

    // Reset scene toggle state so a fresh create() starts clean.
    this.shootEnabled = false;

    // Tear down any power-up drops owned by the scene.
    for (const drop of this.powerUpDrops) drop.graphics.destroy();
    this.powerUpDrops = [];
    this.powerUpSpawnCount = 0;

    for (const mineral of this.minerals) mineral.destroy();
    this.minerals = [];
    this.mineralHoldModel.reset();
    this.mineralChoiceOpen = false;
    this.mineralChoiceOptions = [];

    this.hud?.destroy();
    this.hud = null;
    this.shieldBubble?.destroy();
    this.shieldBubble = null;
    this.shieldBubbleDrawn = false;
    this.forceFieldBubble?.destroy();
    this.forceFieldBubble = null;
    this.thornsAura?.destroy();
    this.thornsAura = null;
    this.thornsAuraDrawn = false;
    this.chronoFieldRing?.destroy();
    this.chronoFieldRing = null;
    this.chronoFieldRingDrawn = false;

    // Clear glide state so a stop/restart starts fresh (AH-0MUL15N63003PUDB).
    this.reanchor.reset();
  }

  // ── Button helpers ───────────────────────────────────────────────

  protected _addButton(
    x: number,
    y: number,
    label: string,
    style: Phaser.Types.GameObjects.Text.TextStyle,
  ): Phaser.GameObjects.Text {
    const button = this.add.text(x, y, label, style);
    button.setInteractive({ useHandCursor: true });
    return button;
  }

  /** Destroys a random surviving enemy with an explosion animation. */
  explodeRandom(): void {
    const alive = this.entities.filter((e) => e.alive);
    if (alive.length === 0) return;
    const victim = alive[Math.floor(Math.random() * alive.length)];
    victim.destroySelf();
    if (victim.playDestructionAudio) {
      victim.playDestructionAudio();
    } else {
      playDestructionSound();
    }
    // Elite death behaviour (AH-0MWU6673N008FO1D, AH-0MWZERK75006FD3B): this
    // gym-only EXPLODE control bypasses the shared kill finalisation, but the
    // dispatch is not lost — every kill path ends in `destroySelf()`, which
    // runs the shared pre-destruction seam before the hull is hidden, so a
    // splitter's children burst out of the still-visible wreck and a volatile
    // still bursts, exactly as a player-bullet kill does.
    // Shared mineral kill-drop rule (GDD §4.5) — the EXPLODE path bypasses
    // `onEnemyDestroyed`, so it must drop here too (no double-drop: the two
    // paths are mutually exclusive).
    this._dropMineralsForKill(victim);
    // Per-kill Extra Life roll follows the same bypass (AH-0MV6M2M9P0078N4S).
    this._rollAsteroidExtraLife(victim);
    // Dynamic-replacement seam (Asteroid split children, GDD §4.1).
    this.config.onEntityDestroyed?.(victim);
    this.statusText.setText(
      `exploded: ${victim.offset.row}:${victim.offset.col} — ${this.config.statusLabel}: ${this.aliveCount}`,
    );
  }

  /** Toggles firing for the whole formation. */
  toggleShooting(): void {
    this.shootEnabled = !this.shootEnabled;
    for (const entity of this.entities) entity.shootEnabled = this.shootEnabled;
    this.shootButton.setText(this.shootEnabled ? 'SHOOT: ON' : 'SHOOT: OFF');
  }

  // ── Power-up layer (spawning, cadence, placement) ────────────────

  /** Initialises the opt-in power-up layer and spawns the first drop. */
  private _initPowerUpLayer(): void {
    // The per-kill Extra Life chance is loaded for every gym, even when the
    // cadence layer is disabled: GymMinerals demonstrates the shared rule
    // without cadence drops (AH-0MV6M2M9P0078N4S).
    this.asteroidExtraLifeDropChance = loadRules().asteroidExtraLifeDropChance;
    const cfg = this.config.powerUps;
    if (!cfg) {
      this.powerUpsEnabled = false;
      return;
    }

    this.powerUpsEnabled = true;
    const rules = loadRules();
    const rng = cfg.rng ?? Math.random;

    this.powerUpPlacement =
      cfg.placement ?? new RandomAvoidingPlacement({ rng });
    this.powerUpSpawner =
      cfg.spawner ??
      this._buildDefaultDropSpawner(
        rules.powerUpWeights,
        rules.weaponWeights,
        rng,
      );
    this.powerUpSpawnInterval =
      cfg.spawnInterval ?? rules.powerUpSpawnInterval;
    this.powerUpPlacementMargin =
      cfg.margin ?? DEFAULT_POWER_UP_PLACEMENT_MARGIN;
    this.powerUpSpawnTimer = this.powerUpSpawnInterval;

    // The registry is reset by `resetRunState()` at the top of `create()`,
    // so it is already clean here; only the standalone HUD is rebuilt per
    // scene start (lives visible so Extra Life is observable). Sharing the one
    // reset path stops the registry drifting on restart (gap 10).
    // Weapon levels and the six-slot state come from the one shared HUD
    // wiring (AH-0MVVJRRN10038VFR AC4).
    this.hud = new HUD(
      this,
      this.effectsRegistry,
      combatHudOptions(() => this.player, { showLives: true }),
    );

    // One drop on screen immediately so the layer is observable at boot.
    this._spawnPowerUpDrop();
  }

  /** Snapshot of the live bodies a drop must avoid (enemies + player). */
  private _powerUpPlacementContext(): PlacementContext {
    const enemies = this.entities
      .filter((entity) => entity.alive)
      .map((entity) => {
        // (AH-0MV8BSMXC0097KLW) A spawning entity is mid-emergence — its
        // transient transit position hugs the wormhole and would mislead drop
        // placement (drops may land under a magnet-drawn player later in the
        // formation's arrival). Avoid the slot it settles on instead.
        let x = entity.x;
        let y = entity.y;
        const state = getSpawnState(entity as unknown as SpawnAnimatable);
        if (state) {
          x = state.destX;
          y = state.destY;
        }
        return { x, y, radius: entity.getHitRadius() };
      });
    const player = this.player
      ? { x: this.player.x, y: this.player.y, radius: SHIP_SIZE / 2 }
      : { x: -1e6, y: -1e6, radius: 0 };

    return {
      width: GAME_WIDTH,
      height: GAME_HEIGHT,
      margin: this.powerUpPlacementMargin,
      // Clearance uses the pickup bubble, not the icon: the shared collection
      // gate fires at `dropCollectRadius(POWER_UP_DROP_SIZE, scale)`, so a
      // drop placed at the bare icon radius would already sit inside the
      // bubble at full scale and be collected without an intentional approach
      // (AH-0MWRUY23U0079IUG).
      dropRadius: dropBubbleRadius(POWER_UP_DROP_SIZE),
      enemies,
      player,
    };
  }

  /** Spawns one drop at a placement-strategy position (cadence path). */
  private _spawnPowerUpDrop(): void {
    if (
      !this.powerUpsEnabled ||
      !this.powerUpSpawner ||
      !this.powerUpPlacement
    ) {
      return;
    }

    const id = this._drawNextDrop(
      this.powerUpSpawner,
      this._resolveDropSlotState(),
      {
        // Life-adaptive Extra Life weight (AH-0MW8178ZR0090CNY). Formation
        // gyms have no run lives; the shared live registry starts at 3, the
        // same as the `runStartingLives` default, so the gym consumes the
        // single shared curve at a deterministic 1× baseline (gym↔game
        // parity, AH-0MUGZDTFX004RBD1).
        baseWeight: loadRules().powerUpWeights.extra_life,
        multiplier: extraLifeAdaptiveMultiplier(
          this.getEffectsRegistry().lives(),
        ),
      },
    );
    const { x, y } = this.powerUpPlacement.place(
      this._powerUpPlacementContext(),
    );
    this.spawnPowerUpDrop(id, x, y);
    this.powerUpSpawnCount += 1;
  }

  /**
   * Spawns a drop of *id* at (x, y). Weapon drops (spread/dual/rapid/
   * reset) are rendered with the weapon icon; power-up drops with the
   * power-up icon. Public so tests (and future live controls) can place
   * a deterministic drop; returns null when the power-up layer is
   * disabled.
   */
  spawnPowerUpDrop(
    id: DropId,
    x: number,
    y: number,
  ): FormationSceneDrop | null {
    if (!this.powerUpsEnabled) return null;
    return this._createDrop(id, x, y);
  }

  /**
   * Spawns a **guaranteed** field drop regardless of whether the opt-in
   * cadence power-up layer is enabled (AH-0MW8178ZR0090CNY AC4). Unlike the
   * public {@link spawnPowerUpDrop}, this is not gated on `powerUpsEnabled`, so
   * a guaranteed drop (the mini-boss Extra Life in `GymMiniBoss`) is honoured
   * even in a gym that disables cadence drops. Uses the shared `_createDrop`
   * primitive so the icon/lifecycle are identical to every other drop.
   */
  protected spawnGuaranteedDrop(
    id: DropId,
    x: number,
    y: number,
  ): FormationSceneDrop {
    return this._createDrop(id, x, y);
  }

  /**
   * Builds and registers a drop of `id` at (x, y) through the shared
   * icon/lifecycle primitives. Unlike the public `spawnPowerUpDrop`, this is
   * not gated on the opt-in cadence layer, so the per-kill Extra Life seam
   * works in gyms without field drops (AH-0MV6M2M9P0078N4S).
   */
  private _createDrop(id: DropId, x: number, y: number): FormationSceneDrop {
    const graphics = this.add.graphics();
    graphics.setPosition(x, y);
    if (isWeaponDrop(id)) {
      drawWeaponDrop(graphics, id, 0, 0, POWER_UP_DROP_SIZE);
    } else {
      drawPowerUpDrop(graphics, getPowerUpById(id).id, 0, 0, POWER_UP_DROP_SIZE);
    }
    graphics.setScale(0);

    const drop: FormationSceneDrop = {
      powerUp: new PowerUp(isWeaponDrop(id) ? 'shield' : id),
      id: isWeaponDrop(id) ? 'shield' : id,
      weaponDropId: isWeaponDrop(id) ? id : undefined,
      dropId: id,
      x,
      y,
      graphics,
    };
    this.powerUpDrops.push(drop);
    return drop;
  }

  /**
   * Advances drop lifecycles, resolves fly-over collection, spawns the
   * next drop when the configured interval has elapsed and no previous
   * drop is still live (one drop on screen at a time), handles Teleport
   * teleport, ticks the effects registry and refreshes the HUD.
   */
  private _updatePowerUpLayer(dt: number): void {
    // Per-kill Extra Life drops can exist even when the cadence layer is
    // disabled (GymMinerals), so always advance any live drops; only the
    // cadence spawn source is opt-in (AH-0MV6M2M9P0078N4S).
    if (this.powerUpsEnabled || this.powerUpDrops.length > 0) {
      // Single shared drop sequence (gap 4): Bomb notice, Magnet magnet,
      // lifecycle, overlap collection, absorb VFX. Only the spawn *source*
      // (the cadence below) differs from the game (OQ6).
      this.powerUpDrops = this._updateDropLayer(this.powerUpDrops, dt);
    }

    if (!this.powerUpsEnabled) return;

    this.powerUpSpawnTimer -= dt;
    if (this.powerUpSpawnTimer <= 0 && this.powerUpDrops.length === 0) {
      this._spawnPowerUpDrop();
      this.powerUpSpawnTimer = this.powerUpSpawnInterval;
    }
  }

  /**
   * Weapon drops advance their placeholder power-up lifecycle as the
   * collect-gate (the registry/player equipping is handled by the shared
   * `_collectDrop`).
   */
  protected override onWeaponCollected(drop: FormationSceneDrop): void {
    drop.powerUp.tryCollect();
  }

  // ── Teleport (automatic on danger) ─────────────────────────────────────

  /**
   * Teleports are allowed when the opt-in drop layer is active, or whenever
   * a ready Teleport warp is available (the minerals gym grants Teleport through the
   * hold-full choice, not field drops — AH-0MUHMXWGC0058BO4 · AC2).
   */
  protected override canTeleport(): boolean {
    return this.powerUpsEnabled || this.effectsRegistry.hasTeleport();
  }

  /** Enemy hit radius used for teleport destination avoidance (px). */
  protected override getTeleportEnemyHitRadius(): number {
    return this.getEntityHitRadius();
  }

  /** Enemy-bullet hit radius used for teleport avoidance (px). */
  protected override getTeleportBulletHitRadius(): number {
    return this.getBulletHitRadius();
  }

  /** Enemy-bullet collision radius (config-driven; default 6 px). */
  protected override getEnemyBulletRadius(): number {
    return this.getBulletHitRadius();
  }

  // ── Public test accessors ────────────────────────────────────────

  /** All enemies in the scene (alive or destroyed). */
  get formationEntities(): TEntity[] {
    return this.entities.slice();
  }

  /**
   * Registers a dynamically spawned entity (e.g. an asteroid-split child)
   * with the live formation list. Public so a scene config's
   * `onEntityDestroyed` hook can register children without casting into the
   * base's protected `entities` (AH-0MUII3F7Q002O7WX, gap 8).
   */
  registerDynamicEntity(entity: TEntity): void {
    // Dynamically spawned entities (e.g. elite-split children) join at their
    // own spawn point; record the formation base that places their slot there
    // (applyFormationPosition adds offset × spacing back) as their free-path
    // anchor if missing (AH-0MYAIN24X003UT2E).
    if (!this.spawnAnchors.has(entity)) {
      const offset = entity.offset;
      const run = entity.movementPathRun;
      this.spawnAnchors.set(entity, {
        x:
          entity.x -
          offset.col * this.config.spacingX -
          (run?.initialX ?? 0),
        y:
          entity.y -
          offset.row * this.config.spacingY -
          (run?.initialY ?? 0),
      });
    }
    this.entities.push(entity);
  }

  /** Number of enemies still alive. */
  get aliveCount(): number {
    return this.entities.filter((e) => e.alive).length;
  }

  /** Whether firing is currently enabled. */
  get shootingEnabled(): boolean {
    return this.shootEnabled;
  }

  /**
   * The live firing flag of every spawned entity, in formation order
   * (AH-0MVRMI0Q7001KG4Y). Diagnostic seam: a capture setup's `shootEnabled`
   * scenario parameter must reach the entities, not just the HUD button, so
   * this exposes what the scene actually applied.
   */
  getEntityShootingStates(): boolean[] {
    return this.entities.map((entity) => entity.shootEnabled);
  }

  // `isRespawnCountdownActive` / `getRespawnCountdownRemaining` /
  // `getRespawnCountdownText` are inherited from the shared `CombatScene`
  // core (AH-0MUNR5LM1004B223).

  /** Bullets currently in flight. */
  get activeBullets(): TBullet[] {
    return this.bullets.slice();
  }

  /** Current formation base x (for shape verification). */
  get formationX(): number {
    return this.formationBaseX;
  }

  /** Current formation base y. */
  get formationY(): number {
    return this.formationBaseY;
  }

  /**
   * Current origin for the re-anchor-capable (Diver) group: the shared
   * formation base plus the Diver-only re-anchor offset. Non-Diver entities
   * sit on {@link formationX}/{@link formationY} alone.
   */
  get diverFormationX(): number {
    return this.formationBaseX + this.reanchor.anchorX;
  }

  /** Current origin y for the re-anchor-capable (Diver) group. */
  get diverFormationY(): number {
    return this.formationBaseY + this.reanchor.anchorY;
  }

  /** The player ship (null when the config omitted `player`). */
  getPlayer(): Player | null {
    return this.player;
  }

  /** Whether the opt-in power-up layer is active for this scene. */
  isPowerUpLayerEnabled(): boolean {
    return this.powerUpsEnabled;
  }

  /** Shared active-effect registry (effects applied by collected drops). */
  getEffectsRegistry(): EffectsRegistry {
    return this.effectsRegistry;
  }

  /**
   * Draws the shared Shield shield bubble and applies the shared Phase Shift phase ghost
   * each frame (parity with `PlayScene`/`GymPowerUpsCombat`). Safe when no
   * player is present.
   */
  private _updateEffectVisuals(): void {
    this.shieldBubbleDrawn = drawShieldBubble(
      this.shieldBubble,
      this.player,
      this.effectsRegistry,
    );
    drawForceFieldBubble(
      this.forceFieldBubble,
      this.player,
      this.effectsRegistry,
    );
    this.thornsAuraDrawn = drawThornsAura(
      this.thornsAura,
      this.player,
      this.effectsRegistry,
    );
    // Chrono Field active-field ring — same shared helper as PlayScene
    // (AH-0MWWDSBSY0025AE6).
    this.chronoFieldRingDrawn = drawChronoFieldRing(
      this.chronoFieldRing,
      this.player,
      this.effectsRegistry,
    );
    applyPhaseGhost(this.player, this.effectsRegistry, this.invulnerable > 0);
  }

  /** Whether the Chrono Field active-field ring was drawn in the last visual update. */
  isChronoFieldRingVisible(): boolean {
    return this.chronoFieldRingDrawn;
  }

  /** The scene-owned Chrono Field ring graphics (for tests; null after teardown). */
  getChronoFieldRing(): Phaser.GameObjects.Graphics | null {
    return this.chronoFieldRing;
  }

  /** Whether the Thorn Field aura was drawn in the last visual update. */
  isThornsAuraVisible(): boolean {
    return this.thornsAuraDrawn;
  }

  /** Whether the Shield shield bubble was drawn in the last visual update. */
  isShieldBubbleVisible(): boolean {
    return this.shieldBubbleDrawn;
  }

  /** Whether the Phase Shift phase ghost is currently active. */
  isPhaseGhostActive(): boolean {
    return this.effectsRegistry.isPhased;
  }

  /** The shield-bubble Graphics (null before create/teardown; for tests). */
  getShieldBubbleGraphics(): Phaser.GameObjects.Graphics | null {
    return this.shieldBubble;
  }

  /** The standalone effects HUD (null when the power-up layer is disabled). */
  getHUD(): HUD | null {
    return this.hud;
  }

  // ── Mineral layer (GDD §4.5, AH-0MUBVGI62004ED9Q) ───────────────

  /**
   * Seeds `count` random mineral collectables across the play area
   * (default 100 for the gyms). Returns the spawned minerals.
   */
  seedMinerals(count: number): Mineral[] {
    const seeded: Mineral[] = [];
    for (let i = 0; i < count; i++) {
      // Drawn from the scene RNG so a setup seed reproduces the field exactly
      // (AH-0MVNW90FB003H3KM). Defaults to `Math.random` when unseeded.
      const x = 20 + this._sceneRng() * (GAME_WIDTH - 40);
      const y = 20 + this._sceneRng() * (GAME_HEIGHT - 120);
      const mineral = new Mineral(this, { x, y });
      this.minerals.push(mineral);
      seeded.push(mineral);
    }
    this.mineralsSeeded += count;
    return seeded;
  }

  /** Cumulative number of minerals seeded since the gym started. */
  getSeededMineralCount(): number {
    return this.mineralsSeeded;
  }

  /** Live mineral collectables currently on the field (copy). */
  getMinerals(): Mineral[] {
    return [...this.minerals];
  }

  /** Current gym mineral hold value. */
  getMineralHold(): number {
    return this.mineralHoldModel.store;
  }

  /** Current gym mineral hold capacity. */
  getMineralCapacity(): number {
    return this.mineralHoldModel.capacity;
  }

  /** Whether the hold-full choice overlay is open. */
  isMineralChoiceOpen(): boolean {
    return this.mineralChoiceOpen;
  }

  /** The options currently offered by the hold-full choice (copy). */
  getMineralChoiceOptions(): ChoiceOption[] {
    return [...this.mineralChoiceOptions];
  }

  /** Overrides the pluggable choice strategy. */
  setMineralChoiceStrategy(strategy: ChoiceStrategy): void {
    this.mineralChoiceStrategy = strategy;
  }

  /**
   * Injects the scene-level RNG used by the shared mineral kill-drop rule.
   * Exposed so gym tests can make non-asteroid re-drops deterministic; the
   * default (`Math.random`) is used in production.
   */
  setSceneRng(rng: () => number): void {
    this._sceneRng = rng;
  }

  /** Creates the mineral HUD and seeds the field; called from `create()`. */
  private _initMineralLayer(): void {
    const rules = loadRules();
    // First-hold capacity and growth multiplier come from the shared rules,
    // so the gym's hold progression matches the game exactly
    // (AH-0MUKC6IML0082ZR4).
    this.mineralHoldModel.capacity = rules.mineralHoldCapacity;
    this.mineralHoldModel.collectAmount = rules.mineralCollectAmount;
    this.mineralHoldModel.growthMultiplier =
      rules.mineralHoldGrowthMultiplier;
    this.mineralHoldModel.reset();
    this.mineralChoiceOpen = false;
    this.mineralChoiceOptions = [];
    this.mineralsSeeded = 0;
    if (!this.hud) {
      this.hud = new HUD(
        this,
        this.effectsRegistry,
        combatHudOptions(() => this.player, { showLives: false }),
      );
    }
    this._syncMineralHud();
    // `config.minerals === false` skips the demonstration seed only
    // (AH-0MVXV0DT50028RF8): the performance stress gym must measure exactly
    // its enemies + fire, so no non-target mineral load is added.
    if (this.config.minerals !== false) this.seedMinerals(100);
  }

  /**
   * Player collects overlapping minerals into the hold; non-asteroid
   * enemies absorb them. Asteroids are inert to minerals. Runs the shared
   * `collectMinerals` routine — the same code the game runs
   * (AH-0MUII3DHM008L7JF · AC1). The Mineral Scoop attraction pass runs
   * first (shared `_applyMineralScoop`), so a mineral pulled into the hull
   * this frame is collected this frame — matching `PlayScene`.
   */
  private _updateMinerals(dt: number): void {
    if (this.minerals.length === 0) return;
    this._applyMineralScoop(this.minerals, dt);
    // Only mineral-absorbing, non-asteroid entities collect minerals
    // (asteroids are inert — GDD §4.5).
    const absorbers = this.entities.filter(
      (entity): entity is TEntity & MineralAbsorbingEnemy =>
        !(entity instanceof Asteroid) && isMineralAbsorbingEnemy(entity),
    );
    this.minerals = collectMinerals(
      this.minerals,
      this.player,
      absorbers,
      (mineral) => this._collectMineral(mineral),
      { playerPhased: this.isPlayerPhased() },
    );
  }

  /**
   * Collects a mineral into the shared hold, crediting its **worth** (an
   * ordinary dot is 1; a red deposit is `MINERAL_DEPOSIT_VALUE` = 10, paid in
   * one pickup — AH-0MVJ79739008396I); opens the choice when full.
   */
  private _collectMineral(mineral: Mineral): void {
    this.mineralHoldModel.collect(mineral.value);
    this._syncMineralHud();
    // One chime per player pickup through the single shared dispatch
    // (AH-0MWNMRDY60005Z4K). The snapshot is taken after the credit so the
    // filling pickup sounds the full-hull note (AH-0MWW377CQ001QWQI), and
    // before the choice overlay opens.
    this.noteMineralCollected({
      store: this.mineralHoldModel.store,
      capacity: this.mineralHoldModel.capacity,
    });
    if (this.mineralHoldModel.isFull) this.openMineralChoice();
  }

  /** Mirrors the gym hold onto the HUD mineral hold bar. */
  private _syncMineralHud(): void {
    this.hud?.setMineralStore(
      this.mineralHoldModel.store,
      this.mineralHoldModel.capacity,
    );
  }

  /**
   * Opens the hold-full choice overlay, pausing the gym scene and launching
   * `MineralChoiceScene` with the single `onSelect` contract. The pick is
   * applied permanently and the hold resolved with any overflow.
   */
  openMineralChoice(): ChoiceOption[] {
    if (this.mineralChoiceOpen) return [...this.mineralChoiceOptions];
    // The run's permanent snapshots, read once: the offer pool and the
    // top-left owned-loadout panel must never disagree (AH-0MVCRKAPL000L68Y).
    const weaponLevels = this.player?.getWeaponLevels() ?? [];
    const powerUpLevels = this.player?.getPowerUpLevels() ?? [];
    this.mineralChoiceOptions = this.mineralChoiceStrategy.choose(3, undefined, {
      // Offer level-ups for weapons the player already owns (parent
      // AH-0MUPMPCB2009J54J); an unarmed player falls back to the base pool.
      weaponLevels,
      // Offer level-ups for power-ups the player already owns (parent
      // AH-0MUV5CLVO002ZHS9); an unowned player falls back to the base pool.
      powerUpLevels,
      // Temporary (field-pickup) stacks hold a slot too, so the gate in the
      // shared builder sees the identical state as the game (gym↔game parity,
      // parent AH-0MVLIJT3M005HPHF producer Q4a/Q6a).
      tempPowerUpIds: this.player?.getTempPowerUpIds() ?? [],
      tempWeaponIds: this.player?.getTempWeaponIds() ?? [],
    });
    this.mineralChoiceOpen = true;
    // Fade the gym player's engine hum out across the pause; it ramps back
    // in on resume — the same shared seam as PlayScene
    // (AH-0MV70Y2XY005J2HI · gym↔game parity).
    this.fadeThrusterHumForHoldFull();
    this.scene.launch('MineralChoiceScene', {
      options: [...this.mineralChoiceOptions],
      // Top-left permanent loadout panel, from the same permanent snapshots
      // the offers were priced from (AH-0MVCRKAPL000L68Y · gym↔game parity).
      ownedUpgrades: buildOwnedLoadout(powerUpLevels, weaponLevels),
      // Frozen player-fire schedule so the reduced-volume ghost fire
      // continues on the same grid while paused — same payload as PlayScene
      // (AH-0MV55O9R5005W6J0 · gym↔game parity).
      fireSchedule: buildHoldFullFireSchedule(this.player),
      onSelect: (index: number) => this.selectMineralChoice(index),
    });
    this.scene.pause();
    return [...this.mineralChoiceOptions];
  }

  /**
   * Applies the chosen option permanently for the gym run, resumes the gym
   * scene, and resolves the hold with the override carry
   * (store = collected − capacity). Returns the chosen option, or null for
   * an out-of-range index.
   */
  selectMineralChoice(index: number): ChoiceOption | null {
    const option = this.mineralChoiceOptions[index];
    if (!option) return null;
    applyMineralChoiceReward(option, this.effectsRegistry, this.player);
    this.mineralChoiceOpen = false;
    this.mineralChoiceOptions = [];
    this.mineralHoldModel.resolve();
    this._syncMineralHud();
    // Re-base the frozen beat clock across the overlay + countdown pause so
    // the gym's real fire resumes phase-locked (AH-0MV55OAQT004NMSN · AC3).
    const overlay = this.scene.manager.getScene(
      'MineralChoiceScene',
    ) as MineralChoiceScene | null;
    this.rebaseBeatClockForHoldFullResume(overlay?.getOverlayElapsedMs() ?? 0);
    this.scene.resume();
    return option;
  }

  /** The live power-up drops currently on screen. */
  getPowerUpDrops(): FormationSceneDrop[] {
    return [...this.powerUpDrops];
  }

  /** In-flight absorb animations for collected drops (test seam). */
  getCollectAnimations(): CollectAnimationHandle[] {
    return [...this.collectAnimations];
  }

  /** Cumulative number of drops spawned since the scene started. */
  getPowerUpSpawnCount(): number {
    return this.powerUpSpawnCount;
  }

  /** The configured seconds between spawns. */
  getPowerUpSpawnInterval(): number {
    return this.powerUpSpawnInterval;
  }

  /** The active ID spawner (null when the layer is disabled). */
  getPowerUpSpawner(): PowerUpSpawner<DropId> | null {
    return this.powerUpSpawner;
  }

  /** Replaces the ID spawner (used by tests and live controls). */
  setPowerUpSpawner(spawner: PowerUpSpawner<DropId>): void {
    this.powerUpSpawner = spawner;
  }

  /** The active placement strategy (null when the layer is disabled). */
  getPowerUpPlacement(): PowerUpPlacement | null {
    return this.powerUpPlacement;
  }

  /** Replaces the placement strategy (used by tests). */
  setPowerUpPlacement(placement: PowerUpPlacement): void {
    this.powerUpPlacement = placement;
  }

  /**
   * Updates the spawn interval (seconds). Ignored when not a positive
   * finite value. The next spawn uses the new cadence.
   */
  setPowerUpSpawnInterval(seconds: number): void {
    if (!Number.isFinite(seconds) || seconds <= 0) return;
    this.powerUpSpawnInterval = seconds;
    this.powerUpSpawnTimer = seconds;
  }

  /** Player bullets currently in flight. */
  getPlayerBullets(): PlayerBullet[] {
    return this.playerBullets.slice();
  }

  /** Arrow-key bindings for the player (undefined when no keyboard). */
  getCursors(): Phaser.Types.Input.Keyboard.CursorKeys | undefined {
    return this.cursors;
  }

  /** WASD bindings for the player (undefined when no keyboard). */
  getWasd(): WasdKeysLike | undefined {
    return this.wasd;
  }

  /** Number of times the player ship has been hit (informational only). */
  getPlayerHitCount(): number {
    return this.playerHitCount;
  }

  /** True while the player is invulnerable (blinking) after a respawn. */
  isPlayerInvulnerable(): boolean {
    return this.invulnerable > 0;
  }

  /** Seconds of invulnerability remaining (0 once the blink ends). */
  getPlayerInvulnerableRemaining(): number {
    return Math.max(0, this.invulnerable);
  }

  /** Active player-explosion VFX graphics (empty once the tweens end). */
  getPlayerExplosions(): Phaser.GameObjects.Graphics[] {
    return this.playerExplosions.slice();
  }

  /** Active composed player-death juice effects (empty once torn down). */
  getPlayerDeathEffects(): Phaser.GameObjects.GameObject[] {
    return this.playerDeathEffects.slice();
  }

  /** Hit radius (px) used for player-bullet vs entity collisions. */
  getEntityHitRadius(): number {
    return this.config.entityHitRadius ?? DEFAULT_ENTITY_HIT_RADIUS;
  }

  /** Hit radius (px) used for enemy-bullet collision checks. */
  getBulletHitRadius(): number {
    return this.config.bulletHitRadius ?? DEFAULT_BULLET_HIT_RADIUS;
  }

  // ── Scene update loop ────────────────────────────────────────────

  /** Phaser per-frame hook — delegates to the deterministic `tick`. */
  update(_time: number, delta: number): void {
    this.tick(delta / 1000);
  }

  /**
   * One deterministic simulation step (seconds). Drives the formation
   * drift, per-entity positioning, enemy bullet lifecycle, and (when
   * `config.player` is set) the player ship: input → thrust, auto-fire
   * in the direction of travel, and player-bullet lifecycle. Called by
   * Phaser's `update` and by tests.
   */
  tick(dt: number): void {
    const { config } = this;

    // World slow-motion beat (parent AH-0MWW50H0B002U6XU, slice
    // AH-0MWWDJCPS0005UQB): during the teleport grow phase the deliberate
    // world consumers below run at ¼ speed via this composed factor. The shared
    // player step (`_tickPlayer`) applies the same factor internally and
    // advances the teleport sequence at real time, so the tunnel never slows.
    const wdt = dt * this.teleportTimeScale();

    // Advance the formation base unconditionally. A `march` block (Space
    // Invaders archetype, AH-0MV01EDZS0005R20) steps, reverses at the arena
    // edge and drops a row via the shared pure policy; every other formation
    // keeps the continuous rightward drift, respawning off the left edge once
    // it has fully crossed (the obsolete formation-hold seam was removed in
    // AH-0MUAYB957002EMYV). No entity can freeze the movement.
    if (this.marchState) {
      const alive = this.entities.reduce(
        (count, entity) => count + (entity.alive ? 1 : 0),
        0,
      );
      this.marchState = advanceMarch(
        this.marchState,
        wdt,
        alive,
        this._marchOptions(),
      );
      this.formationBaseX = this.marchState.x;
      this.formationBaseY = this.marchState.y;
    } else {
      this.formationBaseX += config.driftSpeed * wdt;
      if (this.formationBaseX > GAME_WIDTH + 60) {
        this.formationBaseX = this._respawnX();
      }
    }

    // Diver re-anchor (GDD §4.1 — E2, AH-0MUAYB957002EMYV): if a Diver's
    // attack finished, re-base the Diver-group origin so its slot coincides
    // with the attack end. Applied after the drift and before the positioning
    // pass so the Divers use the new origin in the same frame; every other
    // enemy is unaffected (AH-0MUL15N63003PUDB).
    const reanchorApplied = this._applyFormationReanchor();

    // Live mineral-seek: push the scene's live mineral field so a roaming
    // seeker (Harvester) steers toward the nearest live mineral, and push
    // the live player position so aimed enemies target the ship — both
    // through the single shared helper used by PlayScene and GymLevel
    // (AH-0MV5SDNI2008RWQ2). The pushes run before the entity loop so the
    // fire collected below uses the fresh aim.
    pushSeekTargets(this.entities, this.minerals);
    pushAimTargets(this.entities, this.player);

    // Position each enemy from the formation base + its own offset.
    for (const entity of this.entities) {
      // Roaming enemies (e.g. Asteroid) advance their own straight-line
      // motion + wrap + rotation; a no-op for formation enemies.
      entity.updatePosition?.(wdt);

      // Only re-anchor-capable entities (Divers) ride the Diver re-anchor
      // offset; every other enemy uses the shared base alone and therefore
      // stays where it is when a Diver re-anchors (AC5).
      const isDiver = entity.consumeFormationReanchor != null;
      // A splitter elite's child leaves the wreck at speed and settles back
      // into ordinary movement (AH-0MWZERK75006FD3B). The shared stepper owns
      // the geometry; the offset is added to the slot the pass already
      // derives, so no archetype needs a burst-aware movement path.
      const burst = stepEliteSplitBurst(entity.eliteSplitBurst, wdt);
      // Shared movement-path layer (AH-0MXCE29Y80029ADH): stepped by the one
      // shared seam and layered on top of the base the shared anchor rule
      // resolves — free-path archetypes anchor at their spawn base (the
      // formation `driftX` slide is dropped for them), tethered paths keep
      // the live formation base (AH-0MYAIN24X003UT2E), exactly as
      // `PlayScene._moveEnemies` and `GymLevel._moveEnemies` do. No path →
      // the frozen zero offset (byte-for-byte today's behaviour).
      const run = entity.movementPathRun;
      const anchor = this.spawnAnchors.get(entity);
      const base = resolveMovementPathBase(
        run,
        this.formationBaseX,
        this.formationBaseY,
        anchor?.x ?? this.formationBaseX,
        anchor?.y ?? this.formationBaseY,
        this.pathBaseScratch,
      );
      const pathOffset = advanceMovementPath(run, wdt);
      entity.applyFormationPosition(
        base.x + (isDiver ? this.reanchor.anchorX : 0) + burst.x + pathOffset.x,
        base.y + (isDiver ? this.reanchor.anchorY : 0) + burst.y + pathOffset.y,
        wdt,
        config.spacingX,
        config.spacingY,
      );

      // Collect any bullets the entity fired this frame (uses the fresh aim).
      this.bullets.push(...config.collectBullets(entity, this.time.now));
    }

    // If a re-anchor fired (now or on an earlier frame), ease every entity
    // from its old position to the live (drifting) slot over a short glide
    // (AH-0MUL15N63003PUDB). The shared controller owns the rule (D2).
    this.reanchor.afterPositioning(wdt, reanchorApplied);

    // Shared post-motion edge wrap (AH-0MVKXBWDY008R0YH, parent
    // AH-0MV9G3DZ9003P7P8 AC3): the same seam `PlayScene._moveEnemies` runs,
    // applied once after the positioning pass so the game and every gym wrap
    // on the same period. Position only — velocity/heading are preserved —
    // and non-aware archetypes (`march`, `centipede`) are untouched.
    applyPostMotionWrapAll(this.entities, PLAYFIELD_WORLD);

    // Advance the wormhole spawn animation (AC1–AC4): grown enemies are
    // marked spawned and the wormhole closes once every entity has finished.
    this._updateSpawnAnimations(wdt);

    // Shared boss advance (AH-0MUII3E5E006A93F, AC1): appended boss bullets
    // are advanced by the shared bullet lifecycle below, matching the
    // PlayScene ordering relative to collisions. A no-op without a boss.
    this._advanceBoss(wdt);

    // Advance bullets; wrap across all four edges and expire by lifetime
    // (AH-0MU960UTE001PTV0). Bullets are never culled for off-screen
    // position. Shared with PlayScene/GymPowerUpsCombat so the semantics
    // cannot drift (AH-0MUII3CF00024EDM, gap 3).
    this._advanceEnemyBullets(wdt);

    // ── Player ship: shared control step + bullet lifecycle ────
    if (this.player) {
      // Shared input → timers → multipliers → physics → auto-fire step
      // (AH-0MUII39KX007YUQ0, AC1).
      this._tickPlayer(dt);
      this._advancePlayerBullets(wdt);

      // Automatic defence (Phase Shift / Teleport): feed live danger before
      // collision gating so a trigger this frame protects this frame
      // (parent AH-0MUIYX1EE008FVS8; AH-0MUZE4AIP009HZWC).
      this._updateAutoDefence(dt);

      // Collisions + post-hit invulnerability blink (player component only).
      this._handleCollisions();
      this._updateInvulnerability(wdt);
    }

    // Advance the shared music state machine/duck timers (gym-game parity
    // with `PlayScene.tick`, AH-0MVMH3B84007LT7Q AC4).
    this.tickCombatMusic(dt * 1000);

    // ── Mineral layer: collection + hold-full choice ────────────────
    this._updateMinerals(wdt);

    // ── Optional power-up layer: cadence + drop lifecycles ───────────
    this._updatePowerUpLayer(wdt);

    // ── Effect timers + HUD — independent of the opt-in drop layer ───
    // Timed effects (e.g. Phase Shift granted on teleport arrival) and the HUD must
    // advance in every gym, not only those with field drops.
    this.effectsRegistry.tick(wdt);
    this.hud?.refresh();

    // ── Shared Shield/Phase Shift player visuals (parity with the other scenes) ──
    // Runs after the power-up layer so a drop collected this frame is
    // reflected immediately. Safe when no player is present.
    this._updateEffectVisuals();
    this._updatePhaseShiftJuice(wdt);

    // ── Opt-in wave-timeout: detonate survivors before wipe detection ──
    // Runs first so a timeout that wipes the wave is observed by the
    // countdown tick below (AH-0MUNR5LM1004B223).
    this._advanceWaveTimeout(wdt);
    this._drawWaveTimeoutBar();

    // ── Wipe detection → 3s countdown → formation respawn ───────────
    this._tickRespawnCountdown(wdt);
  }

  /**
   * Advances the wormhole spawn animation for every spawning entity.
   * Once all entities have finished growing the wormhole closes and
   * every entity is marked fully spawned (AC1–AC4, gym parity).
   */
  private _updateSpawnAnimations(dt: number): void {
    let anySpawning = false;
    // `getEnemyEntities()` is the scene's full live set: the formation
    // entities here, plus anything a subclass adds (GymBoss's phase minions),
    // so a summoned minion's spawn animation advances on the shared tick too
    // (AH-0MV8BSMXC0097KLW).
    for (const entity of this.getEnemyEntities()) {
      const spawnState = entity as unknown as { isSpawning?: boolean; setSpawning?(v: boolean): void };
      if (!spawnState.isSpawning) continue;
      // One shared emergence step (AH-0MVNTY0700053T9E): growth writes the
      // absolute scale, then the shimmer layers its pulse on top — the same
      // call the game and every other gym run.
      const stillGrowing = updateSpawnEmergence(
        entity as unknown as SpawnAnimatable,
        dt,
      );
      if (stillGrowing) {
        anySpawning = true;
      } else {
        spawnState.setSpawning?.(false);
      }
    }
    if (!anySpawning) this._wormhole.close(this.wormholeEffects);
  }

  /**
   * Test seam: immediately completes any in-progress wormhole spawn
   * animations without ticking the whole scene (AH-0MURBER4L00821RR).
   * Not used by gameplay.
   */
  finishSpawnAnimations(): void {
    for (const entity of this.getEnemyEntities()) {
      const spawnState = entity as unknown as { isSpawning?: boolean; setSpawning?(v: boolean): void };
      if (!spawnState.isSpawning) continue;
      updateSpawnAnimation(entity as unknown as SpawnAnimatable, 10);
      spawnState.setSpawning?.(false);
    }
    this._wormhole.close(this.wormholeEffects);
  }

  /** True while the formation's wormhole is live (single-live controller). */
  isWormholeOpen(): boolean {
    return this._wormhole.isOpen;
  }

  /**
   * Instantiates a fresh formation at the current base and, for parity with
   * `PlayScene.spawnWave()`, marks every entity spawning (1 px growth) and
   * opens the formation's wormhole through the shared single-live controller
   * (AH-0MV9KHLV8006GMX6). Used by `create()`, `respawnFormation()` and
   * `respawnWithCarriedSurvivors()` so the fresh-spawn path cannot drift.
   */
  private _spawnFormation(offsets: readonly FormationOffset[]): void {
    // Wave/formation start drives the shared wave-combat music state through
    // the same core hook as `PlayScene.spawnWave` (AH-0MVMH3B84007LT7Q AC4).
    this.notifyWaveStartForMusic();
    // Spawn order index, so an authored elite elevation lands on exactly one
    // slot (mirrors the game's per-spawn plan flag).
    let spawnIndex = 0;
    // Shared portal placement (AH-0MV8BR9Y70079TKC, AC5): with no player
    // ship the portal stays at the formation base and the formation is laid
    // out relative to it — the same `placeWavePortal` code path `PlayScene`
    // uses (gym↔game parity), so gym behaviour is unchanged.
    const portal = placeWavePortal({
      formation: formationExtents(
        offsets.map((offset) =>
          computeFormationPosition(
            0,
            0,
            offset,
            this.config.spacingX,
            this.config.spacingY,
          ),
        ),
      ),
      anchor: { x: this.formationBaseX, y: this.formationBaseY },
      playfield: { width: GAME_WIDTH, height: GAME_HEIGHT },
    });
    for (const offset of offsets) {
      const slot = computeFormationPosition(
        portal.x,
        portal.y,
        offset,
        this.config.spacingX,
        this.config.spacingY,
      );
      // One spawn is elevated when the scenario authored an elite
      // (AH-0MWU6673N008FO1D): the spawn keeps its ordinary slot/transit and
      // only the shared elite modifiers differ — the same shape the game's
      // per-spawn plan flag produces, never a whole-archetype variant.
      const eliteSpawn = this.config.eliteSpawn;
      const elite: EliteSpawnModifiers | undefined =
        eliteSpawn && spawnIndex === eliteSpawn.slotIndex
          ? { behaviour: eliteSpawn.behaviour, bonusHp: eliteSpawn.bonusHp }
          : undefined;
      spawnIndex += 1;
      const entity = this.config.createEntity(
        this,
        portal.x,
        portal.y,
        offset,
        this.pendingSetup,
        elite,
      );
      // Capture the spawn base for the shared free-path anchor rule before
      // the formation drifts on (AH-0MYAIN24X003UT2E). The entity's seeded
      // t = 0 path offset is cancelled so it starts on its slot.
      const run = entity.movementPathRun;
      this.spawnAnchors.set(entity, {
        x: portal.x - (run?.initialX ?? 0),
        y: portal.y - (run?.initialY ?? 0),
      });
      // Wormhole-entry transit (AH-0MV8BSMXC0097KLW): spawning-capable
      // entities emerge at the portal (where the wormhole opens) and traverse
      // to their slot over the spawn window — parity with `PlayScene.spawnWave`
      // (composed with the portal placement AH-0MV8BR9Y70079TKC). Autonomous
      // movers (`autonomousPositioning`, e.g. the Raider) are exempt: they
      // emerge at the portal and their own motion carries them out, avoiding a
      // position pop when the spawn window ends. Entities without the spawning
      // seams (e.g. test stubs) are created straight on their slot.
      //
      // The destination rule is the shared seam (AH-0MVRMHQC9003VDNN): the
      // formation base is scene structure, `resolveSpawnTransitTarget` owns
      // "autonomous exemption → orbital live slot → grid offset". See
      // `src/scenes/core/spawnTransit.ts` for the rationale.
      const animatable =
        typeof (entity as { setSpawning?: unknown }).setSpawning === 'function';
      const transitInput = (base: SpawnTransitPoint): SpawnTransitInput => ({
        entity: entity as unknown as SpawnTransitEntity,
        transit: animatable,
        base,
        offset,
        spacingX: this.config.spacingX,
        spacingY: this.config.spacingY,
      });
      const freePath = isFreeMovementPathRun(run);
      const transitBase = (): SpawnTransitPoint => {
        if (!freePath) {
          return { x: this.formationBaseX, y: this.formationBaseY };
        }
        // Free paths anchor at the spawn base (portal origin); the shared
        // seam adds the live relative path displacement on top.
        const anchor = this.spawnAnchors.get(entity);
        return {
          x: (anchor?.x ?? this.formationBaseX) + (run?.initialX ?? 0),
          y: (anchor?.y ?? this.formationBaseY) + (run?.initialY ?? 0),
        };
      };
      const transitTarget = resolveSpawnTransitTarget(
        transitInput(transitBase()),
      );
      if (!transitTarget) entity.setPosition(slot.x, slot.y);
      // Containers are not auto-added to the display list — without this
      // the enemies would never render (project convention, see Gym.ts).
      this.add.existing(entity);
      // Entities without the spawning seam (the Boss, test stubs) are not
      // animated: they have no `isSpawning` flag for the update pass to
      // advance, so shrinking them here would strand them at 1 px forever.
      // The game spawns them fully formed (`PlayScene.spawnBoss`), so this is
      // also the parity behaviour (AH-0MV8BSMXC0097KLW).
      if (animatable) {
        startSpawnAnimation(
          entity as unknown as SpawnAnimatable,
          entity.scaleX,
          WORMHOLE_OPEN_DURATION,
          transitTarget
            ? () =>
                // Track the live slot so base drift/march during the transit
                // is followed and the entity lands exactly on its live slot.
                resolveSpawnTransitTarget(transitInput(transitBase())) ??
                transitTarget
            : undefined,
        );
      }
      entity.setSpawning?.(true);
      this.entities.push(entity);
    }
    // The fresh formation enters through a wormhole; the controller closes
    // any still-open previous wormhole first (single-live invariant).
    if (offsets.length > 0) {
      this._wormhole.open(portal.x, portal.y, this.wormholeEffects);
      this.combatMusicWaveEnemyBudget = offsets.length;
    }
  }

  /**
   * Consumes any pending entity re-anchor requests (GDD §4.1 — E2, Diver) and
   * re-bases the Diver-group anchor so the requesting entity's slot lands on
   * its attack-end position. The rule is the shared
   * `FormationReanchorController` (D2, docs/GYM_PARITY.md), so this scene, the
   * game and `GymLevel` cannot drift. Every other enemy stays where it is
   * (producer review, AH-0MUL15N63003PUDB).
   *
   * @returns `true` if a re-anchor was applied (and the glide was begun),
   *   `false` otherwise.
   */
  private _applyFormationReanchor(): boolean {
    const candidates = this.entities
      .filter((entity) => entity.consumeFormationReanchor != null)
      .map((entity) => ({
        entity: entity as unknown as FormationReanchorCandidate['entity'],
        originX: this.formationBaseX,
        originY: this.formationBaseY,
        spacingX: this.config.spacingX,
        spacingY: this.config.spacingY,
      }));
    return this.reanchor.apply(candidates);
  }

  /**
   * Reads the held arrow/WASD keys into the scheme-appropriate
   * `ControlInput` contract, keyed off the player's saved control scheme
   * (mirrors GymPlayer._readInput — parent AC3). An asteroids-scheme
   * player receives `{ forward, turnLeft, turnRight }`; a
   * 4-directional-scheme player receives `{ up, down, left, right }`.
   */
  // ── Shared combat-core participant accessors ─────────────────────

  /** Live enemy entities for the shared collision pass. */
  protected override getEnemyEntities(): readonly TEntity[] {
    return this.entities;
  }

  /** Live enemy bullets for the shared collision pass. */
  protected override getEnemyBullets(): readonly TBullet[] {
    return this.bullets;
  }

  /** Replaces the enemy-bullet collection after a shared collision pass. */
  protected override setEnemyBullets(bullets: TBullet[]): void {
    this.bullets = bullets;
  }

  /**
   * Enemy budget of the active formation (its planned spawn count), the
   * `EnemyDensity` denominator for the shared §6.3 music parameters
   * (AH-0MY90LR3S002N3FK).
   */
  private combatMusicWaveEnemyBudget: number | null = null;

  protected override getCombatMusicWaveEnemyBudget(): number | null {
    return this.combatMusicWaveEnemyBudget;
  }

  /** Enemy destroyed through the generic path: forward to the config seam. */
  protected override onEnemyDestroyed(entity: TEntity): void {
    // Shared mineral kill-drop rule (GDD §4.5): a small asteroid leaves one
    // mineral, large/medium split instead, and a non-asteroid enemy re-drops
    // a fraction of the minerals it absorbed — exactly as the game does.
    this._dropMineralsForKill(entity);
    // Shared per-kill Extra Life roll (AH-0MV6M2M9P0078N4S): a fully
    // destroyed small asteroid additionally rolls the configurable Extra
    // Life drop, exactly as the game does. The rule tier-gates first.
    this._rollAsteroidExtraLife(entity);
    this.config.onEntityDestroyed?.(entity);
  }

  /**
   * Rolls the shared Extra Life kill-drop rule and spawns one `extra_life`
   * drop at the death site when it fires. Works whether or not the opt-in
   * cadence layer is enabled, so GymMinerals demonstrates the behaviour
   * without adding cadence drops.
   */
  private _rollAsteroidExtraLife(entity: TEntity): void {
    if (
      !rollAsteroidExtraLife(
        entity as unknown as AsteroidKillDropEntity,
        this._sceneRng,
        this.asteroidExtraLifeDropChance,
      )
    ) {
      return;
    }
    this._createDrop('extra_life', entity.x, entity.y);
  }

  /**
   * Applies the shared mineral kill-payout rule to a destroyed entity and adds
   * the resulting minerals to this gym's live mineral field.
   *
   * The Salvage bounty (AH-0MVH80ZJ7009W18Z) is folded into the same seam: an
   * active bounty counts toward the red-deposit threshold and its orange
   * scatter is suppressed when the deposit fires (AH-0MVJ79739008396I).
   * Asteroids are not bounty targets.
   */
  private _dropMineralsForKill(entity: TEntity): void {
    const isAsteroid =
      typeof (entity as unknown as { getSizeTier?: unknown }).getSizeTier ===
      'function';
    const salvageBonus = isAsteroid
      ? 0
      : this.getEffectsRegistry().salvageBonusMinerals();
    const drops = resolveMineralKillPayout(
      this,
      entity as unknown as MineralKillDropEntity,
      salvageBonus,
      this._sceneRng,
    );
    if (drops.length > 0) this.minerals.push(...drops);
  }

  /** Advances player bullets and removes those whose lifetime has elapsed. */
  private _advancePlayerBullets(dt: number): void {
    this.playerBullets = advancePlayerBullets(this.playerBullets, dt);
  }

  /**
   * Advances enemy bullets through the shared lifecycle helper: four-edge
   * wrap + lifetime expiry, the single implementation every scene consumes
   * (AH-0MUII3CF00024EDM, gap 3).
   */
  private _advanceEnemyBullets(dt: number): void {
    // Chrono Field is a ship-centred field: only enemy bullets inside its
    // inclusive radius are slowed, through the one shared resolver every
    // formation gym inherits (AH-0MWWDSB0B000XH7R).
    advanceWrappingBullets(
      this.bullets,
      dt,
      GAME_WIDTH,
      GAME_HEIGHT,
      createChronoResolverFor(this.getEffectsRegistry(), this.player),
      // Shared per-frame projectile behaviour target (AH-0MXCCKH9S0061NC7).
      this.player ?? undefined,
    );
  }

  /**
   * Off-screen test — retained for compatibility. Enemy bullets no longer
   * cull on off-screen position; they wrap and expire by lifetime
   * (AH-0MU960UTE001PTV0).
   */
  protected _bulletOffScreen(g: Phaser.GameObjects.Graphics): boolean {
    return (
      g.x < -20 ||
      g.x > GAME_WIDTH + 20 ||
      g.y < -20 ||
      g.y > GAME_HEIGHT + 20
    );
  }

  // ── Shared wipe → countdown → respawn + wave-timeout hooks ──────
  // The wipe→3 s countdown→respawn lifecycle and the wave-timeout state
  // machine live in the shared `CombatScene` core (AH-0MUNR5LM1004B223);
  // this scene supplies only its config-driven specifics through the hooks
  // below so every combat scene runs one implementation.

  /** Opt-in timeout duration from the scene config (0 disables). */
  protected override getWaveTimeoutDuration(): number {
    return this.config.timeoutDuration ?? 0;
  }

  /**
   * Pause the timeout while the wipe→respawn countdown is active so the two
   * lifecycles never overlap.
   */
  protected override isWaveTimeoutPaused(): boolean {
    return this.respawnCountdownActive;
  }

  /**
   * On timeout expiry survivors are **kept** (the shared base no longer
   * detonates them — AH-0MUNS3ZQ1002DJ9S) and the gym refreshes through the
   * existing 3 s wipe→respawn countdown. At the countdown's end a fresh
   * formation is spawned alongside the surviving enemies so both must be
   * cleared (game parity).
   */
  protected override onWaveTimeoutExpired(): void {
    this._startRespawnCountdown();
  }

  /**
   * Rebuild the formation when the shared countdown elapses, preserving any
   * live survivors so a fresh formation spawns alongside them (carry-over
   * parity with `PlayScene._timeoutWave`, AH-0MUNS3ZQ1002DJ9S).
   */
  protected override respawnWave(): void {
    this.respawnWithCarriedSurvivors();
  }

  /**
   * Carry-over respawn (AH-0MUNS3ZQ1002DJ9S): keep every live entity where
   * it is, drop only the dead ones, and add a fresh formation alongside the
   * survivors. Both the survivors and the fresh formation must be destroyed
   * before the wipe→respawn countdown can trigger again.
   *
   * Distinct from {@link respawnFormation}, which is a clean slate (used by
   * the manual Respawn button). During the countdown the survivors remain in
   * `entities`, so they keep moving and firing; they are re-anchored to the
   * same formation base as the fresh formation on the next tick.
   */
  protected respawnWithCarriedSurvivors(): void {
    const survivors = this.entities.filter((entity) => entity.alive);

    // No survivors to carry (an ordinary full wipe): a clean-slate respawn is
    // the correct behaviour, including re-resolving the formation base.
    if (survivors.length === 0) {
      this.respawnFormation();
      return;
    }

    // Clear enemy bullets so a stale shot does not instantly hit the player
    // after the respawn. Player bullets are intentionally kept (parity with
    // `respawnFormation`).
    for (const bullet of this.bullets) bullet.graphics.destroy();
    this.bullets.length = 0;

    // Drop the glide for dead entities; survivors keep their live positions.
    this.reanchor.clearGlide();

    // Keep live survivors in place; tear down only the dead entities.
    for (const entity of this.entities) {
      if (!entity.alive) entity.destroy();
    }
    this.entities = survivors;

    // Rebuild a fresh formation alongside the survivors at the current base
    // (no resample, so the survivors do not jump when the formation base is
    // regenerated). The fresh formation is a complete formation for the
    // configured geometry, entering through a wormhole like the initial
    // spawn (carry-over parity — AH-0MUNS3ZQ1002DJ9S).
    const wasShooting = this.shootEnabled;
    this._spawnFormation(this.config.buildOffsets(this.config.count));
    // Preserve SHOOT toggle across the respawn (no surprise toggle).
    for (const entity of this.entities) entity.shootEnabled = wasShooting;

    this._cancelRespawnCountdown();
    if (this.countdownText) this.countdownText.setVisible(false);
    this.statusText?.setText(
      `SCORE: n/a — ${this.config.statusLabel}: ${this.entities.length}`,
    );
    // A fresh formation restarts the opt-in wave-timeout
    // (AH-0MUNR5LM1004B223).
    this.startWaveTimeout();
    playSpawnSound();
  }

  /**
   * Shared formation-respawn seam (AH-0MUII3F7Q002O7WX, gap 9): clears
   * enemy bullets, rebuilds the formation at its initial geometry and
   * preserves the SHOOT toggle. Subclasses that need a manual respawn (e.g.
   * the enemy-gym Respawn button) call this instead of re-implementing it;
   * the wipe→countdown path calls it too.
   *
   * Player bullets are intentionally kept — a subclass that wants a clean
   * slate clears them before calling this (see `GymFodderEnemies._onRespawn`).
   */
  protected respawnFormation(): void {
    // Clear enemy bullets so a stale shot does not instantly hit the player
    // after the respawn. Player bullets are intentionally kept.
    for (const bullet of this.bullets) bullet.graphics.destroy();
    this.bullets.length = 0;

    // Drop any in-flight glide: its tracked entities are about to be
    // destroyed and recreated at the initial geometry (AH-0MUL15N63003PUDB).
    this.reanchor.clearGlide();

    // Tear down the old (dead) entities and recreate the formation at its
    // initial geometry, matching the initial create() path.
    const wasShooting = this.shootEnabled;
    for (const entity of this.entities) entity.destroy();
    this.entities.length = 0;
    this._resolveFormationBase();
    // Fresh formation enters through a wormhole like the initial spawn
    // (core respawn parity — AH-0MV9KHLV8006GMX6).
    this._spawnFormation(this.config.buildOffsets(this.config.count));
    // Preserve SHOOT toggle across the respawn (no surprise toggle).
    for (const entity of this.entities) entity.shootEnabled = wasShooting;

    this._cancelRespawnCountdown();
    if (this.countdownText) this.countdownText.setVisible(false);
    this.statusText?.setText(
      `SCORE: n/a — ${this.config.statusLabel}: ${this.entities.length}`,
    );
    // A fresh formation restarts the opt-in wave-timeout
    // (AH-0MUNR5LM1004B223).
    this.startWaveTimeout();
    playSpawnSound();
  }

  /**
   * Respawns the player ship at the canonical spawn point when it is
   * currently absent; a no-op returning the existing ship otherwise.
   * Returns null when the scene has no player component.
   */
  protected respawnPlayer(): Player | null {
    if (this.player) return this.player;
    const spawn = this.config.player;
    if (this.playerSpawnX === null || this.playerSpawnY === null) {
      if (!spawn) return null;
      this.playerSpawnX = spawn.x;
      this.playerSpawnY = spawn.y;
    }
    const player = new Player(this, {
      x: this.playerSpawnX,
      y: this.playerSpawnY,
    });
    this.add.existing(player);
    this.player = player;
    return player;
  }

  /**
   * Protected player-enable seam (AH-0MUII3F7Q002O7WX, gap 9). Disabling
   * destroys the ship and clears its bullets; enabling respawns the ship at
   * the canonical spawn point. Returns whether a player is present
   * afterwards so subclasses can drive their own panel/UI state without
   * casting into base internals.
   */
  protected setPlayerEnabled(enabled: boolean): boolean {
    if (enabled) {
      this.respawnPlayer();
    } else {
      this.player?.destroy();
      this.player = null;
      for (const bullet of this.playerBullets) bullet.destroy();
      this.playerBullets = [];
    }
    return this.player !== null;
  }

  /** x-coordinate that puts the whole formation off the left edge. */
  private _respawnX(): number {
    const maxAbsCol = Math.max(
      ...this.entities.map((e) => Math.abs(e.offset.col)),
      0,
    );
    return -maxAbsCol * this.config.spacingX - 40;
  }
}