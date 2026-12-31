/**
 * Pluggable enemy-weapon layer (AH-0MXCCKGLV000DE22, parent
 * AH-0MXBYUK0W004CJVD AC1).
 *
 * Enemy weapon behaviour lives here, independently of the enemy entity
 * classes: a weapon id resolves to exactly one {@link EnemyWeaponDefinition}
 * describing cadence, projectile/behaviour construction, telegraph, visual
 * identity, SFX hooks and an opt-in per-frame update/collision policy. The
 * entity classes delegate their firing and projectile construction to this
 * module, and the shared dispatcher (`src/entities/enemyFire.ts`) resolves an
 * archetype's configured `weaponId` here instead of mapping archetypes to
 * `tryFire*` method names.
 *
 * The registered ids are fixed: the five shipped fire behaviours (`aimed`,
 * `spread`, `radial`, `radial-bullets`, `coordinated`), the non-firing weapon
 * (`none`), the shipped mine weapon (`minefield`, AH-0MXCCKHYY004C4PR), the
 * shipped seeking-missile weapon (`seeker`, AH-0MXCCKIO3004O9HA) and the
 * shipped telegraphed beam weapon (`laser`, AH-0MXCCKJD8007AVNT). A weapon id
 * that is not registered — e.g. a custom/Save As key — falls back safely to
 * `aimed`; any future registered-but-not-yet-implemented weapon also falls
 * back to `aimed` at dispatch time.
 *
 * The shipped behaviours reproduce the pre-layer firing code byte-for-byte
 * (see the golden regression baseline
 * `src/entities/__tests__/enemyFireRegression.test.ts`): gate order,
 * telegraph/RNG interaction, velocities, lifetime, bullet identity and SFX.
 *
 * @module entities/enemyWeapons
 */

import Phaser from 'phaser';

import { createBullet } from './bulletUtils';
import {
  resolveEnemyBulletVisual,
  type EnemyBulletArchetype,
  type EnemyBulletVisual,
} from '../utils/bulletVisuals';
import { spawnEnemyMuzzleFlash } from '../vfx/enemyMuzzleFlash';
import { aimVectorToTarget } from '../scenes/core/enemyTargeting';
import { GAME_HEIGHT, GAME_WIDTH } from '../core/constants';
import {
  SIXTEENTH_NOTE_SUBDIVISIONS,
  beatSubdivisionMs,
} from '../utils/beat';
import {
  DEFAULT_ENEMY_WEAPON_ID,
  ENEMY_WEAPON_IDS,
  defaultWeaponIdForShotPattern,
  effectiveEnemyWeaponId,
  isValidEnemyWeaponId,
} from '../core/enemyWeaponIds';
import type { BulletMovementHandle } from '../scenes/core/bulletMovement';
import {
  MIN_BULLET_TELEGRAPH_MS,
  createBulletBehaviour,
  type BulletBehaviourHandle,
} from '../scenes/core/bulletBehaviour';
import {
  createEnemyBeamHazard,
  type EnemyBeamHazardHandle,
  type EnemyBeamSourcePoint,
} from '../scenes/core/enemyBeamHazard';
import { spawnEnemyLaserBeam } from '../vfx/enemyLaserBeam';
import type { BulletShape } from '../utils/weapons';
import {
  playDiverFireSound,
  playPhaserAdvanceCue,
  playPhaserFireSound,
  playScoutAdvanceCue,
  playScoutFireSound,
  playSwarmBurstSound,
  playTankAdvanceCue,
  playTankFireSound,
} from '../audio/effects';

/** The torus world the aimed-fire seam resolve against. */
const PLAYFIELD = { width: GAME_WIDTH, height: GAME_HEIGHT };

/** Shared telegraph lead for telegraphed weapons (ms), matching the shipped
 * Scout/Phaser two-phase tell (≥ 500 ms). */
const TELEGRAPH_TELL_MS = 600;

/** Downward spread total angle for the Diver spread burst (π/6 = 30°). */
const SPREAD_BURST_ANGLE = Math.PI / 6;

/**
 * Radar/radial ring phase rotation per Tank volley (radians): successive radial
 * bursts spiral around the circle instead of repeating the exact same spokes
 * (AH-0MXCCKK16008EMUC variety pass). The first volley is the historical
 * phase-0 ring, so existing first-volley output is unchanged.
 */
export const RADIAL_RING_ROTATION_STEP_RAD = Math.PI / 8;

/**
 * Gap between staggered flecks in one coordinated burst (AH-0MXCCKK16008EMUC):
 * two 16th-note lattice steps (375 ms at 80 BPM). Keeping the stagger on the
 * shared lattice keeps the staggered volley on-beat.
 */
export const COORDINATED_STAGGER_STEP_MULTIPLES = 2;
export const COORDINATED_STAGGER_MS =
  beatSubdivisionMs(SIXTEENTH_NOTE_SUBDIVISIONS) *
  COORDINATED_STAGGER_STEP_MULTIPLES;

/** Total angular fan spread across one staggered coordinated burst (radians). */
export const COORDINATED_STAGGER_FAN_RAD = 0.24;

/** Hard cap: flecks in one staggered coordinated burst. */
export const COORDINATED_MAX_FLECKS_PER_BURST = 5;

/** Hard cap: mines deployed in one minefield volley. */
export const MAX_MINES_PER_VOLLEY = 3;

/** Default mine arming delay (ms) — the readable, fair telegraph (≥ 500 ms). */
export const MINE_ARM_DELAY_MS = 600;

/** Default armed-mine proximity trigger radius (px). */
export const MINE_TRIGGER_RADIUS_PX = 40;

/** Weapon-owned mine linger lifetime (s) — bounded, never a permanent hazard. */
export const MINE_LINGER_SECONDS = 4.5;

/** Fraction of the archetype's bulletSpeed used as the mine deploy drift. */
export const MINE_DEPLOY_DRIFT_FACTOR = 0.35;

/** Total downward fan angle across a minefield volley (π/3 = 60°). */
const MINE_FAN_TOTAL_ANGLE = Math.PI / 3;

/** Hard cap: seeking missiles launched in one volley. */
export const MAX_SEEKERS_PER_VOLLEY = 2;

/**
 * Hard cap: live seeker missiles per scene. Enforced with a spawn-window
 * budget keyed by the firing scene (each missile lives at most its bounded
 * lifetime), so a swarm of raiders cannot flood the arena with homing
 * projectiles.
 */
export const MAX_CONCURRENT_SEEKERS = 6;

/** Launch tell for the seeker weapon (ms) — a fair, readable ≥ 500 ms tell. */
export const SEEKER_TELL_MS = 600;

/** Default seeker turn rate (rad/s, ~99°/s): fast enough to track, slow
 *  enough that a player who turns around it can out-manoeuvre it. */
export const SEEKER_TURN_RATE_RAD_PER_S = Math.PI * 0.55;

/** Fairness ceiling for a seeker's homing turn rate (rad/s). */
export const MAX_SEEKER_TURN_RATE_RAD_PER_S = Math.PI;

/** Weapon-owned seeker lifetime (s) — bounded so outlasting it is counterplay. */
export const SEEKER_LIFETIME_SECONDS = 3.2;

/** Fairness ceiling for a seeker's lifetime (s). */
export const MAX_SEEKER_LIFETIME_SECONDS = 5;

/** Small launch fan across a multi-missile seeker volley (radians). */
const SEEKER_LAUNCH_FAN_ANGLE = 0.12;

/** Per-scene seeker spawn timestamps bounding concurrent live missiles. */
const seekerSpawnWindows = new WeakMap<object, number[]>();

/**
 * Charge tell for the laser weapon (ms): a long, readable tell that leaves a
 * thrusting ship time to clear the hit corridor (AH-0MYA3MBTV005QEY3 AC1;
 * raised to 2 s by review feedback so the accelerating flash and growing lane
 * band are readable before the beam goes live).
 */
export const LASER_TELL_MS = 2000;

/**
 * Default live beam duration (ms) after the charge tell — bounded, and long
 * enough for the shared 0.4 s contact dwell ({@link BEAM_CONTACT_DAMAGE_MS})
 * to land a hit while the beam is still live.
 */
export const LASER_DURATION_MS = 700;

/** Fairness ceiling for the beam's live duration (ms). */
export const MAX_LASER_DURATION_MS = 800;

/** Default beam width (px): a thick column, readable against every bullet. */
export const LASER_BEAM_WIDTH_PX = 12;

/** Fairness ceiling for the beam width (px). */
export const MAX_LASER_BEAM_WIDTH_PX = 28;

/**
 * Hard cap: laser beams charging or live at once per arena (AH-0MYA3MBTV005QEY3
 * AC3). A beam occupies a slot from the first frame of its charge tell to the
 * expiry of its live window; further Phasers defer their shot deterministically
 * to the next free slot rather than dropping it.
 */
export const MAX_CONCURRENT_LASER_BEAMS = 3;

/**
 * Per-scene active laser beam hazards (charging or live). Entries are pruned
 * once their hazard expires, and released early when their marker bullet is
 * destroyed, so a scene cannot leak slots.
 */
const activeLaserBeams = new WeakMap<object, EnemyBeamHazardHandle[]>();

/** Prunes expired beams for `scene` and returns its live hazard list. */
function pruneActiveLaserBeams(
  scene: Phaser.Scene,
): EnemyBeamHazardHandle[] {
  const key = scene as object;
  let beams = activeLaserBeams.get(key);
  if (beams === undefined) {
    beams = [];
    activeLaserBeams.set(key, beams);
    return beams;
  }
  let kept = 0;
  for (let i = 0; i < beams.length; i += 1) {
    const beam = beams[i];
    if (!beam.expired) beams[kept++] = beam;
  }
  beams.length = kept;
  return beams;
}

/**
 * Number of laser beams charging or live in `scene` right now (expired beams
 * pruned). Exported so tests and the shared layer read the same cap count.
 */
export function activeLaserBeamCount(scene: Phaser.Scene): number {
  return pruneActiveLaserBeams(scene).length;
}

/**
 * Beam length (px): the arena diagonal, so a beam fired from anywhere in the
 * playfield reaches the far edge along its fixed heading. Beams never wrap.
 */
export const LASER_BEAM_LENGTH_PX = Math.ceil(Math.hypot(GAME_WIDTH, GAME_HEIGHT));

/**
 * Reserves up to `requested` seeker spawn slots for `scene` at `now`. Entries
 * older than `lifetimeMs` are pruned (that missile has expired), then at most
 * `MAX_CONCURRENT_SEEKERS` live spawns are tracked.
 */
function reserveSeekerSlots(
  scene: Phaser.Scene,
  now: number,
  requested: number,
  lifetimeMs: number,
): number {
  const key = scene as object;
  let spawnTimes = seekerSpawnWindows.get(key);
  if (spawnTimes === undefined) {
    spawnTimes = [];
    seekerSpawnWindows.set(key, spawnTimes);
  }
  let kept = 0;
  for (let i = 0; i < spawnTimes.length; i += 1) {
    const spawnedAt = spawnTimes[i];
    if (now - spawnedAt < lifetimeMs) spawnTimes[kept++] = spawnedAt;
  }
  spawnTimes.length = kept;
  const free = Math.max(0, MAX_CONCURRENT_SEEKERS - spawnTimes.length);
  const count = Math.min(requested, free);
  for (let i = 0; i < count; i += 1) spawnTimes.push(now);
  return count;
}

/** Finite non-negative number or the fallback. */
function finiteNonNegative(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : fallback;
}

/** Finite positive number or the fallback. */
function finitePositive(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : fallback;
}

/** Supported per-frame projectile behaviour kinds. */
export type EnemyWeaponBehaviour = 'straight' | 'homing' | 'mine' | 'beam';

/** Internal construction pattern family each weapon id owns. */
type EnemyWeaponPattern =
  | 'none'
  | 'aimed'
  | 'spread'
  | 'radial'
  | 'radial-bullets'
  | 'coordinated'
  | 'minefield'
  | 'seeker'
  | 'laser'
  | 'planned';

/** Opt-in per-frame update/collision policy. */
export interface EnemyWeaponPerFramePolicy {
  /** Per-frame motion seam the weapon's projectiles carry. */
  readonly update: EnemyWeaponBehaviour;
  /** Whether the projectiles participate in player-collision checks. */
  readonly collision: boolean;
}

/** Registered SFX hook names (cue names from the audio cue contract). */
export interface EnemyWeaponSfxHooks {
  readonly fire: string | null;
  readonly advance: string | null;
}

/** One enemy weapon definition — the single source of truth for an id. */
export interface EnemyWeaponDefinition {
  readonly id: string;
  /** Human-readable purpose of the weapon (designer-facing). */
  readonly description: string;
  /** Data-driven shot pattern this weapon corresponds to. */
  readonly shotPattern: string;
  /** Baseline volley cadence (the entity's configured interval still wins). */
  readonly cadence: { readonly intervalMs: number };
  /** Telegraph/muzzle lead (`durationMs` 0 = fires without a tell). */
  readonly telegraph: { readonly durationMs: number };
  /** Shared enemy-bullet visual registry key. */
  readonly visual: string;
  /** Per-frame behaviour kind. */
  readonly behaviour: EnemyWeaponBehaviour;
  /** SFX cues played by the firing seam. */
  readonly sfx: EnemyWeaponSfxHooks;
  /** Opt-in per-frame update/collision policy. */
  readonly perFrame: EnemyWeaponPerFramePolicy;
  /** Compatibility adapter: legacy entity method name for this weapon. */
  readonly legacyMethod: string;
  /** Whether the firing behaviour is implemented (planned ids fall back). */
  readonly implemented: boolean;
  /** Internal construction pattern family. */
  readonly pattern: EnemyWeaponPattern;
  /** Projects a volley for `entity` at `now`; always returns an array. */
  readonly construct: (entity: unknown, now: number) => unknown[];
}

/** Mutable firing cadence state, owned by the entity and bridged by the caller. */
export interface EnemyWeaponCadence {
  lastFireTime: number;
  isTelling: boolean;
  tellStartTime: number;
  /** Monotonic volley counter for rotating/spiral ring timing (radial). */
  volleyIndex?: number;
  /** Remaining staggered flecks in the active coordinated burst. */
  burstRemaining?: number;
  /** Earliest time (ms) the next staggered coordinated fleck may fire. */
  nextBurstShotTime?: number;
  /** Base aim spread (radians) drawn once when the coordinated burst starts. */
  burstBaseSpread?: number;
}

/**
 * Structural host a firing entity supplies to the shared weapon engine. Every
 * field is optional so the contract probe `construct({}, 0)` is safe: missing
 * prerequisites simply produce no projectiles.
 */
export interface EnemyWeaponHost {
  scene?: Phaser.Scene | null;
  x?: number;
  y?: number;
  shootEnabled?: boolean;
  alive?: boolean;
  fireInterval?: number;
  shotProbability?: number;
  rng?: () => number;
  bulletSpeed?: number;
  bulletLifetime?: number;
  burstCount?: number;
  bulletColor?: number;
  bulletSize?: number;
  target?: { x: number; y: number };
  cadence?: EnemyWeaponCadence;
  wrapAware?: boolean;
  /** Per-entity bullet visual override (e.g. Raider's own identity). */
  visualArchetype?: EnemyBulletArchetype;
  createBulletMovementHandle?: (
    vx: number,
    vy: number,
    visual: EnemyBulletVisual,
  ) => BulletMovementHandle | undefined;
  /** Telegraph lead override; defaults to the weapon definition's lead. */
  tellDurationMs?: number;
  /** Mine arming delay override (ms); clamped up to the 500 ms tell floor. */
  mineArmDelayMs?: number;
  /** Armed-mine proximity trigger radius override (px). */
  mineTriggerRadius?: number;
  /** Mine linger lifetime override (s); defaults to the weapon's own value. */
  mineLingerSeconds?: number;
  /** Seeker homing turn rate override (rad/s); clamped to the fair ceiling. */
  seekerTurnRate?: number;
  /** Seeker lifetime override (s); clamped to the fair ceiling. */
  seekerLifetimeSeconds?: number;
  /** Laser live-duration override (ms); clamped to the fair ceiling. */
  laserDurationMs?: number;
  /** Laser beam-width override (px); clamped to the fair ceiling. */
  laserWidthPx?: number;
  /**
   * Live source position (px) of the firing entity: the laser beam's origin
   * follows it while its destination stays fixed (defaults to the snapshot
   * `x`/`y`, i.e. a stationary source).
   */
  source?: EnemyBeamSourcePoint;
  /** Clock value written to `cadence.tellStartTime` on tell start (default `now`). */
  tellStartValue?: () => number;
  /** Tell side effects (e.g. Phaser clears its tell graphics on completion). */
  onTellStart?: () => void;
  onTellComplete?: () => void;
  /** Whether the engine emits the definition's SFX cues (default true). */
  emitSfx?: boolean;
}

/** Constructed projectile shape shared by every weapon pattern. */
export interface EnemyWeaponBullet {
  graphics: Phaser.GameObjects.Image;
  color: number;
  redraw?: (elapsed: number) => void;
  vx: number;
  vy: number;
  lifetime: number;
  elapsed: number;
  movement?: BulletMovementHandle;
  /** Per-frame behaviour handle (mines carry the shared `mine` behaviour). */
  behaviour?: BulletBehaviourHandle;
  /**
   * Stationary telegraphed beam hazard handle (AH-0MXCCKJD8007AVNT): a
   * station-keeping marker bullet that carries the shared beam hazard
   * (telegraph, live window, damage-once, no wrap) and is stepped by the
   * shared bullet lifecycle. Absent on every other weapon.
   */
  beamHazard?: EnemyBeamHazardHandle;
  /** Optional rendering handle for a beam hazard marker (cleanup seam). */
  beamVfx?: { update(elapsedSeconds: number): void; destroy(): void };
}

// ── Shared projectile construction ──────────────────────────────────

/**
 * Builds the visual view for one enemy projectile through the shared
 * `createBullet` seam. Shared by every weapon pattern and by entities that
 * project non-volley projectiles (Boss telegraphs, OrbitalStrike's strike).
 */
export function createEnemyBulletView(params: {
  scene: Phaser.Scene;
  x: number;
  y: number;
  angle?: number;
  color: number;
  size: number;
  visual?: EnemyBulletVisual;
}): {
  graphics: Phaser.GameObjects.Image;
  color: number;
  redraw?: (elapsed: number) => void;
} {
  const { graphics, color, redraw } = createBullet({
    scene: params.scene,
    color: params.color,
    size: params.size,
    x: params.x,
    y: params.y,
    shape: params.visual?.shape,
    length: params.visual?.length,
    rimColor: params.visual?.rimColor,
    thickness: params.visual?.thickness,
    alpha: params.visual?.alpha,
    tail: params.visual?.tail,
    ...(params.angle === undefined ? {} : { angle: params.angle }),
  });
  return { graphics, color, redraw };
}

/**
 * Constructs one complete enemy projectile (view + motion + lifetime) from an
 * explicit velocity vector — the one projectile-construction seam the entity
 * classes delegate to (AC4).
 */
export function constructEnemyBullet(params: {
  scene: Phaser.Scene;
  x: number;
  y: number;
  angle?: number;
  vx: number;
  vy: number;
  lifetime: number;
  color: number;
  size: number;
  visual?: EnemyBulletVisual;
  movement?: BulletMovementHandle;
  includeRedraw?: boolean;
}): EnemyWeaponBullet {
  const { graphics, color, redraw } = createEnemyBulletView({
    scene: params.scene,
    x: params.x,
    y: params.y,
    angle: params.angle,
    color: params.color,
    size: params.size,
    visual: params.visual,
  });
  return {
    graphics,
    color,
    ...(params.includeRedraw === false ? {} : { redraw }),
    vx: params.vx,
    vy: params.vy,
    lifetime: params.lifetime,
    elapsed: 0,
    ...(params.movement === undefined ? {} : { movement: params.movement }),
  };
}

// ── SFX hooks (cue name → effect function) ─────────────────────────

// Calls go through the imported live bindings at call time so module spies
// (`vi.spyOn(effectsModule, …)`) observe the cue exactly as before the layer.
function emitSfx(cue: string | null, host: EnemyWeaponHost): void {
  if (cue === null || host.emitSfx === false) return;
  switch (cue) {
    case 'playScoutAdvanceCue':
      playScoutAdvanceCue();
      break;
    case 'playScoutFireSound':
      playScoutFireSound();
      break;
    case 'playDiverFireSound':
      playDiverFireSound();
      break;
    case 'playTankAdvanceCue':
      playTankAdvanceCue();
      break;
    case 'playTankFireSound':
      playTankFireSound();
      break;
    case 'playPhaserAdvanceCue':
      playPhaserAdvanceCue();
      break;
    case 'playPhaserFireSound':
      playPhaserFireSound();
      break;
    case 'playSwarmBurstSound':
      playSwarmBurstSound();
      break;
    default:
      break;
  }
}

// ── Pattern engine (the single firing body per behaviour family) ────

function spawnMuzzle(
  host: EnemyWeaponHost,
  scene: Phaser.Scene,
  heading: number,
  visual: EnemyBulletVisual,
): void {
  if (!visual.muzzle) return;
  spawnEnemyMuzzleFlash(scene, host.x ?? 0, host.y ?? 0, heading, visual.muzzle);
}

/**
 * Aimed shot with a two-phase telegraph (Scout/march/Raider): tell first,
 * roll the probability AFTER the tell decision point (a failed roll consumes
 * the cycle without playing the advance cue), then fire when the tell has
 * elapsed.
 */
function fireAimedWeapon(
  definition: EnemyWeaponDefinition,
  host: EnemyWeaponHost,
  now: number,
): EnemyWeaponBullet[] {
  // Belt-and-braces null-scene guard (stale entity after a scene restart).
  if (!host.scene) return [];
  if (!host.shootEnabled || !host.alive) return [];
  const cadence = host.cadence;
  const target = host.target;
  if (!cadence || !target) return [];
  if (now - cadence.lastFireTime < (host.fireInterval ?? 0)) return [];

  if (cadence.isTelling) {
    const tellLead = host.tellDurationMs ?? definition.telegraph.durationMs;
    if (now - cadence.tellStartTime < tellLead) return [];
    cadence.isTelling = false;
    cadence.tellStartTime = 0;
    cadence.lastFireTime = now;
  } else {
    // Roll the probability at the decision point BEFORE starting the tell: a
    // failed roll consumes the cycle and never plays an advance cue.
    if (!((host.rng?.() ?? 1) < (host.shotProbability ?? 1))) {
      cadence.lastFireTime = now;
      return [];
    }
    cadence.isTelling = true;
    cadence.tellStartTime = now;
    emitSfx(definition.sfx.advance, host);
    emitSfx(definition.sfx.fire, host);
    host.onTellStart?.();
    return [];
  }

  const scene = host.scene;
  const x = host.x ?? 0;
  const y = host.y ?? 0;
  const { dx, dy, distance, heading } = aimVectorToTarget(
    { x, y },
    target,
    host.wrapAware === true,
    PLAYFIELD,
  );
  const visualArchetype =
    host.visualArchetype ?? (definition.visual as EnemyBulletArchetype);
  const visual = resolveEnemyBulletVisual(visualArchetype);
  spawnMuzzle(host, scene, heading, visual);
  const speed = host.bulletSpeed ?? 0;
  const vx = (dx / distance) * speed;
  const vy = (dy / distance) * speed;
  const movement = host.createBulletMovementHandle?.(vx, vy, visual);
  return [
    constructEnemyBullet({
      scene,
      x,
      y,
      angle: heading,
      vx,
      vy,
      lifetime: host.bulletLifetime ?? 0,
      color: host.bulletColor ?? 0xffffff,
      size: host.bulletSize ?? 3,
      visual,
      movement,
      includeRedraw: true,
    }),
  ];
}

/** Downward spread fan (Diver): one volumetric burst, one sound, one muzzle pop. */
function fireSpreadWeapon(
  definition: EnemyWeaponDefinition,
  host: EnemyWeaponHost,
  now: number,
): EnemyWeaponBullet[] {
  if (!host.shootEnabled || !host.alive) return [];
  const cadence = host.cadence;
  if (!cadence) return [];
  if (now - cadence.lastFireTime < (host.fireInterval ?? 0)) return [];
  // Consume the cycle before the roll so a failed roll cannot retry within
  // the same cycle.
  cadence.lastFireTime = now;
  if (!((host.rng?.() ?? 1) < (host.shotProbability ?? 1))) return [];
  const scene = host.scene;
  if (!scene) return [];

  const x = host.x ?? 0;
  const y = host.y ?? 0;
  emitSfx(definition.sfx.fire, host);
  const visual = resolveEnemyBulletVisual(definition.visual as EnemyBulletArchetype);
  spawnMuzzle(host, scene, Math.PI / 2, visual);

  const burstCount = host.burstCount ?? 1;
  const speed = host.bulletSpeed ?? 0;
  const bullets: EnemyWeaponBullet[] = [];
  for (let i = 0; i < burstCount; i++) {
    const t = (i / (burstCount - 1 || 1)) * 2 - 1;
    const angle = t * (SPREAD_BURST_ANGLE / 2);
    const vx = Math.sin(angle) * speed;
    const vy = Math.cos(angle) * speed;
    const heading = Math.atan2(vy, vx);
    const movement = host.createBulletMovementHandle?.(vx, vy, visual);
    bullets.push(
      constructEnemyBullet({
        scene,
        x,
        y,
        angle: heading,
        vx,
        vy,
        lifetime: host.bulletLifetime ?? 0,
        color: host.bulletColor ?? 0xffffff,
        size: host.bulletSize ?? 3,
        visual,
        movement,
        includeRedraw: true,
      }),
    );
  }
  return bullets;
}

/** Full-circle radial burst (Tank): evenly spaced spokes from angle 0. */
function fireRadialWeapon(
  definition: EnemyWeaponDefinition,
  host: EnemyWeaponHost,
  now: number,
): EnemyWeaponBullet[] {
  if (!host.shootEnabled || !host.alive) return [];
  const cadence = host.cadence;
  if (!cadence) return [];
  if (now - cadence.lastFireTime < (host.fireInterval ?? 0)) return [];
  cadence.lastFireTime = now;
  if (!((host.rng?.() ?? 1) < (host.shotProbability ?? 1))) return [];
  const scene = host.scene;
  if (!scene) return [];

  const x = host.x ?? 0;
  const y = host.y ?? 0;
  // Two-phase audio tell: mechanical whine (advance cue) → cannon thump.
  emitSfx(definition.sfx.advance, host);
  emitSfx(definition.sfx.fire, host);
  const visual = resolveEnemyBulletVisual(definition.visual as EnemyBulletArchetype);
  spawnMuzzle(host, scene, 0, visual);

  // Rotating/spiral ring timing (AH-0MXCCKK16008EMUC): each successive volley
  // advances the ring phase, while the first volley stays at the historical
  // phase 0 (unchanged golden output).
  const volleyIndex = cadence.volleyIndex ?? 0;
  cadence.volleyIndex = volleyIndex + 1;
  const ringOffset = volleyIndex * RADIAL_RING_ROTATION_STEP_RAD;

  const burstCount = host.burstCount ?? 1;
  const speed = host.bulletSpeed ?? 0;
  const bullets: EnemyWeaponBullet[] = [];
  for (let i = 0; i < burstCount; i++) {
    const angle = ringOffset + (Math.PI * 2 * i) / burstCount;
    const vx = Math.cos(angle) * speed;
    const vy = Math.sin(angle) * speed;
    const movement = host.createBulletMovementHandle?.(vx, vy, visual);
    bullets.push(
      constructEnemyBullet({
        scene,
        x,
        y,
        angle,
        vx,
        vy,
        lifetime: host.bulletLifetime ?? 0,
        color: host.bulletColor ?? 0xffffff,
        size: host.bulletSize ?? 3,
        visual,
        movement,
        includeRedraw: true,
      }),
    );
  }
  return bullets;
}

/** Radial burst with one spoke aimed at the target, two-phase tell (Phaser). */
function fireRadialBulletsWeapon(
  definition: EnemyWeaponDefinition,
  host: EnemyWeaponHost,
  now: number,
): EnemyWeaponBullet[] {
  if (!host.shootEnabled || !host.alive) return [];
  const cadence = host.cadence;
  const target = host.target;
  if (!cadence || !target) return [];
  if (now - cadence.lastFireTime < (host.fireInterval ?? 0)) return [];
  const scene = host.scene;
  if (!scene) return [];

  if (!cadence.isTelling) {
    // Roll the shot probability before entering the tell so a failed roll
    // consumes the cycle without playing an advance cue.
    if (!((host.rng?.() ?? 1) < (host.shotProbability ?? 1))) {
      cadence.lastFireTime = now;
      return [];
    }
    cadence.isTelling = true;
    cadence.tellStartTime = host.tellStartValue ? host.tellStartValue() : now;
    host.onTellStart?.();
    return [];
  }

  // Tell complete → fire this volley now.
  cadence.isTelling = false;
  cadence.tellStartTime = 0;
  host.onTellComplete?.();
  cadence.lastFireTime = now;

  const x = host.x ?? 0;
  const y = host.y ?? 0;
  const visual = resolveEnemyBulletVisual(definition.visual as EnemyBulletArchetype);
  spawnMuzzle(host, scene, 0, visual);

  const burstCount = host.burstCount ?? 1;
  const speed = host.bulletSpeed ?? 0;
  const baseAngle = Math.atan2(target.y - y, target.x - x);
  const bullets: EnemyWeaponBullet[] = [];
  for (let k = 0; k < burstCount; k++) {
    const angle = baseAngle + (k * Math.PI * 2) / burstCount;
    const dirX = Math.cos(angle);
    const dirY = Math.sin(angle);
    const mag = Math.sqrt(dirX * dirX + dirY * dirY) || 1;
    const nx = dirX / mag;
    const ny = dirY / mag;
    const heading = Math.atan2(ny, nx);
    const vx = nx * speed;
    const vy = ny * speed;
    const movement = host.createBulletMovementHandle?.(vx, vy, visual);
    bullets.push(
      constructEnemyBullet({
        scene,
        x,
        y,
        angle: heading,
        vx,
        vy,
        lifetime: host.bulletLifetime ?? 0,
        color: host.bulletColor ?? 0xffffff,
        size: host.bulletSize ?? 3,
        visual,
        movement,
        includeRedraw: true,
      }),
    );
  }
  return bullets;
}

/**
 * Minefield weapon (AH-0MXCCKHYY004C4PR): a two-phase telegraphed deployment
 * of a hard-capped downward fan of armed, lingering proximity mines. Each
 * mine carries the shared `mine` behaviour handle (`bulletBehaviour.ts`) —
 * harmless until `armDelayMs` elapses, then a latched proximity trigger at
 * `triggerRadius` — and a weapon-owned linger lifetime (the archetype's
 * `bulletLifetime` column stays untouched for its registered guns). The
 * redraw hook makes the unarmed (dim arming blink) → armed (bright pulse)
 * state readable in flight.
 */
function fireMinefieldWeapon(
  definition: EnemyWeaponDefinition,
  host: EnemyWeaponHost,
  now: number,
): EnemyWeaponBullet[] {
  if (!host.scene) return [];
  if (!host.shootEnabled || !host.alive) return [];
  const cadence = host.cadence;
  if (!cadence) return [];
  if (now - cadence.lastFireTime < (host.fireInterval ?? 0)) return [];

  if (cadence.isTelling) {
    const tellLead = host.tellDurationMs ?? definition.telegraph.durationMs;
    if (now - cadence.tellStartTime < tellLead) return [];
    cadence.isTelling = false;
    cadence.tellStartTime = 0;
    host.onTellComplete?.();
    cadence.lastFireTime = now;
  } else {
    // Roll the probability at the decision point before starting the tell: a
    // failed roll consumes the cycle without playing the advance cue.
    if (!((host.rng?.() ?? 1) < (host.shotProbability ?? 1))) {
      cadence.lastFireTime = now;
      return [];
    }
    cadence.isTelling = true;
    cadence.tellStartTime = now;
    emitSfx(definition.sfx.advance, host);
    host.onTellStart?.();
    return [];
  }

  const scene = host.scene;
  const x = host.x ?? 0;
  const y = host.y ?? 0;
  emitSfx(definition.sfx.fire, host);
  const visual = resolveEnemyBulletVisual(definition.visual as EnemyBulletArchetype);
  spawnMuzzle(host, scene, Math.PI / 2, visual);

  const requested = Math.trunc(host.burstCount ?? 1);
  const count = Math.max(
    1,
    Math.min(
      MAX_MINES_PER_VOLLEY,
      Number.isFinite(requested) && requested > 0 ? requested : 1,
    ),
  );
  const driftSpeed =
    finiteNonNegative(host.bulletSpeed, 0) * MINE_DEPLOY_DRIFT_FACTOR;
  const armDelayMs = Math.max(
    MIN_BULLET_TELEGRAPH_MS,
    finiteNonNegative(host.mineArmDelayMs, MINE_ARM_DELAY_MS),
  );
  const triggerRadius = finitePositive(
    host.mineTriggerRadius,
    MINE_TRIGGER_RADIUS_PX,
  );
  const linger = finitePositive(host.mineLingerSeconds, MINE_LINGER_SECONDS);

  const bullets: EnemyWeaponBullet[] = [];
  for (let i = 0; i < count; i += 1) {
    const t = count === 1 ? 0 : (i / (count - 1)) * 2 - 1;
    const angle = Math.PI / 2 + t * (MINE_FAN_TOTAL_ANGLE / 2);
    const vx = Math.cos(angle) * driftSpeed;
    const vy = Math.sin(angle) * driftSpeed;
    const behaviour = createBulletBehaviour(
      { kind: 'mine', armDelayMs, triggerRadius },
      angle,
    );
    const bullet = constructEnemyBullet({
      scene,
      x,
      y,
      angle,
      vx,
      vy,
      lifetime: linger,
      color: host.bulletColor ?? 0xff5544,
      size: host.bulletSize ?? 5,
      visual,
      includeRedraw: false,
    });
    bullet.behaviour = behaviour;
    bullet.redraw = createMineStateRedraw(bullet.graphics, behaviour);
    bullets.push(bullet);
  }
  return bullets;
}

/**
 * Armed-state pulse for a deployed mine: a dim arming blink before the arm
 * delay, a bright breathing pulse once armed, and a hot flash latch when
 * triggered. Pure in the bullet's elapsed time plus the shared behaviour's
 * state, so the game and every gym read the mine identically.
 */
function createMineStateRedraw(
  graphics: Phaser.GameObjects.Image,
  behaviour: BulletBehaviourHandle,
): (elapsed: number) => void {
  return (elapsed: number) => {
    const t = Number.isFinite(elapsed) ? elapsed : 0;
    if (behaviour.triggered) {
      graphics.setAlpha(1);
      graphics.setScale(1.25);
      return;
    }
    if (!behaviour.armed) {
      const blink = 0.5 + 0.5 * Math.sin(t * 18);
      graphics.setAlpha(0.35 + 0.35 * blink);
      graphics.setScale(0.82);
      return;
    }
    const pulse = 0.5 + 0.5 * Math.sin(t * 9);
    graphics.setAlpha(0.88 + 0.12 * pulse);
    graphics.setScale(1 + 0.08 * pulse);
  };
}

/**
 * Seeking-missile weapon (AH-0MXCCKIO3004O9HA): a two-phase telegraphed
 * launch of a hard-capped volley of homing missiles. Each missile carries the
 * shared `homing` behaviour handle (`bulletBehaviour.ts`) — it rotates its
 * heading toward the live player at a bounded turn rate and never overshoots
 * — and owns a finite, weapon-owned lifetime, so a player can out-turn or
 * outlast it. A per-scene spawn-window budget hard-caps concurrent missiles
 * on top of the per-volley cap and the shared behaviour cap. The seeker's
 * visual identity is always the registered `seeker` missile, never an
 * archetype's straight-shot override (e.g. the Raider's dart).
 */
function fireSeekerWeapon(
  definition: EnemyWeaponDefinition,
  host: EnemyWeaponHost,
  now: number,
): EnemyWeaponBullet[] {
  if (!host.scene) return [];
  if (!host.shootEnabled || !host.alive) return [];
  const cadence = host.cadence;
  const target = host.target;
  if (!cadence || !target) return [];
  if (now - cadence.lastFireTime < (host.fireInterval ?? 0)) return [];

  if (cadence.isTelling) {
    const tellLead = host.tellDurationMs ?? definition.telegraph.durationMs;
    if (now - cadence.tellStartTime < tellLead) return [];
    cadence.isTelling = false;
    cadence.tellStartTime = 0;
    host.onTellComplete?.();
    cadence.lastFireTime = now;
  } else {
    // Roll the probability at the decision point before starting the tell: a
    // failed roll consumes the cycle without playing the advance cue.
    if (!((host.rng?.() ?? 1) < (host.shotProbability ?? 1))) {
      cadence.lastFireTime = now;
      return [];
    }
    cadence.isTelling = true;
    cadence.tellStartTime = now;
    emitSfx(definition.sfx.advance, host);
    host.onTellStart?.();
    return [];
  }

  const scene = host.scene;
  const x = host.x ?? 0;
  const y = host.y ?? 0;
  const requestedRaw = Math.trunc(host.burstCount ?? 1);
  const requested = Math.max(
    1,
    Math.min(
      MAX_SEEKERS_PER_VOLLEY,
      Number.isFinite(requestedRaw) && requestedRaw > 0 ? requestedRaw : 1,
    ),
  );
  const turnRate = Math.min(
    MAX_SEEKER_TURN_RATE_RAD_PER_S,
    finitePositive(host.seekerTurnRate, SEEKER_TURN_RATE_RAD_PER_S),
  );
  const lifetimeSeconds = Math.min(
    MAX_SEEKER_LIFETIME_SECONDS,
    finitePositive(host.seekerLifetimeSeconds, SEEKER_LIFETIME_SECONDS),
  );
  const count = reserveSeekerSlots(
    scene,
    now,
    requested,
    lifetimeSeconds * 1000,
  );
  if (count <= 0) return [];

  emitSfx(definition.sfx.fire, host);
  const visual = resolveEnemyBulletVisual(
    definition.visual as EnemyBulletArchetype,
  );
  const { heading } = aimVectorToTarget(
    { x, y },
    target,
    host.wrapAware === true,
    PLAYFIELD,
  );
  spawnMuzzle(host, scene, heading, visual);

  const speed = host.bulletSpeed ?? 0;
  const bullets: EnemyWeaponBullet[] = [];
  for (let i = 0; i < count; i += 1) {
    const offset =
      count === 1 ? 0 : (i - (count - 1) / 2) * SEEKER_LAUNCH_FAN_ANGLE;
    const launchHeading = heading + offset;
    const vx = Math.cos(launchHeading) * speed;
    const vy = Math.sin(launchHeading) * speed;
    const behaviour = createBulletBehaviour(
      { kind: 'homing', turnRate },
      launchHeading,
    );
    const bullet = constructEnemyBullet({
      scene,
      x,
      y,
      angle: launchHeading,
      vx,
      vy,
      lifetime: lifetimeSeconds,
      color: host.bulletColor ?? 0xffb347,
      size: host.bulletSize ?? 5,
      visual,
      includeRedraw: false,
    });
    bullet.behaviour = behaviour;
    bullets.push(bullet);
  }
  return bullets;
}

/**
 * Laser beam weapon (AH-0MXCCKJD8007AVNT): a telegraphed stationary
 * beam/hitscan hazard aimed along a fixed line. The activation spawns one
 * shared `enemyBeamHazard` handle (charge tell ≥ 500 ms → bounded live window
 * → expiry, damage once per activation, no wrap) carried by a station-keeping
 * marker bullet that the shared bullet lifecycle steps; the shared combat
 * collision pass consumes its hit, so `PlayScene` and every gym resolve the
 * beam identically. The hazard's source tracks the firing entity's live
 * position (`host.source`) while its destination endpoint stays fixed at the
 * aim point locked at activation (AH-0MYA3MBTV005QEY3). Cooldown is the
 * archetype's `fireInterval` (measured from activation start) and
 * `shotProbability` rolls at the decision point.
 */
function fireLaserWeapon(
  definition: EnemyWeaponDefinition,
  host: EnemyWeaponHost,
  now: number,
): EnemyWeaponBullet[] {
  if (!host.scene) return [];
  if (!host.shootEnabled || !host.alive) return [];
  const cadence = host.cadence;
  const target = host.target;
  if (!cadence || !target) return [];
  if (now - cadence.lastFireTime < (host.fireInterval ?? 0)) return [];
  // Concurrency cap (AH-0MYA3MBTV005QEY3 AC3): a full arena defers this shot
  // without consuming the cadence cycle or rolling the RNG, so the Phaser
  // stays eligible and fires deterministically on the next free slot.
  const scene = host.scene;
  const beams = pruneActiveLaserBeams(scene);
  if (beams.length >= MAX_CONCURRENT_LASER_BEAMS) return [];
  cadence.lastFireTime = now;
  if (!((host.rng?.() ?? 1) < (host.shotProbability ?? 1))) return [];

  const x = host.x ?? 0;
  const y = host.y ?? 0;
  // The beam never wraps, so it aims along the direct (unwrapped) line to the
  // live target, not the torus-shortest bearing.
  const angle = Math.atan2(target.y - y, target.x - x);
  const telegraphMs = Math.max(
    MIN_BULLET_TELEGRAPH_MS,
    finitePositive(host.tellDurationMs, definition.telegraph.durationMs),
  );
  const durationMs = Math.min(
    MAX_LASER_DURATION_MS,
    finitePositive(host.laserDurationMs, LASER_DURATION_MS),
  );
  const width = Math.min(
    MAX_LASER_BEAM_WIDTH_PX,
    finitePositive(host.laserWidthPx, LASER_BEAM_WIDTH_PX),
  );

  emitSfx(definition.sfx.advance, host);
  emitSfx(definition.sfx.fire, host);
  const visual = resolveEnemyBulletVisual(
    definition.visual as EnemyBulletArchetype,
  );
  spawnMuzzle(host, scene, angle, visual);

  const hazard = createEnemyBeamHazard({
    originX: x,
    originY: y,
    angle,
    length: LASER_BEAM_LENGTH_PX,
    width,
    source: host.source,
    telegraphMs,
    durationMs,
  });
  const bullet = constructEnemyBullet({
    scene,
    x,
    y,
    angle,
    vx: 0,
    vy: 0,
    lifetime: (hazard.telegraphMs + hazard.durationMs) / 1000,
    color: host.bulletColor ?? 0x9b5cff,
    size: host.bulletSize ?? 5,
    visual,
    includeRedraw: false,
  });
  bullet.beamHazard = hazard;
  beams.push(hazard);
  const vfx = spawnEnemyLaserBeam(scene, hazard);
  bullet.beamVfx = vfx;
  bullet.redraw = (elapsed: number) => {
    // The emitter marker tracks the hazard's live source (the firing enemy)
    // while the destination stays fixed, so no stray spark is left behind.
    bullet.graphics.x = hazard.originX;
    bullet.graphics.y = hazard.originY;
    vfx.update(elapsed);
  };
  bullet.graphics.once('destroy', () => {
    vfx.destroy();
    const slot = beams.indexOf(hazard);
    if (slot >= 0) beams.splice(slot, 1);
  });
  return [bullet];
}

/**
 * Coordinated burst (Swarm): a staggered, slightly-spread aimed fleck stream
 * per member (AH-0MXCCKK16008EMUC variety pass). The volley's `burstCount`
 * flecks leave one every `COORDINATED_STAGGER_MS` (two 16th-note steps) with a
 * deterministic fan offset per fleck, so the cluster reads as a staggered
 * burst rather than a single spray fleck. The shot probability is rolled once
 * at the volley decision point; `fireInterval` still governs the gap between
 * volley starts.
 */
function fireCoordinatedWeapon(
  definition: EnemyWeaponDefinition,
  host: EnemyWeaponHost,
  now: number,
): EnemyWeaponBullet[] {
  if (!host.shootEnabled || !host.alive) {
    if (host.cadence) host.cadence.burstRemaining = 0;
    return [];
  }
  const cadence = host.cadence;
  const target = host.target;
  if (!cadence || !target) return [];
  const scene = host.scene;
  if (!scene) return [];

  const interval = host.fireInterval ?? 0;
  const burstTotal = Math.max(
    1,
    Math.min(
      COORDINATED_MAX_FLECKS_PER_BURST,
      Number.isFinite(host.burstCount ?? 1)
        ? Math.trunc(host.burstCount ?? 1)
        : 1,
    ),
  );
  const volleyDue = now - cadence.lastFireTime >= interval;
  const remainingBefore = cadence.burstRemaining ?? 0;
  const continuing = remainingBefore > 0 && !volleyDue;
  let shotIndex: number;
  let spread: number;
  if (continuing) {
    if (now < (cadence.nextBurstShotTime ?? 0)) return [];
    shotIndex = Math.max(0, burstTotal - remainingBefore);
    spread = cadence.burstBaseSpread ?? 0;
  } else {
    if (!volleyDue) return [];
    cadence.lastFireTime = now;
    cadence.burstRemaining = 0;
    cadence.nextBurstShotTime = 0;
    if (!((host.rng?.() ?? 1) < (host.shotProbability ?? 1))) return [];
    spread = ((host.rng?.() ?? 0.5) - 0.5) * 0.3;
    cadence.burstBaseSpread = spread;
    shotIndex = 0;
    cadence.burstRemaining = burstTotal;
  }

  const remainingAfter = Math.max(0, (cadence.burstRemaining ?? 1) - 1);
  cadence.burstRemaining = remainingAfter;
  cadence.nextBurstShotTime =
    remainingAfter > 0 ? now + COORDINATED_STAGGER_MS : 0;

  const x = host.x ?? 0;
  const y = host.y ?? 0;
  emitSfx(definition.sfx.fire, host);
  const visual = resolveEnemyBulletVisual(definition.visual as EnemyBulletArchetype);

  const baseAngle = Math.atan2(target.y - y, target.x - x);
  const fanOffset =
    burstTotal === 1
      ? 0
      : (shotIndex - (burstTotal - 1) / 2) *
        (COORDINATED_STAGGER_FAN_RAD / (burstTotal - 1));
  const angle = baseAngle + spread + fanOffset;
  spawnMuzzle(host, scene, angle, visual);

  const speed = host.bulletSpeed ?? 0;
  const vx = Math.cos(angle) * speed;
  const vy = Math.sin(angle) * speed;
  const movement = host.createBulletMovementHandle?.(vx, vy, visual);
  return [
    constructEnemyBullet({
      scene,
      x,
      y,
      angle,
      vx,
      vy,
      lifetime: host.bulletLifetime ?? 0,
      color: host.bulletColor ?? 0xffffff,
      size: host.bulletSize ?? 3,
      visual,
      movement,
      // The Swarm fleck carries no per-frame redraw hook (static identity).
      includeRedraw: false,
    }),
  ];
}

/** Non-firing / not-yet-implemented weapons construct nothing. */
function fireNothing(): EnemyWeaponBullet[] {
  return [];
}

const PATTERN_IMPLEMENTATIONS: Readonly<
  Record<
    EnemyWeaponPattern,
    (definition: EnemyWeaponDefinition, host: EnemyWeaponHost, now: number) => EnemyWeaponBullet[]
  >
> = {
  none: fireNothing as never,
  planned: fireNothing as never,
  aimed: fireAimedWeapon,
  spread: fireSpreadWeapon,
  radial: fireRadialWeapon,
  'radial-bullets': fireRadialBulletsWeapon,
  coordinated: fireCoordinatedWeapon,
  minefield: fireMinefieldWeapon,
  seeker: fireSeekerWeapon,
  laser: fireLaserWeapon,
};

// ── Registry ────────────────────────────────────────────────────────

function defineWeapon(
  spec: Omit<EnemyWeaponDefinition, 'construct'>,
): EnemyWeaponDefinition {
  const definition: EnemyWeaponDefinition = {
    ...spec,
    construct: (entity: unknown, now: number) =>
      PATTERN_IMPLEMENTATIONS[spec.pattern](
        definition,
        (entity ?? {}) as EnemyWeaponHost,
        now,
      ),
  };
  return definition;
}

/**
 * Registered enemy weapon definitions keyed by weapon id.
 *
 * The weapon id vocabulary and the `weaponId` config-resolution helpers
 * (`ENEMY_WEAPON_IDS`, `isValidEnemyWeaponId`,
 * `defaultWeaponIdForShotPattern`, `effectiveEnemyWeaponId`) are re-exported
 * from the leaf `src/core/enemyWeaponIds.ts` so config boot needs no engine.
 */
export {
  DEFAULT_ENEMY_WEAPON_ID,
  ENEMY_WEAPON_IDS,
  defaultWeaponIdForShotPattern,
  effectiveEnemyWeaponId,
  isValidEnemyWeaponId,
};

export const ENEMY_WEAPON_REGISTRY: Readonly<Record<string, EnemyWeaponDefinition>> = {
  none: defineWeapon({
    id: 'none',
    description: 'Non-firing archetype: body contact (or a separate hazard) is the threat.',
    shotPattern: 'none',
    cadence: { intervalMs: 937.5 },
    telegraph: { durationMs: 0 },
    visual: 'scout',
    behaviour: 'straight',
    sfx: { fire: null, advance: null },
    perFrame: { update: 'straight', collision: false },
    legacyMethod: 'tryFireNone',
    implemented: true,
    pattern: 'none',
  }),
  aimed: defineWeapon({
    id: 'aimed',
    description: 'Two-phase telegraphed aimed shot (Scout / march / Raider / swooper / sine-waver / looper); the Scout pellet accelerates over flight.',
    shotPattern: 'aimed',
    cadence: { intervalMs: 1125 },
    telegraph: { durationMs: TELEGRAPH_TELL_MS },
    visual: 'scout',
    behaviour: 'straight',
    sfx: { fire: 'playScoutFireSound', advance: 'playScoutAdvanceCue' },
    perFrame: { update: 'straight', collision: true },
    legacyMethod: 'tryFireAimedBullet',
    implemented: true,
    pattern: 'aimed',
  }),
  spread: defineWeapon({
    id: 'spread',
    description: 'Downward fan burst of shards (Diver).',
    shotPattern: 'spread',
    cadence: { intervalMs: 937.5 },
    telegraph: { durationMs: 0 },
    visual: 'diver',
    behaviour: 'straight',
    sfx: { fire: 'playDiverFireSound', advance: null },
    perFrame: { update: 'straight', collision: true },
    legacyMethod: 'tryFireSpreadBurst',
    implemented: true,
    pattern: 'spread',
  }),
  radial: defineWeapon({
    id: 'radial',
    description: 'Rotating full-circle radial burst (Tank): each volley spirals the ring phase.',
    shotPattern: 'radial',
    cadence: { intervalMs: 2437.5 },
    telegraph: { durationMs: 0 },
    visual: 'tank',
    behaviour: 'straight',
    sfx: { fire: 'playTankFireSound', advance: 'playTankAdvanceCue' },
    perFrame: { update: 'straight', collision: true },
    legacyMethod: 'tryFireRadialBurst',
    implemented: true,
    pattern: 'radial',
  }),
  'radial-bullets': defineWeapon({
    id: 'radial-bullets',
    description: 'Telegraphed radial burst with one spoke aimed at the target (Phaser).',
    shotPattern: 'radial',
    cadence: { intervalMs: 2062.5 },
    telegraph: { durationMs: TELEGRAPH_TELL_MS },
    visual: 'phaser',
    behaviour: 'straight',
    sfx: { fire: 'playPhaserFireSound', advance: 'playPhaserAdvanceCue' },
    perFrame: { update: 'straight', collision: true },
    legacyMethod: 'tryFireRadialBullets',
    implemented: true,
    pattern: 'radial-bullets',
  }),
  coordinated: defineWeapon({
    id: 'coordinated',
    description: 'Staggered coordinated burst volley: a short fan of aimed flecks spaced 2 × 16th steps apart (Swarm).',
    shotPattern: 'coordinated',
    cadence: { intervalMs: 1500 },
    telegraph: { durationMs: 0 },
    visual: 'swarm',
    behaviour: 'straight',
    sfx: { fire: 'playSwarmBurstSound', advance: null },
    perFrame: { update: 'straight', collision: true },
    legacyMethod: 'tryFireBurstBullet',
    implemented: true,
    pattern: 'coordinated',
  }),
  // Net-new weapon ids (epic AC2 slices). `minefield` shipped in
  // AH-0MXCCKHYY004C4PR, `seeker` in AH-0MXCCKIO3004O9HA and `laser` in
  // AH-0MXCCKJD8007AVNT.
  minefield: defineWeapon({
    id: 'minefield',
    description: 'Telegraphed deployment of armed, lingering proximity mines (AH-0MXCCKHYY004C4PR).',
    shotPattern: 'spread',
    cadence: { intervalMs: 2625 },
    telegraph: { durationMs: MINE_ARM_DELAY_MS },
    visual: 'mine',
    behaviour: 'mine',
    sfx: { fire: 'playDiverFireSound', advance: 'playTankAdvanceCue' },
    perFrame: { update: 'mine', collision: true },
    // No entity class implements a mine-fire body: the dedicated method name
    // is absent everywhere, so the shared dispatcher always resolves the
    // weapon through its own `construct` host (any archetype via config).
    legacyMethod: 'tryFireMinefield',
    implemented: true,
    pattern: 'minefield',
  }),
  seeker: defineWeapon({
    id: 'seeker',
    description: 'Telegraphed bounded-turn homing missile (AH-0MXCCKIO3004O9HA).',
    shotPattern: 'aimed',
    cadence: { intervalMs: 1875 },
    telegraph: { durationMs: SEEKER_TELL_MS },
    visual: 'seeker',
    behaviour: 'homing',
    sfx: { fire: 'playScoutFireSound', advance: 'playTankAdvanceCue' },
    perFrame: { update: 'homing', collision: true },
    // The Raider implements `tryFireSeeker` as a thin attack-run gate around
    // this weapon; any other archetype lacks the method and fires the weapon
    // directly through the shared `construct` host.
    legacyMethod: 'tryFireSeeker',
    implemented: true,
    pattern: 'seeker',
  }),
  laser: defineWeapon({
    id: 'laser',
    description: 'Telegraphed bounded-duration beam/hitscan (AH-0MXCCKJD8007AVNT).',
    shotPattern: 'radial',
    cadence: { intervalMs: 2062.5 },
    telegraph: { durationMs: LASER_TELL_MS },
    visual: 'laser',
    behaviour: 'beam',
    sfx: { fire: 'playPhaserFireSound', advance: 'playPhaserAdvanceCue' },
    perFrame: { update: 'beam', collision: true },
    // The Phaser implements `tryFireLaser` as a thin delegation (so it keeps
    // its own weapon-host SFX wiring); any other archetype lacks the method
    // and fires the weapon directly through the shared `construct` host.
    legacyMethod: 'tryFireLaser',
    implemented: true,
    pattern: 'laser',
  }),
};

/**
 * Resolves a weapon id to its definition. Unknown/custom/empty ids fall back
 * safely to the aimed definition (`DEFAULT_ENEMY_WEAPON_ID`).
 */
export function resolveEnemyWeapon(weaponId: string): EnemyWeaponDefinition {
  if (isValidEnemyWeaponId(weaponId)) {
    return ENEMY_WEAPON_REGISTRY[weaponId];
  }
  return ENEMY_WEAPON_REGISTRY[DEFAULT_ENEMY_WEAPON_ID];
}

/**
 * Fires a registered weapon once through the shared engine. Unknown ids and
 * registered-but-not-yet-implemented ids fall back safely to `aimed`.
 */
export function fireEnemyWeapon(
  weaponId: string,
  host: EnemyWeaponHost,
  now: number,
): EnemyWeaponBullet[] {
  const resolved = resolveEnemyWeapon(weaponId);
  const active = resolved.implemented
    ? resolved
    : resolveEnemyWeapon(DEFAULT_ENEMY_WEAPON_ID);
  return active.construct(host, now) as EnemyWeaponBullet[];
}

// ── Boss phase-pattern weapons ──────────────────────────────────────

/** Boss phase-pattern ids expressed through the shared weapon layer. */
export type BossWeaponPattern =
  | 'boss-spread'
  | 'boss-spiral'
  | 'boss-pulse'
  | 'boss-desperation'
  | 'boss-demonstrated';

/** Structural host the Boss supplies to the shared phase-pattern weapon layer. */
export interface BossWeaponHost {
  scene: Phaser.Scene;
  x: number;
  y: number;
  /** True while a phase telegraph is in progress (suppresses firing). */
  telegraphing: boolean;
  /** Shared volley gate: alive, shoot enabled, interval elapsed, probability. */
  shouldFire(now: number): boolean;
  bulletSpeed: number;
  /** Spiral rotation angle (rad); read and advanced by spiral patterns. */
  attackAngle: number;
  isDesperation: boolean;
  /** Current phase bullet tint (spiral pellet rim). */
  phaseTint: number;
  pulseWaveSpawn: boolean;
  spawnPulseWave(alpha: number): unknown;
  playerTargetX: number;
  playerTargetY: number;
  playFireSound(): void;
  markFired(now: number): void;
  bulletSize: number;
  bulletLifetime: number;
  bulletColor: number;
  demonstratedWeapon?: {
    readonly shape: BulletShape;
    readonly color: number;
    readonly length?: number;
    readonly speed: number;
    readonly offsets: readonly number[];
  } | null;
}

function bossBullet(
  host: BossWeaponHost,
  angle: number,
  speed: number,
  visual?: EnemyBulletVisual,
): EnemyWeaponBullet {
  return constructEnemyBullet({
    scene: host.scene,
    x: host.x,
    y: host.y,
    angle,
    vx: Math.cos(angle) * speed,
    vy: Math.sin(angle) * speed,
    lifetime: host.bulletLifetime,
    color: visual?.color ?? host.bulletColor,
    size: host.bulletSize,
    visual,
    includeRedraw: false,
  });
}

/**
 * Projects one Boss weapon volley (phase pattern or demonstration) through the
 * shared layer. The Boss entity owns the phase state machine and telegraph;
 * the projectile geometry, visual identity and volley SFX live here.
 */
export function constructBossWeaponVolley(
  pattern: BossWeaponPattern,
  host: BossWeaponHost,
  now: number,
): unknown[] {
  if (pattern === 'boss-demonstrated') {
    const weapon = host.demonstratedWeapon;
    if (weapon === null || weapon === undefined) return [];
    if (host.telegraphing) return [];
    if (!host.shouldFire(now)) return [];
    const visual: EnemyBulletVisual = {
      shape: weapon.shape,
      color: weapon.color,
      ...(weapon.length === undefined ? {} : { length: weapon.length }),
    };
    const heading = Math.PI / 2; // straight down, the shipped boss's aim
    const bullets: EnemyWeaponBullet[] = [];
    for (const offset of weapon.offsets) {
      bullets.push(bossBullet(host, heading + offset, weapon.speed, visual));
    }
    host.playFireSound();
    host.markFired(now);
    return bullets;
  }

  if (host.telegraphing) return [];
  if (!host.shouldFire(now)) return [];
  const speed = host.bulletSpeed;

  if (pattern === 'boss-spread') {
    const visual = resolveEnemyBulletVisual('boss-spread');
    if (visual.muzzle) {
      spawnEnemyMuzzleFlash(
        host.scene,
        host.x,
        host.y,
        Math.PI / 2,
        visual.muzzle,
      );
    }
    const bullets: EnemyWeaponBullet[] = [];
    const count = host.isDesperation ? 9 : 7;
    const spreadAngle = Math.PI * 0.6; // 108° total spread
    const startAngle = Math.PI / 2 + spreadAngle / 2;
    for (let i = 0; i < count; i++) {
      const t = i / (count - 1);
      const angle = startAngle - t * spreadAngle;
      bullets.push(bossBullet(host, angle, speed, visual));
    }
    host.playFireSound();
    host.markFired(now);
    return bullets;
  }

  if (pattern === 'boss-spiral') {
    const visual = resolveEnemyBulletVisual('boss-spiral');
    if (visual.muzzle) {
      spawnEnemyMuzzleFlash(host.scene, host.x, host.y, 0, {
        ...visual.muzzle,
        color: host.phaseTint,
      });
    }
    const bullets: EnemyWeaponBullet[] = [];
    const count = host.isDesperation ? 16 : 12;
    for (let i = 0; i < count; i++) {
      const angle = host.attackAngle + (Math.PI * 2 * i) / count;
      bullets.push(
        bossBullet(host, angle, speed, { ...visual, rimColor: host.phaseTint }),
      );
    }
    host.attackAngle += 0.3; // rotate the spiral next volley
    host.playFireSound();
    host.markFired(now);
    return bullets;
  }

  if (pattern === 'boss-pulse') {
    const visual = resolveEnemyBulletVisual('boss-pulse');
    const bullets: EnemyWeaponBullet[] = [];
    if (host.pulseWaveSpawn) {
      bullets.push(host.spawnPulseWave(0.4) as EnemyWeaponBullet);
    }
    if (visual.muzzle) {
      const dx = host.playerTargetX - host.x;
      const dy = host.playerTargetY - host.y;
      spawnEnemyMuzzleFlash(
        host.scene,
        host.x,
        host.y,
        Math.atan2(dy, dx),
        visual.muzzle,
      );
    }
    const aimCount = host.isDesperation ? 4 : 3;
    for (let i = 0; i < aimCount; i++) {
      const dx = host.playerTargetX - host.x;
      const dy = host.playerTargetY - host.y;
      const baseAngle = Math.atan2(dy, dx);
      const fanSpread = 0.2;
      const angle = baseAngle + (i - (aimCount - 1) / 2) * fanSpread;
      bullets.push(bossBullet(host, angle, speed, visual));
    }
    host.playFireSound();
    host.markFired(now);
    return bullets;
  }

  // boss-desperation: spread + spiral + aimed + pulse wave.
  const visual = resolveEnemyBulletVisual('boss-desperation');
  if (visual.muzzle) {
    spawnEnemyMuzzleFlash(host.scene, host.x, host.y, 0, visual.muzzle);
  }
  const bullets: EnemyWeaponBullet[] = [];

  // Layer 1: spread (5 bullets).
  const spreadCount = 5;
  const spreadAngle = Math.PI * 0.5;
  for (let i = 0; i < spreadCount; i++) {
    const t = i / (spreadCount - 1);
    const angle = Math.PI / 2 + spreadAngle / 2 - t * spreadAngle;
    bullets.push(bossBullet(host, angle, speed, visual));
  }

  // Layer 2: spiral (8 bullets).
  for (let i = 0; i < 8; i++) {
    const angle = host.attackAngle + (Math.PI * 2 * i) / 8 + Math.PI / 8;
    bullets.push(bossBullet(host, angle, speed, visual));
  }
  host.attackAngle += 0.5;

  // Layer 3: aimed shot.
  const dx = host.playerTargetX - host.x;
  const dy = host.playerTargetY - host.y;
  const aimAngle = Math.atan2(dy, dx);
  bullets.push(bossBullet(host, aimAngle, speed, visual));

  // Pulse wave (native-resolution stroked ring — see Boss._spawnPulseWave).
  if (host.pulseWaveSpawn) {
    bullets.push(host.spawnPulseWave(0.5) as EnemyWeaponBullet);
  }

  host.playFireSound();
  host.markFired(now);
  return bullets;
}
