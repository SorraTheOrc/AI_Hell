/**
 * Config-aware enemy factory.
 *
 * Maps an `EnemyConfig` to an entity constructor so the single
 * `GymFodderEnemies` scene can spawn any archetype without branching on type.
 * Kept thin — only a seam for tests and the gym scene; not a full ECS.
 */

import Phaser from 'phaser';

import { Asteroid } from './Asteroid';
import { Capturer } from './Capturer';
import { Centipede } from './Centipede';
import { Ghost, personalityFromKey } from './Ghost';
import { Grunt } from './Grunt';
import { Harvester } from './Harvester';
import { LaneTraffic } from './LaneTraffic';
import { Looper } from './Looper';
import { Diver } from './Diver';
import { OrbitalStrike } from './OrbitalStrike';
import { PhaserEntity } from './Phaser';
import { Raider } from './Raider';
import { Scout } from './Scout';
import { SineWaver } from './SineWaver';
import { Swooper } from './Swooper';
import { Swarm } from './Swarm';
import { Tank } from './Tank';
import type {
  FormationOffset,
  FormationReanchorRequest,
} from '../utils/formations';
import { eliteBonusHealth } from '../scenes/core/eliteMechanics';
import type { EliteBehaviour } from '../core/eliteVocabulary';
import type { Mineral } from './Mineral';
import type { EnemyConfig } from '../core/enemyConfig';
import { SWARM_CLUSTER_COUNT } from './Swarm';
import { BULLET_CONSTANT_ID } from '../scenes/core/bulletMovement';
import { SWARM_CLUSTER_ROW_STRIDE } from '../utils/formations';
import type { MovementPathRun } from '../scenes/core/movementPaths';

/**
 * Optional per-entity seam: plays the entity-specific destruction sound
 * (mirrors the combat gym base). When present, scenes prefer it over the
 * shared `playDestructionSound()` so the entity's destruction sound plays
 * exactly once.
 */
interface DestructionAudioSeam {
  playDestructionAudio?(
    context?: import('../audio/enemyDestructionAudio').EnemyDestructionAudioContext,
  ): void;
}

/**
 * Optional per-entity seam: a formation entity (currently the Diver) returns
 * a re-anchor request when its attack finishes, and the owning scene re-bases
 * the whole unit so the entity's slot coincides with its attack-end position
 * (GDD §4.1 — E2). Other entities omit it and the scenes use optional
 * chaining.
 */
interface FormationReanchorSeam {
  consumeFormationReanchor?(): FormationReanchorRequest | null;
}

/**
 * Optional roaming-seek seam (Harvester, GDD §4.1 — E7). When present, the
 * scene pushes its live mineral field to the entity each frame so a roaming
 * enemy can steer toward the nearest mineral; the entity advances its own
 * motion through the optional `updatePosition` seam.
 */
interface SeekSeam {
  setSeekTargets?(minerals: readonly Mineral[]): void;
  updatePosition?(dt: number): void;
}

/**
 * Optional shared movement-path seam (AH-0MXCE29Y80029ADH). Every `BaseEnemy`
 * exposes it — the run is seeded once at construction from the entity's
 * seeded rng, and is `undefined` when the entity carries no path. Scenes add
 * `advanceMovementPath(entity.movementPathRun, dt)` on top of the formation
 * base they already derive.
 */
interface MovementPathSeam {
  readonly movementPathRun?: MovementPathRun;
}

export type EnemyEntity = (Scout | Diver | Tank | PhaserEntity | Swarm | Asteroid | Harvester | Capturer | Ghost | Centipede | Grunt | Raider | OrbitalStrike | LaneTraffic | Looper) &
  DestructionAudioSeam &
  FormationReanchorSeam &
  SeekSeam &
  MovementPathSeam & {
    /** Tractor-beam seam (Galaga capturer, AH-0MV01EFII008298D). */
    getCaptureBeam?(): import('../scenes/core/captureBeam').CaptureBeamState | null;
    notifyPlayerCaptured?(): void;
  };

/**
 * The elite elevation a spawn carries (AH-0MWU665XK000ZT4S). Present only for
 * the wave's elite, so ordinary spawns of an elite-capable archetype stay
 * neutral. The spawn seam resolves it from the plan's `elite` flag plus the
 * authored archetype config.
 */
export interface EliteSpawnModifiers {
  /** The elite's one bounded behaviour. */
  readonly behaviour: EliteBehaviour;
  /** Authored bonus hit points on top of the archetype's `health` (1–3). */
  readonly bonusHp?: number;
}

/**
 * Build one entity of the right type from the config key / formationKind.
 *
 * @param rng — optional seeded random source threaded into every archetype
 *   (AH-0MUY08V6W001SJJN). `PlayScene` passes its per-run seeded RNG so
 *   enemy behaviour (cluster drift, wiggle phase, fire rolls, asteroid
 *   headings) is reproducible; callers that omit it keep the entity's
 *   `Math.random` default (interactive gyms, tests that do not assert
 *   determinism).
 * @param forceFieldHits — optional resolved enemy force-field hits
 *   (epic AH-0MVJ8W4GE007OMNT AC2; AH-0MVM8GUZG008AWSU). The spawn path
 *   resolves the count once — game: `eliteForceFieldHits(behaviour,
 *   waveManager.level, cfg)`; gym editor: a direct slider value — and threads
 *   it here; the factory never evaluates the level curve itself
 *   (`undefined`/`0` = unshielded, byte-for-byte today's behaviour).
 * @param elite — optional elite elevation (AH-0MWU665XK000ZT4S). When present
 *   the entity's hit pool gains the authored bonus and the entity carries the
 *   behaviour the shared kill finalisation dispatches. Absent = an ordinary
 *   spawn, byte-for-byte today's behaviour.
 */
export function createEnemyFromConfig(
  scene: Phaser.Scene,
  config: EnemyConfig,
  x: number,
  y: number,
  offset: FormationOffset,
  rng?: () => number,
  forceFieldHits?: number,
  elite?: EliteSpawnModifiers,
): EnemyEntity {
  const entity = buildEnemyEntity(
    scene,
    config,
    x,
    y,
    offset,
    rng,
    forceFieldHits,
    elite,
  );
  if (elite) entity.setEliteBehaviour(elite.behaviour);
  return entity;
}

/** Constructs the archetype entity (the factory's one switch). */
function buildEnemyEntity(
  scene: Phaser.Scene,
  config: EnemyConfig,
  x: number,
  y: number,
  offset: FormationOffset,
  rng?: () => number,
  forceFieldHits?: number,
  elite?: EliteSpawnModifiers,
): EnemyEntity {
  const opts = {
    size: config.size,
    color: config.color,
    bulletColor: config.bulletColor,
    bulletSize: config.bulletSize,
    bulletSpeed: config.bulletSpeed,
    bulletLifetime: config.bulletLifetime,
    fireInterval: config.fireInterval,
    burstCount: config.burstCount,
    shotProbability: config.shotProbability,
    health: elite ? eliteBonusHealth(config.health, elite.bonusHp) : config.health,
    rng,
    forceFieldHits,
    // Seam-awareness (AH-0MV9G3DZ9003P7P8): thread the single data-driven
    // flag through the shared base, so every entity exposes the resolved
    // value via `BaseEnemy.wrapAware` and no scene re-parses the config.
    wrapAware: config.wrapAware,
  };
  // Tractor-beam tuning (Galaga capturer archetype, AH-0MV01EFII008298D).
  const beamOpts = {
    beamDuration: config.beamDuration,
    pullStrength: config.pullStrength,
  };

  switch (config.key) {
    // Frogger lane-traffic hazard (classic-arcade archetype,
    // AH-0MV01EPM40008N8T): a fast, non-firing "vehicle" that crosses the
    // arena in a horizontal lane and wraps at the edges. The lane speed is the
    // config's `driftSpeed`; the GymFodderEnemies spawn uses the default +x
    // direction (the game's spawner supplies the exact `vx` per lane).
    case 'lane-traffic':
      return new LaneTraffic(scene, {
        x,
        y,
        formationOffset: offset,
        ...opts,
        speed: config.driftSpeed,
      });
    // Defender patrol-and-attack raider (AH-0MV01EM7U0033W7L): a fast single
    // actor with a patrol/attack state machine. Patrol speed is the config's
    // `driftSpeed`; the committed attack speed and commit range come from the
    // raider-specific columns. The aimed shot reuses the Scout fire seam.
    case 'orbital-strike':
      return new OrbitalStrike(scene, {
        x,
        y,
        formationOffset: offset,
        ...opts,
      });
    case 'raider':
      return new Raider(scene, {
        x,
        y,
        formationOffset: offset,
        ...opts,
        patrolSpeed: config.driftSpeed,
        attackSpeed: config.attackSpeed,
        commitRange: config.commitRange,
      });
    // Robotron homing horde (AH-0MV01EKTL001NRE6): a fast non-firing grunt
    // that homes on the live player with bounded steering. The homing speed is
    // the config's `driftSpeed` (the archetype's difficulty movement input);
    // the shared `Grunt` entity applies the steering law in the game and gyms.
    case 'grunt':
      return new Grunt(scene, {
        x,
        y,
        formationOffset: offset,
        ...opts,
        speed: config.driftSpeed,
      });
    // Pac-Man personality pursuers (AH-0MV01EH2U008XT3Q): one key per
    // personality, each mapped to the shared `Ghost` steering entity.
    case 'ghost-chase':
    case 'ghost-ambush':
    case 'ghost-flank':
    case 'ghost-wander':
      return new Ghost(scene, {
        x,
        y,
        formationOffset: offset,
        personality: personalityFromKey(config.key),
        ...opts,
      });
    case 'capturer':
      return new Capturer(scene, {
        x,
        y,
        formationOffset: offset,
        ...opts,
        ...beamOpts,
      });
    case 'asteroid':
      return new Asteroid(scene, { x, y, formationOffset: offset, ...opts });
    case 'harvester':
      return new Harvester(scene, { x, y, formationOffset: offset, ...opts });
    case 'diver':
      return new Diver(scene, {
        x,
        y,
        formationOffset: offset,
        ...opts,
        // Fixed dive speed (px/s) — data-driven (AH-0MW0TY1AY003TDFC AC3);
        // absent falls back to the code default at the dive site.
        diveSpeed: config.diveSpeed,
      });
    case 'tank':
      return new Tank(scene, { x, y, formationOffset: offset, ...opts });
    case 'phaser':
      return new PhaserEntity(scene, { x, y, formationOffset: offset, ...opts });
    case 'swarm': {
      const clusterIndex = Math.min(
        SWARM_CLUSTER_COUNT - 1,
        Math.max(0, Math.round(offset.row / SWARM_CLUSTER_ROW_STRIDE)),
      );
      return new Swarm(scene, { x, y, formationOffset: offset, ...opts }, clusterIndex);
    }
    // Net-new Galaxian-style swooper (AH-0MXCE2GCY007CE69): owns the shared
    // `swoop` path as its signature behaviour and its own distinct body.
    case 'swooper':
      return new Swooper(scene, { x, y, formationOffset: offset, ...opts });
    // Net-new R-Type-style sine waver (AH-0MXCE2GWZ005P5T5): owns the shared
    // `weave` path at a pronounced lateral amplitude and its own dart body.
    case 'sine-waver':
      return new SineWaver(scene, { x, y, formationOffset: offset, ...opts });
    // Net-new looping figure-eight flyer (AH-0MXCE2HH9004ZEHJ): owns the
    // shared continuous `loop` path and its own infinity-loop body.
    case 'looper':
      return new Looper(scene, { x, y, formationOffset: offset, ...opts });
    case 'scout':
      return new Scout(scene, { x, y, formationOffset: offset, ...opts });
    // Space Invaders marching block (AH-0MV01EDZS0005R20) reuses the Scout
    // body; its distinct behaviour is the shared `march` movement policy, not
    // a new entity class. Unknown keys fall back to Scout — deterministic
    // behaviour for Save As custom enemies without a dedicated entity class.
    // Neither carries the Scout's default weave + swoop movement path
    // (AH-0MXCE2E58004JS1U): march keeps its bounded stepping descent and a
    // custom fallback keeps the pre-path behaviour (an empty path spec instead
    // of the Scout class default).
    case 'march':
    default: {
      // Custom visuals/bullet tunings are still applied via opts.
      return new Scout(scene, {
        x,
        y,
        formationOffset: offset,
        ...opts,
        // Preserve the pre-variety straight aimed shot for the march block and
        // unknown/custom keys (the Scout archetype itself fires accelerating
        // pellets through SCOUT_BULLET_MOVEMENT).
        bulletMovement: { pattern: BULLET_CONSTANT_ID },
        movementPath: [],
      });
    }
  }
}
