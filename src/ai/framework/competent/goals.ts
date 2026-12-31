/**
 * Goal content for the structured competent bot
 * (AH-0MUY08WX3000ZEVO, AC1; content-adaptive in AH-0MUY08X98002TRHT).
 *
 * Goals are **data** registered by id; the framework core never switches on
 * them. Each goal scores the current view (`utility`) and knows when its
 * premise no longer holds (`isValid`) or when it is done (`isAchieved`); the
 * {@link BotBrain}'s commitment mechanism applies the hysteresis.
 *
 * ## Content adaptivity (AH-0MUY08X98002TRHT)
 *
 * The engagement bands are not hard-coded to "enemies" and "asteroids":
 * each enemy archetype's registered
 * {@link EnemyContentProfile.threat} scales its proximity score and its
 * `asteroidLike` flag is what the world model uses to partition it. Drop
 * utility likewise scales with the registered
 * {@link DropContentProfile.value}, so a new power-up/weapon is a config
 * entry (AC2/AC3).
 *
 * ## Priority order
 *
 * Utilities are separated into bands so the operator's order
 * (minerals > power-ups > enemies > asteroids) is structural, with survival
 * as an urgent hard-constraint band above them and reposition as the idle
 * fallback below:
 *
 * | Band          | Range (default) | Goal id            |
 * |---------------|-----------------|--------------------|
 * | survival      | 10 – 15         | `survive`          |
 * | secure-life   | 6.0 – 6.5       | `secure-life`      |
 * | boss          | 5.0 – 5.5       | `engage-boss`      |
 * | minerals      | 4.0 – 4.5       | `collect-mineral`  |
 * | power-ups     | 3.0 – 3.75      | `collect-powerup`  |
 * | enemies       | 2.0 – 2.75      | `engage-enemy`     |
 * | asteroids     | 1.0 – 1.5       | `engage-asteroid`  |
 * | patrol        | 0.1             | `patrol`           |
 * | drift         | 0.1             | `reposition`       |
 *
 * The `patrol` and `reposition` bands are the two **idle fallbacks** and are
 * mutually exclusive: `reposition` is the **centre drift** and is only valid
 * while nothing is actionable and the snapshot reports no run-lifecycle gap;
 * `patrol` is the **spawn-region sweep** and is valid only while nothing is
 * actionable *and* the run is in a lifecycle gap (between waves, the
 * transition pause, or the wormhole spawn window)
 * (AH-0MX8U1UHA008Y0OQ). So a reachable target always outranks both and the
 * bot never idles with something worth doing (AH-0MX8U1T4T006UYOG · AC1),
 * while an empty screen inside a lifecycle gap still has a purpose: close on
 * the next spawn region (AC1/AC2).
 *
 * ## Lifecycle posture precedence (AH-0MX8U1UHA008Y0OQ)
 *
 * While no enemy, mineral or power-up is actionable, {@link
 * resolveLifecyclePosture} states the posture once, in this order:
 *
 * 1. **sweep** — a leftover pickup (or any objective) is still on the field,
 *    so the collection goals own the tick and the bot flies to the nearest
 *    leftover mineral or power-up wherever it is;
 * 2. **patrol** — the screen is empty and the snapshot reports a lifecycle gap
 *    (`wave.active` false, or `wave.spawning`), so the bot sweeps toward the
 *    next spawn region (the quadrant with the greatest clearance from the
 *    ship — the rule the scene's `placeWavePortal` uses);
 * 3. **drift** — neither applies (e.g. a source that reports no wave at all,
 *    such as the headless skirmish), so the pre-change centre drift stands.
 *
 * A nearer target scores higher *within* its band, but the span
 * (`prioritySpan`) is smaller than the gap between bands, so a closer
 * lower-priority target can never outrank a higher-priority one. Survival is
 * only valid while there is an urgent threat, so the bot does not spend the
 * whole run "surviving". The `secure-life` band is only valid while the ship
 * is below its life cap and a live Extra Life drop is on screen, so it never
 * competes at the cap (AH-0MV03GXZQ00801T4).
 *
 * ## Two-layer objectives (AH-0MWJ1680Z001QYV2)
 *
 * The bands above decide the *ordering*; the two-layer model decides which
 * goals are **primary** (sticky, standing: survival, secure-life, boss,
 * engage-enemy, reposition — survival/secure-life/boss are **hard** primaries
 * that block diversion) and which are **secondary** (opportunistic diversions:
 * collect-mineral, collect-powerup, engage-asteroid). A secondary only
 * interrupts the primary when its `diversionPayoff` clears the diversion
 * threshold and the primary is not urgent, then hands control back to the
 * suspended primary. A lone gold mineral or ordinary power-up therefore never
 * disrupts the primary by presence alone. Mineral utility is value-aware
 * (red over yellow) via `mineralValueWeight`, and the mineral and power-up
 * diversion payoffs share `opportunisticDiversionPayoff`, which blends content
 * worth with how cheap the pickup is to take (wrapped distance, no-U-turn
 * guard) so a nearby ordinary pickup can earn a diversion while the same
 * pickup far away cannot (AH-0MWXMI93200916Z7 · AC2).
 *
 * ## Overshoot is accepted (AH-0MWJ1680Z001QYV2 audit rejection)
 *
 * Collection targets the bot has just flown past are dropped from the target
 * set ({@link withoutOvershot}): a pickup inside `collectOvershootMargin` that
 * is behind the ship's velocity vector no longer keeps the collection goal
 * alive, so the bot does not U-turn for it. The pickup is collected on contact
 * or becomes a target again once it is ahead, so a passing sweep still picks
 * things up — the bot simply stops trying to hold a precise position in a
 * drifting ship.
 *
 * The `engage-boss` band sits directly below `secure-life` and above every
 * collection band, and is only valid while a live boss is inside the enemy
 * seek range (AH-0MVBMESIE003YQ68 · AC2). Its target set is the boss **alone**,
 * so while it is valid the engage behaviour cannot pick a nearer minion: that
 * is hard priority, not a weighted bias. The boss stays in `enemyTargets()`
 * (weighted by its content `threat`) as the fallback for when the band is
 * invalid, e.g. after the boss leaves the seek range.
 *
 * @module src/ai/framework/competent/goals
 */

import type { BotGoal, BotGoalView, GoalRegistry } from '../registry';
import { createGoalRegistry } from '../registry';
import type { BotWorld, BotWorldPoint } from '../worldModel';
import { livesBelowCap } from '../../botSnapshot';
import type { BossMatchup } from '../../../core/hangarWar/weaponMatchup';
import type { BotContent } from '../content';
import { createBotContent } from '../content';
import { BOSS_ENEMY_ID, SECURE_LIFE_DROP_ID } from './content';
import type { CompetentBotTunables } from './tunables';
import {
  botWrapWorld,
  routeDistance,
  wrappedAxisDelta,
  wrappedDistance,
  type WrapWorld,
} from '../wrapGeometry';

/** Stable behaviour ids the goals name. */
export const COMPETENT_BEHAVIOUR_IDS = {
  evade: 'evade',
  collect: 'collect',
  engage: 'engage',
  reposition: 'reposition',
  patrol: 'patrol',
} as const;

/** Stable goal ids (also the deterministic tie-break keys). */
export const COMPETENT_GOAL_IDS = {
  survive: 'survive',
  secureLife: 'secure-life',
  engageBoss: 'engage-boss',
  collectMineral: 'collect-mineral',
  collectPowerUp: 'collect-powerup',
  engageEnemy: 'engage-enemy',
  engageAsteroid: 'engage-asteroid',
  patrol: 'patrol',
  reposition: 'reposition',
} as const;

/**
 * A target that carries the content id needed to look up its
 * {@link EnemyContentProfile}/{@link DropContentProfile}.
 */
export interface ContentTarget extends BotWorldPoint {
  /** The archetype (enemy) or drop type looked up in the content registry. */
  readonly contentId: string;
  /**
   * The source enemy's stable bot-side id, when it has one. The `engage`
   * behaviour uses it to exempt its deliberately-targeted hazard from
   * **predictive** avoidance while keeping the positional keep-away rule
   * (AH-0MVI4QDN90037DIN · AC2).
   */
  readonly id?: number;
  /**
   * Target velocity (px/s) when the source exposes it. The `engage` aim solve
   * uses it only as a **fallback** for a target with no bot-side tracker
   * estimate (AH-0MWR04X10002VNDG · AC1): the tracked
   * `BotWorld.hazards[].vx/vy` estimate wins when present. Absent for
   * stationary sources (minerals, drops, formation-positioned enemies without
   * a physics body).
   */
  readonly vx?: number;
  readonly vy?: number;
  /**
   * A pickable mineral's value (`MINERAL_DEPOSIT_VALUE` for a red deposit, `1`
   * for an ordinary gold dot). Carried so the mineral goal can weight and
   * gate collection by value — red over gold (AH-0MWJ1680Z001QYV2 · AC4).
   * Absent on non-mineral targets and on value-less sources (treated as `1`).
   */
  readonly value?: number;
  /**
   * A drop weapon's verdict against the current boss
   * (AH-0MX2HTNV3004IKEV · AC4). Carried from the snapshot so the collect
   * behaviour flies the **boss-strong** weapon when one is on screen rather
   * than any skimmable drop.
   */
  readonly bossMatchup?: BossMatchup;
  /**
   * Whether the target's route may cross an arena seam. Omitted means the
   * documented default `true`; only an explicit `false` (a bounded archetype
   * such as `march`) ranks the target on its raw route
   * (AH-0MXROBKRU0035UDM).
   */
  readonly wrapAware?: boolean;
}

/** Clamps a number into `[0, 1]`. */
function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

/** Falloff with distance: 1 at the player, 0 at `range`. */
function proximity(dist: number, range: number): number {
  if (range <= 0) return 0;
  return clamp01(1 - dist / range);
}

/** The nearest of `points` to the player, with its distance. */
export interface NearestTarget<T extends BotWorldPoint = BotWorldPoint> {
  readonly point: T;
  readonly distance: number;
}

/** Nearest point to the player, or `null` when the list is empty.
 *
 * With a `world` the distance is the shortest wrapped distance on the torus,
 * so a target just across a seam is nearer than one raw-closer on the same
 * side (AH-0MVT2W10L003VV1U). The returned `distance` is wrapped too, so every
 * caller threshold compares consistently.
 */
export function nearestTarget<T extends BotWorldPoint>(
  points: readonly T[],
  player: BotWorldPoint,
  world?: WrapWorld,
): NearestTarget<T> | null {
  let best: NearestTarget<T> | null = null;
  for (const point of points) {
    const distance = world
      ? routeDistance(player, point, world)
      : Math.hypot(point.x - player.x, point.y - player.y);
    if (best === null || distance < best.distance) {
      best = { point, distance };
    }
  }
  return best;
}

/**
 * The best-scoring target under a content weight.
 *
 * `weight / (1 + distance)` keeps the ordering identical to nearest-first
 * when every weight is equal (the neutral default), while letting a
 * higher-threat enemy or higher-value drop win from slightly farther away.
 */
export function bestWeightedTarget<T extends ContentTarget>(
  targets: readonly T[],
  player: BotWorldPoint,
  weight: (target: T) => number,
  world?: WrapWorld,
): NearestTarget<T> | null {
  let best: NearestTarget<T> | null = null;
  let bestScore = Number.NEGATIVE_INFINITY;
  for (const target of targets) {
    const distance = world
      ? routeDistance(player, target, world)
      : Math.hypot(target.x - player.x, target.y - player.y);
    const score = weight(target) / (1 + distance);
    if (score > bestScore) {
      bestScore = score;
      best = { point: target, distance };
    }
  }
  return best;
}

/**
 * The enemy the bot is **engaging** — the route reference for the on-route
 * diversion bonus (AH-0MXLSW8A6009B3KE · AC1).
 *
 * Uses the same selection the `engage` behaviour makes for the enemy target
 * set: `bestWeightedTarget(enemyTargets(world), player, threatWeight)`,
 * wrap-aware, with the content threat weighting, or `null` when no live
 * non-asteroid enemy exists. Deriving the reference from the same helper and
 * weighting keeps the payoff and the engagement from drifting apart; it is a
 * pure function of the view (per-tick, no memory) so seeded replays stay
 * deterministic.
 *
 * @param view — the goal view.
 * @param t — competent tunables (playfield wrap).
 * @param content — content registry for the threat weights (neutral default
 *   when omitted).
 */
export function engagedEnemyTarget(
  view: BotGoalView,
  t: CompetentBotTunables,
  content?: BotContent,
): ContentTarget | null {
  const player = view.world.player;
  if (!player) return null;
  const registry = content ?? createBotContent();
  const targets = enemyTargets(view.world, registry);
  if (targets.length === 0) return null;
  const threatWeight = (target: ContentTarget): number =>
    registry.resolveEnemy(target.contentId).threat;
  const best = bestWeightedTarget(targets, player, threatWeight, botWrapWorld(t));
  return best ? best.point : null;
}

/**
 * Whether a collectable has just been **passed**
 * (AH-0MWJ1680Z001QYV2 audit rejection).
 *
 * In a drifting ship, chasing a pickup the bot has just flown past means
 * turning around and flying back — which is exactly the "back and forth with
 * no purpose" the producer rejected. A target is treated as passed when it is
 * inside `margin` and behind the ship's velocity vector; the bot then lets it
 * go instead of turning back for it. A target ahead of the ship (or one the
 * ship is barely moving relative to) is never treated as passed, so it stays
 * collectable.
 *
 * @param player — the ship (position and velocity).
 * @param target — the collectable.
 * @param margin — the overshoot allowance in px (`collectOvershootMargin`).
 * @param world — optional torus, so the delta follows the shortest route.
 */
export function isOvershot(
  player: BotWorldPoint & { readonly vx?: number; readonly vy?: number },
  target: BotWorldPoint,
  margin: number,
  world?: WrapWorld,
): boolean {
  if (!(margin > 0)) return false;
  const dx = world
    ? wrappedAxisDelta(player.x, target.x, world.width)
    : target.x - player.x;
  const dy = world
    ? wrappedAxisDelta(player.y, target.y, world.height)
    : target.y - player.y;
  if (Math.hypot(dx, dy) > margin) return false;
  // Positive while the ship is closing on the target, negative once past it.
  return dx * (player.vx ?? 0) + dy * (player.vy ?? 0) < 0;
}

/**
 * Drops collectables the ship has just passed (see {@link isOvershot}).
 *
 * Shared by the collection goals and the collect behaviour so the goal that is
 * scored is the target the behaviour flies at: an overshot mineral neither
 * keeps the goal alive by itself nor pulls the bot into a U-turn.
 */
export function withoutOvershot<T extends BotWorldPoint>(
  targets: readonly T[],
  player: BotWorldPoint & { readonly vx?: number; readonly vy?: number },
  margin: number,
  world?: WrapWorld,
): readonly T[] {
  if (!(margin > 0)) return targets;
  return targets.filter((target) => !isOvershot(player, target, margin, world));
}

/**
 * Urgency of the survival threat in `[0, 1]`: 1 when a shot is about to hit,
 * 0 when nothing threatening closes inside the urgency horizon.
 *
 * A **harmful** boss pulse front counts too (AH-0MX2HTNV3004IKEV · AC3): a
 * front that will reach the ship soon is a survival threat and drives the
 * evade behaviour. The shipped visual-only ring (`harmful: false`) never sets
 * `threatens`, so this is a no-op until AH-0MX35D7AI006ZMUA makes it lethal.
 */
export function survivalUrgency(
  world: BotWorld,
  t: CompetentBotTunables,
): number {
  let urgency = 0;
  for (const shot of world.incomingFire) {
    if (!shot.threatens || !shot.closing) continue;
    if (shot.timeToClosest > t.survivalUrgencyHorizon) continue;
    const timeFactor = 1 - shot.timeToClosest / t.survivalUrgencyHorizon;
    const distanceFactor =
      1 - Math.min(shot.closestDistance, t.threatRadius) / t.threatRadius;
    urgency = Math.max(
      urgency,
      clamp01(timeFactor * 0.6 + distanceFactor * 0.4),
    );
  }
  const pulse = world.pulse;
  if (pulse && pulse.threatens && Number.isFinite(pulse.timeToFront)) {
    const factor =
      pulse.timeToFront >= t.survivalUrgencyHorizon
        ? 0
        : 1 - pulse.timeToFront / t.survivalUrgencyHorizon;
    urgency = Math.max(urgency, clamp01(factor));
  }
  return urgency;
}

/** The live enemies plus the live boss, as content targets. */
export function enemyTargets(
  world: BotWorld,
  content?: BotContent,
): ContentTarget[] {
  const targets: ContentTarget[] = world.liveEnemies.map((enemy) => ({
    x: enemy.x,
    y: enemy.y,
    contentId: enemy.archetype,
    ...(enemy.id !== undefined ? { id: enemy.id } : {}),
    ...(content && !content.isWrapAware(enemy.archetype)
      ? { wrapAware: false }
      : {}),
    // Carry velocity only when the snapshot source exposes it, so targets from
    // sources without a physics body stay shape-compatible and lead falls back
    // to the current position (AC2).
    ...(typeof enemy.vx === 'number' && typeof enemy.vy === 'number'
      ? { vx: enemy.vx, vy: enemy.vy }
      : {}),
  }));
  if (world.boss) {
    targets.push({ x: world.boss.x, y: world.boss.y, contentId: BOSS_ENEMY_ID });
  }
  return targets;
}

/**
 * The live boss as a content target, or an empty set when there is no live
 * boss (AH-0MVBMESIE003YQ68).
 *
 * This is the boss-focus goal's **boss-only** target set, deliberately a
 * sibling of {@link enemyTargets}/{@link asteroidTargets} so the engage
 * behaviour chooses its target set by goal id rather than by inspecting a
 * content id. Because it contains nothing but the boss, a committed boss goal
 * cannot pick a nearer regular enemy — that is what makes the priority hard
 * rather than a weighted bias (AC3).
 *
 * The final boss and every per-level mini-boss surface through the same
 * `world.boss` slot, so one rule covers both (AC5).
 *
 * @param world — the derived world view.
 * @param range — optional seek radius (px): when given, a boss farther than
 *   this from the ship is excluded, so a goal can express "in range" as the
 *   same selector it scores and executes with.
 */
export function bossTargets(
  world: BotWorld,
  range?: number,
  wrapWorld?: WrapWorld,
): ContentTarget[] {
  const boss = world.boss;
  if (!boss) return [];
  if (range !== undefined) {
    const player = world.player;
    if (!player) return [];
    const distance = wrapWorld
      ? wrappedDistance(player, boss, wrapWorld)
      : Math.hypot(boss.x - player.x, boss.y - player.y);
    if (distance > range) return [];
  }
  return [{ x: boss.x, y: boss.y, contentId: BOSS_ENEMY_ID }];
}

/** The live asteroids as content targets. */
export function asteroidTargets(
  world: BotWorld,
  content?: BotContent,
): ContentTarget[] {
  return world.liveAsteroids.map((enemy) => ({
    x: enemy.x,
    y: enemy.y,
    contentId: enemy.archetype,
    ...(enemy.id !== undefined ? { id: enemy.id } : {}),
    ...(content && !content.isWrapAware(enemy.archetype)
      ? { wrapAware: false }
      : {}),
  }));
}

/**
 * Whether at least one **actionable** target is on screen: a live enemy, a
 * live asteroid, a mineral or a power-up drop (AH-0MX8U1T4T006UYOG · AC1).
 *
 * This is the derived-world form of the activity harness's
 * `isActionableTargetReachable` (`src/ai/eval/activity.ts`), so the idle
 * fallback's validity and the measured invariant cannot drift apart. The
 * playfield is a closed torus, so any live body is reachable given the run's
 * time: an empty screen — between waves, during a spawn — is the only window
 * in which none of the collect/engage activities is possible.
 *
 * A pickup the ship has deliberately let go (inside `collectOvershootMargin`
 * and behind its velocity vector, see {@link withoutOvershot}) still counts by
 * presence, mirroring the metric: letting go of a passed pickup is a sweep
 * decision, never an idle licence. `collectOvershootMargin` ships at `0`, so
 * this cannot arise in the shipped configuration.
 *
 * @param world — the derived world view.
 */
export function hasActionableTarget(world: BotWorld): boolean {
  return (
    world.liveEnemies.length > 0 ||
    world.liveAsteroids.length > 0 ||
    world.minerals.length > 0 ||
    world.drops.length > 0
  );
}

/**
 * A mineral's value (`1` when the source carries none), used both for the
 * value-aware mineral weight and the cluster diversion payoff
 * (AH-0MWJ1680Z001QYV2 · AC4).
 */
function mineralValue(target: ContentTarget): number {
  return target.value !== undefined && Number.isFinite(target.value)
    ? target.value
    : 1;
}

/**
 * The mineral goal's value-aware weight in `[0, 1]`: a red deposit (value
 * `mineralDepositValue`) scores full weight while an ordinary gold dot is a
 * tenth, so a red deposit outranks a gold dot at equal distance without ever
 * leaving the mineral band's utility span (AC4).
 */
export function mineralValueWeight(
  t: CompetentBotTunables,
): (target: ContentTarget) => number {
  return (target: ContentTarget) =>
    clamp01(mineralValue(target) / t.mineralDepositValue);
}

/**
 * How much of the wave's time limit is still left, in `[0, 1]`, or `0` when
 * the source reports no running timed wave (a continuous horde has no clock).
 */
function timedWavePlentyTime(view: BotGoalView): number {
  // "Plenty of time before the next wave" only applies to a genuine timed
  // wave: a continuous horde (no wave clock) gives no such licence and must
  // keep focus fire, so it never over-collects under siege.
  return view.snapshot.wave?.active === true
    ? clamp01(1 - view.world.wavePressure)
    : 0;
}

/**
 * The thin-screen collection licence (AH-0MY6201HX008YXIR · AC1/AC2):
 * whether the bot may soften its `engage-enemy` hard primary and relax its
 * collection payoff this tick.
 *
 * It requires **both** conditions the producer's rule names, as a
 * conjunction:
 *
 * - **few bodies** — the combined live **non-boss** enemies and live
 *   asteroids count is strictly below `collectionLicenceBodyThreshold`
 *   (asteroids are partitioned out of `liveEnemies` by the world model, and
 *   the boss sits in its own slot so it is excluded from the tally); and
 * - **plenty of time** — a timed wave is running (`wave.active === true`) and
 *   its remaining-time fraction (`1 - wavePressure`) is at least
 *   `collectionLicenceMinPlentyTime`. A continuous horde with no wave clock
 *   never qualifies.
 *
 * `collectionLicenceBodyThreshold = 0` is the kill switch: the licence never
 * applies, reproducing the pre-change relaxation and hard-primary refusal
 * exactly.
 */
export function collectionLicenceActive(
  view: BotGoalView,
  t: CompetentBotTunables,
): boolean {
  if (!(t.collectionLicenceBodyThreshold > 0)) return false;
  const bodies =
    view.world.liveEnemies.length + view.world.liveAsteroids.length;
  if (bodies >= t.collectionLicenceBodyThreshold) return false;
  if (view.snapshot.wave?.active !== true) return false;
  return (
    timedWavePlentyTime(view) >= clamp01(t.collectionLicenceMinPlentyTime)
  );
}

/**
 * Dynamic-prioritisation relaxation in `[0, 1]` (producer guidance,
 * AH-0MWJ1680Z001QYV2; thin-screen licence AH-0MY6201HX008YXIR · AC1).
 *
 * With the licence enabled (`collectionLicenceBodyThreshold > 0`) collection
 * is relaxed **only** while the licence holds (few combined bodies *and*
 * plenty of timed-wave time left), by the plenty-time signal scaled by
 * `collectionLicenceRelaxation`. Otherwise the relaxation is zero.
 *
 * With the licence disabled (the compiled-default kill switch, threshold
 * `0`) this preserves the pre-change formula exactly: the **larger** of
 *
 * - **few enemies** — 1 at an empty screen, falling to 0 at
 *   `diversionRelaxEnemyCount` live non-asteroid enemies; and
 * - **plenty of time** — `1 - wavePressure`, scaled by
 *   `diversionOpportunityWeight`.
 */
export function diversionOpportunity(
  view: BotGoalView,
  t: CompetentBotTunables,
): number {
  const plentyTime = timedWavePlentyTime(view);
  if (t.collectionLicenceBodyThreshold > 0) {
    return collectionLicenceActive(view, t)
      ? clamp01(plentyTime * clamp01(t.collectionLicenceRelaxation))
      : 0;
  }
  const enemyCount = view.world.liveEnemies.length;
  const presence =
    t.diversionRelaxEnemyCount > 0
      ? clamp01(enemyCount / t.diversionRelaxEnemyCount)
      : 1;
  const fewEnemy = clamp01(1 - presence);
  return clamp01(Math.max(fewEnemy, plentyTime * t.diversionOpportunityWeight));
}

/**
 * Whether a pickup lies **behind** the ship's heading, i.e. collecting it
 * would need a turn back against the current course
 * (AH-0MWXMI93200916Z7 · AC2 no-U-turn guard).
 *
 * A stationary ship (speed ~ 0) has no heading, so nothing is behind it and
 * every pickup is reachable without a reversal. The comparison is on the
 * wrapped delta, so a pickup across a seam is judged by the route the ship
 * would actually fly.
 */
function isBehindHeading(
  player: BotWorldPoint & { readonly vx?: number; readonly vy?: number },
  target: BotWorldPoint,
  world: WrapWorld,
): boolean {
  const vx = player.vx ?? 0;
  const vy = player.vy ?? 0;
  if (Math.hypot(vx, vy) <= 1e-6) return false;
  const dx = wrappedAxisDelta(player.x, target.x, world.width);
  const dy = wrappedAxisDelta(player.y, target.y, world.height);
  // Positive when the target is ahead of the ship's velocity direction.
  return dx * vx + dy * vy < 0;
}

/**
 * On-route alignment factor in `[0, 1]` for a pickup against the ship→enemy
 * route (AH-0MXLSW8A6009B3KE · AC1/AC2).
 *
 * The route is the wrapped straight line from the ship to the engaged enemy
 * (`routeEnemy`): a pickup on that line is cheap to take because the bot is
 * already flying there. The factor is the product of two wrapped-delta terms:
 *
 * - **lateral** — `1` on the line, falling linearly to `0` at
 *   `onRouteCorridorWidth` px of cross-track offset;
 * - **along-route** — `0` behind the ship (projection ≤ 0), rising linearly
 *   with along-route coverage of the ship→enemy segment, and falling from `1`
 *   to `0` across `onRouteBeyondEnemyWindow` px beyond the enemy (so a pickup
 *   well past the enemy earns nothing).
 *
 * Wrapped deltas mean a route across a torus seam is judged by the path the
 * ship actually flies.
 */
export function onRouteAlignmentFactor(
  player: BotWorldPoint,
  target: BotWorldPoint,
  routeEnemy: BotWorldPoint,
  t: CompetentBotTunables,
  wrap: WrapWorld,
): number {
  const ex = wrappedAxisDelta(player.x, routeEnemy.x, wrap.width);
  const ey = wrappedAxisDelta(player.y, routeEnemy.y, wrap.height);
  const routeLength = Math.hypot(ex, ey);
  if (routeLength <= 1e-6) return 0;
  const qx = wrappedAxisDelta(player.x, target.x, wrap.width);
  const qy = wrappedAxisDelta(player.y, target.y, wrap.height);
  const along = (qx * ex + qy * ey) / routeLength;
  if (along <= 0) return 0;
  const lateral = Math.abs(ex * qy - ey * qx) / routeLength;
  const corridor = t.onRouteCorridorWidth;
  const lateralFactor =
    lateral <= 0 ? 1 : corridor > 0 ? clamp01(1 - lateral / corridor) : 0;
  let alongFactor: number;
  if (along <= routeLength) {
    alongFactor = clamp01(along / routeLength);
  } else {
    const beyondWindow = t.onRouteBeyondEnemyWindow;
    alongFactor =
      beyondWindow > 0
        ? clamp01(1 - (along - routeLength) / beyondWindow)
        : 0;
  }
  return clamp01(lateralFactor * alongFactor);
}

/**
 * The shared opportunistic diversion payoff in `[0, 1]`
 * (AH-0MWXMI93200916Z7 · AC2; extended by AH-0MXLSW8A6009B3KE · AC1–AC4).
 *
 * It blends the opportunity's **content worth** with a **cheapness** term:
 * `worth + (1 - worth) * cheapness * weight`. Cheapness is the larger of the
 * proximity term (1 at the ship, falling to 0 at `opportunisticRange`) and the
 * **on-route** alignment term (a pickup between the ship and the engaged enemy
 * is on the way, so its cost is the detour from the route already being flown,
 * not its isolation distance — `onRouteAlignmentFactor × onRouteDiversionWeight`).
 * `onRouteDiversionWeight = 0` is the exact pre-change kill switch. Cheapness
 * is then scaled by `opportunisticUTurnFactor` when the pickup lies behind the
 * ship's heading, so neither term can reward a reversal for a passed pickup.
 * The result is relaxed toward `1` by {@link diversionOpportunity} exactly as
 * before, so a thinning screen still hands more weight to collecting.
 *
 * The blend is monotone in distance for any fixed worth and independent of
 * content value in its cheapness half, so an ordinary nearby pickup can clear
 * `diversionThreshold` while the same pickup far away cannot, and a strong drop
 * (worth `1`) still out-earns a nearby ordinary one.
 *
 * @param view — the goal view (player, world, snapshot).
 * @param t — competent tunables.
 * @param target — the opportunity's position, or `null` when there is none.
 * @param worth — the opportunity's content worth in `[0, 1]`.
 * @param content — content registry for the engaged-enemy threat weights
 *   (neutral default when omitted).
 */
export function opportunisticDiversionPayoff(
  view: BotGoalView,
  t: CompetentBotTunables,
  target: BotWorldPoint | null,
  worth: number,
  content?: BotContent,
): number {
  const routeEnemy =
    t.onRouteDiversionWeight > 0 && target
      ? engagedEnemyTarget(view, t, content)
      : null;
  return diversionPayoffOnRoute(view, t, target, worth, routeEnemy);
}

/**
 * The payoff body with the route reference already resolved, so a caller
 * scoring several candidates on one tick (the power-up drop scan) pays for a
 * single pass over the enemy list (AH-0MXLSW8A6009B3KE · performance
 * constraint).
 */
function diversionPayoffOnRoute(
  view: BotGoalView,
  t: CompetentBotTunables,
  target: BotWorldPoint | null,
  worth: number,
  routeEnemy: BotWorldPoint | null,
): number {
  const player = view.world.player;
  if (!player || !target) return 0;
  const wrap = botWrapWorld(t);
  const distance = wrappedDistance(player, target, wrap);
  const forwardFactor = isBehindHeading(player, target, wrap)
    ? clamp01(t.opportunisticUTurnFactor)
    : 1;
  const onRoute = routeEnemy
    ? onRouteAlignmentFactor(player, target, routeEnemy, t, wrap) *
      clamp01(t.onRouteDiversionWeight)
    : 0;
  const cheapness =
    Math.max(proximity(distance, t.opportunisticRange), onRoute) *
    forwardFactor;
  const worthTerm = clamp01(worth);
  const proximityTerm =
    (1 - worthTerm) * cheapness * clamp01(t.opportunisticProximityWeight);
  const base = clamp01(worthTerm + proximityTerm);
  const relax = diversionOpportunity(view, t);
  return clamp01(base + (1 - base) * relax);
}

/**
 * The mineral diversion payoff in `[0, 1]` (AH-0MWXMI93200916Z7 · AC2/AC3).
 *
 * The content worth is the summed value of the cluster around the nearest
 * mineral, normalised by the deposit value, so a red deposit (value 10) stays
 * stronger than a lone gold dot. That worth is then fed through the shared
 * {@link opportunisticDiversionPayoff}, so a **nearby** lone gold dot can earn
 * a diversion (it is cheap to take) while the same dot far away cannot, and a
 * red deposit still out-earns a nearby gold dot. A dot lying between the ship
 * and the engaged enemy earns the on-route term too
 * (AH-0MXLSW8A6009B3KE · AC1).
 */
export function mineralDiversionPayoff(
  view: BotGoalView,
  t: CompetentBotTunables,
  content?: BotContent,
): number {
  const player = view.world.player;
  if (!player) return 0;
  const wrap = botWrapWorld(t);
  const nearest = nearestTarget(view.world.minerals, player, wrap);
  if (!nearest) return 0;
  let cluster = 0;
  for (const mineral of view.world.minerals) {
    if (wrappedDistance(nearest.point, mineral, wrap) <= t.mineralClusterRadius) {
      cluster += mineralValue({
        x: mineral.x,
        y: mineral.y,
        contentId: mineral.type,
        value: mineral.value,
      });
    }
  }
  const worth = clamp01(cluster / t.mineralDepositValue);
  return opportunisticDiversionPayoff(view, t, nearest.point, worth, content);
}

/**
 * The mineral behind the ship a firing bot can **back into**
 * (AH-0MXLSW8A6009B3KE review).
 *
 * While the bot is firing at the enemy it is engaging, the guns are
 * fixed-forward, so the nose stays on the aim bearing and reverse thrust moves
 * the ship along that line extended **backwards** (away from the enemy). A
 * mineral lying in that narrow strip can be collected for free by backing into
 * it without stopping the fire. The helper returns the nearest qualifying
 * mineral, or `null` when none can be reached safely:
 *
 * - **behind the ship** — its projection along the ship→aim line is negative
 *   (a mineral between the ship and the enemy is not a retreat target);
 * - **on the retreat strip** — its cross-track offset is at most
 *   `reverseIntoMineralsCorridorWidth` px, so the straight retreat path really
 *   sweeps it;
 * - **within reach** — within `reverseIntoMineralsRange` px of the ship; and
 * - **inside the spent range** — `distance + mineralDistance <= weaponRange -
 *   reverseIntoMineralsRangeMargin`, so the engaged enemy stays inside weapon
 *   reach for the whole retreat: the bot never backs out of firing range and
 *   never starts a retreat it would have to abandon half way (which would
 *   oscillate between backing and closing).
 *
 * `reverseIntoMineralsRange = 0` disables the behaviour (kill switch); an
 * unknown weapon range (`0`) also disables it, since "has range available"
 * cannot be promised without a reach. Wrapped deltas judge the strip across a
 * torus seam by the path actually flown.
 */
export function reverseIntoMineralsTarget(
  player: BotWorldPoint,
  aimPoint: BotWorldPoint,
  targetDistance: number,
  minerals: readonly BotWorldPoint[],
  weaponRange: number,
  t: CompetentBotTunables,
  wrap: WrapWorld,
): BotWorldPoint | null {
  const searchRange = t.reverseIntoMineralsRange;
  if (searchRange <= 0 || weaponRange <= 0) return null;
  const ux0 = wrappedAxisDelta(player.x, aimPoint.x, wrap.width);
  const uy0 = wrappedAxisDelta(player.y, aimPoint.y, wrap.height);
  const lineLength = Math.hypot(ux0, uy0);
  if (lineLength <= 1e-6) return null;
  const ux = ux0 / lineLength;
  const uy = uy0 / lineLength;
  const slack =
    weaponRange - Math.max(0, t.reverseIntoMineralsRangeMargin) - targetDistance;
  if (slack <= 0) return null;
  const corridor = Math.max(0, t.reverseIntoMineralsCorridorWidth);
  let best: BotWorldPoint | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const mineral of minerals) {
    const dx = wrappedAxisDelta(player.x, mineral.x, wrap.width);
    const dy = wrappedAxisDelta(player.y, mineral.y, wrap.height);
    const distance = Math.hypot(dx, dy);
    if (distance <= 1e-6) continue;
    if (distance > searchRange || distance > slack) continue;
    // Projection along the nose→enemy line: negative is behind the ship.
    if (dx * ux + dy * uy >= 0) continue;
    const lateral = Math.abs(dx * uy - dy * ux);
    if (lateral > corridor) continue;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = mineral;
    }
  }
  return best;
}

/**
 * The live Extra Life drops as content targets. The `secure-life` goal and
 * behaviour consume this set so an on-screen Extra Life can be prioritised
 * while the ship is below the life cap (AH-0MV03GXZQ00801T4 · AC2).
 */
export function extraLifeTargets(world: BotWorld): ContentTarget[] {
  return world.drops
    .filter((drop) => drop.type === SECURE_LIFE_DROP_ID)
    .map((drop) => ({ x: drop.x, y: drop.y, contentId: drop.type }));
}

/**
 * Utility for a set of content targets: the highest `base + span * proximity
 * * weight` across the targets, `0` when there are none.
 */
function weightedUtility(
  view: BotGoalView,
  targets: readonly ContentTarget[],
  base: number,
  range: number,
  span: number,
  weight: (target: ContentTarget) => number,
  world: WrapWorld,
): number {
  const player = view.world.player;
  if (!player) return 0;
  let best = 0;
  for (const target of targets) {
    const distance = routeDistance(player, target, world);
    const score = base + span * proximity(distance, range) * weight(target);
    if (score > best) best = score;
  }
  return best;
}

/** Extra layer metadata a goal may declare (AH-0MWJ1680Z001QYV2). */
interface GoalExtras {
  readonly layer?: 'primary' | 'secondary';
  readonly hardPrimary?: boolean;
  urgency?: (view: BotGoalView) => number;
  diversionPayoff?: (view: BotGoalView) => number;
  /** Boss break-off whitelist flags (AH-0MX2HTNV3004IKEV · AC4). */
  readonly permitsBossBreakOff?: boolean;
  isBossBreakOff?: (view: BotGoalView) => boolean;
  /**
   * Thin-screen collection break-off whitelist (AH-0MY6201HX008YXIR): a hard
   * primary that permits a `collect-mineral` / `collect-powerup` diversion
   * while the licence holds.
   */
  permitsCollectionBreakOff?: (view: BotGoalView) => boolean;
  /** Whether a secondary is a collection diversion (licence whitelist). */
  readonly isCollectionBreakOff?: boolean;
  /** Whether this is the engage-enemy primary the licence softens. */
  readonly isCollectionLicencePrimary?: boolean;
}

/** A `survive` goal: valid only while a shot urgently threatens the ship. */
function surviveGoal(t: CompetentBotTunables): BotGoal {
  return {
    id: COMPETENT_GOAL_IDS.survive,
    behaviourId: COMPETENT_BEHAVIOUR_IDS.evade,
    layer: 'primary',
    hardPrimary: true,
    utility: (view: BotGoalView) =>
      t.survivalBase + survivalUrgency(view.world, t) * t.survivalUrgencyPort,
    isValid: (view) => survivalUrgency(view.world, t) > 0,
    isAchieved: (view) => survivalUrgency(view.world, t) <= 0,
  };
}

/**
 * A `secure-life` goal: valid only while the ship is below its life cap and a
 * live Extra Life drop is on screen. It sits in the band directly below
 * survival and above minerals, so the bot takes a free life over any other
 * objective while it can still benefit (AH-0MV03GXZQ00801T4 · AC2). At the
 * cap the goal is invalid and the drop falls back to the power-up band.
 */
function secureLifeGoal(t: CompetentBotTunables): BotGoal {
  return {
    id: COMPETENT_GOAL_IDS.secureLife,
    behaviourId: COMPETENT_BEHAVIOUR_IDS.collect,
    layer: 'primary',
    hardPrimary: true,
    utility: (view: BotGoalView) =>
      weightedUtility(
        view,
        extraLifeTargets(view.world),
        t.lifeBase,
        t.lifeSeekRange,
        t.prioritySpan,
        () => 1,
        botWrapWorld(t),
      ),
    isValid: (view) =>
      view.world.player !== null &&
      livesBelowCap(view.snapshot) &&
      extraLifeTargets(view.world).length > 0,
    isAchieved: (view) =>
      !livesBelowCap(view.snapshot) ||
      extraLifeTargets(view.world).length === 0,
  };
}

/**
 * The live drops whose weapon the current boss is **weak against**
 * (`bossMatchup === 'strong'`), as content targets
 * (AH-0MX2HTNV3004IKEV · AC4).
 *
 * Only meaningful while a live boss is present: with no boss the verdict is
 * absent and the set is empty. The verdict is carried on the snapshot by the
 * scene (`getBossMatchupForDrop`, backed by `resolveBossMatchup`), so this
 * selector never hard-codes a weapon-id list.
 */
export function bossStrongWeaponTargets(world: BotWorld): readonly BotWorldPoint[] {
  if (!world.boss) return [];
  return world.drops.filter((drop) => drop.bossMatchup === 'strong');
}

/**
 * An `engage-boss` goal: valid only while a live boss is inside the enemy
 * seek range (AH-0MVBMESIE003YQ68 · AC2).
 *
 * It owns a **boss-only** target set (`bossTargets`), so once committed the
 * engage behaviour cannot select a nearer regular enemy — hard priority, not
 * a weighted bias (AC3). It scores its single target at weight 1: `threat: 2`
 * is a *relative enemy-band* weight, and using it inside this band would
 * double the span and break the band invariant (the boss band stays
 * `[bossBase, bossBase + prioritySpan]`).
 */
function bossGoal(t: CompetentBotTunables): BotGoal {
  const inRange = (view: BotGoalView): readonly ContentTarget[] =>
    bossTargets(view.world, t.enemySeekRange, botWrapWorld(t));
  return {
    id: COMPETENT_GOAL_IDS.engageBoss,
    behaviourId: COMPETENT_BEHAVIOUR_IDS.engage,
    layer: 'primary',
    hardPrimary: true,
    // The boss is the one hard primary that permits the narrow break-off
    // whitelist (AH-0MX2HTNV3004IKEV · AC4): a boss-strong weapon may divert
    // it; ordinary minerals/power-ups still never do.
    permitsBossBreakOff: true,
    utility: (view: BotGoalView) =>
      weightedUtility(
        view,
        inRange(view),
        t.bossBase,
        t.enemySeekRange,
        t.prioritySpan,
        () => 1,
        botWrapWorld(t),
      ),
    isValid: (view) => inRange(view).length > 0,
    isAchieved: (view) => inRange(view).length === 0,
  };
}

/** A goal whose target set is derived from the world each tick. */
type TargetSelector = (world: BotWorld) => readonly ContentTarget[];

/** A collection goal (minerals or power-ups). */
function collectGoal(
  id: string,
  t: CompetentBotTunables,
  base: number,
  range: number,
  select: TargetSelector,
  weight: (target: ContentTarget) => number,
  extras: GoalExtras = {},
): BotGoal {
  return {
    id,
    behaviourId: COMPETENT_BEHAVIOUR_IDS.collect,
    ...extras,
    utility: (view) =>
      weightedUtility(
        view,
        select(view.world),
        base,
        range,
        t.prioritySpan,
        weight,
        botWrapWorld(t),
      ),
    isValid: (view) =>
      view.world.player !== null && select(view.world).length > 0,
    isAchieved: (view) => select(view.world).length === 0,
  };
}

/** An engagement goal (enemies or asteroids). */
function engageGoal(
  id: string,
  t: CompetentBotTunables,
  base: number,
  range: number,
  select: TargetSelector,
  weight: (target: ContentTarget) => number,
  extras: GoalExtras = {},
): BotGoal {
  return {
    id,
    behaviourId: COMPETENT_BEHAVIOUR_IDS.engage,
    ...extras,
    utility: (view) =>
      weightedUtility(
        view,
        select(view.world),
        base,
        range,
        t.prioritySpan,
        weight,
        botWrapWorld(t),
      ),
    isValid: (view) =>
      view.world.player !== null && select(view.world).length > 0,
    isAchieved: (view) => select(view.world).length === 0,
  };
}

/**
 * The posture the bot takes while **nothing is actionable**
 * (AH-0MX8U1UHA008Y0OQ).
 *
 * Documented precedence (stated once, here):
 *
 * 1. `sweep` — an objective is on screen (a leftover mineral, a power-up, an
 *    enemy, an asteroid); the collection/engagement goals own the tick and the
 *    bot flies to the nearest leftover wherever it is.
 * 2. `patrol` — the screen is empty and the snapshot reports a lifecycle gap
 *    (no wave clock running, or enemies still growing in the wormhole), so the
 *    bot closes on the next spawn region instead of holding still.
 * 3. `drift` — nothing actionable and no lifecycle signal at all (a source
 *    that reports no wave, e.g. the headless skirmish), so the pre-change
 *    centre drift stands.
 */
export type LifecyclePosture = 'sweep' | 'patrol' | 'drift';

/**
 * Resolves the lifecycle posture from the derived world view and tunables
 * (see {@link LifecyclePosture} for the precedence).
 *
 * Pure and snapshot-driven: the peer-state input is
 * {@link BotWorld.lifecycle}, which {@link buildBotWorld} derives from
 * `wave.active` / `wave.timeRemaining` / `wave.spawning` alone — the AI layer
 * never reads a scene field.
 *
 * `lifecyclePatrolEnabled` is the kill switch: off (the compiled factory
 * default) collapses the posture to the pre-change `sweep`/`drift` pair, so
 * every pre-change measurement is byte-identical.
 *
 * @param view — the goal view (snapshot + derived world).
 * @param t — competent tunables.
 */
export function resolveLifecyclePosture(
  view: BotGoalView,
  t: CompetentBotTunables,
): LifecyclePosture {
  if (hasActionableTarget(view.world)) return 'sweep';
  if (t.lifecyclePatrolEnabled && view.world.lifecycle.gap) return 'patrol';
  return 'drift';
}

/**
 * The spawn-region patrol fallback (AH-0MX8U1UHA008Y0OQ · AC1/AC2).
 *
 * Valid only while the resolved posture is `patrol`: nothing is actionable and
 * the snapshot reports a lifecycle gap. It is `idle: true` like the centre
 * drift, so any real objective releases it on the tick it appears, and it
 * shares the `repositionBase` band (the two fallbacks are mutually exclusive,
 * so their ordering cannot matter).
 */
function patrolGoal(t: CompetentBotTunables): BotGoal {
  return {
    id: COMPETENT_GOAL_IDS.patrol,
    behaviourId: COMPETENT_BEHAVIOUR_IDS.patrol,
    layer: 'primary',
    idle: true,
    utility: () => t.repositionBase,
    isValid: (view) =>
      view.world.player !== null &&
      resolveLifecyclePosture(view, t) === 'patrol',
    isAchieved: (view) => resolveLifecyclePosture(view, t) !== 'patrol',
  };
}

/**
 * The sweep/patrol fallback (AH-0MX8U1T4T006UYOG, lifecycle-limited by
 * AH-0MX8U1UHA008Y0OQ).
 *
 * It is only **valid** while nothing is actionable: a reachable enemy,
 * asteroid, mineral or power-up makes the idle band invalid, so the
 * commitment releases it on the very tick a real objective appears (the idle
 * posture is also `isAchieved` then). That is what makes "never idle while a
 * target is actionable" structural rather than a utility accident.
 *
 * Since the lifecycle posture landed it is the **centre-drift** fallback only
 * (posture `drift`): an empty screen inside a reported lifecycle gap is the
 * {@link patrolGoal}'s, so the two never compete and the precedence lives in
 * {@link resolveLifecyclePosture} alone.
 *
 * While it *is* committed (an empty screen with no lifecycle signal) the
 * behaviour sweeps/patrols, so the ship keeps a purpose instead of freezing
 * (AC2). It stays the lowest scored band, registered after the patrol
 * fallback.
 */
function repositionGoal(t: CompetentBotTunables): BotGoal {
  return {
    id: COMPETENT_GOAL_IDS.reposition,
    behaviourId: COMPETENT_BEHAVIOUR_IDS.reposition,
    layer: 'primary',
    idle: true,
    utility: () => t.repositionBase,
    isValid: (view) =>
      view.world.player !== null &&
      resolveLifecyclePosture(view, t) === 'drift',
    isAchieved: (view) => resolveLifecyclePosture(view, t) !== 'drift',
  };
}

/**
 * Builds the competent goal set in priority/tie-break order. Registration
 * order is the deterministic tie-break, so the higher-priority goals are
 * registered first.
 *
 * @param t — competent tunables.
 * @param content — content registry; defaults to an empty registry whose
 *   neutral profiles preserve the pre-content behaviour.
 */
export function createCompetentGoals(
  t: CompetentBotTunables,
  content: BotContent = createBotContent(),
): GoalRegistry {
  const enemyThreat = (target: ContentTarget): number =>
    content.resolveEnemy(target.contentId).threat;
  const dropValue = (target: ContentTarget): number =>
    content.resolveDrop(target.contentId).value;

  // A power-up diversion payoff (AH-0MWXMI93200916Z7 · AC2): a drop's content
  // worth (strong/rare drops above neutral) is blended with the shared
  // proximity cheapness, so a nearby ordinary weapon upgrade earns a
  // diversion while the same drop across the arena does not, and a strong drop
  // still wins. The Extra Life is a hard primary (secure-life) and is excluded
  // here so a worthless at-cap pickup never diverts.
  //
  // While a boss-strong weapon is on screen the payoff is pinned to 1 and the
  // goal is flagged `isBossBreakOff`, so the boss primary's narrow whitelist
  // lets exactly that weapon divert the fight (AH-0MX2HTNV3004IKEV · AC4).
  const powerUpPayoff = (view: BotGoalView): number => {
    if (!view.world.player) return 0;
    if (bossStrongWeaponTargets(view.world).length > 0) return 1;
    // Resolve the engaged-enemy route once per tick, not once per drop
    // (AH-0MXLSW8A6009B3KE · performance constraint).
    const routeEnemy =
      t.onRouteDiversionWeight > 0
        ? engagedEnemyTarget(view, t, content)
        : null;
    let best = 0;
    for (const drop of view.world.drops) {
      if (drop.type === SECURE_LIFE_DROP_ID) continue;
      const value = content.resolveDrop(drop.type).value;
      const worth = clamp01((value - 1) / 0.5);
      const payoff = diversionPayoffOnRoute(view, t, drop, worth, routeEnemy);
      if (payoff > best) best = payoff;
    }
    return best;
  };

  // An asteroid only diverts when it is close enough to threaten the ship —
  // a collision-path asteroid, not every drifting rock (AC2).
  const asteroidPayoff = (view: BotGoalView): number => {
    const player = view.world.player;
    if (!player) return 0;
    const nearest = nearestTarget(
      view.world.liveAsteroids,
      player,
      botWrapWorld(t),
    );
    if (!nearest) return 0;
    return nearest.distance <= t.dangerMargin ? 1 : 0;
  };

  return createGoalRegistry([
    surviveGoal(t),
    secureLifeGoal(t),
    bossGoal(t),
    collectGoal(
      COMPETENT_GOAL_IDS.collectMineral,
      t,
      t.mineralBase,
      t.mineralSeekRange,
      (world) => {
        const minerals = world.minerals.map((mineral) => ({
          x: mineral.x,
          y: mineral.y,
          contentId: mineral.type,
          ...(mineral.value !== undefined ? { value: mineral.value } : {}),
        }));
        return world.player
          ? withoutOvershot(
              minerals,
              world.player,
              t.collectOvershootMargin,
              botWrapWorld(t),
            )
          : minerals;
      },
      mineralValueWeight(t),
      {
        layer: 'secondary',
        diversionPayoff: (view) => mineralDiversionPayoff(view, t, content),
        // The thin-screen collection licence may break off the engage-enemy
        // hard primary for a mineral when the screen is thin and the wave has
        // time left (AH-0MY6201HX008YXIR · AC2).
        isCollectionBreakOff: true,
      },
    ),
    collectGoal(
      COMPETENT_GOAL_IDS.collectPowerUp,
      t,
      t.powerUpBase,
      t.powerUpSeekRange,
      (world) => {
        const drops = world.drops.map((drop) => ({
          x: drop.x,
          y: drop.y,
          contentId: drop.type,
        }));
        return world.player
          ? withoutOvershot(
              drops,
              world.player,
              t.collectOvershootMargin,
              botWrapWorld(t),
            )
          : drops;
      },
      dropValue,
      {
        layer: 'secondary',
        diversionPayoff: powerUpPayoff,
        // The only secondary the boss hard primary lets through: a boss-strong
        // weapon while a live boss is present (AH-0MX2HTNV3004IKEV · AC4).
        isBossBreakOff: (view) =>
          bossStrongWeaponTargets(view.world).length > 0,
        // Collect-powerup also joins the thin-screen collection licence
        // whitelist (AH-0MY6201HX008YXIR · AC2).
        isCollectionBreakOff: true,
      },
    ),
    engageGoal(
      COMPETENT_GOAL_IDS.engageEnemy,
      t,
      t.enemyBase,
      t.enemySeekRange,
      (world) => enemyTargets(world, content),
      enemyThreat,
      {
        // A live enemy is the undivertable primary while this is on
        // (AH-0MX8QSRT8000GPL8): no collection diversion may interrupt the
        // fight. Off by default so the recorded flat-order fixtures are
        // byte-identical; the shipped preset turns it on.
        hardPrimary: t.engagementPriorityEnabled === true,
        // Under the thin-screen collection licence a mineral/power-up may
        // break off the fight for collection (AH-0MY6201HX008YXIR · AC2);
        // survive, secure-life and engage-boss keep their own hard primaries.
        permitsCollectionBreakOff: (view) => collectionLicenceActive(view, t),
        isCollectionLicencePrimary: true,
        // Enemy-focus urgency composes the time-based wave pressure with the
        // content-threat-weighted strength pressure, so a threat-heavy screen
        // raises the diversion bar even with plenty of wave time left and a
        // thinning screen hands back to the opportunistic relaxation
        // (AH-0MWXMI93200916Z7 · AC3). `enemyThreatPressureWeight = 0`
        // reproduces the pre-change wave-pressure-only urgency.
        urgency: (view) =>
          clamp01(
            view.world.wavePressure +
              clamp01(t.enemyThreatPressureWeight) * view.world.threatPressure,
          ),
      },
    ),
    engageGoal(
      COMPETENT_GOAL_IDS.engageAsteroid,
      t,
      t.asteroidBase,
      t.asteroidSeekRange,
      (world) => asteroidTargets(world, content),
      enemyThreat,
      {
        layer: 'secondary',
        diversionPayoff: asteroidPayoff,
      },
    ),
    patrolGoal(t),
    repositionGoal(t),
  ]);
}
