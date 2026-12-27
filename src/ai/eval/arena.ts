/**
 * Deterministic headless arena for the same-seed evaluation harness
 * (AH-0MUY08XLD009K4W4, AC1/AC5/AC6).
 *
 * The arena drives a real {@link BotPolicy} — the competent brain, the legacy
 * ladder, or any registered configuration — through the shipped
 * {@link AsteroidsModel} ship physics and the real human-like
 * {@link BotInputGovernor}, closed-loop over a **seed-derived** scenario. It
 * emits telemetry-shaped records (see {@link ./types}) so the existing
 * recording analysis produces the evaluation metrics.
 *
 * ## Determinism (AC5)
 *
 * Every entity position, every hazard cadence and the governor's thrust-press
 * jitter come from the run seed (`createSeededRng`), and the simulation never
 * reads the wall clock. Two {@link runArena} calls with the same policy and
 * config therefore produce byte-identical records. The run header's
 * `startedAt` is fixed at `0` for the same reason.
 *
 * ## Config-driven (AC1, AH-0MV81YPBG0028WNM)
 *
 * The arena consumes a resolved balance config ({@link ArenaBalanceConfig})
 * built through the shared config loaders — enemy archetypes, ship stats and
 * the difficulty curve — instead of hardcoding `['scout','diver','phaser']`,
 * a fixed fire cadence and a fixed ship config. Each hostile derives its
 * radius, hit points, fire cadence, bullet speed and shot probability from
 * its archetype's `EnemyConfig`; the ship physics come from `ShipConfig`;
 * and the difficulty curves set the campaign itself (see
 * {@link ArenaConfig.campaign}) or, in the seeded skirmish, how many hostile
 * waves the spawn reservoir holds. A CSV edit therefore measurably changes
 * simulated outcomes for the same seed.
 *
 * ## Fidelity boundary
 *
 * This is a *closed-loop headless arena*, not Phaser. It models the parts the
 * bot reasons about — player Newtonian physics, collectable/hazard positions,
 * auto-fire from the owned weapon loadout, enemy fire and collisions — so it
 * runs under Node/vitest in milliseconds. The **full-campaign** and
 * **per-level** modes additionally drive the shared wave/level sequencer and
 * upgrade-choice flow (below), so `waveReached`/`levelReached`/
 * `upgradesSelected` are populated from real runs. What stays simplified:
 * boss/mini-boss encounters (the boss trigger ends the run), formation
 * movement, VFX and all rendering, plus the weapon-output gaps listed under
 * "Player weapon fire" below. It is the evaluation harness's counterpart to
 * the browser capture path; both feed the same telemetry schema.
 *
 * ## Mineral economy (AH-0MWT5CRJ600382MS)
 *
 * Real-supply mode (per-level and full-campaign) models the **shipped game's**
 * mineral economy: it seeds **no** mineral field, and every mineral comes from
 * a destroyed body through the shared Phaser-free `src/core/mineralPayout.ts`
 * rule — the same decision and layout `PlayScene` and the gyms consume:
 *
 * - a **non-asteroid** wreck re-drops `2 × round(collected + bonus)` as the
 *   doubled gold scatter;
 * - the **asteroid** shadow-hazard leaves the terminal small rock's two-gold
 *   pair (no draw);
 * - a payout at the shared deposit threshold collapses to one red deposit at
 *   the wreck, worth `MINERAL_DEPOSIT_VALUE`, and the hold credits that worth;
 * - a **lane-traffic** hazard (non-blocking, not a mineral carrier) leaves
 *   nothing, mirroring the game's `LaneTraffic.mineralRedropCount` = 0.
 *
 * Drop positions and the payout bonus come from a **dedicated stream seeded
 * from the run seed**, so the same policy + config + seed ⇒ byte-identical
 * records and the mineral model never perturbs the scenario/behaviour draws.
 *
 * **Absorption (AH-0MWT5CSF8003CFQF).** Before a wreck pays out, a live
 * non-asteroid hostile that overlaps a mineral on the field swallows it, and
 * the mineral's **worth** is tallied on that hostile's `mineralCollected`
 * counter — exactly the game's `collectMinerals` / `BaseEnemy.collectMineral`
 * rule. Absorption is a pure overlap pass (no RNG draw), so the wreck's
 * `collected` count — and therefore its `2 × round(collected + bonus)`
 * re-drop — reflects what the enemy actually swallowed. Asteroids and
 * lane-traffic hazards never absorb. The player keeps first pick: the
 * collection pass runs before absorption, exactly as `collectMinerals`
 * orders it.
 *
 * **Fidelity boundaries:** the seeded **skirmish** is unchanged — it keeps its
 * fixed seeded field and its top-up, and (because it has no kill drops to
 * re-pay the count) does not model absorption; asteroid splitting is not
 * simulated, so the shadow-hazard body stands in for the whole chain (whose
 * total mineral payout is the small rock's pair); Salvage's timed bounty is
 * not modelled, so its bonus is always 0; and hostiles are **stationary**
 * (unless the opt-in moving-hostile mode is on), so they can only absorb a
 * mineral that a wreck drops under them — they never chase one, and the
 * arena's spawning-growth gate (`isSpawning`) has no analogue.
 *
 * ## Player weapon fire (AH-0MW5DV9I6001D4HN, AH-0MW5DVAME0062GQO)
 *
 * The arena fires from the run's **ownership context**, never from a fixed
 * cadence or a hardcoded bullet. {@link resolveWeaponLoadout} resolves the
 * always-active cannon (level 0) plus every permanent weapon grant the
 * hold-full choice flow recorded, at each grant's level-resolved upgrade
 * index — mirroring the shipped `Player.getActiveWeapons()` /
 * `getWeaponLevel()` semantics. Cadence comes from the resolved `fireRateMs`,
 * the projectile pattern from the resolved `offsets`/`sideOffsets`, and AOE
 * weapons (nova/mortar/arc) resolve their blast **at fire time** through the
 * shared `utils/aoe` geometry with `AOE_RADII[id] × level aoeRadius` (the
 * radius `resolveWeaponDefinition` produces). Every shot is pure geometry
 * over the existing seeded simulation, so the same seed + policy + build stays
 * byte-identical.
 *
 * **Modelled:** active permanent weapons (cannon + choice grants), their
 * levels, cadence (`fireRateMs`), pattern count/offsets/side offsets, bullet
 * lifetime, bullet size, damage multiplier, AOE radius/AOE damage, and the
 * AOE bullet clear at the blast radius.
 *
 * **Not modelled (documented, per the parent's fidelity boundary):** timed
 * field-pickup weapons (only permanent ownership fires; the arena's drop
 * model stays generic), homing arcs and chain jumps (the Arc resolves as one
 * radius blast with no hop path or along-path bullet clear), cluster split
 * trajectories, the Wave Laser's hitscan ray and the Options pods' orbits
 * (both fire as a travelling bullet), wall bounce, the max-hit-point pierce
 * budget, crit/status/knockback, per-weapon impact feedback, and the game's
 * beat clock (an integer tick interval derived from the same `fireRateMs`
 * replaces it — see {@link fireRateTicks}).
 *
 * ## Moving-hostile mode (AH-0MWM0C40V002ISCA, reconciled by AH-0MWOKL79Z0051ZXO)
 *
 * Hostiles are **stationary** by default. {@link ArenaConfig.movingHostiles}
 * opts into a deterministic, seeded motion profile per **movement class** —
 * the class is resolved from the archetype through the bot-side
 * `resolveEnemyMovementClass` (`src/ai/framework/enemyMovementClass`), so the
 * harness and the bot's hazard predictor never disagree about a class:
 *
 * - `chaser` — pure pursuit of the ship: it re-aims at the ship on every step,
 *   exactly as the predictor's class model does.
 * - `diver` — a committed straight dive, or a dive aimed at the ship when the
 *   current heading is outside the commit cone.
 * - `patroller` — a straight patrol that becomes a straight attack run once it
 *   is inside the commit range (or already aimed at the ship).
 * - `formation` — a linear drift that reflects at the arena bounds.
 * - `roamer` — a linear drift on a fixed seeded heading.
 *
 * **One trajectory definition (AH-0MWOKL79Z0051ZXO).** These profiles are not
 * a second enemy-AI implementation: each live body is advanced by
 * {@link advanceHazardMotion}, the *same* function the bot's class sampler
 * walks over its prediction horizon. A harness profile can therefore never
 * describe a trajectory the predictor does not model — the earlier harness
 * (a sinusoidal `patroller` weave and a circular `formation` sway) did exactly
 * that, and the sweep was measuring each predictor against a path it could not
 * represent. An unknown class throws instead of silently degrading.
 *
 * The cruise speeds stay harness tunables
 * ({@link DEFAULT_ARENA_MOVING_HOSTILE_SPEEDS}) rather than enemy-config
 * values — they set the *pace* of the profile, not its shape. Every position is
 * a pure function of the run seed, the ship's live position and the tick clock —
 * no wall clock, no `Math.random()`. The `formation` reflection happens inside
 * the step (at the same bounds the predictor uses); every other class wraps at
 * all four edges through the same `wrapAxis` helper the bullets use.
 *
 * With the mode on, the harness also counts **enemy-body contacts**: rising
 * edges where the ship hull (the game's contact radius, `PLAYER_HIT_RADIUS`)
 * overlaps a live hostile body (its config `size`). The count is reported on
 * {@link ArenaRunResult.enemyBodyContacts} and as `enemy_body_contact`
 * telemetry events that the eval metric aggregation reads. Each contact is also
 * classified **avoidable** or unavoidable
 * ({@link ArenaRunResult.avoidableEnemyBodyContacts}): a contact is avoidable
 * when, at some decision tick in the
 * {@link AVOIDABLE_CONTACT_LOOKBACK_SECONDS} before the overlap, a
 * {@link AVOIDABLE_CONTACT_ESCAPE_DIRECTIONS}-direction escape fan at the
 * ship's live max speed would have kept the hull clear of the body for that
 * whole window against the body's then-velocity, extrapolated straight. A
 * contact the ship could not have escaped — a body spawned on top of it, or one
 * faster than any escape bearing — is **not** counted as avoidable, so the
 * metric measures dodging rather than bad luck. Contacts are **measured, never
 * applied as damage**, so the mode measures dodging without changing
 * survivability or any other shipped metric.
 *
 * **Off by default.** An omitted `movingHostiles` skips both the motion and
 * the contact block entirely, so existing arena/eval baselines (positions,
 * `avoidableHits`, contact count) stay byte-identical.
 *
 * **Live identity, only in this mode (AH-0MWM0C5BN003PCDT).** With the mode on
 * the bot snapshot also carries each hostile's stable `id` and its resolved
 * `movementClass`. The brain's hazard-motion tracker correlates a hazard across
 * ticks by that id, so without it the predictor has no velocity to fit and the
 * moving-hostile sweep would compare two arms in which prediction is inert.
 * The fields are added only under the opt-in, so the default snapshot shape —
 * and therefore the golden default-path digest — is unchanged.
 *
 * ## Aim-shot measurement (AH-0MWR04UJ5008H5WQ)
 *
 * {@link ArenaConfig.measureAimShots} opts into a per-shot record of the
 * ship's **aim**, reported as a typed
 * {@link ArenaRunResult.aimShots} table (no telemetry event kinds are added).
 * Each travelling player projectile is attributed at the muzzle to the live
 * hostile nearest its line (see {@link selectAimTarget}), then resolved on its
 * lifecycle end as a hit on the aimed target, a hit on a different body, or a
 * lifetime expiry, carrying the perpendicular offset of the aimed target from
 * the shot's line at the shot's closest approach. Attribution is a property of
 * the shot the pilot fired, so a bullet that connects with a different body is
 * a miss for the body it was aimed at — splash, a stray or a ram can never
 * inflate the hit count.
 *
 * The measurement is **pure observation**: it reads the same state the run
 * already advances and changes no position, draw, decision or record, so the
 * same seed + config + policy is byte-identical with the option on and off. It
 * is **off by default**, so the historic result shape and every existing
 * baseline are untouched.
 *
 * ## Per-level campaign mode (AH-0MVLJFB1I0099X4Z)
 *
 * Setting {@link ArenaConfig.level} switches the arena to an **additive**
 * per-level campaign mode: it plays the **real campaign waves** of that level
 * — the shared `Formations.LEVELS` data through the level-scaling seam —
 * instead of the single-level spawn reservoir, and power-up supply comes from
 * the **real per-kill drop rule** (the shared `levelScaling` module, as the
 * game's `PlayScene` uses) rather than the seeded power-up reservoir. Wave
 * progression follows the level skeleton: wave `n+1` spawns the moment wave
 * `n` is wiped, and clearing the final wave emits `level_cleared`, so the
 * batch report's `levelReached` faithfully reflects the selected level.
 *
 * - {@link ArenaConfig.scaleLevels} defaults to `true` in this mode; `false`
 *   resolves the enemy-count multiplier and the per-kill drop chance to
 *   level 1, so a **pre-change baseline** is captured with the same harness
 *   code and seeds. Level 1 is the identity: scaling on/off runs
 *   byte-identically.
 * - **Determinism** is unchanged: every position, every shot-probability draw
 *   and every drop roll come from seeded streams (`createSeededRng`), so the
 *   same policy + config + seed ⇒ byte-identical records in per-level mode
 *   (and in baseline mode) exactly as in the skirmish.
 * - **Fidelity boundary** (same approximation as the rest of the arena):
 *   wave members are stationary hostiles whose stats come from their
 *   archetype's `EnemyConfig` — formation movement and Phaser spawner
 *   behaviour are not modelled. A wave's opt-in `ghosts`/`horde`/
 *   `centipede`/`laneTraffic` flags add those archetypes as ordinary
 *   config-driven hostiles so the roster matches the game's wave accounting.
 *   The asteroid shadow-hazard stays live (seeded, respawning) so the
 *   small-asteroid Extra Life roll is exercised, and minerals come from kills
 *   through the shared kill-payout rule (see "Mineral economy" above).
 *
 * ## Full-campaign mode (AH-0MVD1RGKM005GW0C)
 *
 * Setting {@link ArenaConfig.campaign} plays the **whole shipped campaign**
 * through the shared core rather than a per-level slice:
 *
 * - `buildSequencedLevels(rows, defaultCandidatePool(), { seed })` builds the
 *   campaign from the resolved difficulty curves, honouring every wave's
 *   `fixed`/`curve`/`dynamic` generation mode, then
 *   {@link scaleCampaignLevelCounts} applies the shared level enemy-count
 *   scaling exactly once — the same build the game's
 *   `PlayScene.resolveCampaignLevels` runs.
 * - The shared {@link WaveManager} drives progression: `beginGame()`,
 *   `planSpawns(seededRng)` for each wave (plus the opt-in spawner archetypes,
 *   registered through the shared `registerDynamicSpawn` seam), and
 *   `onEnemyDestroyed()` for every non-asteroid kill. The arena owns no wave
 *   or level state of its own.
 * - The canonical `wave_start` (`{ level, waveNumber, waveCount }`),
 *   `wave_cleared`/`level_cleared` (the **now-current** wave/level, exactly as
 *   `runTelemetry` records them) and `boss_triggered` events are emitted from
 *   the manager's transitions, so `waveReached`/`levelReached` become real
 *   distributions in balance reports.
 * - Power-up supply uses the real per-kill drop rule at the **current**
 *   campaign level (the shared `levelScaling` curves), never a seeded
 *   reservoir; **mineral** supply likewise comes from the kills themselves
 *   through the shared `src/core/mineralPayout.ts` rule, never a seeded field.
 * - **Fidelity boundary (parent AC4):** clearing the final level triggers the
 *   boss encounter, which is treated as the **end of the run**. No boss or
 *   mini-boss entity is simulated this round; a mini-boss wave is its
 *   authored group composition. Determinism is unchanged: the campaign is a
 *   pure function of `(rows, candidates, seed)` and every draw is seeded.
 *
 * ## Hold-full upgrade choices (AH-0MVD1RIH2008YCNV)
 *
 * Minerals collect into the **shared {@link MineralHold} model** (capacity,
 * growth multiplier, overflow carry — the same model `GameState` and the
 * gyms use, seeded from the shipped rules or `config.hold`). When the hold
 * fills, the arena runs the **same shared choice flow the game ships**
 * (`chooseOptions(3, randomChoiceStrategy, seededRng, context)` from
 * `src/powerups/choice.ts`): it emits `hold_full` with the offered option
 * ids, the bot picks an option from the run's seeded RNG stream, the arena
 * emits `choice_selected` `{ index, id }`, applies the reward through the
 * shared `applyMineralChoiceReward` path (with the headless player adapter),
 * and resolves the hold (capacity grows, overflow carries).
 *
 * Rewards permanently affect the run: owned weapons/power-ups feed the
 * `choice` context, so later offers carry `weapon-level`/`power-up-level`
 * upgrades exactly as the game does, and the chosen weapon's **fire output**
 * is simulated from that ownership context (see "Player weapon fire" below).
 * **Fidelity boundary:** the arena does **not** model the non-weapon reward
 * effects — shield/effect timing and Extra Life lifegain — in the closed-loop
 * simulation.
 *
 * The offer/selection draws come from a **dedicated stream seeded from the
 * run seed** (like the campaign/sim streams), so the choice sequence is
 * reproducible per seed and never perturbs the scenario/behaviour draws.
 *
 * @module src/ai/eval/arena
 */

import { createSeededRng } from '../../core/rng';
import { MAX_LIVES } from '../../core/GameState';
import { loadBalanceConfig } from './balanceConfig';
import {
  applyEnemyCountScaling,
  clampLevel,
  extraLifeDropChance,
  powerUpDropChance,
  scaleCampaignLevelCounts,
} from '../../core/levelScaling';
import { enemyForceFieldHits } from '../../core/enemyForceField';
import { DEFAULT_RULES } from '../../core/rules';
import {
  applyEliteDeathBehaviour,
  eliteBonusHealth,
  eliteForceFieldHits,
  ELITE_VOLATILE_BURST_LIFETIME,
  type EliteBurstShot,
  type EliteSplitSpawn,
} from '../../scenes/core/eliteMechanics';
import { resolveEliteReward } from '../../core/eliteRewardRules';
import type { EliteBehaviour } from '../../core/eliteVocabulary';
import { defaultCandidatePool } from '../../core/difficultySequencer';
import {
  WAVE_TIME_LIMIT_SECONDS,
  isNonBlockingHazard,
} from '../../scenes/core/waveTimeout';
import {
  getLevelDefinition,
  type LevelDefinition,
  type WaveDefinition,
} from '../../waves/Formations';
import { WaveManager, type WaveEvent } from '../../waves/WaveManager';
import { buildSequencedLevels } from '../../waves/sequencedLevels';
import { GHOST_ENEMY_KEYS } from '../../waves/GhostSpawner';
import { GRUNT_ENEMY_KEY } from '../../waves/HordeSpawner';
import { CENTIPEDE_ENEMY_KEY } from '../../waves/CentipedeSpawner';
import { LANE_TRAFFIC_ENEMY_KEY } from '../../waves/LaneTrafficSpawner';
import type { DifficultyCurveRow, EnemyConfig, EnemyMovementClass, ShipConfig } from '../../core/configTypes';
import { MineralHold } from '../../core/mineralHold';
import {
  decideMineralKillPayout,
  layOutMineralPayout,
  type MineralDropPosition,
} from '../../core/mineralPayout';
import { PowerUpLevelStore } from '../../powerups/powerUpLevels';
import { EffectsRegistry } from '../../powerups/effects';
import {
  chooseOptions,
  createRandomChoiceStrategy,
  randomChoiceStrategy,
  type ChoiceContext,
} from '../../powerups/choice';
import { applyMineralChoiceReward, type MineralChoicePlayer } from '../../powerups/choiceReward';
import type { PowerUpId } from '../../powerups/types';
import {
  createBulletsFromHeading,
  WEAPON_CATALOGUE,
  type AoEDescriptor,
  type WeaponDefinition,
  type WeaponId,
} from '../../utils/weapons';
import {
  resolveWeaponAtLevel,
  resolveWeaponDefinition,
  type WeaponLevelStats,
} from '../../utils/weaponLevels';
import {
  EVOLVED_WEAPON_IDS,
  OWNED_EVOLUTION_MIN_LEVEL,
  resolveEvolvedWeaponDefinition,
  resolveWeaponEvolution,
  type EvolvedWeaponId,
} from '../../utils/weaponEvolutions';
import {
  isInAoEArea,
  selectAoETargets,
  selectRandomPoint,
} from '../../utils/aoe';
import {
  MINERAL_SIZE,
  PLAYER_BULLET_RADIUS,
  PLAYER_BULLET_SPEED,
} from '../../core/constants';
import { AsteroidsModel } from '../../utils/movementModel';
import { wrapAxis, wrappedAxisDelta } from '../../utils/wrapGeometry';
import { scaleShipConfigForHull } from '../../core/hangarWar/hullSpeed';
import {
  buildAuthoredVerdictLookup,
  createMatchupLedger,
  creditResistedHit,
  forgetTarget,
  resolveHexMatchup,
} from '../../core/hangarWar/hexMatchup';
import type {
  MatchupLedger,
  WeaponVerdictLookup,
} from '../../core/hangarWar/hexMatchup';
import type {
  AsteroidsConfig,
  AsteroidsInput,
  BaseMovementConfig,
  RotatingMovementState,
} from '../../utils/movementModel';
import type { BotRotationConfig, BotSnapshot } from '../botSnapshot';
import {
  drivesIntent,
  holdsStationIntent,
  isActionableTargetReachable,
  isIdleSteeringIntent,
  type ActivitySample,
} from './activity';
import type { EngagementSample } from './engagement';
import type { BotPolicy } from '../framework/botBrain';
import { hasFireLine } from '../framework/competent/fireLine';
import { resolveEnemyMovementClass } from '../framework/enemyMovementClass';
import {
  advanceHazardMotion,
  closestApproachFromDelta,
} from '../framework/hazardMotionModel';
import { BotInputGovernor } from '../botHumanLike';
import {
  DEFAULT_ARENA_SPAWNS,
  DEFAULT_ARENA_MOVING_HOSTILE_SPEEDS,
  EVAL_TELEMETRY_SCHEMA_VERSION,
  type ArenaAimShot,
  type ArenaBalanceConfig,
  type ArenaConfig,
  type ArenaControlSample,
  type ArenaInput,
  type ArenaMovingHostiles,
  type ArenaRunResult,
  type ArenaSpawns,
  type ArenaState,
  type EvalBuild,
  type TelemetryEventRecord,
  type TelemetryRecord,
} from './types';

/** Fixed simulation step when the config omits one (~60 fps). */
const DEFAULT_DT = 1 / 60;

/**
 * Step used to read a class velocity out of the shared trajectory stepper in
 * {@link hostileMotionVelocity}. Any small positive step yields the same
 * velocity for a moving class; it is the probe's own sample interval.
 */
const ARENA_MOTION_PROBE_STEP = 1 / 60;

/**
 * How long before an enemy-body contact the ship may still escape it for that
 * contact to count as **avoidable** (AH-0MWOKL79Z0051ZXO). A quarter second is
 * roughly three bot decision ticks and about one body-diameter of ship travel
 * at the shipped speeds, so it captures "there was time to react" without
 * crediting an escape that would only have worked from an unrealistic
 * head start.
 */
export const AVOIDABLE_CONTACT_LOOKBACK_SECONDS = 0.25;

/**
 * Bearings sampled by the avoidable-contact escape fan: sixteen points of the
 * compass, the granularity the sweep's metric was specified with. An escape is
 * credited when **any** of them clears the contact radius.
 */
export const AVOIDABLE_CONTACT_ESCAPE_DIRECTIONS = 16;

const DEFAULT_WIDTH = 960;
const DEFAULT_HEIGHT = 540;

/** Player collision/life model. */
const PLAYER_HIT_RADIUS = 14;
const PLAYER_START_LIVES = 3;
/** Ticks of invulnerability after a hit (1.5 s at 60 fps). */
const INVULNERABLE_TICKS = 90;
/** Distance at which a collectable is scooped up (matches the bot tunable). */
const COLLECT_RADIUS = 18;
/** Ticks between replenishing the collectable/hostile reservoirs. */
const COLLECTABLE_RESPAWN_TICKS = 150;
const HOSTILE_RESPAWN_TICKS = 240;
/** Enemy-bullet lifetime (seconds), matching the game's enemy-bullet default. */
const ENEMY_BULLET_LIFETIME = 1.5;
/**
 * Ticks a freshly spawned hostile waits before its first volley (arena
 * tuning — a small grace period so the opening is not instantly lethal).
 */
const HOSTILE_FIRE_WARMUP_TICKS = 40;
/** Hostile "waves" in the reservoir when the difficulty curve is empty. */
const DEFAULT_HOSTILE_WAVES = 2;
/**
 * Defensive fallbacks when a resolved enemy config is absent or carries a
 * degenerate value (should not happen: the store coerces sane values).
 */
const FALLBACK_HOSTILE_RADIUS = 16;
const FALLBACK_FIRE_INTERVAL_MS = 1200;
const FALLBACK_ENEMY_BULLET_SPEED = 200;

const asteroidModel = new AsteroidsModel();

interface Vec {
  x: number;
  y: number;
}

/**
 * One mineral on the arena field: a position plus the minerals it is worth.
 *
 * Ordinary dots are worth one; a red **deposit** from a wreck whose payout
 * reached the shared threshold is worth `MINERAL_DEPOSIT_VALUE` in a single
 * pickup, exactly as the game's `Mineral.value` and the ship's hold treat it
 * (AH-0MWT5CRJ600382MS).
 */
export interface ArenaMineral extends Vec {
  value: number;
}

/**
 * Minimal structural contract a hostile must satisfy to absorb a mineral —
 * the arena's counterpart of the game's {@link MineralAbsorbingEnemy} in
 * `src/scenes/core/mineralLayer.ts`. Structurally satisfied by the arena's
 * internal `Hostile`.
 */
export interface ArenaMineralAbsorber {
  /** False once the body is destroyed (a wreck absorbs nothing). */
  readonly alive: boolean;
  /** Asteroids are inert to minerals (GDD §4.5). */
  readonly isAsteroid: boolean;
  /** Archetype key; identifies lane traffic, which is not a carrier. */
  readonly archetype: string;
  readonly x: number;
  readonly y: number;
  /** Circle radius used for mineral overlap (the hostile's hull circle). */
  getHitRadius(): number;
  /**
   * Minerals this hostile has absorbed; the wreck's kill payout reads it.
   * Mutable so the absorption pass can tally a swallowed mineral's worth.
   */
  mineralCollected: number;
}

interface Hostile {
  id: number;
  x: number;
  y: number;
  alive: boolean;
  archetype: string;
  isAsteroid: boolean;
  /**
   * The authored elite (anomaly) behaviour, or `null` for an ordinary spawn
   * (AH-0MWU667OG00287SY). Non-null marks the wave's elite: the same counted
   * archetype with the authored bonus hit points, whose one bounded death
   * behaviour is driven by the shared dispatcher.
   */
  eliteBehaviour: EliteBehaviour | null;
  /**
   * Campaign wave index this hostile belongs to; `-1` for hostiles outside
   * wave accounting (the seeded reservoir and the asteroid shadow-hazard).
   */
  wave: number;
  /** Body-collision radius in px, from the archetype's config `size`. */
  radius: number;
  /** Remaining hit points (config `health`); reaches 0 → destroyed. */
  health: number;
  /**
   * Remaining **force-field** hits (epic AH-0MVJ8W4GE007OMNT), resolved at
   * spawn from the shared `enemyForceFieldHits(level, config)` curve — the
   * same resolver the game and the level gym use. Barrier hits are spent
   * **before** the hull: a player bullet that hits a shielded hostile
   * decrements `fieldHits` and leaves `health` untouched, mirroring
   * `BaseEnemy.takeDamage` (barrier first, hull second). `0` = unshielded.
   */
  fieldHits: number;
  /** Ticks between fire volleys, derived from config `fireInterval` (ms). */
  fireTicks: number;
  /** Ticks until this hostile next fires; never fires when `isAsteroid`. */
  fireCooldown: number;
  /** Projectile speed (px/s) from config `bulletSpeed`. */
  bulletSpeed: number;
  /** Chance (0..1) of firing per cycle, from config `shotProbability`. */
  shotProbability: number;
  /**
   * Minerals this hostile has absorbed (the game's `BaseEnemy.collectMineral`
   * count), tallied by {@link absorbOverlappingMinerals} (AH-0MWT5CSF8003CFQF).
   * The kill payout reads it: a wreck re-drops `2 × round(collected + bonus)`
   * through the shared rule, so absorbed minerals are paid again at the wreck.
   * Asteroids and lane-traffic hazards never absorb, so their count stays `0`.
   */
  mineralCollected: number;
  /**
   * Body radius for the shared AOE geometry (`utils/aoe`), so a blast catches
   * a hostile when its edge intersects the effect area (AH-0MW5DVAME0062GQO).
   */
  getHitRadius(): number;
  /**
   * The seeded motion profile driving this body when the opt-in moving-hostile
   * mode is on (AH-0MWM0C40V002ISCA); `null` in the default stationary mode
   * and for any hostile whose class the caller did not enable.
   */
  motion: HostileMotion | null;
  /**
   * Whether the hull overlapped this body on the previous tick — the edge
   * detector that makes a sustained overlap count as one enemy-body contact.
   */
  touching: boolean;
  /**
   * Last tick at which the ship could still have escaped this body (see
   * `escapeClearsContact`); a rising-edge contact at or before this tick is
   * counted **avoidable** (AH-0MWOKL79Z0051ZXO). `-1` until an escape exists.
   */
  avoidableUntil: number;
}

/**
 * The seeded motion state of one moving hostile (AH-0MWM0C40V002ISCA,
 * reconciled with the class models by AH-0MWOKL79Z0051ZXO).
 *
 * A body's trajectory is the shared class model's: `vx`/`vy` (px/s) is its
 * velocity state, advanced every tick by {@link advanceHazardMotion} and
 * initialised from the seeded `heading` at the class `speed`. There is no run
 * clock or phase in the state — the class models are time-invariant, which is
 * what makes the harness profile and the predictor's model the same trajectory.
 */
export interface HostileMotion {
  /** The movement class whose profile drives this body. */
  readonly movementClass: EnemyMovementClass;
  /** Cruise speed (px/s) for the class, from the resolved mode settings. */
  readonly speed: number;
  /** Seeded initial heading (radians) — the drift/patrol axis. */
  readonly heading: number;
  /** Current velocity (px/s), advanced by the shared class stepper. */
  vx: number;
  /** Current velocity (px/s), advanced by the shared class stepper. */
  vy: number;
}

/**
 * A velocity for one moving hostile at this instant, in px/s.
 *
 * The velocity **is** the shared class model's: this function steps a copy of
 * the body's state with {@link advanceHazardMotion} — the same function the
 * bot's hazard predictor walks over its horizon — and returns the implied
 * velocity, so the harness profile and the predictor cannot describe different
 * trajectories (AH-0MWOKL79Z0051ZXO). Pure: a function of the motion state,
 * the two positions and the field size only — no clock, no RNG.
 *
 * The arena's own tick loop advances the body's state through the same
 * function directly (a `formation` reflection is a position change, not a
 * velocity), so this wrapper exists for probes and callers that want a
 * velocity only.
 *
 * @param motion - The hostile's seeded motion state.
 * @param from - The hostile's current position.
 * @param player - The ship's current position (the pursuit target).
 * @param width - Playfield width (the torus and the formation bounds).
 * @param height - Playfield height (the torus and the formation bounds).
 */
export function hostileMotionVelocity(
  motion: HostileMotion,
  from: Vec,
  player: Vec,
  width: number,
  height: number,
): { vx: number; vy: number } {
  const state = { x: from.x, y: from.y, vx: motion.vx, vy: motion.vy };
  const dt = ARENA_MOTION_PROBE_STEP;
  advanceHazardMotion(
    motion.movementClass,
    state,
    player.x,
    player.y,
    dt,
    { width, height },
  );
  return { vx: (state.x - from.x) / dt, vy: (state.y - from.y) / dt };
}

/** The resolved settings of the opt-in moving-hostile mode, or `null` when off. */
interface MovingHostileMode {
  /** Classes to animate; `null` animates every class. */
  readonly classes: ReadonlySet<EnemyMovementClass> | null;
  /** Per-class cruise speed in px/s. */
  readonly speeds: Readonly<Record<EnemyMovementClass, number>>;
  /** Whether `movementClass` is animated under this mode. */
  animates(movementClass: EnemyMovementClass): boolean;
}

/**
 * Resolves {@link ArenaConfig.movingHostiles} into its run-scoped settings.
 *
 * `undefined`/`false` → `null` (the default stationary mode, byte-identical to
 * the pre-change arena). `true` → every class at the default speeds. An
 * object narrows the classes and overrides individual speeds; a non-finite or
 * non-positive speed override degrades to that class's default, matching how
 * the arena's other tunables handle bad input.
 */
function resolveMovingHostiles(
  config: ArenaConfig,
): MovingHostileMode | null {
  const requested = config.movingHostiles;
  if (requested === undefined || requested === false) return null;
  const settings: ArenaMovingHostiles = requested === true ? {} : requested;
  const classes =
    settings.classes && settings.classes.length > 0
      ? new Set(settings.classes)
      : null;
  const speeds = { ...DEFAULT_ARENA_MOVING_HOSTILE_SPEEDS };
  for (const movementClass of Object.keys(speeds) as EnemyMovementClass[]) {
    const override = positiveOr(settings.speeds?.[movementClass], 0);
    if (override > 0) speeds[movementClass] = override;
  }
  return {
    classes,
    speeds,
    animates: (movementClass) => classes === null || classes.has(movementClass),
  };
}

interface Bullet extends Vec {
  vx: number;
  vy: number;
  /** Lifetime in seconds (game parity: player 0.75 s, enemy 1.5 s). */
  lifetime: number;
  /** Seconds elapsed since creation. */
  elapsed: number;
}

/**
 * A player projectile: a {@link Bullet} whose size and damage come from the
 * resolved weapon definition (AH-0MW5DV9I6001D4HN). Hostile bullets carry
 * neither — they only ever hit the player, and collide as points.
 */
interface PlayerBullet extends Bullet {
  /**
   * Collision radius in px (`PLAYER_BULLET_RADIUS × levelBulletSize`) — the
   * size the game's player bullet spawns with.
   */
  radius: number;
  /**
   * Damage dealt to a hostile hull on a non-barrier hit, from the resolved
   * weapon's `damage` multiplier (1 at the base level).
   */
  damage: number;
  /**
   * The weapon id the shot carries, so a fought hex's matchup charge resolves
   * its verdict through the shipped pure rule (AH-0MXHFY230007CTR8).
   */
  weaponId: string;
  /**
   * A fused (evolved) shot's base ids, when the shot is an evolved weapon's;
   * absent for a non-evolved shot (the single-id matchup path).
   */
  baseIds?: readonly string[];
  /**
   * Opt-in aim-shot tracking (AH-0MWR04UJ5008H5WQ); absent unless
   * {@link ArenaConfig.measureAimShots} is on, so the default path allocates
   * nothing extra. Retained as a live reference to the aimed-at `Hostile`
   * (never removed from `world.hostiles`, only flagged dead), so sampling the
   * miss distance costs no hostile search.
   */
  shot?: ShotTracking;
}

/** The per-projectile state of the opt-in aim-shot measurement. */
interface ShotTracking {
  /** Run-scoped shot index, assigned at the muzzle. */
  shotId: number;
  /** The weapon that fired the projectile. */
  weaponId: string;
  /** Tick the projectile was fired on. */
  tick: number;
  /** Muzzle position, the origin of the shot's line. */
  originX: number;
  originY: number;
  /** Unit heading of the projectile (the shot's line direction). */
  ux: number;
  uy: number;
  /** The live hostile the shot was aimed at. */
  target: Hostile;
  /** Smallest projectile-to-target separation seen so far (px). */
  minSeparation: number;
  /** Perpendicular target offset from the shot's line at that closest approach. */
  missDistance: number;
}

/** A hostile body a shot can be aimed at. */
export interface AimTargetCandidate {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly alive: boolean;
}

/**
 * Resolves the **aimed target** of one shot from its muzzle and heading
 * (AH-0MWR04UJ5008H5WQ).
 *
 * A shot is aimed at the live hostile whose centre is nearest the shot's line
 * (the perpendicular offset, in px) among the bodies **ahead** of the muzzle
 * — a body behind the muzzle can never be what a forward-firing weapon was
 * pointed at. Ties break on the nearer body (smaller along-track distance),
 * then on the lower id, so the choice is a pure deterministic function of the
 * scene. Returns `null` when no live body is ahead: that shot has no target it
 * could honestly be attributed to.
 *
 * This is deliberately a geometric property of the shot, not of the brain's
 * internal choice: the ship auto-fires along its committed facing, so the
 * line it fired is the aim. A bullet that later touches a different body is
 * therefore a miss for the body it was aimed at.
 */
export function selectAimTarget<T extends AimTargetCandidate>(
  origin: { readonly x: number; readonly y: number },
  ux: number,
  uy: number,
  hostiles: readonly T[],
  width: number,
  height: number,
): T | null {
  let best: T | null = null;
  let bestOffset = Number.POSITIVE_INFINITY;
  let bestAlong = Number.POSITIVE_INFINITY;
  for (const hostile of hostiles) {
    if (!hostile.alive) continue;
    const dx = wrappedAxisDelta(origin.x, hostile.x, width);
    const dy = wrappedAxisDelta(origin.y, hostile.y, height);
    const along = dx * ux + dy * uy;
    if (!(along > 0)) continue; // behind the muzzle: never the aim
    const offset = Math.abs(dx * uy - dy * ux);
    const better =
      offset < bestOffset - 1e-9
      || (Math.abs(offset - bestOffset) <= 1e-9
        && (along < bestAlong - 1e-9
          || (Math.abs(along - bestAlong) <= 1e-9
            && (best === null || hostile.id < best.id))));
    if (better) {
      best = hostile;
      bestOffset = offset;
      bestAlong = along;
    }
  }
  return best;
}

/**
 * The effective reach (px) of one resolved weapon definition — the same
 * per-weapon rule `Player.getEffectiveWeaponRange()` applies, derived here for
 * the headless arena's own loadout so its fire gate and `firedAtNothing`
 * measurement use the ship's real reach rather than a harness constant
 * (AH-0MWPOET5A002IPTP · fire-discipline remediation).
 */
function weaponReach(def: WeaponDefinition): number {
  if (def.hitscan) return def.hitscan.length;
  if (def.aoe) {
    return def.aoe.trigger === 'onRandom'
      ? (def.aoe.projectileSpeed ?? PLAYER_BULLET_SPEED) * def.bulletLifetime
      : def.aoe.radius;
  }
  return PLAYER_BULLET_SPEED * def.bulletLifetime;
}

/** A seed-derived hostile spec held in the spawn reservoir. */
interface HostileSpec {
  x: number;
  y: number;
  archetype: string;
  isAsteroid: boolean;
  /** True when the shared wave plan reserved this spawn as the wave's elite. */
  elite?: boolean;
}

/** The internal mutable arena state. */
interface ArenaWorld {
  player: { x: number; y: number; vx: number; vy: number; facing: number; angularVelocity: number };
  lives: number;
  invulnerableTicks: number;
  minerals: ArenaMineral[];
  drops: Vec[];
  hostiles: Hostile[];
  playerBullets: PlayerBullet[];
  enemyBullets: Bullet[];
  /** The run-scoped shared mineral hold (capacity/growth/overflow). */
  hold: MineralHold;
}

/** Coerces a finite positive number, else `fallback`. */
function positiveOr(value: number | undefined, fallback: number): number {
  return Number.isFinite(value) && (value as number) > 0 ? (value as number) : fallback;
}

/**
 * Converts a resolved weapon cadence (`fireRateMs`) into an integer tick
 * interval for the headless harness (AH-0MW5DV9I6001D4HN).
 *
 * Documented harness divergence: the game schedules shots on the shared beat
 * clock (`Player.tryFire` resolves Euclidean onsets on the beat lattice),
 * while a fixed-step simulation has no beat clock. Deriving the interval from
 * the **same** resolved `fireRateMs` keeps the harness's fire output a
 * function of the shared weapon data — the cadence lever the sensitivity
 * tests need — and stays seed-deterministic (no clock, no RNG).
 */
function fireRateTicks(fireRateMs: number, dt: number): number {
  const ticks = Math.round(fireRateMs / 1000 / dt);
  return Number.isFinite(ticks) && ticks > 0 ? ticks : 1;
}

/** Resolves the full spawn config from a partial override. */
function resolveSpawns(partial: Partial<ArenaSpawns> | undefined): ArenaSpawns {
  return {
    minerals: Math.max(0, Math.trunc(partial?.minerals ?? DEFAULT_ARENA_SPAWNS.minerals)),
    powerUps: Math.max(0, Math.trunc(partial?.powerUps ?? DEFAULT_ARENA_SPAWNS.powerUps)),
    enemies: Math.max(0, Math.trunc(partial?.enemies ?? DEFAULT_ARENA_SPAWNS.enemies)),
    asteroids: Math.max(0, Math.trunc(partial?.asteroids ?? DEFAULT_ARENA_SPAWNS.asteroids)),
  };
}

/** Euclidean distance between two points. */
function distance(a: Vec, b: Vec): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Advances a bullet's position by `dt` and wraps it at all four edges — the
 * game's bullet model (AH-0MU960UTE001PTV0). Exported so the wrap parity is
 * directly testable per edge (AH-0MVT2W5EL004OXNN).
 */
export function advanceBulletPosition(
  bullet: Vec,
  vx: number,
  vy: number,
  dt: number,
  width: number,
  height: number,
): void {
  bullet.x = wrapAxis(bullet.x + vx * dt, width);
  bullet.y = wrapAxis(bullet.y + vy * dt, height);
}

/**
 * The velocity a hostile fires along: the shortest wrapped route to the
 * player, so a hostile near one edge shoots across the seam at a player near
 * the opposite edge (AH-0MVT2W5EL004OXNN). Delegates to the shared torus
 * maths — the eval layer carries no second seam implementation.
 */
export function hostileAimVelocity(
  from: Vec,
  to: Vec,
  speed: number,
  width: number,
  height: number,
): { vx: number; vy: number } {
  const dx = wrappedAxisDelta(from.x, to.x, width);
  const dy = wrappedAxisDelta(from.y, to.y, height);
  const length = Math.hypot(dx, dy) || 1;
  return { vx: (dx / length) * speed, vy: (dy / length) * speed };
}

/** Clamps a probability into [0, 1]. */
function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/**
 * Whether the ship could still have cleared `hostile` at this instant, 0.25 s
 * before a contact — the **avoidable** classification of an enemy-body contact
 * (AH-0MWOKL79Z0051ZXO).
 *
 * The body keeps its current velocity for the lookback window; the ship tries
 * {@link AVOIDABLE_CONTACT_ESCAPE_DIRECTIONS} bearings at its live max speed.
 * The contact is avoidable when **any** bearing's straight escape keeps the
 * centre-to-centre distance at or beyond the contact radius for the whole
 * window (the same `closestApproachFromDelta` primitive the predictor uses), so
 * a contact that no reaction could have prevented — a body spawned on the hull,
 * or one faster than every escape bearing — is never credited as a mistake.
 */
export function escapeClearsContact(
  player: { readonly x: number; readonly y: number },
  playerSpeed: number,
  hostile: { readonly x: number; readonly y: number },
  hostileVx: number,
  hostileVy: number,
  contactRadius: number,
  width: number,
  height: number,
): boolean {
  const speed = Number.isFinite(playerSpeed) && playerSpeed > 0 ? playerSpeed : 0;
  const lookback = AVOIDABLE_CONTACT_LOOKBACK_SECONDS;
  const rx = wrappedAxisDelta(player.x, hostile.x, width);
  const ry = wrappedAxisDelta(player.y, hostile.y, height);
  for (let i = 0; i < AVOIDABLE_CONTACT_ESCAPE_DIRECTIONS; i += 1) {
    const angle = (i * 2 * Math.PI) / AVOIDABLE_CONTACT_ESCAPE_DIRECTIONS;
    const approach = closestApproachFromDelta(
      rx,
      ry,
      hostileVx - Math.cos(angle) * speed,
      hostileVy - Math.sin(angle) * speed,
      lookback,
    );
    if (approach.distance >= contactRadius) return true;
  }
  return false;
}

/**
 * Maps the shared CSV-backed {@link ShipConfig} onto the movement model's
 * {@link AsteroidsConfig} (config-driven arena, AH-0MV81YPBG0028WNM). The
 * forward-thrust and rotation tunables map 1:1; the Asteroids-scheme reverse
 * thruster (AH-0MV13LXOR001X15X) is carried through so the governor's
 * reverse input behaves like the shipped ship.
 */
export function shipToAsteroidsConfig(ship: ShipConfig): AsteroidsConfig {
  return {
    thrust: ship.thrustAcceleration,
    maxSpeed: ship.maxSpeed,
    friction: ship.frictionDeceleration,
    rotationSpeed: ship.asteroidsRotationSpeed,
    rotationAcceleration: ship.asteroidsRotationAcceleration,
    rotationDeceleration: ship.asteroidsRotationDeceleration,
    reverseEnabled: ship.asteroidsReverseEnabled,
    reverseAcceleration: ship.asteroidsReverseThrustAcceleration,
    reverseMaxSpeed: ship.asteroidsReverseMaxSpeed,
  };
}

/**
 * The enemy archetypes the arena seeds into its skirmish, from the resolved
 * balance config — no hardcoded `['scout','diver','phaser']`. Spawner-
 * delivered archetypes — the asteroid (dedicated offscreen spawner, not
 * wave-accounted), the grunt homing horde and the harvester — are excluded,
 * mirroring the auto-sequencer's candidate-pool rationale
 * (`src/core/difficultySequencer.ts` `defaultCandidatePool`). The order is
 * the store's sorted key order, so the selection is deterministic per config.
 */
function arenaArchetypes(enemies: readonly EnemyConfig[]): string[] {
  const excluded = new Set(['asteroid', 'grunt', 'harvester']);
  const keys = enemies.map((enemy) => enemy.key).filter((key) => !excluded.has(key));
  return keys.length > 0 ? keys : ['scout'];
}

/**
 * The number of hostile "waves" the reservoir holds, taken from the opening
 * level's difficulty-curve row count (each row is one wave of the campaign
 * skeleton). Falls back to {@link DEFAULT_HOSTILE_WAVES} when the curve is
 * empty or unreadable, so a missing config keeps the historical two-wave
 * skirmish. Deterministic: derived from the curve, never the wall clock.
 */
function openingHostileWaves(
  curve: readonly DifficultyCurveRow[],
  fallback = DEFAULT_HOSTILE_WAVES,
): number {
  if (curve.length === 0) return fallback;
  const openingLevel = curve[0].level;
  const rows = curve.filter((row) => row.level === openingLevel).length;
  return Math.max(1, rows);
}

/** Indexes the resolved enemy configs by key for hostile lookups. */
function enemiesByKey(enemies: readonly EnemyConfig[]): Map<string, EnemyConfig> {
  const map = new Map<string, EnemyConfig>();
  for (const enemy of enemies) map.set(enemy.key, enemy);
  return map;
}

/**
 * Builds the shipped campaign the arena plays in **full-campaign mode**.
 *
 * The campaign is `buildSequencedLevels` over the resolved difficulty curves
 * (honouring every wave's `fixed`/`curve`/`dynamic` generation mode), seeded
 * with the run seed so `dynamic` waves regenerate per run, then the shared
 * level-scaling seam applied **exactly once** — the same build
 * `PlayScene.resolveCampaignLevels` runs.
 *
 * Exported so a consumer that plays a **slice** of the campaign (the ring
 * timing harness deploys at a hex's aggression-selected level, exactly as
 * `PlayScene.beginGame(startLevel)` does) builds the same campaign instead of
 * copying the construction. Passing the slice through
 * {@link ArenaConfig.campaignLevels} keeps the arena's wave/level progression
 * on the shared {@link WaveManager}.
 *
 * @param seed — the run seed (drives `dynamic` wave generation).
 * @param balance — the resolved balance config (difficulty curves).
 * @returns the shipped campaign, levels in order.
 */
export function buildArenaCampaign(
  seed: number,
  balance: ArenaBalanceConfig,
): LevelDefinition[] {
  return scaleCampaignLevelCounts(
    buildSequencedLevels(
      [...balance.difficultyCurves],
      defaultCandidatePool(),
      { seed },
    ),
    DEFAULT_RULES,
  );
}

/**
 * The campaign a deployment plays: the shipped campaign from `startLevel` to
 * its end.
 *
 * A hangar deployment starts the classic run at the target hex's
 * aggression-selected level and plays on (`PlayScene.beginGame(startLevel)`),
 * so a deployment's arena counterpart is the campaign **slice** from that
 * level. The slice keeps every level's original `level` number, so the shared
 * `WaveManager` reports the same levels as the full campaign.
 *
 * @param campaign — the shipped campaign (see {@link buildArenaCampaign}).
 * @param startLevel — the 1-based campaign level to start at.
 * @returns the campaign from `startLevel` on (empty only for an empty input).
 */
export function campaignFromLevel(
  campaign: readonly LevelDefinition[],
  startLevel: number,
): LevelDefinition[] {
  const index = campaign.findIndex((level) => level.level >= startLevel);
  return index < 0 ? [...campaign] : campaign.slice(index);
}

/** Ticks between fire volleys for a config fire interval (ms). */
function fireIntervalTicks(ms: number, dt: number): number {
  return Math.max(1, Math.round(Math.max(0, ms) / 1000 / dt) || 1);
}

/**
 * Builds the seed-derived spawn reservoirs. Positions are laid out on a
 * margin inside the playfield so the bot has to travel to reach them.
 */
function buildSpawnPlan(
  seed: number,
  width: number,
  height: number,
  spawns: ArenaSpawns,
  archetypes: readonly string[],
  hostileWaves: number,
): {
  mineralReservoir: Vec[];
  powerUpReservoir: Vec[];
  hostileReservoir: HostileSpec[];
} {
  const rng = createSeededRng(seed);
  const margin = 60;
  const point = (): Vec => ({
    x: margin + rng() * (width - margin * 2),
    y: margin + rng() * (height - margin * 2),
  });

  // Three waves of collectables per target count, so a long run keeps refilling.
  const mineralReservoir = Array.from({ length: spawns.minerals * 3 }, point);
  const powerUpReservoir = Array.from({ length: spawns.powerUps * 3 }, point);

  // Config-driven hostile waves (AH-0MV81YPBG0028WNM): the difficulty-curve
  // opening level's row count sets how many hostile waves the reservoir
  // holds. The first wave carries the requested enemy/asteroid split; later
  // waves refill with a mixed composition so a long run stays populated.
  const hostileReservoir: HostileSpec[] = [];
  const total = spawns.enemies + spawns.asteroids;
  for (let wave = 0; wave < hostileWaves; wave += 1) {
    const length = wave === 0 ? total : Math.ceil(total / 2);
    for (let i = 0; i < length; i += 1) {
      const isAsteroid =
        wave === 0 ? i >= spawns.enemies : i % 2 === 0 && spawns.asteroids > 0;
      hostileReservoir.push({
        ...point(),
        archetype: isAsteroid ? 'asteroid' : archetypes[i % archetypes.length],
        isAsteroid,
      });
    }
  }

  return { mineralReservoir, powerUpReservoir, hostileReservoir };
}

/**
 * One planned per-level campaign wave: the hostiles it spawns and the wave's
 * authored `shootEnabled` gate (GDD §2.4: levels 1–3 do not fire; §2.5:
 * levels 4–10 do).
 */
interface LevelWave {
  readonly members: readonly HostileSpec[];
  /** The wave's `shootEnabled` gate, passed to every member it spawns. */
  readonly shootEnabled: boolean;
}

/** A per-level campaign wave plan: one {@link LevelWave} per wave, in play order. */
type LevelWavePlan = readonly LevelWave[];

/**
 * A seeded field position drawn from a stream, inset from the playfield edge
 * (the same margin the spawn reservoirs use).
 */
function seededPoint(rng: () => number, width: number, height: number): Vec {
  const margin = 60;
  return {
    x: margin + rng() * (width - margin * 2),
    y: margin + rng() * (height - margin * 2),
  };
}

/** Draws `count` seeded field positions from a stream. */
function seededFieldPoints(
  rng: () => number,
  count: number,
  width: number,
  height: number,
): Vec[] {
  return Array.from({ length: count }, () => seededPoint(rng, width, height));
}

/**
 * The spawner-delivered archetypes a wave opts into, in the game's spawn
 * order (`horde`, `ghosts`, `centipede`, `laneTraffic`), one key per
 * config-driven hostile in the arena's simplified accounting.
 */
function waveSpawnerExtras(wave: WaveDefinition | null): string[] {
  if (!wave) return [];
  const extras: string[] = [];
  if (wave.horde) extras.push(GRUNT_ENEMY_KEY);
  if (wave.ghosts) extras.push(...GHOST_ENEMY_KEYS);
  if (wave.centipede) extras.push(CENTIPEDE_ENEMY_KEY);
  if (wave.laneTraffic) extras.push(LANE_TRAFFIC_ENEMY_KEY);
  return extras;
}

/**
 * Builds the per-level campaign fleet for an explicit level
 * (AH-0MVLJFB1I0099X4Z) from the **real** `Formations.LEVELS` data: every
 * wave's groups (scaled through the shared level-scaling seam when `scale`
 * is true) plus the spawner-delivered archetypes the wave opts in to
 * (`ghosts` / `horde` / `centipede` / `laneTraffic`), one seeded position
 * per hostile, in wave order — the same wave skeleton the game plays.
 * Returns an empty plan for a level with no definition.
 *
 * `definition` is the deployment seam (AH-0MWCQ4FWN009J9DM): a caller that
 * plays a **hex deployment** passes the truncated five-wave sortie (the
 * level's first four regular waves plus the wave-5 mini-boss composition,
 * `truncateCampaignForDeployment`), so the arena plays exactly the wave set
 * the game plays while `level` still drives scaling, drops and the
 * `level_cleared` payload. Absent → the authored level.
 */
function buildLevelWavePlan(
  level: number,
  scale: boolean,
  seed: number,
  width: number,
  height: number,
  definition: LevelDefinition | null = getLevelDefinition(level),
): LevelWavePlan {
  if (!definition) return [];
  const rng = createSeededRng(seed);
  const pushGroup = (members: HostileSpec[], archetype: string, count: number): void => {
    for (let i = 0; i < count; i += 1) {
      members.push({ ...seededPoint(rng, width, height), archetype, isAsteroid: false });
    }
  };
  return definition.waves.map((wave) => {
    const members: HostileSpec[] = [];
    const scaledGroups = scale
      ? applyEnemyCountScaling(level, wave.groups, DEFAULT_RULES)
      : wave.groups;
    for (const group of scaledGroups) {
      pushGroup(members, group.enemyKey, Math.max(1, Math.trunc(group.count)));
    }
    for (const key of waveSpawnerExtras(wave)) pushGroup(members, key, 1);
    // The wave's fire gate travels WITH the plan: the per-level path honours
    // the same `shootEnabled` the shared WaveManager tells the game, so a
    // levels-1–3 sortie faces "enemies are the bullets" and nothing shoots
    // (AH-0MWFDQ9EY004NO4X; GDD §2.4/§2.5).
    return { members, shootEnabled: wave.shootEnabled !== false };
  });
}

/**
 * The life count a launch loadout's `lives` resolves to (AH-0MW9QA2YC009PSF5).
 *
 * A launch loadout is model/data input, not a value the arena can trust: a
 * missing, non-finite or non-positive count falls back to the arena's shipped
 * {@link PLAYER_START_LIVES}, and a valid count is truncated and capped at
 * {@link MAX_LIVES} — the run's own cap — so a malformed or absurd loadout
 * degrades to a playable run instead of crashing it or starting an uncapped
 * one. Mirrors the hangar deployment model's `1..MAX_LIVES` clamp
 * (`resolveDeploymentLoadout` in `src/ai/eval/ringTiming.ts`).
 *
 * @param lives — the loadout's requested life count, if any.
 * @returns the life count the world starts with (always in `1..MAX_LIVES`).
 */
export function resolveStartingLives(lives: number | undefined): number {
  if (typeof lives !== 'number' || !Number.isFinite(lives) || lives < 1) {
    return PLAYER_START_LIVES;
  }
  return Math.min(MAX_LIVES, Math.trunc(lives));
}

/**
 * Builds a fresh world: the player starts centred, facing right.
 *
 * `startingLives` is the launch loadout's life count (a hull's run stat plus
 * its `extra-lives` modifiers, AH-0MW9QA2YC009PSF5); omitted it keeps the
 * arena's own {@link PLAYER_START_LIVES}.
 */
function createWorld(
  width: number,
  height: number,
  hold: MineralHold,
  startingLives: number = PLAYER_START_LIVES,
): ArenaWorld {
  return {
    player: {
      x: width / 2,
      y: height / 2,
      vx: 0,
      vy: 0,
      facing: 0,
      angularVelocity: 0,
    },
    lives: startingLives,
    invulnerableTicks: 0,
    minerals: [],
    drops: [],
    hostiles: [],
    playerBullets: [],
    enemyBullets: [],
    hold,
  };
}

/**
 * Copies the world into the opaque snapshot shape the bot consumes.
 *
 * `liveIdentity` is on only in the opt-in moving-hostile mode
 * (AH-0MWM0C5BN003PCDT): it adds each hostile's stable bot-side `id` (and its
 * resolved `movementClass`) to the snapshot, which is what lets the bot's
 * hazard-motion tracker correlate a body across ticks. With the mode off the
 * snapshot keeps its historic shape, so the default path stays byte-identical
 * (the seam the sweep's control arm and the golden digest rely on).
 */
function snapshotOf(
  world: ArenaWorld,
  enemies: readonly Hostile[],
  seed: number,
  liveIdentity = false,
  livePhysics?: {
    readonly rotation: BotRotationConfig;
    readonly shotSpeed: number;
    /** Effective weapon reach (px), present only under the fire gate. */
    readonly weaponRange?: number;
  },
  liveReverseEnabled = false,
  wave: BotSnapshot['wave'] = null,
): BotSnapshot {
  return {
    player: {
      x: world.player.x,
      y: world.player.y,
      vx: world.player.vx,
      vy: world.player.vy,
      // The live-physics seam (AH-0MWR04ZDU0005O8J · AC2): the harness flies
      // the same rotation model and primary shot speed as the shipped ship, so
      // its measured aim solve uses the derivation, not a bot-layer constant.
      ...(livePhysics ? { rotation: livePhysics.rotation } : {}),
      ...(livePhysics ? { shotSpeed: livePhysics.shotSpeed } : {}),
      // The range seam (AH-0MWPOET5A002IPTP): only the opt-in fire-gate arm
      // supplies it, so every historic baseline keeps the pre-change
      // time-of-flight-only solve byte-for-byte.
      ...(livePhysics?.weaponRange !== undefined
        ? { weaponRange: livePhysics.weaponRange }
        : {}),
    },
    // The reverse-thruster flag the world model gates kiting/brake on
    // (AH-0MWT4BBYO0085CN8 · RAC3): only the opt-in live control context
    // supplies it, so every historic arena baseline keeps the retro thruster
    // disabled and is byte-identical.
    ...(liveReverseEnabled ? { reverseEnabled: true } : {}),
    enemies: enemies
      .filter((hostile) => hostile.alive)
      .map((hostile) => ({
        x: hostile.x,
        y: hostile.y,
        alive: true,
        archetype: hostile.archetype,
        ...(liveIdentity
          ? {
              id: hostile.id,
              movementClass:
                hostile.motion?.movementClass ??
                resolveEnemyMovementClass(hostile.archetype),
            }
          : {}),
      })),
    enemyBullets: world.enemyBullets.map((bullet) => ({
      x: bullet.x,
      y: bullet.y,
      vx: bullet.vx,
      vy: bullet.vy,
    })),
    playerBullets: world.playerBullets.map((bullet) => ({
      x: bullet.x,
      y: bullet.y,
      vx: bullet.vx,
      vy: bullet.vy,
    })),
    drops: world.drops.map((drop, index) => ({
      x: drop.x,
      y: drop.y,
      type: index % 2 === 0 ? 'spread' : 'shield',
    })),
    minerals: world.minerals.map((mineral) => ({
      x: mineral.x,
      y: mineral.y,
      type: 'mineral',
    })),
    boss: null,
    aliveCount: enemies.filter((hostile) => hostile.alive).length,
    wave,
    runSeed: seed,
    lives: world.lives,
    livesCap: MAX_LIVES,
  };
}

/** Copies the world state into the telemetry `state` payload. */
function stateOf(world: ArenaWorld): ArenaState {
  return {
    player: {
      x: world.player.x,
      y: world.player.y,
      vx: world.player.vx,
      vy: world.player.vy,
      facing: world.player.facing,
    },
    enemies: world.hostiles
      .filter((hostile) => hostile.alive)
      .map((hostile) => ({
        x: hostile.x,
        y: hostile.y,
        alive: true,
        archetype: hostile.archetype,
      })),
    enemyBullets: world.enemyBullets.map((bullet) => ({
      x: bullet.x,
      y: bullet.y,
      vx: bullet.vx,
      vy: bullet.vy,
    })),
    playerBullets: world.playerBullets.map((bullet) => ({
      x: bullet.x,
      y: bullet.y,
      vx: bullet.vx,
      vy: bullet.vy,
    })),
    drops: world.drops.map((drop, index) => ({
      x: drop.x,
      y: drop.y,
      type: index % 2 === 0 ? 'spread' : 'shield',
    })),
    minerals: world.minerals.map((mineral) => ({
      x: mineral.x,
      y: mineral.y,
      type: 'mineral',
      // An ordinary dot stays shape-identical (value omitted); only a deposit's
      // worth is recorded, so pre-change skirmish records remain byte-identical.
      ...(mineral.value !== 1 ? { value: mineral.value } : {}),
    })),
    hold: { minerals: world.hold.store, capacity: world.hold.capacity },
    boss: null,
  };
}

/**
 * Headless run-scoped ownership for the hold-full choice (AC3) — the
 * arena's counterpart to the game's {@link Player} weapon/power-up level
 * stores. Rewards are applied through the **shared**
 * {@link applyMineralChoiceReward} path; this object only *records* the
 * resulting ownership so later offers carry accurate `weapon-level` /
 * `power-up-level` context (no invented option model in `src/ai/eval/`).
 *
 * Mirrors the game's semantics: a permanent weapon grant raises the owned
 * level by one (like `Player.equipWeapon(id, true)`), and power-up levels
 * live in the same shared {@link PowerUpLevelStore} the `EffectsRegistry`
 * consumes.
 */
export class HeadlessChoicePlayer implements MineralChoicePlayer {
  readonly powerUpStore = new PowerUpLevelStore();
  private readonly _weaponLevels = new Map<WeaponId, number>();

  /** Permanent weapon grants raise the run-scoped level by one (AC3). */
  equipWeapon(weaponId: WeaponId, permanent = false): void {
    if (!permanent) return;
    // An id the catalogue does not itemise is dropped, exactly like the shipped
    // `Player.equipWeapon` (AH-0MW9QA2YC009PSF5): a launch loadout is model/data
    // input, so a stale id must degrade to "not owned" rather than crash the
    // run later in `resolveWeaponLoadout` (`getWeaponById` throws on it).
    if (!WEAPON_CATALOGUE[weaponId]) return;
    this._weaponLevels.set(
      weaponId,
      (this._weaponLevels.get(weaponId) ?? 0) + 1,
    );
  }

  /** Owned weapon levels (id → level ≥ 1), the choice context shape. */
  getWeaponLevels(): Array<{ id: WeaponId; level: number }> {
    return [...this._weaponLevels.entries()].map(([id, level]) => ({
      id,
      level,
    }));
  }

  /** Owned power-up levels (id → level ≥ 1), from the shared store. */
  getPowerUpLevels(): Array<{ id: PowerUpId; level: number }> {
    return this.powerUpStore.getLevels();
  }

  /** The `ChoiceContext` the shared flow consumes for offers. */
  context(): ChoiceContext {
    return {
      weaponLevels: this.getWeaponLevels(),
      powerUpLevels: this.getPowerUpLevels(),
    };
  }
}

/**
 * One weapon the arena fires, resolved from the run's ownership context
 * (AH-0MW5DVAME0062GQO).
 */
export interface ArenaWeaponLoadout {
  /** The catalogued weapon id. */
  readonly id: WeaponId;
  /**
   * The **owned** level as the choice flow records it: `0` for the
   * always-active cannon, otherwise the permanent grant count
   * (`getWeaponLevels()`).
   */
  readonly ownedLevel: number;
  /**
   * The **upgrade index** the shared resolvers are called with:
   * `max(0, ownedLevel − 1)`, mirroring `Player._weaponUpgradeIndex`
   * (`collections − 1`), so a weapon's first permanent grant fires at its
   * base stats exactly as it does in the game.
   */
  readonly level: number;
  /** The level-resolved catalogue definition (pattern, cadence, AOE). */
  readonly definition: WeaponDefinition;
  /** The level-resolved scalar statistics (damage, `aoeRadius`, …). */
  readonly stats: WeaponLevelStats;
}

/** The two shared-resolver outputs for one `(weapon, level)` pair. */
interface ResolvedWeapon {
  definition: WeaponDefinition;
  stats: WeaponLevelStats;
}

/**
 * Resolves the arena's fire loadout from the run's ownership context
 * (AH-0MW5DVAME0062GQO): the **always-active cannon** at upgrade level 0 plus
 * one entry per permanent weapon grant recorded by the hold-full choice flow,
 * in the context's order — mirroring `Player.getActiveWeapons()` (cannon
 * first) and `Player.getWeaponLevel()` / `_weaponUpgradeIndex`.
 *
 * Every entry is resolved through the **shared** `resolveWeaponDefinition` /
 * `resolveWeaponAtLevel` seams, so the fire model reads the one weapon
 * catalogue and level curves the game reads (gym↔game parity,
 * AH-0MUGZDTFX004RBD1). Timed field-pickup weapons never appear here: the
 * arena models permanent ownership only (see the module's fidelity boundary).
 *
 * Pure and deterministic. The optional `cache` lets a long run memoise the
 * resolved pair per `(id, level)` — a level change is the only invalidation a
 * run needs, and the key includes the level.
 *
 * @param owned - The run's permanent weapon grants (id → level ≥ 1).
 * @param cache - Optional per-run resolution cache.
 */
export function resolveWeaponLoadout(
  owned: ReadonlyArray<{ id: WeaponId; level: number }> = [],
  cache: Map<string, ResolvedWeapon> = new Map(),
): ArenaWeaponLoadout[] {
  // The cannon is always active at its base level, exactly like the game's
  // `Player._permanentWeapons = new Set(['cannon'])`.
  const ownedLevels = new Map<WeaponId, number>([['cannon', 0]]);
  for (const { id, level } of owned) {
    // Defensive merge: the choice flow records one entry per weapon, but a
    // duplicate must never make a weapon fire twice or lose an earned level.
    const current = ownedLevels.get(id) ?? 0;
    ownedLevels.set(
      id,
      Number.isFinite(level) ? Math.max(current, Math.max(0, Math.floor(level))) : current,
    );
  }
  return [...ownedLevels.entries()].map(([id, ownedLevel]) => {
    const level = Math.max(0, ownedLevel - 1);
    const key = `${id}:${level}`;
    let resolved = cache.get(key);
    if (!resolved) {
      resolved = {
        definition: resolveWeaponDefinition(id, level),
        stats: resolveWeaponAtLevel(id, level),
      };
      cache.set(key, resolved);
    }
    return { id, ownedLevel, level, ...resolved };
  });
}

/** The live evolution the arena fires, resolved from its loadout. */
export interface ArenaEvolution {
  /** The evolved weapon the one resolver reported live. */
  readonly evolvedId: EvolvedWeaponId;
  /** The two catalogue halves the evolved weapon replaces. */
  readonly baseIds: readonly WeaponId[];
  /** Evolution level: the weaker half's upgrade index. */
  readonly level: number;
  /** The fused definition fired through the shared `fireWeapon` path. */
  readonly definition: WeaponDefinition;
  /** The level-resolved stats of the fired definition's primary half. */
  readonly stats: WeaponLevelStats;
}

/**
 * Resolves the arena's live weapon evolution from its fire loadout — **the
 * same** {@link resolveWeaponEvolution} resolver the game's `Player` reads, so
 * the bot arena never derives a second pairing answer (epic AC1).
 *
 * The arena models the **owned tier only**: its loadout carries permanent
 * grants and has no timed field-pickup windows, so a *field*-tier overlap (two
 * live halves below the owned threshold) is outside what it can represent. The
 * live set it models is therefore the halves the hangar has permanently
 * upgraded to {@link OWNED_EVOLUTION_MIN_LEVEL}; a level-1 grant is left
 * unfused, the pre-existing fidelity boundary of this harness. The resolver
 * still answers which pairing (if any) is live — the arena never derives its
 * own answer (epic AC1) — and a live fusion replaces its two halves. Page
 * cadence parity with the game's `Player` is the owned tier the run actually
 * reaches once both halves are upgraded.
 *
 * The arena also models a war whose **hangar is fully unlocked**
 * (AH-0MX4WTJVP009TPT5): every authored evolution is passed as bought, so this
 * harness keeps measuring fusion cadence rather than the shop's purchase state.
 * A real run carries only what the fleet bought (`HangarWarDeployment.evolutions`),
 * and the resolver applies the identical purchase rule either way.
 *
 * Pure and deterministic. Returns `null` when no pairing is live.
 *
 * @param loadout - The resolved fire loadout (cannon + permanent grants).
 */
export function resolveArenaEvolution(
  loadout: readonly ArenaWeaponLoadout[],
): ArenaEvolution | null {
  const resolution = resolveWeaponEvolution({
    // Only the permanently upgraded halves are modelled as live: the arena has
    // no timed windows, so a field-tier overlap below the owned threshold is
    // not represented here (fidelity boundary, not a second pairing answer).
    activeWeaponIds: loadout
      .filter((weapon) => weapon.ownedLevel >= OWNED_EVOLUTION_MIN_LEVEL)
      .map((weapon) => weapon.id),
    permanentWeaponLevels: loadout
      .filter((weapon) => weapon.ownedLevel > 0)
      .map((weapon) => ({ id: weapon.id, level: weapon.ownedLevel })),
    // The harness models a fully-unlocked hangar (see the doc comment), so the
    // purchase gate never masks a cadence measurement here.
    purchasedEvolvedIds: EVOLVED_WEAPON_IDS,
  });
  if (!resolution.evolvedId) return null;
  const halfLevels = resolution.baseIds.map(
    (baseId) => loadout.find((weapon) => weapon.id === baseId)?.level ?? 0,
  );
  const level =
    halfLevels.length > 0 ? Math.min(...halfLevels) : 0;
  const definition = resolveEvolvedWeaponDefinition(resolution.evolvedId, level);
  return {
    evolvedId: resolution.evolvedId,
    baseIds: resolution.baseIds,
    level,
    definition,
    stats: resolveWeaponAtLevel(definition.id, level),
  };
}

/**
 * The spawn-time face of an elite (anomaly) variant
 * (AH-0MWU667OG00287SY): the hit pool, the force-field hits and the authored
 * behaviour, resolved through the **shared** elite modules the game and the
 * gyms run (`eliteBonusHealth`, `eliteForceFieldHits`). Pure, so the arena's
 * elite spawn is testable without simulating a run.
 *
 * An `elite` flag on an archetype that authors no `eliteBehaviour` stays an
 * ordinary spawn: an elite is data-driven, never a harness invention.
 *
 * @param enemy - The archetype's resolved config (undefined → harness default).
 * @param options.level - Campaign level for the force-field curve.
 * @param options.elite - True when the shared wave plan reserved this spawn.
 * @param options.forceFields - `false` resolves every field at level 1
 *   (the documented hull-only baseline), exactly like the non-elite path.
 */
export interface ArenaHostileStats {
  /** The authored behaviour, or `null` for an ordinary spawn. */
  readonly eliteBehaviour: EliteBehaviour | null;
  /** Spawn hit points: the archetype hull plus any authored elite bonus. */
  readonly health: number;
  /** Force-field hits resolved through the shared curve (0 when disabled). */
  readonly fieldHits: number;
}

export function resolveArenaHostileStats(
  enemy: EnemyConfig | undefined,
  options: { level: number; elite?: boolean; forceFields?: boolean },
): ArenaHostileStats {
  const baseHealth = Math.max(1, Math.trunc(positiveOr(enemy?.health, 1)));
  const behaviour =
    options.elite === true && enemy?.eliteBehaviour
      ? enemy.eliteBehaviour
      : null;
  const health = behaviour
    ? eliteBonusHealth(baseHealth, enemy?.eliteBonusHp)
    : baseHealth;
  const fieldHits =
    enemy && (options.forceFields ?? true)
      ? behaviour
        ? eliteForceFieldHits(behaviour, options.level, enemy)
        : enemyForceFieldHits(options.level, enemy)
      : 0;
  return { eliteBehaviour: behaviour, health, fieldHits };
}

/**
 * The plain facts the arena reads off one destroyed hostile to resolve its
 * mineral payout. Structurally satisfied by the arena's internal `Hostile`.
 */
export interface ArenaWreck {
  /** Wreck x position (where the payout lands). */
  readonly x: number;
  /** Wreck y position. */
  readonly y: number;
  /** True for the asteroid shadow-hazard body. */
  readonly isAsteroid: boolean;
  /** The destroyed body's archetype key. */
  readonly archetype: string;
  /** Minerals the hostile absorbed before dying (0 for a fresh body). */
  readonly mineralCollected?: number;
}

/**
 * Resolves the minerals one wreck leaves on the arena field through the
 * **shared** Phaser-free rule in `src/core/mineralPayout.ts` — the same payout
 * decision and scatter layout the game and the gyms consume, so the arena's
 * mineral supply cannot drift from the shipped economy
 * (AH-0MWT5CRJ600382MS).
 *
 * - **Asteroid** → the terminal small rock's yield: two gold minerals as a
 *   deterministic symmetric pair (no draw). Splitting is not modelled; the
 *   arena's shadow-hazard body stands in for the whole asteroid chain, whose
 *   only mineral payout is the small rock's (a large/medium rock drops nothing
 *   itself — its split children do).
 * - **Lane-traffic hazard** → nothing: the game's
 *   `LaneTraffic.mineralRedropCount` is `0` (a hazard, not a mineral carrier).
 * - **Any other enemy** → `2 × round(collected + bonus)`, laid out as the
 *   doubled gold scatter; when the resolved payout reaches the shared deposit
 *   threshold the whole payout collapses to one deposit worth its value at the
 *   wreck.
 *
 * Salvage is not modelled in the arena (it has no timed bounty window), so the
 * Salvage bonus is always `0`. Every draw comes from the supplied `rng`, so a
 * seeded stream reproduces the payout exactly.
 *
 * @param wreck — the destroyed body's plain payout facts
 * @param rng — seeded random-number generator for the bonus roll and scatter
 *   (defaults to `Math.random`; the arena always injects its seeded stream)
 */
export function resolveArenaWreckMinerals(
  wreck: ArenaWreck,
  rng: () => number = Math.random,
): MineralDropPosition[] {
  if (wreck.isAsteroid) {
    const decision = decideMineralKillPayout({ asteroidSizeTier: 'small' }, rng);
    return layOutMineralPayout(wreck.x, wreck.y, decision, rng);
  }
  // A non-blocking hazard that is not an asteroid (lane traffic) never
  // re-drops minerals — the game's `LaneTraffic.mineralRedropCount` is 0.
  if (isNonBlockingHazard(wreck.archetype)) return [];
  const decision = decideMineralKillPayout(
    { collected: Math.max(0, wreck.mineralCollected ?? 0) },
    rng,
  );
  return layOutMineralPayout(wreck.x, wreck.y, decision, rng);
}

/** One mineral a hostile swallowed in an absorption pass. */
export interface AbsorbedMineral<THostile extends ArenaMineralAbsorber> {
  readonly mineral: ArenaMineral;
  readonly hostile: THostile;
  /** The hostile's running absorbed count *after* this mineral was credited. */
  readonly total: number;
}

/**
 * Runs one mineral **absorption** pass over the field: every live
 * non-asteroid, mineral-carrying hostile swallows the first mineral it
 * overlaps, crediting the mineral's **worth** (1 for an ordinary dot,
 * `MINERAL_DEPOSIT_VALUE` for a red deposit) to its `mineralCollected`
 * counter.
 *
 * Mirrors the enemy half of `collectMinerals` in
 * `src/scenes/core/mineralLayer.ts`: circle-vs-circle overlap
 * (`Math.hypot <= MINERAL_SIZE + getHitRadius()`), the first overlapping
 * hostile in `hostiles` order takes the mineral, and the survivors are
 * returned as a **new** array (the input is never mutated).
 *
 * **Inert bodies are excluded** — asteroids (minerals are inert to rocks,
 * GDD §4.5) and lane-traffic hazards (a non-blocking hazard, not a mineral
 * carrier, whose `mineralRedropCount` is 0) never absorb. Hostiles are also
 * skipped once destroyed.
 *
 * **Player priority is the caller's order, not this function's:** the arena
 * runs its player-collection pass first and passes only the surviving
 * minerals here, exactly as `collectMinerals` checks the player before the
 * enemies. **Purity:** no `rng` is taken, so absorption consumes no draws and
 * determinism is preserved.
 *
 * @param minerals — the minerals surviving the player-collection pass
 * @param hostiles — the live bodies on the field (asteroids/lane traffic are
 *   filtered out here)
 * @returns the surviving minerals and the absorbed mineral/hostile pairs, in
 *   field order
 */
export function absorbOverlappingMinerals<
  THostile extends ArenaMineralAbsorber,
>(
  minerals: readonly ArenaMineral[],
  hostiles: readonly THostile[],
): { kept: ArenaMineral[]; absorbed: AbsorbedMineral<THostile>[] } {
  const kept: ArenaMineral[] = [];
  const absorbed: AbsorbedMineral<THostile>[] = [];

  for (const mineral of minerals) {
    let swallowed = false;
    for (const hostile of hostiles) {
      if (!hostile.alive) continue;
      // Minerals are inert to rocks, and lane traffic is not a carrier.
      if (hostile.isAsteroid || isNonBlockingHazard(hostile.archetype)) continue;
      if (distance(mineral, hostile) > MINERAL_SIZE + hostile.getHitRadius()) {
        continue;
      }
      // The absorbed mineral is worth its `value` (10 for a red deposit), so
      // a swallowed deposit counts as ten minerals in the enemy's re-drop.
      hostile.mineralCollected += mineral.value;
      absorbed.push({
        mineral,
        hostile,
        // Captured here, not read later: the event's `total` is the running
        // count after *this* absorption, exactly like `mineral_collected`.
        total: hostile.mineralCollected,
      });
      swallowed = true;
      break;
    }
    if (!swallowed) kept.push(mineral);
  }

  return { kept, absorbed };
}

/**
 * Reads a policy's committed goal id when it exposes one
 * (AH-0MX8U1SF10071ZEF). `BotBrain` carries the getter; a policy without it
 * (the legacy ladder, a test double) reports `null`, which the activity
 * summariser records as an uncommitted tick.
 */
function readCommittedGoalId(policy: BotPolicy): string | null {
  const candidate = (policy as { readonly committedGoalId?: unknown })
    .committedGoalId;
  return typeof candidate === 'string' ? candidate : null;
}

/**
 * Runs one headless arena run for `policy` (AC1).
 *
 * The returned {@link ArenaRunResult.records} are telemetry-shaped and can be
 * parsed by `scripts/recording.mjs` / analysed by
 * `scripts/recording-analysis.mjs`. The run is deterministic in `config.seed`
 * and the policy's own decision sequence (AC5).
 */
export function runArena(policy: BotPolicy, config: ArenaConfig): ArenaRunResult {
  const dt = positiveOr(config.dt, DEFAULT_DT);
  const width = positiveOr(config.width, DEFAULT_WIDTH);
  const height = positiveOr(config.height, DEFAULT_HEIGHT);
  const sampleEvery = Math.max(1, Math.trunc(positiveOr(config.sampleEveryTicks, 1)));
  const build: EvalBuild = config.build ?? { appVersion: '0.0.0-eval', commit: 'eval' };
  const spawns = resolveSpawns(config.spawns);
  // Opt-in moving-hostile mode (AH-0MWM0C40V002ISCA). `null` (the default)
  // leaves every hostile stationary and the contact counter at zero, so the
  // default path is byte-identical to a pre-change baseline (AC3).
  const movingHostiles = resolveMovingHostiles(config);
  // A dedicated seeded stream for the per-hostile motion draws (heading and
  // phase), independent of the reservoir/governor/sim streams so it cannot
  // perturb an existing draw sequence.
  const motionRng = movingHostiles
    ? createSeededRng((config.seed ^ 0x5eed1e55) >>> 0)
    : null;
  // Config-driven (AH-0MV81YPBG0028WNM): consume the resolved balance config
  // (enemy archetypes, ship, difficulty curves) through the shared config
  // loaders — never a hardcoded copy of enemy/ship/wave stats.
  const balance = config.balance ?? loadBalanceConfig();
  const enemyByKey = enemiesByKey(balance.enemies);
  // An explicit archetype list is the sweep's single-class field
  // (AH-0MWOKL79Z0051ZXO); absent, the config-derived list is unchanged.
  const explicitArchetypes = (config.hostileArchetypes ?? [])
    .map((key) => key.trim())
    .filter((key) => key.length > 0);
  const archetypes =
    explicitArchetypes.length > 0
      ? explicitArchetypes
      : arenaArchetypes(balance.enemies);
  const hostileWaves = openingHostileWaves(balance.difficultyCurves);
  // The launch loadout (AH-0MW9QA2YC009PSF5): a hangar deployment does not
  // start from the arena's bare defaults, so the hull's speed multiplier scales
  // the ship config through the **same** helper a shipped deployment uses
  // (`scaleShipConfigForHull`), and the resolved life count seeds the world.
  const startingLoadout = config.startingLoadout;
  const hullSpeedMultiplier =
    typeof startingLoadout?.speedMultiplier === 'number' &&
    Number.isFinite(startingLoadout.speedMultiplier)
      ? startingLoadout.speedMultiplier
      : 1;
  const startingLives = resolveStartingLives(startingLoadout?.lives);
  const shipAsteroids = shipToAsteroidsConfig(
    scaleShipConfigForHull(balance.ship, hullSpeedMultiplier),
  );

  // Hex matchup charge (AH-0MXHFY230007CTR8): a fought hex's authored
  // strengths/weaknesses become the verdict lookup through the shipped pure
  // adapter (never a second copy of the rule), and every charged enemy shot
  // spends the per-target, per-weapon resisted ledger. Absent (the
  // arcade/attract equivalent) → `null`: every shot resolves neutral through
  // the unchanged code path and the run's numbers stay byte-identical.
  const matchupLookup: WeaponVerdictLookup | null = config.hexMatchup
    ? buildAuthoredVerdictLookup(
        config.hexMatchup.strengths,
        config.hexMatchup.weaknesses,
      )
    : null;
  const matchupLedger: MatchupLedger | null = matchupLookup
    ? createMatchupLedger()
    : null;
  const matchupCounts = { effective: 0, resisted: 0, neutral: 0 };

  // Per-level campaign mode (AH-0MVLJFB1I0099X4Z): an explicit `level` swaps
  // the single-level spawn reservoir for the **real campaign waves** of that
  // level and the **real per-kill drop rule** (the shared levelScaling
  // module). `scaleLevels: false` resolves the level curves (enemy-count
  // multiplier and per-kill drop chance) to level 1 so a pre-change baseline
  // is captured with identical harness code and seeds. Level 1 is the
  // identity: scaling on/off at level 1 runs byte-identically.
  //
  // Full-campaign mode (AH-0MVD1RGKM005GW0C): `campaign: true` plays the
  // **whole shipped campaign** through the shared WaveManager process (see
  // the module doc). An explicit `level` always takes precedence, so the
  // per-level mode stays reachable when a batch defaults to the campaign.
  const perLevelEnabled = config.level !== undefined && config.level !== null;
  const scaleLevels = perLevelEnabled ? config.scaleLevels !== false : false;
  const campaignLevel = perLevelEnabled
    ? clampLevel(config.level, DEFAULT_RULES.levelScalingMaxLevel)
    : 1;
  const resolvedLevel = scaleLevels ? campaignLevel : 1;
  const campaignEnabled = !perLevelEnabled && config.campaign === true;
  // Both campaign paths (per-level and full) source power-up supply from the
  // real per-kill drop rule; only the seeded skirmish keeps its reservoir.
  const realSupplyMode = perLevelEnabled || campaignEnabled;
  const wavePlan = perLevelEnabled
    ? buildLevelWavePlan(
        campaignLevel,
        scaleLevels,
        config.seed,
        width,
        height,
        // The deployment seam (AH-0MWCQ4FWN009J9DM): a hex deployment passes
        // its truncated five-wave sortie so the arena plays the shipped wave
        // set; absent (undefined) → the authored level (unchanged historical
        // behaviour). Note the default parameter: only `undefined` falls back.
        config.levelDefinition,
      )
    : [];
  // The shared WaveManager owns the full-campaign state machine. The
  // campaign is the exact build the game plays: `buildSequencedLevels` from
  // the resolved difficulty curves (honouring `fixed`/`curve`/`dynamic`
  // generations) seeded with the run seed, then the shared level-scaling
  // seam applied exactly once. `campaignLevels` (a documented test seam) is
  // played through the same manager without the merge.
  const campaignManager = campaignEnabled
    ? new WaveManager(
        config.campaignLevels && config.campaignLevels.length > 0
          ? [...config.campaignLevels]
          : buildArenaCampaign(config.seed, balance),
      )
    : null;
  // The seeded elite budget (AH-0MWU665DM00669U0) derives its per-wave
  // streams from the same run seed, so a re-run of a seed replays the same
  // elite decisions. The shipped chance now fields elites; the evidence seam
  // can still force `0` for the elite-free baseline or any other share.
  campaignManager?.setRunSeed(config.seed);
  // The elite (anomaly) budget seam (AH-0MWU667OG00287SY): an explicit
  // `eliteWaveChance` forwards to the shared `WaveManager`, so the balance
  // batch can replay the evidence with elites on, or capture the elite-free
  // baseline (`0`) with identical harness code. Omitted → the shipped
  // `ELITE_WAVE_CHANCE`.
  if (typeof config.eliteWaveChance === 'number' && Number.isFinite(config.eliteWaveChance)) {
    campaignManager?.setEliteWaveChance(config.eliteWaveChance);
  }
  // A dedicated seeded stream for campaign formation/spawner positioning
  // (independent of the reservoir, governor and sim streams).
  const campaignRng = campaignEnabled ? createSeededRng(config.seed) : null;

  // ── Shared mineral hold + hold-full upgrade choices ────────────────
  // (AH-0MVD1RIH2008YCNV) The hold is the **shared** `MineralHold` model
  // (capacity, growth multiplier, overflow carry), seeded from the shipped
  // rules or `config.hold`. The offer/selection draws share one dedicated
  // seeded stream, so the choice sequence is a pure function of the run seed
  // (AC4) and never perturbs the scenario/behaviour draws.
  const hold = new MineralHold({
    capacity: config.hold?.capacity ?? DEFAULT_RULES.mineralHoldCapacity,
    collectAmount:
      config.hold?.collectAmount ?? DEFAULT_RULES.mineralCollectAmount,
    growthMultiplier:
      config.hold?.growthMultiplier ?? DEFAULT_RULES.mineralHoldGrowthMultiplier,
  });
  const choiceRng = createSeededRng(config.seed);
  // Hold-full option supply comes from the shared choice flow. The shipped
  // `CHOICE_POOL` + `randomChoiceStrategy` are the default; `config.choicePool`
  // (AH-0MVD1RLGZ002LT7B AC3) is a test/experiment seam, like `campaignLevels`
  // and `balance`, that lets a caller play the campaign against an edited
  // upgrade-definition set while every draw still comes from the shared
  // weighted strategy and the run's seeded stream. Omitting it keeps the exact
  // shipped singleton, so default runs stay byte-identical.
  const choiceStrategy = config.choicePool
    ? createRandomChoiceStrategy([...config.choicePool])
    : randomChoiceStrategy;
  // The headless equivalents of the scene's player + effect registry: the
  // reward is applied through the **shared** `applyMineralChoiceReward` path,
  // so a hold-full grant advances the same run-scoped level stores the game
  // uses and later offers carry accurate ownership context (AC3).
  const holdChoice = new HeadlessChoicePlayer();
  // The launch loadout's weapon ownership seeds the run's ownership context, so
  // the same resolvers that fire in-run grants also fire what the fleet brought
  // (`resolveWeaponLoadout`, below). One `ownedLevel` = that many permanent
  // grants, exactly like `Player.equipWeapon(id, true)` called repeatedly.
  for (const weapon of startingLoadout?.weapons ?? []) {
    const grants = Math.max(1, Math.trunc(weapon.ownedLevel));
    for (let grant = 0; grant < grants; grant += 1) {
      holdChoice.equipWeapon(weapon.id, true);
    }
  }
  const effects = new EffectsRegistry(holdChoice.powerUpStore);
  effects.setRng(choiceRng);
  let mineralsCollected = 0;

  let mineralReservoir: Vec[];
  let powerUpReservoir: Vec[];
  let hostileReservoir: HostileSpec[];
  let asteroidReservoir: Vec[];
  if (realSupplyMode) {
    // Real-supply modes model the shipped game's economy: there is **no**
    // seeded mineral field — minerals come from kills through the shared
    // `src/core/mineralPayout.ts` rule (see `destroyHostile`). The legacy
    // mineral-reservoir draw is still consumed and discarded so the asteroid
    // shadow-hazard positions (the next draws from the same seeded stream)
    // stay put, keeping the Extra Life roll and contact baselines stable for a
    // reason that is *not* the mineral model.
    const modeRng = createSeededRng(config.seed + 1);
    seededFieldPoints(modeRng, spawns.minerals * 3, width, height);
    mineralReservoir = [];
    powerUpReservoir = [];
    hostileReservoir = [];
    asteroidReservoir = seededFieldPoints(modeRng, spawns.asteroids * 3, width, height);
  } else {
    const plan = buildSpawnPlan(
      config.seed,
      width,
      height,
      spawns,
      archetypes,
      hostileWaves,
    );
    mineralReservoir = plan.mineralReservoir;
    powerUpReservoir = plan.powerUpReservoir;
    hostileReservoir = plan.hostileReservoir;
    asteroidReservoir = [];
  }
  // A dedicated seeded stream for the per-cycle shot-probability draws. It is
  // independent of the reservoir and governor streams, so the closed loop
  // stays deterministic without perturbing already-drawn scenario positions.
  const simRng = createSeededRng(config.seed);
  // A second dedicated stream for the shared kill-payout draws (the bonus roll
  // and the gold scatter). Keeping it separate from `simRng` means adding
  // mineral kill-drops cannot shift the shot-probability or power-up-drop
  // sequence, so the mineral model is the only behaviour that changes.
  const mineralRng = createSeededRng(config.seed);

  const governor = new BotInputGovernor(config.humanInput ?? {});
  governor.seed(config.seed);
  const reset = (policy as { reset?: () => void }).reset;
  if (typeof reset === 'function') reset.call(policy);

  const world = createWorld(width, height, hold, startingLives);
  const records: TelemetryRecord[] = [
    {
      kind: 'run_header',
      schemaVersion: EVAL_TELEMETRY_SCHEMA_VERSION,
      runSeed: config.seed >>> 0,
      build,
      startedAt: 0,
    },
  ];

  const pushEvent = (
    tick: number,
    event: string,
    payload: Readonly<Record<string, unknown>>,
  ): void => {
    const record: TelemetryEventRecord = {
      kind: 'event',
      schemaVersion: EVAL_TELEMETRY_SCHEMA_VERSION,
      tick,
      event,
      payload,
    };
    records.push(record);
  };

  /**
   * Offers and resolves the hold-full choice exactly as the game does: the
   * **shared** strategy (`chooseOptions` + `randomChoiceStrategy`) draws three
   * distinct options from the run's owned weapon/power-up context, `hold_full`
   * records the offered ids, the bot picks one from the run's seeded stream,
   * `choice_selected` records the canonical `{ index, id }` payload, the shared
   * reward path applies the grant permanently, and the hold resolves (capacity
   * grows, overflow carries).
   */
  const resolveHoldFull = (tick: number): void => {
    const options = chooseOptions(
      3,
      choiceStrategy,
      choiceRng,
      holdChoice.context(),
    );
    pushEvent(tick, 'hold_full', { options: options.map((option) => option.id) });
    if (options.length > 0) {
      const index = Math.min(
        options.length - 1,
        Math.max(0, Math.floor(choiceRng() * options.length)),
      );
      const chosen = options[index];
      pushEvent(tick, 'choice_selected', { index, id: chosen.id });
      applyMineralChoiceReward(chosen, effects, holdChoice);
    }
    world.hold.resolve();
  };

  const initialHostiles = spawns.enemies + spawns.asteroids;
  const targetHostiles = Math.min(initialHostiles, hostileReservoir.length);
  let nextMineral = spawns.minerals * 3;
  let nextPowerUp = realSupplyMode ? 0 : spawns.powerUps * 3;
  let nextAsteroid = spawns.asteroids * 3;

  // Seed the opening batch: the first `spawns.*` entries of each reservoir.
  const spawnMineral = (): void => {
    const point = mineralReservoir[mineralReservoir.length - nextMineral];
    if (point) {
      nextMineral -= 1;
      // Every seeded field mineral is an ordinary one-mineral dot (the skirmish
      // has no deposits — those come from kill payouts in real-supply mode).
      world.minerals.push({ ...point, value: 1 });
    }
  };
  const spawnPowerUp = (): void => {
    const point = powerUpReservoir[powerUpReservoir.length - nextPowerUp];
    if (point) {
      nextPowerUp -= 1;
      world.drops.push({ ...point });
    }
  };
  const spawnHostile = (
    spec: HostileSpec | undefined,
    index: number,
    wave: number,
    shootEnabled = true,
  ): void => {
    if (!spec) return;
    // Hostile behaviour comes from the archetype's shared EnemyConfig:
    // radius (size), hit points (health), fire cadence (fireInterval in ms),
    // projectile speed (bulletSpeed) and fire chance (shotProbability).
    // Asteroids carry their own config and never fire. Both campaign paths
    // (per-level and full) honour the wave's `shootEnabled` gate (GDD
    // §2.4/§2.5: Levels 1–3 do not fire), exactly as the shared manager tells
    // the game — the per-level plan carries each wave's gate
    // (AH-0MWFDQ9EY004NO4X).
    const enemy = enemyByKey.get(spec.archetype);
    const radius = positiveOr(enemy?.size, FALLBACK_HOSTILE_RADIUS);
    // Elite (anomaly) variants (AH-0MWU667OG00287SY): the shared wave plan
    // flags exactly one counted spawn per elite wave; the spawn then resolves
    // the variant through the SAME shared seams the game and gyms run. A flag
    // on an archetype with no authored behaviour stays an ordinary spawn.
    const eliteStats = resolveArenaHostileStats(enemy, {
      level: campaignEnabled && campaignManager ? campaignManager.level : resolvedLevel,
      elite: spec.elite === true,
      forceFields: config.forceFields ?? true,
    });
    const health = eliteStats.health;
    const eliteBehaviour = eliteStats.eliteBehaviour;
    // Force-field hits for evidence mode (epic AH-0MVJ8W4GE007OMNT, AC5):
    // resolved from the SAME shared curve as the game and the level gym, so
    // a before/after bot batch reflects the barrier's durability cost. The
    // resolution level mirrors the run's level context — per-level mode uses
    // the resolved campaign level (`resolvedLevel`; `1` under `--scale-levels
    // off`, matching the level-curve baseline), the full-campaign mode uses
    // the current wave's level, and the seeded skirmish stays unshielded
    // (level 1, all neutral defaults are `0`). `config.forceFields === false`
    // resolves at level 1 — 0 hits for every shipped archetype — so a
    // pre-change (hull-only) baseline is captured with identical harness
    // code and seeds. `fieldHits` is `0` for unshielded hostiles, so the
    // hull-only model is unchanged wherever no enemy carries a field.
    const fieldHits = eliteStats.fieldHits;
    // Movement class resolution goes through the **bot-side** map
    // (AH-0MWM0C40V002ISCA): the harness and the bot's hazard predictor must
    // never disagree about a hostile's class. Only an enabled class gets a
    // seeded motion profile; everything else stays stationary. The profile is
    // the shared class model itself (AH-0MWOKL79Z0051ZXO): the seeded heading
    // only picks the initial velocity, which the stepper then evolves.
    const movementClass = resolveEnemyMovementClass(spec.archetype);
    let motion: HostileMotion | null = null;
    if (movingHostiles && motionRng && movingHostiles.animates(movementClass)) {
      const speed = movingHostiles.speeds[movementClass];
      const heading = motionRng() * Math.PI * 2;
      motion = {
        movementClass,
        speed,
        heading,
        vx: Math.cos(heading) * speed,
        vy: Math.sin(heading) * speed,
      };
    }
    world.hostiles.push({
      id: index,
      x: spec.x,
      y: spec.y,
      alive: true,
      archetype: spec.archetype,
      isAsteroid: spec.isAsteroid,
      eliteBehaviour,
      wave,
      radius,
      getHitRadius: () => radius,
      health,
      fieldHits,
      fireTicks: fireIntervalTicks(
        enemy ? enemy.fireInterval : FALLBACK_FIRE_INTERVAL_MS,
        dt,
      ),
      fireCooldown: HOSTILE_FIRE_WARMUP_TICKS + index * 7,
      bulletSpeed: positiveOr(enemy?.bulletSpeed, FALLBACK_ENEMY_BULLET_SPEED),
      shotProbability: shootEnabled ? clamp01(enemy?.shotProbability ?? 1) : 0,
      mineralCollected: 0,
      motion,
      touching: false,
      avoidableUntil: -1,
    });
  };

  // Per-level campaign: a per-run hostile id counter staggers the fire
  // warm-up across wave members (the skirmish uses reservoir indices).
  let hostileId = 0;
  const nextHostileId = (): number => {
    const id = hostileId;
    hostileId += 1;
    return id;
  };
  /** Set when the shared manager triggers the final boss (run ends). */
  let campaignFinished = false;
  /** Tick the current full-campaign wave spawned (opt-in wave clock). */
  let campaignWaveStartedTick = 0;

  /** Spawns every member of one per-level campaign wave, under its fire gate. */
  const spawnWave = (waveIndex: number): void => {
    const wave = wavePlan[waveIndex];
    if (!wave) return;
    for (const member of wave.members) {
      spawnHostile(member, nextHostileId(), waveIndex, wave.shootEnabled);
    }
  };

  /** Spawns the next asteroid from the per-level shadow-hazard reservoir. */
  const spawnAsteroid = (): void => {
    const point = asteroidReservoir[asteroidReservoir.length - nextAsteroid];
    if (point) {
      nextAsteroid -= 1;
      spawnHostile({ ...point, archetype: 'asteroid', isAsteroid: true }, nextHostileId(), -1);
    }
  };

  /**
   * Spawns the shared WaveManager's current full-campaign wave: the
   * `planSpawns` list (formation-positioned group enemies) plus the wave's
   * opt-in spawner archetypes as seeded hostiles. Extras are registered
   * through the shared `registerDynamicSpawn` seam so they gate wave
   * completion exactly as they do in the game.
   */
  const spawnCampaignWave = (tick: number): void => {
    const manager = campaignManager;
    const rng = campaignRng;
    if (!manager || !rng) return;
    for (const spawn of manager.planSpawns(rng)) {
      spawnHostile(
        {
          x: spawn.x,
          y: spawn.y,
          archetype: spawn.enemyKey,
          isAsteroid: false,
          elite: spawn.elite === true,
        },
        nextHostileId(),
        -1,
        spawn.shootEnabled,
      );
    }
    const extras = waveSpawnerExtras(manager.currentWave());
    const waveShoot = manager.currentWave()?.shootEnabled ?? true;
    for (const key of extras) {
      spawnHostile(
        { ...seededPoint(rng, width, height), archetype: key, isAsteroid: false },
        nextHostileId(),
        -1,
        waveShoot,
      );
    }
    // Blocking spawner archetypes (ghosts, centipede, horde) gate the wave
    // through the shared seam exactly as in the game; lane traffic is a
    // non-blocking hazard (Asteroid accounting) and is spawned but never
    // registered.
    manager.registerDynamicSpawn(
      extras.filter((key) => !isNonBlockingHazard(key)).length,
    );
    campaignWaveStartedTick = tick;
    pushEvent(tick, 'wave_start', {
      level: manager.level,
      waveNumber: manager.waveNumber,
      waveCount: manager.waveCount,
    });
  };

  /**
   * Advances the shared WaveManager after one non-asteroid kill and emits the
   * canonical transition events for the **now-current** wave/level (the
   * payloads `runTelemetry.waveCleared`/`levelCleared` record). Clearing the
   * final level triggers the boss, which ends the run without simulating the
   * encounter (parent AC4 fidelity boundary).
   */
  const onCampaignEnemyDestroyed = (tick: number): void => {
    const manager = campaignManager;
    if (!manager) return;
    const event: WaveEvent = manager.onEnemyDestroyed();
    switch (event) {
      case 'continue':
        return;
      case 'waveCleared':
        pushEvent(tick, 'wave_cleared', {
          level: manager.level,
          waveNumber: manager.waveNumber,
        });
        spawnCampaignWave(tick);
        return;
      case 'levelCleared':
        pushEvent(tick, 'level_cleared', { level: manager.level });
        spawnCampaignWave(tick);
        return;
      case 'bossTriggered':
        pushEvent(tick, 'boss_triggered', {});
        campaignFinished = true;
        return;
      case 'gameComplete':
        campaignFinished = true;
        return;
    }
  };

  for (let i = 0; i < spawns.minerals; i += 1) spawnMineral();
  for (let i = 0; i < spawns.powerUps; i += 1) spawnPowerUp();
  if (campaignEnabled) {
    // Full-campaign mode: the shared manager starts at Level 1 Wave 1 and its
    // first wave spawns immediately; later waves spawn from its transitions.
    campaignManager?.beginGame();
    spawnCampaignWave(0);
    for (let i = 0; i < spawns.asteroids; i += 1) spawnAsteroid();
  } else if (perLevelEnabled) {
    // Per-level campaign mode: wave 1 spawns at the level start; the
    // remaining waves spawn as each wave is cleared (wave gating in the loop).
    if (wavePlan.length > 0) {
      spawnWave(0);
      pushEvent(0, 'wave_start', {
        waveNumber: 1,
        level: campaignLevel,
        waveCount: wavePlan.length,
      });
    }
    for (let i = 0; i < spawns.asteroids; i += 1) spawnAsteroid();
  } else {
    for (let i = 0; i < targetHostiles; i += 1) {
      spawnHostile(hostileReservoir[i], i, -1);
    }
  }

  /**
   * Destroys one hostile through the single kill seam: the destruction event,
   * the real per-kill drop rolls and the shared campaign accounting run
   * exactly once per kill, whichever damage source (bullet or AOE) landed the
   * lethal blow (AH-0MW5DVAME0062GQO).
   */
  const destroyHostile = (hostile: Hostile, tick: number): void => {
    // A dead target's resisted-credit rows are dropped, so a long fight never
    // accumulates dead targets and a recycled hull starts a fresh pair
    // (mirrors the game's `forgetMatchupTarget`).
    if (matchupLedger !== null) {
      forgetTarget(matchupLedger, String(hostile.id));
    }
    hostile.alive = false;
    pushEvent(
      tick,
      hostile.isAsteroid ? 'asteroid_destroyed' : 'enemy_killed',
      {
        x: hostile.x,
        y: hostile.y,
        archetype: hostile.archetype,
      },
    );
    const supplyLevel = campaignEnabled ? campaignManager!.level : resolvedLevel;
    // Elite (anomaly) death behaviour (AH-0MWU667OG00287SY): the shared
    // dispatcher decides *how many* and *where*; these seams only perform the
    // shipped spawn. Splitter children are ordinary counted spawns, so they
    // are registered with the shared manager **before** the parent's death is
    // accounted — the alive count never dips to zero and the wave cannot clear
    // early. Volatile shots join the live enemy-bullet list, so the shared
    // collision pass can hit the player with them.
    let eliteOutcome: { children: number; bullets: number } = {
      children: 0,
      bullets: 0,
    };
    if (hostile.eliteBehaviour) {
      const splitHost = {
        spawnSplitChild: (spawn: EliteSplitSpawn): void => {
          spawnHostile(
            {
              x: hostile.x + spawn.offset.x,
              y: hostile.y + spawn.offset.y,
              archetype: hostile.archetype,
              isAsteroid: false,
            },
            nextHostileId(),
            hostile.wave,
            hostile.shotProbability > 0,
          );
          // Full-campaign waves gate on the shared manager's alive count.
          if (campaignEnabled) campaignManager?.registerDynamicSpawn(1);
        },
        spawnVolatileBullet: (shot: EliteBurstShot): void => {
          world.enemyBullets.push({
            x: hostile.x,
            y: hostile.y,
            vx: shot.vx,
            vy: shot.vy,
            lifetime: ELITE_VOLATILE_BURST_LIFETIME,
            elapsed: 0,
          });
        },
      };
      eliteOutcome = applyEliteDeathBehaviour(hostile.eliteBehaviour, splitHost);
    }
    // Campaign modes: the **real per-kill drop rule** (the shared
    // levelScaling module) replaces the seeded power-up reservoir. The
    // level is the wave's current campaign level (identified before the
    // manager advances on this kill), so the supply tightens through the
    // campaign exactly as it does in the game. A kill rolls the per-kill
    // drop chance once; a destroyed asteroid additionally rolls the
    // level-scaled Extra Life chance — at most one generic drop plus one
    // Extra Life per kill.
    if (realSupplyMode) {
      if (hostile.eliteBehaviour) {
        // An elite always pays: the ordinary per-kill roll is bypassed and
        // one drop is guaranteed from the same pool (`resolveEliteReward`).
        world.drops.push({ x: hostile.x, y: hostile.y });
      } else if (simRng() < powerUpDropChance(supplyLevel, DEFAULT_RULES)) {
        world.drops.push({ x: hostile.x, y: hostile.y });
      }
      if (hostile.isAsteroid && simRng() < extraLifeDropChance(supplyLevel, DEFAULT_RULES)) {
        world.drops.push({ x: hostile.x, y: hostile.y });
      }
      // Minerals come from the kill through the **shared** Phaser-free rule
      // (AH-0MWT5CRJ600382MS): the payout decision and its layout are the same
      // ones the game and gyms consume, so the arena's mineral supply is the
      // shipped kill-drop economy rather than a seeded field. The draws use the
      // dedicated `mineralRng` stream, so same seed ⇒ identical drops.
      for (const drop of resolveArenaWreckMinerals(hostile, mineralRng)) {
        world.minerals.push({ ...drop });
      }
    }
    // The reward's evidence event. The arena models the reward **decision**
    // (guaranteed drop + level-scaled bump, the same resolver the game reads)
    // and the ordinary kill-payout minerals (see "Mineral economy" above), but
    // not the elite's *reward* mineral bump: its wreck pays through the same
    // shared kill rule as any other wreck, so the bump is not added a second
    // time (documented in docs/BALANCING.md).
    if (hostile.eliteBehaviour) {
      const reward = resolveEliteReward(supplyLevel, DEFAULT_RULES);
      pushEvent(tick, 'elite_killed', {
        x: hostile.x,
        y: hostile.y,
        archetype: hostile.archetype,
        behaviour: hostile.eliteBehaviour,
        children: eliteOutcome.children,
        bullets: eliteOutcome.bullets,
        guaranteedDrop: reward.guaranteedDrop,
        mineralBump: reward.mineralBump,
      });
    }
    // Wave/level progression is driven exclusively by the shared manager
    // (full-campaign mode). Asteroids and lane traffic are non-blocking
    // hazards (shared `isNonBlockingHazard`) and never advance it.
    if (campaignEnabled && !isNonBlockingHazard(hostile.archetype)) {
      onCampaignEnemyDestroyed(tick);
    }
  };

  /**
   * The hex matchup hit-charge seam (AH-0MXHFY230007CTR8): resolves one
   * connected shot's verdict against the fought hex through the shipped pure
   * rule and charges it per offered hit point, exactly like the game's single
   * shared `resolveHitCharge` seam.
   *
   * - `effective` doubles the offered hit points;
   * - `resisted` pays one hit point per **two** connected shots through the
   *   per-target, per-weapon ledger (deterministic, RNG-free);
   * - `neutral` leaves the offered points unchanged.
   *
   * Every **enemy** is charged — one-hit chaff, elites, mini-bosses and
   * force-fielded enemies alike (AH-0MXB0M3JA008X1X2); asteroids and
   * lane-traffic hazards are inert world hazards the game never charges, so
   * they resolve neutral and never touch the ledger.
   */
  const resolveArenaHitCharge = (
    weaponId: string | null | undefined,
    points: number,
    hostile: Hostile,
    baseIds?: readonly string[] | null,
  ): number => {
    const base = Math.max(0, Math.floor(points));
    if (matchupLookup === null || matchupLedger === null) return base;
    if (base === 0) return 0;
    if (hostile.isAsteroid || isNonBlockingHazard(hostile.archetype)) {
      return base;
    }
    const verdict = resolveHexMatchup(weaponId, matchupLookup, baseIds);
    matchupCounts[verdict] += 1;
    if (verdict === 'effective') return base * 2;
    if (verdict === 'resisted') {
      const targetId = String(hostile.id);
      let charged = 0;
      for (let i = 0; i < base; i += 1) {
        charged += creditResistedHit(matchupLedger, targetId, weaponId ?? '');
      }
      return charged;
    }
    return base;
  };

  /**
   * Spends one shot's charged hit points on a hostile **barrier first, hull
   * second**, one hit point per step (mirroring `BaseEnemy.takeDamage`), and
   * runs the single kill seam when the hull reaches zero. A charge of `0`
   * (a resisted shot's unpaired half) leaves the barrier and hull untouched.
   */
  const applyHostileHitPoints = (
    hostile: Hostile,
    points: number,
    tick: number,
  ): void => {
    let remaining = points;
    while (remaining > 0 && hostile.alive && hostile.health > 0) {
      if (hostile.fieldHits > 0) {
        hostile.fieldHits -= 1;
      } else {
        hostile.health -= 1;
      }
      remaining -= 1;
    }
    if (hostile.alive && hostile.health <= 0) destroyHostile(hostile, tick);
  };

  /**
   * Resolves one AOE blast at fire time through the shared `utils/aoe`
   * geometry (AH-0MW5DVAME0062GQO). Mirrors the game's
   * `CombatScene.applyAoEDescriptor`: every live hostile inside the radius
   * takes the resolved damage **barrier first** (the same ordering every
   * player damage source obeys), and a descriptor that clears enemy bullets
   * removes those inside the radius.
   */
  const applyAoeBlast = (
    aoe: AoEDescriptor,
    originX: number,
    originY: number,
    damage: number,
    tick: number,
    weaponId: string,
    baseIds?: readonly string[],
  ): void => {
    if (aoe.damagesEnemies) {
      // Pure shared target selection (`utils/aoe`) keeps the arena and the
      // game identical for the same blast geometry.
      const targets = selectAoETargets(originX, originY, aoe.radius, world.hostiles);
      for (const hostile of targets) {
        if (!hostile.alive || campaignFinished) continue;
        if (matchupLookup === null) {
          if (hostile.fieldHits > 0) {
            // Barrier first (epic AH-0MVJ8W4GE007OMNT AC2).
            hostile.fieldHits -= 1;
            continue;
          }
          hostile.health -= damage;
          if (hostile.health > 0) continue;
          destroyHostile(hostile, tick);
          continue;
        }
        // Fought hex: the AOE's offered points (`Math.max(1, floor(damage))`,
        // the game's `damageEnemyViaAoe` seam) pass through the shared matchup
        // charge and are spent barrier-first, one hit point at a time.
        const charged = resolveArenaHitCharge(
          weaponId,
          Math.max(1, Math.floor(damage)),
          hostile,
          baseIds,
        );
        applyHostileHitPoints(hostile, charged, tick);
      }
    }
    if (aoe.clearsEnemyBullets) {
      world.enemyBullets = world.enemyBullets.filter(
        (bullet) => !isInAoEArea(originX, originY, aoe.radius, bullet),
      );
    }
  };

  /**
   * Opt-in aim-shot measurement (AH-0MWR04UJ5008H5WQ). Off unless the caller
   * asked for it, so the default run neither tracks nor reports a shot and the
   * per-tick path is exactly what it was.
   */
  const measureAimShots = config.measureAimShots === true;
  const aimShots: ArenaAimShot[] = [];
  let nextShotId = 0;
  /**
   * Shots fired with no live body inside the ship's effective reach on its
   * firing line — the producer's "firing at nothing"
   * (AH-0MWPOET5A002IPTP · fire-discipline remediation). Measured whenever
   * {@link ArenaConfig.measureAimShots} is on, so the ungated arm makes the
   * defect a number and the gated arm is provably quiet.
   */
  let shotsAtNothing = 0;
  /** The ship's effective weapon reach (px) for the current tick's volley. */
  let botFireRange = 0;
  /** Whether the opt-in bot fire gate is on (AH-0MWPOET5A002IPTP). */
  const fireGate = config.botFireGate === true;

  /**
   * Opt-in control-input trace (AH-0MWT4BBYO0085CN8). Off unless the caller
   * asked for it, so the default run neither records nor allocates and its
   * telemetry is byte-identical to a pre-change baseline.
   */
  const measureControlInputs = config.measureControlInputs === true;
  const controlInputs: ArenaControlSample[] = [];

  /**
   * Opt-in bot-activity trace (AH-0MX8U1SF10071ZEF). Off unless the caller
   * asked for it, so the default run neither samples nor allocates and its
   * telemetry is byte-identical to a pre-change baseline.
   */
  const measureActivity = config.measureActivity === true;
  const activitySamples: ActivitySample[] = [];

  /**
   * Opt-in engagement-posture trace (AH-0MX8U1TT60084LW7). Off unless the
   * caller asked for it, so the default run neither samples nor allocates and
   * its telemetry is byte-identical to a pre-change baseline.
   */
  const measureEngagement = config.measureEngagement === true;
  const engagementSamples: EngagementSample[] = [];

  /**
   * Attributes one freshly spawned projectile to the body it was aimed at and
   * starts tracking its miss distance. A shot with no live body ahead of the
   * muzzle is left untracked: it has no target it could honestly be measured
   * against (see {@link ArenaAimShot}).
   */
  const tagShot = (bullet: PlayerBullet, weaponId: string, tick: number): void => {
    const speed = Math.hypot(bullet.vx, bullet.vy);
    if (!(speed > 0)) return;
    const ux = bullet.vx / speed;
    const uy = bullet.vy / speed;
    const target = selectAimTarget(bullet, ux, uy, world.hostiles, width, height);
    if (!target) return;
    bullet.shot = {
      shotId: nextShotId,
      weaponId,
      tick,
      originX: bullet.x,
      originY: bullet.y,
      ux,
      uy,
      target,
      minSeparation: Number.POSITIVE_INFINITY,
      missDistance: 0,
    };
    nextShotId += 1;
  };

  /**
   * Samples one live projectile's separation from its aimed target and keeps
   * the perpendicular offset at the closest approach. Wrapped deltas make this
   * torus-aware; the line through the projectile is the line it was fired
   * along (same direction, translated), so the offset is the shot's miss
   * distance for that instant.
   */
  const sampleShot = (bullet: PlayerBullet): void => {
    const shot = bullet.shot;
    if (!shot || !shot.target.alive) return;
    const dx = wrappedAxisDelta(bullet.x, shot.target.x, width);
    const dy = wrappedAxisDelta(bullet.y, shot.target.y, height);
    const separation = Math.hypot(dx, dy);
    if (separation >= shot.minSeparation) return;
    shot.minSeparation = separation;
    shot.missDistance = Math.abs(dx * shot.uy - dy * shot.ux);
  };

  /**
   * Closes one projectile's record: `hit` is the body it connected with, or
   * `null` for a lifetime expiry. Only a hit on the aimed target counts as a
   * hit; hitting a different body is a miss for the body the shot was aimed
   * at, so the metric cannot be inflated by a stray or a splash.
   */
  const resolveShot = (
    bullet: PlayerBullet,
    hit: Hostile | null,
    tick: number,
  ): void => {
    const shot = bullet.shot;
    if (!shot) return;
    bullet.shot = undefined;
    aimShots.push({
      shotId: shot.shotId,
      tick: shot.tick,
      weaponId: shot.weaponId,
      x: shot.originX,
      y: shot.originY,
      aimedTargetId: shot.target.id,
      aimedTargetArchetype: shot.target.archetype,
      hitAimedTarget: hit !== null && hit.id === shot.target.id,
      hitOtherHostile: hit !== null && hit.id !== shot.target.id,
      missDistance: Number.isFinite(shot.minSeparation) ? shot.missDistance : 0,
      flightTicks: tick - shot.tick,
    });
  };

  /**
   * Fires one resolved weapon (AH-0MW5DVAME0062GQO): an AOE weapon resolves
   * its blast at fire time through {@link applyAoeBlast} (no travelling
   * projectile, exactly like the game's shared combat core), every other
   * weapon spawns its resolved pattern through the shared
   * `createBulletsFromHeading` seam.
   */
  const fireWeapon = (
    weapon: ArenaWeaponLoadout,
    tick: number,
    baseIds?: readonly string[],
  ): void => {
    const aoe = weapon.definition.aoe;
    if (aoe) {
      if (aoe.trigger === 'onRandom') {
        // Mortar: one detonation per pattern bullet (`def.offsets.length`, so
        // the `projectileCount` leveling adds detonations), each sampled
        // uniformly over the disc the game uses (speed × lifetime) from the
        // run's existing seeded stream — never the wall clock or Math.random.
        const range =
          (aoe.projectileSpeed ?? 0) * weapon.definition.bulletLifetime;
        const detonations = Math.max(1, weapon.definition.offsets.length);
        for (let i = 0; i < detonations; i += 1) {
          const point = selectRandomPoint(
            world.player.x,
            world.player.y,
            range,
            simRng,
          );
          applyAoeBlast(
            aoe,
            point.x,
            point.y,
            weapon.stats.damage,
            tick,
            weapon.id,
            baseIds,
          );
        }
        return;
      }
      // Nova / Arc: an `'onFire'` effect resolves at the ship. (The Arc's chain
      // hops and along-path bullet clear are not modelled — see the module's
      // fidelity boundary.)
      applyAoeBlast(
        aoe,
        world.player.x,
        world.player.y,
        weapon.stats.damage,
        tick,
        weapon.id,
        baseIds,
      );
      return;
    }
    const headingDeg = (world.player.facing * 180) / Math.PI;
    for (const shot of createBulletsFromHeading(
      weapon.definition,
      headingDeg,
      world.player.x,
      world.player.y,
    )) {
      const headingRad = (shot.angleDeg * Math.PI) / 180;
      const bullet: PlayerBullet = {
        x: shot.x,
        y: shot.y,
        vx: Math.cos(headingRad) * PLAYER_BULLET_SPEED,
        vy: Math.sin(headingRad) * PLAYER_BULLET_SPEED,
        lifetime: weapon.definition.bulletLifetime,
        elapsed: 0,
        radius:
          PLAYER_BULLET_RADIUS * (weapon.definition.levelBulletSize ?? 1),
        damage: weapon.stats.damage,
        weaponId: weapon.id,
        ...(baseIds ? { baseIds } : {}),
      };
      if (measureAimShots) {
        // "Firing at nothing" (AH-0MWPOET5A002IPTP): a projectile spawned with
        // no live body inside the ship's reach on its line. Uses the one shared
        // fire-line predicate the scene gate applies, so the measurement and
        // the gate can never disagree about what a target is.
        const noTarget = !hasFireLine({
          origin: { x: bullet.x, y: bullet.y },
          heading: headingRad,
          weaponRange: botFireRange,
          targets: world.hostiles,
          world: { width, height },
        });
        if (noTarget) shotsAtNothing += 1;
      }
      world.playerBullets.push(bullet);
      if (measureAimShots) tagShot(bullet, weapon.id, tick);
    }
  };

  /**
   * Per-weapon fire cooldowns in ticks. Each weapon keeps its own countdown
   * derived from its resolved `fireRateMs` at the owned level, so a levelled
   * weapon fires on its own cadence instead of sharing one global counter.
   */
  const weaponCooldowns = new Map<WeaponId, number>();
  /**
   * Ticks until the live evolution (if any) fires again. The arena's
   * tick-based cadence replaces the game's Euclidean scheduling, so the fused
   * definition's nominal rate drives it exactly as a catalogue weapon's does.
   */
  let evolutionCooldown = 0;
  /** Memoises the shared `(id, level)` resolution for the length of the run. */
  const weaponCache = new Map<string, ResolvedWeapon>();

  let simulated = 0;
  let won = false;
  let enemyBodyContacts = 0;
  /** Rising-edge contacts a timely escape could have prevented. */
  let avoidableEnemyBodyContacts = 0;
  // Reused per-body motion state for the shared class stepper, so a steady-state
  // tick allocates nothing (AH-0MWOKL79Z0051ZXO).
  const motionScratch = { x: 0, y: 0, vx: 0, vy: 0 };
  /**
   * Ticks of look-ahead for the avoidable-contact escape fan, and the ship's
   * escape speed (its resolved live max speed — the fastest a reaction could
   * carry the hull out of the way).
   */
  const avoidableLookbackTicks = Math.max(
    1,
    Math.round(AVOIDABLE_CONTACT_LOOKBACK_SECONDS / dt),
  );
  const avoidableEscapeSpeed = positiveOr(shipAsteroids.maxSpeed, 0);
  const hostileSpawned = targetHostiles;
  let currentWave = 0;
  let allWavesCleared = false;

  for (let tick = 0; tick < config.ticks; tick += 1) {
    simulated = tick + 1;

    // Per-level campaign wave gate: the level plays its waves in order — the
    // next wave spawns the moment the current wave's members are all dead,
    // and clearing the final wave marks the level cleared. Wave-accounted
    // hostiles carry their wave index; the asteroid shadow-hazard (wave −1)
    // and the seeded reservoir never gate progression.
    if (perLevelEnabled && wavePlan.length > 0 && !allWavesCleared) {
      const waveLive = world.hostiles.some(
        (hostile) => hostile.alive && hostile.wave === currentWave,
      );
      if (!waveLive) {
        pushEvent(tick, 'wave_cleared', {
          waveNumber: currentWave + 1,
          level: campaignLevel,
        });
        if (currentWave >= wavePlan.length - 1) {
          allWavesCleared = true;
          pushEvent(tick, 'level_cleared', { level: campaignLevel });
        } else {
          currentWave += 1;
          spawnWave(currentWave);
          pushEvent(tick, 'wave_start', {
            waveNumber: currentWave + 1,
            level: campaignLevel,
            waveCount: wavePlan.length,
          });
        }
      }
    }

    // 1. Decide + resolve input (the bot loop).
    // The ship's effective reach for this tick (AH-0MWPOET5A002IPTP): resolved
    // from the same shared loadout the fire step uses, so the range-aware aim
    // solve and the fire gate agree. Only the opt-in arms compute it, so the
    // default per-tick path is untouched.
    if (fireGate || measureAimShots || measureEngagement) {
      botFireRange = 0;
      for (const weapon of resolveWeaponLoadout(
        holdChoice.getWeaponLevels(),
        weaponCache,
      )) {
        botFireRange = Math.max(
          botFireRange,
          weaponReach(weapon.definition),
        );
      }
    }
    const snapshot = snapshotOf(
      world,
      world.hostiles,
      config.seed,
      movingHostiles !== null,
      // Same live ship physics the arena flies (AH-0MWR04ZDU0005O8J · AC2).
      {
        rotation: {
          rotationSpeed: shipAsteroids.rotationSpeed ?? 0,
          rotationAcceleration: shipAsteroids.rotationAcceleration ?? 0,
          rotationDeceleration: shipAsteroids.rotationDeceleration ?? 0,
        },
        shotSpeed: PLAYER_BULLET_SPEED,
        ...(fireGate ? { weaponRange: botFireRange } : {}),
      },
      // The live control context also supplies the reverse-thruster flag
      // (AH-0MWT4BBYO0085CN8 · RAC3).
      config.liveControlContext === true &&
        shipAsteroids.reverseEnabled === true,
      // The run-lifecycle wave state (AH-0MX8U1UHA008Y0OQ): a scenario seam
      // only, so an omitted `config.wave` keeps the historic `wave: null`
      // snapshot byte-identical.
      config.wave ??
        (config.campaignWaveClock === true &&
        campaignEnabled &&
        !campaignFinished
          ? {
              active: true,
              timeRemaining: Math.max(
                0,
                WAVE_TIME_LIMIT_SECONDS - (tick - campaignWaveStartedTick) * dt,
              ),
              timeLimit: WAVE_TIME_LIMIT_SECONDS,
            }
          : null),
    );
    const intent = policy.decide(snapshot, dt);
    if (measureActivity) {
      // Observation only: the sample is taken from the tick's own decision and
      // snapshot, before the governor or the simulation consume them, so the
      // trace can never move a position, a draw or a record.
      activitySamples.push({
        committedGoalId: readCommittedGoalId(policy),
        thrust: drivesIntent(intent),
        holdStation: holdsStationIntent(intent),
        idleIntent: isIdleSteeringIntent(intent),
        actionableTargetReachable: isActionableTargetReachable({
          enemies: snapshot.enemies.length,
          minerals: snapshot.minerals.length,
          powerUps: snapshot.drops.length,
        }),
      });
    }
    const liveContext = config.liveControlContext === true;
    const input = governor.update(intent, dt, {
      scheme: 'asteroids',
      facing: world.player.facing,
      // The live control context (AH-0MWT4BBYO0085CN8 · RAC3) supplies the
      // same ship inputs the game and gyms do. The historic reduced context
      // (facing only) is the default so every recorded arena baseline is
      // untouched.
      ...(liveContext
        ? {
            angularVelocity: world.player.angularVelocity,
            rotationSpeed: shipAsteroids.rotationSpeed ?? 0,
            rotationAcceleration: shipAsteroids.rotationAcceleration ?? 0,
            rotationDeceleration: shipAsteroids.rotationDeceleration,
            reverseEnabled: shipAsteroids.reverseEnabled === true,
            position: { x: world.player.x, y: world.player.y },
            world: { width, height },
          }
        : {}),
    }) as AsteroidsInput;
    const moved = asteroidModel.tick(
      world.player as unknown as RotatingMovementState,
      input,
      dt,
      width,
      height,
      shipAsteroids as BaseMovementConfig,
    ) as unknown as RotatingMovementState;
    if (measureControlInputs) {
      // Recorded after the tick's motion so the trace carries the hull's path
      // (AH-0MWW2PFU8001J0PM · RAC5): the hold-station harness folds these
      // positions into the distance travelled.
      controlInputs.push({
        tick,
        turn: input.turnLeft ? -1 : input.turnRight ? 1 : 0,
        thrust: input.forward === true,
        reverse: input.reverse === true,
        x: moved.x,
        y: moved.y,
      });
    }
    world.player = {
      x: moved.x,
      y: moved.y,
      vx: moved.vx,
      vy: moved.vy,
      facing: moved.facing,
      angularVelocity: moved.angularVelocity ?? 0,
    };
    if (world.invulnerableTicks > 0) world.invulnerableTicks -= 1;

    // 1b. Hostile motion and enemy-body contacts (opt-in, AH-0MWM0C40V002ISCA;
    // reconciled with the class models by AH-0MWOKL79Z0051ZXO).
    // With the mode off this whole block is skipped, so positions, hits and the
    // contact count of the default path are untouched (AC3). With it on, every
    // enabled body advances through the **shared** class stepper the bot's
    // predictor walks, and then the hull overlap is measured on the game's
    // contact-damage radius rule. Contacts are counted on the **rising edge**
    // only — a sustained overlap is one contact — and are never applied as
    // damage, so the mode measures dodging rather than changing survivability.
    if (movingHostiles) {
      for (const hostile of world.hostiles) {
        if (!hostile.alive || !hostile.motion) continue;
        motionScratch.x = hostile.x;
        motionScratch.y = hostile.y;
        motionScratch.vx = hostile.motion.vx;
        motionScratch.vy = hostile.motion.vy;
        advanceHazardMotion(
          hostile.motion.movementClass,
          motionScratch,
          world.player.x,
          world.player.y,
          dt,
          { width, height },
        );
        hostile.motion.vx = motionScratch.vx;
        hostile.motion.vy = motionScratch.vy;
        hostile.x = wrapAxis(motionScratch.x, width);
        hostile.y = wrapAxis(motionScratch.y, height);
      }
      for (const hostile of world.hostiles) {
        if (!hostile.alive) continue;
        const contactRadius = PLAYER_HIT_RADIUS + hostile.radius;
        // Classify avoidability from the geometry *now*: an escape that exists
        // within the lookback window makes a contact in that window avoidable.
        if (
          escapeClearsContact(
            world.player,
            avoidableEscapeSpeed,
            hostile,
            hostile.motion?.vx ?? 0,
            hostile.motion?.vy ?? 0,
            contactRadius,
            width,
            height,
          )
        ) {
          hostile.avoidableUntil = tick + avoidableLookbackTicks;
        }
        const overlapping = distance(hostile, world.player) <= contactRadius;
        if (!overlapping) {
          hostile.touching = false;
          continue;
        }
        if (hostile.touching) continue;
        hostile.touching = true;
        enemyBodyContacts += 1;
        const avoidable = hostile.avoidableUntil >= tick;
        if (avoidable) avoidableEnemyBodyContacts += 1;
        pushEvent(tick, 'enemy_body_contact', {
          x: hostile.x,
          y: hostile.y,
          archetype: hostile.archetype,
          movementClass: hostile.motion?.movementClass ?? null,
          avoidable,
        });
      }
    }

    // 1c. Engagement-posture sample (AH-0MX8U1TT60084LW7). Observation only:
    // it reads the tick's committed goal, its intent and the ship's **resolved**
    // facing (the same heading the auto-fire below uses), and the shared
    // fire-line predicate decides whether that line meets a live enemy inside
    // the ship's reach. Nothing here is handed back to the brain, so the run is
    // byte-identical with the option on and off.
    if (measureEngagement) {
      const facing = world.player.facing;
      const firingLineOnEnemy = hasFireLine({
        origin: { x: world.player.x, y: world.player.y },
        heading: facing,
        weaponRange: botFireRange,
        targets: world.hostiles,
        world: { width, height },
      });
      // The fair "it could shoot right now" denominator
      // (AH-0MX8QSRT8000GPL8): at least one live enemy inside the effective
      // weapon reach on the torus. Asteroids are obstacles, not combat targets.
      const enemyInReach = world.hostiles.some((hostile) => {
        if (!hostile.alive || hostile.isAsteroid) return false;
        const dx = wrappedAxisDelta(world.player.x, hostile.x, width);
        const dy = wrappedAxisDelta(world.player.y, hostile.y, height);
        const reach =
          botFireRange > 0
            ? botFireRange + (hostile.radius ?? 0)
            : Number.POSITIVE_INFINITY;
        return Math.hypot(dx, dy) <= reach;
      });
      engagementSamples.push({
        committedGoalId: readCommittedGoalId(policy),
        aim: intent.aim === true,
        enemyReachable: world.hostiles.some(
          (hostile) => hostile.alive && !hostile.isAsteroid,
        ),
        firingLineOnEnemy,
        enemyInReach,
        holdStation: holdsStationIntent(intent),
      });
    }

    // 2. Auto-fire every owned weapon along the facing (AH-0MW5DV9I6001D4HN,
    // AH-0MW5DVAME0062GQO). The loadout comes from the run's ownership context
    // — the always-active cannon at level 0 plus every permanent grant the
    // hold-full choice flow recorded, each at its level-resolved upgrade index
    // — and fires through the same shared resolvers the game's `Player` uses
    // (`resolveWeaponAtLevel` / `resolveWeaponDefinition` /
    // `createBulletsFromHeading` / `utils/aoe`). Cadence, pattern offsets /
    // side offsets, lifetime, bullet size, damage and AOE radius therefore all
    // come from the shared weapon data (gym↔game parity,
    // AH-0MUGZDTFX004RBD1); no arena-local weapon constant or resolver exists.
    //
    // Cadence divergence: the game's beat clock is replaced by an integer tick
    // interval derived from the resolved `fireRateMs` (see `fireRateTicks`).
    const loadout = resolveWeaponLoadout(
      holdChoice.getWeaponLevels(),
      weaponCache,
    );
    // The same one resolver the game's `Player` reads: a live fusion fires the
    // evolved weapon instead of its two halves — no second pairing answer is
    // derived here (epic AC1).
    const evolution = resolveArenaEvolution(loadout);
    const fusedBases = new Set<WeaponId>(evolution?.baseIds ?? []);
    // Fire gate (AH-0MWPOET5A002IPTP): hold the trigger unless the ship has a
    // target inside its reach on its firing line. Cooldowns do not advance
    // while the trigger is held, mirroring the scene's suppressed auto-fire
    // (a held shot resumes the instant the nose finds a target).
    const mayFire =
      !fireGate ||
      hasFireLine({
        origin: { x: world.player.x, y: world.player.y },
        heading: world.player.facing,
        weaponRange: botFireRange,
        targets: world.hostiles,
        world: { width, height },
      });
    for (const weapon of loadout) {
      if (fusedBases.has(weapon.id)) continue;
      if (!mayFire) continue;
      const cooldown = weaponCooldowns.get(weapon.id) ?? 0;
      if (cooldown > 0) {
        weaponCooldowns.set(weapon.id, cooldown - 1);
        continue;
      }
      weaponCooldowns.set(
        weapon.id,
        fireRateTicks(weapon.definition.fireRateMs, dt),
      );
      fireWeapon(weapon, tick);
      if (campaignFinished) break;
    }
    if (campaignFinished) break;
    if (evolution && mayFire) {
      if (evolutionCooldown > 0) {
        evolutionCooldown -= 1;
      } else {
        evolutionCooldown = fireRateTicks(evolution.definition.fireRateMs, dt);
        fireWeapon(
          {
            id: evolution.definition.id,
            ownedLevel: evolution.level + 1,
            level: evolution.level,
            definition: evolution.definition,
            stats: evolution.stats,
          },
          tick,
          evolution.baseIds,
        );
      }
    }
    if (campaignFinished) break;

    // 3. Hostile fire (config-driven cadence, speed and shot probability).
    for (const hostile of world.hostiles) {
      if (!hostile.alive || hostile.isAsteroid) continue;
      hostile.fireCooldown -= 1;
      if (hostile.fireCooldown > 0) continue;
      hostile.fireCooldown = hostile.fireTicks;
      // Per-archetype shot probability (config `shotProbability`): the draw
      // uses the run's seeded stream, so it is reproducible per seed+config.
      if (!(simRng() < hostile.shotProbability)) continue;
      // Seam-aware hostile aim (AH-0MVT2W5EL004OXNN): fire along the shortest
      // wrapped route, so a hostile near one edge shoots a player near the
      // opposite edge across the seam, matching the wrap-aware enemies in the
      // game. Shared torus maths — no duplicate implementation here.
      const aim = hostileAimVelocity(
        hostile,
        world.player,
        hostile.bulletSpeed,
        width,
        height,
      );
      world.enemyBullets.push({
        x: hostile.x,
        y: hostile.y,
        vx: aim.vx,
        vy: aim.vy,
        lifetime: ENEMY_BULLET_LIFETIME,
        elapsed: 0,
      });
    }

    // 4. Advance projectiles: integrate, wrap at all four edges and expire by
    // lifetime — the game's bullet model (AH-0MU960UTE001PTV0), not the old
    // off-field cull (AH-0MVT2W5EL004OXNN).
    for (const bullet of world.playerBullets) {
      advanceBulletPosition(bullet, bullet.vx, bullet.vy, dt, width, height);
      bullet.elapsed += dt;
      if (measureAimShots) sampleShot(bullet);
    }
    for (const bullet of world.enemyBullets) {
      advanceBulletPosition(bullet, bullet.vx, bullet.vy, dt, width, height);
      bullet.elapsed += dt;
    }
    // Opt-in aim-shot measurement: a projectile that runs out its lifetime
    // missed whatever it was aimed at (no new telemetry record is emitted —
    // the shot table rides on the typed run result).
    if (measureAimShots) {
      for (const bullet of world.playerBullets) {
        if (bullet.elapsed >= bullet.lifetime) resolveShot(bullet, null, tick);
      }
    }
    world.playerBullets = world.playerBullets.filter(
      (bullet) => bullet.elapsed < bullet.lifetime,
    );
    world.enemyBullets = world.enemyBullets.filter(
      (bullet) => bullet.elapsed < bullet.lifetime,
    );

    // 5. Player bullets vs hostiles (per-archetype radius and health).
    for (const bullet of world.playerBullets) {
      if (campaignFinished) break;
      for (const hostile of world.hostiles) {
        if (!hostile.alive) continue;
        if (distance(bullet, hostile) > hostile.radius + bullet.radius) continue;
        bullet.x = Number.NaN; // retired below (one bullet never passes through)
        if (measureAimShots) resolveShot(bullet, hostile, tick);
        if (matchupLookup === null) {
          if (hostile.fieldHits > 0) {
            // Barrier first (epic AH-0MVJ8W4GE007OMNT AC2): the force field
            // absorbs the hit, the hull is untouched, and the bullet is still
            // consumed — one hit per bullet, mirroring the entity seam.
            hostile.fieldHits -= 1;
            break;
          }
          hostile.health -= bullet.damage;
          if (hostile.health > 0) break; // wounded, but alive
          destroyHostile(hostile, tick);
          break;
        }
        // Fought hex (AH-0MXHFY230007CTR8): the shot's charged hit points
        // (effective ×2, resisted one per two connected shots, neutral the
        // offered points) are spent barrier-first, one hit point at a time.
        // A resisted shot's unpaired half charges nothing and leaves both the
        // barrier and the hull untouched, exactly like the game's seam.
        const charged = resolveArenaHitCharge(
          bullet.weaponId,
          bullet.damage,
          hostile,
          bullet.baseIds,
        );
        applyHostileHitPoints(hostile, charged, tick);
        break;
      }
    }
    world.playerBullets = world.playerBullets.filter(
      (bullet) => Number.isFinite(bullet.x),
    );
    // The final level's wipe triggered the boss: the run is over (AC4).
    if (campaignFinished) break;

    // 6. Enemy bullets vs player (avoidable hits).
    const playerPoint: Vec = { x: world.player.x, y: world.player.y };
    for (const bullet of world.enemyBullets) {
      if (distance(bullet, playerPoint) > PLAYER_HIT_RADIUS) continue;
      bullet.x = Number.NaN;
      if (world.invulnerableTicks > 0) {
        pushEvent(tick, 'player_hit_absorbed', { x: world.player.x, y: world.player.y });
      } else {
        world.lives -= 1;
        world.invulnerableTicks = INVULNERABLE_TICKS;
        pushEvent(tick, 'player_hit', { x: world.player.x, y: world.player.y });
      }
    }
    world.enemyBullets = world.enemyBullets.filter(
      (bullet) => Number.isFinite(bullet.x),
    );

    // 7. Collectables.
    world.minerals = world.minerals.filter((mineral) => {
      if (distance(mineral, playerPoint) > COLLECT_RADIUS) return true;
      // Shared hold model: collect into the hold, and run the shared
      // hold-full choice flow the moment it fills (AH-0MVD1RIH2008YCNV).
      // A mineral's *worth* is credited (10 for a red deposit), exactly as
      // `GameState.addMinerals(mineral.value)` does in the game.
      world.hold.collect(mineral.value);
      mineralsCollected += mineral.value;
      pushEvent(tick, 'mineral_collected', {
        x: mineral.x,
        y: mineral.y,
        total: world.hold.store,
        // Omitted for an ordinary dot so the pre-change record shape (and any
        // baseline over it) is unchanged; present only for a deposit's worth.
        ...(mineral.value !== 1 ? { value: mineral.value } : {}),
      });
      if (world.hold.isFull) resolveHoldFull(tick);
      return false;
    });
    // Enemy absorption mirrors the game's `collectMinerals`: the player picks
    // up first (the filter above), then the **first** live non-asteroid
    // hostile overlapping a surviving mineral swallows it, crediting the
    // mineral's worth to its `mineralCollected` counter so the wreck's later
    // `2 × round(collected + bonus)` re-drop pays it again
    // (AH-0MWT5CSF8003CFQF). Gated to real-supply mode: the seeded skirmish's
    // fixed field has no kill drops to re-pay the count, so absorbing there
    // would only delete minerals and change its pinned supply (a documented
    // fidelity boundary). Pure — no RNG draw, so determinism is preserved.
    if (realSupplyMode) {
      const pass = absorbOverlappingMinerals(world.minerals, world.hostiles);
      world.minerals = pass.kept;
      for (const { mineral, total } of pass.absorbed) {
        pushEvent(tick, 'mineral_absorbed', {
          x: mineral.x,
          y: mineral.y,
          // The hostile's running count after this absorption, mirroring
          // `mineral_collected`'s `total`.
          total,
          // Omitted for an ordinary dot, exactly like `mineral_collected`, so
          // the common payload shape carries no new field.
          ...(mineral.value !== 1 ? { value: mineral.value } : {}),
        });
      }
    }
    world.drops = world.drops.filter((drop, index) => {
      if (distance(drop, playerPoint) > COLLECT_RADIUS) return true;
      pushEvent(tick, 'pickup', {
        x: drop.x,
        y: drop.y,
        type: index % 2 === 0 ? 'spread' : 'shield',
      });
      return false;
    });

    // 8. Replenish reservoirs so a long run stays populated. In the campaign
    // modes the seeded power-up reservoir never refills (supply comes from
    // kills through the real drop rule); the asteroid shadow-hazard refills
    // on the same cadence as the skirmish.
    if (tick > 0 && tick % COLLECTABLE_RESPAWN_TICKS === 0) {
      // The seeded mineral field and its top-up are **skirmish-only**: in
      // real-supply mode every mineral came from a kill and the field is never
      // replenished (AH-0MWT5CRJ600382MS).
      if (!realSupplyMode && world.minerals.length < spawns.minerals) spawnMineral();
      if (!realSupplyMode && world.drops.length < spawns.powerUps) spawnPowerUp();
    }
    if (tick > 0 && tick % HOSTILE_RESPAWN_TICKS === 0) {
      if (realSupplyMode) {
        const liveAsteroids = world.hostiles.filter(
          (hostile) => hostile.alive && hostile.isAsteroid,
        ).length;
        if (liveAsteroids < spawns.asteroids) spawnAsteroid();
      } else {
        const live = world.hostiles.filter((hostile) => hostile.alive).length;
        const nextIndex =
          hostileSpawned + Math.max(0, Math.floor(tick / HOSTILE_RESPAWN_TICKS) - 1);
        if (live < spawns.enemies && nextIndex < hostileReservoir.length) {
          spawnHostile(hostileReservoir[nextIndex], nextIndex, -1);
        }
      }
    }

    // 9. Sample the tick.
    if (tick % sampleEvery === 0) {
      const inputRecord: ArenaInput = {
        scheme: 'asteroids',
        forward: input.forward === true,
        turnLeft: input.turnLeft === true,
        turnRight: input.turnRight === true,
      };
      records.push({
        kind: 'tick',
        schemaVersion: EVAL_TELEMETRY_SCHEMA_VERSION,
        tick,
        state: stateOf(world),
        input: inputRecord,
      });
    }

    // 10. Death ends the run early.
    if (world.lives <= 0) {
      pushEvent(tick, 'player_death', {});
      break;
    }
  }

  const aliveHostiles = world.hostiles.filter((hostile) => hostile.alive).length;
  // In full-campaign mode the regular campaign is won when the shared manager
  // has cleared the final wave (the boss trigger ends the run, AC4); lingering
  // asteroids are a non-blocking hazard and do not negate the win. The other
  // modes keep the original "every hostile cleared" meaning.
  won = campaignEnabled
    ? campaignFinished && world.lives > 0
    : world.lives > 0 && aliveHostiles === 0;

  const eventCounts: Record<string, number> = {};
  for (const record of records) {
    if (record.kind === 'event') {
      eventCounts[record.event] = (eventCounts[record.event] ?? 0) + 1;
    }
  }
  const score = Math.round(
    mineralsCollected * 4 +
      (eventCounts.pickup ?? 0) * 3 +
      (eventCounts.enemy_killed ?? 0) * 2 +
      (eventCounts.asteroid_destroyed ?? 0) * 1 +
      simulated * 0.01 -
      (eventCounts.player_hit ?? 0) * 100,
  );

  records.push({
    kind: 'event',
    schemaVersion: EVAL_TELEMETRY_SCHEMA_VERSION,
    tick: Math.max(0, simulated - 1),
    event: 'run_end',
    payload: { won, score },
  });

  return {
    seed: config.seed >>> 0,
    records,
    won,
    ticksSimulated: simulated,
    enemyBodyContacts,
    avoidableEnemyBodyContacts,
    // Present only under the opt-in, so the default result shape (and every
    // existing deep-equal baseline) is unchanged.
    ...(measureAimShots ? { aimShots } : {}),
    ...(measureAimShots ? { shotsAtNothing } : {}),
    ...(measureControlInputs ? { controlInputs } : {}),
    ...(measureActivity ? { activitySamples } : {}),
    ...(measureEngagement ? { engagementSamples } : {}),
    ...(matchupLookup !== null ? { matchups: { ...matchupCounts } } : {}),
  };
}
