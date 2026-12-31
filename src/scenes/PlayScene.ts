/**
 * Playable game scene (GDD §3 — Level structure, §4 — Boss).
 *
 * Owns the playable run: the `WaveManager` drives Level 1–10 progression
 * and the boss trigger; this scene spawns the wave's enemies in their
 * formations, integrates the player ship (auto-fire, weapons, effects),
 * resolves collisions, applies power-up collection, and advances levels
 * automatically when a wave/level is cleared. At run start it injects the
 * campaign into the `WaveManager` — the scripted `LEVELS` by default, or a
 * data-driven sequenced campaign when the opt-in `sequencedWavesEnabled`
 * rule is enabled (AH-0MUH6LEYY0054E63; see `resolveCampaignLevels`).
 *
 * **Shared combat core:** extends {@link CombatScene}
 * (`src/scenes/core/CombatScene.ts`), which owns collision resolution,
 * player hits, auto-fire, drop collection, teleports, player explosions
 * and bullet clearing. This scene supplies the game's hooks (boss
 * multi-hit, asteroid split, mineral absorption, wave accounting,
 * lives/game-over). The gym formation base runs the same shared path, so
 * the game and gyms cannot diverge.
 *
 * **Shared power-up drop layer:** the drop lifecycle, collection gate, Magnet
 * magnet and per-type pickup cues are inherited from the shared drop layer
 * (`src/scenes/core/dropLayer.ts`); the Bomb ranged bomb pulse is driven by
 * the shared `CombatCoreScene._updateP4Bomb` path. This scene supplies only
 * the kill-chance spawn *source* (AH-0MUII3CXX0023H24, gap 4).
 *
 * Flow: `MenuScene → PlayScene → GameOverScene → MenuScene`. A **hangar-war
 * deployment** (AH-0MVUXCBBK004EJIP) ends on `HexMapScene` instead: the run's
 * between-sortie frontier tick is resolved and its record is carried to the
 * map (attack arrows and attack panel), so the player sees the numbers behind
 * every hold and fall on the map. The arcade run is unchanged.
 *
 * **Hangar-war deployments (AH-0MVUXC2DD003HN0I).** `init()` also accepts a
 * `hangarWar` launch payload from the hangar screen. A deployment runs this
 * **same** scene and shared core — only the loadout (hull lives/speed and
 * starting weapons) and the hex-aggression-selected start level are inputs —
 * so there is no divergent copy of the run. The two modes never share session
 * state: a deployment writes no arcade checkpoint and clears none, while Play
 * Game and Continue keep their existing untouched behaviour.
 *
 * Determinism: `update()` delegates to the public `tick(dt)` step, which
 * tests call directly to drive collisions and transitions without real
 * frame timing (mirrors `GymFormationScene.tick`).
 */

import Phaser from 'phaser';

import {
  GAME_HEIGHT,
  GAME_WIDTH,
  LEVEL_TRANSITION_SECONDS,
  PLAYER_BULLET_RADIUS,
  PLAYER_HIT_SCALE_PEAK,
  PLAYER_HIT_SCALE_PULSE_DURATION,
  POWER_UP_DROP_MIN_SEPARATION,
  POWER_UP_DROP_SIZE,
  POWER_UP_SLOT_CAP,
  SHIP_SIZE,
} from '../core/constants';
import { GameState, MAX_LEVEL, MAX_LIVES } from '../core/GameState';
import type { PerformanceCounts } from '../core/perfProbe';
import {
  extraLifeDropChance,
  POWER_UP_DROP_CHANCE,
  powerUpDropChance,
  scaleCampaignLevelCounts,
} from '../core/levelScaling';
import { extraLifeAdaptiveMultiplier } from '../core/livesScaling';
import { createSeededRng, normaliseSeed, randomSeed } from '../core/rng';
import {
  DEFAULT_RULES,
  loadRules,
  type GameRules,
} from '../core/rules';
import { buildHoldFullFireSchedule } from '../scenes/core/holdFullFire';
import type { BlockedDiscardState } from './core/blockedDropDiscard';
import type { MineralChoiceScene } from './MineralChoiceScene';
import {
  applySceneSetup,
  resolveSceneSetupState,
  type SceneSetupState,
} from './core/sceneSetup';
import {
  playDestructionSound,
  playEvolutionExpiryCue,
  playEvolutionFusionCue,
  playSpawnSound,
  playVictoryFanfareSound,
  playWeaponFireSound,
} from '../audio/effects';
import type { MusicPlayer } from '../audio/music/musicPlayer';
import { Player } from '../entities/Player';
import { createBullet } from '../entities/bulletUtils';
import { PlayerBullet } from '../entities/PlayerBullet';
import { pushAimTargets, pushSeekTargets } from './core/enemyTargeting';
import {
  applyPostMotionWrapAll,
  PLAYFIELD_WORLD,
  type WrapAwareBody,
} from './core/enemyWrap';
import { createEnemyFromConfig, type EliteSpawnModifiers, type EnemyEntity } from '../entities/enemyFactory';
import {
  FormationReanchorController,
  type FormationReanchorCandidate,
} from './core/formationReanchor';
import {
  advanceMovementPath,
  isFreeMovementPathRun,
  resolveMovementPathBase,
} from './core/movementPaths';
import {
  resolveSpawnTransitTarget,
  type SpawnTransitEntity,
  type SpawnTransitInput,
  type SpawnTransitPoint,
} from './core/spawnTransit';
import {
  advanceMarch,
  computeMarchBounds,
  createMarchState,
  DEFAULT_MARCH_DROP,
  DEFAULT_MARCH_STEP,
  type MarchOptions,
  type MarchState,
} from './core/marchFormation';
import { collectEnemyFire } from '../entities/enemyFire';
import { Asteroid } from '../entities/Asteroid';
import type { AsteroidSizeTier } from '../entities/Asteroid';
import { Mineral } from '../entities/Mineral';
import {
  WORMHOLE_OPEN_DURATION,
  WormholeController,
  anchorSpawnsToPortal,
  formationCentre,
  formationExtents,
  placeWavePortal,
  startSpawnAnimation,
  updateSpawnAnimation,
  updateSpawnEmergence,
  type PortalPoint,
  type SpawnAnimatable,
} from '../vfx/wormholeSpawn';
import { spawnPlayerDeathJuice } from '../vfx/playerDeathJuice';
import {
  createBackgroundWarp,
  type BackgroundWarp,
} from '../vfx/backgroundWarp';
import { getExplosionVfxCounts } from '../vfx/explosionParticles';
import {
  spawnVictoryJuice,
} from '../vfx/endOfRunJuice';
import { EffectsRegistry } from '../powerups/effects';
import {
  randomChoiceStrategy,
  toChoiceOption,
  type ChoiceOption,
  type ChoiceStrategy,
} from '../powerups/choice';
import { buildOwnedLoadout } from '../powerups/ownedLoadout';
import {
  MINI_BOSS_WHEEL_SLOT_COUNT,
  applyWheelOutcome,
  buildWheelWedges,
  drawWheelOutcome,
  orderedOwnedKinds,
  type MiniBossWheelOutcome,
  type MiniBossWheelWedge,
  type MiniBossWinReward,
} from '../powerups/miniBossWheel';
import {
  MINI_BOSS_WHEEL_SCENE_KEY,
  type MiniBossWheelScene,
} from './MiniBossWheelScene';
import { resolvePlayerSlotState } from '../powerups/slots';
import {
  CHECKPOINT_VERSION,
  loadCheckpoint,
  saveCheckpoint,
  type Checkpoint,
} from '../core/checkpointStore';
import {
  bankSalvage,
  bankWinBonus,
  bankedSalvageFromHangar,
  forfeitUnbankedSalvage,
  runSalvageFromRun,
  type BankedSalvage,
  type RunSalvage,
  type SalvageAmounts,
} from '../core/hangarWar/salvageBanking';
import {
  resolveDeploymentDefeat,
  resolveHexCapture,
  type HexCaptureResult,
} from '../core/hangarWar/captureCycle';
import {
  buildHexBossProfile,
  type HexBossProfile,
} from '../core/hangarWar/hexBoss';
import type { WeaponVerdictLookup } from '../core/hangarWar/hexMatchup';
import type { BossMatchup } from '../core/hangarWar/weaponMatchup';
import {
  frontierClockFor,
  runFrontierTick,
  type FrontierTickResult,
} from '../core/hangarWar/hexDefence';
import type { SortieResultRecord } from '../core/hangarWar/sortieResult';
import type { HangarWarPayload } from '../core/hangarWar/types';
import { HEX_MAP_SCENE_KEY } from './HexMapScene';
import { findRingDefinition } from '../core/hangarWar/hexRing';
import {
  createDefaultPayload,
  loadHangarWarPayload,
  saveHangarWarPayload,
} from '../core/hangarWar/hangarWarStore';
import {
  applyHangarWarDeployment,
  applyHullSpeedToShipConfig,
  deploymentRingIndex,
  readHangarWarDeployment,
  truncateCampaignForDeployment,
  type HangarWarDeployment,
} from './hangarWar/hangarDeployment';
import { availableDropIdsAtRing } from '../core/hangarWar/availability';
import { PowerUp } from '../powerups/PowerUp';
import { getPowerUpById, isWeaponDrop, type DropId, type PowerUpId } from '../powerups/types';
import { drawPowerUpDrop, drawWeaponDrop } from '../powerups/icons';
import { nudgeAwayFromDrops } from '../powerups/placement';
import {
  type CollectAnimationHandle,
} from '../powerups/collectAnimation';
import { type PowerUpSpawner } from '../powerups/spawner';
import { HUD, type EvolutionBadgeState } from '../ui/HUD';
import { combatHudOptions } from './core/hudWiring';
import { type WeaponDefinition, type WeaponId } from '../utils/weapons';
import type {
  EvolvedWeaponId,
  EvolutionTransitionKind,
} from '../utils/weaponEvolutions';
import type { WasdKeysLike } from '../utils/input';
import type { ControlInput } from '../utils/movementModel';
import { createCompetentBotBrain } from '../ai/framework';
import { notifyAimHit } from '../ai/aimHit';
import { buildBotSnapshot } from '../ai/botSnapshot';
import {
  BOT_MINERAL_CHOICE_DELAY_MS,
  BOT_MINI_BOSS_WHEEL_SPIN_DELAY_MS,
  BotInputGovernor,
} from '../ai/botHumanLike';
import {
  coerceTuningValues,
  toCompetentOverrides,
  toHumanOverrides,
} from '../ai/tuningFields';
import {
  getBotTuningConfig,
  getCurrentBotTuningConfig,
} from '../core/botTuningStore';
import { loadEnemyConfig } from '../core/enemyConfig';
import { enemyForceFieldHits } from '../core/enemyForceField';
import {
  ELITE_VOLATILE_BURST_LIFETIME,
  eliteForceFieldHits,
  stepEliteSplitBurst,
  type EliteBurstShot,
  type EliteSplitSpawn,
} from './core/eliteMechanics';
import { playEliteDeathCue, resolveEliteReward } from '../core/eliteReward';
import {
  composeWaveAnnouncement,
  resolveEliteWaveAnnouncement,
  type EliteWaveAnnouncement,
} from '../waves/eliteAnnounce';
import { emitRunEndedSignal } from '../core/runEndedSignal';
import { isRunProgressEnabled, publishRunProgress } from '../core/runProgress';
import type { HitscanTarget } from './core/hitscanBeam';
import {
  createTelemetryRecorder,
  installDevTelemetryBuffer,
  loadDevTelemetryStreamer,
  loadDevTelemetryUploader,
  resolveBuildInfo,
  resolveEffectiveTelemetryConfig,
  type DevTelemetryStreamer,
  type TelemetryBatchObserver,
  type TelemetryRecorder,
} from '../telemetry';
import {
  buildRunTelemetryState,
  RunTelemetry,
  serialiseTelemetryInput,
  type RunTelemetryExtras,
} from './core/runTelemetry';
import {
  clearDevScenarioHandle,
  installDevScenarioHandle,
  isDevScenarioEnabled,
  resolveDevSeed,
  resolveEnabledDevScenario,
  type DevPromoScenario,
  type DevScenario,
} from '../core/devScenario';
import { getPromoLevel } from '../../scripts/promo-scenarios.mjs';
import {
  DEFAULT_BINDINGS,
  keyFor,
  loadSettings,
  loadStoredControlScheme,
  resolveBindings,
  type ActionName,
} from '../core/settingsStore';
import { loadTelemetryConsent } from '../core/telemetryConsentStore';
import { resolvePlayerControlScheme } from '../core/playerScheme';
import { loadShipConfig } from '../core/configStore';
import { resolveKeyCode } from '../utils/keys';
import { WaveManager, type EnemySpawn, type WaveEvent } from '../waves/WaveManager';
import { LEVELS, type LevelDefinition } from '../waves/Formations';
import { buildSequencedLevels } from '../waves/sequencedLevels';
import type { SpawnEvent } from '../waves/AsteroidSpawner';
import {
  AsteroidHazardLayer,
  createAsteroidFromEvent,
} from './core/asteroidHazard';
import {
  planCentipedeWaveSpawn,
  planGhostWaveSpawns,
  planHordeWaveSpawns,
  planLaneTrafficWaveSpawns,
  planStrikeWaveSpawns,
  releaseDueSpawns,
} from './core/dynamicSpawnPlan';
import {
  type SpawnEvent as StrikeSpawnEvent,
} from '../waves/StrikeSpawner';
import { OrbitalStrike } from '../entities/OrbitalStrike';
import {
  computeHarvesterSpawns,
  type HarvesterSpawnEvent,
} from '../waves/HarvesterSpawner';
import {
  type GhostSpawnEvent,
} from '../waves/GhostSpawner';
import {
  CENTIPEDE_DESCENT_SPEED,
  CENTIPEDE_ENEMY_KEY,
  CENTIPEDE_LATERAL_SPEED,
  CENTIPEDE_SEGMENT_SPACING,
  centipedeArena,
  type CentipedeSpawnEvent,
} from '../waves/CentipedeSpawner';
import { Centipede } from '../entities/Centipede';
import { CentipedeChain } from './core/centipedeChain';
import {
  type HordeSpawnEvent,
} from '../waves/HordeSpawner';
import {
  type LaneTrafficSpawnEvent,
} from '../waves/LaneTrafficSpawner';
import { LaneTraffic } from '../entities/LaneTraffic';
import { Boss, BossPhase, BOSS_HIT_POINTS_PER_PHASE } from '../entities/Boss';
import { MiniBoss, type MiniBossConfig } from '../entities/MiniBoss';
import { miniBossConfigForLevel, miniBossDesignForLevel, hexMiniBossConfigForLevel } from '../waves/miniBossDesigns';
import {
  playerPowerScore,
  scaledEncounterHp,
} from '../core/difficultyScaling';
import { planMinionSpawns } from '../waves/BossMinions';
import {
  CombatScene,
} from './core/CombatScene';
import type { DroneMineralSink } from './core/combatDrone';
import {
  advancePlayerBullets,
  advanceWrappingBullets,
} from './core/bulletLifecycle';
import { createChronoResolverFor } from './core/chronoField';
import {
  createMineralDeposit,
  resolveMineralKillPayout,
  scatterMineralDrops,
} from './core/mineralKillDrops';
import {
  rollAsteroidExtraLife,
  type AsteroidKillDropEntity,
} from './core/asteroidKillDrops';
import { spawnGuaranteedMiniBossExtraLife } from './core/miniBossDrops';
import { splitAsteroid } from './core/asteroidSplit';
import {
  applyMineralChoiceReward,
  collectMinerals,
  grantPermanentPowerUp,
  grantPermanentWeapon,
} from './core/mineralLayer';
import {
  applyPhaseGhost,
  CHRONO_RING_DEPTH,
  drawChronoFieldRing,
  drawForceFieldBubble,
  drawShieldBubble,
  drawThornsAura,
} from './core/CombatEffectVisuals';
import {
  isNonBlockingHazard,
  WAVE_TIME_LIMIT_SECONDS,
  WAVE_TIMER_BAR_HEIGHT,
  WAVE_TIMER_BAR_WIDTH,
  WAVE_TIMER_BAR_X,
  WAVE_TIMER_BAR_Y,
} from './core/waveTimeout';
import {
  collectSweepTargets,
  spawnMiniBossDeathSweep,
  type MiniBossDeathSweepHandle,
  type MiniBossSweepTarget,
} from './core/miniBossDeathSweep';

// Re-exported for existing importers (tests, HUD); the single source of
// truth now lives in `core/waveTimeout.ts`, shared with the gyms.
export {
  WAVE_TIME_LIMIT_SECONDS,
  WAVE_TIMEOUT_EXPLOSION_SCALE,
} from './core/waveTimeout';

// ── Mini-boss defeat hooks (epic AH-0MVCC8XSS007P01Z) ─────────────

/**
 * Context delivered to the mini-boss reward/checkpoint hooks at the moment
 * of defeat (before the run state advances), so `level`/`waveNumber` name
 * the level whose mini-boss was just defeated.
 */
export interface MiniBossDefeatContext {
  /** Campaign level whose mini-boss was defeated (1-based). */
  level: number;
  /** Wave number of the defeated mini-boss encounter within the level. */
  waveNumber: number;
  /** Display name of the defeated mini-boss entity. */
  miniBossName: string;
  /** Whether this was the final level's mini-boss (the final boss follows). */
  isFinalLevel: boolean;
}

/**
 * Reward callback fired **exactly once** when a mini-boss is defeated
 * (AH-0MVCRBISU006NUN5 AC3). Consumed by the mini-boss reward feature; the
 * call is guarded while no hook is installed. Until the mini-boss designs
 * feature lands, every level uses the generic default mini-boss.
 */
export type MiniBossDefeatHook = (context: MiniBossDefeatContext) => void;

// ── Scoring (GDD §4.5) ──────────────────────────────────────────────

/** Points awarded per destroyed enemy archetype (GDD §4.5). */
export const SCORE_VALUES: Record<string, number> = {
  scout: 100,
  diver: 200,
  tank: 300,
  phaser: 250,
  swarm: 150,
  boss: 1000, // per phase; the full boss awards 1000+2000+3000+5000
  // Asteroids: only small asteroids award points (50); large/medium award
  // none (GDD §4.5, E6 Asteroid). The tier check happens in `_onEnemyKilled`.
  asteroid: 50,
  // Harvester: a durable five-hit mineral-denial threat (GDD §4.5, E7).
  harvester: 400,
  // Centipede: a linked chain of weaving segments (classic-arcade archetype,
  // AH-0MV01EJ92008ZZ86). Each destroyed segment scores.
  centipede: 120,
  // Robotron homing horde: a small, fast non-firing grunt (classic-arcade
  // archetype, AH-0MV01EKTL001NRE6). Each grunt scores.
  grunt: 150,
  // Defender raider: a patrol-then-attack state machine (classic-arcade
  // archetype, AH-0MV01EM7U0033W7L). Each raider scores.
  raider: 175,
  // Frogger lane traffic: a fast, non-firing moving hazard (classic-arcade
  // archetype, AH-0MV01EPM40008N8T). Each lane member scores.
  'lane-traffic': 150,
};

/** Default score for an unknown archetype (falls back to the Scout value). */
export const DEFAULT_SCORE_VALUE = 100;

/** Points awarded per destroyed boss phase (GDD §4.5). */
export const BOSS_PHASE_SCORES: Record<number, number> = {
  1: 1000,
  2: 2000,
  3: 3000,
  4: 5000,
};

// ── Tuning constants ────────────────────────────────────────────────

/**
 * Seconds between a wave/level wipe and the next spawn.
 *
 * Relocated to `src/core/constants.ts` (AH-0MVSEBCNC005G7XW) and re-exported
 * here unchanged so every existing importer keeps compiling untouched. It
 * moved so VFX modules — which `PlayScene` imports, and which therefore must
 * never import this scene — can derive their durations from the same single
 * source; `src/vfx/backgroundWarp.ts` is exactly this long.
 */
export { LEVEL_TRANSITION_SECONDS };

/**
 * Seconds a level/wave announcement banner stays on screen before it
 * hides automatically (GDD §3 — transient transitions). The banner still
 * expires on its own; 3.5 s leaves the player time to read the
 * announcement during the between-wave pause while the semi-transparent
 * background keeps the field visible (AH-0MV8BQ75V005QNZ1).
 */
export const BANNER_DURATION_SECONDS = 3.5;

/**
 * Opacity of the banner's background panel. The banner sits over live
 * gameplay — carried-over asteroids keep moving and surviving enemies stay
 * alive — during the between-wave pause, so a fully opaque panel hides the
 * action; 0.6 keeps the white banner text legible while letting the field
 * show through (AH-0MV8BQ75V005QNZ1).
 */
export const BANNER_BACKGROUND_ALPHA = 0.6;

/** Rightward formation drift speed (px/s). */
const FORMATION_DRIFT_SPEED = 28;

/** Formation drift bounds (px offset from each group's start). */
const FORMATION_DRIFT_RANGE = GAME_WIDTH * 0.5;

/**
 * Chance a destroyed enemy drops a power-up (GDD §4.4, ~15–20 %).
 *
 * Re-exported from `src/core/levelScaling.ts` (AH-0MVLJEE7O008RX9X): this
 * is the documented **level-1** per-kill drop chance, kept as the exported
 * constant so existing imports keep their meaning. Higher levels derive
 * from it through the level-scaling curves; the level-1 base lives in one
 * place.
 */
export { POWER_UP_DROP_CHANCE };

/**
 * In-run hold (ms) after the Skirmish victory celebration is triggered and
 * before the `GameOverScene` transition. A short beat lets the fanfare and
 * flash/rings/confetti read before the screen changes; the historic
 * pre-fireworks value is used because the sustained victory firework sequence
 * was removed (AH-0MX5EBPGL0027CMH). Set to 0 to transition immediately.
 */
export const VICTORY_TRANSITION_HOLD_MS = 250;

/** Neon-cyan level/score text colour. */
const HUD_TEXT_COLOR = '#00ffff';

/**
 * How long the expiry badge stays on screen after a field-tier fusion reverts
 * (ms). Long enough to read the evolved weapon's name, short enough that the
 * persistent fusion badge (while fused) is the primary legibility signal
 * (epic AH-0MWL7OWPF003E4TP AC7).
 */
const EXPIRY_BADGE_HOLD_MS = 1200;

/** Level-transition banner style. */
const BANNER_STYLE: Phaser.Types.GameObjects.Text.TextStyle = {
  fontFamily: 'monospace',
  fontSize: '34px',
  color: '#ffffff',
  // A CSS `rgba()` string is a valid Canvas2D `fillStyle`, so Phaser's text
  // canvas fill honours the alpha and keeps the field visible behind the
  // banner (AH-0MV8BQ75V005QNZ1).
  backgroundColor: `rgba(0, 0, 0, ${BANNER_BACKGROUND_ALPHA})`,
  padding: { x: 20, y: 12 },
};

/**
 * Rules the campaign resolution needs: the sequencing toggle plus whichever
 * scaling tunables the caller supplies. Anything omitted falls back to
 * {@link DEFAULT_RULES}, so unit tests can pass just the toggle.
 */
type CampaignResolutionRules = Pick<GameRules, 'sequencedWavesEnabled'> &
  Partial<GameRules>;

/**
 * Resolve the campaign the run should play (AH-0MUITS1SM008GPR9).
 *
 * With the opt-in `sequencedWavesEnabled` toggle off the static `LEVELS`
 * campaign is used. With it on, the campaign is generated from the
 * difficulty-curve config; if generation throws or yields nothing the static
 * campaign is used instead, so the game always boots into a playable
 * campaign.
 *
 * Either way the resolved campaign then passes through the shared
 * level-scaling seam exactly once (AH-0MVLJF30O000E3J3): each level's group
 * counts are multiplied by `enemyCountMultiplier(level)` with the documented
 * rounding, floor, per-group cap and `single`-group rule (see
 * `src/core/levelScaling.ts`). Level 1 is the identity, so onboarding data is
 * unchanged. The scaling reads the pristine source on every call, so it is
 * idempotent — a rebuilt campaign is never scaled twice.
 *
 * Pass a `build` that closes over the run seed (AH-0MUJSUQD8003FSUT) so
 * `dynamic` waves are regenerated per run while staying reproducible for a
 * given seed; the default build is seed-free.
 *
 * Exported so the toggle/fallback/scaling decision can be unit-tested without
 * booting a Phaser scene; `PlayScene.create()` calls it with the live rules.
 */
export function resolveCampaignLevels(
  rules: CampaignResolutionRules = loadRules(),
  build: () => LevelDefinition[] = () => buildSequencedLevels(),
): LevelDefinition[] {
  if (!rules.sequencedWavesEnabled) {
    return scaleCampaignLevelCounts(LEVELS, rules);
  }
  try {
    const generated = build();
    return scaleCampaignLevelCounts(
      generated.length > 0 ? generated : LEVELS,
      rules,
    );
  } catch {
    return scaleCampaignLevelCounts(LEVELS, rules);
  }
}

/** One spawned enemy plus the formation group it belongs to. */
interface SpawnedEnemy {
  entity: EnemyEntity;
  enemyKey: string;
  startX: number;
  startY: number;
  spacingX: number;
  spacingY: number;
  /**
   * True when this enemy belongs to a `march` formation block (Space Invaders
   * archetype, AH-0MV01EDZS0005R20). Such enemies are positioned from the
   * shared march state instead of the global continuous drift.
   */
  march?: boolean;
}

/** A live enemy bullet (matches the entity fire-method return shape). */
interface PlayEnemyBullet {
  /** The bullet's view: a sprite of its shape's cached texture. */
  graphics: Phaser.GameObjects.Image;
  vx: number;
  vy: number;
  /** Bullet lifetime in seconds (AH-0MU960UTE001PTV0). */
  lifetime: number;
  /** Elapsed time since creation (seconds). */
  elapsed: number;
}

/** A live power-up drop on the field. */
interface PlayDrop {
  dropId: DropId;
  powerUp: PowerUp;
  weaponDropId?: string;
  x: number;
  y: number;
  graphics: Phaser.GameObjects.Graphics;
  /**
   * True once the drop has been collected and is playing its absorb VFX —
   * the overlap gate must not re-collect it (AC5, AH-0MUBYXR280018HST).
   */
  absorbing?: boolean;
  /**
   * Blocked stick-then-throw state (parent AH-0MW0UAQ23005AC9L), owned by the
   * shared `blockedDropDiscard` stepper: present from the first frame the
   * six-slot gate refuses the drop until it is collected or thrown away.
   */
  blockedDiscard?: BlockedDiscardState;
}

/**
 * The playable game scene — manages the 10 levels + boss encounter.
 */
export class PlayScene extends CombatScene<
  EnemyEntity,
  PlayEnemyBullet,
  PlayDrop
> {
  /**
   * Whether this run is the bot-driven demo/attract mode
   * (AH-0MUX495VG0014MIY). Opt-in via
   * `scene.start('PlayScene', { demo: true })`; false for normal play, so the
   * demo can never leak into a real session (AC1/AC7).
   */
  private demoMode = false;

  /**
   * Optional demo game-over dwell override in milliseconds, forwarded to
   * `GameOverScene` for a demo run (AH-0MUXZ4CAE008QRFZ). `undefined` uses the
   * single-source production default; tests inject a short/zero value.
   */
  private demoDwellMs?: number;

  /**
   * The attract cycle index of this demo run (AH-0MXHE4NJS0092TUM), carried
   * through every demo scene-start payload — `MenuScene` → this scene →
   * `GameOverScene`, and the Hangar War traversal's `PlayScene` →
   * `HexMapScene` return — so a demo defeat restart continues the single-source
   * alternation instead of starting a fresh index. `undefined` when the run was
   * not started with one.
   */
  private demoCycleIndex?: number;

  /**
   * Dev-gated campaign level this fresh run starts at (AH-0MVE01EY0008QEVX).
   * Resolved from `init({ startLevel })` only when the dev seam is enabled;
   * always `1` in a production build.
   */
  private devStartLevel = 1;
  /**
   * Dev-gated capture configuration for this run (AH-0MVTNTHE0008UT2C).
   *
   * The teaser video records the *shipped game* with the bot playing (gyms
   * carry debug chrome the teaser must not show), so a scripted beat supplies
   * its starting loadout/power-ups, a forced hold-full reward and the boss's
   * remaining hits as launch data. Always `null` in a production build.
   */
  private sceneSetup: SceneSetupState | null = null;
  /**
   * Dev-gated wave of {@link devStartLevel} this fresh run starts at
   * (AH-0MVTPP7SX000JTWJ). A teaser beat is seconds long, so mid-level
   * pressure and the wave-10 mini-boss are otherwise unreachable. Always `1`
   * in a production build.
   */
  private devStartWave = 1;
  /**
   * Dev-gated flag to start the run at the level's **final boss encounter**
   * (AH-0MVTPP7SX000JTWJ), so a scripted beat can show the boss fight and its
   * death. Always `false` in a production build.
   */
  private devStartBoss = false;

  /**
   * Demo take-over handler active only while the demo runs
   * (AH-0MUX4966Z0009P9Q AC3). Null outside demo mode, so normal play
   * carries no extra input listener. A movement key takes over in place;
   * any other key (including ESC/pause) returns to the main menu — the
   * pointer stays ignored (AH-0MUYP6M6W006Z1AY AC1–AC3, AH-0MUYG8XHI0044MQ1).
   */
  private demoTakeOverHandler: ((event: KeyboardEvent) => void) | null = null;

  /**
   * DOM key names that count as deliberate movement input during demo
   * take-over (AH-0MUYP6M6W006Z1AY AC2). Populated from the same resolved
   * settings bindings as the Phaser movement keys (`_applyBindings`), so a
   * rebind is honoured. Arrow keys are handled separately as the built-in
   * defaults.
   */
  private movementKeyNames = new Set<string>();

  /**
   * Human-like input layer for the demo bot (AH-0MUXXQ1MN002RXGB): samples
   * the pure decision at a human reaction cadence and resolves it to the
   * ship's own control scheme (W/A/D — never a reverse key).
   */
  private botGovernor = new BotInputGovernor();
  /** The structured competent bot's committed policy (AC1–AC4). */
  private botBrain = createCompetentBotBrain();
  /**
   * Name of the persisted bot-tuning configuration the demo bot is currently
   * flying with (AH-0MV6MFDYG001E6PL). `null` outside demo mode: human
   * sessions never consult the tuning store.
   */
  private appliedBotTuningName: string | null = null;

  /**
   * The resolved fire-discipline field of the bot-tuning configuration the
   * current demo run flies (AH-0MX5DHSYB004ZYXR). `false` (the shipped
   * default) means fire like a player; `true` restores the 2026-11-25
   * `hasFireLine` hold-fire gate. Always `false` outside demo mode.
   */
  private botFireDisciplineEnabled = false;

  /**
   * The dev-gated **promo scenario** this run was started from
   * (AH-0MVSDM8SE0081WU7), or `null` for every other run — including every
   * production run, because the resolution is dev-gated.
   *
   * Resolved in `init()` so the scenario's campaign, bot-tuning preset and
   * run seed are all live before `create()` applies bot tuning and starts the
   * campaign. Read by `_applyBotTuning()` (preset), `_initRunSeed()` (seed)
   * and the campaign injection in `create()`.
   */
  private promoScenario: DevPromoScenario | null = null;

  /**
   * Whether this scene instance's `WaveManager` campaign was injected by a
   * promo scenario on a previous run (AH-0MVSDM8SE0081WU7). The scene instance
   * is reused across restarts, so a following **normal** run must clear the
   * promo injection before it resolves the shipped campaign.
   */
  private promoCampaignApplied = false;

  /**
   * Whether this scene instance's `WaveManager` campaign was injected by a
   * hangar-war deployment on a previous run (AH-0MWDCBVQ700579WS). The scene
   * instance is reused across restarts, so a following **arcade** run must
   * clear the truncated deployment campaign before it resolves the shipped
   * 10-wave campaign.
   */
  private deploymentCampaignApplied = false;

  /** Session state (lives, score, level). */
  private gameState: GameState;
  /** Wave/level progression state machine. */
  private waveManager: WaveManager;
  /** Active power-up effect registry. */
  private effectsRegistry: EffectsRegistry;

  private player: Player | null = null;
  private hud: HUD | null = null;
  /** Transient expiry badge shown for {@link EXPIRY_BADGE_HOLD_MS} after a revert. */
  private _expiryBadge: EvolutionBadgeState | null = null;

  private scoreText: Phaser.GameObjects.Text | null = null;
  private levelText: Phaser.GameObjects.Text | null = null;
  private bannerText: Phaser.GameObjects.Text | null = null;

  /**
   * The current wave's elite announcement (AH-0MWU666IS008JOR3 AC6), resolved
   * from the shared spawn plan when the wave spawns and cleared at transition
   * start. The banner composes it onto the ordinary progress label so the
   * opening cue names the elite; `null` for every elite-free wave (the label
   * is byte-for-byte unchanged).
   */
  private waveEliteAnnouncement: EliteWaveAnnouncement | null = null;

  private spawned: SpawnedEnemy[] = [];
  private enemyBullets: PlayEnemyBullet[] = [];
  private drops: PlayDrop[] = [];

  // ── Hot-loop scratch buffers (AH-0MVXV0F0Y004NENT) ───────────────
  // The per-frame path used to allocate a thrown-away array (or several) every
  // tick even when nothing changed. These buffers are owned by the scene and
  // reused: cleared and refilled in place, never handed to a caller that might
  // retain them across frames.

  /**
   * Live enemy entities for the shared targeting pushes (`pushAimTargets` /
   * `pushSeekTargets`) — rebuilt in place on each call, so the two pushes and
   * their tests share one snapshot buffer whose identity is stable.
   */
  private readonly aliveEnemyScratch: EnemyEntity[] = [];
  /**
   * {@link getEnemyEntities} snapshot. Rebuilt in place on every call, so a
   * caller sees the same live-order list without a per-call allocation; only
   * the *current* call may hold it (a later call refills the same array).
   */
  private readonly enemyEntityCache: EnemyEntity[] = [];
  /** Bodies positioned this frame, wrapped in place by the shared wrap seam. */
  private readonly positionedScratch: WrapAwareBody[] = [];
  /**
   * Reusable base for the shared movement-path anchor rule (free paths anchor
   * at spawn, tethered paths on the formation base) — allocation-free.
   */
  private readonly pathBaseScratch = { x: 0, y: 0 };
  /**
   * Diver re-anchor candidates for this frame, pooled: the array and its
   * candidate objects are reused, and `FormationReanchorController.apply()`
   * only reads them (it retains entities, never the wrappers).
   */
  private readonly reanchorCandidates: FormationReanchorCandidate[] = [];
  /** Live mineral collectables on the field (GDD §4.5). */
  private minerals: Mineral[] = [];
  /** Whether the hold-full power-up choice is currently open. */
  private mineralChoiceOpen = false;
  /** The options currently offered by the hold-full choice. */
  private mineralChoiceOptions: ChoiceOption[] = [];
  /**
   * True when the hold filled during a mini-boss death sweep (or its reward
   * overlay) and the choice is waiting for the encounter to finalise.
   *
   * The sweep animates on this scene's own clock and its completion is what
   * finalises the encounter (reward overlay plus the single wave/level
   * advance), so a choice overlay's scene pause would freeze it mid-animation
   * and hold the level clear indefinitely. The request is therefore deferred
   * and opened on the first free tick after the encounter resolves
   * ({@link PlayScene._requestHoldFullChoice}).
   */
  private holdFullChoicePending = false;
  /** Pluggable policy that selects the offered options. */
  private mineralChoiceStrategy: ChoiceStrategy = randomChoiceStrategy;

  /** The Central AI boss, spawned after the final level (null until then). */
  private boss: Boss | null = null;

  /**
   * Whether this run has ended with a victory — the per-run state behind
   * {@link PlayScene.playerFireSuppressed} (AH-0MVCB6LBE007I6R8). Set on the
   * frame the final boss is destroyed, before the victory celebration fires, so
   * the next tick spawns no new player fire for the rest of the in-run victory
   * hold. Cleared by {@link PlayScene.resetRunState} on scene create/restart, so
   * a new run fires normally again.
   */
  private runFinished = false;

  /**
   * The active level's mini-boss entity (epic AH-0MVCC8XSS007P01Z),
   * spawned when the {@link WaveManager} opens the level's flag-driven
   * mini-boss wave (wave 10 of the shipped arcade levels; wave 5 of a
   * hangar-war deployment) and held until it is defeated — the level only
   * completes on its defeat. Null outside the mini-boss encounter.
   */
  private miniBoss: MiniBoss | null = null;

  /**
   * Optional reward hook fired **exactly once** per mini-boss defeat
   * (consumer: mini-boss reward feature). `null` until a consumer installs
   * one; the call is guarded while absent (AC3).
   */
  private miniBossRewardHook: MiniBossDefeatHook | null = null;

  /** Optional checkpoint hook — see {@link miniBossRewardHook}. */
  private miniBossCheckpointHook: MiniBossDefeatHook | null = null;

  /** Total mini-bosses defeated this run (AC3: exactly one hook per defeat). */
  private miniBossDefeats = 0;

  /** True while the mini-boss reward choice overlay is open. */
  private miniBossRewardOpen = false;

  /** Whether `create()` should resume from the persisted checkpoint. */
  private resumeFromCheckpoint = false;

  /**
   * The validated hangar-war deployment launch data, or `null` for the shipped
   * arcade run (AH-0MVUXC2DD003HN0I). Present ⇒ the run carries the
   * hangar-resolved loadout and the hex-aggression difficulty, and never
   * writes or clears the arcade checkpoint.
   */
  private hangarWarDeployment: HangarWarDeployment | null = null;

  // The run's resolved equipment capacity (AH-0MY7ZD3S5007H4HE) lives on the
  // shared core's `runEquipmentCap` field: the deployment's authored hull cap,
  // or the documented base for an arcade run. Set in `init()` alongside the
  // deployment itself and read by the slot seams (HUD wiring, drop draw /
  // collection gate, hold-full choice, checkpoint save).

  /**
   * This run's working hangar-war payload (AH-0MVUXCBBK004EJIP).
   *
   * Seeded from the deployment's carried payload (the war the map showed) and
   * advanced in place by the capture cycle and the between-sortie tick, so the
   * two resolutions always build on each other instead of each re-reading a
   * stale copy. `null` until first needed.
   */
  private hangarWarState: HangarWarPayload | null = null;

  /**
   * The hex profile this deployment's encounters are configured from
   * (AH-0MVUXCAW0001VUM6), or `null` for the shipped arcade run. Pure data
   * mapped onto the shipped entities' config hooks — the wave-5 `MiniBoss`
   * that ends a deployment (body colour + opening demonstrated volley + hit
   * pool) and the final `Boss` seam (colour/demonstrated-weapon/hit pool) —
   * never a separate encounter implementation.
   */
  private hexBossProfile: HexBossProfile | null = null;

  /**
   * The last capture-cycle resolution (win path or defensive refusal), kept as
   * the scene's test/UI seam. `null` until a deployment's mini-boss is defeated.
   */
  private lastCapture: HexCaptureResult | null = null;

  /**
   * The minerals the win resolution actually banked as the fixed post-win
   * bonus in this run (AH-0MWNGYDIZ0037HGW, producer Q3 = a). Read by
   * `_finishRun` to announce the map's `WIN BONUS BANKED` line, so the
   * announcement is derived from the same record that wrote the balance and
   * can never over-claim. Zero until a win resolution pays it (and for the
   * arcade run, which never pays it).
   */
  private winBonusBanked = 0;

  /** The checkpoint loaded in `init()`, applied once the run exists. */
  private pendingResumeCheckpoint: Checkpoint | null = null;

  /**
   * Salvage banking for the current run (AH-0MVUXC118004B4OX): the persistent
   * balance plus this run's idempotence watermark. `null` until the first bank
   * (or a resume aligned with its checkpoint), so the first bank is seeded from
   * the stored hangar balance rather than assuming a fresh campaign.
   */
  private salvageBank: BankedSalvage | null = null;

  /**
   * Salvage the last lost run forfeited — what it earned after its last bank
   * (AH-0MVUXC118004B4OX AC2). The persistent balance is never reduced; this is
   * the end-of-run summary seam.
   */
  private forfeitedSalvage: SalvageAmounts = { minerals: 0, cores: 0 };

  /** The options offered by the open mini-boss reward overlay. */
  private miniBossRewardOptions: ChoiceOption[] = [];
  /**
   * The wedges shown by the open (or most recent) mini-boss wheel. Empty when
   * the reward took the empty-owned three-option fallback
   * (parent AH-0MVLISU03006WDOD AC1/AC4).
   */
  private miniBossWheelWedges: MiniBossWheelWedge[] = [];
  /**
   * The resolved 100-slot outcome of the open (or most recent) mini-boss
   * wheel, drawn once from the run-seeded RNG before the overlay launches
   * (parent AH-0MVLISU03006WDOD AC3/AC6).
   */
  private miniBossWheelOutcome: MiniBossWheelOutcome | null = null;

  /**
   * The mini-boss reward resolved by a **winning hex deployment**, carried to
   * `HexMapScene` so it can be revealed over the paused map
   * (parent AH-0MWBW1B1Z0059CC2, producer Q2 = b). `null` for the arcade run
   * and for a lost deployment. The wheel outcome is applied to the (still
   * live) run-scoped player at resolution; the carried copy is the reveal.
   */
  private pendingWinReward: MiniBossWinReward | null = null;

  /**
   * The between-sortie frontier tick resolved on a **winning hex deployment**,
   * carried to `_finishRun` so it is not resolved twice.
   *
   * The tick is resolved **before** the capture at the mini-boss defeat, so a
   * hex the sortie just won can never be attacked (and flipped) by that same
   * tick before the player reaches the map — the newly held hex is what the
   * map presents. Both the winning tick here and the losing tick in `_finishRun`
   * are told **which hex the player is attacking** (the deployment's target), so
   * an attacked hex defends instead of striking back (AH-0MWH3A87Z005LLOX). The
   * tick's record is still the map's carried record; `null` for the arcade run
   * and for a lost deployment (which resolves its tick in `_finishRun` as
   * before).
   */
  private pendingBetweenSortieTick: FrontierTickResult | null = null;

  /**
   * Live handle for the in-flight mini-boss death sweep (parent
   * AH-0MVOFGB6K003YD0Z, AH-0MVROELN600410GP), or null between encounters.
   * Completion is driven by the shared sweep executor's real tween
   * completion, never by a frame count the reward overlay pause could freeze.
   */
  private miniBossSweepHandle: MiniBossDeathSweepHandle | null = null;

  /** Targets captured for the current/last mini-boss death sweep (test seam). */
  private miniBossSweepTargets: readonly MiniBossSweepTarget[] = [];

  /**
   * Campaign level whose mini-boss has already been spawned this run. Guards
   * {@link _spawnMiniBossIfDue} against re-spawning (and double-registering
   * the gating spawn) if `spawnWave` were ever re-entered while the wave's
   * escorts are still alive.
   */
  private miniBossSpawnedLevel: number | null = null;

  /** Resolved DOM key name that toggles pause (from the bindings). */
  private pauseKeyName = 'Escape';

  /** Shield bubble (Shield) — drawn around the ship while shielded, cleared on absorb. */
  private shieldBubble: Phaser.GameObjects.Graphics | null = null;
  /** Whether the bubble was actually drawn in the last visual update. */
  private shieldBubbleDrawn = false;
  /** Force Field reflect-bubble graphics (Gradius homage, AH-0MV1BIX1W006XF95). */
  private forceFieldBubble: Phaser.GameObjects.Graphics | null = null;
  /** Thorn Field lime spike aura (AH-0MVJ8YKR70096C6T). */
  private thornsAura: Phaser.GameObjects.Graphics | null = null;
  /** Whether the aura was actually drawn in the last visual update. */
  private thornsAuraDrawn = false;
  /** Chrono Field active-field ring (AH-0MWWDSBSY0025AE6). */
  private chronoFieldRing: Phaser.GameObjects.Graphics | null = null;
  /** Whether the ring was actually drawn in the last visual update. */
  private chronoFieldRingDrawn = false;

  private driftX = 0;
  private driftDir = 1;
  /**
   * Shared march-formation state for the current wave (Space Invaders
   * archetype, AH-0MV01EDZS0005R20). Non-null only when the wave contains a
   * `march` block; those enemies are positioned from this state rather than
   * the global drift, so the game runs the same policy as the gym.
   */
  private marchState: MarchState | null = null;
  /** Resolved march tuning for the current wave (null when no march block). */
  private marchOptions: MarchOptions | null = null;
  /**
   * Diver-group re-anchor + glide state (D2, docs/GYM_PARITY.md): the shared
   * controller owns the anchor offset and the glide, so `PlayScene`,
   * `GymFormationScene` and `GymLevel` run the same rule (AH-0MUL15N63003PUDB).
   */
  private readonly reanchor = new FormationReanchorController();

  private transitionTimer = 0;

  /**
   * The in-flight level-change hyperspace warp (AH-0MVSEBW8L009O3JD), or
   * null between/after transitions. Created at `_startTransition(true)` time
   * for a level change, advanced from the scene's own tick (never wall-clock
   * tweens) so it stays locked to the same 1.5 s schedule as the transition
   * pause, and torn down on completion, shutdown or restart so a stop
   * mid-warp leaves no display object or timer behind (AC5).
   */
  private backgroundWarp: BackgroundWarp | null = null;

  /**
   * Registry for the in-run victory celebration display objects (the shared
   * `spawnVictoryJuice` layers). Cleared — with every leftover object
   * destroyed — on scene SHUTDOWN so a stop/restart leaks nothing.
   */
  private victoryEffects: Phaser.GameObjects.GameObject[] = [];

  // ── Wormhole spawn animation tracking ────────────────────────────
  /**
   * Single-live-wormhole lifecycle (shared with every gym via
   * `vfx/wormholeSpawn.ts`): opening a new wormhole first closes any
   * still-open one, and close is idempotent across transitions, timeouts,
   * respawns and resets (AH-0MV9KHLV8006GMX6).
   */
  private readonly _wormhole = new WormholeController(this);

  /**
   * Whether the simulation is frozen by the pause menu (parent
   * AH-0MU9LPZ0G0015292). While `true`, `tick()` short-circuits so no
   * subsystem advances.
   */
  private paused = false;

  /** Seconds left before the current banner hides itself (0 = hidden). */
  private bannerTimer = 0;

  /** Seconds remaining on the active wave's time limit (0 when inactive). */
  private waveTimer = 0;

  /** Whether the wave time-limit is currently counting down. */
  private waveTimerActive = false;

  /**
   * Enemy budget of the active wave (the planned spawn count), published as
   * the `EnemyDensity` denominator (AH-0MY90LR3S002N3FK). Null before the
   * first wave plans spawns.
   */
  private combatMusicWaveEnemyBudget: number | null = null;

  /**
   * Whether random offscreen asteroid spawning is active. Enabled for the
   * campaign; switchable so gym/legacy fixtures can isolate a single fixed
   * asteroid without the dynamic spawner adding more.
   */
  private asteroidSpawnerEnabled = true;

  /** Rendered wave time-limit bar (top of the screen). */
  private waveTimerBar: Phaser.GameObjects.Graphics | null = null;

  private dropSpawner: PowerUpSpawner<DropId> | null = null;
  /**
   * The ring-eligible drop ids for a Hangar War deployment (parent
   * AH-0MXCGXMUC009G97Q), resolved once at create-time. `undefined` for a
   * Skirmish/arcade run, so its draw sequence is byte-identical to today.
   * Drawn-time state: `setRng()` rebuilds the spawner but keeps this set.
   */
  private ringEligibleDropIds: ReadonlySet<DropId> | undefined;
  private rng: () => number = Math.random;

  /**
   * The run's loaded game rules (AH-0MVLJF5P0005KF8X). Resolved once at
   * create-time from persisted config; the level-scaling helpers consume
   * these to turn the live campaign level into the per-kill power-up drop
   * chance and the small-asteroid Extra Life chance (see
   * `src/core/levelScaling.ts` — nothing here hard-codes per-level
   * numbers). The legacy flat `asteroidExtraLifeDropChance` read was the
   * level-1 base; the per-level chance derives from this same rules object
   * (level 1 is exactly that base).
   */
  private rules: GameRules = DEFAULT_RULES;
  /**
   * The lives this run started with — the baseline of the life-adaptive Extra
   * Life curve (AH-0MW8178ZR0090CNY). Resolved in `create()` after any hangar
   * deployment has applied its starting lives; a plain arcade run uses the
   * `GameRules.runStartingLives` tunable (default 3).
   */
  private runStartingLives = DEFAULT_RULES.runStartingLives;

  /**
   * The resolved per-run seed (AH-0MUY08V6W001SJJN). Assigned once per run
   * by {@link _initRunSeed}: the explicit {@link setRunSeed} value when one
   * was supplied, otherwise a fresh random seed, so each unseeded run
   * differs while a seeded run reproduces exactly. Exposed via
   * {@link getRunSeed} and mirrored onto `GameState.runSeed` for telemetry.
   */
  private runSeed = 0;

  /**
   * Explicit run seed supplied by a caller (test/headless seam); `null`
   * when the run should generate a fresh seed. Cleared after each run so a
   * restart without an explicit seed gets a new random run.
   */
  private injectedRunSeed: number | null = null;

  /**
   * Whether an RNG was injected via {@link setRng}. When true, `create()`
   * leaves the injected stream untouched (tests that script the RNG keep
   * their sequence); when false, `create()` seeds the stream from the run
   * seed.
   */
  private rngInjected = false;

  /**
   * Test/headless seam: a recorder injected via {@link setTelemetryRecorder}.
   * When null, `create()` builds one from the environment config (disabled by
   * default). The recorder is reused across restarts so a test can observe a
   * full run (AH-0MUY08VVQ007HSSH).
   */
  private injectedTelemetryRecorder: TelemetryRecorder | null = null;

  /**
   * Live run instrumentation (AH-0MUY08VVQ007HSSH). A strict no-op until
   * `_initTelemetry()` installs the configured/injected recorder, and while
   * telemetry is disabled. Never null, so tick/event call sites need no null
   * guard.
   */
  private runTelemetry: RunTelemetry = RunTelemetry.noop();

  /**
   * The dev-only streaming telemetry uploader for this run
   * (AH-0MW6NI6BW003RJWH), or `null` outside a dev build / when it has not
   * finished loading. Loaded through the dev gate, so a production bundle
   * never contains the streamer or the part protocol.
   */
  private devTelemetryStreamer: DevTelemetryStreamer | null = null;

  /**
   * The in-flight streamer load, awaited at run end before deciding between the
   * streaming final part and the whole-file fallback.
   */
  private devTelemetryStreamerReady: Promise<void> = Promise.resolve();

  /**
   * The in-flight run-end dev upload ({@link flushAndUploadDevTelemetry}), or
   * a resolved promise when the run has not ended.
   *
   * Kept as a handle so {@link settleTelemetry} can await the delivery that the
   * fire-and-forget run-end path started, instead of racing it.
   */
  private devTelemetryUploadDone: Promise<void> = Promise.resolve();

  /**
   * Set when a batch was flushed before the dev streamer finished loading.
   *
   * A boolean, not a queue: the streamer reads the in-memory buffer, so one
   * trigger after it arrives streams every record that was buffered in the
   * meantime — and a build with no streamer at all cannot grow it.
   */
  private devTelemetryFlushPending = false;

  /**
   * Generation of the current run, bumped by every {@link _initTelemetry}.
   *
   * The streamer load is async (a dynamic import), and this scene instance
   * survives a `scene.restart()`. Without this guard a load started by the
   * previous run could install its streamer after the new run began, giving the
   * run two streamers — and therefore two parts claiming offset zero.
   */
  private devTelemetryGeneration = 0;

  /**
   * Scheduled asteroid hazard for the active wave (shared with the level
   * gyms, AH-0MV9AWR7A0084XJ0). Planned once per wave by
   * `planAsteroidSpawns()` so the scene rng stream is only advanced at wave
   * boundaries.
   */
  private readonly asteroidHazard = new AsteroidHazardLayer();

  /**
   * Planned Harvester spawns for the active regular wave (Levels 4–10 only),
   * computed once per wave by `planHarvesterSpawns()`. Each released spawn is
   * registered with the WaveManager (they gate wave completion — unlike
   * asteroids).
   */
  private pendingHarvesterSpawns: HarvesterSpawnEvent[] = [];
  /** Number of planned Harvester spawns already released this wave. */
  private harvestersSpawnedThisWave = 0;

  /**
   * Whether the Pac-Man ghost-pursuer group is planned for a wave
   * (classic-arcade archetype, AH-0MV01EH2U008XT3Q). Ghosts additionally
   * require the wave's `ghosts: true` opt-in, so the shipped campaign is
   * unchanged until a wave enables them. Tuning/test seam.
   */
  private ghostSpawnerEnabled = true;
  /** Planned ghost spawns for the active regular wave (empty unless opted in). */
  private pendingGhostSpawns: GhostSpawnEvent[] = [];
  /** Number of planned ghost spawns already released this wave. */
  private ghostsSpawnedThisWave = 0;

  /**
   * Whether the Centipede chain is planned for a wave (classic-arcade
   * archetype, AH-0MV01EJ92008ZZ86). The chain additionally requires the
   * wave's `centipede: true` opt-in, so the shipped campaign is unchanged
   * until a wave enables it. Tuning/test seam.
   */
  private centipedeSpawnerEnabled = true;
  /** The planned Centipede chain for the active wave (`null` unless opted in). */
  private pendingCentipedeSpawn: CentipedeSpawnEvent | null = null;
  /** Whether the planned Centipede chain has been released this wave. */
  private centipedeSpawnedThisWave = false;

  /**
   * Whether the Robotron homing horde is planned for a wave (classic-arcade
   * archetype, AH-0MV01EKTL001NRE6). The horde additionally requires the
   * wave's `horde: true` opt-in, so the shipped campaign is unchanged.
   */
  private hordeSpawnerEnabled = true;
  /** Planned horde spawns for the active regular wave (empty unless opted in). */
  private pendingHordeSpawns: HordeSpawnEvent[] = [];
  /** Number of planned horde spawns already released this wave. */
  private hordeSpawnedThisWave = 0;

  /**
   * Whether telegraphed orbital-strike spawning is active (Missile Command
   * archetype, AH-0MV01ENX00055CG1). Enabled for the campaign; switchable so
   * tests can isolate the hazard. The strike is a non-blocking world hazard
   * (like asteroids) — it never gates wave completion.
   */
  private orbitalStrikeSpawnerEnabled = true;
  /** Planned orbital-strike spawns for the active regular wave. */
  private pendingStrikeSpawns: StrikeSpawnEvent[] = [];
  /** Number of planned orbital-strike spawns already released this wave. */
  private strikesSpawnedThisWave = 0;

  /**
   * Whether the Frogger lane-traffic plan is active (classic-arcade archetype,
   * AH-0MV01EPM40008N8T). Lane traffic is a non-blocking world hazard, so it
   * is spawned directly rather than through the WaveManager. Tuning/test seam.
   */
  private laneTrafficSpawnerEnabled = true;
  /** Planned lane-traffic spawns for the active regular wave. */
  private pendingLaneTrafficSpawns: LaneTrafficSpawnEvent[] = [];
  /** Number of planned lane-traffic spawns already released this wave. */
  private laneTrafficSpawnedThisWave = 0;
  constructor() {
    super('PlayScene');
    this.gameState = new GameState({ gameState: 'playing' });
    this.waveManager = new WaveManager();
    this.effectsRegistry = new EffectsRegistry();
  }

  // ── Scene lifecycle ─────────────────────────────────────────────

  /**
   * Reads the scene-start data. Demo/attract mode is opt-in: only an explicit
   * `{ demo: true }` turns it on, so absent, `undefined` or non-`true` data is
   * always non-demo (AC1/AC7). A `seed` supplied here becomes the run seed
   * (AH-0MUY08V6W001SJJN), letting a caller start a reproducible run without
   * the {@link setRunSeed} seam.
   *
   * Scene-start data contract (AH-0MUY4881P007FJ8R): Phaser reuses this scene
   * instance and `Systems.start(data)` only rewrites `settings.data` for a
   * truthy `data`. A no-argument `scene.start('PlayScene')` therefore receives
   * the **previous** payload via `init()` — so every normal caller must pass an
   * explicit `{ demo: false }` (see `MenuScene`). This guard only protects a
   * genuinely absent payload; it cannot distinguish a stale one.
   */
  init(data?: {
    demo?: boolean;
    seed?: number;
    /** Demo game-over dwell override in milliseconds (tests inject a short one). */
    demoDwellMs?: number;
    /**
     * The attract cycle index of this demo run (AH-0MXHE4NJS0092TUM). Forwarded
     * verbatim to `GameOverScene` (the arcade demo defeat) and to
     * `HexMapScene` (the Hangar War return), so the demo-defeat restart
     * decision and the capture-tail dwell survive across the loop.
     */
    demoCycleIndex?: number;
    resume?: boolean;
    /**
     * Dev-gated campaign level to start a fresh run at (AH-0MVE01EY0008QEVX).
     * Ignored in production builds; mirrors the checkpoint-resume seam.
     */
    startLevel?: number;
    /**
     * Dev-gated capture configuration (AH-0MVTNTHE0008UT2C): starting
     * loadout/power-ups, a forced hold-full reward and the boss's remaining
     * hits. Ignored in production builds, like `startLevel`.
     */
    setup?: SceneSetupState | null;
    /**
     * Dev-gated wave of `startLevel` to begin at (AH-0MVTPP7SX000JTWJ).
     * Ignored in production builds.
     */
    startWave?: number;
    /**
     * Dev-gated flag to begin at the level's final boss encounter
     * (AH-0MVTPP7SX000JTWJ). Ignored in production builds.
     */
    startBoss?: boolean;
    /**
     * Hangar-war deployment payload from the hangar screen
     * (AH-0MVUXC2DD003HN0I): the hangar-resolved loadout plus the target hex's
     * aggression-selected difficulty. Absent/`null` ⇒ the unchanged arcade
     * run; present ⇒ a hex deployment that never touches the arcade
     * checkpoint.
     */
    hangarWar?: HangarWarDeployment | null;
  }): void {
    this.demoMode = data?.demo === true;
    // Continue from the last checkpoint (AH-0MVCRBTNF000DK51). It is loaded
    // here so the saved run seed seeds the RNG before anything draws from it;
    // the rest of the run state is applied in `create()`.
    this.resumeFromCheckpoint = data?.resume === true;
    this.pendingResumeCheckpoint = this.resumeFromCheckpoint
      ? loadCheckpoint()
      : null;
    if (this.pendingResumeCheckpoint) {
      this.injectedRunSeed = this.pendingResumeCheckpoint.runSeed;
    }
    // A hangar-war deployment is a separate session (AH-0MVUXC2DD003HN0I): it
    // never resumes the arcade checkpoint, and it seeds the run from the war's
    // deterministic deployment seed. The two modes share run code, never
    // session/checkpoint state.
    this.hangarWarDeployment = readHangarWarDeployment(data?.hangarWar);
    // The run's equipment capacity is launch data: a bay hull's deployment
    // carries its resolved cap, an arcade run (or a legacy record with no cap
    // field) flies the documented base (AH-0MY7ZD3S5007H4HE).
    this.runEquipmentCap =
      this.hangarWarDeployment?.equipmentCap ?? POWER_UP_SLOT_CAP;
    // A fresh run starts from its own carried payload (never a previous run's).
    this.hangarWarState = null;
    // Resolve the target hex's definition per ring (generated beyond the
    // ring definition table, AH-0MWLE7628003D0V5) so a ring-3+ boss keeps its profile.
    const deploymentPayload =
      this.hangarWarDeployment?.payload ?? loadHangarWarPayload();
    const deploymentRing =
      typeof deploymentPayload?.ring.ringIndex === 'number' &&
      Number.isFinite(deploymentPayload.ring.ringIndex) &&
      deploymentPayload.ring.ringIndex >= 1
        ? Math.trunc(deploymentPayload.ring.ringIndex)
        : 1;
    const deploymentDefinition = this.hangarWarDeployment?.hexId
      ? findRingDefinition(
          deploymentPayload?.seed ?? 0,
          deploymentRing,
          this.hangarWarDeployment.hexId,
        )
      : undefined;
    this.hexBossProfile = this.hangarWarDeployment?.hexId
      ? buildHexBossProfile(
          {
            id: this.hangarWarDeployment.hexId,
            aggression: this.hangarWarDeployment.aggression,
          },
          deploymentDefinition,
        )
      : null;
    if (this.hangarWarDeployment) {
      this.resumeFromCheckpoint = false;
      this.pendingResumeCheckpoint = null;
      this.injectedRunSeed = this.hangarWarDeployment.seed;
    }
    // The bot seam is inert outside demo mode; clear any name applied by a
    // previous demo so a normal (re)start never reports a stale config
    // (AH-0MV6MFDYG001E6PL).
    if (!this.demoMode) this.appliedBotTuningName = null;
    // Promo scenario (AH-0MVSDM8SE0081WU7): a promo capture is **bot-flown**
    // and carries an injected campaign, a named tuning preset and a
    // deterministic seed — all of which must be live from the first frame. The
    // scenario is therefore resolved here, before `create()` applies bot
    // tuning (`_applyBotTuning`) and starts the campaign (`beginGame`), and a
    // promo run forces demo-mode flight: the recorder starts an ordinary
    // `Play Game` run, so nothing else would put the bot in control.
    // `resolveEnabledDevScenario` is the single runtime gate, so the promo
    // path is inert in a production build and — with no promo scenario
    // requested — `promoScenario` stays `null` and a normal run is unchanged.
    this.promoScenario = this._resolvePromoScenarioFromUrl();
    if (this.promoScenario) this.demoMode = true;
    this.demoDwellMs = data?.demoDwellMs;
    this.demoCycleIndex = data?.demoCycleIndex;
    // Dev-gated start level (AH-0MVE01EY0008QEVX AC3): a generated-level
    // capture starts a fresh run at a campaign level the same way checkpoint
    // resume does. The gate folds to `false` in a production build, so a
    // shipped run always starts at level 1 regardless of the payload.
    const requestedLevel = data?.startLevel;
    this.devStartLevel = isRunProgressEnabled()
      && typeof requestedLevel === 'number'
      && Number.isInteger(requestedLevel)
      ? Math.min(Math.max(requestedLevel, 1), LEVELS.length)
      : 1;
    if (data?.seed !== undefined) this.injectedRunSeed = normaliseSeed(data.seed);
    // Capture configuration is dev-gated exactly like `startLevel`: a shipped
    // build folds the gate to `false` and can never apply launch-data state.
    // The one guard on the capture-setup slot-cap divergence: a setup is
    // applied only behind the dev run-progress gate (AH-0MVVJS34M00551ES AC3).
    this.sceneSetup = resolveSceneSetupState(data?.setup, {
      devEnabled: isRunProgressEnabled(),
    });
    // Start position is dev-gated exactly like `startLevel`: a shipped build
    // always begins the campaign at level 1, wave 1, before the boss.
    this.devStartWave = isRunProgressEnabled()
      && typeof data?.startWave === 'number'
      && Number.isInteger(data.startWave)
      && data.startWave > 0
      ? data.startWave
      : 1;
    this.devStartBoss = isRunProgressEnabled() && data?.startBoss === true;
  }

  create(): void {
    // Reset any state carried over from a previous session (restarts reuse
    // the same scene instance — never leak stale enemies/bullets/timers).
    this.resetRunState();
    // Fresh human-like bot input state for this run.
    this.botGovernor.reset();
    // Fresh competent-bot commitment/scratch for this run (AC1).
    this.botBrain.reset();
    // Demo runs fly the *persisted* bot-tuning configuration — the same store
    // the Bot Tuning gym edits (AH-0MV6MFDYG001E6PL). No-op outside demo
    // mode; corrupt/absent storage falls back to the built-in Default, so
    // behaviour is unchanged when nothing has been saved.
    this._applyBotTuning();
    // Resolve and seed the per-run RNG before anything draws from it
    // (AH-0MUY08V6W001SJJN). Must run before the player/drop spawner/enemies
    // are created so every gameplay draw comes from the seeded stream.
    this._initRunSeed();
    // The seeded elite budget (AH-0MWU665DM00669U0) derives its per-wave
    // streams from the same run seed, so an elite is reproducible for a given
    // seed. Shipped at `ELITE_WAVE_CHANCE = 0.15` after the measured balance
    // gate cleared (AH-0MWU667OG00287SY); the seam keeps the decision a pure
    // function of the seed.
    this.waveManager.setRunSeed(this.getRunSeed());
    // Seed the bot's per-press jitter from the run seed so demo press
    // lengths are reproducible per run (AC15).
    this.botGovernor.seed(this.getRunSeed());
    // Install the telemetry instrumentation for this run (AH-0MUY08VVQ007HSSH):
    // the environment-configured recorder (disabled by default) unless a test
    // injected one. Records the run header + `run_start` event.
    this._initTelemetry();

    // Shared background layer (parent AH-0MVIB7PD50029ZY1): full-canvas photo
    // plus readability dim overlay, or the solid GAME_BACKGROUND_COLOR
    // fallback while the level's bundled JPEG loads at runtime
    // (AH-0MVVL4Q2E00934MS — the shared layer requests the texture without
    // blocking this create()). The lifecycle lives once in the shared core;
    // the level itself is applied below once the WaveManager knows the run's
    // starting level. `_createSceneBackground()` reads the initial level from
    // {@link PlayScene.backgroundLevel} — the same seam every gym uses.
    this._createSceneBackground();

    // Player ship (auto-fire, weapons, effects).
    //
    // The control scheme is resolved once, at spawn, from the per-player
    // setting → the designer-owned ship config → the built-in default
    // (AH-0MVI7LRCJ006Q8SA AC4). Resolving here means a Settings change takes
    // effect on the next run/ship spawn; on RESUME the live ship is
    // re-resolved too, so a mid-run change is honoured on return to the
    // paused game (AH-0MVIMPC11001F7WU). The ship gets a copy of the config,
    // so neither the store nor `ship-config.csv` is touched. Gyms keep their
    // own config/toggle-driven scheme.
    const shipConfig = loadShipConfig();
    const playerScheme = resolvePlayerControlScheme(loadStoredControlScheme(), shipConfig);
    // A hangar-war deployment's hull scales the shared ship tuning at spawn
    // (AH-0MVUXC2DD003HN0I); the per-frame Speed Boost multiplier composes on
    // top of this base, so a slower hull stays slower with or without a boost.
    const playerShipConfig = this.hangarWarDeployment
      ? applyHullSpeedToShipConfig(shipConfig, this.hangarWarDeployment)
      : shipConfig;
    this.player = new Player(this, {
      x: GAME_WIDTH / 2,
      y: GAME_HEIGHT - 80,
      config: { ...playerShipConfig, controlScheme: playerScheme },
    });
    this.add.existing(this.player);
    // Capture configuration (AH-0MVTNTHE0008UT2C): apply the dev-gated setup
    // through the ONE shared applier, so the shipped game and every gym map a
    // setup to play state identically (no divergent copy).
    if (this.sceneSetup) {
      applySceneSetup(
        {
          getPlayer: () => this.player,
          getEffectsRegistry: () => this.effectsRegistry,
        },
        this.sceneSetup,
      );
    }
    // The demo drives whichever control scheme the ship is configured with
    // (the shipped default is `asteroids`); the human-like governor resolves
    // the bot's steering intent to that scheme, so the demo ship looks and
    // handles like the player's ship rather than a four-directional impostor
    // (AH-0MUX2NENC008AHOQ producer review).
    this.cursors = this.input.keyboard?.createCursorKeys();
    // Movement / pause keys come from `ai_hell_settings`
    // (parent AH-0MU9LPZ0G0015292); arrow keys remain built-in defaults.
    this._applyBindings();
    // Shield bubble — rendered above gameplay (below the HUD).
    this.shieldBubble = this.add.graphics();
    this.shieldBubble.setDepth(50);
    // Force Field reflect bubble — above the shield bubble (below the HUD).
    this.forceFieldBubble = this.add.graphics();
    this.forceFieldBubble.setDepth(51);
    // Thorn Field aura — outside the Force Field bubble so the spiked halo
    // never reads as one of the round bubbles (AH-0MVJ8YKR70096C6T).
    this.thornsAura = this.add.graphics();
    this.thornsAura.setDepth(52);
    // Chrono Field active-field ring — a ground-level field boundary drawn
    // beneath the ship/enemies/bullets (AH-0MWWDSBSY0025AE6).
    this.chronoFieldRing = this.add.graphics();
    this.chronoFieldRing.setDepth(CHRONO_RING_DEPTH);

    // HUD (lives counter + active effects).
    // Weapon levels and the six-slot state come from the one shared HUD
    // wiring, so the game and every gym present the same loadout budget
    // (AH-0MVVJRRN10038VFR AC4).
    this.hud = new HUD(
      this,
      this.effectsRegistry,
      combatHudOptions(
        () => this.player,
        {
          showLives: true,
          getEvolutionBadge: () => this._evolutionBadge(),
        },
        // The deployed cap travels with the run (AH-0MY7ZD3S5007H4HE).
        () => this.runEquipmentCap,
      ),
    );

    this._buildHudText();

    // ESC toggles the pause menu (parent AH-0MU9LPZ0G0015292). Registered
    // here because the keyboard plugin is torn down on scene shutdown, so
    // there is no cross-session listener leak. While the demo runs the demo
    // take-over handler owns the pause key instead — ESC returns to the main
    // menu, never the pause menu (AH-0MUYP6M6W006Z1AY AC1/AC5).
    this.input.keyboard?.on('keydown', (event: KeyboardEvent) => {
      if (event.key === this.pauseKeyName && !event.repeat && !this.demoMode) {
        this.togglePause();
      }
    });

    // Press-to-take-over while the demo runs (AH-0MUX4966Z0009P9Q AC3,
    // AH-0MUYP6M6W006Z1AY AC1–AC3, AH-0MUYG8XHI0044MQ1): a movement key
    // hands control to the player in place; any non-movement key (including
    // ESC) returns to the main menu; the pointer stays ignored.
    if (this.demoMode) this._enableDemoTakeOver();

    // Power-up drop pool.
    const rules = loadRules();
    this.rules = rules;
    this.dropSpawner = this._buildDefaultDropSpawner(
      rules.powerUpWeights,
      rules.weaponWeights,
      this.rng,
    );
    // Ring-gated Hex War field drops (parent AH-0MXCGXMUC009G97Q): resolve the
    // deployment's ring-eligible draw set once. A Skirmish/arcade run has no
    // deployment and passes no ring set, so its pool is unchanged.
    this.ringEligibleDropIds = this.hangarWarDeployment
      ? availableDropIdsAtRing(deploymentRingIndex(this.hangarWarDeployment))
      : undefined;

    // Start the run.
    this.gameState.startGame();
    this.effectsRegistry.setLives(this.gameState.lives);
    // Hangar-war deployment (AH-0MVUXC2DD003HN0I): apply the hull's run stats
    // and the hangar-resolved starting loadout through the shared deployment
    // applier, after the run defaults are in place (so the hull's lives are
    // not overwritten by `startGame()`). The arcade run passes no deployment
    // and is completely unchanged.
    if (this.hangarWarDeployment) {
      applyHangarWarDeployment(
        {
          getPlayer: () => this.player,
          setStartingLives: (lives) => {
            this.gameState.lives = lives;
            this.effectsRegistry.setLives(lives);
          },
          // Grants route through the shared permanent-grant seam so the HUD
          // upgrade list and the effect state show what the run deployed with
          // (AH-0MWCFKHWD002RKX9).
          getEffectsRegistry: () => this.effectsRegistry,
        },
        this.hangarWarDeployment,
      );
    }
    // Life-adaptive Extra Life baseline (AH-0MW8178ZR0090CNY): the run's
    // starting lives is the reference above which the Extra Life weight is the
    // unchanged baseline. A hangar deployment overrides the arcade default via
    // its hull result (now applied, above); a plain run uses the persisted
    // `GameRules.runStartingLives` tunable.
    this.runStartingLives =
      this.hangarWarDeployment?.startingLives ?? rules.runStartingLives;
    // Hold capacity (first hold) and its growth multiplier come from the
    // game-rules config, so the game and every gym progress identically
    // (GDD §4.5, AH-0MUKC6IML0082ZR4).
    this.gameState.mineralCapacity = rules.mineralHoldCapacity;
    this.gameState.mineralHoldGrowthMultiplier =
      rules.mineralHoldGrowthMultiplier;
    this._syncMineralHud();
    // A previous run in this (reused) scene instance may have injected the
    // promo campaign; hand ownership back before the campaign block below so
    // a following normal run resolves the shipped campaign again
    // (AH-0MVSDM8SE0081WU7). The block below overwrites this placeholder.
    if (!this.promoScenario && this.promoCampaignApplied) {
      this.waveManager.setLevels(LEVELS, { injected: false });
      this.promoCampaignApplied = false;
    }
    // Same ownership hand-back for a hangar-war deployment campaign
    // (AH-0MWDCBVQ700579WS): a deployment injects its truncated five-wave
    // campaign through the caller-owned seam, so a following arcade run in
    // this (reused) scene instance must re-resolve the shipped full campaign
    // rather than replay the short sortie.
    if (!this.hangarWarDeployment && this.deploymentCampaignApplied) {
      this.waveManager.setLevels(LEVELS, { injected: false });
      this.deploymentCampaignApplied = false;
    }
    // Promo scenario campaign (AH-0MVSDM8SE0081WU7): a promo run plays the
    // scenario's hand-authored promo level as the whole campaign, injected
    // through the same `setLevels` seam callers use. Applied before the
    // shipped campaign resolution and `beginGame` so the promo level is the
    // campaign from the first frame; the injected-campaign guard below then
    // leaves it untouched.
    if (this.promoScenario) {
      this.waveManager.setLevels(
        [getPromoLevel(this.promoScenario.promoLevel)],
        { injected: true },
      );
      this.promoCampaignApplied = true;
    }
    // Campaign source (AH-0MVLJF30O000E3J3): always resolve through
    // `resolveCampaignLevels`, which applies the level enemy-count scaling
    // exactly once to the static `LEVELS` campaign and to the sequenced one.
    // A campaign injected with `setLevels()` (tests, future callers) is left
    // untouched so the caller keeps control of the campaign. Never throws:
    // `resolveCampaignLevels` falls back to the (scaled) static campaign. The
    // run seed (AH-0MUJSUQD8003FSUT) is threaded in so `dynamic` waves
    // regenerate per run while staying reproducible for a given seed.
    if (!this.waveManager.hasInjectedLevels) {
      const campaign = resolveCampaignLevels(rules, () =>
        buildSequencedLevels(undefined, undefined, { seed: this.runSeed }),
      );
      // Hangar War deployment (AH-0MWDCBVQ700579WS): a hex sortie plays the
      // aggression-selected level's **first five waves** — four regular waves
      // then the level's mini-boss on wave 5 — so taking a hex is a bounded
      // fight that still ends on the boss beat (GDD §8.2). The truncation is
      // a pure transform of the resolved campaign (static `LEVELS` or the
      // sequenced campaign alike, never the authored data) and is injected
      // through the caller-owned seam exactly like the promo campaign:
      // `injected: true` records that this scene applied it, so a following
      // arcade run re-resolves the full 10-wave campaign (the ownership reset
      // above) instead of replaying the short sortie. The arcade branch below
      // is byte-for-byte unchanged.
      if (this.hangarWarDeployment) {
        this.waveManager.setLevels(
          truncateCampaignForDeployment(campaign),
          { injected: true },
        );
        this.deploymentCampaignApplied = true;
      } else {
        this.waveManager.setLevels(campaign, { injected: false });
      }
    }
    // Checkpoint resume (AH-0MVCRBTNF000DK51): start at the saved level and
    // restore the run stats/permanent progress before the first wave spawns.
    // A hangar deployment selects its level from the target hex's aggression
    // (AH-0MVUXC2DD003HN0I) through the same shipped difficulty curves; it is
    // honoured in production, unlike the dev-gated `startLevel` seam, because
    // it is a shipped mode rather than a capture tool.
    const resume = this.pendingResumeCheckpoint;
    this.pendingResumeCheckpoint = null;
    this.resumeFromCheckpoint = false;
    this.waveManager.beginGame(
      resume?.level
        ?? this.hangarWarDeployment?.startLevel
        ?? this.devStartLevel,
      resume ? 1 : this.devStartWave,
    );
    // Publish the live run position for a generated-level capture driver
    // (AH-0MVE01EY0008QEVX AC3); dev builds only.
    this._publishRunProgress(false);
    // The backdrop follows the run's actual starting level (a checkpoint
    // resume or a hangar deployment can start above level 1). Idempotent for
    // level 1, where the layer already shows that background.
    this._setBackgroundLevel(this.waveManager.level);
    if (resume) this._restoreCheckpoint(resume);
    // The campaign labels need the started WaveManager (level/wave counts).
    this._refreshHudText();
    if (this.devStartBoss) {
      // Straight into the boss encounter (dev-gated capture start): the boss
      // spawns through the normal path, so its death still ends the run the
      // ordinary way (AH-0MVTPP7SX000JTWJ).
      this.waveManager.startBossEncounter();
      this.spawnBoss();
      this._updateTransitionBanner();
    } else {
      this.spawnWave();
    }
    this._announceLevel();

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.teardownRunState());
    // Settings changes made in the pause menu must take effect when the
    // player returns to the paused game: rebinds re-apply immediately
    // (parent AH-0MU9LPZ0G0015292), and a control-scheme change is applied
    // to the live ship mid-run (AH-0MVIMPC11001F7WU). Spawn-time
    // application in create() still covers every new run.
    this.events.on(Phaser.Scenes.Events.RESUME, () => {
      this._applyResolvedControlScheme();
      this._applyBindings();
    });

    // Dev-gated recorder scenario (AH-0MUWZ5HCV0034H44): when the URL asks
    // for one, drop straight into the boss encounter. No-op in production.
    this._applyDevScenarioFromUrl();
  }

  /**
   * Re-resolves the effective player control scheme and applies it to the
   * live ship when the stored choice has changed. Called on RESUME so a
   * scheme chosen in the in-game Settings takes effect when the player
   * returns to the running game (mid-run), not only from the next spawn
   * (AH-0MVIMPC11001F7WU). Spawn-time application in create() is untouched,
   * so a stored scheme still drives the ship from the first frame of every
   * run. `Player.setScheme` swaps the movement model and input shape live;
   * the shared `mapControlInput` seam reads `player.getScheme()` per tick,
   * keeping gym↔game parity. An unchanged scheme is a no-op.
   */
  private _applyResolvedControlScheme(): void {
    if (!this.player) return;
    const resolved = resolvePlayerControlScheme(
      loadStoredControlScheme(),
      loadShipConfig(),
    );
    if (resolved !== this.player.getScheme()) {
      this.player.setScheme(resolved);
    }
  }

  /**
   * Reads the persisted `ai_hell_settings` bindings and creates the Phaser
   * keys for movement and the pause toggle. Arrow keys remain
   * always-available movement defaults. Called on create and again on RESUME
   * so a rebind takes effect immediately on return to the game. Teleport is
   * automatic (AH-0MUZE4AIP009HZWC), so no layer-drop action exists and
   * S / ↓ are free for reverse thrust.
   */
  private _applyBindings(): void {
    const bindings = resolveBindings(loadSettings().bindings);
    this.pauseKeyName = keyFor(bindings, 'pauseToggle');

    const kb = this.input.keyboard;
    if (!kb) {
      this.wasd = undefined;
      return;
    }
    const keyForAction = (action: ActionName) =>
      kb.addKey(resolveKeyCode(bindings[action], DEFAULT_BINDINGS[action]));
    this.wasd = {
      W: keyForAction('moveUp'),
      A: keyForAction('moveLeft'),
      S: keyForAction('moveDown'),
      D: keyForAction('moveRight'),
    } as WasdKeysLike;

    // The demo take-over keys must be the *same* source as normal-play
    // movement: the resolved `moveUp`/`moveDown`/`moveLeft`/`moveRight`
    // bindings (arrow-key defaults are added separately).
    this.movementKeyNames = new Set(
      (['moveUp', 'moveDown', 'moveLeft', 'moveRight'] as ActionName[]).map(
        (action) => this._normaliseKeyName(keyFor(bindings, action)),
      ),
    );
  }

  /**
   * Clears all per-run state so a restarted session starts fresh.
   *
   * The shared core reset ({@link CombatCoreScene.resetRunState}) clears
   * the effects registry and the shared bullet/effect/animation
   * registries; this override adds the campaign-only state (waves,
   * minerals, boss, timers, pause).
   */
  protected override resetRunState(): void {
    super.resetRunState();
    this.victoryEffects = [];
    this.spawned = [];
    this.enemyBullets = [];
    this.drops = [];
    this.minerals = [];
    this.mineralChoiceOpen = false;
    this.mineralChoiceOptions = [];
    this.holdFullChoicePending = false;
    this.boss = null;
    this.runFinished = false;
    this.miniBoss = null;
    this.miniBossDefeats = 0;
    this.miniBossSpawnedLevel = null;
    this.miniBossRewardOpen = false;
    this.miniBossRewardOptions = [];
    this.miniBossWheelWedges = [];
    this.miniBossWheelOutcome = null;
    this.pendingWinReward = null;
    this.pendingBetweenSortieTick = null;
    this.miniBossSweepHandle = null;
    this.miniBossSweepTargets = [];
    this.salvageBank = null;
    this.lastCapture = null;
    this.winBonusBanked = 0;
    this.forfeitedSalvage = { minerals: 0, cores: 0 };
    this.driftX = 0;
    this.driftDir = 1;
    this.reanchor.reset();
    this.transitionTimer = 0;
    this.bannerTimer = 0;
    this.waveTimer = 0;
    this.waveTimerActive = false;
    this.combatMusicWaveEnemyBudget = null;
    this.asteroidHazard.reset();
    this.pendingLaneTrafficSpawns = [];
    this.laneTrafficSpawnedThisWave = 0;
    this.pendingHarvesterSpawns = [];
    this.harvestersSpawnedThisWave = 0;
    this.pendingGhostSpawns = [];
    this.ghostsSpawnedThisWave = 0;
    this.pendingCentipedeSpawn = null;
    this.centipedeSpawnedThisWave = false;
    this.pendingHordeSpawns = [];
    this.hordeSpawnedThisWave = 0;
    this.pendingStrikeSpawns = [];
    this.strikesSpawnedThisWave = 0;
    this.shieldBubbleDrawn = false;
    this.thornsAuraDrawn = false;
    this.chronoFieldRingDrawn = false;
    this._wormhole.close(this.wormholeEffects);
    this.paused = false;
  }

  /** Builds the fixed score / level text readouts (lives live in the HUD). */
  private _buildHudText(): void {
    this.scoreText = this.add
      .text(GAME_WIDTH - 10, 10, 'Score: 0', {
        fontFamily: 'monospace',
        fontSize: '16px',
        color: HUD_TEXT_COLOR,
      })
      .setOrigin(1, 0);

    // Level indicator sits top-centre so it never overlaps the HUD's
    // top-left lives counter / effect rows. The text is filled in by
    // `_refreshHudText()` once the WaveManager has started (below).
    this.levelText = this.add
      .text(GAME_WIDTH / 2, 10, '', {
        fontFamily: 'monospace',
        fontSize: '14px',
        color: HUD_TEXT_COLOR,
      })
      .setOrigin(0.5, 0);
  }

  /**
   * Destroys scene-owned objects on shutdown (no leaks across sessions).
   *
   * The shared core teardown ({@link CombatCoreScene.teardownRunState})
   * destroys the shared bullets/effects/animations; this override adds
   * the campaign-only object families.
   */
  protected override teardownRunState(): void {
    super.teardownRunState();
    clearDevScenarioHandle();
    this._disableDemoTakeOver();
    for (const s of this.spawned) s.entity.destroy(true);
    this.spawned = [];
    for (const b of this.enemyBullets) b.graphics.destroy();
    this.enemyBullets = [];
    for (const d of this.drops) d.graphics.destroy();
    this.drops = [];
    for (const m of this.minerals) m.destroy();
    this.minerals = [];
    this.shieldBubble?.destroy();
    this.shieldBubble = null;
    this.forceFieldBubble?.destroy();
    this.forceFieldBubble = null;
    this.thornsAura?.destroy();
    this.thornsAura = null;
    this.thornsAuraDrawn = false;
    this.chronoFieldRing?.destroy();
    this.chronoFieldRing = null;
    this.chronoFieldRingDrawn = false;
    // Drop any held expiry badge; the scene timer is cleared by Phaser on
    // shutdown, so only the state needs releasing (epic AC7).
    this._expiryBadge = null;
    this.hud?.destroy();
    this.hud = null;
    this.player?.destroy();
    this.player = null;
    this.boss?.destroy();
    this.boss = null;
    // A sweep still animating at teardown must not leave its bursts (or the
    // deferred reward/level finalisation) alive across sessions.
    this.miniBossSweepHandle?.destroy();
    this.miniBossSweepHandle = null;
    this.miniBossSweepTargets = [];
    this.miniBoss?.destroy();
    this.miniBoss = null;
    this.bannerText?.destroy();
    this.bannerText = null;
    this.waveTimerBar?.destroy();
    this.waveTimerBar = null;

    // Destroy any in-run victory celebration still alive on shutdown.
    for (const effect of this.victoryEffects) effect.destroy();
    this.victoryEffects = [];

    // Destroy a level-change warp still mid-flight at shutdown/restart so no
    // container or stale handle leaks into the next run (AC5 —
    // AH-0MVSEBW8L009O3JD).
    this._destroyBackgroundWarp();

    // Clear glide state so a stop/restart starts fresh (AH-0MUL15N63003PUDB).
    this.reanchor.reset();

    // Flush any buffered records so the run tail (run_end) reaches the sink
    // before the scene is torn down (AH-0MUY08VVQ007HSSH).
    void this.runTelemetry.flush();
  }

  // ── Frame loop ──────────────────────────────────────────────────

  update(_time: number, delta: number): void {
    this.tick(delta / 1000);
  }

  /**
   * One deterministic simulation step (seconds). Drives input → player
   * thrust, auto-fire, enemy formation movement and fire, bullet
   * lifecycles, collisions, power-up drops, and level transitions.
   */
  tick(dt: number): void {
    // Pause freeze (parent AH-0MU9LPZ0G0015292): while paused nothing
    // advances — enemies stop moving/firing, projectiles and timers
    // freeze, and the player is frozen and cannot be hit. Resuming
    // continues from this exact state with no time counted.
    if (this.paused) return;

    // A hold-full choice deferred by the mini-boss encounter opens here, on
    // the first free tick after the sweep/reward resolves (by then the
    // overlay that requested it has closed, so opening a fresh one is safe).
    this._flushPendingHoldFullChoice();

    // World slow-motion beat (parent AH-0MWW50H0B002U6XU, slice
    // AH-0MWWDJCPS0005UQB): during the teleport grow phase the deliberate
    // world consumers below run at ¼ speed via this composed factor. The shared
    // player step (`_tickPlayer`) applies the same factor internally to the
    // player's own physics/clocks and advances the teleport sequence at real
    // time; the tunnel/transit therefore never slow.
    const wdt = dt * this.teleportTimeScale();

    this.effectsRegistry.tick(wdt);
    this.hud?.refresh();

    // The announcement banner is transient: it always expires on its own
    // timer, even while enemies remain alive (AH-0MU7JTEMC006QPSN).
    this._advanceBanner(wdt);

    // Level/wave transition pause. Enemy spawning, enemy movement/fire and
    // enemy-based collisions are suspended, but carried-over asteroids
    // continue moving and are shootable/hitable (AH-0MU8TWF1H007OG2L).
    // The player stays in full control (input, physics and auto-fire)
    // and cannot be hit by enemy bullets during the pause
    // (AH-0MU7JTF9W008B8HW).
    const transitioning = this.transitionTimer > 0;
    if (transitioning) {
      this.transitionTimer = Math.max(0, this.transitionTimer - wdt);
      // The level-change warp advances from the scene's own tick so it stays
      // locked to the transition pause's schedule (AC2 —
      // AH-0MVSEBW8L009O3JD).
      this._advanceBackgroundWarp(wdt);
      // The transition banner is shown once at `_startTransition()`; its own
      // timer then governs how long it stays up, so it outlives the 1.5 s
      // pause and is no longer hidden when the transition completes
      // (AH-0MV8BQ75V005QNZ1).
      // Carried-over survivors stay active through the transition pause
      // (AH-0MUNS3ZQ1002DJ9S AC3): they keep their formation drift / their own
      // motion, keep firing, and remain shootable/hitable. `_moveEnemies`
      // handles both formation enemies and asteroids. Enemy bullets vs the
      // player stay suspended for the pause (AH-0MU7JTF9W008B8HW grace), so a
      // timed-out wave still gives the player the transition breather.
      this._moveEnemies(wdt);
      this._collectEnemyFire();
      this._handleCarriedSurvivorCollisions();
      // Between-waves mineral passes (AH-0MUX96GJF006CAZP, AC1/AC3): the
      // player and carried-over survivors keep collecting/absorbing minerals
      // through the transition breather, and the shared Mineral Scoop scoop keeps
      // attracting them. `true` bypasses the Phase Shift phase gate for the pause only
      // (AC2) — normal wave play still blocks phased collection (Q7).
      this._applyMineralScoop(this.minerals, wdt);
      this._handleMinerals(true);
      if (this.transitionTimer === 0) this._onTransitionComplete();
    } else {
      this._moveEnemies(wdt);
      this._collectEnemyFire();
      // Shared boss advance (AH-0MUII3E5E006A93F, AC1) — same ordering
      // relative to collisions as every gym. Advanced at the composed world
      // time scale so the boss (body, attack timers and pulse waves) slows with
      // the teleport grow beat exactly like the gyms (audit divergence,
      // AH-0MWW50H0B002U6XU).
      this._advanceBoss(wdt);
    }

    // Player input, thrust and auto-fire run in every phase, including the
    // wave/level transition pause.
    //
    // Human-like demo bot: sample the decision at a human reaction cadence
    // before the shared player step reads the input seam
    // (AH-0MUXXQ1MN002RXGB).
    this._advanceDemoBot(dt);
    // Shared player-control step (timers → multipliers → input → physics →
    // auto-fire) — identical in every scene (AH-0MUII39KX007YUQ0, AC1).
    this._tickPlayer(dt);
    // Advance the shared music state machine/duck timers after the beat clock
    // step (the player does not advance the scene clock a second time).
    this.tickCombatMusic(dt * 1000);

    this._advanceBullets(wdt);
    if (!transitioning) {
      // Automatic defence (Phase Shift / Teleport): feed live danger before
      // collision gating so a trigger this frame protects this frame
      // (parent AH-0MUIYX1EE008FVS8; AH-0MUZE4AIP009HZWC).
      this._updateAutoDefence(dt);
      // Advance the wormhole spawn animation first so an enemy that finishes
      // growing this frame is collidable on the same frame it becomes whole.
      this._updateSpawnAnimations(wdt);
      // Mineral Scoop attractor runs before the shared mineral collection
      // inside _handleCollisions, so a mineral pulled into the hull this frame
      // is collected this frame (parity with every gym).
      this._applyMineralScoop(this.minerals, wdt);
      this._handleCollisions();
      // Release any asteroid spawns whose planned time has passed — before
      // the timer advances so a wave-timeout cannot release the whole plan.
      this._releaseDueAsteroidSpawns();
      // Release any planned Harvester spawns (Levels 4–10 only) whose time
      // has passed; each is registered with the WaveManager so wave-clear
      // accounting stays correct (F6).
      this._releaseDueHarvesterSpawns();
      // Release any planned ghost-pursuer spawns whose time has passed
      // (AH-0MV01EH2U008XT3Q); each is registered with the WaveManager so the
      // wave neither clears early nor stalls.
      this._releaseDueGhostSpawns();
      // Release the planned Centipede chain whose time has passed
      // (AH-0MV01EJ92008ZZ86); every segment is registered with the
      // WaveManager so the wave neither clears early nor stalls.
      this._releaseDueCentipedeSpawn();
      // Release any planned Robotron homing-horde grunts whose time has passed
      // (AH-0MV01EKTL001NRE6); each is registered with the WaveManager so the
      // wave neither clears early nor stalls.
      this._releaseDueHordeSpawns();
      // Release any planned telegraphed orbital strikes whose time has passed
      // (AH-0MV01ENX00055CG1); non-blocking world hazards (never registered
      // with the WaveManager), like asteroids.
      this._releaseDueStrikeSpawns();
      // Release any planned Frogger lane-traffic hazards whose time has passed
      // (AH-0MV01EPM40008N8T); these are NOT registered with the WaveManager
      // (non-blocking world hazard, the Asteroid accounting).
      this._releaseDueLaneTrafficSpawns();
      this._advanceWaveTimer(wdt);
    }
    this._updateInvulnerability(wdt);
    this._updateVisuals();
    this._updatePhaseShiftJuice(wdt);
    this._updateDrops(wdt);
    this._refreshHudText();
    this._drawWaveTimer();
    // Per-tick telemetry last, so the recorded state matches the frame the
    // player actually saw (AH-0MUY08VVQ007HSSH). No-op when off.
    this._recordTelemetryTick();
  }

  /**
   * Advances the wormhole spawn animation for every spawning enemy.
   * When all enemies in the current wave have finished growing, the
   * wormhole closes and the spawn sequence is complete (AC1–AC4).
   */
  private _updateSpawnAnimations(dt: number): void {
    let anySpawning = false;
    for (const s of this.spawned) {
      if (!s.entity.isSpawning) continue;
      // One shared emergence step (AH-0MVNTY0700053T9E): the growth write is
      // absolute and the per-entity shimmer is layered on top in the same call,
      // so the game and every gym cannot drift on the shimmer.
      const stillGrowing = updateSpawnEmergence(
        s.entity as unknown as SpawnAnimatable,
        dt,
      );
      if (stillGrowing) {
        anySpawning = true;
      } else {
        s.entity.setSpawning(false);
      }
    }
    if (!anySpawning) this._wormhole.close(this.wormholeEffects);
  }

  /**
   * Test seam: immediately completes any in-progress wormhole spawn
   * animations without ticking the whole scene, so collision tests observe
   * fully-spawned enemies without advancing wave timers or asteroid spawns
   * (AH-0MURBER4L00821RR). Not used by gameplay.
   */
  finishSpawnAnimations(): void {
    for (const s of this.spawned) {
      if (!s.entity.isSpawning) continue;
      // Fast-forward past the wormhole-open delay + full growth.
      updateSpawnAnimation(s.entity as unknown as SpawnAnimatable, 10);
      s.entity.setSpawning(false);
    }
    this._wormhole.close(this.wormholeEffects);
  }

  // ── Wave spawning & progression ─────────────────────────────────

  /**
   * Spawns the enemies of the active wave in their formations. Public so
   * tests and the (future) boss integration can drive it deterministically.
   */
  spawnWave(): void {
    // Wave start drives the shared wave-combat music state (AH-0MVMH3B84007LT7Q
    // AC1/AC4): the core driver queues WAVE_COMBAT to the next bar boundary of
    // the shared beat clock, identically to the gym spawn path.
    this.notifyWaveStartForMusic();
    // Publish the live wave position for a generated-level capture driver
    // (AH-0MVE01EY0008QEVX AC3); dev builds only.
    this._publishRunProgress(false);
    // Plan the random offscreen asteroid spawns for this wave. Empty during
    // the boss encounter (see `planAsteroidSpawns`).
    this.planAsteroidSpawns();
    // Plan the rare Harvester spawns (Levels 4–10 only; empty elsewhere).
    this.planHarvesterSpawns();
    // Plan the Pac-Man ghost-pursuer group for waves that opted in
    // (AH-0MV01EH2U008XT3Q); empty for every other wave.
    this.planGhostSpawns();
    // Plan the Centipede chain for waves that opted in
    // (AH-0MV01EJ92008ZZ86); empty for every other wave.
    this.planCentipedeSpawn();
    // Plan the Robotron homing horde for waves that opted in
    // (AH-0MV01EKTL001NRE6); empty for every other wave.
    this.planHordeSpawns();
    // Plan the telegraphed orbital strikes for this wave (Missile Command
    // archetype, AH-0MV01ENX00055CG1); empty before wave 3.
    this.planStrikeSpawns();
    // Plan the Frogger lane traffic for this wave (AH-0MV01EPM40008N8T); it is
    // a non-blocking world hazard (the Asteroid accounting).
    this.planLaneTrafficSpawns();
    const spawns = this.waveManager.planSpawns(this.rng);
    this.combatMusicWaveEnemyBudget = spawns.length > 0 ? spawns.length : null;
    // Name the wave's elite in its opening cue (AH-0MWU666IS008JOR3 AC6).
    // Resolved from the authoritative spawn plan, so the announcement always
    // names the hull that actually spawns.
    this.waveEliteAnnouncement = resolveEliteWaveAnnouncement(spawns);
    // The formation is anchored relative to the wave portal; without a live
    // portal (no planned enemies) the plan is used unchanged.
    let anchoredSpawns: EnemySpawn[] = spawns;
    // Carry-over continuity (AH-0MV9FUG4J008OHKA): when the previous wave
    // timed out, its surviving formation enemies persist in place — resetting
    // the shared drift/march state below would re-anchor every survivor to its
    // spawn origin (a visible snap). Capture the carried survivors **before**
    // spawning the fresh wave so the just-spawned enemies are never mistaken
    // for carried ones.
    const carriedFormation = this.spawned.filter(
      (s) =>
        s.entity.alive &&
        !isNonBlockingHazard(s.enemyKey) &&
        s.enemyKey !== 'orbital-strike' &&
        !s.entity.setSeekTargets,
    );
    if (spawns.length > 0) {
      // Open the wave's wormhole at an independent position well away from
      // the player (current position and ~2 s trajectory), then anchor every
      // formation enemy relative to that portal — portal-relative offsets
      // instead of screen coordinates (AH-0MV8BR9Y70079TKC, AC1–AC5). The
      // shared controller closes any still-open previous wormhole first, so
      // a transition/timeout that began mid-spawn never strands a live one
      // (AC3 — AH-0MV9KHLV8006GMX6).
      const portal = this._resolveWavePortal(spawns);
      anchoredSpawns = anchorSpawnsToPortal(spawns, portal);
      // Every enemy of the wave emerges from the wave's portal and traverses
      // to its anchored formation position during the spawn window
      // (AH-0MV8BSMXC0097KLW, composed with AH-0MV8BR9Y70079TKC).
      this._wormhole.open(portal.x, portal.y, this.wormholeEffects);
      const wormholeOrigin = { x: portal.x, y: portal.y };
      for (const spawn of anchoredSpawns) this._spawnEnemy(spawn, wormholeOrigin);
      playSpawnSound();
    }

    // Whenever a formation survivor carries over, keep the continuing base so
    // survivors simply keep moving and the fresh wave's enemies join that base
    // (gym parity with `GymFormationScene.respawnWithCarriedSurvivors`). With
    // no carried formation survivors (a clean wipe), the base resets exactly
    // as before.
    if (carriedFormation.length === 0) {
      this.driftX = 0;
      this.driftDir = 1;
      this.reanchor.reset();
      this._resetMarchFormation(anchoredSpawns);
    } else {
      // Keep the continuous drift, its direction and the Diver anchor exactly
      // where they were — the fresh wave's enemies join the continuing base
      // (gym parity).
      const carriedMarch = carriedFormation.some((s) => s.march);
      if (!carriedMarch) {
        // No march block is being carried: a fresh march block (if this wave
        // has one) still starts at its configured origin, exactly as on a
        // clean start.
        this._resetMarchFormation(anchoredSpawns);
      }
      // When march survivors are carried, the continuing march state is kept
      // in full: fresh march spawns join the single rigid block (mirroring
      // the gym's carry-over respawn).
    }
    this._spawnMiniBossIfDue();
    this._startWaveTimer();
    this.runTelemetry.waveStart(
      this.waveManager.level,
      this.waveManager.waveNumber,
      this.waveManager.waveCount,
    );
    // The opening banner names the elite when this wave fields one (AC6).
    if (this.waveEliteAnnouncement) this._updateTransitionBanner();
  }

  /**
   * Spawns the level's mini-boss when the active wave is the level's flagged
   * mini-boss wave (epic AH-0MVCC8XSS007P01Z, AC1; wave 10 of the shipped
   * arcade levels, wave 5 of a hangar-war deployment AH-0MWDCBVQ700579WS).
   * Called from
   * {@link spawnWave} — i.e. once per wave/level transition — so the entity
   * appears as the mini-boss wave begins. Idempotent: an already-live entity
   * is never re-spawned.
   *
   * The entity is registered with the {@link WaveManager} as a gating spawn,
   * so the level clears only once the mini-boss **and** the wave's escorts
   * are destroyed (AC2). Its defeat then replays one destruction through the
   * shared wave state machine (see {@link _damageMiniBoss}).
   */
  private _spawnMiniBossIfDue(): void {
    if (!this.waveManager.miniBossActive) return;
    if (this.miniBoss?.alive) return;

    const level = this.waveManager.level;
    // One encounter per level: never re-register the gating spawn (a second
    // registration would require a second destruction and stall the wave).
    if (this.miniBossSpawnedLevel === level) return;
    this.miniBossSpawnedLevel = level;
    this.miniBoss = new MiniBoss(this, this.miniBossConfigFor(level));
    this.add.existing(this.miniBoss);
    // Gate the level on the mini-boss: the wave cannot clear (and the level
    // cannot advance) until this registration is itself destroyed.
    this.waveManager.registerDynamicSpawn(1);
    // No per-wave time limit applies to the encounter (like the final boss).
    this._hideWaveTimer();
  }

  /**
   * Builds the config for the active level's mini-boss (epic
   * AH-0MVCC8XSS007P01Z). The per-level bespoke design supplies identity,
   * patterns, minions and hit pool; a Hangar War deployment's profile is laid
   * over it so the encounter ends the deployment wearing the hex's colours and
   * demonstrating its grant (Rule 2).
   */
  protected miniBossConfigFor(level: number): MiniBossConfig {
    // The ten bespoke per-level designs are the single data source for the
    // encounter (AH-0MVCRBXSS008JSV0); the gym consumes the same helper.
    // The hit pool scales with the player's total permanent upgrade levels
    // (AH-0MVH87A3L004VOLD) so an upgraded ship faces a tougher encounter.
    const design = miniBossDesignForLevel(level);
    const spawn = {
      x: GAME_WIDTH / 2,
      y: GAME_HEIGHT / 2 - 80,
      formationOffset: { row: 0, col: 0 },
      rng: this.rng,
      hpPerPhase: scaledEncounterHp(design.hpPerPhase, this.getPlayerPowerScore()),
    };
    // A Hangar War deployment's mini-boss wears the hex profile the map
    // advertises and demonstrates the grant (Rule 2) through the same pure
    // mapping the gyms consume; the arcade run passes no profile and is
    // byte-for-byte unchanged (AH-0MWCOW5IO001KJ8D).
    const hexBoss = this.hexBossProfile;
    if (hexBoss !== null) {
      return hexMiniBossConfigForLevel(level, { ...spawn, profile: hexBoss });
    }
    return miniBossConfigForLevel(level, spawn);
  }

  /**
   * The run's firepower: the total permanent weapon + power-up levels
   * (AH-0MVH87A3L004VOLD). 0 on a fresh run. Used to scale the mini-boss and
   * final-boss hit pools.
   */
  getPlayerPowerScore(): number {
    return playerPowerScore(
      this.player?.getWeaponLevels() ?? [],
      this.player?.getPowerUpLevels() ?? [],
    );
  }

  /**
   * Chooses where the wave's wormhole opens (AH-0MV8BR9Y70079TKC).
   *
   * Derives the wave's formation extents from the planned spawns (single
   * source for `D_MIN = max(height, width)`), then runs the shared
   * {@link placeWavePortal} helper with the player's live position and
   * velocity. Uses the scene RNG so deterministic replays stay
   * deterministic. The portal is independent of any single enemy slot and
   * the whole formation is anchored relative to it (AC1–AC5).
   */
  private _resolveWavePortal(spawns: readonly EnemySpawn[]): PortalPoint {
    const movement = this.player?.getMovementState();
    return placeWavePortal({
      formation: formationExtents(spawns),
      anchor: formationCentre(spawns),
      playfield: { width: GAME_WIDTH, height: GAME_HEIGHT },
      player: movement
        ? { x: movement.x, y: movement.y, vx: movement.vx, vy: movement.vy }
        : null,
      rng: this.rng,
    });
  }

  /**
   * Instantiates one enemy from its spawn descriptor.
   *
   * @param origin - The wave's wormhole position when the enemy should emerge
   *   from the wormhole and traverse to its formation slot. When omitted (e.g.
   *   boss minions, which are not part of the wave's wormhole entry) the
   *   enemy is created in place with the growth animation only.
   */
  private _spawnEnemy(spawn: EnemySpawn, origin?: { x: number; y: number }): void {
    const cfg = loadEnemyConfig(spawn.enemyKey);
    // Elite elevation (AH-0MWU665XK000ZT4S): a plan-flagged spawn carries its
    // archetype's one bounded behaviour and authored bonus hit points. An
    // ordinary spawn of an elite-capable archetype stays neutral — the
    // elevation is per spawn, never per archetype.
    const elite: EliteSpawnModifiers | undefined =
      spawn.elite && cfg.eliteBehaviour
        ? { behaviour: cfg.eliteBehaviour, bonusHp: cfg.eliteBonusHp }
        : undefined;
    const entity = createEnemyFromConfig(
      this,
      cfg,
      origin?.x ?? spawn.x,
      origin?.y ?? spawn.y,
      spawn.offset,
      this.rng,
      // Force-field strength is resolved ONCE at spawn from the live run
      // level through the shared pure curve (epic AH-0MVJ8W4GE007OMNT AC4,
      // AH-0MVM8GXEF009883O) — never a hard-coded value and never the raw
      // config column. The level gym resolves the same curve at its launched
      // level (see `src/scenes/gym/GymLevel.ts`). An elite asks the shared
      // elite wrapper, which evaluates that identical curve and adds the
      // reinforced bonus (AH-0MWU665XK000ZT4S AC3).
      eliteForceFieldHits(elite?.behaviour, this.waveManager.level, cfg),
      elite,
    );
    entity.shootEnabled = spawn.shootEnabled;

    // ── Wormhole spawn animation (AC1–AC4) ────────────────────────
    // The enemy starts at 1 px and grows to its full scale over the
    // growth duration; while spawning it is protected from collisions.
    // Growth begins once the wormhole has finished opening. When the enemy
    // emerged from the wormhole it also traverses to its formation position
    // in lock-step with the growth animation (AH-0MV8BSMXC0097KLW).
    //
    // The destination rule is the shared seam (AH-0MVRMHQC9003VDNN): the
    // scene owns the live base below, `resolveSpawnTransitTarget` owns
    // "autonomous exemption → orbital live slot → grid offset". See
    // `src/scenes/core/spawnTransit.ts` for the rationale.
    const run = entity.movementPathRun;
    const freePath = isFreeMovementPathRun(run);
    const transitBase = (): SpawnTransitPoint => {
      // A free-path archetype anchors at its spawn base (no formation drift);
      // the shared seam adds its live path displacement on top.
      if (freePath) return { x: spawn.startX, y: spawn.startY };
      // Track the live formation slot so formation drift/march during the
      // transit is followed and the enemy lands exactly on it.
      const isMarch = cfg.formationKind === 'march';
      return {
        x:
          isMarch && this.marchState
            ? this.marchState.x
            : spawn.startX + this.driftX,
        y: isMarch && this.marchState ? this.marchState.y : spawn.startY,
      };
    };
    const transitInput = (base: SpawnTransitPoint): SpawnTransitInput => ({
      entity: entity as unknown as SpawnTransitEntity,
      transit: origin !== undefined,
      base,
      offset: spawn.offset,
      spacingX: spawn.spacingX,
      spacingY: spawn.spacingY,
    });
    // Resolved once up front so an exempt spawn (an autonomous mover, or an
    // in-place spawn with no origin) gets no destination function at all — a
    // destination would pin the entity to its emergence point.
    const transitTarget = resolveSpawnTransitTarget(transitInput(transitBase()));
    startSpawnAnimation(
      entity,
      entity.scaleX,
      WORMHOLE_OPEN_DURATION,
      transitTarget
        ? () =>
            resolveSpawnTransitTarget(transitInput(transitBase())) ??
            transitTarget
        : undefined,
    );
    entity.setSpawning(true);

    this.add.existing(entity);
    this.spawned.push({
      entity,
      enemyKey: spawn.enemyKey,
      startX: spawn.startX,
      startY: spawn.startY,
      spacingX: spawn.spacingX,
      spacingY: spawn.spacingY,
      march: cfg.formationKind === 'march',
    });
  }

  /**
   * Elite death behaviour — `splitter` children (AH-0MWU665XK000ZT4S AC2,
   * AH-0MWZERK75006FD3B).
   *
   * The shared `eliteMechanics` dispatcher has already decided *how many*,
   * *where* (within a few px of the wreck) and *at what speed*; this seam only
   * performs the shipped spawn: the child is built by the same
   * `createEnemyFromConfig` factory the wave and every dynamic spawner
   * (Harvester, ghost, horde, lane traffic) use, seeded with the burst the
   * dispatcher created, then appended to the live list and registered with the
   * `WaveManager` so it gates the wave. It runs on the lethal blow *before* the
   * elite's hull is hidden (the shared pre-destruction seam), so the player
   * sees the children shoot out of the doomed elite, and before the parent's
   * death is accounted, so the alive count never dips to zero in the gap and
   * the wave cannot clear early.
   *
   * Children are ordinary: no elite behaviour and no bonus hit points — their
   * field strength is the archetype's normal level curve. They stay fully
   * combat-ready during the burst (no immunity window), and the impulse is a
   * transient displacement, not a new movement class.
   */
  protected override spawnEliteSplitChild(
    enemy: EnemyEntity,
    spawn: EliteSplitSpawn,
  ): void {
    const parent = this.spawned.find(
      (candidate) => candidate.entity === enemy,
    );
    const enemyKey = parent?.enemyKey ?? enemy.archetype;
    const cfg = loadEnemyConfig(enemyKey);
    const x = enemy.x + spawn.offset.x;
    const y = enemy.y + spawn.offset.y;
    // Position the child at the wreck on the *next* frame too. The formation
    // pass recomputes every enemy from `startX + driftX`, and `enemy.x`
    // already includes the accumulated `driftX`; seeding `startX` with that
    // world x would add the drift a second time and teleport the children a
    // whole formation-width clear of the wreck (AH-0MWZERK75006FD3B).
    // Reusing the parent's own slot keeps the child at the death site.
    const child = createEnemyFromConfig(
      this,
      cfg,
      x,
      y,
      { row: 0, col: 0 },
      this.rng,
      enemyForceFieldHits(this.waveManager.level, cfg),
    );
    // A free-path child anchors at the wreck itself (no formation drift to
    // double-count); a tethered child keeps the parent's formation base so
    // the next frame's drift lands it on the death site (AH-0MYAIN24X003UT2E).
    const startX = isFreeMovementPathRun(child.movementPathRun)
      ? x
      : parent
        ? parent.startX + spawn.offset.x
        : x - this.driftX;
    child.shootEnabled = enemy.shootEnabled;
    child.setEliteSplitBurst(spawn.burst);
    this.add.existing(child);
    this.spawned.push({
      entity: child,
      enemyKey,
      startX,
      startY: y,
      spacingX: 0,
      spacingY: 0,
    });
    // Counted wave enemy (parent AC3): registered before the parent's death
    // reaches `WaveManager.onEnemyDestroyed`.
    this.waveManager.registerDynamicSpawn(1);
  }

  /**
   * Elite death behaviour — `volatile` radial burst (AH-0MWU665XK000ZT4S AC4).
   *
   * The shared dispatcher owns the fan; this seam creates each shot through
   * the scene's shared enemy-bullet path (`spawnEnemyBullet` → `createBullet`),
   * so the burst is an ordinary player-damaging enemy bullet handled by the
   * shared collision pass — never a VFX-only copy. The shots carry the hull's
   * own bullet colour and the module's short lethal lifetime.
   */
  protected override spawnEliteVolatileBullet(
    enemy: EnemyEntity,
    shot: EliteBurstShot,
  ): void {
    this.spawnEnemyBullet(
      enemy.x,
      enemy.y,
      shot.vx,
      shot.vy,
      enemy.bulletColor,
      ELITE_VOLATILE_BURST_LIFETIME,
    );
  }

  /**
   * Initialises (or clears) the shared march-formation state for a wave
   * (Space Invaders archetype, AH-0MV01EDZS0005R20).
   *
   * A wave may contain at most one march block — the block is a single rigid
   * body, so it marches as one unit. The block's arena-edge bounds are derived
   * from its widest column and the group spacing, matching the gym's
   * `_marchBounds` calculation so the game and gym cannot diverge. A wave with
   * no march spawns clears the state and keeps the legacy continuous drift.
   */
  private _resetMarchFormation(spawns: EnemySpawn[]): void {
    const marchSpawns = spawns.filter(
      (spawn) => loadEnemyConfig(spawn.enemyKey).formationKind === 'march',
    );
    if (marchSpawns.length === 0) {
      this.marchState = null;
      this.marchOptions = null;
      return;
    }

    const first = marchSpawns[0];
    const cfg = loadEnemyConfig(first.enemyKey);
    const maxAbsCol = marchSpawns.reduce(
      (max, spawn) => Math.max(max, Math.abs(spawn.offset.col)),
      0,
    );
    const bounds = computeMarchBounds(maxAbsCol * first.spacingX, GAME_WIDTH);
    this.marchState = createMarchState(first.startX, first.startY, 1);
    this.marchOptions = {
      step: cfg.marchStep ?? DEFAULT_MARCH_STEP,
      drop: cfg.marchDrop ?? DEFAULT_MARCH_DROP,
      referenceSpeed: cfg.driftSpeed,
      minX: bounds.minX,
      maxX: bounds.maxX,
      initialCount: marchSpawns.length,
    };
  }

  /**
   * Plans the random offscreen asteroid spawns for the active regular wave
   * (AH-0MUGCNZNE002D7QJ). Called once per wave from `spawnWave()` so the
   * scene rng stream advances only at wave boundaries. Outside a regular
   * wave — before `beginGame()`, during or after the boss encounter — the
   * plan is cleared and no asteroids spawn.
   */
  planAsteroidSpawns(): void {
    const wm = this.waveManager;
    if (
      !this.asteroidSpawnerEnabled ||
      !wm.currentWave() ||
      wm.bossTriggered ||
      wm.bossActive ||
      wm.bossDefeated
    ) {
      this.asteroidHazard.reset();
      return;
    }
    this.asteroidHazard.plan(
      wm.globalWaveIndex,
      GAME_WIDTH,
      GAME_HEIGHT,
      WAVE_TIME_LIMIT_SECONDS,
      this.rng,
    );
  }

  /**
   * Releases every planned asteroid spawn whose scheduled time has passed.
   * Runs only during the regular wave phase (never during a transition,
   * pause or boss encounter) and stops at the first not-yet-due event — the
   * plan is time-ordered.
   */
  private _releaseDueAsteroidSpawns(): void {
    const wm = this.waveManager;
    if (
      !this.waveTimerActive ||
      !wm.currentWave() ||
      wm.bossTriggered ||
      wm.bossActive ||
      wm.bossDefeated
    ) {
      return;
    }
    const elapsed = WAVE_TIME_LIMIT_SECONDS - this.waveTimer;
    this.asteroidHazard.releaseDue(elapsed, (event) =>
      this._spawnScheduledAsteroid(event),
    );
  }

  /**
   * Spawns one planned asteroid at its offscreen position with the planned
   * inward velocity. Asteroids are NOT registered with the WaveManager
   * (AH-0MUJM746P000QAEO): they do not gate wave completion, and they persist
   * in the field across wave and level transitions.
   */
  private _spawnScheduledAsteroid(event: SpawnEvent): void {
    const entity = createAsteroidFromEvent(this, event, this.rng);
    this.spawned.push({
      entity,
      enemyKey: 'asteroid',
      startX: 0,
      startY: 0,
      spacingX: 0,
      spacingY: 0,
    });
  }

  /**
   * Plans the telegraphed orbital strikes for the active regular wave
   * (Missile Command archetype, AH-0MV01ENX00055CG1). Called once per wave
   * from `spawnWave()` so the scene rng stream advances only at wave
   * boundaries. Outside a regular wave — before `beginGame()`, during or
   * after the boss encounter — the plan is cleared and no strikes spawn.
   */
  planStrikeSpawns(): void {
    const wm = this.waveManager;
    if (
      !this.orbitalStrikeSpawnerEnabled ||
      !wm.currentWave() ||
      wm.bossTriggered ||
      wm.bossActive ||
      wm.bossDefeated
    ) {
      this.pendingStrikeSpawns = [];
      this.strikesSpawnedThisWave = 0;
      return;
    }
    const player = this.getPlayer();
    // Shared planner (D3, docs/GYM_PARITY.md) — the same plan the level gym
    // builds for a launched campaign wave.
    this.pendingStrikeSpawns = planStrikeWaveSpawns(
      wm.globalWaveIndex,
      player?.x ?? GAME_WIDTH / 2,
      player?.y ?? GAME_HEIGHT / 2,
      this.rng,
    );
    this.strikesSpawnedThisWave = 0;
  }

  /**
   * Releases every planned orbital strike whose scheduled time has passed.
   * Runs only during the regular wave phase (never during a transition,
   * pause or boss encounter) and stops at the first not-yet-due event — the
   * plan is time-ordered.
   */
  private _releaseDueStrikeSpawns(): void {
    const wm = this.waveManager;
    if (
      !this.waveTimerActive ||
      !wm.currentWave() ||
      wm.bossTriggered ||
      wm.bossActive ||
      wm.bossDefeated
    ) {
      return;
    }
    const elapsed = WAVE_TIME_LIMIT_SECONDS - this.waveTimer;
    this.strikesSpawnedThisWave = releaseDueSpawns(
      this.pendingStrikeSpawns,
      this.strikesSpawnedThisWave,
      elapsed,
      (event) => this._spawnScheduledStrike(event),
    );
  }

  /**
   * Spawns one planned orbital strike at its impact point. Like asteroids,
   * strikes are NOT registered with the WaveManager (AH-0MV01ENX00055CG1):
   * they are non-blocking world hazards and never gate wave completion.
   * Their radial detonation burst is routed through the shared enemy-bullet
   * path so it can damage the player, but it never touches other enemies.
   */
  private _spawnScheduledStrike(event: StrikeSpawnEvent): void {
    const entity = new OrbitalStrike(this, {
      x: event.x,
      y: event.y,
      formationOffset: { row: 0, col: 0 },
      rng: this.rng,
    });
    this.add.existing(entity);
    entity.initStrike(event.x, event.y, event.burstCount, this.rng);
    this.spawned.push({
      entity,
      enemyKey: 'orbital-strike',
      startX: event.x,
      startY: event.y,
      spacingX: 0,
      spacingY: 0,
    });
  }

  /**
   * Plans the rare Harvester spawns for the active regular wave. Only
   * Levels 4–10 are eligible; Levels 1–3 and the boss encounter produce no
   * plan. Called once per wave from `spawnWave()` so the scene rng stream
   * advances only at wave boundaries (F6).
   */
  planHarvesterSpawns(): void {
    const wm = this.waveManager;
    if (
      !this.asteroidSpawnerEnabled ||
      !wm.currentWave() ||
      wm.bossTriggered ||
      wm.bossActive ||
      wm.bossDefeated
    ) {
      this.pendingHarvesterSpawns = [];
      this.harvestersSpawnedThisWave = 0;
      return;
    }
    this.pendingHarvesterSpawns = computeHarvesterSpawns(
      wm.currentLevel()?.level ?? 0,
      GAME_WIDTH,
      GAME_HEIGHT,
      WAVE_TIME_LIMIT_SECONDS,
      this.rng,
    );
    this.harvestersSpawnedThisWave = 0;
  }

  /**
   * Releases every planned Harvester spawn whose scheduled time has passed.
   * Runs only during the regular wave phase (never during a transition,
   * pause or boss encounter) and stops at the first not-yet-due event — the
   * plan is time-ordered.
   */
  private _releaseDueHarvesterSpawns(): void {
    const wm = this.waveManager;
    if (
      !this.waveTimerActive ||
      !wm.currentWave() ||
      wm.bossTriggered ||
      wm.bossActive ||
      wm.bossDefeated
    ) {
      return;
    }
    const elapsed = WAVE_TIME_LIMIT_SECONDS - this.waveTimer;
    while (this.harvestersSpawnedThisWave < this.pendingHarvesterSpawns.length) {
      const event = this.pendingHarvesterSpawns[this.harvestersSpawnedThisWave];
      if (elapsed + 1e-9 < event.timeSeconds) break;
      this._spawnScheduledHarvester(event);
      this.harvestersSpawnedThisWave += 1;
    }
  }

  /**
   * Spawns one planned Harvester at its position and registers it with the
   * WaveManager so the wave's alive count tracks it. Unlike asteroids, a
   * Harvester holds station when no mineral is present, so it must be
   * wave-accounted (the wave neither clears early nor stalls) — hence the
   * on-screen placement in the planner.
   */
  private _spawnScheduledHarvester(event: HarvesterSpawnEvent): void {
    const cfg = loadEnemyConfig('harvester');
    const entity = createEnemyFromConfig(
      this,
      cfg,
      event.x,
      event.y,
      { row: 0, col: 0 },
      this.rng,
      // Same shared curve as `_spawnEnemy`: a heavy archetype scheduled
      // mid-wave is shielded exactly like a formation-spawned one at the
      // same run level (AH-0MVM8GXEF009883O).
      enemyForceFieldHits(this.waveManager.level, cfg),
    );
    this.add.existing(entity);
    this.spawned.push({
      entity,
      enemyKey: 'harvester',
      startX: event.x,
      startY: event.y,
      spacingX: 0,
      spacingY: 0,
    });
    this.waveManager.registerDynamicSpawn(1);
  }

  /**
   * Plans the Pac-Man ghost-pursuer group for the active regular wave
   * (classic-arcade archetype, AH-0MV01EH2U008XT3Q). Only waves that opt in
   * with `ghosts: true` produce a plan; Levels/campaign data that do not
   * opt in are unchanged. Called once per wave from `spawnWave()` so the
   * scene rng stream advances only at wave boundaries.
   */
  planGhostSpawns(): void {
    const wm = this.waveManager;
    if (
      !this.ghostSpawnerEnabled ||
      wm.currentWave()?.ghosts !== true ||
      wm.bossTriggered ||
      wm.bossActive ||
      wm.bossDefeated
    ) {
      this.pendingGhostSpawns = [];
      this.ghostsSpawnedThisWave = 0;
      return;
    }
    this.pendingGhostSpawns = planGhostWaveSpawns(this.rng);
    this.ghostsSpawnedThisWave = 0;
  }

  /**
   * Releases every planned ghost spawn whose scheduled time has passed. Runs
   * only during the regular wave phase (never during a transition, pause or
   * boss encounter) and stops at the first not-yet-due event — the plan is
   * time-ordered.
   */
  private _releaseDueGhostSpawns(): void {
    const wm = this.waveManager;
    if (
      !this.waveTimerActive ||
      !wm.currentWave() ||
      wm.bossTriggered ||
      wm.bossActive ||
      wm.bossDefeated
    ) {
      return;
    }
    const elapsed = WAVE_TIME_LIMIT_SECONDS - this.waveTimer;
    this.ghostsSpawnedThisWave = releaseDueSpawns(
      this.pendingGhostSpawns,
      this.ghostsSpawnedThisWave,
      elapsed,
      (event) => this._spawnScheduledGhost(event),
    );
  }

  /**
   * Spawns one planned ghost at its position and registers it with the
   * WaveManager so the wave's alive count tracks it. Ghosts are placed
   * on-screen by the planner, so they are always reachable and never stall
   * wave completion.
   */
  private _spawnScheduledGhost(event: GhostSpawnEvent): void {
    const cfg = loadEnemyConfig(event.enemyKey);
    const entity = createEnemyFromConfig(
      this,
      cfg,
      event.x,
      event.y,
      { row: 0, col: 0 },
      this.rng,
      enemyForceFieldHits(this.waveManager.level, cfg),
    );
    this.add.existing(entity);
    this.spawned.push({
      entity,
      enemyKey: event.enemyKey,
      startX: event.x,
      startY: event.y,
      spacingX: 0,
      spacingY: 0,
    });
    this.waveManager.registerDynamicSpawn(1);
  }

  /**
   * Plans the Centipede chain for the active regular wave (classic-arcade
   * archetype, AH-0MV01EJ92008ZZ86). Only waves that opt in with
   * `centipede: true` produce a plan; every other wave is unchanged. Called
   * once per wave from `spawnWave()` so the scene rng stream advances only at
   * wave boundaries.
   */
  planCentipedeSpawn(): void {
    const wm = this.waveManager;
    if (
      !this.centipedeSpawnerEnabled ||
      wm.currentWave()?.centipede !== true ||
      wm.bossTriggered ||
      wm.bossActive ||
      wm.bossDefeated
    ) {
      this.pendingCentipedeSpawn = null;
      this.centipedeSpawnedThisWave = false;
      return;
    }
    this.pendingCentipedeSpawn = planCentipedeWaveSpawn(this.rng);
    this.centipedeSpawnedThisWave = false;
  }

  /**
   * Releases the planned Centipede chain once its scheduled time has passed.
   * Runs only during the regular wave phase (never during a transition, pause
   * or boss encounter).
   */
  private _releaseDueCentipedeSpawn(): void {
    const wm = this.waveManager;
    if (
      !this.waveTimerActive ||
      !wm.currentWave() ||
      wm.bossTriggered ||
      wm.bossActive ||
      wm.bossDefeated ||
      this.centipedeSpawnedThisWave ||
      !this.pendingCentipedeSpawn
    ) {
      return;
    }
    const elapsed = WAVE_TIME_LIMIT_SECONDS - this.waveTimer;
    const released = releaseDueSpawns(
      [this.pendingCentipedeSpawn],
      this.centipedeSpawnedThisWave ? 1 : 0,
      elapsed,
      (event) => this._spawnScheduledCentipede(event),
    );
    this.centipedeSpawnedThisWave = released > 0;
  }

  /**
   * Spawns the planned Centipede chain: one shared `CentipedeChain` and one
   * `Centipede` entity per segment. Every segment is registered with the
   * `WaveManager` so the wave neither clears early nor stalls while any
   * segment is alive (the Harvester/Ghost invariant; unlike Asteroids).
   */
  private _spawnScheduledCentipede(event: CentipedeSpawnEvent): void {
    const arena = centipedeArena(GAME_WIDTH, GAME_HEIGHT);
    const chain = new CentipedeChain({
      startX: event.x,
      startY: event.y,
      arena,
      segmentCount: event.segmentCount,
      spacing: CENTIPEDE_SEGMENT_SPACING,
      lateralSpeed: CENTIPEDE_LATERAL_SPEED,
      descentSpeed: CENTIPEDE_DESCENT_SPEED,
      initialDir: event.dir,
    });
    for (let id = 0; id < event.segmentCount; id++) {
      const segment = chain.segment(id);
      const entity = new Centipede(this, {
        x: segment?.x ?? event.x,
        y: segment?.y ?? event.y,
        formationOffset: { row: 0, col: id },
        chain,
        segmentId: id,
        rng: this.rng,
      });
      this.add.existing(entity);
      this.spawned.push({
        entity,
        enemyKey: CENTIPEDE_ENEMY_KEY,
        startX: event.x,
        startY: event.y,
        spacingX: 0,
        spacingY: 0,
      });
      this.waveManager.registerDynamicSpawn(1);
    }
  }

  /**
   * Plans the Robotron homing horde for the active regular wave
   * (classic-arcade archetype, AH-0MV01EKTL001NRE6). Only waves that opt in
   * with `horde: true` produce a plan; every other wave is unchanged. The
   * horde size, group size, spawn cadence and homing speed are all
   * data-driven (the `grunt` CSV row). Called once per wave from `spawnWave()`
   * so the scene rng stream advances only at wave boundaries.
   */
  planHordeSpawns(): void {
    const wm = this.waveManager;
    if (
      !this.hordeSpawnerEnabled ||
      wm.currentWave()?.horde !== true ||
      wm.bossTriggered ||
      wm.bossActive ||
      wm.bossDefeated
    ) {
      this.pendingHordeSpawns = [];
      this.hordeSpawnedThisWave = 0;
      return;
    }
    this.pendingHordeSpawns = planHordeWaveSpawns(this.rng);
    this.hordeSpawnedThisWave = 0;
  }

  /**
   * Releases every planned horde grunt whose scheduled time has passed. Runs
   * only during the regular wave phase (never during a transition, pause or
   * boss encounter) and stops at the first not-yet-due event — the plan is
   * time-ordered.
   */
  private _releaseDueHordeSpawns(): void {
    const wm = this.waveManager;
    if (
      !this.waveTimerActive ||
      !wm.currentWave() ||
      wm.bossTriggered ||
      wm.bossActive ||
      wm.bossDefeated
    ) {
      return;
    }
    const elapsed = WAVE_TIME_LIMIT_SECONDS - this.waveTimer;
    this.hordeSpawnedThisWave = releaseDueSpawns(
      this.pendingHordeSpawns,
      this.hordeSpawnedThisWave,
      elapsed,
      (event) => this._spawnScheduledHorde(event),
    );
  }

  /**
   * Spawns one planned grunt on its arena edge and registers it with the
   * `WaveManager` so the wave neither clears early nor stalls while the horde
   * is alive. Grunts are placed inside the play area by the planner, so they
   * are always reachable.
   */
  private _spawnScheduledHorde(event: HordeSpawnEvent): void {
    const cfg = loadEnemyConfig(event.enemyKey);
    const entity = createEnemyFromConfig(
      this,
      cfg,
      event.x,
      event.y,
      { row: 0, col: 0 },
      this.rng,
      enemyForceFieldHits(this.waveManager.level, cfg),
    );
    this.add.existing(entity);
    this.spawned.push({
      entity,
      enemyKey: event.enemyKey,
      startX: event.x,
      startY: event.y,
      spacingX: 0,
      spacingY: 0,
    });
    this.waveManager.registerDynamicSpawn(1);
  }

  /**
   * Plans the Frogger lane-traffic hazards for the active regular wave
   * (classic-arcade archetype, AH-0MV01EPM40008N8T). Only waves that opt in
   * with `laneTraffic: true` produce a plan; every other wave is unchanged, so
   * the shipped campaign is untouched. The lane count, per-lane count, speed
   * and spacing are all data-driven (the `lane-traffic` CSV row). Called once
   * per wave from `spawnWave()` so the scene rng stream advances only at wave
   * boundaries.
   *
   * Lane traffic is a non-blocking world hazard (Asteroid accounting), so the
   * plan is spawned directly and never registered with the `WaveManager`.
   */
  planLaneTrafficSpawns(): void {
    const wm = this.waveManager;
    if (
      !this.laneTrafficSpawnerEnabled ||
      wm.currentWave()?.laneTraffic !== true ||
      wm.bossTriggered ||
      wm.bossActive ||
      wm.bossDefeated
    ) {
      this.pendingLaneTrafficSpawns = [];
      this.laneTrafficSpawnedThisWave = 0;
      return;
    }
    this.pendingLaneTrafficSpawns = planLaneTrafficWaveSpawns(this.rng);
    this.laneTrafficSpawnedThisWave = 0;
  }

  /**
   * Releases every planned lane-traffic hazard whose scheduled time has
   * passed. Runs only during the regular wave phase (never during a
   * transition, pause or boss encounter) and stops at the first not-yet-due
   * event — the plan is time-ordered.
   */
  private _releaseDueLaneTrafficSpawns(): void {
    const wm = this.waveManager;
    if (
      !this.waveTimerActive ||
      !wm.currentWave() ||
      wm.bossTriggered ||
      wm.bossActive ||
      wm.bossDefeated
    ) {
      return;
    }
    const elapsed = WAVE_TIME_LIMIT_SECONDS - this.waveTimer;
    this.laneTrafficSpawnedThisWave = releaseDueSpawns(
      this.pendingLaneTrafficSpawns,
      this.laneTrafficSpawnedThisWave,
      elapsed,
      (event) => this._spawnScheduledLaneTraffic(event),
    );
  }

  /**
   * Spawns one planned lane-traffic hazard at its lane position and velocity.
   * Lane traffic is NOT registered with the WaveManager
   * (AH-0MV01EPM40008N8T): it is a non-blocking world hazard (the Asteroid
   * accounting), so it can never stall or prematurely clear a wave.
   */
  private _spawnScheduledLaneTraffic(event: LaneTrafficSpawnEvent): void {
    const cfg = loadEnemyConfig(event.enemyKey);
    const entity = new LaneTraffic(this, {
      x: event.x,
      y: event.y,
      formationOffset: { row: 0, col: 0 },
      vx: event.vx,
      size: cfg.size,
      color: cfg.color,
      health: cfg.health,
      rng: this.rng,
      // Lane traffic never shields in the authored campaign (start level 0);
      // the same shared curve still resolves the run level here so every
      // game spawn seam is uniform (AH-0MVM8GXEF009883O).
      forceFieldHits: enemyForceFieldHits(this.waveManager.level, cfg),
    });
    this.add.existing(entity);
    this.spawned.push({
      entity,
      enemyKey: event.enemyKey,
      startX: event.x,
      startY: event.y,
      spacingX: 0,
      spacingY: 0,
    });
  }

  /** Advances formation drift and repositions every live enemy. */
  private _moveEnemies(dt: number): void {
    // Formation drift advances unconditionally — no entity can freeze it (the
    // obsolete formation-hold seam was removed in AH-0MUAYB957002EMYV).
    this.driftX += this.driftDir * FORMATION_DRIFT_SPEED * dt;
    if (this.driftX > FORMATION_DRIFT_RANGE) {
      this.driftX = FORMATION_DRIFT_RANGE;
      this.driftDir = -1;
    } else if (this.driftX < 0) {
      this.driftX = 0;
      this.driftDir = 1;
    }

    // Advance the shared march block for this wave (Space Invaders archetype,
    // AH-0MV01EDZS0005R20): the same pure step/reverse/drop/speed-up policy the
    // gym runs. The block's cadence scales with its live alive count.
    if (this.marchState && this.marchOptions) {
      const alive = this.spawned.reduce(
        (count, spawn) => count + (spawn.march && spawn.entity.alive ? 1 : 0),
        0,
      );
      this.marchState = advanceMarch(
        this.marchState,
        dt,
        alive,
        this.marchOptions,
      );
    }

    // Diver re-anchor (GDD §4.1 — E2): if a Diver's attack finished, re-base
    // the whole unit so its slot lands on the attack end. Applied after the
    // drift and before positioning so every enemy uses the new origin in the
    // same frame.
    const reanchorApplied = this._applyFormationReanchor();

    // Live mineral-seek: push the scene's live mineral field so roaming
    // seekers (Harvester) steer toward the nearest live mineral — the same
    // shared helper the gyms call (AH-0MV5SDNI2008RWQ2). The seeker advances
    // its own motion in the loop below. The live list is the scene's reused
    // snapshot buffer, so the per-frame push allocates nothing
    // (AH-0MVXV0F0Y004NENT).
    pushSeekTargets(this._collectAliveEnemies(), this.minerals);

    // The formation-positioned enemies of this frame — the shared
    // post-motion wrap runs over exactly these bodies once the positioning
    // pass (and any re-anchor glide) has finished. Self-moving entities
    // (hazards, orbital strikes, roaming seekers) keep their own existing
    // four-edge wrap and are deliberately not re-wrapped here: an
    // `enterFromOffscreen` asteroid must stay outside the viewport until it
    // has drifted in (AH-0MUDYS2SZ004H123), which a second seam would undo.
    // The buffer is the scene's reused scratch (AH-0MVXV0F0Y004NENT), refilled
    // in order so the shared wrap sees exactly the same list as before.
    const positioned = this.positionedScratch;
    positioned.length = 0;

    for (const s of this.spawned) {
      if (!s.entity.alive) continue;
      // Non-blocking world hazards (Asteroid, Frogger lane traffic) advance
      // their own constant-velocity motion with four-edge wrap (never
      // formation drift).
      if (isNonBlockingHazard(s.enemyKey)) {
        s.entity.updatePosition?.(dt);
        continue;
      }
      // Orbital strikes run their own telegraph → fall → detonate lifecycle
      // (Missile Command archetype, AH-0MV01ENX00055CG1); they are not
      // formation-positioned. Their radial detonation burst is hoisted into
      // the shared enemy-bullet path here — at detonation time, before the
      // destroyed entity is skipped — so it can damage the player while never
      // touching other enemies.
      if (s.enemyKey === 'orbital-strike') {
        const strike = s.entity as OrbitalStrike;
        strike.update(dt);
        const burst = strike.getBurstBullets();
        if (burst.length > 0) {
          this.enemyBullets.push(...burst);
          strike.clearBurstBullets();
        }
        continue;
      }
      // Roaming seekers (Harvester) advance their own motion — the scene's
      // live mineral field was pushed above by the shared helper (F4 parity).
      if (s.entity.setSeekTargets) {
        s.entity.updatePosition?.(dt);
        continue;
      }
      // Only Divers ride the Diver re-anchor offset; every other enemy uses
      // the drift alone and therefore stays where it is when a Diver
      // re-anchors (AC5, AH-0MUL15N63003PUDB).
      const isDiver = s.entity.consumeFormationReanchor != null;
      // March-block enemies are positioned from the shared march state (which
      // already carries the drop); every other enemy keeps the global drift.
      const formationBaseX =
        s.march && this.marchState ? this.marchState.x : s.startX + this.driftX;
      const formationBaseY =
        s.march && this.marchState ? this.marchState.y : s.startY;
      // A splitter elite's child leaves the wreck at speed and settles back
      // into ordinary movement (AH-0MWZERK75006FD3B). The shared stepper owns
      // the geometry; the offset is added to the slot derived above, so no
      // archetype needs a burst-aware movement path.
      const burst = stepEliteSplitBurst(s.entity.eliteSplitBurst, dt);
      // Shared movement-path layer (AH-0MXCE29Y80029ADH): the entity's path
      // run is stepped by the one shared seam and layered on top of the base
      // the shared anchor rule resolves — free-path archetypes anchor at their
      // spawn base (the formation `driftX` slide is dropped for them),
      // tethered paths keep the drifting formation base (AH-0MYAIN24X003UT2E).
      // `advanceMovementPath` returns the run object itself (or the frozen
      // zero offset when there is no path), so the hot loop allocates nothing.
      const run = s.entity.movementPathRun;
      const base = resolveMovementPathBase(
        run,
        formationBaseX,
        formationBaseY,
        s.startX - (run?.initialX ?? 0),
        s.startY - (run?.initialY ?? 0),
        this.pathBaseScratch,
      );
      const pathOffset = advanceMovementPath(run, dt);
      s.entity.applyFormationPosition(
        base.x + (isDiver ? this.reanchor.anchorX : 0) + burst.x + pathOffset.x,
        base.y + (isDiver ? this.reanchor.anchorY : 0) + burst.y + pathOffset.y,
        dt,
        s.spacingX,
        s.spacingY,
      );
      positioned.push(s.entity);
    }

    // If a re-anchor fired (now or on an earlier frame), ease the Divers from
    // their old positions to the live (drifting) slot (AH-0MUL15N63003PUDB).
    // The shared controller owns the rule (D2, docs/GYM_PARITY.md).
    this.reanchor.afterPositioning(dt, reanchorApplied);

    // Shared post-motion edge wrap (AH-0MVKXBWDY008R0YH, parent
    // AH-0MV9G3DZ9003P7P8 AC3): the one seam the game and every gym run.
    // Wrap-aware enemies cross the seam to the opposite edge (position only —
    // velocity/heading preserved); `march` and `centipede` carry
    // `wrapAware: false` and keep their bounded, wall-respecting behaviour.
    applyPostMotionWrapAll(positioned, PLAYFIELD_WORLD);
  }

  /**
   * Rebuilds the scene's live-enemy snapshot in place and returns it.
   *
   * The shared targeting helpers take a readonly list, so the previous
   * `this.spawned.filter(...).map(...)` built a fresh array per frame per push.
   * This buffer is reused instead (AH-0MVXV0F0Y004NENT); membership and order
   * are exactly what the filter+map produced — alive spawns, spawn order — and
   * it is only read inside the call that refreshed it.
   */
  private _collectAliveEnemies(): EnemyEntity[] {
    const alive = this.aliveEnemyScratch;
    alive.length = 0;
    for (const spawn of this.spawned) {
      if (spawn.entity.alive) alive.push(spawn.entity);
    }
    return alive;
  }

  /**
   * Consumes any pending enemy re-anchor requests and shifts the Diver-group
   * anchor so the requesting Diver's slot lands on its attack end. The rule is
   * the shared `FormationReanchorController` (D2, docs/GYM_PARITY.md) — the
   * most recent request wins when Divers are desynchronised, and only the
   * Divers glide to their new slots. Every other enemy stays where it is
   * (producer review, AH-0MUL15N63003PUDB).
   *
   * The candidate list and its wrapper objects are pooled on the scene
   * (AH-0MVXV0F0Y004NENT): `apply()` reads them synchronously and retains only
   * the entities, so refilling the same wrappers per frame is equivalent to
   * the fresh `filter().map()` list it replaces — same candidates, same order.
   *
   * @returns `true` if a re-anchor was applied (and the glide was begun),
   *   `false` otherwise.
   */
  private _applyFormationReanchor(): boolean {
    const candidates = this.reanchorCandidates;
    let count = 0;
    for (const spawn of this.spawned) {
      const { entity } = spawn;
      if (!entity.alive || entity.consumeFormationReanchor == null) continue;
      // Reuse the pooled wrapper at this slot, creating it on first use.
      let candidate = candidates[count];
      if (candidate === undefined) {
        candidate = {
          entity: entity as unknown as FormationReanchorCandidate['entity'],
          originX: 0,
          originY: 0,
          spacingX: 0,
          spacingY: 0,
        };
        candidates[count] = candidate;
      }
      candidate.entity = entity as unknown as FormationReanchorCandidate['entity'];
      candidate.originX = spawn.startX + this.driftX;
      candidate.originY = spawn.startY;
      candidate.spacingX = spawn.spacingX;
      candidate.spacingY = spawn.spacingY;
      count += 1;
    }
    // Truncate to this frame's candidate count: `apply()` iterates the whole
    // array, so a stale wrapper must never reach the controller. The dropped
    // wrappers are re-created only if Divers reappear (a one-off, not a
    // per-frame cost).
    candidates.length = count;
    return this.reanchor.apply(candidates);
  }

  /**
   * Handles a wave/level/boss transition after an enemy death.
   */
  private _advanceAfterKill(): void {
    this._handleWaveEvent(this.waveManager.onEnemyDestroyed());
  }

  /**
   * Reacts to a {@link WaveEvent} from the shared wave state machine. Split
   * out of {@link _advanceAfterKill} so the mini-boss defeat path
   * ({@link _damageMiniBoss}) replays exactly the same transition handling
   * as an ordinary enemy death.
   */
  private _handleWaveEvent(event: WaveEvent): void {
    switch (event) {
      case 'continue':
        return;
      case 'waveCleared':
        this.runTelemetry.waveCleared(
          this.waveManager.level,
          this.waveManager.waveNumber,
        );
        this._startTransition();
        return;
      case 'levelCleared':
        this._onLevelCleared();
        return;
      case 'bossTriggered':
        this.runTelemetry.bossTriggered();
        this.onBossTriggered();
        return;
      case 'gameComplete':
        return;
    }
  }

  /**
   * Begins the brief pause before the next wave/level spawns.
   *
   * A level change (`levelChanged` true) additionally swaps the backdrop to
   * the incoming level and starts the one-shot hyperspace warp; wave-cleared
   * and boss transitions pass no flag, so they never swap or warp
   * (AC1/AC4 — AH-0MVSEBW8L009O3JD). The WaveManager has already advanced
   * the level by the time `'levelCleared'` arrives, so
   * {@link WaveManager.level} names the incoming level during the transition.
   */
  private _startTransition(levelChanged = false): void {
    // The completed wave's elite is gone; drop its announcement so the
    // transition banner names only the incoming wave. The incoming wave's own
    // announcement is resolved when it actually spawns (AC6).
    this.waveEliteAnnouncement = null;
    // Close any wormhole still open (e.g. a timeout/carry-over began
    // mid-spawn): the normal close tick is gated behind the non-transition
    // branch, so the close must happen at transition start (AC4 —
    // AH-0MV9KHLV8006GMX6).
    this._wormhole.close(this.wormholeEffects);
    this.transitionTimer = LEVEL_TRANSITION_SECONDS;
    // Never stack a stale warp across transitions (a restart/re-entrant clear
    // can leave a completed handle around; destroying it is idempotent).
    this._destroyBackgroundWarp();
    // The time-limit is paused/hidden while the transition runs; the next
    // wave restarts a fresh countdown (AH-0MU7JTG9R002ZWA6).
    this._hideWaveTimer();
    this._updateTransitionBanner();
    if (levelChanged) this._beginLevelChangeWarp();
  }

  /**
   * The shipped game's starting backdrop level.
   *
   * A run opens on level 1 and {@link PlayScene._onLevelCleared} then follows
   * the live campaign level through
   * {@link CombatCoreScene._setBackgroundLevel} (plus the level-change warp),
   * so this hook names only the *initial* level. Gyms override the same hook
   * with their family's fixed representative level and never swap — the
   * documented divergence in `src/scenes/gym/core/gymBackground.ts`.
   */
  protected override backgroundLevel(): number | null {
    return 1;
  }

  /**
   * Swaps the backdrop to the incoming level and starts the hyperspace warp
   * for a level change (AH-0MVSEBW8L009O3JD AC1/AC2).
   *
   * `waveManager.level` was advanced before `'levelCleared'` arrived, so it
   * already names the incoming level: the swap target is
   * `backgroundForLevel(waveManager.level)` and the warp's deterministic
   * geometry is seeded from `(incoming - 1, incoming)`.
   */
  private _beginLevelChangeWarp(): void {
    const toLevel = this.waveManager.level;
    this._setBackgroundLevel(toLevel);
    this.backgroundWarp = createBackgroundWarp(this, {
      fromLevel: toLevel - 1,
      toLevel,
    });
  }

  /**
   * Advances the level-change warp from the scene's own tick so it finishes
   * exactly when the transition pause does (both are driven by the same
   * delta). A completed warp has already torn its container down; the handle
   * is released here so no completed warp outlives its transition.
   */
  private _advanceBackgroundWarp(dt: number): void {
    const warp = this.backgroundWarp;
    if (warp === null) return;
    warp.update(dt);
    if (warp.isComplete()) this._destroyBackgroundWarp();
  }

  /** Destroys and releases the level-change warp; idempotent. */
  private _destroyBackgroundWarp(): void {
    this.backgroundWarp?.destroy();
    this.backgroundWarp = null;
  }

  /**
   * The single `'levelCleared'` handler (AH-0MVSEBW8L009O3JD AC1): records,
   * announces and transitions exactly as both old paths did, plus the
   * backdrop swap and warp. Called from the kill path
   * ({@link _handleWaveEvent}) and the wave-timeout path
   * ({@link _advanceAfterTimeout}) so a timeout-cleared level gets the same
   * background/warp treatment with no duplicated logic between them.
   */
  private _onLevelCleared(): void {
    this.runTelemetry.levelCleared(this.waveManager.level);
    this._announceLevel();
    this._startTransition(true);
  }

  /**
   * The shared level/wave progress label used by both the persistent HUD
   * readout and the transition banner, e.g. `Level 1: Entry, Wave: 1 of 2`
   * (AH-0MUMMBRCC0093MGV). During the boss encounter it collapses to just
   * `Boss` (no numeric level and no name), per AH-0MU7JTEY3004EXR2.
   *
   * With sequenced levels active the name comes from the CSV
   * (`WaveManager.levelName` → `LevelDefinition.name`); with static
   * `LEVELS` it is the `LevelDefinition.name` property. When the name is
   * empty the label falls back to a name-free numeric form
   * (`Level N of 10, Wave M of K`) so no blank label or crash occurs.
   */
  private _progressLabel(): string {
    const wm = this.waveManager;
    if (wm.bossTriggered || wm.bossActive || wm.bossDefeated) return 'Boss';
    const name = wm.levelName?.trim();
    if (name) {
      return `Level ${wm.level}: ${name}, Wave: ${wm.waveNumber} of ${wm.waveCount}`;
    }
    return `Level ${wm.level} of ${wm.levelCount}, Wave ${wm.waveNumber} of ${wm.waveCount}`;
  }

  /** Shows/updates the centred transition banner. */
  private _updateTransitionBanner(): void {
    this._showBanner(this._waveBannerLabel());
  }

  /** Shows the level announcement banner at level start. */
  private _announceLevel(): void {
    this._showBanner(this._waveBannerLabel());
  }

  /**
   * The banner label for the current wave: the ordinary progress label plus
   * the elite phrase when the wave fields one (AH-0MWU666IS008JOR3 AC6).
   */
  private _waveBannerLabel(): string {
    return composeWaveAnnouncement(this._progressLabel(), this.waveEliteAnnouncement);
  }

  /**
   * Shows the banner with the supplied label and (re)starts its
   * self-expiry timer so it always clears a bounded time later.
   */
  private _showBanner(label: string): void {
    if (!this.bannerText) {
      this.bannerText = this.add
        .text(GAME_WIDTH / 2, GAME_HEIGHT / 2, label, BANNER_STYLE)
        .setOrigin(0.5)
        .setDepth(500);
    }
    this.bannerText.setText(label).setVisible(true);
    this.bannerTimer = BANNER_DURATION_SECONDS;
  }

  /** Counts the banner's lifetime down and hides it when it expires. */
  private _advanceBanner(dt: number): void {
    if (this.bannerTimer <= 0) return;
    this.bannerTimer = Math.max(0, this.bannerTimer - dt);
    if (this.bannerTimer === 0) this._hideBanner();
  }

  /** Hides the banner and cancels any pending expiry. */
  private _hideBanner(): void {
    this.bannerTimer = 0;
    this.bannerText?.setVisible(false);
  }

  /**
   * Called when the final level is wiped: begins the boss encounter and
   * runs the transition banner, after which `_onTransitionComplete`
   * spawns the Central AI.
   */
  protected onBossTriggered(): void {
    // No random asteroids in the boss encounter: drop the last wave's plan
    // so no spawn can leak in after the transition (AH-0MUGCNZNE002D7QJ).
    this.asteroidHazard.reset();
    this.pendingGhostSpawns = [];
    this.ghostsSpawnedThisWave = 0;
    this.pendingCentipedeSpawn = null;
    this.centipedeSpawnedThisWave = false;
    this.pendingHordeSpawns = [];
    this.hordeSpawnedThisWave = 0;
    this.pendingStrikeSpawns = [];
    this.strikesSpawnedThisWave = 0;
    this.waveManager.beginBoss();
    this._startTransition();
  }

  /**
   * Called when a wave/level/boss transition ends: spawns the boss when
   * the encounter is due, otherwise spawns the current wave.
   */
  private _onTransitionComplete(): void {
    if (this.waveManager.bossActive && !this.boss) {
      // Carried-over asteroids do not belong in the boss encounter: destroy
      // them before the boss spawns (no split children) — AH-0MU8TWF1H007OG2L.
      this._clearAsteroidsOnBossEntry();
      this.spawnBoss();
    } else {
      this.spawnWave();
    }
    // The banner is intentionally NOT hidden here: its own transient timer
    // (`_advanceBanner`) expires it so the announcement stays readable after
    // the next wave spawns (AH-0MV8BQ75V005QNZ1).
    // Release the level-change warp handle — by this tick it has completed
    // and torn its own container down (`_advanceBackgroundWarp`); the call
    // is idempotent for any other path that reaches here (AH-0MVSEBW8L009O3JD).
    this._destroyBackgroundWarp();
  }

  /**
   * Destroys every alive carried-over asteroid when the boss encounter is
   * due. Uses the normal destruction VFX but deliberately bypasses
   * `_onEnemyKilled()` so `_splitAsteroid()` does not spawn children
   * (AH-0MU8TWF1H007OG2L).
   */
  private _clearAsteroidsOnBossEntry(): void {
    for (const s of this.spawned) {
      if (!s.entity.alive) continue;
      if (s.enemyKey !== 'asteroid') continue;
      s.entity.destroySelf();
      this._playEnemyDestruction(s.entity);
    }
    // Drop the destroyed asteroids so no stale entries linger into the boss fight.
    this.spawned = this.spawned.filter(
      (s) => s.entity.alive || s.enemyKey !== 'asteroid',
    );
  }

  /**
   * Spawns the Central AI boss at the screen centre and summons its
   * Phase-1 minion wave (GDD §4.3).
   *
   * @param options — dev/test overrides: `initialHp` / `initialPhase` tune the
   *   starting health/phase, and `spawnMinions: false` skips the Phase-1 minion
   *   wave (used by the dev boss scenario so the fight is deterministic).
   *
   * A capture configuration's `bossHitsRemaining`
   * (AH-0MVTNTHE0008UT2C) is the `initialHp` default, so any spawn path — the
   * normal encounter or a scripted teaser beat — previews the boss close to
   * death without changing the entity's total hit pool.
   *
   * A hangar-war deployment's encounters are configured from the **hex
   * profile** (AH-0MVUXCAW0001VUM6): the wave-5 `MiniBoss` that ends the
   * deployment wears the granted weapon's colour, its aggression-perturbed hit
   * pool and its demonstrated opening volley, and the shipped `Boss` below
   * accepts the same profile (a deployment never reaches it — one level per
   * deployment, ended by the mini-boss). The arcade run passes no profile and
   * is byte-for-byte unchanged.
   */
  protected spawnBoss(
    options: {
      initialHp?: number;
      initialPhase?: number;
      spawnMinions?: boolean;
    } = {},
  ): void {
    const hexBoss = this.hexBossProfile;
    this.boss = new Boss(this, {
      x: GAME_WIDTH / 2,
      y: GAME_HEIGHT / 2 - 80,
      formationOffset: { row: 0, col: 0 },
      rng: this.rng,
      initialHp: options.initialHp ?? this.sceneSetup?.bossHitsRemaining,
      initialPhase: options.initialPhase,
      // The hex boss wears the granted weapon's colour (Rule 2's visible
      // demonstration); the shipped boss keeps its own defaults without one.
      bodyColor: hexBoss?.bodyColor,
      desperationColor: hexBoss?.desperationColor,
      // Rule 2 — the boss wields it first: a hex boss opens the encounter by
      // firing the volley of the weapon it grants (fan pattern, bullet colour
      // and shape from the shared weapon catalogue). A hex with no weapon
      // grant, and the classic campaign boss, demonstrate nothing.
      demonstratedWeapon:
        hexBoss?.demonstration === null || hexBoss?.demonstration === undefined
          ? undefined
          : {
              color: hexBoss.demonstration.color,
              offsets: hexBoss.demonstration.offsets,
              speed: hexBoss.demonstration.speed,
              shape: hexBoss.demonstration.shape,
              length: hexBoss.demonstration.length,
            },
      // The final boss strengthens with the player's permanent upgrades
      // exactly like the mini-bosses (AH-0MVH87A3L004VOLD). Dev scenarios
      // that pin `initialHp` keep their explicit pool.
      hitPointsPerPhase:
        options.initialHp === undefined
          ? Math.max(
              1,
              Math.round(
                scaledEncounterHp(
                  BOSS_HIT_POINTS_PER_PHASE,
                  this.getPlayerPowerScore(),
                ) * (hexBoss?.hpMultiplier ?? 1),
              ),
            )
          : undefined,
      // The current Central AI boss does not use the expanding pulse ring
      // (AH-0MX35D7AI006ZMUA): the ring was visual-only (no collision path
      // existed), so this removes a misleading visual with no gameplay change.
      // Future bosses can enable the lethal capability via `harmful: true`.
      pulseWave: { spawn: false },
    });
    this.add.existing(this.boss);
    this.runTelemetry.bossSpawn();
    // Boss spawn drives the shared BOSS music state and the immediate
    // boss-arrival cut-in stinger (AH-0MVMH3H0D0083NQT AC1, AC5) through the
    // same shared core hook as the GymBoss scene.
    this.notifyBossSpawnForMusic();
    if (options.spawnMinions !== false) this._spawnMinions(1);
    // No per-wave time limit applies to the boss encounter.
    this._hideWaveTimer();
  }

  // ── Dev scenarios (AH-0MUWZ5HCV0034H44) ──────────────────────────

  /**
   * Drops the run straight into the boss encounter with `hitsRemaining`
   * further hits required to win (the dev-gated recorder scenario).
   *
   * The current regular wave is cleared without awarding score or triggering a
   * transition, the boss spawns in its final phase with no minions and its
   * attacks disabled, and the ship is placed directly below the boss facing it
   * so the auto-fire lands on its own. The run is then frozen so the recorder
   * can start capturing before the (short) fight begins; the pause key resumes
   * it (see `docs/dev/gameplay-capture.md`).
   *
   * Public so tests and the capture tool can drive it directly; the URL query
   * path in `create()` calls this only when the dev flag is on.
   *
   * @param hitsRemaining — further boss hits before the run is won.
   */
  startDevBossScenario(hitsRemaining: number): void {
    this._clearWaveForScenario();
    this.waveManager.beginBoss();
    this.spawnBoss({
      initialHp: hitsRemaining,
      // Show the final, desperation visuals: a low-HP boss reads as an
      // about-to-explode boss rather than a healthy Phase-1 one.
      initialPhase: BossPhase.Desperation,
      spawnMinions: false,
    });
    if (this.boss) {
      // No attacks: the display is the spectacle, and a stray volley could
      // kill the ship (or the minions could soak the player's fire) before
      // the 4 hits land. Draw the core once so the paused boss is fully
      // rendered before the first tick.
      this.boss.shootEnabled = false;
      this.boss.update(0, 0, GAME_WIDTH, GAME_HEIGHT);
    }
    this._positionPlayerForBossScenario();
    this._refreshHudText();
    this.setPaused(true);
    // Expose a deterministic release hook so the recorder can start the short
    // fight after recording is live, without simulating the pause key
    // (AH-0MUWZ5HCV0034H44). No-op in production.
    installDevScenarioHandle({
      hitsRemaining,
      resume: () => this.setPaused(false),
    });
  }

  /**
   * Drops the run straight into a deterministic **defeat** (the dev-gated
   * recorder scenario for the defeat path, AH-0MUX2K8U7000GFNU producer-audit
   * follow-up).
   *
   * The current wave is cleared and the run is frozen so the recorder can
   * start before the (instant) end. Releasing the page-side handle drains the
   * ship's remaining lives, ending the run in defeat through the normal
   * `_loseLife` → `_finishRun(false)` path — so `npm run capture -- --scenario
   * defeat` exercises the defeat end-of-run signal and the recorder's tail
   * exactly as a natural loss would.
   *
   * Public so tests and the capture tool can drive it directly; the URL query
   * path in `create()` calls this only when the dev flag is on.
   */
  startDevDefeatScenario(): void {
    this._clearWaveForScenario();
    this._refreshHudText();
    this.setPaused(true);
    // Reuse the shared release handle: `hitsRemaining: 0` marks the run as
    // already over and the recorder only needs `resume()`.
    installDevScenarioHandle({
      hitsRemaining: 0,
      resume: () => this._forceDevDefeat(),
    });
  }

  /**
   * Ends a released defeat scenario through the normal fatal-loss path: with
   * one life left, a fatal `_loseLife` reaches zero and `_finishRun(false)`
   * emits the defeat end-of-run signal before the game-over transition.
   */
  private _forceDevDefeat(): void {
    this.setPaused(false);
    this.gameState.lives = 1;
    this._loseLife(true);
  }

  /**
   * Clears the active regular wave for the dev boss scenario without scoring
   * or advancing the campaign: destroys the spawned enemies, drops their
   * bullets, cancels planned asteroid/Harvester releases, closes any open
   * wormhole and hides the wave timer.
   */
  private _clearWaveForScenario(): void {
    this._wormhole.close(this.wormholeEffects);
    for (const s of this.spawned) {
      if (s.entity.alive) s.entity.destroySelf();
    }
    this.spawned = [];
    this.miniBoss?.destroy();
    this.miniBoss = null;
    for (const bullet of this.enemyBullets) bullet.graphics.destroy();
    this.enemyBullets = [];
    this.asteroidHazard.reset();
    this.pendingHarvesterSpawns = [];
    this.harvestersSpawnedThisWave = 0;
    this.pendingGhostSpawns = [];
    this.ghostsSpawnedThisWave = 0;
    this.pendingCentipedeSpawn = null;
    this.centipedeSpawnedThisWave = false;
    this.pendingHordeSpawns = [];
    this.hordeSpawnedThisWave = 0;
    this.pendingStrikeSpawns = [];
    this.strikesSpawnedThisWave = 0;
    this._hideWaveTimer();
  }

  /**
   * Places the ship to the boss's left at the same height and leaves it
   * stationary, aiming the auto-fire at the boss with no player input.
   *
   * The default heading is to the right in **both** control schemes (the
   * Asteroids scheme starts at `facing: 0`; the 4-directional scheme's
   * stationary default heading is also 0), so the scenario never has to touch
   * the ship's facing or control scheme.
   */
  private _positionPlayerForBossScenario(): void {
    const boss = this.boss;
    const player = this.player;
    if (!boss || !player) return;
    const x = Math.max(40, boss.x - 260);
    player.respawn(x, boss.y);
  }

  /**
   * Resolves the URL-selected **promo** dev scenario, or `null`
   * (AH-0MVSDM8SE0081WU7).
   *
   * Uses `resolveEnabledDevScenario` — the single runtime gate — so a promo
   * URL is ignored in a production build. Only a promo scenario is resolved
   * this early: it changes the campaign, the bot tuning and the run seed, all
   * of which `create()` must see from the first frame. The boss and defeat
   * kinds are applied by {@link _applyDevScenarioFromUrl} at the end of
   * `create()`, exactly as before.
   */
  private _resolvePromoScenarioFromUrl(): DevPromoScenario | null {
    if (typeof window === 'undefined') return null;
    const scenario = resolveEnabledDevScenario(window.location?.search ?? '');
    return scenario?.kind === 'promo' ? scenario : null;
  }

  /**
   * Applies a URL-selected dev scenario at the end of {@link create} when the
   * dev flag is on. No-op in production and for an absent/unknown scenario, so
   * a normal run is byte-for-byte unchanged.
   */
  private _applyDevScenarioFromUrl(): void {
    if (typeof window === 'undefined') return;
    const scenario: DevScenario | null = resolveEnabledDevScenario(
      window.location?.search ?? '',
    );
    if (!scenario) return;
    if (scenario.kind === 'boss') {
      this.startDevBossScenario(scenario.bossHitsRemaining);
    } else if (scenario.kind === 'defeat') {
      this.startDevDefeatScenario();
    }
    // A promo scenario needs no end-of-create action: it was applied from
    // `init()` (campaign injected, preset selected and RNG seeded before the
    // first frame, AH-0MVSDM8SE0081WU7) and the run simply plays.
  }

  /** Spawns the minion wave for the given boss phase (GDD §4.3). */
  private _spawnMinions(phase: number): void {
    for (const spawn of planMinionSpawns(phase, this.rng)) this._spawnEnemy(spawn);
  }

  /**
   * Applies one connected shot's damage to the boss, honouring the hex
   * matchup charge. The shot offers one hit point; the shared charge helper
   * (`CombatScene.resolveHitCharge`) is the only place a verdict becomes hit
   * points, so an effective weapon lands two and a resisted weapon one per two
   * shots (AH-0MWL88REU009MO5G AC2). Frenzy's bonus hits are added on top of
   * the charged hits, exactly as the old per-entry-point loop did. Each hit
   * runs the full single-hit lifecycle in {@link _applyBossHit}, so phase
   * scores and minion summons stay identical.
   *
   * @param hitX — optional world-space X of the hit, forwarded to
   *   `Boss.takeDamage()` so the per-hit impact VFX appears at the hit point.
   * @param hitY — optional world-space Y of the hit.
   * @param weaponId — the firing weapon's catalogue id (absent ⇒ neutral).
   * @param baseIds — an evolved shot's base ids (both halves), or absent for
   *   a non-evolved shot (AH-0MWXJEZET003B2IC).
   */
  private _damageBoss(
    hitX?: number,
    hitY?: number,
    weaponId?: string | null,
    baseIds?: readonly string[] | null,
  ): void {
    const boss = this.boss;
    if (!boss || !boss.alive) return;
    // Record this connected shot's verdict on the encounter **before** the
    // charge loop: the resisted ledger pays zero on the first of each pair, so
    // the shot that raises the one-shot RESISTED tag may apply no damage at
    // all. The reaction (effective flinch / resisted non-flinch) is keyed on
    // the connected shot, never on a damage instance (AH-0MWL88YYO0053DWH).
    boss.applyMatchupImpact(
      this.resolveMatchupImpactState(boss, weaponId, baseIds),
    );
    const charged = this.resolveHitCharge(boss, weaponId, 1, baseIds);
    const hits = charged + this.effectsRegistry.frenzyBonusHits();
    for (let hit = 0; hit < hits && boss.alive; hit += 1) {
      this._applyBossHit(hitX, hitY);
    }
  }

  /**
   * Applies exactly one hit to the boss (bullet or AOE). Score and minions are
   * gated on phase depletion via `Boss.takeDamage()`'s `phaseAdvanced` signal
   * (AH-0MUUJEB1D000GPX0): only a depleting hit awards the phase score and
   * summons the next phase's minions. The run is completed as a victory when
   * the boss dies (GDD §4.5).
   *
   * @param hitX — optional world-space X of the hit, forwarded to
   *   `Boss.takeDamage()` so the per-hit impact VFX appears at the hit point.
   * @param hitY — optional world-space Y of the hit.
   */
  private _applyBossHit(hitX?: number, hitY?: number): void {
    const boss = this.boss;
    if (!boss || !boss.alive) return;

    const previousPhase = boss.getPhaseNumber();
    const result = boss.takeDamage(hitX, hitY);
    if (result.destroyed) {
      // Capture the boss's death position before anything else can move or
      // destroy it — the celebration is anchored here (AC3).
      const deathX = boss.x;
      const deathY = boss.y;
      // Boss destroyed — award the final phase's points, then win.
      this.gameState.addScore(BOSS_PHASE_SCORES[previousPhase] ?? 0);
      this.waveManager.onBossDefeated();
      this.runTelemetry.bossDefeated();
      // The body's death VFX is intentional, but the health-bar box must not
      // linger as a dark rectangle through the victory celebration
      // (AH-0MVH85XXZ008INE2).
      boss.getHealthBarGraphics().setVisible(false);
      this.forgetMatchupTarget(boss);
      // The run is over: stop the ship's auto-fire from the next tick so it
      // spawns no bullets, muzzle flashes or shoot cues under the victory
      // celebration (AH-0MVCB6LBE007I6R8, AC1). Shots already in flight keep
      // flying (AC3); the beat clock keeps advancing (AC4); the celebration and
      // the delayed `GameOverScene` transition are untouched (AC7).
      this.runFinished = true;
      // Run-end music (AH-0MVMH3MP20008CZ8): resolve the combat layers into
      // RESOLVE and fire the victory stinger at the boss death frame. The
      // run-end call in `_finishRun` is idempotent, so the hold and any direct
      // `_finishRun(true)` path cannot fire the cue twice.
      this.notifyRunEndForMusic(true);
      // A hangar-war deployment resolves its **capture cycle** here
      // (AH-0MVUXCAW0001VUM6): bank the run's salvage, mark the hex held +
      // boss-defeated, grant its authored entry into the hangar (Rule 2) and
      // leave the deployment hull as the defending bot. Securing the last hex
      // opens the next ring. The arcade run resolves nothing here.
      this._resolveHangarWarCapture();
      this._triggerVictoryCelebration(deathX, deathY);
      this._finishRunWithPurpose(true);
      return;
    }

    // Phase depleted: award the destroyed phase's points (GDD §4.5) and
    // summon the next phase's minions. Partial-phase hits do neither.
    if (result.phaseAdvanced) {
      this.gameState.addScore(BOSS_PHASE_SCORES[previousPhase] ?? 0);
      this.runTelemetry.bossPhase(boss.getPhaseNumber());
      // Boss phase shift fires the shared phase-shift stinger and extends the
      // boss music stack (AH-0MVMH3H0D0083NQT AC1, AC5).
      this.notifyBossPhaseShiftForMusic(boss.getPhaseNumber());
      this._spawnMinions(boss.getPhaseNumber());
    }
  }

  /**
   * Applies one connected shot's damage to the active level's mini-boss,
   * honouring the hex matchup charge (AH-0MWL88REU009MO5G). The shot offers
   * one hit point; the shared `CombatScene.resolveHitCharge` helper is the only
   * place the verdict becomes hit points. Frenzy's bonus hits are added on top
   * of the charged hits, and each hit runs the full single-hit lifecycle in
   * {@link _applyMiniBossHit}, so phase pacing and the defeat sweep stay
   * identical.
   *
   * @param hitX — optional world-space X of the hit.
   * @param hitY — optional world-space Y of the hit.
   * @param weaponId — the firing weapon's catalogue id (absent ⇒ neutral).
   * @param baseIds — an evolved shot's base ids (both halves), or absent for
   *   a non-evolved shot (AH-0MWXJEZET003B2IC).
   */
  private _damageMiniBoss(
    hitX?: number,
    hitY?: number,
    weaponId?: string | null,
    baseIds?: readonly string[] | null,
  ): void {
    const miniBoss = this.miniBoss;
    if (!miniBoss || !miniBoss.alive) return;
    // Record the connected shot's verdict before the charge loop (the first
    // resisted shot of a pair applies no damage but must still raise the tag
    // and show no flinch) — AH-0MWL88YYO0053DWH.
    miniBoss.applyMatchupImpact(
      this.resolveMatchupImpactState(miniBoss, weaponId, baseIds),
    );
    const charged = this.resolveHitCharge(miniBoss, weaponId, 1, baseIds);
    const hits = charged + this.effectsRegistry.frenzyBonusHits();
    for (let hit = 0; hit < hits && miniBoss.alive; hit += 1) {
      this._applyMiniBossHit(hitX, hitY);
    }
  }

  /**
   * Handles one player hit on the active level's mini-boss (epic
   * AH-0MVCC8XSS007P01Z, AH-0MVCRBISU006NUN5). The shared `takeDamage()`
   * contract drives phases/patterns; on the lethal blow the encounter is
   * finalised exactly once — through the shared mini-boss death sweep
   * (parent AH-0MVOFGB6K003YD0Z, AH-0MVROELN600410GP):
   *
   * 1. the sweep targets are captured before anything is torn down (every
   *    remaining wave-gating escort plus the mini-boss's live minions — the
   *    lethal blow clears the minions inside `takeDamage()`); hazards
   *    (`isNonBlockingHazard`) are never swept — AC1;
   * 2. the reward/checkpoint hooks fire (capturing the level just completed,
   *    before the run state advances) while the staggered cascade plays out;
   *    the reward OVERLAY itself waits for the sweep's completion so its
   *    pause cannot freeze a burst mid-animation — AC3;
   * 3. after the sweep, the registered gating spawn is replayed through the
   *    shared wave state machine, which advances the level (or triggers the
   *    final boss on the final level) exactly once — AC4.
   */
  private _applyMiniBossHit(hitX?: number, hitY?: number): void {
    const miniBoss = this.miniBoss;
    if (!miniBoss || !miniBoss.alive) return;

    // Capture the sweep inputs on this frame, before anything moves or is
    // destroyed: the death position the anchored bursts cluster around, and
    // the live minions — `MiniBoss.takeDamage()` clears them on the lethal
    // blow (`_clearMinions`), so the snapshot must be taken before it
    // (parent AC1).
    const deathX = miniBoss.x;
    const deathY = miniBoss.y;
    const minionTargets: MiniBossSweepTarget[] = miniBoss
      .getMinions()
      .map((minion) => this._sweepTargetForEntity(minion.archetype, minion));

    const result = miniBoss.takeDamage(hitX, hitY);
    if (!result.destroyed) return;
    // Drop the dead encounter's half-pair so it never pays out on a future
    // target (AH-0MWL88REU009MO5G).
    this.forgetMatchupTarget(miniBoss);

    // AC4 (AH-0MW8178ZR0090CNY): every mini-boss defeat leaves **exactly one**
    // Extra Life field pickup at/near the death position, in addition to the
    // spin-the-wheel reward. It spawns regardless of the 5-life cap and a full
    // slot pool; the existing six-slot collection gate and life cap still
    // govern pickup. The normal drop separation nudge applies, and the shared
    // helper keeps the guarantee identical in `GymMiniBoss`. Purely additive:
    // the swept escorts stay cosmetic (§3.3.1).
    spawnGuaranteedMiniBossExtraLife(
      (id, x, y) => this.spawnPowerUpDrop(id, x, y),
      deathX,
      deathY,
    );

    const context: MiniBossDefeatContext = {
      level: this.waveManager.level,
      waveNumber: this.waveManager.waveNumber,
      miniBossName: miniBoss.resolvedConfig.name,
      isFinalLevel: this.waveManager.isFinalLevel,
    };

    // The wave-gating scope of the sweep (parent AC1): every remaining live
    // escort plus the captured minions. The shared splitter drops the
    // non-blocking hazards (asteroid, lane traffic), which survive.
    const sweptSpawns = this.spawned.filter(
      (s) => s.entity.alive && !isNonBlockingHazard(s.enemyKey),
    );
    const targets = collectSweepTargets(
      sweptSpawns.map((s) => this._sweepTargetForEntity(s.enemyKey, s.entity)),
      minionTargets,
    );

    // Fully tear the encounter down on the defeat frame. Swept escorts are
    // removed cosmetically (parent AC4 — no score, no drops, no kill
    // telemetry) and never route through `_onEnemyKilled`: `destroySilently()`
    // is the shared "removed from play, no reward" seam (marks the entity dead
    // so nothing still treats it as live) and the staggered burst visuals come
    // from the shared sweep, so the entity must not also play its own
    // explosion. `destroy(true)` then releases the entity's scene-level
    // graphics. `takeDamage()` only fades the boss body and darkens the health
    // bar; `destroy()` removes the scene-level Graphics (health bar,
    // telegraph/pulse-wave ring) that would otherwise remain frozen on screen
    // after the level advances (AH-0MVH85XXZ008INE2).
    for (const s of sweptSpawns) {
      s.entity.destroySilently();
      s.entity.destroy(true);
    }
    if (sweptSpawns.length > 0) {
      this.spawned = this.spawned.filter((s) => !sweptSpawns.includes(s));
    }
    miniBoss.destroy();
    this.miniBoss = null;

    // Fire the reward and checkpoint hooks (capturing the level just
    // completed, before the run state advances) — AC3. The reward OVERLAY is
    // deferred to the sweep's completion (see `_finaliseMiniBossDefeat`), so
    // its `setPaused(true)` can never freeze the burst tweens mid-animation.
    this._fireMiniBossDefeatHooks(context);

    // Play the shared death sweep: the staggered cascade begins on this
    // frame, and `onComplete` (real tween completion, exactly once) is what
    // finalises the encounter — the reward overlay and the single wave/level
    // advance both happen there, never mid-display.
    this.miniBossSweepTargets = targets;
    this.miniBossSweepHandle = spawnMiniBossDeathSweep(
      this,
      {
        targets,
        deathX,
        deathY,
        bounds: { x: 0, y: 0, width: GAME_WIDTH, height: GAME_HEIGHT },
        seed: this.getRunSeed(),
      },
      {
        onComplete: () => {
          // The run can end while the sweep animates (a bullet already in
          // flight can finish the player): never finalise a stopped scene.
          if (!this.scene.isActive()) return;
          this._finaliseMiniBossDefeat(
            context,
            sweptSpawns.length,
          );
        },
      },
    );
  }

  /**
   * Finalises the mini-boss encounter once the death sweep has finished
   * animating (parent AC3/AC4). Runs from the sweep executor's `onComplete` —
   * never on the defeat frame, and never twice (the executor fires it exactly
   * once): opens the reward overlay, then advances wave/level accounting
   * exactly once.
   */
  private _finaliseMiniBossDefeat(
    context: MiniBossDefeatContext,
    sweptEscortCount: number,
  ): void {
    // Hangar War hex deployment (AH-0MWCOW4IQ003XST5): the mini-boss is the
    // encounter that takes the hex. Its defeat resolves the capture cycle and
    // ends the run as a victory, and it deliberately skips the arcade wave
    // accounting below — a deployment plays only its aggression-selected
    // level, so the final boss is unreachable from the hex map. The in-run
    // reward wheel is not opened either: the hex reward is presented over the
    // paused map.
    if (this.isHangarWarRun()) {
      this._finaliseHangarWarMiniBossVictory();
      return;
    }

    // Reward loop (AH-0MVLISU03006WDOD AC1): a defeat opens exactly ONE
    // reward — the shared spin-the-wheel overlay (or the empty-owned
    // three-option fallback) — only now that every burst has finished
    // animating. Off while a reward is already open; the
    // `miniBossRewardOpen` latch inside also guarantees a single overlay per
    // defeat.
    if (!this.miniBossRewardOpen) this.openMiniBossReward(context);

    // Wave accounting advances exactly once, after the sweep (parent AC4).
    // The swept escorts left the field with the boss, so their still-counted
    // wave slots are cleared through the shared "removed without a
    // destruction event" seam; the mini-boss's own destruction then replays
    // through the ordinary wave path exactly as before.
    if (sweptEscortCount > 0) {
      this.waveManager.unregisterDynamicSpawn(sweptEscortCount);
    }
    let event = this.waveManager.onEnemyDestroyed();

    // Defeat reconciliation (AC2 — the level completes on the mini-boss
    // defeat). The wave-timeout carry-over path can leave the manager's alive
    // count above zero for enemies that are no longer on the field; without
    // this the mini-boss encounter — the one wave that cannot be timed out —
    // would stall forever. When no wave-gating enemy is left (hazards such as
    // asteroids / lane traffic never gate the wave), the mini-boss defeat is
    // the authoritative gate, so clear the stale residual through the shared
    // "removed without a destruction event" seam and replay the clear once.
    if (this.waveManager.miniBossActive && this._waveGatingAliveCount() === 0) {
      this.waveManager.unregisterDynamicSpawn(this.waveManager.enemiesAlive);
      event = this.waveManager.onEnemyDestroyed();
    }
    this._handleWaveEvent(event);
  }

  /**
   * Ends a hex deployment on its mini-boss (AH-0MWCOW4IQ003XST5): resolves the
   * hex capture through the shared {@link resolveHexCapture} cycle, then ends
   * the run as a victory that lands on the hex map immediately. A Hangar War
   * win plays **no** victory celebration — no fanfare, flash/rings/confetti —
   * matching a skirmish mini-boss kill, which only plays the shared death
   * sweep (AH-0MX5EBPGL0027CMH). Wave/level accounting is never
   * advanced — the final boss can never be triggered from the hex map,
   * including on the campaign's final level.
   */
  private _finaliseHangarWarMiniBossVictory(): void {
    // The run is over: stop the ship's auto-fire from the next tick (the same
    // per-run gate the final-boss victory uses).
    this.runFinished = true;
    // Resolve the between-sortie frontier tick **before** the capture, so the
    // hex this sortie just won is not a candidate for that same tick's attack
    // (the player would otherwise lose it before it is shown on the map).
    // `_finishRun` reuses this result instead of resolving a second tick.
    this.pendingBetweenSortieTick = this._resolveBetweenSortieTick(true);
    // Resolve the hex capture through the existing cycle; this banks the run's
    // salvage (already banked once at the checkpoint moment), marks the hex
    // held + boss-defeated, grants its authored entry and leaves the defending
    // hull behind.
    this._resolveHangarWarCapture();
    // Land on the hex map immediately: the map's sortie-results dialog is the
    // post-battle surface, so no celebration or hold is added here (the death
    // sweep has already finished animating).
    this._finishRun(true);
  }

  /**
   * Captures one sweep target from a live entity: its archetype key, current
   * position, and the archetype config's size/colour for the burst geometry.
   */
  private _sweepTargetForEntity(
    key: string,
    entity: EnemyEntity,
  ): MiniBossSweepTarget {
    const cfg = loadEnemyConfig(key);
    return { key, x: entity.x, y: entity.y, size: cfg.size, color: cfg.color };
  }

  /** Live wave-gating enemies on the field (non-blocking hazards excluded). */
  private _waveGatingAliveCount(): number {
    return this.spawned.filter(
      (s) => s.entity.alive && !isNonBlockingHazard(s.enemyKey),
    ).length;
  }

  /**
   * Fires the reward then checkpoint hooks exactly once for one mini-boss
   * defeat (AC3), capturing the level just completed before the run state
   * advances. Both are optional — guarded while no consumer is installed, so
   * the gameplay path is unchanged until the reward/checkpoint features
   * land. The reward OVERLAY is opened by `_finaliseMiniBossDefeat` once the
   * death sweep has finished (AH-0MVROELN600410GP).
   */
  private _fireMiniBossDefeatHooks(context: MiniBossDefeatContext): void {
    this.miniBossDefeats += 1;
    // Auto-save the checkpoint at every mini-boss defeat (AC2).
    this._saveCheckpoint(context);
    this.miniBossRewardHook?.(context);
    this.miniBossCheckpointHook?.(context);
  }

  /**
   * Opens the mini-boss reward choice (AH-0MVCRBNO6003E1CH): one choice —
   * upgrade an owned permanent weapon/power-up by one level. Reuses the shared
   * `MineralChoiceScene` overlay (launcher-agnostic) and pauses play exactly
   * like the hold-full choice.
   *
   * The mini-boss reward no longer offers weapon **unlocks** (parent
   * AH-0MVLISU03006WDOD AC5): the run-scoped unlock feature was removed when the
   * reward became the upgrade wheel, so the menu offers level-ups of kinds the
   * player already holds — never a brand-new weapon kind.
   *
   * **A mini-boss always pays out** (parent AH-0MVLISU03006WDOD AC4). When the
   * run holds nothing to upgrade — possible at the level-1 mini-boss — the
   * reward falls back to the same three-option hold-full-style choice, so the
   * paused overlay can never open empty and soft-lock the run.
   *
   * @param _context - The defeated mini-boss's context (level/wave/name).
   * @returns The offered options.
   */
  openMiniBossReward(_context: MiniBossDefeatContext): ChoiceOption[] {
    if (this.miniBossRewardOpen) return [...this.miniBossRewardOptions];

    // The wheel population is the run's **permanent** kinds across the shared
    // six-slot pool (weapon drops and power-up kinds alike), the same
    // accounting the hold-full choice reads. Temporary field stacks are
    // deliberately excluded: a spin levels permanent progress
    // (parent AH-0MVLISU03006WDOD AC1/AC6). `orderedOwnedKinds` applies the
    // shared reward-surface filter (a field-pickup-only Extra Life, a retired
    // owned Teleport), so the empty check below sees exactly the kinds the
    // wheel can pay out — a run holding only excluded kinds takes the
    // hold-full-style fallback instead of spinning a dud
    // (parent AH-0MW10ZVLH005IJRM AC4).
    //
    // Ring gate (parent AH-0MXCGXMUC009G97Q): in a Hangar War deployment the
    // wheel may only pay out kinds the current ring can field, so the owned
    // snapshot is narrowed through the run's ring-eligible set **before**
    // `orderedOwnedKinds` (which stays authoritative for the catalogue
    // exclusions). If that leaves nothing, the empty check below takes the
    // hold-full-style fallback, which is ring-filtered too — so the wheel can
    // never pay out an out-of-ring id and never soft-locks. A Skirmish passes
    // no set and keeps today's wheel.
    const ownedKinds = orderedOwnedKinds(
      this._ringEligibleOwnedKinds(
        resolvePlayerSlotState(this.player).ownedIds,
      ),
    );

    if (ownedKinds.length === 0) {
      // Empty-owned fallback (AC4): a wheel with no owned wedge would be a
      // dud, so offer the same three-option hold-full-style choice instead. A
      // mini-boss always pays out and the paused overlay can never soft-lock
      // the run.
      const options = this._holdFullStyleRewardOptions();
      this.miniBossRewardOptions = options;
      this.miniBossWheelWedges = [];
      this.miniBossWheelOutcome = null;
      this.miniBossRewardOpen = true;
      this.mineralChoiceOpen = true;
      this.setPaused(true);
      if (this.scene.manager.getScene('MineralChoiceScene')) {
        this.scene.pause();
        this.scene.launch('MineralChoiceScene', {
          origin: 'PlayScene-miniBoss',
          options: [...options],
          // Demo mode auto-selects after the same human-like delay as the
          // hold-full choice (AH-0MVJ8U79V0056I2F · AC1/AC2); normal play
          // waits for a real selection (AC3).
          ...(this.demoMode
            ? {
                autoSelectMs: BOT_MINERAL_CHOICE_DELAY_MS,
                autoSelectIndex: this._randomDemoRewardIndex(),
              }
            : {}),
          onSelect: (index: number) => this.selectMineralChoice(index),
        });
      }
      return [...options];
    }

    // Wheel path (AC1–AC3, AC6). One run-seeded 100-slot draw resolves the
    // outcome; the wedge list and the outcome are two views of the same
    // owned-kind snapshot, so they can never drift (plan decision D1).
    const slotIndex = Math.min(
      MINI_BOSS_WHEEL_SLOT_COUNT - 1,
      Math.max(0, Math.floor(this.rng() * MINI_BOSS_WHEEL_SLOT_COUNT)),
    );
    const outcome = drawWheelOutcome(slotIndex, ownedKinds);
    const wedges = buildWheelWedges(ownedKinds);
    this.miniBossRewardOptions = [];
    this.miniBossWheelWedges = wedges;
    this.miniBossWheelOutcome = outcome;

    // A launcher without the overlay registered (headless test boot, misconfig)
    // pays the resolved outcome immediately rather than pausing forever on a
    // surface it can never show — "a mini-boss always pays out" (AC4).
    if (!this.scene.manager.getScene(MINI_BOSS_WHEEL_SCENE_KEY)) {
      applyWheelOutcome(outcome, this.effectsRegistry, this.player);
      return [];
    }

    this.miniBossRewardOpen = true;
    this.mineralChoiceOpen = true;
    this.setPaused(true);
    // Fade the ship's engine hum out across the pause, exactly like the
    // hold-full overlay (AH-0MV70Y2XY005J2HI).
    this.fadeThrusterHumForHoldFull();
    this.scene.pause();
    this.scene.launch(MINI_BOSS_WHEEL_SCENE_KEY, {
      origin: 'PlayScene-miniBoss',
      wedges,
      outcome,
      // Frozen player-fire schedule: the reduced-volume ghost fire continues
      // on the same beat grid while play is paused (AH-0MV55O9R5005W6J0).
      fireSchedule: buildHoldFullFireSchedule(this.player),
      // Demo mode auto-spins after the demo wheel delay so the attract bot
      // never stalls (AH-0MVJ8U79V0056I2F · AC1/AC2); normal play waits for
      // the player (AC3). The wheel keeps its faster pace, separate from the
      // slower upgrade-selection dwell (AH-0MWL7SU2Q009GEJ2 · AC4).
      ...(this.demoMode
        ? { autoSpinMs: BOT_MINI_BOSS_WHEEL_SPIN_DELAY_MS }
        : {}),
      // Single overlay contract: the launcher supplies one result callback;
      // the wheel never reaches back into `PlayScene` by key.
      onResult: (resolved: MiniBossWheelOutcome) =>
        this._resolveMiniBossWheel(resolved),
    });
    return [];
  }

  /**
   * Applies a landed wheel outcome and closes the reward: every gained level
   * runs through the shared {@link applyWheelOutcome} seam (the identical
   * permanent-level machinery as the hold-full choice), play resumes and the
   * frozen beat clock is re-based across the pause.
   *
   * Guarded by `miniBossRewardOpen`, so a repeated spin/result can never apply
   * the outcome twice (parent AH-0MVLISU03006WDOD AC3).
   */
  private _resolveMiniBossWheel(outcome: MiniBossWheelOutcome): void {
    if (!this.miniBossRewardOpen) return;
    applyWheelOutcome(outcome, this.effectsRegistry, this.player);
    this.miniBossRewardOpen = false;
    this.miniBossRewardOptions = [];
    this.mineralChoiceOpen = false;
    const overlay = this.scene.manager.getScene(
      MINI_BOSS_WHEEL_SCENE_KEY,
    ) as MiniBossWheelScene | null;
    this.rebaseBeatClockForHoldFullResume(overlay?.getOverlayElapsedMs() ?? 0);
    this.setPaused(false);
    // Resume the SceneManager-level pause that accompanied the overlay.
    this.scene.resume();
  }

  /**
   * The last-resort mini-boss reward when the run owns nothing to upgrade
   * (parent AH-0MVLISU03006WDOD AC4): the same three-option hold-full-style
   * choice the hold-full overlay offers.
   *
   * Reusing the shared choice strategy keeps one definition of "what a reward
   * may offer" — the base pool, the owned level-ups and the six-slot gate are
   * all applied by the strategy itself, so this fallback cannot drift from the
   * hold-full choice. It therefore also inherits the shared reward-surface
   * exclusion for free: Extra Life is never offered here because it is flagged
   * field-pickup-only in the catalogue, not because this fallback filters it
   * (parent AH-0MW10ZVLH005IJRM AC4).
   */
  private _holdFullStyleRewardOptions(): ChoiceOption[] {
    return this.mineralChoiceStrategy.choose(3, this.rng, {
      weaponLevels: this.player?.getWeaponLevels() ?? [],
      powerUpLevels: this.player?.getPowerUpLevels() ?? [],
      tempPowerUpIds: this.player?.getTempPowerUpIds() ?? [],
      tempWeaponIds: this.player?.getTempWeaponIds() ?? [],
      // The run's resolved equipment cap (AH-0MY7ZD3S5007H4HE): the
      // six-slot gate sees the bay hull's raised capacity.
      cap: this.runEquipmentCap,
      // Ring-gated Hex War rewards (parent AH-0MXCGXMUC009G97Q): undefined in a
      // Skirmish, so its option list is byte-identical to today.
      ...(this.ringEligibleDropIds
        ? { ringEligibleIds: this.ringEligibleDropIds }
        : {}),
    });
  }

  /**
   * Narrows a set of candidate drop ids through the run's ring-eligible set
   * (parent AH-0MXCGXMUC009G97Q). In a Skirmish (no `ringEligibleDropIds`) it
   * is the identity, so no reward surface can diverge from today's behaviour.
   */
  private _ringEligibleOwnedKinds(
    ids: Iterable<DropId>,
  ): DropId[] {
    const all = [...ids];
    if (!this.ringEligibleDropIds) return all;
    return all.filter((id) => this.ringEligibleDropIds!.has(id));
  }

  /**
   * The demo bot's random mini-boss reward pick: a uniform index into the
   * currently offered reward options, drawn from the run-seeded RNG so a given
   * seed reproduces the same reward (AH-0MVJ8U79V0056I2F · AC2). The result is
   * clamped to `0 .. n-1` (returning 0 for an empty offer) so the overlay's
   * auto-select can never be handed an out-of-range index. Only the demo
   * auto-select consults it, so normal play is unaffected.
   */
  private _randomDemoRewardIndex(): number {
    const count = this.miniBossRewardOptions.length;
    if (count <= 0) return 0;
    return Math.min(count - 1, Math.max(0, Math.floor(this.rng() * count)));
  }

  /**
   * Resolves the mini-boss reward: applies the chosen option through the
   * shared reward seam (a permanent upgrade), resumes play and closes the
   * overlay. Exactly one option is consumed per mini-boss (AC4).
   *
   * Nothing is recorded against a run-scoped unlock state because the feature
   * is gone (parent AH-0MVLISU03006WDOD AC5).
   *
   * @returns The chosen option, or null for an out-of-range index.
   */
  selectMiniBossReward(index: number): ChoiceOption | null {
    const option = this.miniBossRewardOptions[index];
    if (!option) return null;
    applyMineralChoiceReward(option, this.effectsRegistry, this.player);
    this.miniBossRewardOpen = false;
    this.miniBossRewardOptions = [];
    this.mineralChoiceOpen = false;
    this.setPaused(false);
    if (this.scene.manager.getScene('MineralChoiceScene')) {
      this.scene.resume();
    }
    return option;
  }

  /**
   * Writes the run checkpoint after a mini-boss defeat (AC2). The saved level
   * is the level the run **resumes** at — the one after the defeated
   * mini-boss (capped at the final level), at wave 1 — so Continue always
   * restarts cleanly at the beginning of a level. The **live** hold capacity
   * is persisted alongside the minerals, so Continue keeps the capacity
   * progression the run had earned (schema v2, AH-0MVT1DYO5004UC4P).
   *
   * The owned consumables' **charge pools and in-flight recharge timers** are
   * captured too (AH-0MVY3IGRC00954UD AC1): the snapshot comes from the
   * player's **one** shared `PowerUpLevelStore` — the same instance the HUD
   * and effect path read — so the checkpoint is only a serialiser, never a
   * second charge counter (the store's snapshot/restore seam is the only
   * surface that touches the pools).
   */
  private _saveCheckpoint(context: MiniBossDefeatContext): void {
    // A hangar-war deployment is a separate session (AH-0MVUXC2DD003HN0I): it
    // must never write the arcade checkpoint, so Continue can only ever belong
    // to the shipped arcade run. The checkpoint *moment* still banks salvage —
    // that is the hangar economy both modes share (AH-0MVUXC118004B4OX).
    if (!this.hangarWarDeployment) {
      const resumeLevel = Math.min(context.level + 1, MAX_LEVEL);
      const checkpoint: Checkpoint = {
        version: CHECKPOINT_VERSION,
        level: resumeLevel,
        wave: 1,
        lives: this.gameState.lives,
        score: this.gameState.score,
        minerals: this.gameState.minerals,
        mineralHoldCapacity: this.gameState.mineralCapacity,
        weaponLevels: this.player?.getWeaponLevels() ?? [],
        powerUpLevels: this.player?.getPowerUpLevels() ?? [],
        consumablePools: this.player
          ? this.player.getPowerUpLevelStore().snapshotConsumablePools()
          : [],
        runSeed: this.getRunSeed(),
        savedAt: new Date().toISOString(),
      };
      // The save-side trim bounds the payload at the run's resolved cap
      // (AH-0MY7ZD3S5007H4HE); an arcade run saves at the base cap.
      saveCheckpoint(checkpoint, undefined, this.runEquipmentCap);
    }
    // The same checkpoint moment banks the run's salvage into the persistent
    // hangar economy (AH-0MVUXC118004B4OX): one shared seam for the arcade run
    // and a hex deployment, no divergent copy.
    this._bankSalvageAtCheckpoint(context);
  }

  /**
   * The run's stable salvage-banking identity (AH-0MVUXC118004B4OX). The run
   * seed uniquely names a run, so a fresh run banks afresh while a resumed run
   * keeps the same identity.
   */
  private _salvageRunId(): string {
    return `run-${this.getRunSeed()}`;
  }

  /** The run's cumulative salvage snapshot at one checkpoint moment. */
  private _salvageSnapshot(checkpointId: string): RunSalvage {
    return runSalvageFromRun({
      runId: this._salvageRunId(),
      checkpointId,
      // The run economy is untouched: banking copies the held minerals and the
      // cores the run's mini-boss defeats have earned, never withdraws them.
      minerals: this.gameState.minerals,
      cores: this.miniBossDefeats,
    });
  }

  /**
   * Banks the run's salvage at the checkpoint that was just written
   * (AH-0MVUXC118004B4OX AC1). Adds only what this run earned since its last
   * bank, so reaching a checkpoint twice can never double-count, and persists
   * the balance through the versioned hangar-war store.
   */
  private _bankSalvageAtCheckpoint(context: MiniBossDefeatContext): void {
    const payload = this._hangarWarPayload();
    const bank = this.salvageBank ?? bankedSalvageFromHangar(payload.hangar);
    const next = bankSalvage(
      bank,
      this._salvageSnapshot(`checkpoint-${context.level}-${this.miniBossDefeats}`),
    );
    this.salvageBank = next;
    if (next.minerals === bank.minerals && next.cores === bank.cores) return;
    payload.hangar.bankedMinerals = next.minerals;
    payload.hangar.bankedCores = next.cores;
    this._saveHangarWarPayload(payload);
  }

  /**
   * Resolves a hangar-war deployment's mini-boss victory into a captured hex
   * (AH-0MVUXCAW0001VUM6, re-pointed at the mini-boss by AH-0MWCOW4IQ003XST5):
   * banks the run's salvage, banks the fixed win bonus, marks the hex held +
   * boss-defeated, grants its authored entry into the hangar (Rule 2) and
   * leaves the deployment's chosen hull as the defending bot. Securing the
   * last hex opens the next ring.
   *
   * **No reward overlay on this path** (parent AH-0MWEVNBMM000QFO2, producer
   * Q1 = (c) / Q2 = (a) / Q3 = (b), recorded 2026-11-13). The mini-boss wheel
   * and the empty-owned three-option fallback are both gone from a winning
   * deployment: their upgrades are run-scoped and the run has already
   * finished, so they could never take effect. The win instead banks the
   * fixed mineral bonus ({@link bankWinBonus}) into the persistent war, and
   * the rolled-in defence report announces it before the map becomes
   * interactive. The arcade campaign and lost deployments keep their shipped
   * reward surfaces — this method no-ops without a deployment.
   *
   * The pure capture cycle owns every rule; this method only supplies the run's
   * inputs (the deployment hull, the run's salvage watermark and — since
   * AH-0MWHF71UG000LI6W — the run's permanent-upgrade snapshot) and persists
   * the next payload through the versioned store. The bonus is applied to the
   * balance the capture cycle returned and lands in that **same**
   * `ai_hell_hangar_war` payload write, so it can never be double-counted and
   * never disturbs the capture cycle's per-run watermark.
   *
   * **Hexless fallback** (AH-0MWNGYDIZ0037HGW, producer Q1 = (a)). A winning
   * deployment with no target hex (`hexId: null`) cannot run the capture
   * cycle, yet it is still a hangar battle that was won. Such a win banks the
   * fixed bonus through {@link bankWinBonus} and persists it through the same
   * payload write — minerals only, the capture watermark untouched and no hex
   * state changed. The hangar now materialises the ring on load
   * (AH-0MWNGYDIZ0037HGW Q2 = (a)), so this branch is the defensive path for
   * an undefined/ungeneratable ring rather than the first battle's route.
   *
   * **Exactly once.** The bonus is paid by whichever branch ran and recorded
   * in {@link winBonusBanked}; the capture path and the hexless fallback are
   * mutually exclusive (the fallback returns before the capture cycle runs),
   * so no win can pay it twice.
   */
  private _resolveHangarWarCapture(): void {
    const deployment = this.hangarWarDeployment;
    if (!deployment) return;
    const payload = this._hangarWarPayload();
    // A hexless win still pays: bank the fixed bonus alone, with no capture
    // cycle to run and no hex state to touch (AH-0MWNGYDIZ0037HGW Q1 = a).
    if (!deployment.hexId) {
      const startBank =
        this.salvageBank ?? bankedSalvageFromHangar(payload.hangar);
      const banked = bankWinBonus(startBank);
      this.salvageBank = banked;
      // The announced amount is the delta this resolution actually banked, so
      // the map can never claim a bonus the balance did not gain.
      this.winBonusBanked = Math.max(0, banked.minerals - startBank.minerals);
      // A new payload with only the two banked balances changed — the ring,
      // the capture watermark and every other hangar field are untouched.
      this._saveHangarWarPayload({
        ...payload,
        hangar: {
          ...payload.hangar,
          bankedMinerals: banked.minerals,
          bankedCores: banked.cores,
        },
      });
      return;
    }
    const result = resolveHexCapture(payload, {
      hexId: deployment.hexId,
      defenderHullId: deployment.hullId,
      // The ship this sortie flew — spent by the capture on a win
      // (parent AH-0MWL5PAP2001XYYF).
      ship: {
        hullId: deployment.hullId,
        startingWeapons: deployment.startingWeapons,
        modifiers: deployment.modifiers,
      },
      salvage: this._salvageSnapshot('boss-victory'),
      // The run's permanent-upgrade snapshot is read **once**, inside the
      // same argument expression that feeds the capture write, so the stored
      // rows cannot be sampled at a different moment from the hex capture
      // (parent AH-0MWH42DWQ004SAOJ). Only the **permanent** accessors are
      // read — a timed field pickup (`getTempWeaponIds` /
      // `getTempPowerUpIds`) is never carried into the defending bot.
      snapshot: this.player
        ? {
            weaponLevels: this.player.getWeaponLevels(),
            powerUpLevels: this.player.getPowerUpLevels(),
            consumablePools:
              this.player.getPowerUpLevelStore().snapshotConsumablePools(),
          }
        : undefined,
      banked: this.salvageBank ?? bankedSalvageFromHangar(payload.hangar),
    });
    this.lastCapture = result;
    // The fixed post-win bonus (minerals only, watermarks untouched). Applied
    // on top of the capture-banked balance so a capture's one core is never
    // topped up, and persisted in the same payload write below.
    const banked = bankWinBonus(result.banked);
    this.salvageBank = banked;
    // Record exactly what this resolution banked as the bonus, so the map's
    // announcement is derived from the win resolution's own record rather than
    // a constant (AH-0MWNGYDIZ0037HGW Q3 = a).
    this.winBonusBanked = Math.max(0, banked.minerals - result.banked.minerals);
    const captured = result.payload;
    captured.hangar.bankedMinerals = banked.minerals;
    captured.hangar.bankedCores = banked.cores;
    // A victorious deployment always extracts its salvage, so the payload is
    // written even when the hex itself could not be held (defender refused).
    this._saveHangarWarPayload(captured);
  }

  /**
   * Settles a lost run (AH-0MVUXC118004B4OX AC2).
   *
   * A **hex deployment** loss forfeits only the salvage it earned after its
   * last bank and spends the ship it flew (parent AH-0MWL5PAP2001XYYF): the
   * consumed payload is persisted once through the demo-guarded
   * {@link _saveHangarWarPayload}, so ownership and the forfeit land together.
   * An **arcade** run never deployed a hangar ship, so it only forfeits its
   * unbanked salvage and writes nothing, exactly as shipped.
   *
   * Delegates the deployment rules to the capture cycle's loss path
   * (AH-0MVUXCAW0001VUM6) so the win and loss rules live in one module.
   */
  private _forfeitUnbankedSalvage(): void {
    const payload = this._hangarWarPayload();
    const bank = this.salvageBank ?? bankedSalvageFromHangar(payload.hangar);
    const salvage = this._salvageSnapshot('run-end');
    const deployment = this.hangarWarDeployment;
    if (!deployment) {
      // The arcade run never deployed a hangar ship: it forfeits its unbanked
      // salvage and writes nothing, exactly as shipped. Spending a hangar ship
      // here would charge the player for a run it never flew.
      const outcome = forfeitUnbankedSalvage(bank, salvage);
      this.salvageBank = outcome.banked;
      this.forfeitedSalvage = outcome.forfeited;
      return;
    }

    const outcome = resolveDeploymentDefeat(payload, {
      salvage,
      banked: bank,
      // A lost deployment spends the same ship a win does
      // (parent AH-0MWL5PAP2001XYYF).
      ship: {
        hullId: deployment.hullId,
        startingWeapons: deployment.startingWeapons,
        modifiers: deployment.modifiers,
      },
    });
    this.salvageBank = outcome.banked;
    this.forfeitedSalvage = outcome.forfeited;
    // The loss path now persists the consumed payload through the one
    // demo-guarded write, so an attract run never overwrites the player's war.
    this._saveHangarWarPayload(outcome.payload);
  }

  /**
   * This run's working hangar-war payload (AH-0MVUXCBBK004EJIP).
   *
   * Resolution order: the deployment's **carried** payload (the war the map
   * showed, which a test or the attract traversal may have injected) → the
   * versioned store → a fresh war seeded from the run. Cached, so the capture
   * cycle and the between-sortie tick build on each other rather than each
   * re-reading a stale copy.
   */
  private _hangarWarPayload(): HangarWarPayload {
    if (this.hangarWarState === null) {
      this.hangarWarState =
        this.hangarWarDeployment?.payload
        ?? loadHangarWarPayload()
        ?? createDefaultPayload(this.getRunSeed());
    }
    return this.hangarWarState;
  }

  /**
   * Caches the run's next war payload and persists it through the versioned
   * store — except in demo mode, where a demonstration must never overwrite the
   * player's war (the same rule that keeps a demo run off the leaderboard).
   */
  private _saveHangarWarPayload(payload: HangarWarPayload): void {
    this.hangarWarState = payload;
    if (this.demoMode) return;
    saveHangarWarPayload(payload);
  }

  /**
   * Runs the **between-sortie frontier tick** (AH-0MVUXCBBK004EJIP).
   *
   * This is the "between runs" moment the design names: one tick raises border
   * aggression and lets the AI attack a held hex, resolved purely from stored
   * numbers. The tick's record is what the map's defence panel renders, and the
   * advanced payload is persisted (outside demo mode) so the next run starts
   * from the risen frontier. The arcade run is a no-op.
   *
   * The deployment's target hex is passed as `playerAttackingHexId`, so a hex the
   * player is attacking that sortie is barred as an attack origin
   * (AH-0MWH3A87Z005LLOX). It applies to **both** call sites — a win (tick before
   * the capture) and a loss (tick at run end) — because the player was attacking
   * that hex either way. `hexId` is `null` for a `null` target, which is exactly
   * today's behaviour.
   *
   * `won` is the sortie outcome, forwarded as `deploymentWon` so the pure tick
   * can defuse a queued attack the deployment's target would have launched
   * (AH-0MWR34TO90042KLR, parent AH-0MWL7P5T50030229). The defusal decision stays
   * in the tick; the scene only forwards the outcome — a win passes `true`, a
   * loss `false`, and only the tick's own rule decides whether an attack is
   * cancelled.
   *
   * On a **loss** the attacked hex is also the `failedAttackHexId`
   * (AH-0MX2J3XXQ006ZTSC): the tick caps it at
   * `max(0, attack-time aggression − 1)`, so the persisted war carries the
   * weakened hex the map and the next deployment show. A win (and the arcade
   * run) passes `null`, keeping those ticks byte-identical to today.
   *
   * @returns the tick's payload/clock/record, or `null` for the arcade run.
   */
  private _resolveBetweenSortieTick(won = false): FrontierTickResult | null {
    if (!this.hangarWarDeployment) return null;
    const deploymentHexId = this.hangarWarDeployment?.hexId ?? null;
    const payload = this._hangarWarPayload();
    const result = runFrontierTick(payload, {
      // The payload carries its own frontier position, so a tick always resumes
      // this war's clock.
      clock: frontierClockFor(payload),
      // An attacked hex defends, it does not attack: the hex this sortie is
      // attacking may not launch this tick's attack.
      playerAttackingHexId: deploymentHexId,
      // A lost sortie weakens its target: the tick caps it one point below its
      // attack-time aggression. `null` on a win and the arcade run.
      failedAttackHexId: won ? null : deploymentHexId,
      // The sortie outcome, so the tick defuses a queued attack launched by the
      // very hex this winning deployment struck (AH-0MWR34TO90042KLR).
      deploymentWon: won,
    });
    this._saveHangarWarPayload(result.payload);
    // The tick banks the held-hex mineral income into the persistent balance
    // (`result.payload.hangar.bankedMinerals`, AH-0MWL8CDGN005878A). Mirror it
    // onto the run's in-memory bank so the win resolution's capture arithmetic
    // derives from the same, income-inclusive balance instead of overwriting it
    // with a pre-tick snapshot. Only `minerals` moves — the run watermark is
    // untouched, exactly like `bankWinBonus`, because the income is neither
    // cumulative run salvage nor re-derivable from a run snapshot.
    if (this.salvageBank) {
      this.salvageBank = {
        ...this.salvageBank,
        minerals: result.payload.hangar.bankedMinerals,
      };
    }
    return result;
  }

  /** The banked salvage balance the current run has produced (test/UI seam). */
  getBankedSalvage(): SalvageAmounts {
    return {
      minerals: this.salvageBank?.minerals ?? 0,
      cores: this.salvageBank?.cores ?? 0,
    };
  }

  /**
   * The minerals the win resolution actually banked as the fixed post-win
   * bonus this run (the same value handed to the hex map's
   * `winBonusMinerals`), or `0` when no bonus was paid. A test/UI seam for
   * "announced ⇒ banked" (AH-0MWNGYDIZ0037HGW).
   */
  getWinBonusBanked(): number {
    return this.winBonusBanked;
  }

  /** The salvage the last lost run forfeited (end-of-run summary seam). */
  getForfeitedSalvage(): SalvageAmounts {
    return { ...this.forfeitedSalvage };
  }

  /**
   * Whether this run is a hangar-war deployment rather than the shipped
   * arcade run (AH-0MVUXC2DD003HN0I). Exposed so tests can pin the mode
   * separation without reading private state.
   */
  isHangarWarRun(): boolean {
    return this.hangarWarDeployment !== null;
  }

  /**
   * The hangar-war deployment this run launched with, or `null` for the arcade
   * run (AH-0MVUXC2DD003HN0I). A detached copy, so callers cannot mutate the
   * run's launch data.
   */
  getHangarWarDeployment(): HangarWarDeployment | null {
    return this.hangarWarDeployment === null
      ? null
      : { ...this.hangarWarDeployment };
  }

  /**
   * The hex profile this deployment's encounters were configured from (or
   * `null` for the arcade run) — the capture-cycle test/UI seam
   * (AH-0MVUXCAW0001VUM6). The wave-5 mini-boss that ends the deployment reads
   * it through `miniBossConfigFor`. A detached copy.
   */
  getHexBossProfile(): HexBossProfile | null {
    return this.hexBossProfile === null
      ? null
      : (JSON.parse(JSON.stringify(this.hexBossProfile)) as HexBossProfile);
  }

  /**
   * The hex matchup verdict lookup this run fights under — the profile value
   * published by `buildHexBossProfile`, read straight from the run's one
   * `hexBossProfile` rather than re-derived from the ring definitions
   * (AH-0MWL88REU009MO5G AC4). `null` for the arcade run (neutral).
   */
  protected override getMatchupLookup(): WeaponVerdictLookup | null {
    return this.hexBossProfile?.matchup ?? null;
  }

  /**
   * The last capture-cycle resolution for this deployment, or `null` before the
   * boss is defeated. The payload itself is persisted through the store; this
   * seam exposes the outcome (grant, defender, ring secured/advanced).
   */
  getLastCapture(): HexCaptureResult | null {
    return this.lastCapture === null
      ? null
      : (JSON.parse(JSON.stringify(this.lastCapture)) as HexCaptureResult);
  }

  /**
   * Restores a checkpoint into a freshly created run (AC3/AC4): run stats,
   * the run seed (reproducibility/leaderboard validity), permanent weapon and
   * power-up levels and the mini-boss unlock state. The WaveManager has
   * already started at the checkpoint level.
   *
   * The permanent grants are **replayed through the one shared grant seam**
   * live play uses ({@link grantPermanentWeapon} / {@link grantPermanentPowerUp},
   * the helpers behind `applyMineralChoiceReward`), so a resumed run ends up
   * with both the ship's levels **and** the `EffectsRegistry` runtime state the
   * HUD renders from and the permanent effects read (AH-0MVSHI07B003BZIP). One
   * replay per persisted level therefore reproduces a live run's state exactly
   * — no divergent copy, no second HUD data path.
   *
   * No gym implements checkpoint resume, so the gym↔game parity rule needs no
   * gym counterpart for this path (the shared helpers themselves are already
   * consumed by the game, every gym and the headless eval arena).
   *
   * The **resumed hold** keeps the capacity the run had earned: the
   * checkpoint's hold capacity is applied first, then the saved mineral count
   * is restored through the shared clamped seam (`GameState.restoreHold`), so
   * an over-capacity count clamps into `[0, capacity]` and records no overflow
   * — the hold can never resume over-capacity, the HUD never paints more than
   * 100%, and the first hold-full choice after Continue needs a real fill, not
   * the discarded saved surplus (AH-0MVT1DZRG000Q1US).
   *
   * The consumable **charge pools and recharge timers** are restored through
   * the store's snapshot/restore seam **between** the permanent-grant replay
   * and the lives restore, so Continue keeps the exact pools and in-flight
   * timers the run banked (additive `consumablePools`, AH-0MVY3IGRC00954UD
   * AC2); a legacy payload without the field resumes with the replay-granted
   * single charge per owned kind and no timers (AC3). No gym implements
   * checkpoint resume, so the parity rule needs no gym counterpart for this
   * path either.
   */
  private _restoreCheckpoint(checkpoint: Checkpoint): void {
    this.gameState.score = checkpoint.score;
    // Capacity first, then the clamped store: `restoreHold` applies the
    // checkpoint's hold capacity and clamps the restored minerals into
    // `[0, capacity]`, clearing any overflow (never over-capacity on resume).
    this.gameState.restoreHold({
      capacity: checkpoint.mineralHoldCapacity,
      store: checkpoint.minerals,
    });
    this.gameState.runSeed = checkpoint.runSeed;
    this.injectedRunSeed = checkpoint.runSeed;
    // Replay the permanent grants through the ordinary collection seam so the
    // restored registry state is identical to a run that earned them. The
    // replay deliberately does **not** re-gate the payload (AH-0MVVJS34M00551ES):
    // `Continue` must reproduce the saved run exactly (HUD/effect parity,
    // AH-0MVSHI07B003BZIP). The six-slot cap is enforced on **save**
    // (`saveCheckpoint` → `capCheckpointLoadout`), so every payload this build
    // writes is already within the pool; a legacy pre-cap save is the one
    // documented exception, and it is not the reported organic-play surface.
    for (const entry of checkpoint.weaponLevels) {
      for (let i = 0; i < entry.level; i += 1) {
        grantPermanentWeapon(entry.id, this.effectsRegistry, this.player);
      }
    }
    for (const entry of checkpoint.powerUpLevels) {
      for (let i = 0; i < entry.level; i += 1) {
        grantPermanentPowerUp(entry.id, this.effectsRegistry);
      }
    }
    // The saved consumable charge pools and in-flight recharge timers are
    // re-applied **after** the permanent-grant replay (which marks each
    // owned kind and grants it one charge) and **before** the lives restore,
    // so the saved values are authoritative and the replay's single
    // per-level grant can never leak into the saved pool (AH-0MVY3IGRC00954UD
    // AC2/AC4). The restore flows through the **one shared store instance**
    // (`EffectsRegistry.levelStore()` — the player's store) the HUD and
    // effect path read; the checkpoint never touches the store's internals,
    // so it can never become a second charge counter (AC2). A legacy payload
    // with no pool field restores nothing — the replay leaves each owned
    // consumable with its single granted charge and no timers, exactly as
    // before this field existed (AC3).
    this.effectsRegistry
      .levelStore()
      .restoreConsumablePools(checkpoint.consumablePools ?? []);
    // Lives are restored **after** the replay: `extra_life` grants raise the
    // store's lives, and the checkpoint already reflects the lives the player
    // had when it was written. Replaying must never inflate them, so the saved
    // value is applied last and pushed into the store the HUD reads.
    this.gameState.lives = checkpoint.lives;
    this.effectsRegistry.setLives(checkpoint.lives);
    this.notifyPlayerLivesForMusic(checkpoint.lives);
    // A resumed run must not re-bank the salvage its checkpoint already
    // extracted before the previous death: align the run's watermark with the
    // restored snapshot so only salvage earned from here on is banked
    // (AH-0MVUXC118004B4OX AC2). A legacy save with no hangar payload yet is
    // left as a fresh run, so its restored salvage still banks normally.
    const payload = loadHangarWarPayload();
    if (payload) {
      this.salvageBank = {
        minerals: payload.hangar.bankedMinerals,
        cores: payload.hangar.bankedCores,
        runId: this._salvageRunId(),
        bankedThisRun: { minerals: checkpoint.minerals, cores: 0 },
        lastCheckpointId: null,
      };
    }
    this._syncMineralHud();
    this._refreshHudText();
  }

  /**
   * The options offered by the open (or most recent) mini-boss reward.
   *
   * Empty for the wheel reward (the multi-option menu is gone — parent
   * AH-0MVLISU03006WDOD AC1/AC5); non-empty only for the
   * empty-owned three-option fallback (AC4).
   */
  getMiniBossRewardOptions(): ChoiceOption[] {
    return [...this.miniBossRewardOptions];
  }

  /** Whether the mini-boss reward overlay is open. */
  isMiniBossRewardOpen(): boolean {
    return this.miniBossRewardOpen;
  }

  /**
   * The wedges of the open (or most recent) mini-boss wheel: one per owned
   * permanent kind plus the bonus wedge. Empty when the reward took the
   * empty-owned fallback.
   */
  getMiniBossWheelWedges(): MiniBossWheelWedge[] {
    return this.miniBossWheelWedges.map((wedge) => ({ ...wedge }));
  }

  /**
   * The resolved 100-slot outcome of the open (or most recent) mini-boss
   * wheel, or null when the reward took the empty-owned fallback.
   */
  getMiniBossWheelOutcome(): MiniBossWheelOutcome | null {
    const outcome = this.miniBossWheelOutcome;
    if (outcome === null) return null;
    return {
      slotKind: outcome.slotKind,
      gains: outcome.gains.map((gain) => ({ ...gain })),
    };
  }

  /**
   * Spins the open mini-boss wheel (player/input or test seam). Returns
   * whether a spin started — a repeat spin after it has started or landed is
   * a no-op, so the outcome can never be applied twice
   * (parent AH-0MVLISU03006WDOD AC3).
   */
  spinMiniBossReward(): boolean {
    if (!this.miniBossRewardOpen) return false;
    const overlay = this.scene.manager.getScene(
      MINI_BOSS_WHEEL_SCENE_KEY,
    ) as MiniBossWheelScene | null;
    return overlay?.spin() ?? false;
  }

  /**
   * Test/inspection seam: whether the mini-boss death sweep is still
   * animating. The encounter — reward overlay plus the single wave/level
   * advance — is finalised only once its last burst completes.
   */
  isMiniBossSweepActive(): boolean {
    return this.miniBossSweepHandle !== null && !this.miniBossSweepHandle.complete;
  }

  /**
   * Test/inspection seam: the targets captured for the current/last
   * mini-boss death sweep (escorts plus live minions, hazards excluded).
   */
  getMiniBossSweepTargets(): readonly MiniBossSweepTarget[] {
    return [...this.miniBossSweepTargets];
  }

  /**
   * Fires the end-of-run victory treatment at the moment the Skirmish boss
   * dies (parent AH-0MUTV7632000ZWCB AC1/AC6): the dedicated fanfare plays
   * once and the shared `spawnVictoryJuice` celebration is spawned at
   * `(x, y)`. The celebration continues on `GameOverScene`, so the in-run
   * transition waits {@link VICTORY_TRANSITION_HOLD_MS} for the display to
   * play. The sustained victory fireworks sequence was removed in
   * AH-0MX5EBPGL0027CMH; a Hangar War deployment does not call this at all —
   * it lands on the hex map straight after the shared mini-boss death sweep.
   *
   * @param x — boss death X (the celebration anchor).
   * @param y — boss death Y.
   */
  private _triggerVictoryCelebration(x: number, y: number): void {
    playVictoryFanfareSound();
    spawnVictoryJuice(this, { registry: this.victoryEffects, x, y });
  }

  /**
   * Transitions to `GameOverScene` for a won run after the short victory
   * hold, so the in-run celebration is visible before the screen changes.
   * A zero hold transitions immediately (keeps timing tests deterministic).
   */
  private _finishRunWithPurpose(won: boolean): void {
    if (!won || VICTORY_TRANSITION_HOLD_MS <= 0) {
      this._finishRun(won);
      return;
    }
    this.time.delayedCall(VICTORY_TRANSITION_HOLD_MS, () =>
      this._finishRun(won),
    );
  }

  // ── Player input & fire ─────────────────────────────────────────

  /**
   * Demo/attract-mode bot input (AC2). With demo mode on, the shared input
   * seam consumes the human-like governed decision over a fresh read-only
   * snapshot of this scene's live state instead of the keyboard. Off (the
   * default) → null, and the keyboard path is used unchanged (AC4).
   */
  protected override getBotInput(): ControlInput | null {
    if (!this.demoMode) return null;
    return this.botGovernor.current();
  }

  /**
   * Fire discipline for the demo bot (AH-0MWPOET5A002IPTP, reshaped by
   * AH-0MX5DHSYB004ZYXR). The tuning field the run flies
   * (`fireDisciplineEnabled`) decides the posture through the one shared
   * {@link CombatCoreScene.botFireAllowedByTuning} seam:
   *
   * - **off** (the shipped default) → fire like a player, unconditionally on
   *   the shared beat, even into empty space while the bot collects, evades or
   *   repositions;
   * - **on** → the shared `hasFireLine` gate: fire only when a live target lies
   *   inside the active weapon's reach on the ship's firing line.
   *
   * Human sessions and non-demo runs return `true`, so the real-input game is
   * byte-for-byte unchanged.
   */
  protected override botFireAllowed(): boolean {
    if (!this.demoMode) return true;
    return this.botFireAllowedByTuning(this.botFireDisciplineEnabled);
  }

  /**
   * Applies the persisted bot-tuning configuration to the demo brain and
   * governor (AH-0MV6MFDYG001E6PL).
   *
   * The Bot Tuning gym (`GymBotTuning`) edits and persists these values; when
   * a demo run starts (and when demo mode is re-enabled mid-session) this
   * rebuilds `botBrain`/`botGovernor` from the currently-selected config so
   * **Watch Demo** — and the gameplay recording tools that drive it — fly the
   * tuned bot. The reconstruction mirrors `GymBotTuning._applyTuning()`
   * exactly (same `toCompetentOverrides`/`toHumanOverrides` mapping), keeping
   * gym↔game parity. Outside demo mode the bot seam is inert, so human
   * sessions never consult the store. The store is corrupt-safe: absent or
   * invalid persisted data falls back to the built-in `Default`, which
   * numerically equals the constructor defaults, so behaviour is unchanged
   * when nothing has been saved.
   */
  private _applyBotTuning(): void {
    if (!this.demoMode) return;
    // A promo run flies the scenario's preset **by name**
    // (AH-0MVSDM8SE0081WU7); every other demo run flies the persisted current
    // selection. A preset the local store does not have (e.g. a
    // `localStorage` blob predating the curated presets) falls back to the
    // current selection so a promo run always has a usable bot.
    const config = this.promoScenario
      ? getBotTuningConfig(this.promoScenario.preset)
        ?? getCurrentBotTuningConfig()
      : getCurrentBotTuningConfig();
    this.appliedBotTuningName = config.name;
    const values = coerceTuningValues(config.values);
    this.botFireDisciplineEnabled = values.competent['fireDisciplineEnabled'] === true;
    this.botBrain = createCompetentBotBrain({ tunables: toCompetentOverrides(values) });
    this.botGovernor = new BotInputGovernor(toHumanOverrides(values));
  }

  /**
   * Name of the persisted bot-tuning configuration the demo bot is currently
   * flying with, or `null` outside demo mode (AH-0MV6MFDYG001E6PL).
   */
  getBotTuningConfigName(): string | null {
    return this.appliedBotTuningName;
  }

  /**
   * Whether the current demo run flies the fire-discipline gate
   * (`fireDisciplineEnabled`, AH-0MX5DHSYB004ZYXR). `false` (the shipped
   * default) means fire like a player. Always `false` outside demo mode —
   * human sessions never read the tuning store. Exposed as a test/telemetry
   * seam beside {@link getBotTuningConfigName}.
   */
  isDemoFireDisciplineEnabled(): boolean {
    return this.demoMode && this.botFireDisciplineEnabled;
  }

  /** The live demo bot governor (test/telemetry seam, AH-0MV6MFDYG001E6PL). */
  getBotGovernor(): BotInputGovernor {
    return this.botGovernor;
  }

  /**
   * Samples the pure bot decision and feeds it to the human-like input
   * governor (AH-0MUXXQ1MN002RXGB). Called once per tick, before the shared
   * player-control step reads the seam, so the committed input the governor
   * holds is what the ship flies with.
   */
  private _advanceDemoBot(dt: number): void {
    if (!this.demoMode) return;
    const player = this.getPlayer();
    const movement = player?.getMovementState();
    const rotation = player?.getRotationConfig();
    this.botGovernor.update(
      this.botBrain.decide(buildBotSnapshot(this), dt),
      dt,
      {
        scheme: player?.getScheme() ?? 'asteroids',
        facing: movement?.facing ?? 0,
        // Inertia-aware turn release (AH-0MV1DUSM2005HL98 · AC1): the bot
        // needs the ship's live spin and rotation config to predict the
        // heading it will coast to once the turn input is released.
        angularVelocity: movement?.angularVelocity ?? 0,
        rotationSpeed: rotation?.rotationSpeed,
        rotationAcceleration: rotation?.rotationAcceleration,
        rotationDeceleration: rotation?.rotationDeceleration,
        // Respect the player's reverse-thruster configuration: when the
        // player switched it off, the demo bot emits `reverse: false` on
        // every input (AH-0MV1J0OHP0072XA5 · AC4).
        reverseEnabled: player?.isReverseEnabled() ?? true,
        // The adaptive aim error re-arms after a repositioning move
        // (AH-0MWR057Q8004PBOD · AC4): the governor needs the ship's live
        // position and the arena it wraps on to measure the distance.
        ...(movement
          ? { position: { x: movement.x, y: movement.y } }
          : {}),
        world: { width: GAME_WIDTH, height: GAME_HEIGHT },
      },
    );
  }

  /**
   * Plays the per-weapon shoot cue when a weapon fires — the hook for
   * the shared {@link CombatScene._autoFire}.
   */
  protected override onWeaponFired(weaponId: WeaponId): void {
    this._playShootCue(weaponId);
  }

  /** Plays the shoot cue for one firing weapon (one per shot, keyed off id). */
  private _playShootCue(weaponId: WeaponId): void {
    // Shared player-fire path: the metronomic hold-full ghost fire and live
    // fire play the same cue through the same switch (AH-0MV55O9R5005W6J0).
    playWeaponFireSound(weaponId);
  }

  /**
   * Plays the distinct fusion/expiry cue and drives the HUD badge when an
   * evolution transitions (epic AH-0MWL7OWPF003E4TP AC7). A fusion plays the
   * cheerful chime and lets the badge read the live evolution; an expiry plays
   * the descending blip and shows the transient `'expired'` badge for
   * {@link EXPIRY_BADGE_HOLD_MS}.
   */
  protected override onEvolutionTransition(
    kind: EvolutionTransitionKind,
    evolvedId: EvolvedWeaponId,
  ): void {
    if (kind === 'fusion') {
      playEvolutionFusionCue();
      // A new fusion supersedes any still-held expiry badge.
      this._expiryBadge = null;
      return;
    }
    playEvolutionExpiryCue();
    this._expiryBadge = { kind: 'expiry', evolvedId };
    this.time.delayedCall(EXPIRY_BADGE_HOLD_MS, () => {
      if (this._expiryBadge?.evolvedId === evolvedId) {
        this._expiryBadge = null;
      }
    });
  }

  /**
   * The evolution badge the HUD renders: the transient expiry badge while it
   * is held, otherwise the live fusion badge while an evolution is sounding
   * (its name + icon, with the merge glyph). `null` when neither is active.
   */
  private _evolutionBadge(): EvolutionBadgeState | null {
    if (this._expiryBadge) return this._expiryBadge;
    const active = this.player?.getActiveEvolution();
    return active ? { kind: 'fusion', evolvedId: active.evolvedId } : null;
  }

  /**
   * Stops the ship firing once the run is won (AH-0MVCB6LBE007I6R8).
   *
   * Overrides the shared {@link CombatCoreScene.playerFireSuppressed} gate, so
   * the tick after the Central AI boss dies spawns no new player bullets,
   * muzzle flashes or shoot cues for the whole in-run victory hold
   * (`VICTORY_TRANSITION_HOLD_MS`, AC1). Driven purely by the per-run
   * {@link PlayScene.runFinished} flag, which is set in
   * {@link PlayScene._damageBoss} and cleared on scene create/restart — so a
   * new run fires normally (AC6) and a mini-boss defeat, a wave/level
   * transition or the transition pause is unaffected (AC2). The shared beat
   * clock keeps advancing while suppressed (AC4).
   */
  protected override playerFireSuppressed(): boolean {
    return this.runFinished;
  }

  /**
   * Spawns an enemy bullet at (x, y) travelling at (vx, vy) px/s.
   * Used by tests (and the boss integration) to place bullets
   * deterministically without relying on entity fire timers.
   *
   * @param lifetime - Bullet lifetime in seconds (default 1.5 s).
   */
  spawnEnemyBullet(
    x: number,
    y: number,
    vx: number,
    vy: number,
    color = 0xff4444,
    lifetime = 1.5,
  ): PlayEnemyBullet {
    // Legacy generic shot: the cached-disc texture, never a per-bullet
    // Graphics object (AH-0MW2DAY2L004QSKF).
    const { graphics } = createBullet({
      scene: this,
      color,
      size: 4,
      x,
      y,
    });
    const bullet: PlayEnemyBullet = { graphics, vx, vy, lifetime, elapsed: 0 };
    this.enemyBullets.push(bullet);
    return bullet;
  }

  // ── Enemy fire ──────────────────────────────────────────────────

  /** Collects any bullets fired by the formation this frame. */
  private _collectEnemyFire(): void {
    // Live aim tracking: push the live player position into every alive
    // aimed enemy BEFORE this frame's fire is collected — single-sourced with
    // the gyms through the shared helper (AH-0MV5SDNI2008RWQ2). The list is
    // the scene's reused snapshot buffer (AH-0MVXV0F0Y004NENT).
    pushAimTargets(this._collectAliveEnemies(), this.player);
    for (const s of this.spawned) {
      if (!s.entity.alive) continue;
      // Shared archetype→tryFire dispatch, driven by the scene clock
      // (AH-0MUII3BBW000XZ46): no local switch, so a new enemy is wired once.
      // The allocation-free form appends straight into the live bullet list —
      // the previous `push(...fireForEnemy(...))` spread built a transient
      // array per enemy per frame (AH-0MVXV0F0Y004NENT).
      collectEnemyFire<PlayEnemyBullet>(
        s.entity,
        s.enemyKey,
        this.time.now,
        this.enemyBullets,
      );
    }
  }

  // ── Bullet lifecycles ───────────────────────────────────────────

  private _advanceBullets(dt: number): void {
    // Shared projectile lifecycle: enemy bullets wrap at all four edges and
    // expire by lifetime; player bullets advance through the same shared
    // `advanceAndCull` path every scene uses (AH-0MUII3CF00024EDM, gap 3).
    // Chrono Field is a ship-centred field: only enemy bullets inside its
    // inclusive radius are slowed, through the one shared resolver; player
    // bullets are never slowed (AH-0MWWDSB0B000XH7R).
    advanceWrappingBullets(
      this.enemyBullets,
      dt,
      GAME_WIDTH,
      GAME_HEIGHT,
      createChronoResolverFor(this.effectsRegistry, this.player),
      // Per-frame projectile behaviour target (AH-0MXCCKH9S0061NC7): the
      // live ship, so homing, mines and beams behave as in the gyms.
      this.player ?? undefined,
    );
    this.playerBullets = advancePlayerBullets(this.playerBullets, dt);
  }

  // ── Collisions ──────────────────────────────────────────────────

  /**
   * Plays the enemy's destruction audio, preferring the entity's
   * `playDestructionAudio()` seam (e.g. Diver → playDiverDestructionSound,
   * Boss → playBossDestructionSound) and falling back to the shared
   * `playDestructionSound()` otherwise (mirrors GymFormationScene).
   */
  private _playEnemyDestruction(entity: EnemyEntity): void {
    if (entity.playDestructionAudio) {
      entity.playDestructionAudio();
    } else {
      playDestructionSound();
    }
  }

  // ── Shared collision hooks ──────────────────────────────────────

  /**
   * Live enemy entities for the shared collision pass.
   *
   * Returns the scene's reused snapshot buffer, refilled in place on every call
   * (AH-0MVXV0F0Y004NENT): the shared passes re-read this accessor once per
   * bullet, and that per-call `spawned.map(...)` was the single largest source
   * of per-frame garbage in the game. Contract: the list is a snapshot of
   * `spawned` **at call time**, in spawn order, and a caller that needs to keep
   * it across a later call must copy it (every caller today consumes it
   * immediately, exactly as it did the old per-call array).
   *
   * The mini-boss's summoned minions are appended too, in the same order their
   * owner returns them (AH-0MXB3UT9W008012P): they live in `MiniBoss.activeMinions`
   * rather than `spawned`, so without this they were invisible to the shared
   * bullet/AOE/hitscan passes and permanently invulnerable in the game. This is
   * the game's counterpart to `GymMiniBoss.getEnemyEntities()`; ownership and
   * teardown stay with the `MiniBoss` entity (no double-destroy).
   */
  protected override getEnemyEntities(): readonly EnemyEntity[] {
    const cache = this.enemyEntityCache;
    cache.length = 0;
    for (const spawn of this.spawned) cache.push(spawn.entity);
    this.miniBoss?.appendMinions(cache);
    return cache;
  }

  /**
   * The live enemy-bullet list **without** a protective copy, for the shared
   * collision pass only (AH-0MVXV0F0Y004NENT). The public
   * {@link getEnemyBullets} keeps handing out a copy; the pass needs the owned
   * array so it can recycle the released buffer instead of allocating one.
   */
  protected override getEnemyBulletStorage(): readonly PlayEnemyBullet[] {
    return this.enemyBullets;
  }

  /** Replaces the enemy-bullet collection after a shared collision pass. */
  protected override setEnemyBullets(bullets: PlayEnemyBullet[]): void {
    this.enemyBullets = bullets;
  }

  /** Enemy destroyed by a player bullet: award score and advance waves. */
  protected override onEnemyDestroyed(enemy: EnemyEntity): void {
    const s = this.spawned.find((candidate) => candidate.entity === enemy);
    if (s) this._onEnemyKilled(s);
  }

  /**
   * A player-damage point landed on an enemy (AH-0MWR054VE006YSLN): forward
   * the struck entity's bot-side id to the demo governor through the shared
   * aim-hit helper. Only the demo runs a bot, so outside it the seam is inert
   * (the governor is not advanced and would discard the signal); the governor
   * itself is rebuilt when demo mode starts, so a hit can never leak across a
   * run. The game and the bot-bearing gyms consume the identical helper, so
   * no scene owns identity or delivery logic of its own.
   */
  protected override onPlayerBulletHitEnemy(enemy: EnemyEntity): void {
    if (!this.demoMode) return;
    notifyAimHit(this.botGovernor, enemy);
  }

  /**
   * Entities the wave-laser hitscan beam may intercept: the live fodder enemies
   * **plus** the boss-style encounters (the final boss and the mini-boss),
   * which live outside the enemy list. This keeps the shared ray seam honest —
   * the beam stops at whichever entity it meets first, boss or not (AC2) —
   * while the resolution itself stays in the shared core
   * (AH-0MVREBUJ5004HDRQ, gym↔game parity).
   */
  protected override getHitscanTargets(): readonly HitscanTarget[] {
    const targets: HitscanTarget[] = [...this.getEnemyEntities()];
    if (this.boss?.alive) targets.push(this.boss);
    if (this.miniBoss?.alive) targets.push(this.miniBoss);
    return targets;
  }

  /**
   * Applies a wave-laser beam hit: a boss-style encounter takes the phase hit
   * through the same `_damageBoss`/`_damageMiniBoss` path a player bullet uses
   * (so phase pacing, scores and minion summons are identical), while every
   * ordinary enemy keeps the shared `CombatScene.applyHitscanHit`
   * implementation (AH-0MVREBUJ5004HDRQ).
   */
  protected override applyHitscanHit(
    target: HitscanTarget,
    def: WeaponDefinition,
    x: number,
    y: number,
  ): void {
    if (target === this.boss) {
      this._damageBoss(x, y, def.id);
      return;
    }
    if (target === this.miniBoss) {
      this._damageMiniBoss(x, y, def.id);
      return;
    }
    super.applyHitscanHit(target, def, x, y);
  }

  /**
   * Player bullet hits the boss: consume the bullet and damage a phase
   * (the multi-hit boss is not handled by the generic enemy loop).
   */
  protected override onPlayerBulletHitsBoss(pb: PlayerBullet): boolean {
    if (this._playerBulletHitsEntity(pb, this.boss)) {
      // The shot's weapon identity rides into the shared matchup charge; the
      // damage path adds Frenzy's bonus hits and stops once the boss dies
      // (AH-0MVH80ZJ7009W18Z, AH-0MWL88REU009MO5G).
      this._damageBoss(pb.x, pb.y, pb.weaponId, pb.baseIds);
      pb.destroy();
      return true;
    }
    // Mini-boss encounter (the final boss is not spawned at the same time).
    if (this._playerBulletHitsEntity(pb, this.miniBoss)) {
      this._damageMiniBoss(pb.x, pb.y, pb.weaponId, pb.baseIds);
      pb.destroy();
      return true;
    }
    return false;
  }

  /** Whether a player bullet overlaps a live multi-hit boss-style entity. */
  private _playerBulletHitsEntity(
    pb: PlayerBullet,
    entity: Boss | MiniBoss | null,
  ): boolean {
    return Boolean(
      entity?.alive &&
        this._overlaps(
          pb.x, pb.y, PLAYER_BULLET_RADIUS,
          entity.x, entity.y, entity.getHitRadius(),
        ),
    );
  }

  /**
   * AOE effect hits the boss (final boss or mini-boss): routes through the
   * same damage path a player bullet uses, so multi-phase pacing, phase scores
   * and minion summons are identical (parent AH-0MUOOB3OR001V8CD AC5).
   * `weaponId` is the firing weapon's catalogue id (absent for a power-up
   * pulse), carried into the shared matchup charge (AH-0MWL88REU009MO5G).
   */
  protected override onAoeHitsBoss(
    x: number,
    y: number,
    radius: number,
    weaponId?: string | null,
  ): boolean {
    if (this._aoeHitsEntity(x, y, radius, this.boss)) {
      this._damageBoss(x, y, weaponId);
      return true;
    }
    if (this._aoeHitsEntity(x, y, radius, this.miniBoss)) {
      this._damageMiniBoss(x, y, weaponId);
      return true;
    }
    return false;
  }

  /** Whether an AOE effect overlaps a live multi-hit boss-style entity. */
  private _aoeHitsEntity(
    x: number,
    y: number,
    radius: number,
    entity: Boss | MiniBoss | null,
  ): boolean {
    return Boolean(
      entity?.alive &&
        this._overlaps(x, y, radius, entity.x, entity.y, entity.getHitRadius()),
    );
  }

  /** Ramming an enemy destroys it but awards no score. */
  protected override onPlayerRamsEnemy(enemy: EnemyEntity): void {
    const s = this.spawned.find((candidate) => candidate.entity === enemy);
    if (!s) return;
    enemy.destroySelf();
    this._playEnemyDestruction(enemy);
    this._onEnemyKilled(s, false);
  }

  /** Ramming the active boss-style encounter only costs the player a life. */
  protected override onPlayerRamsBoss(): boolean {
    if (!this.player) return false;
    const playerHull = SHIP_SIZE / 2;
    for (const entity of [this.boss, this.miniBoss]) {
      if (!entity?.alive) continue;
      if (
        this._overlaps(
          this.player.x, this.player.y, playerHull,
          entity.x, entity.y, entity.getHitRadius(),
        )
      ) {
        return true;
      }
    }
    return false;
  }

  /** Mineral collection/absorption runs between the shared collision passes. */
  protected override onAfterBulletVsBullet(): void {
    this._handleMinerals();
  }

  /**
   * Minerals (GDD §4.5): the player collects them; non-asteroid enemies
   * absorb them. Neither contact causes damage, and bullets pass straight
   * through (no mineral bullet pass exists).
   */
  private _handleMinerals(transitioning = false): void {
    if (!this.player) return;
    // Non-blocking hazards absorb no minerals (GDD §4.5): asteroids and lane
    // traffic are inert, so they are excluded from the absorber list.
    const absorbers = this.spawned
      .filter((s) => !isNonBlockingHazard(s.enemyKey))
      .map((s) => s.entity);
    // Shared collection/absorption routine — the same code the gyms run
    // (AH-0MUII3DHM008L7JF, gap 5). While phased the player collects nothing
    // (Q7); enemy absorption still runs. The between-waves transition is a
    // non-combat breather, so it bypasses the phase gate — an automatic
    // defensive Phase Shift activation at wave-clear must not cost earned minerals
    // (AH-0MUX96GJF006CAZP, AC2).
    this.minerals = collectMinerals(
      this.minerals,
      this.player,
      absorbers,
      (mineral) => this._collectMineral(mineral),
      { playerPhased: this.isPlayerPhased() && !transitioning },
    );
  }

  /**
   * Handles an enemy's destruction: awards score, splits asteroids,
   * rolls a power-up drop, and advances the wave/level state machine.
   *
   * @param awardScore — false for collision kills (no points for ramming).
   */
  private _onEnemyKilled(s: SpawnedEnemy, awardScore = true): void {
    // Kill score is the plain base per-kill award (AH-0MX5BJWVE008B7W1): the
    // retired danger/graze multiplier is gone, and a near miss never awards
    // score on its own.
    if (s.enemyKey === 'asteroid') {
      // Asteroids: only the small tier awards points (50). Large and
      // medium asteroids award none (GDD §4.5 — E6 Asteroid).
      if (awardScore && (s.entity as Asteroid).getSizeTier() === 'small') {
        this.gameState.addScore(
          SCORE_VALUES.asteroid ?? DEFAULT_SCORE_VALUE,
        );
      }
      // A destroyed large/medium asteroid splits into two smaller rocks
      // that continue the wave (wave-child accounting via WaveManager).
      this._splitAsteroid(s);
    } else if (awardScore) {
      this.gameState.addScore(
        SCORE_VALUES[s.enemyKey] ?? DEFAULT_SCORE_VALUE,
      );
    }
    this.runTelemetry.enemyKilled(s.enemyKey, s.entity.x, s.entity.y);
    // An elite's reward replaces the ordinary falling per-kill roll with a
    // guaranteed draw from the same shared pool, pays its level-scaled
    // mineral bump and plays its distinct death cue (AH-0MWU666IS008JOR3
    // AC1–AC3). An ordinary enemy keeps today's chance roll untouched.
    if (s.entity.eliteBehaviour) {
      this._applyEliteReward(s.entity, this._resolveDropLevel());
    } else {
      this._maybeDropPowerUp(s.entity.x, s.entity.y);
    }
    // Extra Life kill reward (AH-0MV6M2M9P0078N4S): a fully destroyed small
    // asteroid additionally rolls the configurable Extra Life drop. The
    // shared rule tier-gates first, so large/medium rocks (which split) and
    // non-asteroid enemies never consume an RNG draw here. Additive to the
    // generic pool above — asteroids stay in the weighted drop pool. The
    // chance scales by the same ratio as the per-kill power-up chance, so
    // the supply falls with the campaign level (AH-0MVLJF5P0005KF8X).
    const level = this._resolveDropLevel();
    if (
      rollAsteroidExtraLife(
        s.entity as unknown as AsteroidKillDropEntity,
        this.rng,
        extraLifeDropChance(level, this.rules),
      )
    ) {
      this.spawnPowerUpDrop('extra_life', s.entity.x, s.entity.y);
    }
    // Mineral drops (GDD §4.5): the shared kill-payout seam decides — a small
    // asteroid leaves one mineral at the site, large/medium asteroids do not
    // (their small split children do), and a non-asteroid enemy re-drops a
    // fraction of the minerals it absorbed. At the deposit threshold the
    // wreck leaves a single red deposit worth `MINERAL_DEPOSIT_VALUE` instead
    // of the whole scatter (AH-0MVJ79739008396I).
    //
    // Salvage (AH-0MVH80ZJ7009W18Z): an active bounty adds extra minerals at
    // the wreck of a destroyed enemy ship (hazards excluded — they are not
    // bounty targets). The bonus is folded into the deposit threshold and its
    // orange scatter is suppressed when the deposit fires, so one wreck always
    // produces exactly one payout shape (AH-0MVJ79739008396I).
    const salvageBonus = isNonBlockingHazard(s.enemyKey)
      ? 0
      : this.effectsRegistry.salvageBonusMinerals();
    this.minerals.push(
      ...resolveMineralKillPayout(this, s.entity, salvageBonus, this.rng),
    );
    // Non-blocking hazards (asteroids, lane traffic) are not wave-accounted
    // (AH-0MUJM746P000QAEO, AH-0MV01EPM40008N8T): destroying one must not
    // advance the wave. Only non-hazard enemy ships drive wave/level/boss
    // progression.
    if (!isNonBlockingHazard(s.enemyKey)) this._advanceAfterKill();
  }

  /**
   * Splits a destroyed large/medium asteroid into exactly two smaller
   * children moving in directions different from the parent and from each
   * other. Children are NOT registered with the WaveManager
   * (AH-0MUJM746P000QAEO), so the split does not affect wave accounting; the
   * children persist and remain shootable.
   */
  private _splitAsteroid(s: SpawnedEnemy): void {
    const parent = s.entity as Asteroid;
    // Shared asteroid-split helper (gap 8): the same spawn code the gyms
    // consume. Split children are not wave-accounted (AH-0MUJM746P000QAEO).
    splitAsteroid({
      scene: this,
      parent,
      rng: this.rng,
      register: (child) => {
        this.spawned.push({
          entity: child,
          enemyKey: 'asteroid',
          startX: 0,
          startY: 0,
          spacingX: 0,
          spacingY: 0,
        });
      },
    });
  }

  /**
   * Shield-absorb cue for the shared gating path (`CombatScene` owns the
   * consume + invulnerability semantics): the game pops the bubble with its
   * destruction sound. The hit is absorbed — no life lost.
   */
  protected override onShieldAbsorbed(): void {
    this.runTelemetry.playerHitAbsorbed();
    playDestructionSound();
  }

  /** Unabsorbed hit: run the standard lose-life / respawn flow. */
  protected override onPlayerHit(): void {
    this._loseLife();
  }

  /**
   * Costs one life using the standard penalty flow (respawn with
   * invulnerability, or the normal game-over flow at 0 lives). Shield
   * absorption is NOT applied here — callers opt in via `_hitPlayer`;
   * the wave time-limit penalty always costs exactly one life
   * (AH-0MU7JTG9R002ZWA6).
   *
   * When the ship actually explodes, the composed player-death juice plays
   * with `'fatal'` severity for a run-ending death (final life) and
   * `'respawn'` otherwise. The wave-timeout penalty (`explodeShip === false`)
   * keeps the existing lighter generic cue and spawns no juice VFX.
   *
   * @param explodeShip — whether to play the ship explosion VFX.
   */
  private _loseLife(explodeShip = true): void {
    if (!this.player) return;

    this.playerHitCount += 1;
    this.gameState.loseLife();
    this.runTelemetry.playerHit(this.gameState.lives);
    // Push the authoritative run-state lives into the HUD's registry so the
    // lives counter updates immediately (GDD §4.5 display).
    this.effectsRegistry.setLives(this.gameState.lives);
    // Crossing into low health enters the shared tension state (and restoring
    // a life later returns to the underlying state) (AH-0MVMH3H0D0083NQT AC2).
    this.notifyPlayerLivesForMusic(this.gameState.lives);
    this.hud?.refresh();

    if (explodeShip) {
      // Run-ending death (final life) reads heavier than a mid-run respawn.
      const severity = this.gameState.lives <= 0 ? 'fatal' : 'respawn';
      // Spawn the juice before the game-over transition so the 'fatal'
      // effect still fires even though _finishRun starts GameOverScene.
      spawnPlayerDeathJuice(this, this.player.x, this.player.y, severity, {
        registry: this.playerDeathEffects,
      });
      // Shared death-blast clear around the explosion point
      // (AH-0MYBO3S4K002Y7GG): one implementation for the game and every gym.
      this._applyPlayerDeathBlast(this.player.x, this.player.y);
    } else {
      // Wave-timeout penalty: lighter generic cue only, no juice VFX.
      playDestructionSound();
    }

    if (this.gameState.lives <= 0) {
      this.runTelemetry.playerDeath();
      this._finishRun(false);
      return;
    }

    this.tweens.add({
      targets: this.player,
      scale: PLAYER_HIT_SCALE_PEAK,
      duration: PLAYER_HIT_SCALE_PULSE_DURATION / 2,
      yoyo: true,
      ease: 'Power2',
    });
    this.player.respawnInPlace();
    this._startInvulnerability();
  }

  // ── Power-up visuals (Shield shield bubble, Phase Shift phase ghost) ──────────

  /**
   * Updates effect visuals each tick: the Shield shield bubble is drawn around
   * the ship while the pool holds a charge (shared helper — steady bright rim
   * + low-alpha fill, radius SHIP_SIZE × 1.6; the timed-window ending fade is
   * retired, AH-0MVVD8TCJ004RLXP) and cleared otherwise, and the Phase Shift
   * phase ghost alpha is applied when phased.
   */
  private _updateVisuals(): void {
    // Shield bubble: drawn around the ship while Shield is active (shared
    // helper; the steady-bright-rim look is drawn for every armed state).
    if (this.shieldBubble) {
      this.shieldBubbleDrawn = drawShieldBubble(
        this.shieldBubble,
        this.player,
        this.effectsRegistry,
      );
    }
    // Force Field bubble: drawn while the reflect field is active (shared
    // helper — hexagon boundary matches the gameplay reflect radius).
    if (this.forceFieldBubble) {
      drawForceFieldBubble(
        this.forceFieldBubble,
        this.player,
        this.effectsRegistry,
      );
    }
    // Thorn Field aura: a lime spiked halo while the field is armed, scaling
    // with the remaining ram budget and brightening as the next automatic
    // recharge approaches (shared helper — game/gym parity). Fixed
    // orientation — deliberately no rotation (audit feedback).
    if (this.thornsAura) {
      this.thornsAuraDrawn = drawThornsAura(
        this.thornsAura,
        this.player,
        this.effectsRegistry,
      );
    }
    // Chrono Field active-field ring: a subtle dashed circle at exactly the
    // slowed radius, drawn only while the window is active (shared helper —
    // game/gym parity, one radius source).
    if (this.chronoFieldRing) {
      this.chronoFieldRingDrawn = drawChronoFieldRing(
        this.chronoFieldRing,
        this.player,
        this.effectsRegistry,
      );
    }
    // Phase ghost: semi-transparent ship while Phase Shift is active (keeps the
    // blink alpha when invulnerable — see AC of AH-0MU8QVC9Y008R8I5).
    applyPhaseGhost(this.player, this.effectsRegistry, this.invulnerable > 0);
    // Bomb notice: advanced by the shared drop layer (`_updateDropLayer`).
  }

  // ── Power-up drops ──────────────────────────────────────────────

  /**
   * Rolls (and possibly spawns) a power-up drop at a kill position.
   *
   * The roll uses the **level-resolved** per-kill drop chance
   * (`powerUpDropChance`, AH-0MVLJF5P0005KF8X): the level is read from the
   * live campaign at kill time, so the supply per enemy falls as the
   * campaign progresses. Level 1 keeps today's flat `POWER_UP_DROP_CHANCE`
   * (0.09) exactly; all per-level values come from the shared module.
   *
   * `guaranteed` bypasses the chance draw (never consuming it) for an elite's
   * guaranteed reward (AH-0MWU666IS008JOR3 AC1). The **pool draw is the same**
   * path either way: one shared, slot-gated `_drawNextDrop`, so an elite can
   * never leave the shared pool or skip the slot gate.
   */
  private _maybeDropPowerUp(x: number, y: number, guaranteed = false): void {
    if (!this.dropSpawner) return;
    if (
      !guaranteed &&
      this.rng() > powerUpDropChance(this._resolveDropLevel(), this.rules)
    ) {
      return;
    }
    // One shared, eligibility-filtered draw through the six-slot gate (parent
    // AH-0MVLIJT3M005HPHF): below the cap it is byte-for-byte the weighted
    // draw; at/above it only owned kinds plus available-when-full entries.
    // The Extra Life weight is scaled by the life-adaptive curve here
    // (AH-0MW8178ZR0090CNY): at or above the run's starting lives the
    // multiplier is 1, so a full-life run draws exactly as before, while a
    // player on 2 lives doubles — and on 1 life quadruples — Extra Life's
    // share of the pool. Total per-kill drop chance is unchanged.
    this.spawnPowerUpDrop(
      this._drawNextDrop(
        this.dropSpawner,
        this._resolveDropSlotState(),
        {
          baseWeight: this.rules.powerUpWeights.extra_life,
          multiplier: extraLifeAdaptiveMultiplier(
            this.gameState.lives,
            this.rules,
            this.runStartingLives,
          ),
        },
        this.ringEligibleDropIds,
      ),
      x,
      y,
    );
  }

  /**
   * Applies a dead elite's reward (AH-0MWU666IS008JOR3 AC1–AC3).
   *
   * 1. **Guaranteed drop** — the ordinary per-kill chance roll is bypassed and
   *    the shared pool is drawn once (still slot-gated), so an elite always
   *    pays a power-up.
   * 2. **Mineral bump** — the level-scaled guaranteed minerals are scattered
   *    at the wreck on top of the ordinary re-drop. The count is a pure
   *    function of the level, so the same seed + wave pays the same bump.
   * 3. **Distinct death cue** — the shared SFX-gated elite cue, dispatched on
   *    top of the ordinary hull-destruction boom so the kill reads differently.
   */
  private _applyEliteReward(entity: EnemyEntity, level: number): void {
    const reward = resolveEliteReward(level, this.rules);
    this._maybeDropPowerUp(entity.x, entity.y, reward.guaranteedDrop);
    if (reward.mineralBump > 0) {
      this.minerals.push(
        ...scatterMineralDrops(
          this,
          entity.x,
          entity.y,
          reward.mineralBump,
          this.rng,
        ),
      );
    }
    playEliteDeathCue();
  }

  /**
   * The live campaign level for kill-time drop rolls.
   *
   * Resolved from `WaveManager.currentLevel()?.level` so every drop roll
   * tracks the current campaign level; falls back to level 1 when no level
   * is live (e.g. between transitions), preserving today's level-1 rate.
   */
  private _resolveDropLevel(): number {
    return this.waveManager.currentLevel()?.level ?? 1;
  }

  /**
   * Spawns a drop of `id` at (x, y), nudged to keep the configured minimum
   * separation from every live drop (AH-0MU7JTFM5000R4ME). Returns null
   * when no separated in-bounds position exists (the drop is skipped).
   * Public so tests can place a deterministic drop.
   */
  spawnPowerUpDrop(id: DropId, x: number, y: number): PlayDrop | null {
    const placed = nudgeAwayFromDrops(
      this.drops.map((d) => ({ x: d.x, y: d.y })),
      x,
      y,
      POWER_UP_DROP_MIN_SEPARATION,
      GAME_WIDTH,
      GAME_HEIGHT,
    );
    if (!placed) return null;
    x = placed.x;
    y = placed.y;

    const graphics = this.add.graphics();
    graphics.setPosition(x, y);
    if (isWeaponDrop(id)) {
      drawWeaponDrop(graphics, id, 0, 0, POWER_UP_DROP_SIZE);
    } else {
      drawPowerUpDrop(graphics, getPowerUpById(id).id, 0, 0, POWER_UP_DROP_SIZE);
    }
    graphics.setScale(0);

    const drop: PlayDrop = {
      dropId: id,
      powerUp: new PowerUp(isWeaponDrop(id) ? 'shield' : (id as PowerUpId)),
      weaponDropId: isWeaponDrop(id) ? id : undefined,
      x,
      y,
      graphics,
    };
    this.drops.push(drop);
    return drop;
  }

  /**
   * Advances the drop layer through the single shared sequence (gap 4):
   * advance the Bomb notice, apply the Magnet magnet, advance the lifecycle,
   * collect overlaps and advance the absorb VFX. The per-scene spawn
   * *source* (kill chance) stays in `_maybeDropPowerUp` (OQ6).
   */
  private _updateDrops(dt: number): void {
    this.drops = this._updateDropLayer(this.drops, dt);
  }

  /**
   * Game extras after a power-up is collected: the Extra Life extra life (keeping
   * the HUD lives counter aligned with run state). The Bomb bomb is handled
   * by the shared pulse path, not here.
   */
  protected override onPowerUpCollected(drop: PlayDrop): void {
    super.onPowerUpCollected(drop);
    this.runTelemetry.pickup('powerUp', drop.dropId);
    if (drop.dropId === 'extra_life') {
      this.gameState.addLife();
      this.effectsRegistry.setLives(this.gameState.lives);
    }
    // `mystery_ufo` needs no scene-local work: the pickup queues a drone spawn
    // in the shared registry and the shared `_updateDroneSpawning` pass turns
    // it into the visible collector drone (AH-0MV9G113S009B37I).
  }

  /** Weapon pickup hook: records the discrete pickup event (AC3). */
  protected override onWeaponCollected(drop: PlayDrop): void {
    this.runTelemetry.pickup('weapon', drop.weaponDropId ?? drop.dropId);
  }

  // ── Wave time limit (AH-0MU7JTG9R002ZWA6) ────────────────────────

  protected override getCombatMusicWaveEnemyBudget(): number | null {
    return this.combatMusicWaveEnemyBudget;
  }

  /**
   * The game's live wave timer is the authoritative wave clock while it runs;
   * outside it this delegates to the shared default derivation (elapsed since
   * the shared wave-start stamp) rather than running a second path, so the
   * game and the gyms feed the shared parameter through one hook
   * (AH-0MY90LTJU0041AMM AC2).
   */
  protected override getCombatMusicWaveElapsedSeconds(): number | null {
    if (!this.waveTimerActive) {
      return super.getCombatMusicWaveElapsedSeconds();
    }
    return WAVE_TIME_LIMIT_SECONDS - this.waveTimer;
  }

  /** The wave timer's own duration while it runs, the shared default outside it. */
  protected override getCombatMusicWaveDurationSeconds(): number | null {
    return this.waveTimerActive
      ? WAVE_TIME_LIMIT_SECONDS
      : super.getCombatMusicWaveDurationSeconds();
  }

  protected override getCombatMusicLives(): number {
    return this.gameState.lives;
  }

  /** Starts the countdown for the active (regular) wave; hidden for the boss. */
  private _startWaveTimer(): void {
    if (
      this.waveManager.bossTriggered ||
      this.waveManager.bossActive ||
      this.waveManager.bossDefeated ||
      // The mini-boss encounter has no wave time limit (like the final boss):
      // the level only completes when the mini-boss is defeated, so a timeout
      // must never carry the level past an undefeated mini-boss (AC2).
      this.waveManager.miniBossActive
    ) {
      this._hideWaveTimer();
      return;
    }
    this.waveTimer = WAVE_TIME_LIMIT_SECONDS;
    this.waveTimerActive = true;
  }

  /** Stops/hides the wave time-limit (transition pause, boss, expiry). */
  private _hideWaveTimer(): void {
    this.waveTimerActive = false;
    this.waveTimer = 0;
  }

  /** Counts the wave time-limit down; carries survivors over on expiry. */
  private _advanceWaveTimer(dt: number): void {
    if (!this.waveTimerActive) return;
    this.waveTimer = Math.max(0, this.waveTimer - dt);
    if (this.waveTimer <= 0) this._timeoutWave();
  }

  /**
   * Wave time-limit expired — carry-over semantics (AH-0MUNS3ZQ1002DJ9S).
   *
   * No detonation and no life penalty: every surviving non-asteroid enemy
   * persists in place, is adopted into the next wave's alive roster (so the
   * wave only clears once both the fresh spawns **and** the carried-over
   * survivors are destroyed), and continues moving/firing through the 3 s
   * transition pause. Asteroids persist independently and are never adopted
   * (they do not gate wave completion — AH-0MUJM746P000QAEO). If no enemies
   * remain, the timer is simply hidden (AC3).
   *
   * The wave advances via {@link _advanceAfterTimeout}; the survivors are
   * re-registered **after** the advance so the fresh wave's alive count is
   * already set and the adopted survivors are added on top of it.
   *
   * Gym↔game parity: the gyms keep survivors and spawn a fresh formation
   * through the shared `CombatScene._onWaveTimeout` path — the shared
   * detonation helper (`core/waveTimeout.ts`) is now a no-op.
   */
  private _timeoutWave(): void {
    // The mini-boss encounter is not time-limited: a timeout must never carry
    // the level past an undefeated mini-boss (AC2).
    if (this.waveManager.miniBossActive) {
      this._hideWaveTimer();
      return;
    }
    const survivors = this.spawned.filter((s) => s.entity.alive);
    if (survivors.length === 0) {
      // No enemies left to carry over — the penalty does not apply.
      this._hideWaveTimer();
      return;
    }

    // Non-blocking hazards carry over independently and are never
    // wave-accounted; only non-hazard survivors gate the next wave
    // (AH-0MUJM746P000QAEO, AH-0MV01EPM40008N8T).
    const carried = survivors.filter((s) => !isNonBlockingHazard(s.enemyKey));

    // No detonation, no life loss: advance the wave/level, then adopt the
    // surviving non-asteroid enemies so they count toward the next wave's
    // alive target (AH-0MUNS3ZQ1002DJ9S AC1/AC2).
    //
    // Adopt ONLY when the timeout actually advanced the wave/level. A
    // `continue` event means the manager did not transition (it believed the
    // wave was already clear, or the run is in a boss/over state); adopting
    // the survivors then would add phantom enemies to a wave that will never
    // be destroyed — permanently stuck wave accounting (AH-0MVCRBISU006NUN5
    // AC2). The survivors are still alive in that case and stay accounted by
    // whichever wave owns them.
    const event = this._advanceAfterTimeout();
    if (event === 'waveCleared' || event === 'levelCleared') {
      this.waveManager.adoptCarriedSurvivors(carried.length);
    }
  }

  /**
   * Advances the wave/level state machine after a timeout while keeping the
   * survivors alive: replays one destruction per remaining enemy so the
   * manager emits exactly one clear event, then reacts like any other wipe.
   * The caller re-adopts the survivors afterwards so they gate the next wave —
   * but only when the returned event shows the wave/level actually advanced
   * (`waveCleared` / `levelCleared`), never on `continue` (which would add
   * phantom, undestroyable enemies — AH-0MVCRBISU006NUN5 AC2).
   *
   * @returns the {@link WaveEvent} the replay produced.
   */
  private _advanceAfterTimeout(): WaveEvent {
    const wm = this.waveManager;
    let event: WaveEvent = 'continue';
    const defeated = wm.enemiesAlive;
    for (let i = 0; i < defeated; i += 1) event = wm.onEnemyDestroyed();
    switch (event) {
      case 'continue':
        return event;
      case 'waveCleared':
        this.runTelemetry.waveCleared(wm.level, wm.waveNumber);
        this._startTransition();
        return event;
      case 'levelCleared':
        this._onLevelCleared();
        return event;
      case 'bossTriggered':
        this.runTelemetry.bossTriggered();
        this.onBossTriggered();
        return event;
      case 'gameComplete':
        return event;
    }
  }

  /**
   * Collision pass used during the wave/level transition pause: player
   * bullets vs carried-over survivors (and the boss) plus ram collisions.
   *
   * Unlike the full {@link _handleCollisions} pass, enemy bullets vs the
   * player remain suspended for the pause — the transition is a breather
   * (AH-0MU7JTF9W008B8HW). Carried-over survivors still move and fire
   * (AH-0MUNS3ZQ1002DJ9S AC3); their shots simply land once the next wave
   * begins. Multi-hit enemies are handled by the shared
   * `onPlayerBulletHitsEnemy` seam.
   */
  private _handleCarriedSurvivorCollisions(): void {
    const playerHull = SHIP_SIZE / 2;

    // 1. Player bullets vs carried-over survivors (and the boss).
    const keptBullets: PlayerBullet[] = [];
    for (const pb of this.playerBullets) {
      let spent = false;
      for (const s of this.spawned) {
        if (!s.entity.alive) continue;
        if (
          this._overlaps(
            pb.x,
            pb.y,
            PLAYER_BULLET_RADIUS,
            s.entity.x,
            s.entity.y,
            s.entity.getHitRadius(),
          )
        ) {
          spent = this.onPlayerBulletHitsEnemy(s.entity, pb);
          if (spent) break;
        }
      }
      if (!spent) spent = this.onPlayerBulletHitsBoss(pb);
      if (!spent) keptBullets.push(pb);
    }
    this.playerBullets = keptBullets;

    if (!this.player || this.effectsRegistry.isPhased) return;

    // 2. Player body vs carried-over survivor body — both are hit.
    if (this.invulnerable <= 0) {
      for (const s of this.spawned) {
        if (!s.entity.alive) continue;
        if (
          this._overlaps(
            this.player.x,
            this.player.y,
            playerHull,
            s.entity.x,
            s.entity.y,
            s.entity.getHitRadius(),
          )
        ) {
          // A carried-over survivor that still carries a force field absorbs
          // the ram through the same shared branch the main collision pass
          // uses — one field hit, both sides survive (epic
          // AH-0MVJ8W4GE007OMNT AC2, Q6 = B). Once the field is down the
          // existing both-destroyed rule applies unchanged.
          if (!this._tryEnemyFieldAbsorbRam(s.entity)) {
            this.onPlayerRamsEnemy(s.entity);
            this._hitPlayer();
          }
          break;
        }
      }
    }
  }

  /** Redraws the horizontal wave time-limit bar (hidden when inactive). */
  private _drawWaveTimer(): void {
    if (!this.waveTimerBar) {
      this.waveTimerBar = this.add.graphics();
      this.waveTimerBar.setDepth(400);
    }
    const g = this.waveTimerBar;
    g.clear();
    if (!this.waveTimerActive) {
      g.setVisible(false);
      return;
    }
    g.setVisible(true);
    // Background track.
    g.fillStyle(0x111111, 0.85);
    g.fillRect(WAVE_TIMER_BAR_X, WAVE_TIMER_BAR_Y, WAVE_TIMER_BAR_WIDTH, WAVE_TIMER_BAR_HEIGHT);
    // Depleting fill.
    const ratio = Math.max(0, Math.min(1, this.waveTimer / WAVE_TIME_LIMIT_SECONDS));
    g.fillStyle(0x00ffff, 1);
    g.fillRect(WAVE_TIMER_BAR_X, WAVE_TIMER_BAR_Y, WAVE_TIMER_BAR_WIDTH * ratio, WAVE_TIMER_BAR_HEIGHT);
  }

  // ── HUD & run end ───────────────────────────────────────────────

  private _refreshHudText(): void {
    this.scoreText?.setText(`Score: ${this.gameState.score}`);
    this.levelText?.setText(this._progressLabel());
  }

  /** Transitions to GameOverScene with the final score. */
  /**
   * Publishes the live run position to the dev-gated page handle
   * (AH-0MVE01EY0008QEVX AC3). No-op in a production build; a thin wrapper so
   * `create`, `spawnWave` and `_finishRun` all report the same shape.
   */
  private _publishRunProgress(ended: boolean): void {
    publishRunProgress(
      this.waveManager.level,
      this.waveManager.waveNumber,
      this.waveManager.waveCount,
      ended,
    );
  }

  /**
   * Builds the `GameOverScene` start payload, handing off the live
   * combat-music player (when the destination scene exists) so the RESOLVE
   * ambient bed and victory/defeat stinger continue on the result screen
   * (AH-0MVMH3MP20008CZ8 AC1). Without a registered GameOverScene the player
   * is left to normal scene teardown instead of leaking an unowned voice.
   */
  private _runEndSceneData(
    base: Record<string, unknown>,
  ): Record<string, unknown> {
    let hasGameOverScene = false;
    try {
      hasGameOverScene = this.scene.manager.getScene('GameOverScene') !== null;
    } catch {
      hasGameOverScene = false;
    }
    if (!hasGameOverScene) return base;
    const player: MusicPlayer | null = this.detachCombatMusicForRunEnd();
    return player === null ? base : { ...base, musicPlayer: player };
  }

  private _finishRun(won: boolean): void {
    // Run-end music coda (AH-0MVMH3MP20008CZ8 AC1): request RESOLVE and fire
    // the terminal victory/defeat stinger before any scene transition; the
    // shared driver is idempotent, so a cue already fired at the boss death
    // frame is not repeated.
    this.notifyRunEndForMusic(won);
    // A lost run forfeits only its unbanked salvage; the hangar balance and the
    // ring survive the game over (AH-0MVUXC118004B4OX AC2).
    if (!won) this._forfeitUnbankedSalvage();
    // Run end (win/lose) is a discrete telemetry event (AH-0MUY08VVQ007HSSH).
    this.runTelemetry.runEnd(won, this.gameState.score);
    // Dev-gated end-of-run signal (AH-0MUXZ4BXK001QCEK), emitted *before* the
    // scene transition so a demo run that returns to the menu still signals.
    // `window` receives the `aihell:run-ended` CustomEvent and the
    // `window.__aiHellRunState` fallback; `npm run capture` consumes both.
    emitRunEndedSignal(won, this.gameState.score);
    // Publish the ended position so a capture driver can truncate the segment
    // early and report `endedEarly` (AH-0MVE01EY0008QEVX AC3/AC4).
    this._publishRunProgress(true);
    // Dev-gated auto-upload of the accumulated local sink (AH-0MVBMRK6X0069QDI).
    // Fire-and-forget: the flush + POST must never block or crash run end, so
    // the scene transitions below happen regardless of its outcome.
    this.devTelemetryUploadDone = this.flushAndUploadDevTelemetry();
    if (this.hangarWarDeployment) {
      // A hex deployment ends on the **hex map** (AH-0MWDC3L9I008INDP): run the
      // frontier tick — one tick of risen aggression and a purely algorithmic
      // attack — and hand its record to the map, which renders the numbers that
      // produced every hold and fall.
      // A winning deployment already resolved it before the capture (see
      // `_finaliseHangarWarMiniBossVictory`); a loss resolves it here. Either
      // way the map payload is this run's final war state.
      const pendingTick = this.pendingBetweenSortieTick;
      this.pendingBetweenSortieTick = null;
      // A lost deployment weakens the hex it attacked (AH-0MX2J3XXQ006ZTSC):
      // the tick caps that hex one point below its attack-time aggression, so
      // the persisted war the map shows carries the easier hex. The same
      // outcome is forwarded so a won tick defuses a queued attack and a lost
      // one resolves exactly as today (AH-0MWR34TO90042KLR). A win already
      // resolved its tick before the capture (`pendingTick`) and reuses it here,
      // so exactly one tick runs per sortie; the arcade run has no deployment
      // and never reaches this block.
      const tick = pendingTick ?? this._resolveBetweenSortieTick(won);
      const wasDemo = this.demoMode;
      if (wasDemo) {
        this.demoMode = false;
        this._disableDemoTakeOver();
      }
      // A winning hangar deployment presents **no** reward overlay: the wheel
      // and the empty-owned fallback are suppressed on the win path and the
      // fixed mineral bonus is banked instead (parent AH-0MWEVNBMM000QFO2,
      // producer Q1 = (c) / Q2 = (a) / Q3 = (b), recorded 2026-11-13), so no
      // payload is carried and nothing pauses the map. The map announces the
      // banked bonus before interaction resumes.
      //
      // The arcade campaign is unchanged: its in-run reward is resolved and
      // applied at the defeat frame exactly as shipped, and `pendingWinReward`
      // is only ever set on that path.
      const reward = won ? this.pendingWinReward : null;
      this.pendingWinReward = null;
      // The ring-end hangar assault the capture resolved
      // (AH-0MWEZZA4E0081NJ5): the map announces the ring win or the
      // hangar-falls campaign reset from the resolver's own record, so no
      // assault figure is re-derived on the map. `null` for a mid-ring capture
      // or the rush line (no assault fired).
      const assault = this.lastCapture?.assault ?? null;
      // The compact sortie result the map carries
      // (AH-0MWMGPS9R008SMEG, parent AH-0MWMFGXD6005WTMN). On a victory it
      // carries the capture cycle's **own** `HexCaptureResult` (never a
      // hand-copied subset of its reward fields, so a reward kind added to the
      // capture cycle reaches the map without a second copy edit); on a defeat
      // it carries the `forfeited` salvage `resolveDeploymentDefeat` settled
      // at the top of `_finishRun`. Transient launch data only — never
      // persisted, so a later menu/hangar re-entry shows no result.
      const sortieResult: SortieResultRecord = {
        hexId: this.hangarWarDeployment.hexId,
        won,
        score: this.gameState.score,
        winBonusMinerals: won ? this.winBonusBanked : 0,
        capture: won ? this.lastCapture : null,
        forfeited: won ? null : this.forfeitedSalvage,
      };
      this.scene.start(HEX_MAP_SCENE_KEY, {
        payload: this._hangarWarPayload(),
        record: tick?.record,
        won,
        score: this.gameState.score,
        reward,
        assault,
        sortieResult,
        // The bonus is read from the win resolution's own record — what it
        // actually added to the hangar balance — never a constant, so the map
        // can never announce a reward that was not banked
        // (AH-0MWNGYDIZ0037HGW Q3 = a). `_resolveHangarWarCapture` pays it
        // exactly once (capture path or hexless fallback) and a loss never
        // pays it, so this is 0 on a loss and on the arcade run.
        winBonusMinerals: won ? this.winBonusBanked : 0,
        demo: wasDemo,
        demoDwellMs: this.demoDwellMs,
        demoCycleIndex: this.demoCycleIndex,
      });
      return;
    }
    if (this.demoMode) {
      // Non-scoring demo (AC2): start the shared GameOverScene in demo mode so
      // it renders VICTORY/DEFEAT + final score without leaderboard
      // qualification or initials, then auto-returns to the menu after the
      // demo dwell (AH-0MUXZ4CAE008QRFZ). Demo runs never touch the
      // leaderboard, and normal play still reaches the interactive
      // GameOverScene unchanged (AC3).
      this.demoMode = false;
      this._disableDemoTakeOver();
      this.scene.start(
        'GameOverScene',
        this._runEndSceneData({
          won,
          score: this.gameState.score,
          demo: true,
          demoDwellMs: this.demoDwellMs,
          demoCycleIndex: this.demoCycleIndex,
        }),
      );
      return;
    }
    this.scene.start(
      'GameOverScene',
      this._runEndSceneData({ won, score: this.gameState.score }),
    );
  }

  /**
   * Flushes the recorder's buffered records into the dev JSONL sink, then
   * delivers the run to the dev server (AH-0MVBMRK6X0069QDI,
   * AH-0MVIRYGD1000JVY3, AH-0MW6NI6BW003RJWH).
   *
   * The dev streaming uploader has already sent every flushed batch; run end
   * sends the run's **final part** (`final: true`), which makes the server
   * store the run as one `session-*.jsonl` and enqueue exactly one evaluation.
   * When no streamer exists (a production build, or the dev import failed) the
   * pre-streaming whole-file upload is used unchanged.
   *
   * Fire-and-forget by contract: the caller uses `void`, every failure is
   * caught here (a dev-server outage must never block or crash run end), and
   * the uploader itself is a no-op outside a dev build or when the
   * share-telemetry setting is off.
   */
  private async flushAndUploadDevTelemetry(): Promise<void> {
    try {
      // Push what the recorder still holds into the sink before reading it.
      await this.runTelemetry.flush();
    } catch (error) {
      reportDevTelemetryFailure(error);
    }
    try {
      // The streamer is loaded through the gate ({@link
      // loadDevTelemetryStreamer}): Vite folds the loader's dev check to
      // `false` in a production build, so the dev-only protocol never ships in
      // the bundle (`npm run check-bundle`).
      await this.devTelemetryStreamerReady;
      const streamer = this.devTelemetryStreamer;
      if (streamer) {
        // The final part carries whatever the server has not confirmed yet,
        // including the records just flushed above.
        await streamer.finalise();
        return;
      }
      const upload = await loadDevTelemetryUploader();
      if (!upload) return;
      await upload({
        setting: loadSettings(),
        // The body is read straight out of the in-memory buffer; telemetry
        // never touches localStorage (AC1).
        readSink: () => this.runTelemetry.readBuffer(),
        // The buffer's byte count is metered by the sink's retention cap, so an
        // over-cap run is refused from it and the whole-buffer join+encode is
        // never paid for a payload that would be discarded
        // (AH-0MW2DC20A007TAVY, AC1).
        readSinkBytes: () => this.runTelemetry.readByteLength(),
        onError: reportDevTelemetryFailure,
      });
    } catch (error) {
      // Covers a dynamic-import failure in a dev build; the uploader itself
      // never rejects. Either way run end is unaffected.
      reportDevTelemetryFailure(error);
    }
  }

  // ── Public test / integration accessors ─────────────────────────

  /** The session game state (lives, score, level). */
  getGameState(): GameState {
    return this.gameState;
  }

  /** The wave/level progression manager. */
  getWaveManager(): WaveManager {
    return this.waveManager;
  }

  /** The active-effect registry. */
  getEffectsRegistry(): EffectsRegistry {
    return this.effectsRegistry;
  }

  /**
   * Mineral field the collector drones (Mystery UFO reward) seek, vacuum and
   * drop into — the game's live field, so the shared drone pass behaves
   * exactly like it does in the gyms (AH-0MV9G113S009B37I).
   */
  protected override getDroneMineralField(): Mineral[] {
    return this.minerals;
  }

  /**
   * Hold sink for a collector drone's ferried minerals: the run hold, with
   * the same HUD sync and hold-full choice every other mineral source uses.
   */
  protected override getDroneMineralSink(): DroneMineralSink {
    return {
      addMinerals: (amount: number) => {
        this.gameState.addMinerals(amount);
        this._syncMineralHud();
        this._requestHoldFullChoice();
      },
    };
  }

  /** The in-game HUD (lives counter + active effects), or null after teardown. */
  getHUD(): HUD | null {
    return this.hud;
  }

  /** The player ship, or null after teardown. */
  getPlayer(): Player | null {
    return this.player;
  }

  /** Whether the Shield shield bubble was drawn in the last visual update (for tests). */
  isShieldBubbleVisible(): boolean {
    return this.shieldBubbleDrawn;
  }

  /** Whether the Thorn Field aura was drawn in the last visual update (for tests). */
  isThornsAuraVisible(): boolean {
    return this.thornsAuraDrawn;
  }

  /** Whether the Chrono Field active-field ring was drawn in the last visual update (for tests). */
  isChronoFieldRingVisible(): boolean {
    return this.chronoFieldRingDrawn;
  }

  /** The scene-owned Chrono Field ring graphics (for tests; null after teardown). */
  getChronoFieldRing(): Phaser.GameObjects.Graphics | null {
    return this.chronoFieldRing;
  }

  /** Whether the Phase Shift phase ghost is currently active (for tests). */
  isPhaseGhostActive(): boolean {
    return this.effectsRegistry.isPhased;
  }

  /**
   * The active multi-hit boss encounter entity: the level's mini-boss while
   * it is active, otherwise the Central AI final boss (null before either
   * spawns). The shared combat core advances/targets whichever is active, so
   * the mini-boss runs the same tick, health bar and teleport avoidance as
   * the final boss.
   */
  getBoss(): Boss | null {
    return this.miniBoss ?? this.boss;
  }

  /** The active level's mini-boss entity, or null outside its encounter. */
  getMiniBoss(): MiniBoss | null {
    return this.miniBoss;
  }

  /**
   * Installs the mini-boss reward-consumer hook (reward feature seam). Fired
   * exactly once per mini-boss defeat, before the level advances (AC3).
   * Pass `null` to remove it.
   */
  setMiniBossRewardHook(hook: MiniBossDefeatHook | null): void {
    this.miniBossRewardHook = hook;
  }

  /**
   * Installs the mini-boss checkpoint-consumer hook (checkpoint feature seam).
   * Fired exactly once per mini-boss defeat, before the level advances (AC3).
   * Pass `null` to remove it.
   */
  setMiniBossCheckpointHook(hook: MiniBossDefeatHook | null): void {
    this.miniBossCheckpointHook = hook;
  }

  /**
   * Number of mini-boss encounters defeated this run (test/telemetry seam;
   * AC3 asserts the defeat hooks fire exactly once per increment).
   */
  getMiniBossDefeatCount(): number {
    return this.miniBossDefeats;
  }

  /** The boss's current health phase (1–4); 0 while no boss is present. */
  getBossPhase(): number {
    const boss = this.getBoss();
    return boss ? boss.getPhaseNumber() : 0;
  }

  /** Live enemies (one per spawned entity, destroyed ones included). */
  getEnemies(): EnemyEntity[] {
    return this.spawned.map((s) => s.entity);
  }

  /** Number of live enemies. */
  getAliveCount(): number {
    return this.spawned.filter((s) => s.entity.alive).length;
  }

  /**
   * The active timed wave's state (AH-0MUXYOV4C008MV0L AC14), read by the
   * demo bot so it can prioritise clearing the wave before the time limit
   * carries survivors over.
   */
  getWaveState(): {
    active: boolean;
    timeRemaining: number;
    timeLimit: number;
    spawning: boolean;
  } {
    return {
      active: this.waveTimerActive,
      timeRemaining: this.waveTimer,
      timeLimit: WAVE_TIME_LIMIT_SECONDS,
      // The spawn window (AH-0MX8U1UHA008Y0OQ): the wave clock can be running
      // while the wave's enemies are still growing in the wormhole, so the bot
      // needs the growth state to recognise a lifecycle gap with an empty
      // screen. Read from the live spawn animation, never a bot-side guess.
      spawning: this.spawned.some((spawn) => spawn.entity.isSpawning),
    };
  }

  /** Player bullets in flight. */
  getPlayerBullets(): PlayerBullet[] {
    return this.playerBullets.slice();
  }

  /** Enemy bullets in flight. */
  getEnemyBullets(): PlayEnemyBullet[] {
    return this.enemyBullets.slice();
  }

  /** Live power-up drops. */
  getDrops(): PlayDrop[] {
    return this.drops.slice();
  }

  /**
   * A drop weapon's verdict against the current boss, for the bot's boss
   * break-off whitelist (AH-0MX2HTNV3004IKEV · AC4).
   *
   * The verdict is read from the run's one hex matchup lookup
   * (`hexBossProfile.matchup`, the same source the damage and hangar intel
   * consume), never re-derived here: `effective` ⇒ the boss is weak against the
   * weapon (`strong`), `resisted` ⇒ `weak`, anything else `neutral`. Absent (no
   * fought hex / no live boss) so the bot never breaks off for a weapon whose
   * matchup it cannot know.
   */
  getBossMatchupForDrop(dropId: string): BossMatchup | undefined {
    const lookup = this.hexBossProfile?.matchup;
    if (!lookup || !this.getBoss()) return undefined;
    const verdict = lookup[dropId];
    if (verdict === 'effective') return 'strong';
    if (verdict === 'resisted') return 'weak';
    return 'neutral';
  }

  /**
   * Live entity counts for the dev performance probe (AH-0MVXV0DER009ER70).
   *
   * Adds the mineral count to the shared `CombatScene` implementation — the
   * only count the shipped game owns that the shared core cannot see. The
   * probe samples this at a low cadence, so the `spawned.map` inside
   * `getEnemyEntities()` is not on the measured frame's hot path.
   */
  override getPerformanceCounts(): PerformanceCounts {
    return { ...super.getPerformanceCounts(), minerals: this.minerals.length };
  }

  /** In-flight absorb animations for collected drops (test seam). */
  getCollectAnimations(): CollectAnimationHandle[] {
    return this.collectAnimations.slice();
  }

  /** True while a wave/level transition is in progress. */
  isTransitioning(): boolean {
    return this.transitionTimer > 0;
  }

  /**
   * Whether the run's outcome is already decided: the Central AI boss is dead
   * and the run is in its `VICTORY_TRANSITION_HOLD_MS` hold before
   * `GameOverScene`. Set on the lethal blow in {@link _damageBoss}, cleared on
   * scene create/restart — the same per-run flag that suppresses player fire
   * ({@link playerFireSuppressed}).
   *
   * Read by the deterministic stepping diagnostics so a finished-run stall is
   * named in a `stepUntil`/`stepGameUntil` failure instead of looking like a
   * too-small step budget (AH-0MWFLOUVH006GAPT), and by the hold-full guard
   * that must not open a void reward on an already-won run
   * (AH-0MWFLOYBY001POST).
   */
  isRunFinished(): boolean {
    return this.runFinished;
  }

  // ── Demo / attract mode (AH-0MUX495VG0014MIY) ───────────────────

  /**
   * Whether this run is the bot-driven demo/attract mode (AC1). Set when the
   * scene is started with `{ demo: true }` (or via `setDemoMode`).
   */
  /**
   * The dev-gated capture configuration this run will apply, or `null`
   * (`AH-0MVTNTHE0008UT2C`). Reported by the teaser's verification tests.
   */
  getSceneSetup(): SceneSetupState | null {
    return this.sceneSetup;
  }

  /**
   * The hold-full reward a capture configuration forces, or `null` for the
   * normal random choice (`AH-0MVTNTHE0008UT2C`).
   */
  getForcedMineralReward(): string | null {
    return this.sceneSetup?.mineralReward ?? null;
  }

  /**
   * The option a demo (bot) run auto-selects on the hold-full overlay
   * (`AH-0MVTNTHE0008UT2C` exposes it for verification).
   */
  preferredDemoChoiceIndex(): number {
    return this._preferredDemoChoiceIndex();
  }

  isDemoMode(): boolean {
    return this.demoMode;
  }

  /**
   * Turns demo mode on/off at runtime. On, the shared input seam consumes the
   * bot decision; off, control returns to the keyboard with no bot input read
   * (AC4/AC7). Used by the menu attract lifecycle and tests.
   */
  setDemoMode(demo: boolean): void {
    this.demoMode = demo;
    if (demo) {
      // Rebuild the brain/governor from the persisted bot-tuning config so a
      // mid-session re-enable flies the saved tuning (AH-0MV6MFDYG001E6PL,
      // AC3).
      this._applyBotTuning();
      // Start the human-like input layer from a clean slate. The demo keeps
      // the ship's configured control scheme (default `asteroids`); the
      // governor resolves the bot's steering intent to it
      // (AH-0MUX2NENC008AHOQ producer review).
      this.botGovernor.seed(this.getRunSeed());
      this.botGovernor.reset();
      this._enableDemoTakeOver();
    } else {
      this.appliedBotTuningName = null;
      this._disableDemoTakeOver();
    }
  }

  /**
   * Wires the press-to-take-over while the demo runs
   * (AH-0MUX4966Z0009P9Q AC3, AH-0MUYP6M6W006Z1AY AC1–AC3, AH-0MUYG8XHI0044MQ1):
   * a **movement key** (an arrow key or a configured movement binding) leaves
   * demo mode **in place** — the run keeps going, only the input source changes
   * from the bot to the player. Any **other** key (including ESC) returns to
   * the main menu, abandoning the demo run without scoring. The pointer stays
   * ignored. Idempotent.
   */
  private _enableDemoTakeOver(): void {
    if (this.demoTakeOverHandler) return;
    const handler = (event: KeyboardEvent): void => {
      if (event.repeat) return;
      if (this._isMovementKey(event)) {
        this.setDemoMode(false); // take over in place
        return;
      }
      // Any non-movement key (ESC, letters, numbers, function keys, etc.)
      // returns to the main menu — clean up the listener before the
      // transition so no stale handler leaks into the menu.
      this._disableDemoTakeOver();
      this.scene.start('MenuScene');
    };
    this.demoTakeOverHandler = handler;
    this.input.keyboard?.on('keydown', handler);
  }

  /**
   * Whether `event` is a deliberate movement key for demo take-over: an arrow
   * key (built-in defaults) or one of the resolved `moveUp`/`moveDown`/
   * `moveLeft`/`moveRight` bindings — the same source normal play uses, so a
   * rebind is honoured (AH-0MUYP6M6W006Z1AY AC2).
   */
  private _isMovementKey(event: KeyboardEvent): boolean {
    const name = this._normaliseKeyName(event.key);
    return (
      name === 'ArrowUp' ||
      name === 'ArrowDown' ||
      name === 'ArrowLeft' ||
      name === 'ArrowRight' ||
      this.movementKeyNames.has(name)
    );
  }

  /**
   * Normalises a DOM `KeyboardEvent.key` to the form stored for bindings:
   * single characters are lower-cased (so Shift + letter matches the
   * binding), named keys are compared verbatim.
   */
  private _normaliseKeyName(key: string): string {
    return key.length === 1 ? key.toLowerCase() : key;
  }

  /**
   * Removes the demo take-over listener. Called on take-over, on return-to-menu
   * and on scene shutdown, so no listener leaks across sessions (AC3/AC4).
   */
  private _disableDemoTakeOver(): void {
    const handler = this.demoTakeOverHandler;
    if (!handler) return;
    this.input.keyboard?.off('keydown', handler);
    this.demoTakeOverHandler = null;
  }

  // ── Pause control (parent AH-0MU9LPZ0G0015292) ──────────────────

  /**
   * Freezes (`true`) or resumes (`false`) the simulation. While paused,
   * `tick()` short-circuits so no subsystem advances: enemies stop
   * moving and firing, projectiles and countdown timers freeze, and the
   * player is frozen and invulnerable. Resuming continues from the exact
   * paused state with no elapsed time counted.
   */
  setPaused(paused: boolean): void {
    this.paused = paused;
  }

  /** Whether the simulation is currently frozen by the pause menu. */
  isPaused(): boolean {
    return this.paused;
  }

  /**
   * Runtime ESC handler: toggles the paused state. On the pause edge it
   * hands off to the full-screen `PauseScene` when one is registered
   * (registered by the PauseScene child in `gameConfig.ts`); the hand-off
   * is guarded so it is a harmless no-op before that scene exists.
   */
  togglePause(): void {
    if (this.paused) {
      this.setPaused(false);
      return;
    }
    this.setPaused(true);
    if (this.scene.manager.getScene('PauseScene')) {
      this.scene.pause();
      this.scene.launch('PauseScene', { origin: 'PlayScene' });
    }
  }

  // ── Minerals & the hold-full choice (GDD §4.5) ──────────────────

  /** Live mineral collectables currently on the field (copy). */
  getMinerals(): Mineral[] {
    return [...this.minerals];
  }

  /**
   * Spawns a mineral collectable at (x, y) and registers it on the field.
   * Public so the scene wiring and gym can place minerals deterministically.
   */
  spawnMineralAt(x: number, y: number): Mineral {
    const mineral = new Mineral(this, { x, y });
    this.minerals.push(mineral);
    return mineral;
  }

  /**
   * Spawns a red mineral **deposit** at (x, y) and registers it on the field.
   * The deposit is worth `MINERAL_DEPOSIT_VALUE` (10) in a single pickup and
   * is built through the shared `createMineralDeposit` seam, so its colour and
   * value can never drift from the kill-drop rule (AH-0MVJ79739008396I).
   */
  spawnMineralDepositAt(x: number, y: number): Mineral {
    const deposit = createMineralDeposit(this, x, y);
    this.minerals.push(deposit);
    return deposit;
  }

  /**
   * Spawns an asteroid of the given size tier at (x, y). Asteroids are NOT
   * registered with the WaveManager (AH-0MUJM746P000QAEO): they do not gate
   * wave completion and persist in the field across wave/level transitions.
   * Public so tests and the mineral gym can place asteroids deterministically.
   */
  spawnAsteroidAt(x: number, y: number, sizeTier: AsteroidSizeTier): Asteroid {
    const entity = new Asteroid(this, {
      x,
      y,
      formationOffset: { row: 0, col: 0 },
      sizeTier,
      rng: this.rng,
    });
    this.add.existing(entity);
    this.spawned.push({
      entity,
      enemyKey: 'asteroid',
      startX: 0,
      startY: 0,
      spacingX: 0,
      spacingY: 0,
    });
    return entity;
  }

  /**
   * Registers an already-constructed enemy in the live simulation (public
   * integration/test seam). Mirrors `GymFormationScene.registerDynamicEntity`
   * so the game and gym can be driven identically by parity tests (F4).
   */
  registerEnemy(entity: EnemyEntity, enemyKey: string): void {
    this.add.existing(entity);
    this.spawned.push({
      entity,
      enemyKey,
      startX: entity.x,
      startY: entity.y,
      spacingX: 0,
      spacingY: 0,
    });
  }

  /** Whether the hold-full choice overlay is currently open. */
  isMineralChoiceOpen(): boolean {
    return this.mineralChoiceOpen;
  }

  /** The options currently offered by the hold-full choice (copy). */
  getMineralChoiceOptions(): ChoiceOption[] {
    return [...this.mineralChoiceOptions];
  }

  /** Overrides the pluggable choice strategy (see `powerups/choice`). */
  setMineralChoiceStrategy(strategy: ChoiceStrategy): void {
    this.mineralChoiceStrategy = strategy;
  }

  /**
   * Opens the hold-full power-up choice: draws three distinct options from
   * the strategy and pauses play at the SceneManager level (mirroring
   * `PauseScene`), launching `MineralChoiceScene` when it is registered.
   * Returns the offered options. Idempotent while already open.
   */
  openMineralChoice(): ChoiceOption[] {
    if (this.mineralChoiceOpen) return [...this.mineralChoiceOptions];
    // The run's permanent snapshots, read once: the offer pool and the
    // top-left owned-loadout panel must never disagree about what the player
    // owns (AH-0MVCRKAPL000L68Y · AC2/AC3).
    const weaponLevels = this.player?.getWeaponLevels() ?? [];
    const powerUpLevels = this.player?.getPowerUpLevels() ?? [];
    this.mineralChoiceOptions = this.mineralChoiceStrategy.choose(3, this.rng, {
      // Offer level-ups for weapons the player already owns (parent
      // AH-0MUPMPCB2009J54J); an unarmed player falls back to the base pool.
      weaponLevels,
      // Offer level-ups for power-ups the player already owns (parent
      // AH-0MUV5CLVO002ZHS9); an unowned player falls back to the base pool.
      powerUpLevels,
      // Field pickups occupy a slot while they last, so the six-slot gate must
      // see the temporary half of the run's holdings (parent AH-0MVLIJT3M005HPHF
      // producer Q4a/Q6a: at full slots only offer items currently in the slots).
      tempPowerUpIds: this.player?.getTempPowerUpIds() ?? [],
      tempWeaponIds: this.player?.getTempWeaponIds() ?? [],
      // The run's resolved equipment cap (AH-0MY7ZD3S5007H4HE): the
      // six-slot gate sees the bay hull's raised capacity.
      cap: this.runEquipmentCap,
      // Ring-gated Hex War rewards (parent AH-0MXCGXMUC009G97Q): undefined in a
      // Skirmish, so its candidate list is byte-identical to today.
      ...(this.ringEligibleDropIds
        ? { ringEligibleIds: this.ringEligibleDropIds }
        : {}),
    });
    // A capture configuration forces the resolution (AH-0MVTNTHE0008UT2C):
    // offering it first makes the demo auto-select deterministic, so a
    // scripted beat's pay-off is the same every run. In a Hangar War
    // deployment the forced reward is injected only when the current ring can
    // field it (parent AH-0MXCGXMUC009G97Q) — an out-of-ring forced reward is
    // dropped and the choice keeps its three ring-eligible options.
    const forcedReward = this.getForcedMineralReward();
    if (forcedReward !== null) {
      const forcedOption = toChoiceOption(forcedReward as DropId);
      const forcedIsRingEligible =
        !this.ringEligibleDropIds ||
        this.ringEligibleDropIds.has(forcedOption.id);
      if (forcedIsRingEligible) {
        this.mineralChoiceOptions = [
          forcedOption,
          ...this.mineralChoiceOptions.filter(
            (option) => option.id !== forcedOption.id,
          ),
        ];
      }
    }
    this.mineralChoiceOpen = true;
    this.runTelemetry.holdFull(this.mineralChoiceOptions.map((o) => o.id));
    this.setPaused(true);
    // Fade the ship's engine hum out across the pause (the ship is idle
    // behind the overlay); it ramps back in on resume (AH-0MV70Y2XY005J2HI).
    this.fadeThrusterHumForHoldFull();
    if (this.scene.manager.getScene('MineralChoiceScene')) {
      this.scene.pause();
      // Pass the exact options (and the active strategy) the overlay must
      // present, so the displayed option is the option applied. Without
      // this the overlay draws its own independent sample and
      // `selectMineralChoice(index)` applies a different option than the
      // label shown (AH-0MUHMXWGC0058BO4 · AC1).
      this.scene.launch('MineralChoiceScene', {
        origin: 'PlayScene',
        options: [...this.mineralChoiceOptions],
        // Top-left permanent loadout panel, built from the same permanent
        // snapshots the offers were priced from (AH-0MVCRKAPL000L68Y).
        ownedUpgrades: buildOwnedLoadout(powerUpLevels, weaponLevels),
        // Frozen player-fire schedule: the active player weapons + beat-grid
        // phase at the moment the overlay opens, so the reduced-volume ghost
        // fire continues on the same grid while paused (AH-0MV55O9R5005W6J0).
        fireSchedule: buildHoldFullFireSchedule(this.player),
        // Demo mode auto-selects after a human-like delay so the bot never
        // stalls on the overlay; normal play waits for a real selection
        // (AH-0MUXXQ1MN002RXGB · AC4/AC5). The bot always takes the first
        // option: the former Extra Life preference is retired because the kind
        // is never offered by a reward surface any more
        // (parent AH-0MW10ZVLH005IJRM AC4).
        ...(this.demoMode
          ? {
              autoSelectMs: BOT_MINERAL_CHOICE_DELAY_MS,
              autoSelectIndex: this._preferredDemoChoiceIndex(),
            }
          : {}),
        // Single overlay contract (AH-0MUII3DHM008L7JF · AC3): the launcher
        // supplies the selection callback; the overlay never reaches back
        // into `PlayScene` by key.
        onSelect: (index: number) => this.selectMineralChoice(index),
      });
    }
    return [...this.mineralChoiceOptions];
  }

  /**
   * The demo bot's hold-full auto-select index: the first option.
   *
   * The former "prefer an offered Extra Life while below the life cap"
   * preference (AH-0MV03GXZQ00801T4 · AC1) is **retired**: Extra Life is a
   * field-pickup-only kind now, so no reward surface can offer it and the
   * branch could never fire (parent AH-0MW10ZVLH005IJRM AC4). The retained
   * behaviour is unchanged in every case that remains reachable:
   *
   * - a **forced** reward is the scripted pay-off and is always option 0;
   * - a run at the life cap had nothing to gain from a life offer and took
   *   option 0 as well.
   *
   * The bot's **on-screen** Extra Life pursuit is untouched — field pickups
   * still exist and still grant +1 life.
   */
  private _preferredDemoChoiceIndex(): number {
    // A forced reward is the scripted pay-off: always take it. Everything
    // else (including a run at the life cap) takes the first option.
    return 0;
  }

  /**
   * Resolves the hold-full choice: applies the chosen option to the player
   * permanently for the run, resumes play, and resets the hold to 0 carrying
   * any overflow (store = collected − capacity). Returns the chosen option,
   * or null for an out-of-range index.
   */
  selectMineralChoice(index: number): ChoiceOption | null {
    // The mini-boss reward reuses the overlay; route its selection through
    // the reward resolver (no hold reset — a reward is not a hold-full drop).
    if (this.miniBossRewardOpen) return this.selectMiniBossReward(index);
    const option = this.mineralChoiceOptions[index];
    if (!option) return null;
    this.runTelemetry.choiceSelected(index, option.id);
    this._applyChoicePermanently(option);
    this.mineralChoiceOpen = false;
    this.mineralChoiceOptions = [];
    this.gameState.resolveHold();
    this._syncMineralHud();
    // Re-base the frozen beat clock across the overlay + countdown pause so
    // the ship's real fire resumes phase-locked on the grid the metronome
    // ghosted (AH-0MV55OAQT004NMSN · AC3).
    const overlay = this.scene.manager.getScene(
      'MineralChoiceScene',
    ) as MineralChoiceScene | null;
    this.rebaseBeatClockForHoldFullResume(overlay?.getOverlayElapsedMs() ?? 0);
    this.setPaused(false);
    // Resume the SceneManager-level pause that accompanied the overlay.
    if (this.scene.manager.getScene('MineralChoiceScene')) {
      this.scene.resume();
    }
    return option;
  }

  /** Applies a chosen option permanently for the current run. */
  private _applyChoicePermanently(option: ChoiceOption): void {
    // Shared reward application — the same code the gyms run, so a choice
    // grants the same effect in every scene (AH-0MUII3DHM008L7JF · AC4).
    applyMineralChoiceReward(option, this.effectsRegistry, this.player);
  }

  /**
   * Collects a mineral: credits its **worth** to the hold and opens the choice
   * when full. An ordinary dot is worth `mineralCollectAmount` (1); a red
   * deposit is worth `MINERAL_DEPOSIT_VALUE` (10) and pays out in this single
   * pickup (AH-0MVJ79739008396I).
   *
   * @param mineral — the collected mineral whose `value` is credited.
   */
  private _collectMineral(mineral: Mineral): void {
    this.gameState.addMinerals(mineral.value);
    this.runTelemetry.mineralCollected(this.gameState.minerals);
    this._syncMineralHud();
    // Every player pickup plays the one shared chime, exactly once per
    // collected mineral (AH-0MWNMRDY60005Z4K). The snapshot is taken after
    // the credit, so the mineral that fills the hold sounds the full-hull
    // note (AH-0MWW377CQ001QWQI); the dispatch stays before the hold-full
    // choice overlay opens so the confirmation precedes the pause.
    this.noteMineralCollected({
      store: this.gameState.minerals,
      capacity: this.gameState.mineralCapacity,
    });
    this._requestHoldFullChoice();
  }

  /**
   * Requests the hold-full choice when the hold just filled, deferring it
   * while the active mini-boss encounter is finalising.
   *
   * The mini-boss death sweep animates on this scene's own clock and its
   * completion (`onComplete`) is the **only** route that finalises the
   * encounter — the reward overlay plus the single wave/level advance. A
   * hold-full choice pauses this scene (`openMineralChoice` →
   * `setPaused(true)` + `scene.pause()`), which freezes that clock, the burst
   * tweens and the sweep's completion watchdog with it. A mineral collected in
   * the same window a mini-boss dies therefore used to wedge the level clear
   * mid-cascade: no reward, no advance, nothing on screen to shoot — exactly
   * the "clearing level 2 does nothing" report this fix closes
   * (AH-0MVZJ76BP000051B).
   *
   * Deferring keeps the established pause semantics for the choice while the
   * encounter's own presentation finishes; {@link
   * PlayScene._flushPendingHoldFullChoice} opens it on the first free tick.
   */
  private _requestHoldFullChoice(): void {
    // A won run has nothing left to spend a run-scoped reward on, so a
    // mineral that fills the hold after the boss died (lingering drops, phase
    // minions, asteroids) must never open a void choice: the victory
    // celebration leads straight to the score screen, and the choice's pause
    // would freeze the `VICTORY_TRANSITION_HOLD_MS` → `GameOverScene`
    // transition (AH-0MWFLOYBY001POST · AC1). The mineral is still credited —
    // only the reward surface is suppressed — and nothing is queued in place
    // of the choice. Gyms have no run-finished state, so this is a game-only
    // guard (parity check recorded on AH-0MWFLOYBY001POST).
    if (this.runFinished) return;
    if (!this.gameState.isHoldFull()) return;
    if (this.mineralChoiceOpen) return;
    // The encounter owns the scene until its sweep completes and its reward
    // overlay is resolved; opening a pausing overlay now would freeze it.
    if (this.isMiniBossSweepActive() || this.miniBossRewardOpen) {
      this.holdFullChoicePending = true;
      return;
    }
    this.openMineralChoice();
  }

  /**
   * Opens a hold-full choice that was deferred by the mini-boss encounter, on
   * the first tick where no overlay owns the scene and the hold is still full.
   * Idempotent and a no-op when nothing is pending.
   */
  private _flushPendingHoldFullChoice(): void {
    if (!this.holdFullChoicePending) return;
    // A hold-full request deferred before the run finished (a mineral
    // collected during the final encounter's sweep/reward window) is
    // **dropped** once the run is won: flushing it into the pausing overlay
    // on the victory hold would gate the `GameOverScene` transition on an
    // upgrade no run is left to use (AH-0MWFLOYBY001POST · AC2).
    if (this.runFinished) {
      this.holdFullChoicePending = false;
      return;
    }
    if (this.isMiniBossSweepActive() || this.miniBossRewardOpen) return;
    if (this.mineralChoiceOpen || this.paused) return;
    this.holdFullChoicePending = false;
    if (!this.gameState.isHoldFull()) return;
    this.openMineralChoice();
  }

  /** Mirrors the GameState hold onto the HUD mineral hold bar. */
  private _syncMineralHud(): void {
    this.hud?.setMineralStore(
      this.gameState.minerals,
      this.gameState.mineralCapacity,
    );
  }

  /** Whether the wave time-limit is currently counting down. */
  isWaveTimerActive(): boolean {
    return this.waveTimerActive;
  }

  /** Seconds remaining on the wave time-limit (0 when inactive). */
  getWaveTimerRemaining(): number {
    return this.waveTimer;
  }

  /** The rendered wave time-limit bar, or null before the first draw. */
  getWaveTimerBar(): Phaser.GameObjects.Graphics | null {
    return this.waveTimerBar;
  }

  /** Sets the wave time-limit remaining (tuning/test seam). */
  setWaveTimerRemaining(seconds: number): void {
    this.waveTimer = Math.max(0, seconds);
    this.waveTimerActive = this.waveTimer > 0;
  }

  /** True while the level/wave announcement banner is on screen. */
  isBannerVisible(): boolean {
    return this.bannerText?.visible ?? false;
  }

  /**
   * The persistent level/wave progress readout text, e.g.
   * `Level 1 of 10, Wave 1 of 2` (or `Boss` during the boss encounter).
   */
  getLevelText(): string {
    return this.levelText?.text ?? '';
  }

  /** Current banner text (empty string when no banner has been shown yet). */
  getBannerText(): string {
    return this.bannerText?.text ?? '';
  }

  /**
   * The banner's background CSS colour (empty string before it is shown).
   * Exposed so the semi-transparent background can be pinned by tests
   * (AH-0MV8BQ75V005QNZ1).
   */
  getBannerBackgroundColor(): string {
    return this.bannerText?.style.backgroundColor ?? '';
  }

  /**
   * Seconds left before the banner auto-hides (0 when it is hidden). Exposed
   * so tests can pin the transient window without depending on how much of
   * it the boot already consumed (AH-0MV8BQ75V005QNZ1).
   */
  getBannerTimeRemaining(): number {
    return this.bannerTimer;
  }

  /** Seconds remaining on the transition pause (0 when not transitioning). */
  getTransitionRemaining(): number {
    return this.transitionTimer;
  }

  /** Number of times the player has been hit. */
  getHitCount(): number {
    return this.playerHitCount;
  }

  /** Active composed player-death juice effects (empty once torn down). */
  getPlayerDeathEffects(): Phaser.GameObjects.GameObject[] {
    return this.playerDeathEffects.slice();
  }

  /**
   * The live in-run victory celebration display objects (shared
   * `spawnVictoryJuice` layers). Shrinks as each tween completes and is
   * emptied on SHUTDOWN. Exposed for victory-trigger / teardown tests.
   */
  getVictoryEffects(): Phaser.GameObjects.GameObject[] {
    return this.victoryEffects;
  }

  /** True while the player is invulnerable after a hit. */
  isPlayerInvulnerable(): boolean {
    return this.invulnerable > 0;
  }

  /**
   * Injects an RNG for deterministic drop rolls (tests).
   *
   * Also shared with the shared core's random-AOE seam. Because it is an
   * explicit injection, `create()` will not overwrite it with a
   * seed-derived stream, so the injected sequence is preserved across a
   * restart.
   */
  setRng(rng: () => number): void {
    this.rng = rng;
    this.sceneRng = rng;
    this.rngInjected = true;
    const rules = loadRules();
    this.dropSpawner = this._buildDefaultDropSpawner(
      rules.powerUpWeights,
      rules.weaponWeights,
      rng,
    );
  }

  /**
   * Injects the per-run seed (tests / headless runner seam). It is read at
   * the next `create()`; when never injected, `create()` generates a fresh
   * random seed so production runs differ from one another.
   */
  setRunSeed(seed: number): void {
    this.injectedRunSeed = normaliseSeed(seed);
  }

  /**
   * The seed driving every gameplay RNG draw for the current run
   * (AH-0MUY08V6W001SJJN). Assigned by {@link _initRunSeed} at scene start,
   * so it is always a valid 32-bit integer once the scene has been created.
   */
  getRunSeed(): number {
    return this.runSeed;
  }

  /**
   * The ship's current life count (satisfied for the bot snapshot builder,
   * AH-0MV03GXZQ00801T4).
   */
  getLives(): number {
    return this.gameState.lives;
  }

  /**
   * The run's life cap (from the existing run state, AH-0MV03GXZQ00801T4 ·
   * AC3). The bot reads this rather than hard-coding a cap of its own.
   */
  getLivesCap(): number {
    return MAX_LIVES;
  }

  /**
   * Injects a telemetry recorder (test/headless seam,
   * AH-0MUY08VVQ007HSSH). The next `create()` uses it in place of the
   * environment-configured recorder, letting a test capture a run's records
   * without enabling telemetry for the whole suite.
   */
  setTelemetryRecorder(recorder: TelemetryRecorder): void {
    this.injectedTelemetryRecorder = recorder;
  }

  /** Whether live run recording is enabled (test/inspection seam). */
  isTelemetryEnabled(): boolean {
    return this.runTelemetry.enabled;
  }

  /**
   * Test/headless seam: settles this run's whole telemetry pipeline.
   *
   * Flushes the recorder (so the last batch reaches the dev sink and its
   * post-flush trigger fires), awaits the run-end delivery when the run has
   * ended, then waits for every queued part to settle.
   *
   * A test that enables dev recording awaits this **before** it tears the scene
   * down (and before it unstubs `fetch`), so no part — and no retry that
   * outlives the test — is delivered into whatever `fetch` the *next* test
   * installs. Without it, a previous test's pending part lands in the next
   * test's spy and breaks its assertions (AH-0MXM1TDCA007CLBE).
   */
  async settleTelemetry(): Promise<void> {
    try {
      await this.runTelemetry.flush();
    } catch (error) {
      reportDevTelemetryFailure(error);
    }
    await this.devTelemetryUploadDone;
    await this.devTelemetryStreamerReady;
    await this.devTelemetryStreamer?.whenIdle();
  }

  /**
   * Installs the instrumentation for this run: the injected recorder when one
   * was supplied via {@link setTelemetryRecorder}, else one built from the
   * environment config (disabled by default). Writes the run header (seed +
   * build) and the `run_start` event.
   */
  private _initTelemetry(): void {
    // The persisted settings carry the dev share-telemetry flag; the dev gate
    // is applied once, inside `resolveEffectiveTelemetryConfig` (see
    // `src/telemetry/devMode.ts`), so a stock dev session records from run
    // start (AH-0MVBMRIB800201KK).
    const settings = loadSettings();
    const recorder =
      this.injectedTelemetryRecorder ??
      createTelemetryRecorder(
        resolveEffectiveTelemetryConfig(
          import.meta.env,
          loadTelemetryConsent(),
          settings,
        ),
        {
          build: resolveBuildInfo(),
          // Every flushed batch becomes one streamed part: the observer never
          // clears the buffer, it is only the trigger
          // (AH-0MW6NI6BW003RJWH).
          onFlush: this.getTelemetryBatchObserver(),
        },
      );
    this.runTelemetry = new RunTelemetry(recorder);
    // Dev-only page accessor over the run's in-memory buffer: the dev CLI
    // tooling (`npm run record` / `capture` / `verify-dev-telemetry`) reads
    // the run from here instead of the retired localStorage sink
    // (AH-0MVIRYGD1000JVY3, AC5). The installer is dev-gated, so a production
    // bundle never writes the global.
    installDevTelemetryBuffer(
      () => this.runTelemetry.readBuffer(),
      () => this.runTelemetry.readByteLength(),
    );
    this.runTelemetry.startRun(this.getRunSeed());
    // Subscribe the streaming uploader to the run that just started. The load
    // is async (a dynamic import the production build eliminates) but the
    // streamer reads the buffer, so a late load still streams every record.
    this.devTelemetryStreamer = null;
    this.devTelemetryFlushPending = false;
    this.devTelemetryGeneration += 1;
    // Bind the load to the run's own instrumentation, so a streamer that
    // outlives this run reads that run's buffer (never the next run's).
    this.devTelemetryStreamerReady = this._connectDevTelemetryStream(
      this.devTelemetryGeneration,
      this.runTelemetry,
    );
  }

  /**
   * The dev sink's post-flush observer for this scene: each flushed batch is
   * handed to the streaming uploader, which streams the records beyond the
   * server-confirmed offset (AH-0MW6NI6BW003RJWH).
   *
   * Public as a test/headless seam, mirroring {@link setTelemetryRecorder}: an
   * injected recorder's sink is wired with this observer so the streaming path
   * is exercised through the real seam rather than a copy.
   */
  getTelemetryBatchObserver(): TelemetryBatchObserver {
    return (deltaNdjson: string): void => {
      const streamer = this.devTelemetryStreamer;
      if (streamer) {
        streamer.push(deltaNdjson);
        return;
      }
      // The dev loader is still resolving: remember that there is work pending
      // so the batches already flushed are streamed as soon as it arrives.
      this.devTelemetryFlushPending = true;
    };
  }

  /**
   * Loads the dev-only streaming uploader (never throws) and binds it to the
   * current run's identity.
   *
   * @param generation - The run generation this load belongs to; a load that
   *   resolves after a newer run started is discarded.
   * @param runTelemetry - The run's instrumentation (its buffer is the source
   *   of truth for the parts).
   */
  private async _connectDevTelemetryStream(
    generation: number,
    runTelemetry: RunTelemetry,
  ): Promise<void> {
    try {
      const create = await loadDevTelemetryStreamer();
      if (!create) return;
      // A newer run took over while the module was loading: this streamer would
      // belong to a finished run and must not be installed.
      if (generation !== this.devTelemetryGeneration) return;
      const identity = runTelemetry.runIdentity;
      if (!identity) return;
      this.devTelemetryStreamer = create({
        runSeed: identity.runSeed,
        startedAt: identity.startedAt,
        // The buffer is canonical and never cleared by the streamer. The
        // windowed-read/drain seam (F3) keeps a large backlog from ever being
        // re-joined whole: the streamer reads only the unconfirmed window.
        readBuffer: () => runTelemetry.readBuffer(),
        readWindow: (fromRecord, limits) => runTelemetry.readWindow(fromRecord, limits),
        dropConfirmed: (absoluteCount) => runTelemetry.dropConfirmed(absoluteCount),
        // Part build + send runs off the frame task so telemetry serialisation
        // never holds the Phaser update/rAF step (AH-0MWDGQ0PB000YZ9N).
        defer: deferOffFrame,
        // Read at send time, so the setting behaves exactly as it does for the
        // whole-file run-end upload.
        getSetting: () => loadSettings(),
        onError: reportDevTelemetryFailure,
      });
      if (this.devTelemetryFlushPending) {
        this.devTelemetryFlushPending = false;
        // The streamer re-reads the buffer, so the buffered content is both a
        // valid trigger and exactly what still needs streaming.
        this.devTelemetryStreamer.push(runTelemetry.readBuffer() ?? '');
      }
    } catch (error) {
      // Covers a dynamic-import failure in a dev build; run end is unaffected.
      reportDevTelemetryFailure(error);
    }
  }

  /**
   * Records the per-tick state vector + the input actually applied
   * (AH-0MUY08VVQ007HSSH, AC1/AC2/AC4). When telemetry is disabled this is a
   * single boolean check — no snapshot is built and nothing is serialised
   * (AC5). `player.getInput()` is the input the shared player step applied, so
   * bot and human alike are captured through one seam (AC4).
   */
  private _recordTelemetryTick(): void {
    if (!this.runTelemetry.enabled) return;
    const player = this.player;
    // `freeze: false`: the state builder copies every field it carries and the
    // snapshot is dropped immediately, so deep-freezing it was a second full
    // traversal of a graph that can hold thousands of entries per recorded
    // frame (AH-0MW2DC20A007TAVY). The bot-AI snapshot above stays frozen.
    this.runTelemetry.recordTick(
      buildRunTelemetryState(buildBotSnapshot(this, { freeze: false }), this._telemetryExtras()),
      serialiseTelemetryInput(player?.getInput() ?? null),
    );
  }

  /** The non-snapshot run state the tick vector carries (AC1). */
  private _telemetryExtras(): RunTelemetryExtras {
    const player = this.player;
    const explosions = getExplosionVfxCounts();
    return {
      heading: player?.getHeading() ?? 0,
      lives: this.gameState.lives,
      invulnerable: this.invulnerable > 0,
      minerals: this.gameState.minerals,
      mineralCapacity: this.gameState.mineralCapacity,
      weaponLevels: player?.getWeaponLevels() ?? [],
      powerUpLevels: player?.getPowerUpLevels() ?? [],
      enemyExplosions: explosions.enemy,
      bossExplosions: explosions.boss,
      playerExplosions: explosions.player,
      // Near-miss credit feeds only the promo recording series
      // (AH-0MX5BJWVE008B7W1): it never touches score, HUD or audio.
      nearMisses: this.getGrazeCount(),
    };
  }

  /**
   * Resolves and installs the run's RNG stream. Called once at the top of
   * `create()` before any gameplay draw:
   *
   * 1. seed = explicit {@link setRunSeed} value, else a fresh
   *    {@link randomSeed};
   * 2. unless an RNG was injected via {@link setRng}, install a
   *    {@link createSeededRng} stream for that seed (also wiring the shared
   *    core AOE seam);
   * 3. mirror the seed onto `GameState` for telemetry.
   */
  private _initRunSeed(): void {
    // Precedence: an explicitly injected seed (launch data, checkpoint resume
    // or a hangar deployment) wins, then a promo scenario's authored seed
    // (AH-0MVSDM8SE0081WU7), then the dev `seed` URL parameter, then a fresh
    // random seed.
    const seed = this.injectedRunSeed
      ?? this.promoScenario?.seed
      ?? this._devRunSeed()
      ?? randomSeed();
    this.runSeed = seed;
    if (!this.rngInjected) {
      this.rng = createSeededRng(seed);
      this.sceneRng = this.rng;
    }
    this.gameState.runSeed = seed;
  }

  /**
   * The deterministic run seed a dev build requested through the `seed` URL
   * query parameter, or `null` (AH-0MUY08W7Y004GATZ). Dev-gated so a
   * production build ignores the parameter entirely and always draws a fresh
   * random seed.
   */
  private _devRunSeed(): number | null {
    if (!isDevScenarioEnabled() || typeof window === 'undefined') return null;
    return resolveDevSeed(window.location?.search ?? '');
  }

  /**
   * Enables or disables random offscreen asteroid spawning (default enabled).
   * Disabling immediately drops any pending plan and clears the released
   * counter; re-enabling takes effect from the next `spawnWave()`. A tuning
   * and test seam mirroring `setRng` / `setWaveTimerRemaining`.
   */
  setAsteroidSpawnerEnabled(enabled: boolean): void {
    this.asteroidSpawnerEnabled = enabled;
    if (!enabled) this.asteroidHazard.reset();
  }

  /**
   * Enables/disables the ghost-pursuer plan independently of the wave
   * `ghosts: true` opt-in (classic-arcade archetype, AH-0MV01EH2U008XT3Q).
   * Disabling immediately drops any pending plan and clears the released
   * counter; re-enabling takes effect from the next `spawnWave()`. Tuning and
   * test seam mirroring `setAsteroidSpawnerEnabled`.
   */
  setGhostSpawnerEnabled(enabled: boolean): void {
    this.ghostSpawnerEnabled = enabled;
    if (!enabled) {
      this.pendingGhostSpawns = [];
      this.ghostsSpawnedThisWave = 0;
    }
  }

  /**
   * Enables/disables the Centipede plan independently of the wave
   * `centipede: true` opt-in (classic-arcade archetype, AH-0MV01EJ92008ZZ86).
   * Disabling immediately drops any pending plan; re-enabling takes effect
   * from the next `spawnWave()`. Tuning and test seam mirroring
   * `setGhostSpawnerEnabled`.
   */
  setCentipedeSpawnerEnabled(enabled: boolean): void {
    this.centipedeSpawnerEnabled = enabled;
    if (!enabled) {
      this.pendingCentipedeSpawn = null;
      this.centipedeSpawnedThisWave = false;
    }
  }

  /**
   * Enables/disables the Robotron homing-horde plan independently of the wave
   * `horde: true` opt-in (classic-arcade archetype, AH-0MV01EKTL001NRE6).
   * Disabling immediately drops any pending plan and clears the released
   * counter; re-enabling takes effect from the next `spawnWave()`. Tuning and
   * test seam mirroring `setCentipedeSpawnerEnabled`.
   */
  setHordeSpawnerEnabled(enabled: boolean): void {
    this.hordeSpawnerEnabled = enabled;
    if (!enabled) {
      this.pendingHordeSpawns = [];
      this.hordeSpawnedThisWave = 0;
    }
  }

  /**
   * Enables/disables the telegraphed orbital-strike plan (Missile Command
   * archetype, AH-0MV01ENX00055CG1). Disabling immediately drops any pending
   * plan and clears the released counter; re-enabling takes effect from the
   * next `spawnWave()`. Tuning and test seam mirroring
   * `setHordeSpawnerEnabled`.
   */
  setOrbitalStrikeSpawnerEnabled(enabled: boolean): void {
    this.orbitalStrikeSpawnerEnabled = enabled;
    if (!enabled) {
      this.pendingStrikeSpawns = [];
      this.strikesSpawnedThisWave = 0;
    }
  }

  /**
   * Enables/disables the Frogger lane-traffic plan (classic-arcade archetype,
   * AH-0MV01EPM40008N8T). Disabling immediately drops any pending plan and
   * clears the released counter; re-enabling takes effect from the next
   * `spawnWave()`. Tuning and test seam mirroring `setHordeSpawnerEnabled`.
   */
  setLaneTrafficSpawnerEnabled(enabled: boolean): void {
    this.laneTrafficSpawnerEnabled = enabled;
    if (!enabled) {
      this.pendingLaneTrafficSpawns = [];
      this.laneTrafficSpawnedThisWave = 0;
    }
  }
}

/**
 * Schedules part build + send off the frame task
 * (AH-0MWDGQ0PB000YZ9N). A microtask defers the work until after the
 * current Phaser update/rAF task returns (so the update step is never held),
 * and it is flushed by the test bridge (`drainMicrotasks`); a zero-delay
 * macrotask is only a fallback for environments without `queueMicrotask`.
 */
function deferOffFrame(task: () => void): void {
  const enqueueMicrotask = (globalThis as {
    queueMicrotask?: (cb: () => void) => unknown;
  }).queueMicrotask;
  if (typeof enqueueMicrotask === 'function') {
    enqueueMicrotask(task);
    return;
  }
  setTimeout(task, 0);
}

/**
 * Reports a dev-mode telemetry failure without ever propagating it: the
 * recorder flush and the end-of-run upload are fire-and-forget, so a failing
 * dev server must not affect the game (AH-0MVBMRK6X0069QDI).
 */
function reportDevTelemetryFailure(error: unknown): void {
  console.warn('[telemetry] dev upload skipped after an error:', error);
}

/** Re-exported so consumers need not import from `core/rules` directly. */
export { DEFAULT_RULES };
