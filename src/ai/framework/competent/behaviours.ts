/**
 * Behaviour content for the structured competent bot
 * (AH-0MUY08WX3000ZEVO, AC2/AC3/AC4; content-adaptive in AH-0MUY08X98002TRHT).
 *
 * A behaviour executes the committed goal and returns a steering intent, or
 * `null` when it cannot act (the brain then falls back). Every behaviour
 * routes its intent through {@link planSteering}, so the survival safety
 * filter is applied uniformly: no behaviour can steer into a wall, hazard or
 * predicted shot when a safe alternative exists (AC4).
 *
 * - `collect` (mineral / power-up): approach and scoop the best target —
 *   nearest for minerals, highest value-per-distance for power-ups via the
 *   content registry. Collection is **pass-through**
 *   (AH-0MWJ1680Z001QYV2 audit rejection): pickups are collected on contact,
 *   so the bot flies at them and accepts a small overshoot instead of
 *   retro-braking onto them, and it lets go of a pickup it has just flown
 *   past rather than turning back for it.  The retro-brake onto a pickup is
 *   behind the `collectReverseBrake` tunable.
 * - `engage` (enemy / asteroid / boss): pick the best target (nearest,
 *   weighted by each archetype's registered threat), line it up inside its
 *   preferred engagement range, then hold the aim axis and coast so the
 *   forward-firing weapon stays on target (AC3).  With `holdFireEnabled` the
 *   posture is stronger still (AH-0MWW2PFU8001J0PM · RAC2–RAC4): while the
 *   hull is calm and a shot from where it is would connect inside
 *   `holdFireHorizonSeconds`, the bot requests **no** thrust at all and only
 *   rotates to aim; it moves only when it has no firing solution, and it
 *   prefers a target its shot can actually reach (and whose line sweeps other
 *   bodies) over the merely nearest one.  The `engage-boss` goal
 *   restricts the target set to the boss alone, so a committed boss fight
 *   cannot divert to a nearer minion (AH-0MVBMESIE003YQ68).  A target whose
 *   velocity is exposed is **led**: the aim objective is the iterated
 *   intercept, not the current position (AH-0MV1DUSM2005HL98 · AC2).  The
 *   lead velocity comes from the bot-side hazard tracker first — the *same*
 *   estimate the predictive avoidance uses — so a scripted-motion target
 *   that exposes no snapshot velocity is still led, falling back to the
 *   snapshot field and then the current position (AH-0MWR04X10002VNDG ·
 *   AC1).  An archetype whose content profile declares `aim: 'none'` is
 *   closed on without aim reasoning.  Its **kiting gate** asks the one shared
 *   predictive
 *   test (`hazardThreatensPlayer`) whether any non-engagement-target hazard is
 *   on a collision course — the same class-shaped, per-class-horizon
 *   prediction the steering fan applies — and exempts the engagement target by
 *   the shared `isHazardExempt` rule (AH-0MWM0CB2Q003Y6AB).
 * - `evade`: predictive path away from the threats (away from the weighted
 *   centroid of threatening shots), with the steering fan pathing around
 *   anything else in the way (AC2).
 * - `reposition`: the **centre-drift** fallback. While nothing is actionable
 *   and the snapshot reports no run-lifecycle gap (a source with no wave, e.g.
 *   the headless skirmish) the ship patrols an orbit around the playfield
 *   centre instead of returning a zero intent, so it never freezes with
 *   nothing to do (AH-0MX8U1T4T006UYOG · AC2). The goal is only valid when
 *   nothing is actionable, so the sweep can never outrank a real objective
 *   (AC1).
 * - `patrol`: the **lifecycle patrol** fallback (AH-0MX8U1UHA008Y0OQ). While
 *   nothing is actionable *and* the run is in a lifecycle gap — between waves,
 *   the wave/level transition pause, or the wormhole spawn window — the ship
 *   sweeps around the **next spawn region** (the quadrant farthest from the
 *   ship, the max-clearance rule the scene's portal placement uses) instead of
 *   drifting near the centre, so the run has no dead time. Both idle
 *   behaviours are mutually exclusive, so a leftover pickup is still swept
 *   first by the collection goals.
 *
 * @module src/ai/framework/competent/behaviours
 */

import type {
  BehaviourRegistry,
  BotBehaviour,
  BotBehaviourContext,
} from '../registry';
import { createBehaviourRegistry } from '../registry';
import type { BotHazardPoint, BotWorld, BotWorldPoint } from '../worldModel';
import type { HazardMotionScratch } from '../hazardMotionModel';
import type { BotContent } from '../content';
import { createBotContent } from '../content';
import {
  COMPETENT_BEHAVIOUR_IDS,
  COMPETENT_GOAL_IDS,
  asteroidTargets,
  bestWeightedTarget,
  bossTargets,
  enemyTargets,
  extraLifeTargets,
  nearestTarget,
  reverseIntoMineralsTarget,
  withoutOvershot,
  type ContentTarget,
  type NearestTarget,
} from './goals';
import { hazardThreatensPlayer, idleIntent, interceptPointClassAware, isHazardExempt, mayReverse, mayThrust, planSteering, type SteerPlanOptions } from './steering';
import {
  countShotLineTargets,
  evaluateFireSolution,
  resolveFireSolution,
  type FireTarget,
} from './hitPrediction';
import type { BotSteeringIntent } from '../../botDecision';
import { resolveAimAlignSeconds, resolveShotSpeed, type CompetentBotTunables } from './tunables';
import {
  botWrapWorld,
  routeDistance,
  routeWrapWorld,
  wrappedAxisDelta,
  wrappedDelta,
} from '../wrapGeometry';
import { farthestSpawnRegion } from '../worldModel';
import type { WrapWorld } from '../wrapGeometry';

/**
 * Cross-tick standoff-hysteresis state (AH-0MWT4BBYO0085CN8 · RAC2). Kept on
 * the run's {@link BotBehaviourContext.memory} (not in a closure) so a run
 * restart resets it with every other piece of bot memory.
 */
interface StandoffScratch {
  /** Sticky in/out-of-standoff state; `null` until the first decision. */
  inStandoff: boolean | null;
}

/**
 * Resolves the engage behaviour's standoff scratch, creating it on first use.
 * The key is namespaced under the behaviour id so it can never collide with a
 * goal's own scratch.
 */
function standoffScratch(
  view: BotBehaviourContext,
  key: string,
): StandoffScratch {
  const scratchKey = `${key}:standoff`;
  const existing = view.memory.scratch[scratchKey] as
    | StandoffScratch
    | undefined;
  if (existing) return existing;
  const created: StandoffScratch = { inStandoff: null };
  view.memory.scratch[scratchKey] = created;
  return created;
}

/**
 * Cross-tick state for the reverse-into-minerals retreat
 * (AH-0MXLSW8A6009B3KE review): true while the bot is deliberately backing
 * into a mineral behind it, so the retreat continues past the standoff band
 * and past a lost firing-solution horizon instead of stopping the moment the
 * enemy is no longer inside `inRange`/`holdStation`. Kept on the run's
 * {@link BotBehaviourContext.memory} (not in a closure) so a run restart
 * resets it with every other piece of bot memory.
 */
interface ReverseIntoMineralsScratch {
  backing: boolean;
}

/** Resolves the reverse-into-minerals scratch, creating it on first use. */
function reverseIntoMineralsScratch(
  view: BotBehaviourContext,
  key: string,
): ReverseIntoMineralsScratch {
  const scratchKey = `${key}:reverseIntoMinerals`;
  const existing = view.memory.scratch[scratchKey] as
    | ReverseIntoMineralsScratch
    | undefined;
  if (existing) return existing;
  const created: ReverseIntoMineralsScratch = { backing: false };
  view.memory.scratch[scratchKey] = created;
  return created;
}

/**
 * Cross-tick state for the bounded hazard-kite correction
 * (AH-0MY8QWVK20045ADQ): the milliseconds of reverse burst left in the
 * current threat episode, and whether the burst has been spent (the kite then
 * rests until the threat clears and re-arms it). Kept on the run's
 * {@link BotBehaviourContext.memory} so a run restart resets it with every
 * other piece of bot memory.
 */
interface KiteBurstScratch {
  remainingMs: number;
  spent: boolean;
}

/** Resolves the kite-burst scratch, creating it on first use. */
function kiteBurstScratch(
  view: BotBehaviourContext,
  key: string,
): KiteBurstScratch {
  const scratchKey = `${key}:kiteBurst`;
  const existing = view.memory.scratch[scratchKey] as
    | KiteBurstScratch
    | undefined;
  if (existing) return existing;
  const created: KiteBurstScratch = { remainingMs: 0, spent: false };
  view.memory.scratch[scratchKey] = created;
  return created;
}

/**
 * Whether the bounded hazard-kite correction may request reverse this tick
 * (AH-0MY8QWVK20045ADQ), updating the episode's burst state.
 *
 * `burstMs <= 0` is the compiled factory default: the gate is off and the
 * hazard half of the kite follows `eligible && threatened` exactly as it did
 * before the gate existed. With `burstMs > 0` one threatening episode buys at
 * most `burstMs` of reverse; the budget only runs down while the kite is
 * actually eligible, and once spent the kite rests until the threat has
 * cleared for a tick.
 *
 * @param view — the behaviour context (its memory holds the burst state).
 * @param key — the behaviour id namespacing the scratch.
 * @param burstMs — the configured burst window in milliseconds.
 * @param dtSeconds — elapsed seconds since the previous decision tick.
 * @param eligible — whether the kite's non-threat conditions hold this tick.
 * @param threatened — whether an imminent hazard collision threatens now.
 */
function hazardKiteAllowed(
  view: BotBehaviourContext,
  key: string,
  burstMs: number,
  dtSeconds: number,
  eligible: boolean,
  threatened: boolean,
): boolean {
  if (!(burstMs > 0)) return eligible && threatened;
  const state = kiteBurstScratch(view, key);
  if (!threatened) {
    // The threat has cleared: the next episode buys a fresh correction.
    state.remainingMs = burstMs;
    state.spent = false;
    return false;
  }
  if (!eligible || state.spent) return false;
  // A fresh episode starts with the whole window available.
  if (state.remainingMs <= 0) state.remainingMs = burstMs;
  state.remainingMs = Math.max(
    0,
    state.remainingMs - Math.max(0, dtSeconds) * 1000,
  );
  if (state.remainingMs <= 0) {
    state.spent = true;
    return false;
  }
  return true;
}

/**
 * A unit bearing perpendicular to the ship-to-`threat` line, used to slide the
 * hull off an incoming-fire line (the boss telegraph volley or a harmful pulse
 * front) instead of sitting on it (AH-0MX2HTNV3004IKEV · AC1/AC3).
 *
 * Deterministic: the side depends only on the wrapped bearing to the threat, so
 * the same snapshot always strafes the same way. The safety fan still vetoes
 * a strafe that would drive into a hazard.
 */
function lateralStrafe(
  player: BotWorldPoint,
  threat: BotWorldPoint,
  world: WrapWorld,
): BotWorldPoint {
  const dx = wrappedAxisDelta(player.x, threat.x, world.width);
  const dy = wrappedAxisDelta(player.y, threat.y, world.height);
  const len = Math.hypot(dx, dy) || 1;
  return { x: -dy / len, y: dx / len };
}

/**
 * Derives the engage standoff from the ship's per-weapon reaches
 * (AH-0MXLUFS5T001G8DJ).
 *
 * The coverage-count rule: choose the candidate distance that maximises how
 * many active weapons are in range there, breaking ties toward the longer
 * reach, and clamp the result against the content-profile/tunable `ceiling`.
 * Because every candidate is clamped to `ceiling`, the bot never opens the
 * standoff beyond today's `engagementRange`. A single-weapon loadout, an empty
 * or absent per-weapon list, or the disabled tunable all return `ceiling`
 * unchanged, preserving today's behaviour exactly.
 */
function weaponAwareStandoff(
  reaches: readonly number[] | undefined,
  ceiling: number,
  enabled: boolean,
): number {
  if (!enabled || ceiling <= 0) return ceiling;
  // One weapon (or none) has no coverage trade-off: keep the existing standoff.
  if (!reaches || reaches.length <= 1) return ceiling;
  const usable = reaches.filter(
    (reach) => typeof reach === 'number' && Number.isFinite(reach) && reach > 0,
  );
  if (usable.length <= 1) return ceiling;
  let best = ceiling;
  let bestCoverage = -1;
  for (const reach of usable) {
    const candidate = Math.min(reach, ceiling);
    let coverage = 0;
    for (const other of usable) {
      if (other >= candidate) coverage += 1;
    }
    if (
      coverage > bestCoverage ||
      (coverage === bestCoverage && candidate > best)
    ) {
      bestCoverage = coverage;
      best = candidate;
    }
  }
  return best;
}

/** The collect targets for a goal: minerals or power-ups as content targets. */
function collectTargets(
  world: BotWorld,
  isMineral: boolean,
  t: CompetentBotTunables,
): ContentTarget[] {
  const targets: ContentTarget[] = isMineral
    ? world.minerals.map((mineral) => ({
        x: mineral.x,
        y: mineral.y,
        contentId: mineral.type,
        ...(mineral.value !== undefined ? { value: mineral.value } : {}),
      }))
    : world.drops.map((drop) => ({
        x: drop.x,
        y: drop.y,
        contentId: drop.type,
        // Carry the boss verdict so the collect behaviour can fly the
        // boss-strong weapon when one is on screen (AH-0MX2HTNV3004IKEV · AC4).
        ...(drop.bossMatchup !== undefined
          ? { bossMatchup: drop.bossMatchup }
          : {}),
      }));
  // Let go of a pickup the ship has just flown past instead of U-turning for
  // it (AH-0MWJ1680Z001QYV2 audit rejection). The goal selectors apply the
  // same filter, so the goal scored is the target flown at.
  const player = world.player;
  if (!player) return targets;
  return [
    ...withoutOvershot(targets, player, t.collectOvershootMargin, botWrapWorld(t)),
  ];
}

/** Collects the best mineral (mineral goal) or power-up (power-up goal). */
function collectBehaviour(
  t: CompetentBotTunables,
  content: BotContent,
): BotBehaviour {
  return {
    id: COMPETENT_BEHAVIOUR_IDS.collect,
    run: (view: BotBehaviourContext) => {
      const player = view.world.player;
      if (!player) return null;
      const isMineral = view.goal.id === COMPETENT_GOAL_IDS.collectMineral;
      const isSecureLife = view.goal.id === COMPETENT_GOAL_IDS.secureLife;
      // The secure-life goal only ever targets live Extra Life drops; the
      // mineral/power-up goals keep their full target sets
      // (AH-0MV03GXZQ00801T4 · AC2).
      const targets = isSecureLife
        ? extraLifeTargets(view.world)
        : collectTargets(view.world, isMineral, t);
      const weight =
        isSecureLife
          ? () => 1
          : isMineral
            ? // Value-aware mineral choice: a red deposit (value 10) is worth
              // flying past a closer gold dot for (AC4).
              (target: ContentTarget) =>
                target.value !== undefined && Number.isFinite(target.value)
                  ? target.value
                  : 1
            : (target: ContentTarget) =>
                // A boss-strong weapon is the whitelisted break-off target
                // (AH-0MX2HTNV3004IKEV · AC4): when one is on screen, fly it
                // rather than any skimmable drop. Otherwise the ordinary
                // content value orders the drops.
                target.bossMatchup === 'strong'
                  ? 1e6
                  : content.resolveDrop(target.contentId).value;
      const best = bestWeightedTarget(
        targets,
        player,
        weight,
        botWrapWorld(t),
      );
      if (!best) return null;

      const distance = best.distance;
      const objective = wrappedDelta(player, best.point, botWrapWorld(t));
      const thrust = mayThrust(
        view.snapshot,
        t,
        distance,
        t.collectArrivalRadius,
      );
      // Brake-assist (AC1): when forward thrust would overshoot, request
      // reverse to decelerate toward the pickup (gated on the ship's
      // reverse enable flag, the brake tunable and `collectReverseBrake`).
      // Collection is pass-through by default (AH-0MWJ1680Z001QYV2 audit
      // rejection): pickups are collected on contact, so the bot does not
      // retro-brake onto one — it accepts the overshoot instead of
      // micro-positioning with the thrusters.
      const reverse =
        t.collectReverseBrake &&
        !thrust &&
        view.world.reverseEnabled &&
        mayReverse(view.snapshot, t, distance, t.collectArrivalRadius);
      return planSteering(objective, view.world, t, {
        thrust,
        longTravel: distance >= t.longTravelDistance,
        reverse,
      });
    },
  };
}

/**
 * The motion the `engage` aim solve leads its target by.
 *
 * A mutable record so the per-tick resolve allocates nothing
 * (AH-0MWR04X10002VNDG · AC1). Create one per aim solve with
 * {@link createAimTargetMotion} and consume the returned record **before**
 * the next resolve: every field is overwritten in place.
 */
export interface AimTargetMotion {
  /** Lead velocity (px/s) the intercept solve advances the target by. */
  vx: number;
  vy: number;
  /** The tracked hazard the estimate came from; absent on a fallback. */
  hazard?: BotHazardPoint;
  /**
   * Reused class-trajectory sampler state for the class-aware intercept solve
   * (AH-0MWR051U6003BDB9 · AC3). Owned by the behaviour closure, so the
   * per-tick aim solve allocates no sampler state.
   */
  readonly scratch: HazardMotionScratch;
}

/** Creates a reusable {@link AimTargetMotion} record (zero velocity). */
export function createAimTargetMotion(): AimTargetMotion {
  return { vx: 0, vy: 0, scratch: { x: 0, y: 0, vx: 0, vy: 0 } };
}

/**
 * Resolves the velocity the aim solve leads `target` by, preferring the
 * bot-side hazard tracker's estimate over the snapshot's raw `vx`/`vy`
 * (AH-0MWR04X10002VNDG · AC1).
 *
 * Precedence is explicit and total:
 *
 * 1. **Tracked estimate** — the hazard on `view.world.hazards[]` with the
 *    target's stable `id` (the `trackHazardVelocities` estimate the hazard
 *    predictor consumes). This is the only motion a scripted formation/
 *    `chaser`/`diver`/`patroller` target exposes, so it is what makes those
 *    targets leadable.
 * 2. **Snapshot velocity** — the target's own `vx`/`vy`, when the source has
 *    a physics body (asteroid, lane traffic). Used when the tracker holds no
 *    estimate yet.
 * 3. **Current position** — both absent or zero, so the caller aims at the
 *    target's current position exactly as before the lead existed.
 *
 * One estimate serves both prediction and aim: the same tracker figure that
 * the hazard predictor advances a target with also leads the shot, so the two
 * consumers cannot drift apart (parent AC1/AC6). The lookup is a plain scan
 * of the hazard list into a reused record — no allocation on the per-tick
 * path, and no state carried between ticks (the record is fully overwritten).
 *
 * @param target — the engagement target chosen by `bestWeightedTarget`.
 * @param hazards — the world's tracked hazards (`BotWorld.hazards`).
 * @param out — the reusable record to write the result into.
 * @param useTracker — whether the tracked estimate is consulted at all
 *   (`aimLeadFromTracker`); `false` skips straight to the snapshot velocity,
 *   reproducing the pre-change lead bit-for-bit (the harness control arm).
 * @returns `out`, with `hazard` set only when the tracked estimate won.
 */
export function resolveAimTargetMotion(
  target: ContentTarget,
  hazards: readonly BotHazardPoint[],
  out: AimTargetMotion,
  useTracker = true,
): AimTargetMotion {
  out.hazard = undefined;
  const id = target.id;
  if (useTracker && id !== undefined) {
    for (const hazard of hazards) {
      if (hazard.id !== id) continue;
      const vx = hazard.vx ?? 0;
      const vy = hazard.vy ?? 0;
      // A cold-start/stale estimate carries no velocity (the world model omits
      // a zero vector), so it is not an estimate yet: fall through to the
      // snapshot field, which reduces to the current position for a scripted
      // enemy. That keeps the first engagement tick byte-for-byte the old shot.
      if (vx !== 0 || vy !== 0) {
        out.vx = vx;
        out.vy = vy;
        out.hazard = hazard;
        return out;
      }
      break;
    }
  }
  out.vx = target.vx ?? 0;
  out.vy = target.vy ?? 0;
  return out;
}

/**
 * Plans a steering intent and stamps the engaged target's bot-side id onto an
 * aim plan (AH-0MWR057Q8004PBOD · AC4), so the governor can decay the adaptive
 * aim error on confirmed hits and re-arm it on a target change. Non-aim plans
 * carry no identity.
 */
function planSteeringWithTarget(
  objective: BotWorldPoint,
  world: BotWorld,
  t: CompetentBotTunables,
  options: SteerPlanOptions,
  targetId: number | undefined,
): BotSteeringIntent {
  const planned = planSteering(objective, world, t, options);
  if (targetId === undefined || planned.aim !== true) return planned;
  return { ...planned, targetId };
}

/**
 * Picks the engagement target under the standing engagement posture
 * (AH-0MX8U1TT60084LW7 · AC1/AC2; the hold-station refinement is
 * AH-0MWW2PFU8001J0PM · RAC4).
 *
 * The one rule is **hittable first**: a candidate is judged with the shared
 * fire-solution solve — the same `resolveFireSolution` the hold-station
 * posture uses — so a target beyond the weapon's reach, or behind the turn the
 * ship has to make, is not engaged while another candidate can be hit from
 * where the ship is. The scan is **seam-aware** (the solve runs on the torus,
 * so a target across an edge is judged on the route the shot would fly) and
 * **reach-aware** (the live `weaponRange` from the snapshot).
 *
 * Among hittable candidates the ordering is:
 *
 * 1. **Line-of-fire preference** when `preferLineSweep` is on (the
 *    hold-station posture, RAC4): the shot line that also sweeps other bodies
 *    wins over a merely nearer body, then the usual weighted score.
 * 2. Otherwise the **nearest** hittable candidate (wrapped distance), then the
 *    goal's content weight as a tie-break — the standing posture's rule.
 *
 * No new targeting rule is introduced: this is the same candidate screen and
 * the same `countShotLineTargets` line count the posture already used, with the
 * hittability filter always applied and one of two documented orderings.
 *
 * Returns `null` when no candidate is hittable inside the posture horizon, so
 * the caller keeps the ordinary weighted choice and closes the distance.
 *
 * The screen is cheap on purpose: each candidate is judged with the **legacy
 * constant-velocity lead** (`classSampling: false`), so a scan over the whole
 * target set costs one bounded intercept each (no per-class sampling). The
 * committed target's class-aware solve still runs once, in `engage` itself.
 *
 * @param targets — the goal's candidate set.
 * @param player — the firing ship.
 * @param weight — the goal's content weight (threat).
 * @param view — the behaviour context (hazards carry the tracked estimates).
 * @param t — competent tunables.
 * @param shotSpeed — the ship's live projectile speed.
 * @param alignSeconds — the ship's live turn time.
 * @param weaponRange — the firing weapon's effective reach (px, `0` unknown).
 * @param preferLineSweep — whether the hold-station line-of-fire preference
 *   orders the hittable candidates (RAC4).
 * @param motion — reused tracker-estimate record (never retains state).
 * @param probe — reused fire-target record (never retains state).
 */
function resolveHittableTarget(
  targets: readonly ContentTarget[],
  player: BotWorldPoint,
  weight: (target: ContentTarget) => number,
  view: BotBehaviourContext,
  t: CompetentBotTunables,
  shotSpeed: number,
  alignSeconds: number,
  weaponRange: number,
  preferLineSweep: boolean,
  motion: AimTargetMotion,
  probe: FireTarget,
): NearestTarget<ContentTarget> | null {
  const wrapWorld = botWrapWorld(t);
  const hazards = view.world.hazards;
  let best: NearestTarget<ContentTarget> | null = null;
  let bestLineHits = -1;
  let bestScore = Number.NEGATIVE_INFINITY;
  let bestNearest = Number.POSITIVE_INFINITY;
  for (const candidate of targets) {
    const tracked = resolveAimTargetMotion(
      candidate,
      hazards,
      motion,
      t.aimLeadFromTracker,
    );
    probe.x = candidate.x;
    probe.y = candidate.y;
    probe.vx = tracked.vx;
    probe.vy = tracked.vy;
    // Judge the candidate on the route it can actually take: a bounded target
    // (`wrapAware: false`) uses the raw straight line
    // (AH-0MXROBKRU0035UDM).
    const solution = resolveFireSolution(player, probe, {
      shotSpeed,
      alignSeconds,
      horizon: t.holdFireHorizonSeconds,
      // A candidate beyond the weapon's reach is not hittable, so the posture
      // prefers a reachable target (AH-0MWPOET5A002IPTP).
      weaponRange,
      iterations: t.aimLeadIterations,
      tunables: t,
      world: routeWrapWorld(candidate.wrapAware, wrapWorld),
      classSampling: false,
    });
    if (!solution.hit) continue;
    const distance = routeDistance(player, candidate, wrapWorld);
    const score = weight(candidate) / (1 + distance);
    if (preferLineSweep) {
      const lineHits = countShotLineTargets(
        player,
        solution.point,
        hazards,
        t.holdFireLineRadiusPx,
        wrapWorld,
        candidate.id,
      );
      if (
        lineHits > bestLineHits ||
        (lineHits === bestLineHits && score > bestScore)
      ) {
        best = { point: candidate, distance };
        bestLineHits = lineHits;
        bestScore = score;
      }
      continue;
    }
    // The standing posture's ordering: nearest hittable wins, the content
    // weight only breaking a distance tie.
    if (
      distance < bestNearest ||
      (distance === bestNearest && score > bestScore)
    ) {
      best = { point: candidate, distance };
      bestNearest = distance;
      bestScore = score;
    }
  }
  return best;
}

/** Position radius (px) used to match an id-less target across ticks. */
const STICKY_TARGET_RADIUS_PX = 48;

/** The committed target held across ticks in the goal's scratch slot. */
interface StickyTarget {
  readonly id?: number;
  readonly x: number;
  readonly y: number;
}

/**
 * Keeps the already-engaged body while it is still a valid target
 * (AH-0MX8QSRT8000GPL8).
 *
 * The engage behaviour re-picks its target every tick; with several equally
 * good bodies that flips between them, and every flip re-points the
 * fixed-forward guns and costs a turn, so the nose is left off *every* enemy
 * for much of the run. This helper keeps the body stored in the goal's scratch
 * slot while it is still in the goal's target set, and only adopts a new one
 * when the old one is gone (killed, out of range, or no longer valid). Targets
 * are matched by the bot-side id when both carry one, otherwise by position
 * within {@link STICKY_TARGET_RADIUS_PX} on the wrapped torus, so a body that
 * re-enters through the opposite seam is still the same target
 * (AH-0MXROBHSA0058ALI).
 *
 * Gated by `aimLockEnabled` (off in the compiled defaults) so every pre-change
 * fixture stays byte-identical.
 */
function holdEngagedTarget(
  view: BotBehaviourContext,
  best: NearestTarget<ContentTarget>,
  targets: readonly ContentTarget[],
  player: BotWorldPoint,
  wrapWorld: WrapWorld,
  t: CompetentBotTunables,
): NearestTarget<ContentTarget> {
  if (!t.aimLockEnabled) return best;
  const key = view.goal.id;
  const previous = view.memory.scratch[key] as StickyTarget | undefined;
  let chosen = best;
  if (previous) {
    const sticky = targets.find((candidate) =>
      previous.id !== undefined && candidate.id !== undefined
        ? candidate.id === previous.id
        : routeDistance(previous, candidate, wrapWorld) <=
          STICKY_TARGET_RADIUS_PX,
    );
    if (sticky) {
      chosen = {
        point: sticky,
        distance: routeDistance(player, sticky, wrapWorld),
      };
    }
  }
  view.memory.scratch[key] = {
    ...(chosen.point.id !== undefined ? { id: chosen.point.id } : {}),
    x: chosen.point.x,
    y: chosen.point.y,
  } satisfies StickyTarget;
  return chosen;
}

/** Engages the committed target: the boss alone, or the best enemy/asteroid. */
function engageBehaviour(
  t: CompetentBotTunables,
  content: BotContent,
): BotBehaviour {
  // One reused motion record for the aim solve, allocated with the behaviour
  // (not per tick).
  const aimMotion = createAimTargetMotion();
  // Reused records for the line-of-fire target scan (AH-0MWW2PFU8001J0PM ·
  // RAC4): the tracker estimate and the fire-solution probe are refilled per
  // candidate, so the scan allocates nothing.
  const scanMotion = createAimTargetMotion();
  const scanProbe: FireTarget = { x: 0, y: 0, vx: 0, vy: 0 };
  return {
    id: COMPETENT_BEHAVIOUR_IDS.engage,
    run: (view: BotBehaviourContext) => {
      const player = view.world.player;
      if (!player) return null;
      const isEnemy = view.goal.id === COMPETENT_GOAL_IDS.engageEnemy;
      const isBoss = view.goal.id === COMPETENT_GOAL_IDS.engageBoss;
      // The boss goal owns a boss-only target set, so a nearer regular enemy
      // can never be selected while it is committed (AH-0MVBMESIE003YQ68 ·
      // AC3). It declines when no live boss is present (AC2 validity mirrors
      // this, so the brain would not have committed to it).
      const targets = isBoss
        ? bossTargets(view.world)
        : isEnemy
          ? enemyTargets(view.world, content)
          : asteroidTargets(view.world, content);
      const wrapWorld = botWrapWorld(t);
      // Solve inputs from the ship's live physics through the snapshot seam
      // (AH-0MWR04ZDU0005O8J · AC2): the primary travelling shot's speed is
      // the ship's (350 px/s by default), never the enemy-bullet tell
      // constant, and the turn time is derived from the live rotation model.
      // Both keep the explicit-tuning-override > live > compiled-default
      // precedence, so a snapshot carrying neither keeps the fallbacks.
      // Hoisted above the target choice because the line-of-fire preference
      // judges candidates with them (AH-0MWW2PFU8001J0PM · RAC4).
      const shotSpeed = resolveShotSpeed(t, player.shotSpeed);
      const alignSeconds = resolveAimAlignSeconds(t, player.rotation);
      // The ship's effective weapon reach (AH-0MWPOET5A002IPTP): a target
      // farther than this can never be hit, so the bot must close distance
      // rather than hold station and fire at nothing. `0`/absent keeps the
      // pre-change time-of-flight-only judgement (range gate disabled).
      const weaponRange = player.weaponRange ?? 0;
      const threatWeight = (target: ContentTarget): number =>
        content.resolveEnemy(target.contentId).threat;
      // Standing engagement posture (AH-0MX8U1TT60084LW7 · AC1/AC2): screen
      // the candidates with the shared fire solution and hold the firing line
      // on a hittable target, whichever posture the goal is in. With
      // `holdFireEnabled` the hold-station line-of-fire preference orders the
      // hittable candidates (RAC4); otherwise the nearest hittable one wins.
      // With no hittable candidate the ordinary weighted choice stands and the
      // bot closes the distance (RAC3). The screen runs for either posture —
      // the hold-station posture needs it for its own line-of-fire preference —
      // and both switched off is the pre-change control arm.
      const hittable = t.engagementPostureEnabled || t.holdFireEnabled
        ? resolveHittableTarget(
            targets,
            player,
            threatWeight,
            view,
            t,
            shotSpeed,
            alignSeconds,
            weaponRange,
            t.holdFireEnabled,
            scanMotion,
            scanProbe,
          )
        : null;
      const baseBest =
        hittable ??
        bestWeightedTarget(targets, player, threatWeight, wrapWorld);
      if (!baseBest) return null;
      // Keep the committed body instead of re-picking between equally good
      // ones every tick (AH-0MX8QSRT8000GPL8): a target flip re-points the
      // fixed-forward guns and costs a turn.
      const best = holdEngagedTarget(
        view,
        baseBest,
        targets,
        player,
        wrapWorld,
        t,
      );

      const profile = content.resolveEnemy(best.point.contentId);
      // A bounded archetype (`wrapAware: false`) is aimed and led on the raw
      // route it can actually take (AH-0MXROBKRU0035UDM).
      const routeWorld = routeWrapWorld(profile.wrapAware, wrapWorld);
      const engagementRange = profile.engagementRange ?? t.engagementRange;
      // Weapon-aware standoff (AH-0MXLUFS5T001G8DJ): close to a distance that
      // covers more of the active loadout (coverage-count rule, clamped by the
      // profile/tunable ceiling). Falls back to `engagementRange` when the
      // snapshot carries no per-weapon reaches or the rule is switched off.
      const standoffDistance = weaponAwareStandoff(
        player.weaponReaches,
        engagementRange,
        t.weaponAwareEngagementEnabled,
      );
      const distance = best.distance;
      // Standoff hysteresis (AH-0MWT4BBYO0085CN8 · RAC2): the in/out decision
      // is sticky, so crossing the engagement-range boundary once does not
      // flip the forward/brake decision on the very next tick. Inside the
      // standoff the ship stays inside until the target is the whole band
      // beyond it; outside it keeps closing until it is back inside the range.
      // The forward model still aims at the true `engagementRange`, so the
      // only behaviour the band changes is the toggle itself. A zero band
      // reproduces the pre-change single-boundary rule.
      const band = Math.max(0, t.engagementRangeHysteresis);
      const standoff = standoffScratch(view, COMPETENT_BEHAVIOUR_IDS.engage);
      const inRange =
        standoff.inStandoff === true
          ? distance <= standoffDistance + band
          : distance <= standoffDistance;
      standoff.inStandoff = inRange;
      const holdAim = profile.aim !== 'none';
      // Lead prediction (AC2): aim at where a moving target will be when the
      // forward-firing shot arrives, accounting for the ship's estimated turn
      // time plus the shot's time of flight, iterated to a stable intercept.
      // The velocity is resolved tracker-estimate first, then the snapshot
      // field, then the current position (AH-0MWR04X10002VNDG · AC1) — the
      // same estimate the hazard predictor consumes, so a scripted-motion
      // target with no snapshot velocity is still led.
      //
      // Seam-aware aim (AH-0MVT2VZR7000GS15): both the lead solve and the
      // route to the aim point run on the torus, so a target whose shortest
      // path crosses an edge is led and aimed at through that edge.
      //
      // Class-sampled solve (AH-0MWR051U6003BDB9 · AC3): when the tracked
      // estimate names a real movement class, the lead advances the target
      // along its sampled class trajectory (`advanceHazardMotion`) instead of a
      // straight line; a roamer, an unknown/absent class, a disabled motion
      // model or a stationary target falls back to `interceptPoint`
      // bit-for-bit inside the helper. The reusable sampler scratch lives on
      // `aimMotion`, so the per-tick solve allocates none.
      const motion = resolveAimTargetMotion(
        best.point,
        view.world.hazards,
        aimMotion,
        t.aimLeadFromTracker,
      );
      const aimPoint =
        t.aimLeadEnabled && (motion.vx !== 0 || motion.vy !== 0)
          ? interceptPointClassAware(
              player,
              best.point,
              { x: motion.vx, y: motion.vy },
              motion.hazard?.movementClass,
              shotSpeed,
              alignSeconds,
              t.aimLeadIterations,
              t,
              routeWorld,
              motion.scratch,
            )
          : { x: best.point.x, y: best.point.y };
      const objective = wrappedDelta(player, aimPoint, routeWorld);
      // Kiting (AC3): inside the standoff and needing more separation, hold
      // reverse while keeping the nose on the aim target (the objective still
      // points at the target, so the actuator backs away).  Only fires on a
      // genuine threat — an incoming threatening shot or an imminent hazard
      // collision — not merely because the bot is close to a target.
      const hasThreateningShot = view.world.incomingFire.some(
        (shot) => shot.threatens,
      );
      // A genuine imminent collision is a hazard **other than the engagement
      // target** that threatens the ship: the shared `hazardThreatensPlayer`
      // predicate — the same sampled predictive test the steering fan applies
      // (AH-0MVI4QDN90037DIN · AC2; AH-0MWM0CB2Q003Y6AB) — with the
      // engagement target exempted by the shared identity rule. The target's
      // own proximity is the kiting condition, not a threat, so calm close
      // combat never triggers reverse on its own (AC3).
      const engagementTarget = [best.point];
      const hasImminentHazard = view.world.hazards.some(
        (hazard) =>
          !isHazardExempt(hazard, engagementTarget) &&
          hazardThreatensPlayer(player, hazard, t),
      );
      // Boss attack awareness (AH-0MX2HTNV3004IKEV · AC1/AC3). While the boss
      // fights, two cues should break the calm hold-station posture and make
      // the hull move: a live attack telegraph (≥500 ms of lead before the
      // volley) and a harmful pulse wave whose front is closing on the ship.
      // A harmless (shipped, visual-only) pulse never triggers the dodge, so
      // the wiring is a no-op until AH-0MX35D7AI006ZMUA makes the ring lethal.
      const telegraphing =
        isBoss &&
        view.snapshot.boss?.telegraph?.active === true &&
        (view.snapshot.boss?.telegraph?.remainingMs ?? 0) > 0;
      const pulseThreatens = view.world.pulse?.threatens === true;
      const mustReposition = telegraphing || pulseThreatens;
      // A lateral strafe across the incoming-fire line: perpendicular to the
      // bearing to the boss, so the hull slides off the volley/pulse line
      // instead of sitting on it. `planSteering` still runs the safety fan, so
      // the strafe never drives into a hazard the fan rejects.
      const repositionObjective = mustReposition
        ? lateralStrafe(player, view.world.boss ?? best.point, wrapWorld)
        : null;
      const movementObjective = repositionObjective ?? objective;
      // Hold-station posture (AH-0MWW2PFU8001J0PM · RAC2/RAC3): while the
      // hull is **calm** — nothing incoming threatens it and nothing is on a
      // collision course — and a shot from where it is would connect inside
      // `holdFireHorizonSeconds`, the bot stops driving. It requests no
      // forward and no reverse thrust whatever the distance, and only rotates
      // onto the solved aim bearing, so the weapon axis is held still instead
      // of the hull chasing a standoff. When no shot is likely inside the
      // horizon the ordinary approach/standoff policy runs and the ship moves
      // to where it can hit. Danger always overrides the posture: a
      // threatening shot or an imminent collision keeps the evade/kite paths.
      const solution =
        t.holdFireEnabled && holdAim
          ? evaluateFireSolution(
              player,
              aimPoint,
              {
                shotSpeed,
                alignSeconds,
                horizon: t.holdFireHorizonSeconds,
                weaponRange,
              },
              routeWorld,
            )
          : null;
      // Aim posture (AH-0MX8QSRT8000GPL8): inside the weapon's reach there is
      // nothing to gain by driving — "close until the weapons can reach, then
      // hold and shoot". Holding on reach (not only on an already-solved lead)
      // lets the hull stop and finish its turn onto the target instead of
      // chasing it with the nose still swinging. Gated by the aim posture flag
      // so the compiled defaults keep the pre-change hold rule.
      const inWeaponReach = weaponRange > 0 && distance <= weaponRange;
      const holdStation =
        ((solution !== null && solution.hit) ||
          (t.aimLockEnabled && inWeaponReach && holdAim)) &&
        !hasThreateningShot &&
        !hasImminentHazard &&
        !mustReposition;
      // The kite's eligibility apart from the threat itself: the target is
      // inside the retreat band, the aim axis is held and the retro thruster
      // is available.
      const kiteEligible =
        !holdStation &&
        !mustReposition &&
        holdAim &&
        view.world.reverseEnabled &&
        distance <= t.reverseRetreatRange;
      // Deliberate kite correction (AH-0MY8QWVK20045ADQ): with
      // `reverseKiteBurstMs` set, one hazard-driven kite is a bounded reverse
      // **burst** and then the key rests until the threat clears, so the retro
      // corrects the encounter instead of sitting on for the whole charge.
      // `0` (the compiled factory default) keeps the unlimited pre-change
      // kite bit-for-bit, so every pinned pre-change fixture is unchanged.
      const hazardKite = hazardKiteAllowed(
        view,
        COMPETENT_BEHAVIOUR_IDS.engage,
        t.reverseKiteBurstMs,
        view.dt,
        kiteEligible,
        hasImminentHazard,
      );
      const kite = kiteEligible && (hasThreateningShot || hazardKite);
      // Reverse-into-minerals retreat (AH-0MXLSW8A6009B3KE review): while the
      // bot is firing at the enemy it is engaging (calm, aim held) and a
      // mineral lies in the strip directly behind it, back into the mineral
      // under reverse thrust. The fixed-forward guns stay on the enemy (the
      // aim bearing is unchanged) so the bot keeps firing while it sweeps the
      // pickup up, and it only starts at its standoff (`holdStation`/`inRange`)
      // or while already backing — never fighting the closing approach. The
      // retreat stops as soon as the mineral is no longer behind, range slack
      // to the enemy runs out, or a threat appears (the kite/evade paths own
      // that). `reverseIntoMineralsSpeed` caps the backward speed so it backs
      // in slowly: reverse is requested only below the cap, otherwise the ship
      // coasts on friction.
      const calm = !hasThreateningShot && !hasImminentHazard && !mustReposition;
      const mineralBehind =
        isEnemy &&
        holdAim &&
        calm &&
        view.world.reverseEnabled &&
        weaponRange > 0
          ? reverseIntoMineralsTarget(
              player,
              aimPoint,
              distance,
              view.world.minerals,
              weaponRange,
              t,
              wrapWorld,
            )
          : null;
      const backingState = reverseIntoMineralsScratch(
        view,
        COMPETENT_BEHAVIOUR_IDS.engage,
      );
      const inBacking =
        mineralBehind !== null &&
        (holdStation || inRange || backingState.backing);
      backingState.backing = inBacking;
      const objectiveLength = Math.hypot(objective.x, objective.y);
      const ux = objectiveLength > 1e-6 ? objective.x / objectiveLength : 0;
      const uy = objectiveLength > 1e-6 ? objective.y / objectiveLength : 0;
      const retreatSpeed = -(
        (view.snapshot.player?.vx ?? 0) * ux +
        (view.snapshot.player?.vy ?? 0) * uy
      );
      const reverseIntoMinerals =
        inBacking && retreatSpeed <= t.reverseIntoMineralsSpeed;
      const thrust = inBacking
        ? false
        : holdStation
          ? false
          : mustReposition
            ? true
            : inRange && holdAim
              ? false
              : mayThrust(view.snapshot, t, distance, standoffDistance);
      // Brake-assist (AC1) while closing when forward thrust would overshoot.
      // Only **outside** the standoff band: inside it the ship holds the
      // standoff and coasts, so the retro thruster never fires back-and-forth
      // with the forward press across the boundary
      // (AH-0MWT4BBYO0085CN8 · RAC2).
      const brake =
        !inBacking &&
        !holdStation &&
        !inRange &&
        !thrust &&
        !kite &&
        view.world.reverseEnabled &&
        mayReverse(view.snapshot, t, distance, standoffDistance);
      return planSteeringWithTarget(
        movementObjective,
        view.world,
        t,
        {
          // Inside the standoff, keep the hull aimed at the target and coast so
          // the forward-firing weapon stays on it (AC3). Outside, close while
          // the forward model allows. An archetype with `aim: 'none'` never
          // holds the axis.
          thrust,
          longTravel: distance >= t.longTravelDistance,
          reverse: mustReposition
            ? false
            : inBacking
              ? reverseIntoMinerals
              : kite || brake,
          // The engagement target is exempt from the *predictive* hazard test:
          // the bot deliberately aims at it, so predicting a collision with it
          // would reject the aim bearing and break engagement. It still keeps
          // the positional danger-margin rule (AH-0MVI4QDN90037DIN · AC2).
          // For a **boss** the exemption is refined to only the bearings that
          // aim through it, so the figure-of-8 body cannot be flown into on any
          // other bearing (AH-0MX2HTNV3004IKEV · AC2); regular enemies keep the
          // full exemption the hazard-motion sweep relies on.
          exemptHazards: [
            {
              x: best.point.x,
              y: best.point.y,
              ...(best.point.id !== undefined ? { id: best.point.id } : {}),
              ...(isBoss ? { refineFutureWhenNotAimedThrough: true } : {}),
            },
          ],
          // Mark the intent as an aim intent so the governor's `skill` error can
          // perturb it (and only it) when the designer lowers skill (AC3).
          aim: holdAim && !mustReposition,
          // Holding station: no throttle press at all, whatever bearing the
          // safety fan chooses (AH-0MWW2PFU8001J0PM · RAC2). The hull only
          // rotates onto the solved aim bearing. The reverse-into-minerals
          // retreat uses the same suppression so the aim fan cannot add a
          // forward press while the hull backs into a mineral.
          hold: holdStation || inBacking,
          // The firing axis is authoritative for a **driving** aim plan
          // (AH-0MX8QSRT8000GPL8 audit rejection): the safety fan must not
          // trade the weapon axis away for clearance or for loose incoming
          // fire. The hold-station posture keeps the ordinary fan: on the
          // recorded per-class accuracy matrix locking a held aim onto the
          // solved lead point cost diver/patroller hits, because the lead
          // solve and the path-around interact there — measured evidence is in
          // docs/BOT_FRAMEWORK.md §9.21. Off in the compiled defaults so
          // pre-change fixtures are byte-identical; the shipped preset turns
          // it on.
          aimLock: t.aimLockEnabled,
          courseState: view.memory.committedBearing,
          dt: view.dt,
        },
        // The engaged target's bot-side identity, so the governor can decay the
        // adaptive aim error on confirmed hits and re-arm it on a target
        // change (AH-0MWR057Q8004PBOD · AC4). Non-aim plans carry none.
        holdAim ? best.point.id : undefined,
      );
    },
  };
}

/**
 * Evades: heads away from the weighted centroid of the shots that threaten
 * the ship, or away from the nearest hazard when no shot threatens. The
 * steering fan paths around anything else in the way (AC2).
 */
function evadeBehaviour(t: CompetentBotTunables): BotBehaviour {
  return {
    id: COMPETENT_BEHAVIOUR_IDS.evade,
    run: (view: BotBehaviourContext) => {
      const player = view.world.player;
      if (!player) return null;

      const threatening = view.world.incomingFire.filter(
        (shot) => shot.threatens,
      );
      const wrapWorld = botWrapWorld(t);
      let ax = 0;
      let ay = 0;
      if (threatening.length > 0) {
        for (const shot of threatening) {
          // Measure the shot on the torus and flee along the wrapped route, so
          // a shot that arrived across a seam is escaped *through* the seam
          // rather than toward it (AH-0MVT2W10L003VV1U).
          const dx = wrappedAxisDelta(
            player.x,
            shot.source.x,
            wrapWorld.width,
          );
          const dy = wrappedAxisDelta(
            player.y,
            shot.source.y,
            wrapWorld.height,
          );
          const distance = Math.hypot(dx, dy);
          const weight = 1 / (1 + distance);
          ax += -dx * weight;
          ay += -dy * weight;
        }
      } else if (view.world.pulse?.threatens) {
        // Flee a harmful boss pulse front radially outward from the ring centre
        // (AH-0MX2HTNV3004IKEV · AC3). A harmless (shipped, visual-only) ring
        // never reports `threatens`, so this branch is dormant until
        // AH-0MX35D7AI006ZMUA makes the wave lethal.
        const pulse = view.world.pulse;
        const away = wrappedDelta(pulse, player, wrapWorld);
        ax = away.x;
        ay = away.y;
      } else {
        const nearest = nearestTarget(view.world.hazards, player, wrapWorld);
        if (nearest) {
          const away = wrappedDelta(
            nearest.point,
            player,
            routeWrapWorld(nearest.point.wrapAware, wrapWorld),
          );
          ax = away.x;
          ay = away.y;
        }
      }

      if (ax === 0 && ay === 0) return idleIntent();
      return planSteering({ x: ax, y: ay }, view.world, t, {
        thrust: true,
        longTravel: false,
        courseState: view.memory.committedBearing,
        dt: view.dt,
      });
    },
  };
}

/**
 * The idle-time sweep (AH-0MX8U1T4T006UYOG · AC2; lifecycle patrol in
 * AH-0MX8U1UHA008Y0OQ).
 *
 * Kept on the run's {@link BotBehaviourContext.memory} (not in a closure) so a
 * run restart resets the orbit with every other piece of bot memory, and so
 * the sweep phase is a pure function of the injected `dt` (no wall clock).
 */
interface PatrolScratch {
  /** Current orbit angle (radians) around the sweep's centre. */
  radians: number;
}

/** Resolves the sweep orbit scratch, creating it on first use. */
function patrolScratch(view: BotBehaviourContext, key: string): PatrolScratch {
  const scratchKey = `${key}:patrol`;
  const existing = view.memory.scratch[scratchKey] as PatrolScratch | undefined;
  if (existing) return existing;
  const created: PatrolScratch = { radians: 0 };
  view.memory.scratch[scratchKey] = created;
  return created;
}

/**
 * Resolves the centre of the sweep orbit: the playfield centre for the centre
 * drift, the next spawn region for the lifecycle patrol
 * (AH-0MX8U1UHA008Y0OQ). Returning `null` declines the tick.
 *
 * Re-resolved every tick, so the patrol centre follows the ship: as the ship
 * closes on one region the estimated next spawn region moves to the far side
 * of the field, which is what makes the patrol cross the arena instead of
 * parking in a corner.
 */
type SweepCentreResolver = (
  view: BotBehaviourContext,
  t: CompetentBotTunables,
) => BotWorldPoint | null;

/**
 * Sweeps/patrols a circle while nothing is actionable (AH-0MX8U1T4T006UYOG ·
 * AC2, lifecycle posture AH-0MX8U1UHA008Y0OQ · AC1/AC2): the target outcome is
 * that the ship never freezes, so the fallback always returns a purposeful
 * motion.
 *
 * The orbit point advances by `patrolAngularSpeed · dt` each decision tick and
 * the behaviour steers at it through the shared safety fan, so the sweep is
 * hazard-aware exactly like every other course. `patrolRadius` sets the circle
 * around the resolved centre and `repositionRadius` the arrival tolerance (the
 * old idle band).
 *
 * There is deliberately **no idle branch**: when the ship is already on the
 * orbit point it steers along the orbit's tangent instead, so the all-false
 * idle intent can never come out of this behaviour, whatever the tunables say.
 *
 * The sweep only ever **steers**: it never aims and never fires, so the
 * run-end fire suppression (`playerFireSuppressed`) and the victory/transition
 * holds keep their behaviour unchanged — the posture cannot fight them.
 */
function orbitSweepBehaviour(
  t: CompetentBotTunables,
  id: string,
  resolveCentre: SweepCentreResolver,
): BotBehaviour {
  return {
    id,
    run: (view: BotBehaviourContext) => {
      const player = view.world.player;
      if (!player) return null;
      const centre = resolveCentre(view, t);
      if (!centre) return null;
      const scratch = patrolScratch(view, id);
      const step = Number.isFinite(view.dt) && view.dt > 0 ? view.dt : 0;
      const radians =
        (scratch.radians + t.patrolAngularSpeed * step) % (Math.PI * 2);
      scratch.radians = radians;

      const radius = Math.max(0, t.patrolRadius);
      const orbit = {
        x: centre.x + Math.cos(radians) * radius,
        y: centre.y + Math.sin(radians) * radius,
      };
      const wrapWorld = botWrapWorld(t);
      let objective = wrappedDelta(player, orbit, wrapWorld);
      const distance = Math.hypot(objective.x, objective.y);
      if (distance < 1e-6) {
        // Already on the orbit point: follow the orbit's tangent so the sweep
        // keeps moving instead of producing the all-false idle intent.
        objective = { x: -Math.sin(radians), y: Math.cos(radians) };
      }
      // Coast to a stop at the edge of the arrival band rather than thrusting
      // to the exact point (AH-0MWJ1680Z001QYV2 audit rejection): the forward
      // model treats the band radius as the arrival radius, so the ship stops
      // inside it instead of overshooting the orbit point.
      return planSteering(objective, view.world, t, {
        thrust: mayThrust(view.snapshot, t, distance, t.repositionRadius),
        longTravel: distance >= t.longTravelDistance,
        courseState: view.memory.committedBearing,
        dt: view.dt,
      });
    },
  };
}

/** The playfield centre: the pre-change idle posture (centre drift). */
function playfieldCentre(
  _view: BotBehaviourContext,
  t: CompetentBotTunables,
): BotWorldPoint {
  return { x: t.playfieldWidth / 2, y: t.playfieldHeight / 2 };
}

/**
 * The next spawn region: the quadrant centre farthest from the ship
 * (AH-0MX8U1UHA008Y0OQ). Derived from snapshot data only — the ship position
 * and the playfield size already on the tunables — so the AI layer never reads
 * a scene field.
 *
 * This mirrors the scene's portal rule: `placeWavePortal` opens the next
 * wave's wormhole at the in-bounds point with the greatest clearance from the
 * ship, so the region it is most likely to appear in is the far side of the
 * field. A ship closer than half a field is left with a stable target; once it
 * crosses the halfway line the estimated region flips, so the patrol keeps
 * covering the arena rather than parking.
 */
function spawnRegionCentre(
  view: BotBehaviourContext,
  t: CompetentBotTunables,
): BotWorldPoint | null {
  const player = view.world.player;
  if (!player) return null;
  const wrapWorld = botWrapWorld(t);
  return farthestSpawnRegion(player, {
    width: wrapWorld.width,
    height: wrapWorld.height,
  });
}

/**
 * The centre-drift fallback (AH-0MX8U1T4T006UYOG · AC2): sweeps a circle
 * around the playfield centre. Committed only when the lifecycle posture is
 * `drift` (nothing actionable, no reported lifecycle gap), so a reported
 * inter-wave/spawn window is the patrol's instead.
 */
function repositionBehaviour(t: CompetentBotTunables): BotBehaviour {
  return orbitSweepBehaviour(
    t,
    COMPETENT_BEHAVIOUR_IDS.reposition,
    playfieldCentre,
  );
}

/**
 * The lifecycle patrol fallback (AH-0MX8U1UHA008Y0OQ · AC1/AC2): while the
 * screen is empty and the run is in a lifecycle gap — between waves, during
 * the wave/level transition pause, or while the wave's enemies are still
 * growing in the wormhole — the ship sweeps around the next spawn region
 * instead of drifting near the centre, so the run has no dead time.
 *
 * The collection goals still own a leftover pickup (they outrank this band),
 * so "sweep leftovers first, then patrol" is the structural precedence.
 */
function patrolBehaviour(t: CompetentBotTunables): BotBehaviour {
  return orbitSweepBehaviour(t, COMPETENT_BEHAVIOUR_IDS.patrol, spawnRegionCentre);
}

/**
 * Builds the competent behaviour set.
 *
 * @param t — competent tunables.
 * @param content — content registry; defaults to an empty registry whose
 *   neutral profiles preserve the pre-content behaviour.
 */
export function createCompetentBehaviours(
  t: CompetentBotTunables,
  content: BotContent = createBotContent(),
): BehaviourRegistry {
  return createBehaviourRegistry([
    collectBehaviour(t, content),
    engageBehaviour(t, content),
    evadeBehaviour(t),
    repositionBehaviour(t),
    patrolBehaviour(t),
  ]);
}

/** Re-exported for callers that want the world type alongside behaviours. */
export type { BotWorld };
