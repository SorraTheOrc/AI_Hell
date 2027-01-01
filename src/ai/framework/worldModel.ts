/**
 * Bot world model / predictor layer.
 *
 * This module is the **prediction** half of the bot framework, deliberately
 * separated from goal selection and behaviour execution so it can be tested
 * in isolation (AC3). It derives a decision-oriented view of a read-only
 * `BotSnapshot`:
 *
 * - **positions / velocities** — the live enemy, asteroid, mineral, drop,
 *   bullet and boss sets, partitioned and filtered for dead entries;
 *   hazards also carry an optional **bot-side velocity estimate**
 *   (AH-0MVI4QDN90037DIN) and a **fitted turn rate** (curvature,
 *   AH-0MWM0C7ZR001YJRE) supplied by the hazard-motion tracker, plus the
 *   enemy's **movement class** (AH-0MWM0C6OW006G5SE), so a consumer can
 *   predict a curving/diving/patrolling hazard rather than a straight line;
 * - **incoming-fire prediction** — for every in-flight enemy bullet (and
 *   every enemy inside a fire *tell*, whose shot is not spawned yet) the
 *   predicted closest approach to the player: time-to-closest, closest
 *   distance, whether it is closing, and whether it will pass within the
 *   threat radius.
 *
 * It is a **pure function** of the snapshot, tunables and the supplied hazard
 * velocity lookup — no memory, no wall clock — so a prediction is exactly
 * reproducible from its inputs. Goals and behaviours consume the resulting
 * {@link BotWorld}; they never re-derive geometry themselves.
 *
 * @module src/ai/framework/worldModel
 */

import type {
  BotBoss,
  BotDrop,
  BotEnemy,
  BotMineral,
  BotPlayer,
  BotSnapshot,
} from '../botSnapshot';
import type { EnemyMovementClass } from '../../core/configTypes';
import type { BotContent } from './content';
import {
  isAnchoredArcArchetype,
  isAnchoredHazardArchetype,
  resolveEnemyMovementClass,
} from './enemyMovementClass';
import { BOSS_HAZARD_KEY, enemyHazardKey } from './hazardVelocity';
import { wrappedAxisDelta, wrappedDistance } from '../../utils/wrapGeometry';
import { routeAxisDelta } from './wrapGeometry';

/** A plain 2-D point used by the derived world view. */
export interface BotWorldPoint {
  readonly x: number;
  readonly y: number;
}

/**
 * A hazard point with the identity and bot-side velocity estimate the
 * predictive hazard-collision test needs (AH-0MVI4QDN90037DIN · AC2).
 *
 * `vx`/`vy` are absent when no estimate exists (the hazard is then treated as
 * stationary, reproducing today's positional behaviour); `id` is present on
 * enemy/asteroid hazards and absent on the boss.
 *
 * `movementClass` is present on **every** hazard (AH-0MWM0C6OW006G5SE): the
 * class the snapshot resolved from the archetype, or `roamer` for an unknown
 * one. The boss resolves to `formation` (its snapshot carries no archetype and
 * the CSV ships it as a formation).
 *
 * `curvature` is present on **every** hazard (AH-0MWM0C7ZR001YJRE · AC3): the
 * fitted turn rate (rad/s) from the bot-side motion tracker, and exactly `0`
 * for a straight-line hazard, a stationary hazard, a cold-start hazard or when
 * no motion estimate was supplied.
 */
export interface BotHazardPoint extends BotWorldPoint {
  /** Stable bot-side enemy id (absent on the boss). */
  readonly id?: number;
  /** Estimated velocity (px/s) from the bot-side tracker, when available. */
  readonly vx?: number;
  readonly vy?: number;
  /**
   * Fitted turn rate (rad/s) from the bot-side tracker; `0` when the hazard is
   * stationary/straight, the history is insufficient, or no estimate was
   * supplied.
   */
  readonly curvature: number;
  /** The hazard's movement class (AH-0MWM0C6OW006G5SE). */
  readonly movementClass: EnemyMovementClass;
  /**
   * True when the hazard is a **free-path** archetype
   * (AH-0MYAIN37B0072UMH): its motion is a bounded shape about its spawn
   * anchor, so the class model's straight-line drift prediction is wrong for
   * it even though its `movementClass` stays `formation`. Omitted (falsy) for
   * every drifting, tethered or self-driven hazard.
   */
  readonly anchored?: boolean;
  /**
   * True when the anchored archetype's motion is one the fitted-arc model
   * describes well (the Phaser's orbit and the Swarm's spiral — see
   * `ANCHORED_ARC_ARCHETYPES` in `enemyMovementClass.ts`). The predictor uses
   * `advanceAnchoredHazardMotion` only for these, so an anchored hazard whose
   * shape the arc mispredicts (the Sine Waver's weave) keeps the class model
   * byte-identical.
   */
  readonly anchoredArc?: boolean;
  /**
   * Whether the hazard crosses the arena seams. Omitted means the documented
   * default `true`; only an explicit `false` (a bounded archetype such as
   * `march`) marks the hazard as measured on the raw route
   * (AH-0MXROBKRU0035UDM).
   */
  readonly wrapAware?: boolean;
}

/**
 * A hazard's fitted motion as supplied by the bot-side tracker: velocity
 * (px/s) plus an optional fitted turn rate (rad/s). This is the read-only
 * view of the tracker's reused `HazardMotionVector`; omitting `curvature`
 * leaves the hazard point's curvature `0`.
 */
export interface BotHazardMotion extends BotWorldPoint {
  /** Fitted turn rate (rad/s); absent/`0` when unknown or straight. */
  readonly curvature?: number;
}

/** Tunables for the world model / predictor. */
export interface BotWorldTunables {
  /** Look-ahead window (seconds) for incoming-fire prediction. */
  horizon: number;
  /**
   * Separation (px) within which a predicted shot counts as a threat — the
   * radius of the ship's "hit bubble".
   */
  threatRadius: number;
  /**
   * Assumed enemy-bullet speed (px/s) used to model the shot an enemy inside
   * a fire tell is about to fire (its actual bullet does not exist yet).
   */
  assumedBulletSpeed: number;
  /**
   * Playfield width (px) of the four-edge wrap model. Prediction runs on the
   * torus, so a shot arriving across a seam is measured along the wrapped
   * route (AH-0MVT2W2D9002BOHO).
   */
  playfieldWidth: number;
  /** Playfield height (px) of the four-edge wrap model. */
  playfieldHeight: number;
  /**
   * Threat-weighted enemy count that counts as a fully saturated screen for
   * the `threatPressure` signal (AH-0MWXMI93200916Z7 · AC3). At or above this
   * many threat-weighted live enemies the pressure is `1`; the signal falls
   * linearly to `0` as the screen thins. A non-positive value treats any live
   * enemy as fully saturating.
   */
  threatPressureEnemyCount: number;
  /**
   * Threat pressure contributed by a live boss (AH-0MWXMI93200916Z7 · AC3),
   * in `[0, 1]`. The boss is not in the enemy list, so its presence is added
   * as its own term; `0` ignores the boss.
   */
  threatPressureBossPort: number;
}

/** Default world-model tunables (mirror the decision layer's defaults). */
export const BOT_WORLD_TUNABLES: BotWorldTunables = {
  horizon: 0.9,
  threatRadius: 55,
  assumedBulletSpeed: 200,
  playfieldWidth: 960,
  playfieldHeight: 540,
  threatPressureEnemyCount: 6,
  threatPressureBossPort: 1,
};

/**
 * The boss's expanding Phase-3 pulse ring, modelled as a hazard
 * (AH-0MX2HTNV3004IKEV · AC3).
 *
 * The ring grows outward from a fixed centre at `speed`. The wave front is a
 * thin shell at `radius`; the ship is **inside** it when its distance to the
 * centre is below the radius (the front has already passed) and **outside** it
 * when the front is still approaching. Only a **harmful** front approaching the
 * ship inside the look-ahead horizon is a threat; the shipped visual-only ring
 * (`harmful: false`) is classified but never threatens, so behaviour is
 * unchanged until AH-0MX35D7AI006ZMUA makes it lethal.
 */
export interface BotPulseHazard {
  /** Ring centre (px). */
  readonly x: number;
  readonly y: number;
  /** Current ring radius (px). */
  readonly radius: number;
  /** Outward growth speed (px/s). */
  readonly speed: number;
  /** Whether contact with the front deals damage. */
  readonly harmful: boolean;
  /** Ship distance (px) to the ring centre, on the torus. */
  readonly shipDistance: number;
  /** Whether the ship is outside the ring (the front is still ahead). */
  readonly outside: boolean;
  /**
   * Seconds until the front reaches the ship's radius: `(shipDistance - radius)
   * / speed` while outside; `Infinity` when inside, stationary or inactive.
   */
  readonly timeToFront: number;
  /** Whether a harmful front will reach the ship inside the horizon. */
  readonly threatens: boolean;
}

/** A predicted incoming shot and its threat to the player. */
export interface IncomingFireThreat {
  /** Where the shot is (or will be) fired from. */
  readonly source: BotWorldPoint;
  /** The shot's velocity (px/s); estimated for a fire-tell shot. */
  readonly velocity: BotWorldPoint;
  /** Time (s) until closest approach, clamped to `[0, horizon]`. */
  readonly timeToClosest: number;
  /** Predicted player-shot separation (px) at closest approach. */
  readonly closestDistance: number;
  /** Whether the shot is currently closing on the player. */
  readonly closing: boolean;
  /** Whether the closest approach is inside `threatRadius`. */
  readonly threatens: boolean;
}

/**
 * The run's lifecycle phase, derived from the snapshot's wave state
 * (AH-0MX8U1UHA008Y0OQ).
 *
 * The activity work established that an empty screen — between waves, during
 * the transition pause, while the wave's enemies are still growing in the
 * wormhole — is the only window in which none of the three activities
 * (collect minerals, collect power-ups, shoot enemies) is possible. The bot is
 * still expected to *do something* there, and which something it does depends
 * on where the run is in its lifecycle. This state is that phase.
 *
 * It is a pure function of snapshot fields only (`wave.active`,
 * `wave.timeRemaining`, `wave.spawning`), so no scene-only data is reached
 * into from the AI layer; a source that reports no wave at all (the headless
 * skirmish, older gym fixtures) is simply *not reported*, which keeps the
 * pre-change centre drift.
 */
export interface BotLifecycleState {
  /** Whether the snapshot reports a run lifecycle at all (`wave !== null`). */
  readonly reported: boolean;
  /** Whether the timed wave clock is running (`wave.active`). */
  readonly waveActive: boolean;
  /** Seconds left on the wave clock (0 when no timed wave). */
  readonly waveTimeRemaining: number;
  /** Whether the wave's enemies are still emerging from the wormhole. */
  readonly spawning: boolean;
  /**
   * Whether the run is in a **lifecycle gap**: a wave is reported, and either
   * its clock is not running (inter-wave / the wave-and-level transition
   * pause) or its enemies are still growing in the wormhole (the spawn
   * window). Nothing being actionable is the caller's check — this is purely
   * the phase.
   */
  readonly gap: boolean;
}

/**
 * The derived, decision-oriented world view. Built once per decision tick by
 * {@link buildBotWorld} and handed to goals/behaviours read-only.
 */
export interface BotWorld {
  /** The player, or `null` when there is no ship. */
  readonly player: BotPlayer | null;
  /** Every enemy/asteroid, including dead entries (as in the snapshot). */
  readonly enemies: readonly BotEnemy[];
  /** Live non-asteroid enemies and the live boss as points. */
  readonly liveEnemies: readonly BotEnemy[];
  /** Live asteroids as points. */
  readonly liveAsteroids: readonly BotEnemy[];
  /** Live mineral collectables. */
  readonly minerals: readonly BotMineral[];
  /** Live power-up drops. */
  readonly drops: readonly BotDrop[];
  /** The live boss, or `null`. */
  readonly boss: BotBoss | null;
  /** Every alive hazard (live enemies + boss) as points, with velocity estimates. */
  readonly hazards: readonly BotHazardPoint[];
  /** Predicted incoming shots (bullets plus fire-tell shots). */
  readonly incomingFire: readonly IncomingFireThreat[];
  /** The boss pulse ring modelled as a hazard, or `null` when none in flight. */
  readonly pulse: BotPulseHazard | null;
  /** Distance (px) to the nearest live non-asteroid enemy, or `Infinity`. */
  readonly nearestEnemyDistance: number;
  /** Timed-wave pressure in `[0, 1]` (`0` when no timed wave is running). */
  readonly wavePressure: number;
  /**
   * Enemy **strength** pressure in `[0, 1]`: a content-`threat`-weighted
   * measure of the live screen (plus a live boss), independent of the wave
   * clock (AH-0MWXMI93200916Z7 · AC3). It rises as a threat-heavy screen
   * gathers and falls as the screen thins, so the `engage-enemy` primary can
   * raise its diversion bar while the screen is genuinely strong.
   */
  readonly threatPressure: number;
  /**
   * Whether the ship's reverse thruster is enabled (AH-0MV1J0OHP0072XA5).
   * Behaviours use it to gate reverse-thrust intents (AC4).
   */
  readonly reverseEnabled: boolean;
  /**
   * The run's lifecycle phase, derived from the snapshot's wave state
   * (AH-0MX8U1UHA008Y0OQ). The idle posture reads this, never the raw scene.
   */
  readonly lifecycle: BotLifecycleState;
}

/**
 * Thin stateful wrapper around {@link buildBotWorld} for callers that want an
 * injectable world-model "layer" object rather than the raw pure function.
 * It holds only tunables (no state), so it stays deterministic.
 */
export class BotWorldModel {
  private readonly tunables: Partial<BotWorldTunables>;
  private readonly content: BotContent | undefined;

  constructor(
    tunables: Partial<BotWorldTunables> = {},
    content?: BotContent,
  ) {
    this.tunables = tunables;
    this.content = content;
  }

  /** Derives the world view for `snapshot`. */
  observe(snapshot: BotSnapshot): BotWorld {
    return buildBotWorld(snapshot, this.tunables, this.content);
  }
}

/**
 * Derives a {@link BotWorld} from a read-only snapshot. Pure and
 * deterministic: the same snapshot and tunables always yield an equal world.
 *
 * @param snapshot — the read-only game state.
 * @param tunableOverrides — optional partial override of
 *   {@link BOT_WORLD_TUNABLES}.
 * @param content — optional content registry whose `asteroidLike` profile
 *   decides the asteroid partition (AC1). When omitted, the legacy
 *   `archetype === 'asteroid'` convention is preserved so direct callers are
 *   unaffected.
 * @param hazardVelocities — optional bot-side motion lookup (keyed by
 *   {@link enemyHazardKey} / {@link BOSS_HAZARD_KEY}, as produced by
 *   `trackHazardVelocities`) carried onto each hazard point
 *   (AH-0MVI4QDN90037DIN); its fitted turn rate is carried as the hazard's
 *   `curvature` (AH-0MWM0C7ZR001YJRE · AC3). Omitting it leaves every hazard
 *   stationary, so positional behaviour is unchanged.
 */
export function buildBotWorld(
  snapshot: BotSnapshot,
  tunableOverrides?: Partial<BotWorldTunables>,
  content?: BotContent,
  hazardVelocities?: ReadonlyMap<string, BotHazardMotion>,
): BotWorld {
  const tunables: BotWorldTunables = {
    ...BOT_WORLD_TUNABLES,
    ...(tunableOverrides ?? {}),
  };
  const player = snapshot.player;
  const isAsteroidLike = (archetype: string): boolean =>
    content ? content.isAsteroidLike(archetype) : archetype === 'asteroid';

  const liveEnemies: BotEnemy[] = [];
  const liveAsteroids: BotEnemy[] = [];
  const hazards: BotHazardPoint[] = [];
  const hazardPoint = (
    x: number,
    y: number,
    key: string | null,
    movementClass: EnemyMovementClass,
    id?: number,
    wrapAware = true,
    anchored = false,
    anchoredArc = false,
  ): BotHazardPoint => {
    const motion = key === null ? undefined : hazardVelocities?.get(key);
    return {
      x,
      y,
      movementClass,
      curvature: motion?.curvature ?? 0,
      ...(id !== undefined ? { id } : {}),
      ...(wrapAware ? {} : { wrapAware: false }),
      ...(anchored ? { anchored: true } : {}),
      ...(anchoredArc ? { anchoredArc: true } : {}),
      ...(motion && (motion.x !== 0 || motion.y !== 0)
        ? { vx: motion.x, vy: motion.y }
        : {}),
    };
  };
  for (const enemy of snapshot.enemies) {
    if (!enemy.alive) continue;
    if (isAsteroidLike(enemy.archetype)) {
      liveAsteroids.push(enemy);
    } else {
      liveEnemies.push(enemy);
    }
    hazards.push(
      hazardPoint(
        enemy.x,
        enemy.y,
        enemy.id !== undefined ? enemyHazardKey(enemy.id) : null,
        enemy.movementClass ?? resolveEnemyMovementClass(enemy.archetype),
        enemy.id,
        content ? content.isWrapAware(enemy.archetype) : true,
        isAnchoredHazardArchetype(enemy.archetype),
        isAnchoredArcArchetype(enemy.archetype),
      ),
    );
  }
  const boss =
    snapshot.boss && snapshot.boss.alive ? snapshot.boss : null;
  if (boss) {
    // The boss snapshot carries no archetype; the CSV ships `boss` as a
    // `formation` enemy, so its hazard is classed the same way.
    hazards.push(
      hazardPoint(boss.x, boss.y, BOSS_HAZARD_KEY, 'formation'),
    );
  }

  return {
    player,
    enemies: snapshot.enemies,
    liveEnemies,
    liveAsteroids,
    minerals: snapshot.minerals,
    drops: snapshot.drops,
    boss,
    hazards,
    incomingFire: predictIncomingFire(snapshot, tunables),
    pulse: buildPulseHazard(snapshot, tunables),
    nearestEnemyDistance: player
      ? nearestDistance(
          player,
          snapshot.enemies.filter(
            (enemy) => enemy.alive && !isAsteroidLike(enemy.archetype),
          ),
          { width: tunables.playfieldWidth, height: tunables.playfieldHeight },
          content
            ? (enemy) => content.isWrapAware(enemy.archetype)
            : undefined,
        )
      : Number.POSITIVE_INFINITY,
    wavePressure: computeWavePressure(snapshot),
    lifecycle: resolveLifecycleState(snapshot),
    threatPressure: computeThreatPressure(
      liveEnemies,
      boss,
      content,
      tunables,
    ),
    reverseEnabled: snapshot.reverseEnabled ?? false,
  };
}

/**
 * Models the boss's live pulse ring as a hazard (AH-0MX2HTNV3004IKEV · AC3).
 *
 * Pure and deterministic: the same snapshot and tunables always yield an
 * equal result. Returns `null` when no pulse wave is in flight or there is no
 * player. The ring is measured on the four-edge wrap model, so a centre that
 * sits across a seam is a few pixels away along the wrapped route.
 *
 * The edge cases mirror the physics: with the ship inside the ring
 * (`shipDistance < radius`) the front has already passed, so nothing is
 * ahead; with a stationary ring or no growth the front never advances, so it
 * never threatens; and a harmless ring is classified (centre/radius/growth)
 * but never threatens.
 *
 * @param snapshot — the read-only game state.
 * @param tunables — the resolved world-model tunables.
 */
export function buildPulseHazard(
  snapshot: BotSnapshot,
  tunables: BotWorldTunables,
): BotPulseHazard | null {
  const pulse = snapshot.boss?.pulse;
  const player = snapshot.player;
  if (!pulse || !player) return null;

  const shipDistance = Math.hypot(
    wrappedAxisDelta(player.x, pulse.x, tunables.playfieldWidth),
    wrappedAxisDelta(player.y, pulse.y, tunables.playfieldHeight),
  );
  const outside = shipDistance >= pulse.radius;
  const timeToFront =
    outside && pulse.speed > 0
      ? (shipDistance - pulse.radius) / pulse.speed
      : Number.POSITIVE_INFINITY;
  const threatens =
    pulse.harmful &&
    outside &&
    Number.isFinite(timeToFront) &&
    timeToFront <= tunables.horizon;

  return {
    x: pulse.x,
    y: pulse.y,
    radius: pulse.radius,
    speed: pulse.speed,
    harmful: pulse.harmful,
    shipDistance,
    outside,
    timeToFront,
    threatens,
  };
}

/**
 * Predicts every incoming shot that could reach the player within the
 * look-ahead horizon. Pure and testable in isolation (AC3).
 *
 * In-flight enemy bullets are classified directly. An enemy inside a fire
 * *tell* has not fired yet, so its shot is estimated as a straight line from
 * the enemy toward the player's current position at `assumedBulletSpeed` —
 * best-effort, matching the legacy decision layer's tell handling.
 *
 * All geometry is measured on the four-edge wrap model (the torus), so a shot
 * that will arrive across a seam is predicted on its wrapped route rather
 * than on a raw line that starts most of a playfield away
 * (AH-0MVT2W2D9002BOHO).
 *
 * @param snapshot — the read-only game state.
 * @param tunableOverrides — optional partial override of
 *   {@link BOT_WORLD_TUNABLES}.
 */
export function predictIncomingFire(
  snapshot: BotSnapshot,
  tunableOverrides?: Partial<BotWorldTunables>,
): readonly IncomingFireThreat[] {
  const tunables: BotWorldTunables = {
    ...BOT_WORLD_TUNABLES,
    ...(tunableOverrides ?? {}),
  };
  const player = snapshot.player;
  if (!player) return [];

  const threats: IncomingFireThreat[] = [];

  for (const bullet of snapshot.enemyBullets) {
    threats.push(
      classifyShot(
        player,
        bullet.x,
        bullet.y,
        bullet.vx,
        bullet.vy,
        tunables,
      ),
    );
  }

  for (const enemy of snapshot.enemies) {
    if (!enemy.alive || enemy.isTelling !== true) continue;
    // The tell is an aimed shot: model it along the shortest wrapped route
    // from the enemy to the player, so a tell that will fire across the seam
    // is classified as threatening (AH-0MVT2W2D9002BOHO).
    const dx = wrappedAxisDelta(
      enemy.x,
      player.x,
      tunables.playfieldWidth,
    );
    const dy = wrappedAxisDelta(
      enemy.y,
      player.y,
      tunables.playfieldHeight,
    );
    const len = Math.hypot(dx, dy) || 1;
    threats.push(
      classifyShot(
        player,
        enemy.x,
        enemy.y,
        (dx / len) * tunables.assumedBulletSpeed,
        (dy / len) * tunables.assumedBulletSpeed,
        tunables,
      ),
    );
  }

  return threats;
}

/**
 * Classifies one shot against the player: mutual (player plus shot) motion,
 * time of closest approach, separation at that time, and threat.
 */
function classifyShot(
  player: BotPlayer,
  sourceX: number,
  sourceY: number,
  shotVx: number,
  shotVy: number,
  tunables: BotWorldTunables,
): IncomingFireThreat {
  // Relative position of the shot with respect to the player, measured on the
  // torus: a bullet just outside one edge is a few pixels away along the
  // wrapped route, not ~a playfield width away on the raw line
  // (AH-0MVT2W2D9002BOHO). Relative velocity is a rate, so it is not wrapped.
  const rx = wrappedAxisDelta(player.x, sourceX, tunables.playfieldWidth);
  const ry = wrappedAxisDelta(player.y, sourceY, tunables.playfieldHeight);
  const rvx = shotVx - player.vx;
  const rvy = shotVy - player.vy;
  const denom = rvx * rvx + rvy * rvy;
  const dot = rx * rvx + ry * rvy;

  let timeToClosest = 0;
  if (denom > 1e-9) {
    timeToClosest = -dot / denom;
    if (timeToClosest < 0) timeToClosest = 0;
    if (timeToClosest > tunables.horizon) {
      timeToClosest = tunables.horizon;
    }
  }

  const cx = rx + rvx * timeToClosest;
  const cy = ry + rvy * timeToClosest;
  const closestDistance = Math.hypot(cx, cy);

  return {
    source: { x: sourceX, y: sourceY },
    velocity: { x: shotVx, y: shotVy },
    timeToClosest,
    closestDistance,
    closing: dot < 0,
    threatens: closestDistance <= tunables.threatRadius,
  };
}

/** Distance from `from` to the nearest of `points`, or `Infinity`.
 *
 * Measured on the torus, so an enemy just across a seam counts as near
 * (AH-0MVT2W10L003VV1U).
 */
function nearestDistance<T extends BotWorldPoint>(
  from: BotWorldPoint,
  points: readonly T[],
  world?: { readonly width: number; readonly height: number },
  wrapAware?: (point: T) => boolean,
): number {
  let nearest = Number.POSITIVE_INFINITY;
  for (const point of points) {
    const aware = wrapAware ? wrapAware(point) : true;
    const d = world
      ? Math.hypot(
          routeAxisDelta(from.x, point.x, aware, world.width),
          routeAxisDelta(from.y, point.y, aware, world.height),
        )
      : Math.hypot(point.x - from.x, point.y - from.y);
    if (d < nearest) nearest = d;
  }
  return nearest;
}

/**
 * Wave pressure in `[0, 1]`: `0` at the start of a timed wave rising to `1`
 * as the wave time-limit approaches (survivors then carry over). No timed
 * wave (boss, transition, between waves) → `0`.
 */
function computeWavePressure(snapshot: BotSnapshot): number {
  const wave = snapshot.wave;
  if (!wave || !wave.active || wave.timeLimit <= 0) return 0;
  const pressure = 1 - wave.timeRemaining / wave.timeLimit;
  return pressure < 0 ? 0 : pressure > 1 ? 1 : pressure;
}

/**
 * Derives the run's lifecycle phase from the snapshot's wave state
 * (AH-0MX8U1UHA008Y0OQ). Pure: the same snapshot always yields the same state.
 *
 * - **no wave reported** (`snapshot.wave === null`, e.g. the headless skirmish)
 *   → `reported: false`, no gap. The idle posture keeps the pre-change centre
 *   drift, so nothing that predates the lifecycle work changes behaviour.
 * - **wave clock not running** (inter-wave, the wave/level transition pause,
 *   the boss transition) → a gap.
 * - **wave clock running while enemies are still growing in the wormhole**
 *   (`wave.spawning`, the spawn window) → a gap as well: the wave exists but
 *   its enemies are not on the field yet.
 * - **wave clock running, nothing spawning** → the normal wave, no gap.
 */
export function resolveLifecycleState(
  snapshot: BotSnapshot,
): BotLifecycleState {
  const wave = snapshot.wave;
  if (!wave) {
    return {
      reported: false,
      waveActive: false,
      waveTimeRemaining: 0,
      spawning: false,
      gap: false,
    };
  }
  const waveActive = wave.active === true;
  const spawning = wave.spawning === true;
  return {
    reported: true,
    waveActive,
    waveTimeRemaining: Number.isFinite(wave.timeRemaining)
      ? wave.timeRemaining
      : 0,
    spawning,
    // A spawn window counts even while the clock runs: the enemies are not on
    // the field yet, so the screen can be genuinely empty.
    gap: spawning || !waveActive,
  };
}

/**
 * The four quadrant centres of the playfield — the deterministic candidates
 * for the region the next wave will spawn in (AH-0MX8U1UHA008Y0OQ).
 *
 * The scene's `placeWavePortal` opens each wave's wormhole at the in-bounds
 * point with the **greatest clearance** from the ship and its projected
 * trajectory, so the region the next wave most plausibly appears in is the one
 * farthest from the ship. Sampling the four quadrant centres (a fixed lattice,
 * so the estimate is reproducible) gives the AI layer a spawn-region estimate
 * that needs no scene-only data: the snapshot's player position and the
 * playfield size already in the tunables are enough.
 *
 * The order is fixed (NW, NE, SW, SE) so an exact tie always resolves the same
 * way.
 */
export function spawnRegionCandidates(
  width: number,
  height: number,
): readonly BotWorldPoint[] {
  const quarters: readonly BotWorldPoint[] = [
    { x: width * 0.25, y: height * 0.25 },
    { x: width * 0.75, y: height * 0.25 },
    { x: width * 0.25, y: height * 0.75 },
    { x: width * 0.75, y: height * 0.75 },
  ];
  return quarters;
}

/**
 * The next spawn region: the quadrant centre farthest (wrapped) from the ship
 * (AH-0MX8U1UHA008Y0OQ). See {@link spawnRegionCandidates} for why "farthest"
 * is the estimate and for the max-clearance rule it mirrors.
 *
 * Deterministic: a fixed candidate order, and the first candidate wins a tie,
 * so the same snapshot always names the same region.
 *
 * @param player — the ship position (snapshot data).
 * @param field — the playfield size (already on the bot tunables).
 */
export function farthestSpawnRegion(
  player: BotWorldPoint,
  field: { readonly width: number; readonly height: number },
): BotWorldPoint {
  const candidates = spawnRegionCandidates(field.width, field.height);
  const wrapWorld = { width: field.width, height: field.height };
  let best = candidates[0];
  let bestDistance = wrappedDistance(player, best, wrapWorld);
  for (const candidate of candidates.slice(1)) {
    const distance = wrappedDistance(player, candidate, wrapWorld);
    if (distance > bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  }
  return best;
}

/**
 * Enemy **strength** pressure in `[0, 1]` (AH-0MWXMI93200916Z7 · AC3).
 *
 * A content-`threat`-weighted count of the live enemies, normalised by
 * `threatPressureEnemyCount`, with the live boss added as its own term
 * (`threatPressureBossPort`). It is deliberately **independent of the wave
 * clock**: a threat-heavy formation raises it even with plenty of time left,
 * and a thinning screen lowers it so the existing `diversionOpportunity`
 * relaxation can take over. Pure and deterministic — no clock, no randomness,
 * no per-tick state.
 *
 * Enemies are passed already partitioned into combat targets (asteroids are
 * excluded by the caller), so an obstacle never counts as a threat. `content`
 * is optional: without it every enemy counts at the neutral threat weight of
 * `1`, which keeps direct world-model callers deterministic and testable.
 *
 * @param liveEnemies — the live non-asteroid enemies.
 * @param boss — the live boss, or `null`.
 * @param content — the content registry that resolves each enemy's `threat`.
 * @param tunables — world tunables that bound/weight the signal.
 */
export function computeThreatPressure(
  liveEnemies: readonly BotEnemy[],
  boss: BotBoss | null,
  content: BotContent | undefined,
  tunables: BotWorldTunables,
): number {
  let weighted = 0;
  for (const enemy of liveEnemies) {
    weighted += content ? content.resolveEnemy(enemy.archetype).threat : 1;
  }
  const normaliser = tunables.threatPressureEnemyCount;
  const enemyPressure =
    normaliser > 0 ? clamp01(weighted / normaliser) : weighted > 0 ? 1 : 0;
  const bossPressure = boss ? clamp01(tunables.threatPressureBossPort) : 0;
  return clamp01(Math.max(enemyPressure, bossPressure));
}

/** Clamps a number into `[0, 1]`. */
function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}
