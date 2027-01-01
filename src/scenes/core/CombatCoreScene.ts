/**
 * Narrower shared combat base (parent AH-0MUDCT7EU0061OSZ).
 *
 * `CombatScene` (the shipped game's combat core, re-based by
 * AH-0MUD8E015004C4JO) is the shared core for scenes that need the full
 * combat/lifecycle surface. The three older standalone gym scenes
 * (`GymWeapons`, `GymPowerUpsCombat`, `GymPowerUpsUtility`) predate that
 * core and duplicated part of it. Two of them are threat-free: they need
 * the input path, auto-fire and drop collection, but not collisions,
 * teleports or hostile-hit handling.
 *
 * This class owns that narrower surface **once** so those threat-free
 * scenes can consume it directly, while `CombatScene` extends it and adds
 * the combat-only template methods (collisions, hostile hits, teleport).
 * It owns:
 *
 * - the shared player-control step
 *   ({@link CombatCoreScene._tickPlayer}: weapon timers → live Speed Boost
 *   multipliers → input → physics → auto-fire),
 * - the input path ({@link CombatCoreScene._readPlayerInput} plus the
 *   cursor/WASD bindings; the scheme→input branch itself lives in
 *   `mapControlInput` so `GymPlayer` shares it too),
 * - auto-fire ({@link CombatCoreScene._autoFire},
 *   {@link CombatCoreScene.spawnPlayerBullet} and the
 *   {@link CombatCoreScene.onWeaponFired} hook),
 * - drop collection ({@link CombatCoreScene._collectDrop},
 *   {@link CombatCoreScene._startCollectAnimation},
 *   {@link CombatCoreScene._updateCollectAnimations} and the pickup-cue
 *   hook) plus the shared power-up drop layer itself — the default weighted
 *   spawner, grow/hold/shrink lifecycle, hull-touches-bubble collection gate,
 *   Magnet magnet and the complete per-frame drop sequence, delegated to
 *   `./dropLayer` through {@link CombatCoreScene._updateDropLayer} et al.
 *   (AH-0MUII3CXX0023H24, gap 4), so an enabled drop behaves identically in
 *   every scene and only the spawn *source* stays per-scene,
 * - the player-explosion/collect registries, and the shared
 *   enemy-bullet clear path used by the Bomb bomb,
 * - the shared hooks the combat scenes override
 *   ({@link CombatCoreScene.getInvulnerabilityDuration},
 *   {@link CombatCoreScene.tryAbsorbPlayerHit},
 *   {@link CombatCoreScene.isPlayerPhased},
 *   {@link CombatCoreScene.onPowerUpCollected},
 *   {@link CombatCoreScene.onWeaponCollected},
 *   {@link CombatCoreScene._playPickupCue}).
 *
 * The class is deliberately *concrete*: each participant accessor has a
 * safe default (no player, empty bullets, a private effects registry) so
 * the shared seams are directly testable with a stub subclass, and the
 * combat-specific subclasses narrow the contract again with abstract
 * declarations.
 *
 * @module scenes/core/CombatCoreScene
 */

import Phaser from 'phaser';

import type { BulletBehaviourHandle } from './bulletBehaviour';
import type { EnemyBeamHazardHandle } from './enemyBeamHazard';

import {
  GAME_HEIGHT,
  GAME_WIDTH,
  PLAYER_BULLET_RADIUS,
  PLAYER_BULLET_SPEED,
  PLAYER_RESPAWN_INVULNERABLE,
  POWER_UP_SLOT_CAP,
  SHIP_COLOR,
  SHIP_SIZE,
  TELEPORT_GROW_TIME_SCALE,
  TELEPORT_TUNNEL_COLLAPSE_START_SECONDS,
  TELEPORT_TUNNEL_LABEL_DEPTH,
  TELEPORT_TUNNEL_LABEL_FONT_PX,
  TELEPORT_TUNNEL_LABEL_TEXT,
  TELEPORT_TUNNEL_TRANSIT_START_SECONDS,
} from '../../core/constants';
import { hasFireLine } from '../../ai/framework/competent/fireLine';
import { Player } from '../../entities/Player';
import { PlayerBullet, createPlayerBullet } from '../../entities/PlayerBullet';
import type { Mineral } from '../../entities/Mineral';
import { MysteryUfoDrone } from '../../entities/MysteryUfoDrone';
import {
  NOOP_DRONE_MINERAL_SINK,
  DEFAULT_DRONE_CAPACITY,
  DEFAULT_DRONE_COLLECTOR_RADIUS,
  DEFAULT_DRONE_LIFETIME_SECONDS,
  spawnDrone,
  tickDrones,
  type DroneMineralSink,
  type DroneSpawnConfig,
} from './combatDrone';
import { resolvePowerUpAtLevel } from '../../powerups/powerUpLevels';
import { spawnMuzzleFlash } from '../../vfx/muzzleFlash';
import { HITSCAN_BEAM_WIDTH, spawnHitscanBeam } from '../../vfx/hitscanBeam';
import {
  resolveHitscanRay,
  type HitscanSegment,
  type HitscanTarget,
} from './hitscanBeam';
import { resolveHitscanAimHeading } from './hitscanAim';
import { selectMiningLaserTarget } from './miningLaserTargeting';
import { PLAYFIELD_WORLD } from './enemyWrap';
import {
  CLUSTER_SPLIT_BURST_RADIUS,
  CLUSTER_WARHEAD_LIFETIME,
  CLUSTER_WARHEAD_RADIUS_SCALE,
  OPTIONS_ORBIT_RADIUS,
  OPTIONS_POD_BULLET_SPEED,
  OPTIONS_POD_RADIUS,
  angleToVelocity,
  bulletVelocity,
  createBulletsFromHeading,
  type AoEDescriptor,
  type BulletShape,
  type WeaponDefinition,
  type WeaponId,
} from '../../utils/weapons';
import {
  evolvedWeaponBaseIds,
  type EvolvedWeaponId,
  type EvolutionTransitionKind,
} from '../../utils/weaponEvolutions';
import {
  advanceOrbitPhase,
  optionsPodFireDirections,
  optionsPodPositions,
} from './optionsEscort';
import {
  mapControlInput,
  type ControlInput,
} from '../../utils/movementModel';
import type { WasdKeysLike } from '../../utils/input';
import { createSeededRng } from '../../core/rng';
import type { EliteBehaviour } from '../../core/eliteVocabulary';
import {
  applyEliteDeathBehaviour,
  type EliteBurstShot,
  type EliteSplitSpawn,
} from './eliteMechanics';
import { EffectsRegistry } from '../../powerups/effects';
import { stopMysteryUfoWarbleSound } from '../../audio/effects';
import { PowerUp } from '../../powerups/PowerUp';
import {
  spawnCollectAnimation,
  type CollectAnimationHandle,
} from '../../powerups/collectAnimation';
import type { PowerUpSpawner } from '../../powerups/spawner';
import {
  resolvePatterns,
  spawnExplosionParticles,
} from '../../vfx/explosionParticles';
import type { DropId, PowerUpId } from '../../powerups/types';
import type { PowerUpWeights, WeaponWeights } from '../../core/rules';
import { loadRules } from '../../core/rules';
import {
  advanceDropLifecycles,
  applyDropMagnet,
  buildDefaultDropSpawner,
  collectOverlappingDrops,
  drawNextDrop,
  playDropPickupCue,
  type AdaptiveExtraLifeWeight,
  type SlotGatedDropSpawner,
} from './dropLayer';
import {
  stepBlockedDiscards,
  type BlockedDiscardState,
} from './blockedDropDiscard';
import {
  resolvePlayerSlotState,
  isWithinSlotPool,
  type PowerUpSlotState,
} from '../../powerups/slots';
import {
  computeCapturePull,
  isCaptureComplete,
  DEFAULT_CAPTURE_HOLD_MS,
  DEFAULT_CAPTURE_DISABLE_MS,
  type CaptureBeamState,
} from './captureBeam';
import {
  applySceneSetup,
  resolveSetupSeed,
  type SceneSetupState,
} from './sceneSetup';
import {
  createBackgroundLayer,
  type BackgroundLayer,
} from './backgroundLayer';
import {
  applyMineralScoop,
  type MovableMineral,
} from '../../powerups/mineralScoop';
import { GrazeTracker } from '../../core/graze';
import { spawnNovaRing } from '../../vfx/aoeEffect';
import { spawnSplitBurst } from '../../vfx/splitBurst';
import { PhaseShiftJuice } from '../../vfx/phaseShiftJuice';
import {
  createTeleportTunnel,
  teleportTunnelLabelAlpha,
  teleportTunnelPhaseAt,
  teleportTunnelView,
  type TeleportTunnel,
  type TeleportTunnelPhase,
  type TeleportTunnelView,
} from '../../vfx/teleportTunnel';
import {
  playMineralCollectChimeSound,
  playPowerUpBlockedSound,
  playTeleportCollapseSound,
  playTeleportGrowSound,
  setExplosionBeatClock,
  setThrusterBeatClock,
  updateThrusterSound,
} from '../../audio/effects';
import {
  mineralChimeStep,
  mineralChimeStepForFill,
  noteMineralCollected as advanceMineralChime,
  resetMineralChimeStreak,
} from '../../audio/mineralChime';
import { resolveHullFillMineralChimeEnabled } from '../../core/featureFlags';
import { BeatClock, createBeatClock } from '../../utils/beat';
import { CombatMusicDriver } from './combatMusicDriver';
import type { MusicPlayer } from '../../audio/music/musicPlayer';
import type {
  ActionIntensityCounts,
  ActionIntensitySample,
} from './actionIntensity';
import {
  ActionIntensityMonitor,
  type ActionIntensityMonitorInput,
} from './actionIntensityMonitor';
import {
  DEFAULT_WAVE_DURATION_SECONDS,
  defaultWaveElapsedSeconds,
  deriveCombatMusicParameters,
  type CombatMusicLiveSample,
  type CombatMusicParameterSource,
} from './musicParameters';

/** Ring colour for the Bomb bomb pulse VFX (hot magenta-red). */
export const BOMB_PULSE_COLOR = 0xff5577;

/** Ring colour for the Smart Bomb screen pulse VFX (electric violet-white). */
export const SMART_BOMB_PULSE_COLOR = 0xcc66ff;

/**
 * Structural contract an enemy entity must satisfy for a combat scene to
 * collide with and destroy it. `FormationSceneEntity` (gym) and
 * `EnemyEntity` (game) both satisfy it structurally.
 */
export interface CombatEnemyEntity extends Phaser.GameObjects.GameObject {
  x: number;
  y: number;
  readonly alive: boolean;
  /** Hit radius (px) used for circle-vs-circle collision checks. */
  getHitRadius(): number;
  /** Destroys the entity, optionally at an explosion scale. */
  destroySelf(scale?: number): void;
  /** Optional entity-specific destruction audio seam. */
  playDestructionAudio?(
    context?: import('../../audio/enemyDestructionAudio').EnemyDestructionAudioContext,
  ): void;
  /**
   * Optional multi-hit seam (e.g. Harvester). When present, a player bullet
   * delegates to this instead of `destroySelf()`. The entity clears its own
   * `alive` flag on the lethal hit; the scene then finalises the kill exactly
   * once (destruction audio + `onEnemyDestroyed`) by observing `alive`.
   */
  takeDamage?(): number | void | { destroyed: boolean; phaseAdvanced: boolean; phase: number; hpRemaining: number; };
  /**
   * Optional roaming-seek seam (Harvester, GDD §4.1 — E7). When present, the
   * shared tick hands the scene's live mineral field to the entity so it can
   * steer toward the nearest mineral. Defined once here and consumed by the
   * game and the gyms so seeking is never re-implemented per scene
   * (AH-0MUII2FJ5007MDDA gym-parity epic).
   */
  setSeekTargets?(minerals: readonly import('../../entities/Mineral').Mineral[]): void;
  /**
   * Optional tractor-beam seam (Galaga capturer, AH-0MV01EFII008298D): returns
   * the entity's live beam, or null when it is not beaming. The shared
   * {@link CombatCoreScene._updateCaptureBeams} step consumes it so the beam's
   * bounded pull and temporary capture effect run once for the game and every
   * player-bearing gym. Entities that do not beam omit it.
   */
  getCaptureBeam?(): CaptureBeamState | null;
  /**
   * The elite behaviour this spawn carries (AH-0MWU665XK000ZT4S), or absent
   * for an ordinary enemy. `BaseEnemy` resolves it once at spawn through the
   * shared factory, and the shared kill finalisation
   * ({@link CombatScene.finaliseEnemyKill}) reads it to dispatch the one
   * bounded death behaviour — so no scene re-implements the decision.
   */
  readonly eliteBehaviour?: EliteBehaviour;
  /**
   * Called by the shared capture step when this entity's beam completed a
   * capture, so the entity can withdraw and re-form (Galaga capturer).
   */
  notifyPlayerCaptured?(): void;
}

/** Structural contract an enemy bullet must satisfy. */
export interface CombatEnemyBullet {
  /**
   * The bullet's view: a sprite of its shape's cached texture. The Boss
   * pulse-wave ring is a native-resolution `Graphics` stroked circle, so the
   * contract accepts either (AH-0MW80W5ER005E884).
   */
  readonly graphics: Phaser.GameObjects.Image | Phaser.GameObjects.Graphics;
  vx: number;
  vy: number;
  /**
   * Identity-carrying enemy shot colour (AH-0MV822CQL005R4MM). Present on
   * bullets created through the shared bullet-shape seam (e.g. the Scout's
   * pellet; future identity children the same way) — the shared impact
   * passes use it to tint the interception flash and to pop an impact cue
   * when the shot reaches the player. Absent on legacy bullets ({@link
   * PlayScene.spawnEnemyBullet} etc.) → they keep the plain generic
   * feedback, unchanged.
   */
  readonly color?: number;
  /**
   * Optional per-frame projectile behaviour handle (AH-0MXCCKH9S0061NC7):
   * carried by homing/mine/beam shots and stepped by the shared bullet
   * lifecycle; the shared combat collision pass reads a `mine` handle's
   * armed/triggered state to detonate it (AH-0MXCCKHYY004C4PR). Absent on
   * straight bullets — the unchanged fast path.
   */
  behaviour?: BulletBehaviourHandle;
  /**
   * Optional stationary telegraphed beam hazard handle (AH-0MXCCKJD8007AVNT):
   * carried by the laser weapon's marker bullet and consumed by the shared
   * combat collision pass (damage once per activation, no wrap). Absent on
   * straight bullets — the unchanged fast path.
   */
  beamHazard?: EnemyBeamHazardHandle;
}

/**
 * Structural contract a power-up/weapon drop must satisfy for the shared
 * collect path. `PlayDrop` (game) and `FormationSceneDrop` (gym) both
 * satisfy it structurally.
 */
export interface CombatDrop {
  x: number;
  y: number;
  readonly graphics: Phaser.GameObjects.Graphics;
  readonly powerUp: PowerUp;
  /** Unified drop id (power-up or weapon). */
  readonly dropId: DropId;
  /** The weapon drop id when this is a weapon drop. */
  weaponDropId?: string;
  /** True once collected and playing its absorb animation. */
  absorbing?: boolean;
  /**
   * True once the not-collectable cue has played for this drop (six-slot
   * collection gate, parent AH-0MVLIJT3M005HPHF AC8). It is a cue-only flag:
   * the drop stays collectable and is picked up normally if a slot frees.
   */
  blockedCuePlayed?: boolean;
  /**
   * Blocked stick-then-throw state (parent AH-0MW0UAQ23005AC9L): set from the
   * first frame the six-slot gate refuses the drop, advanced by the shared
   * `_advanceDropLifecycles` step, and cleared on collection. Undefined for a
   * drop that was never blocked.
   */
  blockedDiscard?: BlockedDiscardState;
}

/**
 * Concrete narrower shared combat base. Parameterised by the enemy,
 * bullet and drop types so the combat-specific subclasses keep fully
 * typed accessors; the enemy type is part of the signature so
 * {@link CombatScene} can pass through all three.
 */
export class CombatCoreScene<
  TEnemy extends CombatEnemyEntity = CombatEnemyEntity,
  TBullet extends CombatEnemyBullet = CombatEnemyBullet,
  TDrop extends CombatDrop = CombatDrop,
> extends Phaser.Scene {
  /** Player bullets in flight (auto-fired + test-injected). */
  protected playerBullets: PlayerBullet[] = [];

  /**
   * The run-scoped near-miss (graze) band state machine (AH-0MX5BJWVE008B7W1;
   * retained from AH-0MWL7ORK8007LXJI). Declared once here and fed by the
   * shared collision pipeline in `CombatScene._resolveGrazePass`, so the game
   * and every gym resolve the identical band and credit (gym↔game parity,
   * AH-0MUGZDTFX004RBD1). Player-invisible: it feeds only the promo recording
   * path, never score, HUD or audio.
   */
  protected readonly grazeTracker = new GrazeTracker();

  /**
   * The shared near-miss tracker for this run. Exposed so the recording seam
   * and the parity tests can read the same state the shared pass writes —
   * never a scene-local copy.
   */
  getGrazeTracker(): GrazeTracker {
    return this.grazeTracker;
  }
  /**
   * Random source for shared-core gameplay decisions that are neither
   * enemy- nor drop-owned (currently the `'onRandom'` AOE detonation
   * points). Defaults to a dynamic `Math.random` thunk so callers that spy
   * on `Math.random` still observe it; `PlayScene` replaces it with its
   * per-run seeded RNG so a seeded run reproduces its random AOE placement
   * (AH-0MUY08V6W001SJJN). Gyms that omit it keep the unseeded default.
   */
  protected sceneRng: () => number = () => Math.random();

  /**
   * The run's resolved equipment capacity (AH-0MY7ZD3S5007H4HE): the shared
   * slot model's cap for the drop draw and the collection gate. Defaults to
   * the documented base; `PlayScene` sets it from a hangar-war deployment's
   * `equipmentCap`, so every gym and the arcade run keep the base unchanged
   * (gym↔game parity, AH-0MUGZDTFX004RBD1).
   */
  protected runEquipmentCap: number = POWER_UP_SLOT_CAP;

  /**
   * Adopts the shared scripted-scene `setup` seam (AH-0MVRMHYJR000Y9H8).
   *
   * Every combat gym calls this once in `create()`, immediately after its
   * player exists and before any content is spawned, so a configured loadout,
   * power-up levels and seed are live **before** the first captured frame (the
   * `playMs` warm-up). The setup→state mapping itself stays in the single
   * shared {@link applySceneSetup}; this helper only adds the scene-level
   * pieces a gym owns:
   *
   * - a supplied `seed` re-seeds {@link sceneRng}, the content stream the
   *   shared core draws from (AOE `'onRandom'` placement) and the gyms draw
   *   their mineral/drop positions from, so the same setup reproduces the
   *   same content;
   * - an absent seed restores the historical dynamic `Math.random` thunk, so
   *   a setup-less scene keeps its pre-change RNG stream exactly (an old
   *   seeded run cannot leak into a restart).
   *
   * `applySceneSetup` is intentionally total: an absent setup (or a scene
   * without a player) is a no-op, which is what keeps a setup-less gym
   * byte-compatible with its previous behaviour.
   *
   * @param data — the scene-start data Phaser passes to `create()`.
   */
  protected _adoptCaptureSetup(data?: SceneSetupState | null): void {
    const setup = data ?? null;
    const seed = resolveSetupSeed(setup);
    this.sceneRng = seed === null
      ? () => Math.random()
      : createSeededRng(seed);
    applySceneSetup(
      {
        getPlayer: () => this.getPlayer(),
        getEffectsRegistry: () => this.getEffectsRegistry(),
      },
      setup,
    );
  }

  /**
   * The scene's live content RNG — the setup-seeded stream when a capture
   * `setup` supplies a seed, otherwise the historical dynamic `Math.random`
   * thunk. Read-only diagnostic seam so capture-determinism tests can assert
   * that a supplied seed actually re-seeds the scene's content randomness.
   */
  getContentRng(): () => number {
    return this.sceneRng;
  }

  /** Live player-explosion VFX graphics (tracked for observation). */
  protected playerExplosions: Phaser.GameObjects.Graphics[] = [];
  /**
   * Registry for every display object owned by the composed player-death
   * juice effect (flash, debris, shockwave, particles) — see
   * `spawnPlayerDeathJuice`. Cleared on scene SHUTDOWN so a stop/restart
   * leaks nothing (parent AH-0MUAYB4R3002ZIZY AC6).
   */
  protected playerDeathEffects: Phaser.GameObjects.GameObject[] = [];
  /** In-flight absorb animations for collected drops. */
  protected collectAnimations: CollectAnimationHandle[] = [];
  /**
   * Screen-wide Phase Shift juice overlays owned by the shared step
   * (parent AH-0MUIYX1EE008FVS8). Cleared on restart/shutdown like the other
   * shared effect registries.
   */
  protected phaseShiftEffects: Phaser.GameObjects.GameObject[] = [];
  /**
   * Live Bomb bomb-pulse ring VFX (AH-0MUVM9RAO004Y3LB). The ring removes
   * itself on completion; the registry is also cleared on restart/shutdown
   * so an in-flight pulse leaks nothing.
   */
  protected bombPulseEffects: Phaser.GameObjects.Graphics[] = [];
  /**
   * Live cluster split-burst VFX (AH-0MV1BIVIJ007KYXU). Each burst removes
   * itself on completion; the registry is also cleared on restart/shutdown
   * so an in-flight burst leaks nothing.
   */
  protected splitBurstEffects: Phaser.GameObjects.Graphics[] = [];
  /**
   * Live per-weapon muzzle-flash VFX (AH-0MV8228YW0050IXS). Spawned from the
   * shared `_autoFire` spawn path; each flash removes itself on completion
   * and the registry is cleared on restart/shutdown so an in-flight flash
   * leaks nothing.
   */
  protected fireFxEffects: Phaser.GameObjects.Graphics[] = [];
  /**
   * Warheads queued by {@link CombatCoreScene.splitProjectile}, flushed into
   * {@link CombatCoreScene.playerBullets} at the start of the next shared
   * player tick. Queuing (rather than pushing directly) keeps the bullet
   * array stable while it is being iterated by the collision/advance passes,
   * so a mid-pass split can never be dropped or mutate the live iteration
   * (AH-0MV1BIVIJ007KYXU).
   */
  private readonly _pendingSplitWarheads: PlayerBullet[] = [];
  /**
   * Orbit phase (radians) of the Gradius Options escort pods
   * (AH-0MV1BIVVK0043TEM). Advanced once per shared player tick so the pods
   * orbit deterministically, independent of the weapon's fire cadence.
   */
  private _optionsOrbitPhase = 0;
  /**
   * Live teleport-tunnel sequence state (parent AH-0MWW50H0B002U6XU, slice
   * AH-0MWWDJ6HO006UUVE). `null` when no warp is in flight.
   *
   * Owned by the shared core so `PlayScene` and every teleporting gym run the
   * one grow → transit → collapse timeline, expose the same ¼-speed factor and
   * grow-phase steering lock, and tear the tunnel down through the same path
   * (gym↔game parity). The tunnel advances at **real** time, never at the
   * world time scale, so grow/transit durations are wall-clock independent of
   * the slow-motion beat they themselves produce.
   */
  private _teleportSequence: {
    readonly tunnel: TeleportTunnel;
    readonly startX: number;
    readonly startY: number;
    readonly endX: number;
    readonly endY: number;
    elapsedSeconds: number;
    /** Whether the collapse SFX has fired (so it fires once, even on a big tick). */
    collapseSfxFired: boolean;
  } | null = null;
  /**
   * The centred "Teleporting" label shown for the whole teleport cinematic
   * (grow, transit and collapse), created on the sequence's opening edge and
   * destroyed when the sequence ends or is torn down (producer post-review
   * note, 2026-11-29). Screen-space: it tracks the camera centre and is
   * counter-scaled against the cinematic zoom so it stays legible at native
   * size while the world zooms in.
   */
  private _teleportLabel: Phaser.GameObjects.Text | null = null;
  /**
   * Persistent shared Graphics that draws the orbiting Options pods. Created
   * lazily while the weapon is active and destroyed when it expires or the run
   * resets, so the game and every gym render identical pods.
   */
  protected optionsPodGraphics: Phaser.GameObjects.Graphics | null = null;
  /**
   * Continuous time (ms) the player has spent inside an active tractor beam
   * (Galaga capturer, AH-0MV01EFII008298D). Reset whenever the player leaves
   * the beam, so the escape condition is "move out of the beam before the
   * hold fills".
   */
  private _captureHoldMs = 0;
  /**
   * Remaining temporary, non-fatal capture effect time (ms) — while positive
   * the player's auto-fire is suppressed.
   */
  private _captureDisabledMs = 0;
  /** Lazily-created Phase Shift treatment controller. */
  private phaseShiftJuice: PhaseShiftJuice | null = null;

  /**
   * Collector drones (the visible Mystery UFO reward) active in this scene.
   * The lifecycle pass that spawns, ticks and retires them lives once in
   * `./combatDrone`, so the game and every gym run identical drone
   * behaviour (AH-0MV9G113S009B37I).
   */
  protected drones: MysteryUfoDrone[] = [];

  /**
   * Mineral field used by {@link CombatCoreScene.getDroneMineralField} for
   * scenes that do not own a field of their own (threat-free/non-mineral
   * scenes). Keeping a stable array means a drone can never write into a
   * throwaway list.
   */
  private readonly _droneMineralFallback: Mineral[] = [];

  /**
   * The single shared beat clock driving phase-locked player auto-fire
   * (AH-0MUAYB8EH005RJ8B). Created once per scene and anchored at scene
   * start (t=0); it is shared with the player so every shot lands on one
   * grid. It advances only through {@link CombatCoreScene._autoFire} (via
   * the player's `tryFire`), so a paused scene — whose `update` is not
   * called — pauses the clock with it.
   */
  protected readonly beatClock: BeatClock = createBeatClock({
    bpm: loadRules().beatBpm,
  });

  /**
   * The scene's single shared beat clock (one instance per scene, never a
   * per-scene copy of the beat module). Exposed so scenes, gyms and tests
   * can read/verify the grid driving player fire.
   */
  getBeatClock(): BeatClock {
    return this.beatClock;
  }

  /**
   * Shared combat-music driver (AH-0MVMH3B84007LT7Q AC4), lazily created on
   * the first wave start and bound to the scene's shared beat clock. One
   * implementation serves the game and every gym; scenes never construct a
   * music player themselves.
   */
  private combatMusicDriver: CombatMusicDriver | null = null;
  /**
   * Live action-intensity sampler for the music path (AH-0MY90LR3S002N3FK):
   * independent of telemetry, so the live signal exists when telemetry is
   * disabled (the production default).
   */
  private readonly combatIntensityMonitor = new ActionIntensityMonitor({
    now: () => this.time?.now ?? 0,
  });
  /** Identity of the intensity sample last published to the driver. */
  private lastPublishedIntensity: ActionIntensitySample | null = null;
  /**
   * Shared-beat-clock stamp (ms) of the active wave's start, or null before
   * the first wave start. Recorded by the single shared wave-start hook and
   * read by the default `waveElapsedSeconds` derivation, so a scene with no
   * wave timer of its own still reports a live `waveProgress`.
   */
  private combatMusicWaveStartMs: number | null = null;
  private combatMusicGestureBound = false;
  private readonly onCombatMusicGesture = (): void => {
    this.combatMusicDriver?.unlock();
  };

  /** The shared combat-music driver for this scene (created lazily). */
  protected getCombatMusicDriver(): CombatMusicDriver {
    if (this.combatMusicDriver === null) {
      this.combatMusicDriver = new CombatMusicDriver({ clock: this.beatClock });
      this._bindCombatMusicGesture();
    }
    return this.combatMusicDriver;
  }

  /**
   * Wave-start music hook. `PlayScene.spawnWave` and the gym formation spawn
   * path both call this shared core method (gym-game parity) so the identical
   * combat state is requested in every scene.
   */
  protected notifyWaveStartForMusic(): void {
    // The one shared wave-start stamp (AH-0MY90LTJU0041AMM AC2): every surface
    // that runs no wave timer of its own — the gyms — derives `waveProgress`
    // from this single record, so a gym's wave sweeps the same 0→1 range the
    // game's wave timer feeds through the same hook.
    this.combatMusicWaveStartMs = this.beatClock.now();
    this.getCombatMusicDriver().onWaveStart();
  }

  /**
   * Boss-spawn music hook (AH-0MVMH3H0D0083NQT AC1, AC5): `PlayScene.spawnBoss`
   * and `GymBoss.create` both call this shared core method so the BOSS state
   * and the immediate `boss-arrival` cut-in stinger are identical in every
   * scene.
   */
  protected notifyBossSpawnForMusic(): void {
    this.getCombatMusicDriver().onBossStart();
  }

  /**
   * Boss phase-change music hook (AC1, AC5): `PlayScene._applyBossHit` and
   * `GymBoss.damageBoss` call this shared core method on a phase advance so
   * the `boss-phase-shift` stinger and the phase-extended boss stack match in
   * the game and the gym.
   */
  protected notifyBossPhaseShiftForMusic(phase: number): void {
    this.getCombatMusicDriver().onBossPhaseShift(phase);
  }

  /**
   * Player-health music hook (AC2, AC5): called from the shared lives seams
   * (the game's lose-life flow, the game's checkpoint restore and the shared
   * `extra_life` drop collection) so low-health tension and its restoration
   * are driven by one shared implementation.
   */
  protected notifyPlayerLivesForMusic(lives: number): void {
    this.getCombatMusicDriver().onPlayerLives(lives);
  }

  /**
   * Run-end music hook (AH-0MVMH3MP20008CZ8 AC1): resolves the combat layers
   * into the RESOLVE state and fires the terminal victory/defeat cue. The
   * game calls this from its run-end path (boss destroyed / last life lost)
   * and the boss gym calls the same hook when its boss is destroyed, so the
   * run-end cue is single-sourced in the shared core.
   */
  protected notifyRunEndForMusic(won: boolean): void {
    this.getCombatMusicDriver().onRunEnd(won);
  }

  /**
   * Detaches the combat-music player without disposing it so `GameOverScene`
   * can keep updating the RESOLVE bed and run-end stinger after this scene
   * shuts down (called only when the run end transitions to `GameOverScene`).
   * Returns null when no player exists or it cannot be handed off.
   */
  protected detachCombatMusicForRunEnd(): MusicPlayer | null {
    const driver = this.combatMusicDriver;
    if (driver === null) return null;
    const player = driver.getPlayer();
    if (player === null) return null;
    this.combatMusicDriver = null;
    this._unbindCombatMusicGesture();
    return driver.detachPlayer();
  }

  /**
   * Per-tick music hook. Called by scene tick/update after the shared beat
   * clock has advanced; advances duck timers and commits any due bar-boundary
   * music transition. Shared by the game and every gym.
   */
  protected tickCombatMusic(dtMs: number): void {
    this.publishCombatMusicParameters();
    this.combatMusicDriver?.update(dtMs);
  }

  /**
   * Publishes the live battle-signal sample to the shared combat-music driver
   * through the one inherited seam (AH-0MY90LR3S002N3FK). The sample refreshes
   * at the shared monitor's sampling cadence; between samples the driver keeps
   * the last published sample object. A no-op before the driver exists (the
   * driver is created lazily on the first wave start).
   */
  protected publishCombatMusicParameters(): void {
    const driver = this.combatMusicDriver;
    if (driver === null) return;
    const intensity = this.combatIntensityMonitor.sample(
      this.getCombatMusicIntensityInput(),
    );
    if (intensity === this.lastPublishedIntensity && driver.getLatestSample() !== null) {
      return;
    }
    this.lastPublishedIntensity = intensity;
    const sample: CombatMusicLiveSample = {
      actionIntensity: intensity,
      parameters: deriveCombatMusicParameters(
        this.getCombatMusicParameterSource(),
      ),
    };
    driver.publishSample(sample);
  }

  /** Live per-category counts for the music-path intensity sample. */
  protected getCombatMusicIntensityCounts(): ActionIntensityCounts {
    let enemies = 0;
    let asteroids = 0;
    for (const entity of this.getEnemyEntities()) {
      if (!entity.alive) continue;
      if ((entity as { archetype?: string }).archetype === 'asteroid') {
        asteroids += 1;
      } else {
        enemies += 1;
      }
    }
    return {
      playerBullets: this.playerBullets.length,
      enemyBullets: this.getEnemyBullets().length,
      enemies,
      asteroids,
      drops: 0,
      enemyExplosions: 0,
      bossExplosions: 0,
      playerExplosions: 0,
      bosses: 0,
    };
  }

  private getCombatMusicIntensityInput(): ActionIntensityMonitorInput {
    return { counts: this.getCombatMusicIntensityCounts() };
  }

  /**
   * Live combat state feeding the §6.3 parameter derivation. Scenes narrow only
   * the primitive hooks below; the derivation and publication stay here.
   */
  protected getCombatMusicParameterSource(): CombatMusicParameterSource {
    return {
      liveEnemyCount: this.countLiveCombatEnemies(),
      waveEnemyBudget: this.getCombatMusicWaveEnemyBudget(),
      waveElapsedSeconds: this.getCombatMusicWaveElapsedSeconds(),
      waveDurationSeconds: this.getCombatMusicWaveDurationSeconds(),
      lives: this.getCombatMusicLives(),
    };
  }

  /** Live (alive, non-asteroid) enemy count. */
  protected countLiveCombatEnemies(): number {
    let count = 0;
    for (const entity of this.getEnemyEntities()) {
      if (!entity.alive) continue;
      if ((entity as { archetype?: string }).archetype === 'asteroid') continue;
      count += 1;
    }
    return count;
  }

  /** Enemy budget of the active wave, or null when the scene tracks none. */
  protected getCombatMusicWaveEnemyBudget(): number | null {
    return null;
  }

  /**
   * Seconds elapsed in the active wave, or null before the first wave start.
   * The shared default measures from the shared wave-start stamp on the
   * scene's beat clock (AH-0MY90LTJU0041AMM AC2); `PlayScene` narrows this
   * hook with its own wave timer and delegates back here outside it, so there
   * is exactly one derivation path.
   */
  protected getCombatMusicWaveElapsedSeconds(): number | null {
    return defaultWaveElapsedSeconds(
      this.combatMusicWaveStartMs,
      this.beatClock.now(),
    );
  }

  /**
   * Seconds the active wave lasts: the documented default wave duration for
   * every surface that runs no wave timer of its own (the gyms), narrowed by
   * `PlayScene` to its live wave timer while that timer runs.
   */
  protected getCombatMusicWaveDurationSeconds(): number | null {
    return DEFAULT_WAVE_DURATION_SECONDS;
  }

  /** Player lives for the music signal (shared registry by default). */
  protected getCombatMusicLives(): number {
    return this.getEffectsRegistry().lives();
  }

  /** Records a user gesture for the shared combat-music player. */
  protected unlockCombatMusic(): void {
    this.getCombatMusicDriver().unlock();
  }

  /**
   * The scene's combat-music player (test seam). Null until a wave starts;
   * the same accessor shape as `MenuScene.getMusicPlayer()`.
   */
  getCombatMusicPlayer(): MusicPlayer | null {
    return this.combatMusicDriver?.getPlayer() ?? null;
  }

  private _bindCombatMusicGesture(): void {
    if (this.combatMusicGestureBound) return;
    this.combatMusicGestureBound = true;
    try {
      this.input?.keyboard?.on('keydown', this.onCombatMusicGesture);
      this.input?.on('pointerdown', this.onCombatMusicGesture);
    } catch {
      /* Headless/no-input harness — unlock can still be driven directly. */
    }
  }

  private _unbindCombatMusicGesture(): void {
    if (!this.combatMusicGestureBound) return;
    this.combatMusicGestureBound = false;
    try {
      this.input?.keyboard?.off('keydown', this.onCombatMusicGesture);
      this.input?.off('pointerdown', this.onCombatMusicGesture);
    } catch {
      /* Already torn down — safe no-op. */
    }
  }

  private _disposeCombatMusic(): void {
    this._unbindCombatMusicGesture();
    const driver = this.combatMusicDriver;
    this.combatMusicDriver = null;
    driver?.dispose();
  }

  // Arrow-key (cursor) and WASD bindings for the player ship.
  protected cursors: Phaser.Types.Input.Keyboard.CursorKeys | undefined;
  protected wasd: WasdKeysLike | undefined;

  /** Registry used by subclasses that do not supply their own. */
  private readonly defaultEffectsRegistry = new EffectsRegistry();

  /**
   * Binds `registry` to the scene's live player store — the single
   * run-scoped power-up level model (AH-0MUV5CLW6005VF7K, Q1=A).
   *
   * The resolver is dynamic, so a player created after the bind (or a
   * respawned player) is picked up automatically; `getPlayer()` returning
   * null falls back to the registry's private store. Safe to call before the
   * player exists and idempotent, so scenes with their own registry can
   * invoke it from their `create()`/`resetRunState()`.
   *
   * @param registry — the registry to bind (the scene's own or the default).
   */
  protected _bindPowerUpLevelStore(registry: EffectsRegistry): void {
    registry.setStoreResolver(
      () => this.getPlayer()?.getPowerUpLevelStore() ?? null,
    );
  }

  // ── Participant contract (safe concrete defaults) ─────────────────

  /** The keyboard-controlled player ship (null when the scene has none). */
  protected getPlayer(): Player | null {
    return null;
  }

  /**
   * Re-bases the shared beat clock across a hold-full overlay pause so the
   * ship's real fire resumes phase-locked on the same grid the metronome
   * ghosted (AH-0MV55OAQT004NMSN · AC3).
   *
   * While the overlay is open this scene is paused at the SceneManager
   * level, so the clock froze at launch (`clock.now() === startMs`). The
   * overlay's metronome kept ticking on the same grid for its whole
   * duration; on resume the frozen clock must be advanced by exactly that
   * wall-clock elapsed time, and every active weapon re-scheduled on it, so
   * the next real shot lands on the first grid tick after the last ghost
   * tick — no phase jump or restart.
   *
   * A no-op when the overlay was open for no time at all (e.g. isolated
   * launcher tests that resolve immediately).
   *
   * @param overlayElapsedMs - Total overlay-relative elapsed time (ms) —
   *   `MineralChoiceScene.getOverlayElapsedMs()`. Non-positive values are
   *   ignored.
   */
  protected rebaseBeatClockForHoldFullResume(overlayElapsedMs: number): void {
    if (!Number.isFinite(overlayElapsedMs) || overlayElapsedMs <= 0) return;
    this.beatClock.advance(overlayElapsedMs);
    this.getPlayer()?.setBeatClock(this.beatClock);
  }

  /**
   * Fades the ship's thruster/engine hum out across a hold-full overlay
   * pause (AH-0MV70Y2XY005J2HI).
   *
   * The hum is driven per-frame from `Player.preUpdate` →
   * `updateThrusterSound(level)`. Opening the overlay pauses this scene at
   * the SceneManager level, so `preUpdate` stops firing and the hum would
   * otherwise freeze at its last gain (a sustained mid-volume drone).
   * Driving level 0 routes the runtime shim's fade path (a linear ramp to
   * silence that keeps the hum nodes alive), so once play resumes
   * `Player.preUpdate` re-drives the live level and ramps the hum back in —
   * no separate resume hook is needed.
   *
   * A single shared seam so the game and every gym launcher fade
   * identically (AGENTS.md gym↔game parity).
   */
  protected fadeThrusterHumForHoldFull(): void {
    updateThrusterSound(0);
  }

  /**
   * The shared active-effect registry (default implementation). Binds the
   * registry to this scene's live player store (dynamic resolver) so a stub
   * scene that does not override this accessor still consumes the single
   * run-scoped level model (AH-0MUV5CLW6005VF7K). Idempotent and cheap.
   */
  protected getEffectsRegistry(): EffectsRegistry {
    this._bindPowerUpLevelStore(this.defaultEffectsRegistry);
    return this.defaultEffectsRegistry;
  }

  /** Live enemy entities. Threat-free scenes return an empty list. */
  protected getEnemyEntities(): readonly TEnemy[] {
    return [];
  }

  /** Live enemy bullets. Threat-free scenes return an empty list. */
  protected getEnemyBullets(): readonly TBullet[] {
    return [];
  }

  /** Replaces the enemy-bullet collection after a collision pass. */
  protected setEnemyBullets(_bullets: TBullet[]): void {}

  // ── Elite death behaviours (AH-0MWU665XK000ZT4S) ────────────────

  /**
   * Scene seam: spawns one ordinary `splitter` child at the spawn order the
   * shared dispatcher decided — within a few pixels of the dead elite's wreck
   * and seeded with its outward burst.
   *
   * A scene implements it with its **shipped spawn path** — the game uses
   * `createEnemyFromConfig` + `registerDynamicSpawn`, a gym registers the
   * child in its live formation list — so the child construction is never
   * re-implemented inside the shared decision. The default is a no-op, so a
   * scene that never fields an elite (or has not wired the seam yet) is
   * unchanged. The shared `_applyEliteDeathBehaviour` owns *how many*, *where*
   * and *at what speed*; only the spawn mechanics live here.
   */
  protected spawnEliteSplitChild(
    _enemy: TEnemy,
    _spawn: EliteSplitSpawn,
  ): void {}

  /**
   * Scene seam: spawns one `volatile` death-burst bullet through the scene's
   * shared enemy-bullet seam (the game's `spawnEnemyBullet`; a gym's live
   * bullet list). The shared dispatcher owns the fan; the bullet identity and
   * lifetime are the scene's shipped seam. Default no-op.
   */
  protected spawnEliteVolatileBullet(
    _enemy: TEnemy,
    _shot: EliteBurstShot,
  ): void {}

  /**
   * The shared **pre-destruction** seam (AH-0MWZERK75006FD3B): an entity calls
   * it from its own `destroySelf()` on the lethal blow, *before* the body is
   * hidden, so an elite's on-death behaviour happens while the hull is still
   * visible — a `splitter`'s children visibly burst out of the doomed elite
   * and the hull then explodes.
   *
   * The single entry point for every kill path (bullet, AOE, ram, hitscan, the
   * gyms' EXPLODE control), because every path ends in `destroySelf()`. Hosts
   * without the seam (test doubles, non-combat scenes) are untouched.
   *
   * @param enemy — the hull that is about to be hidden.
   */
  onEnemyBeforeDestroyed(enemy: TEnemy): void {
    this._applyEliteDeathBehaviour(enemy);
  }

  /**
   * Applies a dead elite's one bounded behaviour through the shared
   * `eliteMechanics` dispatcher.
   *
   * Called exactly once per kill from {@link onEnemyBeforeDestroyed} — on the
   * lethal blow *before* the hull is hidden — so a `splitter`'s children are
   * wave-registered while the parent is still counted (the wave can never
   * clear in the gap) and while the wreck is still visible. A blank/absent
   * behaviour is a total no-op — today's kill, byte-for-byte.
   */
  protected _applyEliteDeathBehaviour(enemy: TEnemy): void {
    applyEliteDeathBehaviour(enemy.eliteBehaviour, {
      spawnSplitChild: (spawn) => this.spawnEliteSplitChild(enemy, spawn),
      spawnVolatileBullet: (shot) =>
        this.spawnEliteVolatileBullet(enemy, shot),
    });
  }

  // ── Collector drones (Mystery UFO reward) ─────────────────────────

  /**
   * The scene's live collector drones. Exposed read-only so HUD/tests can
   * observe the reward without mutating the scene's drone list.
   */
  getDrones(): readonly MysteryUfoDrone[] {
    return this.drones;
  }

  /**
   * The scene's live mineral field: the drones' seek targets, vacuum
   * candidates and the field their destruction drops land in. Scenes with
   * minerals override this with their own field; the default is a stable
   * empty list.
   */
  protected getDroneMineralField(): Mineral[] {
    return this._droneMineralFallback;
  }

  /**
   * The hold sink a drone pays its ferried minerals into. Scenes override
   * this with their own hold (the game's run hold, a gym's local hold); the
   * default discards the payout so a drone-less scene stays inert.
   */
  protected getDroneMineralSink(): DroneMineralSink {
    return NOOP_DRONE_MINERAL_SINK;
  }

  /**
   * The Mystery UFO power-up level, used by the destruction bonus
   * (`2 × level`) and by the permanent auto-spawn cadence. Read from the
   * shared registry so the value is identical in the game and every gym.
   */
  protected getDroneLevel(): number {
    return this.getEffectsRegistry().powerUpLevel('mystery_ufo');
  }

  /**
   * Spawns a collector drone through the **single** shared spawn path
   * (`./combatDrone` → {@link spawnDrone}), wiring the hold sink exactly
   * once. Scenes must not construct `MysteryUfoDrone` directly.
   */
  protected spawnCollectorDrone(config: DroneSpawnConfig): MysteryUfoDrone {
    return spawnDrone(this, config, this.drones, this.getDroneMineralSink());
  }

  /**
   * Shared collector-drone step: feeds every drone the live mineral field
   * and the ship's current position, advances its seek → collect → return →
   * payout lifecycle and removes finished drones. Called from
   * {@link CombatCoreScene._tickPlayer} so the game and every gym inherit the
   * identical ordering (AH-0MV9G113S009B37I).
   *
   * @param dt — frame delta (seconds).
   */
  protected _updateDrones(dt: number): void {
    this.drones = tickDrones(this.drones, {
      dt,
      minerals: this.getDroneMineralField(),
      player: this.getPlayer(),
    });
  }

  // ── Overridable hooks ─────────────────────────────────────────────

  /**
   * Seconds of post-hit invulnerability. Default 1.5 s (the shipped
   * game); `GymPowerUpsCombat` overrides this to keep its 0.8 s feel.
   */
  protected getInvulnerabilityDuration(): number {
    return PLAYER_RESPAWN_INVULNERABLE;
  }

  /**
   * Scene hook for shield-style absorption. Default: no absorption (the
   * hit always lands). {@link CombatScene} provides the shared
   * registry-backed implementation (Shield shield consumes one shield and
   * starts the post-hit invulnerability window), so concrete combat scenes
   * should not re-implement it.
   *
   * @returns whether the hit was fully absorbed.
   */
  protected tryAbsorbPlayerHit(_player: Player): boolean {
    return false;
  }

  /**
   * Whether the player is phase-shifted (Phase Shift) and therefore immune.
   * Default false; {@link CombatScene} provides the shared registry-backed
   * implementation (`getEffectsRegistry().isPhased`) so every combat scene
   * gates hits identically.
   */
  protected isPlayerPhased(): boolean {
    return false;
  }

  /**
   * Plays the firing cue for one weapon (one per firing weapon per
   * volley). Default no-op; scenes override with their per-weapon cue.
   */
  protected onWeaponFired(_weaponId: WeaponId): void {}

  /**
   * Plays the firing cue for a live weapon evolution (epic
   * AH-0MWL7OWPF003E4TP, field tier). Called by
   * {@link CombatCoreScene._autoFire} once per evolved volley, through the same
   * shared spawn path as a catalogue weapon, so the game and every gym fire an
   * identical evolved shot. Default no-op; the fusion feedback child overrides
   * it with the dedicated cue.
   *
   * @param _evolvedId - The evolved weapon that fired.
   * @param _def - The evolved weapon's resolved definition.
   */
  protected onEvolvedWeaponFired(
    _evolvedId: EvolvedWeaponId,
    _def: WeaponDefinition,
  ): void {}

  /**
   * Plays the distinct fusion/expiry cue when an evolution transitions (epic
   * AH-0MWL7OWPF003E4TP, legibility child). Called by
   * {@link CombatCoreScene._autoFire} once per latched transition — a
   * `'fusion'` when an evolved weapon becomes live, an `'expiry'` when a
   * field-tier fusion reverts to its halves on the bar downbeat — through the
   * same shared seam as {@link CombatCoreScene.onEvolvedWeaponFired}, so the
   * game and every gym see the same events. Default no-op; the legibility
   * child overrides it with the dedicated cue + HUD badge.
   *
   * @param _kind - `'fusion'` (became live) or `'expiry'` (reverted).
   * @param _evolvedId - The evolved weapon that transitioned.
   */
  protected onEvolutionTransition(
    _kind: EvolutionTransitionKind,
    _evolvedId: EvolvedWeaponId,
  ): void {}

  /**
   * Shared AOE dispatch hook (parent AH-0MUOOB3OR001V8CD): called by
   * {@link CombatCoreScene._autoFire} once for every AOE weapon that fires,
   * with the firing weapon and the ship position. Default no-op; the shared
   * {@link CombatScene} overrides it to resolve an `'onFire'` area effect.
   *
   * @param _weaponId - The AOE weapon that fired.
   * @param _def - Its catalogue definition (carries the AOE descriptor).
   * @param _x - Ship world x at the moment of firing.
   * @param _y - Ship world y at the moment of firing.
   */
  protected onAoeFired(
    _weaponId: WeaponId,
    _def: WeaponDefinition,
    _x: number,
    _y: number,
  ): void {}

  /**
   * Shared hook called once for every `'onRandom'` AOE weapon that fires
   * (parent AH-0MUUF9GZV004WVT9): the area resolves immediately at one or
   * more points sampled uniformly at random within the weapon's effective
   * range, centred on the ship — no travelling projectile. Default no-op; the
   * shared {@link CombatScene} overrides it to sample the points and resolve
   * the effect (and VFX/cue) at each.
   *
   * @param _def - The firing weapon's catalogue definition.
   * @param _x - Ship world x at the moment of firing.
   * @param _y - Ship world y at the moment of firing.
   */
  protected onAoeRandomFired(
    _def: WeaponDefinition,
    _x: number,
    _y: number,
  ): void {}

  /**
   * Hook run when a ricochet bullet bounces off a wall (AH-0MV822AP1006W2F9).
   * Default no-op; `CombatScene` overrides to play the per-weapon impact
   * SFX and spawn the distinct impact flash, so the game and every gym
   * show identical bounce feedback.
   */
  protected onPlayerBulletWallBounce(_bullet: PlayerBullet): void {}

  /**
   * Plays the per-type pickup activation cue through the single shared
   * `playDropPickupCue` dispatcher, so every scene plays the same cue set
   * (generic pop + Speed Boost/Extra Life/Magnet + weapon/Reset, generic chime fallback).
   */
  protected _playPickupCue(drop: TDrop): void {
    playDropPickupCue(drop);
  }

  /**
   * The single shared **player** mineral-pickup dispatcher
   * (AH-0MWNMRDY60005Z4K, AH-0MWW3725H001KFW3).
   *
   * Every player collection path in the game and the gyms calls this exactly
   * once per collected mineral, passing the collecting scene's **post-credit**
   * hold snapshot `{ store, capacity }` — the state *after* the pickup has
   * been credited, so the mineral that fills the hold sounds the full-hull
   * note rather than one step behind the HUD. The escalation rule, the fill →
   * pitch mapping, the ladder and reset gap live in `audio/mineralChime.ts`,
   * so no scene ever re-implements them (AGENTS.md gym↔game parity).
   *
   * The dispatch resolves the persisted `hullFillMineralChime` flag **once per
   * call** ({@link resolveHullFillMineralChimeEnabled}) and chooses one path:
   *
   * - **Flag ON** — plays `mineralChimeStepForFill(fill.store, fill.capacity)`.
   *   The pitch is derived from the post-credit hold state alone: neither the
   *   shared streak machine nor its inactivity-gap reset is advanced, and
   *   nothing is read from the scene or wall clock.
   * - **Flag OFF** — the legacy streak behaviour is unchanged: reads the
   *   **scene clock** (`this.time.now`, game time — it pauses with the scene,
   *   never wall time), advances the one shared A-minor escalation state
   *   machine and plays the baked chime at the resulting ladder step.
   *
   * The snapshot is optional only while the call sites are being migrated
   * (AH-0MWW377CQ001QWQI): a call without one uses the legacy streak path.
   *
   * **Enemy absorption never calls this** — the feedback is player-only, so a
   * mineral hoovered up by an enemy stays silent.
   *
   * Defined exactly once here; no scene calls
   * `playMineralCollectChimeSound` directly. The repo-wide guard in
   * `mineralChime.parity.test.ts` enforces both rules.
   *
   * @param fill - The collecting scene's post-credit hold snapshot.
   */
  protected noteMineralCollected(fill?: {
    store: number;
    capacity: number;
  }): void {
    if (resolveHullFillMineralChimeEnabled() && fill) {
      // Hold-state pitch: no clock read, no streak/gap advance.
      playMineralCollectChimeSound(
        mineralChimeStepForFill(fill.store, fill.capacity),
      );
      return;
    }

    // Legacy streak pitch: the only path that reads the scene clock.
    advanceMineralChime(this.time.now);
    playMineralCollectChimeSound(mineralChimeStep());
  }

  /**
   * Hook run after a power-up (non-weapon) drop is collected. Default
   * no-op; scenes override to add their lifecycle extras (and call
   * `super`). The Bomb bomb is handled entirely by the shared pulse path
   * ({@link CombatCoreScene._updateP4Bomb}), so no notice is shown here
   * (AH-0MUVM9RAO004Y3LB, producer Q3=A).
   */
  protected onPowerUpCollected(_drop: TDrop): void {}

  /**
   * Hook run after a weapon drop is collected. Default no-op; scenes
   * advance their weapon lifecycle.
   */
  protected onWeaponCollected(_drop: TDrop): void {}

  /**
   * Drains pending Mystery UFO collector-drone spawns and spends one shared
   * charge for each permanent (hold-full) drone (parent
   * AH-0MVTQMREN009DSFW, F6 AC1).
   *
   * Defined once here so the game and every gym turn a `mystery_ufo` pickup
   * into the same visible drone: a field pickup queues exactly one spawn
   * (drained here, spending no charge and keeping its timed-pickup
   * behaviour, PD5), while the full-hull permanent reward owns a **charge**
   * that exactly one drone spawn spends — at most `mysteryUfoChargeCap`
   * drones per regeneration interval instead of a permanent repeating
   * timer. The spent charge returns on the level-resolved interval through
   * the shared registry tick, so the game and every gym regenerate
   * identically on the same clock.
   *
   * Called at the start of {@link CombatCoreScene._tickPlayer}. No player →
   * nothing spawns and pending requests stay queued for the next tick with a
   * ship on screen.
   *
   * @param _dt — frame delta (seconds); unused: the pool owns the cadence.
   */
  protected _updateDroneSpawning(_dt: number): void {
    if (!this.getPlayer()) return;
    const registry = this.getEffectsRegistry();

    // Field pickups: exactly one drone per pickup, even if several landed in
    // the same frame (the registry accumulates them).
    for (let pending = registry.consumeMysteryUfoSpawns(); pending > 0; pending -= 1) {
      this._spawnMysteryUfoDrone();
    }

    // Full-hull reward: one shared-pool charge buys one drone spawn. There is
    // no scene-local repeating timer — the pool is the only budget and it
    // regenerates through the shared registry tick — so a permanent UFO
    // spawns at most `mysteryUfoChargeCap` drones per level-derived interval
    // (parent AC4) and an empty pool always waits for the next charge.
    if (!registry.isMysteryUfoPermanent()) return;
    while (registry.consumeMysteryUfoCharge()) {
      this._spawnMysteryUfoDrone();
    }
  }

  /**
   * Spawns one collector drone at the ship through the single shared spawn
   * path, with the level-resolved lifetime, capacity and collector radius.
   * Returns `null` when there is no ship to launch from.
   */
  protected _spawnMysteryUfoDrone(): MysteryUfoDrone | null {
    const player = this.getPlayer();
    if (!player) return null;
    const stats = resolvePowerUpAtLevel(
      'mystery_ufo',
      this.getDroneLevel(),
    );
    return this.spawnCollectorDrone({
      x: player.x,
      y: player.y,
      homeX: player.x,
      homeY: player.y,
      lifetime: stats.mysteryUfoLifetime ?? DEFAULT_DRONE_LIFETIME_SECONDS,
      capacity: stats.mysteryUfoCapacity ?? DEFAULT_DRONE_CAPACITY,
      collectorRadius:
        stats.mysteryUfoRadius ?? DEFAULT_DRONE_COLLECTOR_RADIUS,
    });
  }

  // ── Shared template methods ───────────────────────────────────────

  /**
   * Optional bot-input seam for a demo/attract mode (AH-0MUX495VG0014MIY
   * AC2). {@link CombatCoreScene._readPlayerInput} consults this **before**
   * the keyboard: a non-null result is used verbatim, so a bot's decision
   * flows through the shared player-control step exactly like held keys.
   * The bot therefore never bypasses movement physics.
   *
   * Default `null` — keyboard-only. `PlayScene` overrides it to return the
   * pure `decideBotIntent(snapshot)` decision while demo mode is on; the
   * threat-free gyms inherit the default and are unchanged, so the shared
   * input path stays identical everywhere (gym↔game parity).
   */
  protected getBotInput(): ControlInput | null {
    return null;
  }

  /**
   * Reads the held arrow/WASD keys into the scheme-appropriate
   * `ControlInput` contract, keyed off the player's saved control scheme.
   * Delegates to the shared {@link mapControlInput} helper so the
   * scheme→input branch is defined once (AC1/AC2).
   *
   * A provided {@link CombatCoreScene.getBotInput} result takes precedence
   * over the keyboard — the demo/attract seam — while normal play (no bot
   * input) reads the keys exactly as before.
   */
  protected _readPlayerInput(): ControlInput | null {
    const botInput = this.getBotInput();
    if (botInput) return botInput;
    const player = this.getPlayer();
    if (!player || !this.cursors || !this.wasd) return null;
    return mapControlInput(player.getScheme(), {
      cursors: this.cursors,
      wasd: this.wasd,
    });
  }

  /**
   * Whether this scene auto-fires the player's active weapons. Default
   * `true` — the shipped game and the weapon-enabled gyms fire every
   * active weapon each frame. Threat-free / weapon-free gyms
   * (`GymPowerUpsUtility`, `GymPowerUpsCombat`) override this to `false`,
   * so the shared step is a no-op for the feature they do not enable
   * (AH-0MUII39KX007YUQ0, AC1).
   */
  protected autoFireEnabled(): boolean {
    return true;
  }

  /**
   * Whether player auto-fire is suppressed for the rest of the run
   * (AH-0MVCB6LBE007I6R8). Default `false` — suppression is opt-in, so the
   * shipped game and every combat gym keep firing unless a scene reports a
   * finished run.
   *
   * `PlayScene` overrides this with its per-run "run finished" flag: from the
   * tick after the Central AI boss dies the ship spawns no new player bullets,
   * muzzle flashes or weapon fire cues for the rest of the in-run victory hold
   * (`VICTORY_TRANSITION_HOLD_MS` in `src/scenes/PlayScene.ts`), up to the
   * `GameOverScene` transition (AC1). Shots already in flight keep flying —
   * only *new* shots are suppressed (AC3) — and mini-boss defeats, wave/level
   * transitions and the transition pause keep the current behaviour (AC2,
   * producer answer Q1 = A).
   *
   * The shared beat clock keeps advancing while suppression is active
   * ({@link CombatCoreScene._tickPlayer}), because it drives the
   * beat-modulated thruster hum (GDD §7.3) and the non-weapon explosion grid;
   * suppressing fire must not stall it (AC4).
   *
   * **Gym parity (documented divergence, AC5).** No gym overrides this hook,
   * so the default `false` keeps every combat gym firing — including
   * `GymBoss`, which destroys its boss and then keeps auto-firing because the
   * gym has no run-end screen. That mirrors the `GameOverScene` precedent in
   * GDD §7.2: the divergence is *documented*, never copied, so this gate stays
   * single-sourced here (producer answer Q3 = A).
   */
  protected playerFireSuppressed(): boolean {
    return false;
  }

  /**
   * Whether the demo/attract **bot** may auto-fire this frame
   * (AH-0MWPOET5A002IPTP · fire-discipline remediation, reshaped by
   * AH-0MX5DHSYB004ZYXR). Default `true` — a scene with no bot (and every
   * human session) keeps firing exactly as before.
   *
   * The shipped bot fires **like a player**: the shared auto-fire runs
   * unconditionally on the beat. The 2026-11-25 "never fire at nothing" gate
   * now rides the bot-tuning field `fireDisciplineEnabled` (shipped off): when
   * a bot scene resolves that field on it delegates to
   * {@link CombatCoreScene.botFireAllowedByTuning}, which applies the shared
   * {@link hasFireLine} predicate. When the field is off the bot fires
   * unconditionally again, even into empty space while it collects, evades or
   * repositions.
   *
   * This is deliberately a **separate** hook from
   * {@link CombatCoreScene.playerFireSuppressed}: that one models a finished
   * run (no new shots, beat clock keeps advancing), whereas this one is a
   * per-frame weapon-discipline decision. It shares the same suppression
   * outcome — no bullets, muzzle flashes or fire cues, while the shared beat
   * clock still advances so the beat-modulated hum and explosion grid do not
   * stall — so a held shot never desynchronises the beat.
   *
   * Gym↔game parity: `PlayScene` (demo mode) and `GymBotTuning` both resolve
   * their tuning field and call {@link CombatCoreScene.botFireAllowedByTuning},
   * so the game and the bot gym cannot diverge. Scenes without a bot leave it
   * at the default.
   */
  protected botFireAllowed(): boolean {
    return true;
  }

  /**
   * Whether the bot's fire has a live target on its firing line — the one
   * shared {@link hasFireLine} judgement (AH-0MX5DHSYB004ZYXR).
   *
   * Targets are the same set the shared hitscan path may intercept
   * ({@link CombatCoreScene.getHitscanTargets}: enemies, asteroids, boss,
   * mini-boss), measured on the torus the ship wraps on. A scene with no player
   * reports `true` (never silence a weapon on missing information).
   */
  protected botHasFireLine(): boolean {
    const player = this.getPlayer();
    if (!player) return true;
    return hasFireLine({
      origin: { x: player.x, y: player.y },
      heading: player.getHeading(),
      weaponRange: player.getEffectiveWeaponRange(),
      targets: this.getHitscanTargets(),
      world: { width: GAME_WIDTH, height: GAME_HEIGHT },
    });
  }

  /**
   * The single bot fire-discipline decision (AH-0MX5DHSYB004ZYXR).
   *
   * `fireDisciplineEnabled` is the bot-tuning field's resolved value:
   * - **on** → apply the 2026-11-25 discipline through
   *   {@link CombatCoreScene.botHasFireLine} (the shared `hasFireLine` gate);
   * - **off** (the shipped default) → fire like a player, unconditionally on
   *   the shared beat.
   *
   * Both `PlayScene` (demo) and `GymBotTuning` call this with their resolved
   * field, so the game, the promo capture and the bot gym apply one rule.
   */
  protected botFireAllowedByTuning(fireDisciplineEnabled: boolean): boolean {
    return !fireDisciplineEnabled || this.botHasFireLine();
  }

  /**
   * Shared screen-wide Phase Shift juice step (parent AH-0MUIYX1EE008FVS8).
   *
   * This is the **single** place the player treatment is advanced: the game
   * (`PlayScene`) and every combat gym — including the level gyms — call it,
   * and none of them constructs a divergent copy (AH-0MVNTY0700053T9E).
   *
   * Lazily creates the treatment the first time a ship exists, then advances
   * it for the current phased state: the overlays appear on the frame the
   * phase activates and are destroyed on the frame it expires. A no-op when
   * the scene has no player, so threat-free/non-combat frames stay clean.
   *
   * @param dt — frame delta (seconds).
   */
  protected _updatePhaseShiftJuice(dt: number): void {
    if (!this.getPlayer()) return;
    this.phaseShiftJuice ??= new PhaseShiftJuice(this, {
      registry: this.phaseShiftEffects,
    });
    // A teleport-arrival Phase Shift (granted by `consumeTeleport()` while the
    // sequenced warp is in flight) suppresses the **entire** screen-wide phase
    // treatment — dim, split, surge, flash, vignette and camera filters — so the
    // tunnel + camera cinematic is the only screen-wide read there. The gameplay
    // intangibility and ship ghost still apply, and a genuine activation still
    // gets the full treatment (producer post-review note, 2026-11-29: "remove the
    // full screen effect"; code and `PHASE_SHIFT_ENABLE_*` toggles retained).
    this.phaseShiftJuice.update(this.getEffectsRegistry().isPhased, dt, {
      suppressScreenTreatment: this._teleportSequence !== null,
    });
  }

  // ── Teleport sequence (parent AH-0MWW50H0B002U6XU, slice AH-0MWWDJ6HO006UUVE) ──

  /**
   * The world time-scale factor produced by an in-flight teleport
   * ({@link TELEPORT_GROW_TIME_SCALE} × ¼ during the grow phase, `1` otherwise).
   *
   * Composed **multiplicatively** by each scene with the existing dt seams (the
   * Chrono Field enemy-bullet scale), never replacing them, so the slow-motion
   * beat stacks correctly and clears to exactly `1×` the moment the sequence
   * ends or is torn down. The teleport sequence itself is advanced at real time
   * by {@link CombatCoreScene._tickTeleportSequence}, so it is never slowed by
   * its own factor.
   */
  teleportTimeScale(): number {
    return this._teleportSequence !== null &&
      teleportTunnelPhaseAt(this._teleportSequence.elapsedSeconds) === 'grow'
      ? TELEPORT_GROW_TIME_SCALE
      : 1;
  }

  /**
   * Whether the ship is held by the teleport sequence this frame (grow and
   * transit phases). While locked, {@link CombatCoreScene._tickPlayer} ignores
   * player input and skips thrust physics, so the ship grows the tunnel in
   * place and then rides it to the destination instead of drifting off course.
   * Control returns on the collapse phase (the ship has already arrived).
   */
  isTeleportSteeringLocked(): boolean {
    if (this._teleportSequence === null) return false;
    const phase = teleportTunnelPhaseAt(this._teleportSequence.elapsedSeconds);
    return phase === 'grow' || phase === 'transit';
  }

  /** Current teleport phase, or `'complete'` when no sequence is in flight. */
  getTeleportPhase(): TeleportTunnelPhase {
    return this._teleportSequence === null
      ? 'complete'
      : teleportTunnelPhaseAt(this._teleportSequence.elapsedSeconds);
  }

  /**
   * Whether a sequenced teleport is in flight right now.
   *
   * While true the ship is intangible for the whole cinematic
   * ({@link CombatScene.isPlayerPhased} folds this in), the world runs at
   * {@link CombatCoreScene.teleportTimeScale} during grow, and the shared
   * cinematic (tunnel + camera zoom + "Teleporting" label) is live.
   */
  isTeleportSequenceActive(): boolean {
    return this._teleportSequence !== null;
  }

  /**
   * Starts the shared sequenced warp from the ship's current position to
   * `destination`.
   *
   * The caller ({@link CombatScene.triggerTeleport}) resolves the destination
   * and spends the warp / grants the arrival Phase Shift **before** calling
   * this, preserving today's semantics; this method only owns the tunnel and
   * the deferred ship motion. The ship does **not** move until the transit
   * phase begins. Any in-flight sequence is torn down first (idempotent restart).
   *
   * @param destination - Resolved warp destination (world px).
   */
  protected _startTeleportSequence(destination: { x: number; y: number }): void {
    const player = this.getPlayer();
    if (!player) return;
    // Replace any in-flight sequence (never leave two tunnels alive).
    this._teardownTeleportSequence();
    const tunnel = createTeleportTunnel(this, {
      startX: player.x,
      startY: player.y,
      endX: destination.x,
      endY: destination.y,
    });
    this._teleportSequence = {
      tunnel,
      startX: player.x,
      startY: player.y,
      endX: destination.x,
      endY: destination.y,
      elapsedSeconds: 0,
      collapseSfxFired: false,
    };
    // Show the centred "Teleporting" label for the whole cinematic and frame
    // the opening beat (producer post-review note, 2026-11-29).
    this._showTeleportLabel();
    this._applyTeleportCinematic(this._teleportSequence);
    // The grow SFX fires once on the sequence's opening edge (parent
    // AH-0MWW50H0B002U6XU, slice AH-0MWWDJLJ2000O7DG). Headless-safe.
    playTeleportGrowSound();
  }

  /**
   * Advances the in-flight teleport sequence by `dtSeconds` of **real** time.
   *
   * Drives the tunnel visual, moves the ship along the tunnel during the
   * transit phase (so it arrives exactly when transit ends), and tears the
   * sequence down on completion. Non-positive / non-finite deltas are ignored,
   * and a scene with no sequence is a no-op — safe to call every frame from
   * every scene.
   */
  protected _tickTeleportSequence(dtSeconds: number): void {
    const sequence = this._teleportSequence;
    if (sequence === null) return;
    if (!Number.isFinite(dtSeconds) || dtSeconds <= 0) return;
    sequence.elapsedSeconds += dtSeconds;
    sequence.tunnel.update(dtSeconds);
    // Advance the shared camera framing + label on the same real-time clock as
    // the tunnel, so the cinematic cannot drift from the geometry.
    this._applyTeleportCinematic(sequence);

    const phase = teleportTunnelPhaseAt(sequence.elapsedSeconds);
    // Fire the collapse SFX exactly once, when the sequence reaches its
    // collapse (or jumps straight to complete on a large tick).
    if (
      (phase === 'collapse' || phase === 'complete') &&
      !sequence.collapseSfxFired
    ) {
      sequence.collapseSfxFired = true;
      playTeleportCollapseSound();
    }
    if (phase !== 'grow') {
      // The ship travels the tunnel at real time during transit; the progress
      // clamps at 1 across collapse and completion, so it finishes exactly at
      // the destination even on a single large tick that jumps to 'complete'.
      const progress = Math.min(
        1,
        Math.max(
          0,
          (sequence.elapsedSeconds - TELEPORT_TUNNEL_TRANSIT_START_SECONDS) /
            (TELEPORT_TUNNEL_COLLAPSE_START_SECONDS -
              TELEPORT_TUNNEL_TRANSIT_START_SECONDS),
        ),
      );
      this._setTeleportShipPosition(
        sequence.startX + (sequence.endX - sequence.startX) * progress,
        sequence.startY + (sequence.endY - sequence.startY) * progress,
      );
    }

    if (phase === 'complete') {
      this._teardownTeleportSequence();
    }
  }

  /**
   * Destroys the in-flight teleport tunnel and clears the sequence state so the
   * world time scale returns to exactly `1×`. Idempotent: safe to call from
   * completion, pause, transition, `resetRunState()` and scene shutdown alike.
   */
  protected _teardownTeleportSequence(): void {
    const sequence = this._teleportSequence;
    if (sequence === null) return;
    this._teleportSequence = null;
    sequence.tunnel.destroy();
    this._destroyTeleportLabel();
    this._resetTeleportCamera();
  }

  /**
   * Applies the shared teleport cinematic for one frame: the camera framing
   * (zoom + a clamped pan toward the tunnel midpoint) and the centred
   * "Teleporting" label. Both are pure functions of the sequence clock, so the
   * game and every gym frame the warp identically.
   */
  private _applyTeleportCinematic(sequence: {
    readonly startX: number;
    readonly startY: number;
    readonly endX: number;
    readonly endY: number;
    readonly elapsedSeconds: number;
  }): void {
    const view = teleportTunnelView(
      sequence.elapsedSeconds,
      sequence.startX,
      sequence.startY,
      sequence.endX,
      sequence.endY,
      this.scale.width,
      this.scale.height,
    );
    this._applyTeleportCameraView(view);
    this._layoutTeleportLabel(view, sequence.elapsedSeconds);
  }

  /** Writes the resolved cinematic framing to the main camera (guarded). */
  private _applyTeleportCameraView(view: TeleportTunnelView): void {
    const camera = this.cameras?.main;
    if (!camera) return;
    if (typeof camera.setZoom === 'function') camera.setZoom(view.zoom);
    if (typeof camera.centerOn === 'function') {
      camera.centerOn(view.centerX, view.centerY);
    }
  }

  /** Restores the main camera to the exact native full-arena view. */
  private _resetTeleportCamera(): void {
    const camera = this.cameras?.main;
    if (!camera) return;
    if (typeof camera.setZoom === 'function') camera.setZoom(1);
    if (typeof camera.centerOn === 'function') {
      camera.centerOn(this.scale.width / 2, this.scale.height / 2);
    }
  }

  /**
   * Creates the centred "Teleporting" label (idempotent: re-shows an existing
   * one) at {@link TELEPORT_TUNNEL_LABEL_DEPTH}, above the tunnel and below the
   * HUD. Headless-safe: a scene without `add.text` simply has no label.
   */
  private _showTeleportLabel(): void {
    if (this._teleportLabel !== null) {
      this._teleportLabel.setVisible(true);
      return;
    }
    const add = this.add as
      | { text?: (...args: unknown[]) => Phaser.GameObjects.Text }
      | undefined;
    if (!add || typeof add.text !== 'function') return;
    this._teleportLabel = add
      .text(
        this.scale.width / 2,
        this.scale.height / 2,
        TELEPORT_TUNNEL_LABEL_TEXT,
        {
          fontFamily: 'monospace',
          fontSize: `${TELEPORT_TUNNEL_LABEL_FONT_PX}px`,
          fontStyle: 'bold',
          color: '#a8f0ff',
          stroke: '#0a1a33',
          strokeThickness: 8,
        },
      )
      .setOrigin(0.5)
      .setDepth(TELEPORT_TUNNEL_LABEL_DEPTH);
  }

  /**
   * Centres the label on the current camera framing and counter-scales it
   * against the cinematic zoom so it stays at its designed on-screen size.
   */
  private _layoutTeleportLabel(
    view: TeleportTunnelView,
    elapsedSeconds: number,
  ): void {
    const label = this._teleportLabel;
    if (label === null) return;
    label.setPosition(view.centerX, view.centerY);
    label.setScale(1 / view.zoom);
    label.setAlpha(teleportTunnelLabelAlpha(elapsedSeconds));
  }

  /** Destroys the teleport label (safe to call when none exists). */
  private _destroyTeleportLabel(): void {
    this._teleportLabel?.destroy();
    this._teleportLabel = null;
  }

  /**
   * Moves the ship to `(x, y)` during the transit and keeps the movement
   * state's position in sync (physicsTick uses the internal state as its base,
   * so a position write without this would be undone on the next tick).
   */
  private _setTeleportShipPosition(x: number, y: number): void {
    const player = this.getPlayer();
    if (!player) return;
    player.setPosition(x, y);
    const state = player.getMovementState();
    (
      player as unknown as {
        _movementState: typeof state;
      }
    )._movementState = { ...state, x, y };
  }

  /**
   * Shared player-control step (AH-0MUII39KX007YUQ0, AC1). Every
   * scene advances the player identically, in the same order every frame:
   *
   * 1. advance timed-weapon countdowns,
   * 2. apply the live Speed Boost speed / fire-rate multipliers from the effects
   *    registry,
   * 3. read the scheme-appropriate input,
   * 4. step physics (screen-wrap),
   * 5. auto-fire the active weapons (unless the scene opts out via
   *    {@link CombatCoreScene.autoFireEnabled}, the player is capture-disabled,
   *    or the scene reports a finished run via
   *    {@link CombatCoreScene.playerFireSuppressed} — in which case only the
   *    beat clock is advanced),
   * 6. advance the Bomb bomb pulse and fire a ranged clear when due
   *    ({@link CombatCoreScene._updateP4Bomb}).
   *
   * Scenes call this instead of a local copy, so a control/ordering fix
   * reaches the game and every gym at once. A scene with no player is a
   * no-op.
   */
  protected _tickPlayer(dt: number): void {
    // Advance the in-flight teleport sequence at real time before anything
    // else, so its grow/transit/collapse clock and the ship's tunnel transit
    // are never slowed by the ¼-speed world factor the sequence itself
    // produces (parent AH-0MWW50H0B002U6XU, slice AH-0MWWDJ6HO006UUVE).
    this._tickTeleportSequence(dt);
    // World slow-motion beat (parent AH-0MWW50H0B002U6XU, slice
    // AH-0MWWDJCPS0005UQB): every player-side clock, input/physics step and
    // auto-fire cadence runs at the composed teleport factor (¼ during grow,
    // 1× otherwise). The teleport sequence itself was advanced above at real
    // time, and the beat clock below stays real so audio/exposions do not stall.
    const wdt = dt * this.teleportTimeScale();
    const player = this.getPlayer();
    if (!player) {
      // Collector drones keep flying even while the ship is respawning: they
      // retain their last home target and finish their sortie rather than
      // freezing mid-air (AH-0MV9G113S009B37I).
      this._updateDrones(wdt);
      return;
    }
    // Turn this frame's `mystery_ufo` pickups into visible drones and advance
    // the permanent auto-spawn timer before the drones tick.
    this._updateDroneSpawning(wdt);
    // Flush any cluster warheads queued by a split on the previous frame so
    // they take part in this frame's advance/collision passes
    // (AH-0MV1BIVIJ007KYXU).
    this.flushPendingSplitWarheads();
    // Advance and redraw the Gradius Options escort pods before auto-fire so a
    // pod fired this frame leaves from its current orbit position
    // (AH-0MV1BIVVK0043TEM).
    this._updateOptionsEscort(wdt);
    // Advance timed-weapon countdowns before auto-fire so an expired
    // weapon stops firing this frame. The teleport slow-motion beat scales the
    // effect/recharge clocks to ¼ during grow (producer Q1 = a), so the same
    // shot-cadence slowdown the world sees applies to the player's weapons too.
    player.tickWeaponTimers(wdt * 1000);
    // Speed Boost live boost: a weapons-only fire-rate boost. Ship movement
    // is untouched, so the movement config is never rescaled (AC1).
    const registry = this.getEffectsRegistry();
    player.setFireRateMultiplier(registry.fireRateMultiplier());
    // During the teleport grow/transit phases the ship is held by the tunnel:
    // ignore input and skip thrust physics so it grows the tunnel in place and
    // then rides it (the transit position is written by _tickTeleportSequence).
    if (!this.isTeleportSteeringLocked()) {
      const input = this._readPlayerInput();
      if (input) player.setInput(input);
      player.physicsTick(wdt, this.scale.width, this.scale.height);
    }
    // Tractor-beam step (Galaga capturer, AH-0MV01EFII008298D): apply the
    // bounded pull and resolve the temporary capture before auto-fire, so a
    // capture on this frame suppresses fire on this frame. Runs after physics
    // so the drag is applied to the ship's current position.
    this._updateCaptureBeams(wdt);
    if (this.playerFireSuppressed() || !this.botFireAllowed()) {
      // Run-end suppression (AH-0MVCB6LBE007I6R8) and the bot's fire
      // discipline (AH-0MWPOET5A002IPTP) share one outcome: spawn no bullets,
      // muzzle flashes or fire cues, but keep the shared beat clock advancing
      // so the beat-modulated thruster hum (GDD §7.3) and the explosion grid
      // do not stall. Normal fire resumes with the next run (run-end) or the
      // next tick the bot has a target in reach on its line (fire gate).
      this.beatClock.advance(dt * 1000);
      if (player.getBeatClock() !== this.beatClock) {
        player.setBeatClock(this.beatClock);
      }
    } else if (this.autoFireEnabled() && !this.isCaptureDisabled()) {
      this._autoFire(wdt);
    }
    // Bomb bomb: advance the shared pulse state and fire a ranged clear when
    // one is due. Runs after physics so the pulse is centred on the player's
    // current position, and from this single shared step so the game and
    // every gym cannot diverge (AH-0MUVM9RAO004Y3LB).
    this._updateP4Bomb(wdt);
    // Smart Bomb: advance the shared screen-pulse state and resolve the
    // screen-wide area effect when one is due (AH-0MV1BIWP9003EHRQ). The
    // pulse resolves through the scene's AOE seam via `onSmartBombPulse`.
    this._updateSmartBomb(wdt);
    // Orbital Strike (AH-0MVH80ZJ7009W18Z): a field pickup fires one bolt at
    // the nearest enemy; a permanent reward then strikes on its resolved
    // interval. Detection lives in this shared step, application behind one
    // hook, so the game and every gym cannot diverge.
    this._updateOrbitalStrike(wdt);
    // Mining Laser (AH-0MW9QMP2P0032BWW): a field pickup / hold-full reward
    // auto-fires at the nearest live **asteroid** on the level-resolved beat
    // cadence. Detection lives in this shared step, the target rule in the
    // shared `selectMiningLaserTarget`, and application behind one hook, so
    // the game and every gym cannot diverge (parent AH-0MW81181P007BDRU).
    this._updateMiningLaser();
    // Collector drones (Mystery UFO reward) run after physics so they track
    // the ship's current position on their return leg; minerals vacuumed
    // this step are cleaned up by the same frame's later mineral pass
    // (AH-0MV9G113S009B37I).
    this._updateDrones(wdt);
  }

  /**
   * Auto-fires every active weapon toward the direction of travel when
   * its cooldown has elapsed, delegating the firing cue to
   * {@link CombatCoreScene.onWeaponFired}.
   */
  protected _autoFire(dt: number): void {
    const player = this.getPlayer();
    if (!player) return;
    // Every scene shares its single beat clock with the player so player
    // fire is phase-locked to the scene anchor (AH-0MUAYB8EH005RJ8B).
    if (player.getBeatClock() !== this.beatClock) {
      player.setBeatClock(this.beatClock);
    }
    const fired = player.tryFire(dt);
    // Deliver every latched fusion/expiry transition exactly once, even when
    // no weapon fired this frame (the expiry lands on a bar downbeat that may
    // not coincide with an evolved shot). The latch is consumed here, so a
    // transition latched by a weapon collection is delivered on the next
    // auto-fire tick without being duplicated (epic AC7).
    for (
      let transition = player.consumeEvolutionTransition();
      transition !== null;
      transition = player.consumeEvolutionTransition()
    ) {
      this.onEvolutionTransition(transition.kind, transition.evolvedId);
    }
    // A live evolution consumes its two halves and fires the evolved pattern
    // instead. It dispatches through this same shared spawn path, so the game
    // and every gym spawn an identical evolved shot (epic AC3).
    const evolvedId = player.getEvolutionFired();
    if (fired.length === 0 && !evolvedId) return;
    const shots: Array<{
      weaponId: WeaponId;
      def: WeaponDefinition;
      evolvedId: EvolvedWeaponId | null;
    }> = fired.map((weaponId) => ({
      weaponId,
      def: player.getWeaponDef(weaponId),
      evolvedId: null,
    }));
    if (evolvedId) {
      const def = player.getEvolvedWeaponDef(evolvedId);
      shots.push({ weaponId: def.id, def, evolvedId });
    }
    const headingDeg = (player.getHeading() * 180) / Math.PI;
    for (const {
      weaponId,
      def,
      evolvedId: shotEvolution,
    } of shots) {
      if (shotEvolution) {
        this.onEvolvedWeaponFired(shotEvolution, def);
      } else {
        this.onWeaponFired(weaponId);
      }
      // The shot's heading is resolved **once per shot, before** any VFX is
      // spawned. Hitscan weapons (the wave laser) draw a random direction from
      // the scene's seeded RNG, biased toward the nearest living enemy
      // (AH-0MW10J31B0053E56), so the muzzle flash and the beam must share the
      // same heading; every other weapon keeps firing along the ship's
      // heading exactly as before.
      const shotHeading = def.hitscan
        ? resolveHitscanAimHeading({
            originX: player.x,
            originY: player.y,
            aimBias: def.hitscan.aimBias,
            targets: this.getHitscanTargets(),
            rng: this.sceneRng,
          })
        : player.getHeading();
      // Per-weapon fire VFX (clean muzzle flash / launch cue) — spawned from
      // this single shared spawn path so the game and every gym show the
      // same flash (AH-0MV8228YW0050IXS). Weapons without `muzzleFlash`
      // metadata spawn nothing.
      if (def.muzzleFlash) {
        spawnMuzzleFlash(this, player.x, player.y, shotHeading, {
          ...def.muzzleFlash,
          registry: this.fireFxEffects,
        });
      }
      if (def.aoe) {
        // AOE dispatch: the shared core owns the hook, so the game and the
        // gyms resolve the same area effect from one implementation.
        this.onAoeFired(weaponId, def, player.x, player.y);
        // Every AOE effect resolves at fire time — an `'onFire'` effect
        // (nova ring / arc chain) immediately at the ship, an `'onRandom'`
        // effect (mortar blast) at sampled points — so no AOE weapon launches
        // a travelling projectile.
        if (def.aoe.trigger === 'onRandom') {
          this.onAoeRandomFired(def, player.x, player.y);
        }
        continue;
      }
      // Hitscan weapons (the wave laser, AH-0MVREBUJ5004HDRQ) spawn **no**
      // travelling bullet: the ray resolves at launch through the dedicated
      // shared seam, deals 1 damage at the first intercept and is rendered for
      // its fixed visible duration. It fires along the per-shot `shotHeading`
      // resolved above (random, biased toward the nearest enemy), not the
      // ship's heading (AH-0MW10J31B0053E56). Dispatched from this one shared
      // fire path so the game and every gym resolve the identical beam (AC8,
      // AC11).
      if (def.hitscan) {
        this.fireHitscanBeam(def, shotHeading, player.x, player.y);
        continue;
      }
      // Orbit weapons (the Gradius Options escort) fire one bullet per pod
      // from each pod's current world position, radially outward along the
      // pod's own orbit direction. The pod geometry lives once in the shared
      // `optionsEscort` helper, so the game and every gym fire identical pods
      // (AH-0MV1BIVVK0043TEM).
      if (def.orbit) {
        this.fireOptionsPods(def, player);
        continue;
      }
      for (const bd of createBulletsFromHeading(
        def,
        headingDeg,
        player.x,
        player.y,
      )) {
        // AOE weapons resolve their effect before reaching this loop (see
        // above), so a travelling bullet always uses the shared speed.
        const speed = PLAYER_BULLET_SPEED;
        const vel = angleToVelocity(bd.angleDeg, speed);
        const bullet = this.spawnPlayerBullet(
          bd.x,
          bd.y,
          vel.vx,
          vel.vy,
          bd.color,
          def.bulletLifetime,
          // Weapon leveling grows the bullet: `levelBulletSize` is 1/absent on
          // a base definition, so the base radius is unchanged (AC8).
          PLAYER_BULLET_RADIUS * (def.levelBulletSize ?? 1),
          // Damage budget (0 for ordinary bullets) — the shared collision
          // path spends it one hit point at a time on the enemies the beam
          // damages (AH-0MV1BIUSJ0090W92, AH-0MV97RISJ002WR2S).
          def.maxHitPoints ?? 0,
          // Wall-bounce budget (`undefined` for ordinary wrapping bullets) —
          // the shared player-bullet step reflects it at the edges
          // (AH-0MV1BIV5L005NJAI).
          def.bounce,
          // The weapon's visual identity: shape + elongation + rim/thickness,
          // drawn through the shared bullet-shape seam (AH-0MV8228MD009UBF7).
          def.bulletShape,
          def.bulletShapeLength,
          def.bulletRim,
          def.bulletThickness,
          // Short fading bullet trail (cannon) — absent for every weapon
          // without `bulletTrail` metadata (AH-0MV8228YW0050IXS).
          def.bulletTrail,
          // Animated exhaust-flame length (cluster missile) — absent for
          // every weapon without `bulletFlame` metadata
          // (AH-0MV822B1B0048UZT).
          def.bulletFlame,
        );
        // Per-weapon impact feedback (cannon's distinct flash + hit cue),
        // resolved by the shared impact seam when the shot connects
        // (AH-0MV8228YW0050IXS). Absent → generic impact behaviour.
        bullet.impactFx = def.impactFx;
        // The shot's weapon identity, carried to the hit seam so the hex
        // matchup rule can resolve this weapon's verdict (AH-0MWL88REU009MO5G).
        bullet.weaponId = def.id;
        // An evolved shot carries **both** base ids so a hex authored on the
        // second half is still honoured (AH-0MWXJEZET003B2IC). `weaponId`
        // stays the primary half for presentation/impact FX/catalogue lookup;
        // a non-evolved shot leaves `baseIds` undefined (single-id path).
        if (shotEvolution) {
          bullet.baseIds = evolvedWeaponBaseIds(shotEvolution);
        }
        // Wall-bounce feedback for ricochet: play impact VFX/SFX on each
        // edge reflection (AH-0MV822AP1006W2F9).
        if (def.bounce !== undefined) {
          bullet.onWallBounce = () => this.onPlayerBulletWallBounce(bullet);
        }
        if (def.splits !== undefined) {
          // Tag the projectile so the shared combat core splits it exactly
          // once on the first impact or on expiry (Missile Command cluster
          // missile, AH-0MV1BIVIJ007KYXU). The split seam lives in this
          // shared core, so the game and every gym split identically.
          bullet.splitWeapon = def;
          bullet.onExpire = () => this.splitProjectile(bullet);
        }
      }
    }
  }

  // ── Hitscan beam (wave laser) ────────────────────────────────────

  /**
   * Entities a hitscan beam may intercept. Default: the scene's live enemy
   * list. `PlayScene` widens it with its boss-style encounters so a beam met
   * by the boss stops there too (AC2).
   */
  protected getHitscanTargets(): readonly HitscanTarget[] {
    return this.getEnemyEntities();
  }

  /**
   * Applies a beam's single hit point to the intercepted entity through the
   * shared damage seam. Default no-op (a threat-free core has nothing to
   * damage); `CombatScene` implements it, so `PlayScene` and every gym damage
   * their targets with the same code (gym↔game parity).
   *
   * @param _target - The intercepted entity.
   * @param _def - The firing weapon's catalogue definition (carries `impactFx`).
   * @param _x - Intercept x (px).
   * @param _y - Intercept y (px).
   */
  protected applyHitscanHit(
    _target: HitscanTarget,
    _def: WeaponDefinition,
    _x: number,
    _y: number,
  ): void {}

  /**
   * Fires one hitscan beam (the wave laser) from `(x, y)` along `headingRad`.
   *
   * The ray is resolved **once** at launch through the pure shared geometry
   * (`scenes/core/hitscanBeam`): it runs the weapon's whole length budget,
   * wrapping at the arena edges, and is truncated at the **first** intercepted
   * entity — nothing behind that entity is touched, so the beam never pierces
   * (AC2/AC3). The rendered column is spawned through the shared VFX seam for
   * the descriptor's visible duration and the hit is applied through
   * {@link CombatCoreScene.applyHitscanHit} (AC4/AC11).
   *
   * The rendered beam is **anchored to the ship** (AH-0MWJ8JUEF006XBLB): its
   * source end re-anchors each frame to the ship's current position while its
   * far end stays frozen at `resolution.end`, so a flying ship never leaves its
   * beam behind. The anchoring is purely visual — the ray above is resolved
   * once, so no hit is recomputed and no damage is re-applied.
   *
   * No `PlayerBullet` is created: the travelling-bullet flight/collision path
   * is untouched for every other weapon.
   *
   * @param def - The firing weapon's (level-resolved) definition.
   * @param headingRad - Firing heading in radians.
   * @param x - Muzzle x (px).
   * @param y - Muzzle y (px).
   * @returns The rendered beam segments and whether the ray intercepted
   *   anything (exposed for tests and scene hooks).
   */
  protected fireHitscanBeam(
    def: WeaponDefinition,
    headingRad: number,
    x: number,
    y: number,
  ): { segments: HitscanSegment[]; hit: HitscanTarget | null } {
    const descriptor = def.hitscan;
    if (!descriptor) return { segments: [], hit: null };
    const resolution = resolveHitscanRay({
      originX: x,
      originY: y,
      angleRad: headingRad,
      length: descriptor.length,
      targets: this.getHitscanTargets(),
    });
    spawnHitscanBeam(this, resolution.segments, {
      color: def.bulletColor,
      width: Math.max(2, HITSCAN_BEAM_WIDTH * (def.levelBulletSize ?? 1)),
      duration: descriptor.duration,
      registry: this.fireFxEffects,
      // Source anchor: the ship's **current** position each frame (null once it
      // is gone, so the beam holds its last resolved point). Destination: the
      // launch-resolved end point, frozen for the beam's whole life.
      source: () => this.getPlayer(),
      origin: { x, y },
      destination: resolution.end,
    });
    if (resolution.hit) {
      this.applyHitscanHit(
        resolution.hit.target,
        def,
        resolution.hit.x,
        resolution.hit.y,
      );
    }
    return {
      segments: resolution.segments,
      hit: resolution.hit ? resolution.hit.target : null,
    };
  }

  /**
   * Spawns a player bullet at (x, y) travelling at (vx, vy) px/s,
   * with the given colour and lifetime (seconds).
   * Public so tests can place bullets deterministically.
   *
   * `lifetime` defaults to the reduced Cannon base range (0.75 s,
   * AH-0MUU131PU006O7ZD); `radius` defaults to the shared
   * {@link PLAYER_BULLET_RADIUS}. The shared auto-fire path passes a
   * level-scaled radius when a weapon has bullet-size upgrades.
   *
   * `maxHitPoints` is the bullet's remaining damage budget (total hit points
   * it may still deal; 0 for an ordinary bullet). The shared collision path
   * spends it and consumes the bullet when it is exhausted
   * (AH-0MV1BIUSJ0090W92, AH-0MV97RISJ002WR2S).
   *
   * `bounces` is the bullet's wall-bounce budget (edge reflections before it
   * expires; `undefined` for an ordinary wrapping bullet). The shared
   * player-bullet step reads it (AH-0MV1BIV5L005NJAI).
   *
   * `shape` / `shapeLength` / `rimColor` / `thickness` are the weapon's
   * visual metadata, threaded to the bullet so the shared player-bullet
   * renderer draws the weapon's shape through the bullet-shape seam
   * (AH-0MV8228MD009UBF7). Defaults reproduce the classic cannon disc.
   *
   * `tail` is the optional short fading trail length (× radius) drawn behind
   * the bullet by the shared seam (AH-0MV8228YW0050IXS).
   *
   * `flame` is the optional animated exhaust-flame length (× radius) the
   * shared seam draws behind a `missile` shape (AH-0MV822B1B0048UZT).
   */
  spawnPlayerBullet(
    x: number,
    y: number,
    vx: number,
    vy: number,
    color = 0x00ffff,
    lifetime = 0.75,
    radius = PLAYER_BULLET_RADIUS,
    maxHitPoints = 0,
    bounces?: number,
    shape: BulletShape = 'circle',
    shapeLength?: number,
    rimColor?: number,
    thickness?: number,
    tail?: number,
    flame?: number,
  ): PlayerBullet {
    const bullet = createPlayerBullet(
      this,
      x,
      y,
      color,
      radius,
      vx,
      vy,
      lifetime,
      shape,
      shapeLength,
      rimColor,
      thickness,
      tail,
      flame,
    );
    bullet.maxHitPoints = maxHitPoints;
    bullet.bounces = bounces;
    this.playerBullets.push(bullet);
    return bullet;
  }

  /**
   * Shared **split seam** (Missile Command cluster/MIRV homage,
   * AH-0MV1BIVIJ007KYXU). Splits a tagged projectile exactly once into
   * `def.splits` radial warheads and spawns the split-burst VFX.
   *
   * The warheads fan **evenly around the full 360° circle** with a constant
   * `+90°` phase offset from the parent missile's heading — a base count of
   * 2 splits to 90°/270° (perpendicular, never 0° or 180° backwards), count
   * 3 to 90°/210°/330°, and count N divides the circle into N equal
   * 360°/N wedges, always phase-locked to the direction of travel.
   *
   * Idempotent per projectile: `PlayerBullet.splitSpawned` makes the split
   * resolve at most once even when both the impact and expiry paths observe
   * the same projectile. The warheads are **queued** rather than pushed
   * directly so a split during a collision pass cannot mutate the bullet
   * array being iterated; {@link CombatCoreScene.flushPendingSplitWarheads}
   * admits them at the start of the next shared player tick.
   *
   * Defined once here so the game and every gym run the same split code. The
   * split is a projectile seam, not an area effect: each warhead is an
   * ordinary player bullet that damages enemies on contact through the
   * shared collision path.
   *
   * @param bullet - The tagged projectile to split.
   */
  protected splitProjectile(bullet: PlayerBullet): void {
    const def = bullet.splitWeapon;
    if (!def || bullet.splitSpawned) return;
    bullet.splitSpawned = true;
    const count = Math.max(0, Math.round(def.splits ?? 0));
    if (count <= 0) return;
    const speed = Math.hypot(bullet.vx, bullet.vy) || PLAYER_BULLET_SPEED;
    const baseHeading = Math.atan2(bullet.vy, bullet.vx);
    const radius =
      PLAYER_BULLET_RADIUS *
      (def.levelBulletSize ?? 1) *
      CLUSTER_WARHEAD_RADIUS_SCALE;
    for (let i = 0; i < count; i++) {
      // Even radial fan, phase-locked to the missile's own heading so the
      // split reads as a predictable burst rather than a random spray. The
      // fan is offset +90° (π/2) so the first warhead flies perpendicular to
      // the direction of travel: a base count of 2 splits to 90°/270° (never
      // straight ahead or 180° backwards), and each further warhead divides
      // the full 360° circle evenly (count N → 90°, 90°+360°/N, …).
      const angle = baseHeading + Math.PI / 2 + (2 * Math.PI * i) / count;
      const warhead = createPlayerBullet(
        this,
        bullet.x,
        bullet.y,
        bullet.color,
        radius,
        Math.cos(angle) * speed,
        Math.sin(angle) * speed,
        CLUSTER_WARHEAD_LIFETIME,
        // Warheads render as small discs, never tiny missiles, so the
        // split reads as a cluster of fragments (AH-0MV822B1B0048UZT).
        // They keep the shell's colour and neon rim through the shared
        // bullet-shape seam, so the burst still reads as one weapon.
        'disc',
        undefined,
        bullet.rimColor,
        undefined,
      );
      // A warhead is the part that actually connects, so it carries the
      // weapon's impact feedback: the shared impact seam plays the baked
      // cluster hit cue + hot-pink flash when it damages an enemy
      // (AH-0MV822B1B0048UZT). The parent shell only ever splits, never
      // deals a direct hit, so it never reaches the impact seam itself.
      warhead.impactFx = def.impactFx;
      // The warhead inherits the firing weapon's identity so a split shot
      // still honours the hex matchup rule at the hit seam
      // (AH-0MWL88REU009MO5G).
      warhead.weaponId = def.id;
      // A split from an evolved shot keeps both base ids, so the second-half
      // classification survives the split (AH-0MWXJEZET003B2IC).
      if (bullet.baseIds) {
        warhead.baseIds = bullet.baseIds;
      }
      this._pendingSplitWarheads.push(warhead);
    }
    this.spawnSplitBurst(bullet.x, bullet.y, count);
  }

  /**
   * Admits every warhead queued by {@link CombatCoreScene.splitProjectile}
   * into the live player-bullet list. Called at the start of the shared
   * player tick so split warheads take part in the same frame's
   * advance/collision passes (AH-0MV1BIVIJ007KYXU).
   */
  protected flushPendingSplitWarheads(): void {
    if (this._pendingSplitWarheads.length === 0) return;
    this.playerBullets.push(...this._pendingSplitWarheads);
    this._pendingSplitWarheads.length = 0;
  }

  /**
   * Spawns the shared cluster split-burst VFX at the split point. Owned by
   * the shared core so the game and every gym render the identical feedback.
   */
  protected spawnSplitBurst(x: number, y: number, warheads: number): void {
    spawnSplitBurst(this, x, y, CLUSTER_SPLIT_BURST_RADIUS, warheads, {
      registry: this.splitBurstEffects,
    });
  }

  /**
   * Advances and redraws the Gradius Options escort pods
   * (AH-0MV1BIVVK0043TEM). One shared implementation consumes the pure
   * `optionsEscort` geometry so the game and every gym orbit identical pods.
   *
   * When the Options weapon is not active the persistent Graphics (if any) is
   * destroyed and the orbit phase reset, leaving no residual pod on screen.
   * Otherwise the phase advances by `dt` and the pods are redrawn at their
   * current positions.
   *
   * @param dt - Delta time in seconds.
   */
  protected _updateOptionsEscort(dt: number): void {
    const player = this.getPlayer();
    if (!player || !player.hasWeapon('options')) {
      if (this.optionsPodGraphics) {
        this.optionsPodGraphics.destroy();
        this.optionsPodGraphics = null;
      }
      this._optionsOrbitPhase = 0;
      return;
    }
    this._optionsOrbitPhase = advanceOrbitPhase(
      this._optionsOrbitPhase,
      dt * 1000,
    );
    const def = player.getWeaponDef('options');
    const count = def.orbit?.pods ?? 0;
    const radius = def.orbit?.radius ?? OPTIONS_ORBIT_RADIUS;
    const graphics = (this.optionsPodGraphics ??= this.add.graphics());
    graphics.clear();
    // Faint orbit ring so the escort reads as an intentional formation.
    graphics.lineStyle(1, def.bulletColor, 0.2);
    graphics.strokeCircle(player.x, player.y, radius);
    // Neon pods, drawn at the shared helper's deterministic positions.
    graphics.fillStyle(def.bulletColor, 1);
    for (const pod of optionsPodPositions(
      player.x,
      player.y,
      this._optionsOrbitPhase,
      count,
      radius,
    )) {
      graphics.fillCircle(pod.x, pod.y, OPTIONS_POD_RADIUS);
    }
  }

  /**
   * Fires one bullet from every Options pod radially outward along that pod's
   * own orbit direction — each bullet travels along the line from the ship
   * through the pod's current position, so a volley fans into a rotating
   * spike/flower pattern rather than following the ship's heading
   * (AH-0MV1BIVVK0043TEM, AH-0MV5DFBVW002J2XO). Each pod's world position and
   * radial direction come from the shared `optionsEscort` helper; the bullets
   * travel through the ordinary `PlayerBullet` path so they damage enemies
   * exactly like the main gun.
   *
   * @param def - The level-resolved Options definition (carries `orbit`).
   * @param player - The firing player (position + bullet scale).
   */
  protected fireOptionsPods(def: WeaponDefinition, player: Player): void {
    const orbit = def.orbit;
    if (!orbit) return;
    const count = Math.max(0, Math.round(orbit.pods));
    if (count === 0) return;
    const radius = PLAYER_BULLET_RADIUS * (def.levelBulletSize ?? 1);
    const positions = optionsPodPositions(
      player.x,
      player.y,
      this._optionsOrbitPhase,
      count,
      orbit.radius,
    );
    // Each pod fires radially outward: its direction is its current orbit
    // angle (the ship→pod line), not the ship's heading.
    const directions = optionsPodFireDirections(this._optionsOrbitPhase, count);
    for (let i = 0; i < positions.length; i++) {
      const vel = bulletVelocity(directions[i], OPTIONS_POD_BULLET_SPEED);
      const bullet = this.spawnPlayerBullet(
        positions[i].x,
        positions[i].y,
        vel.vx,
        vel.vy,
        def.bulletColor,
        def.bulletLifetime,
        radius,
        0,
        undefined,
        def.bulletShape,
        def.bulletShapeLength,
        def.bulletRim,
        def.bulletThickness,
        def.bulletTrail,
      );
      // Per-weapon impact feedback (the options pod's distinct aqua flash +
      // baked hit cue), resolved by the shared impact seam when the shot
      // connects — identical in the game and every gym (AH-0MV822BDN008IYL6).
      bullet.impactFx = def.impactFx;
      // The pod shot inherits the firing weapon's identity for the hex
      // matchup rule (AH-0MWL88REU009MO5G).
      bullet.weaponId = def.id;
    }
  }

  /** Spawns the player-death particle burst at (x, y). */
  protected _spawnPlayerExplosion(x: number, y: number): void {
    spawnExplosionParticles(this, x, y, SHIP_COLOR, SHIP_SIZE, {
      patterns: resolvePatterns('player'),
      registry: this.playerExplosions,
      kind: 'player',
    });
  }

  /**
   * Collects a drop on overlap: applies the weapon/power-up through the
   * shared registry, clears bullets for Bomb, then starts the absorb VFX
   * and pickup cue. Scene-specific extras run through the collect hooks.
   */
  protected _collectDrop(drop: TDrop): void {
    const registry = this.getEffectsRegistry();
    const player = this.getPlayer();
    if (drop.weaponDropId) {
      if (drop.weaponDropId === 'reset') {
        // Reset drop no longer clears timed weapons — the onWeaponCollected
        // hook below still fires the pickup audio cue.
      } else {
        registry.applyWeapon(drop.weaponDropId as WeaponId);
        player?.equipWeapon(drop.weaponDropId as WeaponId);
      }
      this.onWeaponCollected(drop);
    } else {
      const effect = drop.powerUp.tryCollect();
      if (!effect) return;
      // Bomb's ranged clear/pulse is driven from the registry by the shared
      // per-frame bomb step ({@link CombatCoreScene._updateP4Bomb}) — a
      // field pickup queues one pulse, a hold-full reward a permanent one
      // (AH-0MUVM9RAO004Y3LB).
      registry.applyCollect(drop.dropId as PowerUpId);
      this.onPowerUpCollected(drop);
      // Extra Life restores a life through the shared drop path; notify the
      // shared music driver after the scene hook has synced run state
      // (AH-0MVMH3H0D0083NQT AC2/AC5).
      if (drop.dropId === 'extra_life') {
        this.notifyPlayerLivesForMusic(registry.lives());
      }
    }
    // Collection confirmed — mark the drop so the overlap gate can never
    // re-collect it while the absorb animation plays.
    drop.absorbing = true;
    this._startCollectAnimation(drop);
    this._playPickupCue(drop);
  }

  // ── Shared drop layer (gap 4) ─────────────────────────────────────

  /**
   * Builds the default weighted-random drop spawner over the combined pool
   * (Shield–Magnet + weapon drops) from the game-rules weights — the single shared
   * spawner construction consumed by `PlayScene` and every gym.
   */
  protected _buildDefaultDropSpawner(
    powerUpWeights: PowerUpWeights,
    weaponWeights: WeaponWeights,
    rng: () => number,
  ): PowerUpSpawner<DropId> {
    return buildDefaultDropSpawner(powerUpWeights, weaponWeights, rng);
  }

  /**
   * Draws the next drop through the shared six-slot gate (parent
   * AH-0MVLIJT3M005HPHF): the one eligible-filtered draw path `PlayScene` and
   * every gym consume, so the cap is observable everywhere (gym↔game parity,
   * AH-0MUGZDTFX004RBD1). Works for the weighted default spawner and the
   * deterministic round-robin gym sources alike.
   */
  protected _drawNextDrop<T extends string>(
    spawner: SlotGatedDropSpawner<T>,
    state: PowerUpSlotState,
    adaptive?: AdaptiveExtraLifeWeight,
    ringEligibleIds?: ReadonlySet<DropId>,
  ): T {
    return drawNextDrop(spawner, state, adaptive, ringEligibleIds);
  }

  /**
   * Resolves the live run's slot occupancy from the shared permanent-grant
   * stores (`PowerUpLevelStore.getLevels()` + `Player.getWeaponLevels()`),
   * via the shared pure module, at the run's resolved equipment cap
   * (`runEquipmentCap` — AH-0MY7ZD3S5007H4HE). Null player (pre-spawn) ⇒
   * empty run.
   */
  protected _resolveDropSlotState(): PowerUpSlotState {
    return resolvePlayerSlotState(this.getPlayer(), this.runEquipmentCap);
  }

  /**
   * Advances every drop's grow → hold → shrink → despawn lifecycle by `dt`
   * (shared implementation), destroying despawned Graphics. `onDespawn`
   * lets a scene play a despawn cue. Returns the kept drops.
   *
   * The **blocked stick-then-throw** step runs here first (parent
   * AH-0MW0UAQ23005AC9L): a drop refused by the six-slot gate sticks to the
   * ship for the 1.5 s blocked window and is then thrown away, and a thrown
   * drop is retired at the screen edge. The stick is **explicit** here, never
   * a Magnet side effect (producer Q2a): this step consults no Magnet stacks,
   * so a blocked drop sticks and is thrown identically without the power-up.
   * The thrown drop is **cosmetic** — it applies no effect and is no longer
   * collectable; a slot freeing inside the window is collected normally by
   * the collection seam and the throw is cancelled there (producer Q3a).
   * Hanging the step on this shared
   * template method — not on any scene — is what gives `PlayScene` and every
   * drop-spawning gym the behaviour with no per-scene code (gym↔game parity,
   * AH-0MUGZDTFX004RBD1). The seeded `sceneRng` picks the throw direction, so a
   * seeded run reproduces it.
   */
  protected _advanceDropLifecycles(
    drops: TDrop[],
    dt: number,
    onDespawn?: (drop: TDrop) => void,
  ): TDrop[] {
    const player = this.getPlayer();
    const kept = stepBlockedDiscards(drops, player, dt, this.sceneRng);
    return advanceDropLifecycles(kept, dt, onDespawn);
  }

  /**
   * Collects every collectible drop whose hull-touches-bubble radius
   * overlaps the player (shared gate: ≥ 3 % scale + `dropCollectRadius`),
   * applying each through {@link CombatCoreScene._collectDrop}. Returns the
   * survivors.
   */
  protected _collectOverlappingDrops(drops: TDrop[]): TDrop[] {
    return collectOverlappingDrops(
      drops,
      this.getPlayer(),
      (drop) => this._collectDrop(drop),
      undefined,
      {
        canCollect: (drop) => this._canCollectDrop(drop),
        onBlocked: (drop) => this._onDropCollectionBlocked(drop),
      },
    );
  }

  /**
   * Six-slot collection gate (parent AH-0MVLIJT3M005HPHF AC8): a drop may be
   * collected unless the shared pool is full and its kind is neither held
   * (permanently or temporarily), available-when-full, nor a slot-exempt
   * utility. The rule comes from the single shared helper, so the game and
   * every gym refuse exactly the same drops (gym↔game parity,
   * AH-0MUGZDTFX004RBD1).
   */
  protected _canCollectDrop(drop: TDrop): boolean {
    return isWithinSlotPool(drop.dropId, this._resolveDropSlotState());
  }

  /**
   * Blocked-pickup feedback (parent AC8): plays the distinct not-collectable
   * cue **once per drop** while it stays on the field. A drop can overlap the
   * ship for many frames, so the cue is latched on the drop itself rather than
   * re-fired every frame.
   */
  protected _onDropCollectionBlocked(drop: TDrop): void {
    if (drop.blockedCuePlayed) return;
    drop.blockedCuePlayed = true;
    playPowerUpBlockedSound();
  }

  /**
   * Applies the Magnet magnet pull (shared range/speed) to every collectible
   * drop within range, using the scene's effective magnet stacks
   * (permanent stacking or timed field-pickup). The hybrid accessor
   * consumes the effective count so both paths drive the same radius curve.
   * A thrown-away blocked drop is exempt (the shared helper filters it), so the
   * throw is never curbed back toward the ship (parent AH-0MW0UAQ23005AC9L).
   */
  protected _applyDropMagnet(drops: TDrop[], dt: number): void {
    applyDropMagnet(
      drops,
      this.getPlayer(),
      this.getEffectsRegistry().magnetEffectStacks(),
      dt,
    );
  }

  /**
   * Applies the Mineral Scoop pull (shared range/speed) to every live
   * mineral within range, using the scene's effective scoop stacks. The
   * mineral-field analogue of {@link _applyDropMagnet}; scenes with a mineral
   * field call it immediately before their shared `collectMinerals` pass so
   * attraction and collection run in the same order everywhere.
   */
  protected _applyMineralScoop(minerals: MovableMineral[], dt: number): void {
    const player = this.getPlayer();
    if (!player) return;
    applyMineralScoop(
      minerals,
      player,
      this.getEffectsRegistry().scoopEffectStacks(),
      dt,
    );
  }

  /**
   * The complete shared per-frame drop sequence: apply the Magnet magnet,
   * advance the lifecycle (with the blocked stick-then-throw step), collect
   * overlaps, then advance the absorb animations. Scenes that interleave a
   * spawn source call the individual shared steps instead.
   */
  protected _updateDropLayer(
    drops: TDrop[],
    dt: number,
    options?: { onDespawn?: (drop: TDrop) => void },
  ): TDrop[] {
    this._applyDropMagnet(drops, dt);
    const kept = this._advanceDropLifecycles(drops, dt, options?.onDespawn);
    const remaining = this._collectOverlappingDrops(kept);
    this._updateCollectAnimations(dt);
    return remaining;
  }

  /**
   * Starts the absorb animation for a collected drop, using the ship's
   * current world position as the attractor.
   */
  protected _startCollectAnimation(drop: TDrop): void {
    const player = this.getPlayer();
    const shipX = player?.x ?? drop.x;
    const shipY = player?.y ?? drop.y;
    this.collectAnimations.push(
      spawnCollectAnimation(drop.graphics, drop.x, drop.y, shipX, shipY),
    );
  }

  /** Advances every in-flight absorb animation and prunes completed ones. */
  protected _updateCollectAnimations(dt: number): void {
    if (this.collectAnimations.length === 0) return;
    const player = this.getPlayer();
    const kept: CollectAnimationHandle[] = [];
    for (const handle of this.collectAnimations) {
      if (player) handle.setAttractor(player.x, player.y);
      handle.update(dt);
      if (!handle.isComplete()) kept.push(handle);
    }
    this.collectAnimations = kept;
  }

  /** Clears all on-screen enemy bullets (Bomb bomb — no enemy damage). */
  protected _clearEnemyBullets(): void {
    for (const bullet of this.getEnemyBullets()) {
      bullet.graphics.destroy();
    }
    this.setEnemyBullets([]);
  }

  /**
   * Clears every enemy bullet whose centre lies within `range` px of the
   * point `(x, y)`, keeping the rest — the shared Bomb ranged clear
   * (AH-0MUVM9RAO004Y3LB, AC4). Bullets only: enemy entities are never
   * touched, so the bomb deals no damage (AC3).
   *
   * Position is read from each bullet's `graphics` object (the shared
   * bullet lifecycle keeps it authoritative) so the same implementation
   * serves the game and every gym.
   *
   * @param x - Blast centre x (px).
   * @param y - Blast centre y (px).
   * @param range - Blast radius (px, inclusive).
   */
  protected _clearEnemyBulletsInRange(x: number, y: number, range: number): void {
    const survivors: TBullet[] = [];
    for (const bullet of this.getEnemyBullets()) {
      if (Math.hypot(bullet.graphics.x - x, bullet.graphics.y - y) <= range) {
        bullet.graphics.destroy();
      } else {
        survivors.push(bullet);
      }
    }
    this.setEnemyBullets(survivors);
  }

  /**
   * Shared tractor-beam step (Galaga capturer, AH-0MV01EFII008298D).
   *
   * Walks the scene's enemy entities for live, active beams, applies the
   * **bounded** pull of the strongest overlapping beam to the player through
   * {@link Player.applyExternalDrag}, and — after a continuous hold of
   * {@link DEFAULT_CAPTURE_HOLD_MS} — triggers the temporary, non-fatal capture
   * effect (fire suppressed for {@link DEFAULT_CAPTURE_DISABLE_MS}) and tells
   * the capturing entity to withdraw.
   *
   * Defined once here and driven from {@link CombatCoreScene._tickPlayer}, so
   * the game and every player-bearing gym run the same capture implementation
   * (gym↔game parity). Leaving the beam resets the hold; a scene with no
   * player, or no beams, is a no-op.
   *
   * @param dt - Frame delta in seconds.
   */
  protected _updateCaptureBeams(dt: number): void {
    const player = this.getPlayer();
    if (!player) return;
    const dtMs = dt * 1000;

    if (this._captureDisabledMs > 0) {
      this._captureDisabledMs = Math.max(0, this._captureDisabledMs - dtMs);
    }

    let insideBeam = false;
    let pullVx = 0;
    let pullVy = 0;
    let maxPull = 0;
    let captor: CombatEnemyEntity | null = null;
    for (const entity of this.getEnemyEntities()) {
      const beam = entity.getCaptureBeam?.();
      if (!beam || !beam.active) continue;
      const pull = computeCapturePull(beam, player.x, player.y);
      const magnitude = Math.hypot(pull.vx, pull.vy);
      if (magnitude === 0) continue;
      insideBeam = true;
      // The strongest single beam wins, so multiple overlapping beams can
      // never exceed a single beam's bounded pull.
      if (magnitude > maxPull) {
        maxPull = magnitude;
        pullVx = pull.vx;
        pullVy = pull.vy;
        captor = entity;
      }
    }

    if (!insideBeam) {
      this._captureHoldMs = 0;
      return;
    }

    player.applyExternalDrag(pullVx, pullVy, dt);
    this._captureHoldMs += dtMs;
    if (isCaptureComplete(this._captureHoldMs, DEFAULT_CAPTURE_HOLD_MS)) {
      this._captureHoldMs = 0;
      this._captureDisabledMs = DEFAULT_CAPTURE_DISABLE_MS;
      captor?.notifyPlayerCaptured?.();
    }
  }

  /**
   * Whether the player is currently serving the temporary, non-fatal capture
   * penalty (auto-fire suppressed). Observable so tests and HUDs can verify
   * the capture effect without inferring it from fire timing.
   */
  isCaptureDisabled(): boolean {
    return this._captureDisabledMs > 0;
  }

  /**
   * Advances the shared Bomb bomb pulse and, when the registry reports a pulse
   * is due, clears enemy bullets within the resolved range around the player
   * and spawns the expanding-ring VFX (AH-0MUVM9RAO004Y3LB).
   *
   * Called from {@link CombatCoreScene._tickPlayer} so the game and every
   * gym drive the pulse from exactly one implementation; a scene with no
   * player is a no-op.
   *
   * @param dt - Frame delta in seconds.
   */
  protected _updateP4Bomb(dt: number): void {
    const registry = this.getEffectsRegistry();
    if (!registry.updateBomb(dt)) return;
    const player = this.getPlayer();
    if (!player) return;
    const range = registry.bombPulseRange();
    this._clearEnemyBulletsInRange(player.x, player.y, range);
    this._spawnBombPulse(player.x, player.y, range);
  }

  /**
   * Spawns the Bomb expanding-ring pulse VFX at the cleared radius. Reuses the
   * shared `spawnNovaRing` helper (tracked in {@link bombPulseEffects}) so
   * the game and every gym show the same feedback.
   */
  protected _spawnBombPulse(x: number, y: number, range: number): void {
    spawnNovaRing(this, x, y, range, {
      registry: this.bombPulseEffects,
      color: BOMB_PULSE_COLOR,
    });
  }

  /**
   * Advances the shared Smart Bomb screen pulse and, when the registry
   * reports a pulse is due, resolves the level-resolved {@link AoEDescriptor}
   * through {@link onSmartBombPulse}
   * (AH-0MV1BIWP9003EHRQ).
   *
   * Called from {@link CombatCoreScene._tickPlayer} so the game and every gym
   * drive the pulse from exactly one implementation; a scene with no player
   * is a no-op.
   *
   * @param dt - Frame delta in seconds.
   */
  protected _updateSmartBomb(dt: number): void {
    const registry = this.getEffectsRegistry();
    if (!registry.updateSmartBomb(dt)) return;
    const player = this.getPlayer();
    if (!player) return;
    this.onSmartBombPulse(registry.smartBombPulseAoe(), player.x, player.y);
  }

  /**
   * Advances the shared Orbital Strike state and, when a bolt is due,
   * resolves it through {@link onOrbitalStrike}. Mirrors
   * {@link _updateSmartBomb} so the strike runs in the game and every gym
   * from one implementation (AH-0MVH80ZJ7009W18Z).
   *
   * The registry latches a decided bolt until it is acknowledged, so the
   * bolt is only consumed when {@link onOrbitalStrike} reports that it
   * actually landed. A frame with no live player or no live enemy leaves the
   * bolt latched and it is retried on the next frame — a pickup is never
   * silently wasted (AH-0MVS2T2DJ0069C0Y).
   *
   * @param dt - Frame delta in seconds.
   */
  protected _updateOrbitalStrike(dt: number): void {
    const registry = this.getEffectsRegistry();
    if (!registry.updateStrike(dt)) return;
    if (!this.onOrbitalStrike(registry.strikeDamage())) return;
    registry.resolveStrike();
  }

  /**
   * Resolves one Orbital Strike bolt for `damage` hits, reporting whether it
   * actually landed. Default `false` (nothing resolved, so the bolt stays
   * latched for the next frame); the concrete combat scene overrides it to
   * pick the nearest enemy and apply the damage + VFX.
   *
   * @param _damage - Level-resolved strike damage (whole hits).
   * @returns True when the bolt was applied (and may be consumed); false when
   *   there was no live player or no live enemy to resolve it against.
   */
  protected onOrbitalStrike(_damage: number): boolean {
    return false;
  }

  /**
   * Advances the shared Mining Laser cadence and, when a shot is due, resolves
   * it through {@link onMiningLaserFire} against the nearest live asteroid
   * (AH-0MW9QMP2P0032BWW, parent **Mining laser** AH-0MW81181P007BDRU).
   *
   * Mirrors {@link _updateOrbitalStrike}: the registry owns the cadence and
   * reports whether a shot is due; this shared step owns the target rule
   * ({@link selectMiningLaserTarget} over {@link getEnemyEntities}, measured
   * on the canonical wrapped playfield); the concrete scene applies the damage
   * and beam behind {@link onMiningLaserFire}. Living once here means the game
   * and every gym inherit the same targeting and cadence (AGENTS.md §
   * Gym↔game parity).
   *
   * The cadence is beaten on **this scene's shared beat clock**: the registry
   * is handed the clock's `now()`, `anchorMs` and live `bpm`, so a shot can
   * only land on an onset of the resolved rung's sixteenth-note lattice — the
   * same lattice every weapon plays, at the same phase, in the game and in
   * every gym (AH-0MXHFLAWN00146NF).
   *
   * A shot is resolved **only** when a live asteroid exists: with no eligible
   * rock in the field the step returns without calling the hook, so there is
   * no empty-space or forward-fallback fire. The registry never banks a shot,
   * so a due onset with no asteroid is simply skipped and the next shot waits
   * for the rung's next onset (parent AC).
   *
   * The selection is asteroid-only ({@link selectMiningLaserTarget}), so a
   * nearer scout, harvester, boss or other non-asteroid body is never
   * selected — the deliberate inverse of the Orbital Strike's asteroid-skip
   * rule (parent AC).
   */
  protected _updateMiningLaser(): void {
    const registry = this.getEffectsRegistry();
    // The scene's single shared beat clock is the laser's cadence source, so
    // the shot lands on the same lattice and phase as every weapon shot.
    if (
      !registry.updateMiningLaser(
        this.beatClock.now(),
        this.beatClock.anchorMs,
        this.beatClock.bpm,
      )
    ) {
      return;
    }
    const player = this.getPlayer();
    if (!player) return;
    const target = selectMiningLaserTarget(
      player,
      this.getEnemyEntities(),
      PLAYFIELD_WORLD,
    );
    if (!target) return;
    this.onMiningLaserFire(target);
  }

  /**
   * Resolves one Mining Laser shot at `target` — the nearest live asteroid the
   * shared {@link _updateMiningLaser} step selected from
   * {@link selectMiningLaserTarget} over {@link getEnemyEntities}.
   *
   * Default no-op, so a scene that owns no asteroid seam (or simply does not
   * override the hook) stays silent. The concrete combat scene overrides it to
   * apply the level-resolved damage through the shared kill seam
   * (`damageEnemyViaAoe`) and spawn the beam VFX/cue, so score/drop/wave
   * accounting runs exactly once per shot.
   *
   * @param _target - The live asteroid the shot landed on.
   */
  protected onMiningLaserFire(_target: TEnemy): void {}

  /**
   * Resolves one Smart Bomb pulse at (x, y) through the shared area-effect
   * seam. Default no-op (the effect application lives in
   * {@link CombatScene}, which owns the enemy-damage seam); the concrete
   * combat scene overrides it to apply the descriptor and spawn the pulse
   * VFX. Keeping the detection in this shared step and the application behind
   * one hook means gyms cannot fork the screen-pulse behaviour
   * (AH-0MV1BIWP9003EHRQ).
   *
   * @param _aoe - The level-resolved pulse descriptor.
   * @param _x - Pulse origin x (the ship).
   * @param _y - Pulse origin y (the ship).
   */
  protected onSmartBombPulse(
    _aoe: AoEDescriptor,
    _x: number,
    _y: number,
  ): void {}

  // ── Run lifecycle (restart / teardown parity, gap 10) ─────────────

  /**
   * The shared background layer for the current run, or `null` before
   * {@link CombatCoreScene._createBackground} runs and after teardown
   * (parent AH-0MVIB7PD50029ZY1, slice AH-0MVSEB7SA004B26C).
   */
  protected backgroundLayer: BackgroundLayer | null = null;

  /**
   * The campaign level whose shared backdrop this scene renders, or `null`
   * when the scene renders no backdrop at all.
   *
   * A scene states *which* backdrop it shows in exactly one place, and its
   * `create()` calls {@link CombatCoreScene._createSceneBackground} to act on
   * it. `PlayScene` returns its starting campaign level and then follows the
   * live run level through {@link CombatCoreScene._setBackgroundLevel}; the
   * gyms inherit the gym family's single decision from
   * `src/scenes/gym/core/gymBackground.ts` (fixed representative level, no
   * warp) — so a gym cannot fork the backdrop without overriding this hook.
   *
   * Default: no backdrop (`null`).
   */
  protected backgroundLevel(): number | null {
    return null;
  }

  /**
   * Creates the shared background layer at {@link
   * CombatCoreScene.backgroundLevel}, when the scene has one.
   *
   * The one creation seam every backdrop-rendering scene calls from
   * `create()`: it delegates to {@link CombatCoreScene._createBackground}, so
   * the game and every gym render through the *same* `createBackgroundLayer`
   * implementation (AGENTS.md gym↔game parity rule). A no-op when
   * {@link CombatCoreScene.backgroundLevel} returns `null`.
   */
  protected _createSceneBackground(): void {
    const level = this.backgroundLevel();
    if (level === null) return;
    this._createBackground(level);
  }

  /**
   * Creates the shared background layer for this scene.
   *
   * The whole lifecycle (full-canvas photo, readability dim overlay, solid
   * fallback when the texture is absent) lives in
   * {@link createBackgroundLayer}; scenes call this from `create()` and must
   * not draw their own backdrop (AGENTS.md gym↔game parity rule). Teardown is
   * automatic through {@link CombatCoreScene.teardownRunState}, and a
   * re-create destroys any layer left by a previous run.
   *
   * A missing texture is not an error: the layer shows
   * `GAME_BACKGROUND_COLOR`, asks the shared `loadBackgroundTextures` loader
   * for the level's bundled JPEG (non-blocking, so `create()` never waits on
   * the decode), and upgrades to the photo once it arrives. Every scene that
   * calls this hook — `PlayScene` and the gyms — therefore uses the same load
   * path.
   *
   * @param level - 1-based campaign level to show (defaults to level 1).
   */
  protected _createBackground(level = 1): void {
    this.backgroundLayer?.destroy();
    this.backgroundLayer = createBackgroundLayer(this, level);
  }

  /**
   * Shows `level`'s background through the shared layer.
   *
   * Idempotent for an unchanged level (no display-object churn), so a
   * level-change or per-frame refresh can call it freely. A level whose
   * texture has not decoded yet shows the solid fallback and requests the
   * photo through the shared loader (see
   * {@link CombatCoreScene._createBackground}). A no-op when no layer exists
   * or after teardown.
   *
   * @param level - 1-based campaign level (`1..LEVELS.length`).
   */
  protected _setBackgroundLevel(level: number): void {
    this.backgroundLayer?.setLevel(level);
  }

  /**
   * Resets the shared per-run state so a stop/restart of the *same*
   * scene instance starts from a clean slate — the gym/game counterpart
   * of `PlayScene._resetRunState()` (AH-0MUII3FYN0072QRT, gap 10).
   *
   * The active effects registry is reset through the polymorphic
   * {@link CombatCoreScene.getEffectsRegistry} accessor, so whichever
   * registry a scene owns (its own field or the shared default) is
   * cleared by this single implementation — no scene re-implements it.
   *
   * Scenes that own additional per-run state override this and call
   * `super.resetRunState()` first. Called at the top of `create()`.
   *
   * Drop-side state: every scene that owns drops empties its drop list in its
   * own override (e.g. `PlayScene.drops = []`), and the blocked stick-then-throw
   * state lives on those drop objects (parent AH-0MW0UAQ23005AC9L) — so a
   * restarted run never inherits a half-stuck or half-thrown drop.
   */
  protected resetRunState(): void {
    // Reset the shared combat-music driver so a restarted run starts clean
    // (AH-0MVMH3B84007LT7Q AC4); a fresh wave start creates/adopts the player.
    this._disposeCombatMusic();
    // Start a fresh live battle-signal run (AH-0MY90LR3S002N3FK).
    this.combatIntensityMonitor.startRun();
    this.lastPublishedIntensity = null;
    // A restarted run has no wave yet: the shared default `waveProgress`
    // derivation reports nothing until the next wave start stamps it
    // (AH-0MY90LTJU0041AMM AC2).
    this.combatMusicWaveStartMs = null;
    // Tear down any in-flight teleport sequence so a restarted run begins at
    // exactly 1× world speed with no leaked tunnel (parent
    // AH-0MWW50H0B002U6XU, slice AH-0MWWDJ6HO006UUVE).
    this._teardownTeleportSequence();
    // Re-anchor the shared beat clock at t=0 for the new run
    // (AH-0MUY08V6W001SJJN): the scene instance is reused across restarts,
    // so without this a restarted run inherits the previous run's beat
    // phase and is not reproducible from its seed.
    this.beatClock.reset();
    // Route the non-weapon destruction booms onto this shared beat grid
    // (AH-0MV01HNLU008S5E3): the audio seam schedules them to the next 16th
    // note of this clock, identically in the game and every gym. A reset
    // also opens a fresh accent window for the new run.
    setExplosionBeatClock(this.beatClock);
    // Phase-lock the thruster hum to the same clock's cannon cadence
    // (AH-0MV01G4NL009JK92): game and gyms pulse identically, and the reset
    // re-anchors the hum's beat to the new run start.
    setThrusterBeatClock(this.beatClock);
    // A run starts with no near misses and no stale per-object credit
    // (AH-0MX5BJWVE008B7W1).
    this.grazeTracker.reset();
    // Bind the registry to this scene's live player store, then reset both
    // the timing state and the level store together (AC6). The dynamic
    // resolver means a player created later in `create()` is picked up with
    // no further wiring — the single shared injection point.
    const registry = this.getEffectsRegistry();
    this._bindPowerUpLevelStore(registry);
    registry.reset();
    this.playerBullets = [];
    this.playerExplosions = [];
    this.playerDeathEffects = [];
    this.phaseShiftJuice?.destroy();
    this.phaseShiftJuice = null;
    this.phaseShiftEffects = [];
    // In-flight absorb animations are owned by the animation registry
    // (their drops are no longer in the scene's drop list), so their
    // only teardown path is here.
    for (const anim of this.collectAnimations) anim.destroy();
    this.collectAnimations = [];
    // In-flight Bomb pulse rings are likewise owned by their registry.
    for (const effect of this.bombPulseEffects) effect.destroy();
    this.bombPulseEffects = [];
    // In-flight per-weapon muzzle flashes are cleared so a restarted run
    // starts clean (AH-0MV8228YW0050IXS).
    this.fireFxEffects = [];
    // In-flight cluster split bursts and any un-flushed split warheads are
    // cleared so a restarted run starts clean (AH-0MV1BIVIJ007KYXU).
    for (const effect of this.splitBurstEffects) effect.destroy();
    this.splitBurstEffects = [];
    for (const warhead of this._pendingSplitWarheads) warhead.destroy();
    this._pendingSplitWarheads.length = 0;
    // Clear the Options escort pods and orbit phase so a restarted run starts
    // clean (AH-0MV1BIVVK0043TEM).
    this.optionsPodGraphics?.destroy();
    this.optionsPodGraphics = null;
    this._optionsOrbitPhase = 0;
    // Clear any in-flight capture hold/penalty so a restarted run starts
    // clean (Galaga capturer, AH-0MV01EFII008298D).
    this._captureHoldMs = 0;
    this._captureDisabledMs = 0;
    // The mineral-chime streak is run-scoped: a restarted run starts from the
    // base pitch on its first pickup (AH-0MWNMRDY60005Z4K). The scene
    // instance is reused across restarts, so the shared singleton must be
    // reset here as well as on teardown.
    resetMineralChimeStreak();
  }

  /**
   * Destroys and clears the shared per-run display objects on scene
   * `SHUTDOWN` so a stop/restart leaks nothing (AC2). Scenes that own
   * additional object families override this and call
   * `super.teardownRunState()` first (or last, provided the base call is
   * always reached).
   *
   * The Phase Shift treatment is released through its own `destroy()` — not
   * just the overlay-registry sweep below — because it also owns the
   * camera-filter driver: a plain `phaseShiftEffects` sweep cannot reach the
   * WebGL filter controllers, so without this a stop/restart would keep the
   * phase distortion (AH-0MVNTY0700053T9E).
   *
   * Collector drones are torn down here too, so a scene shutdown while one is
   * mid-sortie releases its looping warble and leaves no drone behind
   * (AH-0MVSAJR6W001CE8M). Every game and gym inherits this through the shared
   * core, so the teardown terminal cannot drift.
   */
  protected teardownRunState(): void {
    // Release the scene's combat-music player and gesture listeners so a
    // stopped scene cannot leak music into the next one (AC4).
    this._disposeCombatMusic();
    this.combatIntensityMonitor.startRun();
    this.lastPublishedIntensity = null;
    this.combatMusicWaveStartMs = null;
    // Release any in-flight teleport tunnel so a scene shutdown mid-sequence
    // leaks no container and leaves no lingering slow-motion factor (parent
    // AH-0MWW50H0B002U6XU, slice AH-0MWWDJ6HO006UUVE).
    this._teardownTeleportSequence();
    for (const drone of this.drones) drone.destroy();
    this.drones = [];
    stopMysteryUfoWarbleSound();
    for (const bullet of this.playerBullets) bullet.destroy();
    this.playerBullets = [];
    for (const effect of this.playerExplosions) effect.destroy();
    this.playerExplosions = [];
    for (const effect of this.playerDeathEffects) effect.destroy();
    this.playerDeathEffects = [];
    this.phaseShiftJuice?.destroy();
    this.phaseShiftJuice = null;
    for (const effect of this.phaseShiftEffects) effect.destroy();
    this.phaseShiftEffects = [];
    for (const anim of this.collectAnimations) anim.destroy();
    this.collectAnimations = [];
    for (const effect of this.bombPulseEffects) effect.destroy();
    this.bombPulseEffects = [];
    for (const effect of this.fireFxEffects) effect.destroy();
    this.fireFxEffects = [];
    for (const effect of this.splitBurstEffects) effect.destroy();
    this.splitBurstEffects = [];
    for (const warhead of this._pendingSplitWarheads) warhead.destroy();
    this._pendingSplitWarheads.length = 0;
    this.optionsPodGraphics?.destroy();
    this.optionsPodGraphics = null;
    // Destroy the shared background layer so no display object survives into
    // the next run (parent AH-0MVIB7PD50029ZY1, slice AH-0MVSEB7SA004B26C).
    // Doing it here means every subclass gets the teardown for free.
    this.backgroundLayer?.destroy();
    this.backgroundLayer = null;
    // Release every collected effect so a restarted scene starts clean
    // even when teardown (not a fresh `create()`) is the observed path.
    this.getEffectsRegistry().reset();
    // A scene shutdown returns the shared mineral-chime streak to base, so a
    // restarted run never inherits the previous run's pitch
    // (AH-0MWNMRDY60005Z4K).
    resetMineralChimeStreak();
    // Detach the beat-synced explosion schedule so a stopped scene cannot
    // leak its clock into the next one (AH-0MV01HNLU008S5E3).
    setExplosionBeatClock(null);
    // Detach the thruster-hum beat pulse the same way (AH-0MV01G4NL009JK92).
    setThrusterBeatClock(null);
  }
}
