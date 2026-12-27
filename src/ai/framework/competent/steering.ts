/**
 * Pure steering primitives for the structured competent bot
 * (AH-0MUY08WX3000ZEVO, AC2/AC3/AC4).
 *
 * Goals decide *what* to do; behaviours use these helpers to decide *how* to
 * fly there. Everything here is a pure function of the derived
 * {@link BotWorld} and the tunables, so a steering decision is reproducible
 * and testable in isolation.
 *
 * ## Predictive path-around (AC2)
 *
 * The legacy decision rejected any cardinal direction that crossed a shot
 * line, which stalls the ship when every cardinal is blocked or makes it
 * twitch between adjacent cardinals. Instead, {@link planSteering} samples a
 * fan of bearings around the objective (the direct bearing first, then
 * offsets), evaluates each one's predicted clearance against hazards and
 * incoming fire, and picks the safe bearing that best trades objective
 * progress against clearance. When no bearing is safe it takes the one with
 * the greatest clearance — the least-bad escape — so the ship always moves
 * rather than freezing.
 *
 * ## Survival is a hard constraint (AC4)
 *
 * Every behaviour routes its intent through {@link planSteering}, so the
 * never-suicide property holds regardless of which goal is committed. A
 * bearing is unsafe when it drives toward a hazard inside the danger margin,
 * or is predicted to pass within the threat radius of an in-flight shot (or a
 * fire-tell shot) inside the prediction horizon.
 *
 * ## Wrap-around arena (AH-0MVT2VYN40076JKX)
 *
 * The four arena edges are **not** walls: the ship crosses an edge and
 * reappears on the opposite side, so reaching an edge never makes a bearing
 * unsafe or discounts its clearance (AH-0MVT2VYN40076JKX ·
 * AH-0MXROBAX0002NNT0). Clearance is scored only against genuine hazards and
 * incoming fire; the objective itself should already be a wrapped delta
 * (see {@link bearingTo}).
 *
 * ## Predictive hazard avoidance (AH-0MVI4QDN90037DIN · AC2)
 *
 * Hazards are no longer treated as stationary points when the bot has a
 * velocity estimate for them: with `hazardPredictionEnabled` on, a bearing is
 * also unsafe when the ship and the moving hazard are predicted to come
 * within `threatRadius` inside the hazard's threat window. A hazard with no (or
 * zero) estimate keeps exactly the positional `dangerMargin` rule, so
 * disabled/zero-velocity behaviour is bit-for-bit unchanged.
 *
 * ## One sampled predictive test for every hazard consumer (AH-0MWM0CB2Q003Y6AB)
 *
 * The fan's hazard rejection, {@link hazardThreatensPlayer} and the `engage`
 * kiting gate all delegate to `predictMinimumSeparation`
 * (`src/ai/framework/hazardMotionModel.ts`) — there is no second
 * closest-approach copy in the decision path. With `hazardMotionModelEnabled`
 * on, that one test follows each hazard's movement-class trajectory over the
 * class-scaled horizon (`hazardClassHorizonScale`): the classes whose threat is
 * a discrete commit later in the window (`diver`, `patroller`) over a longer
 * window, everything else — `chaser`, `roamer`, `formation` — over exactly the
 * configured `hazardPredictionHorizon`. With the model off it reproduces the previous fixed-velocity
 * solve (and its configured horizon) bit-for-bit, and a hazard on the
 * {@link HazardExemption} list (the engagement target) keeps only the
 * positional rule.
 *
 * The fan still precomputes the direction-independent relative geometry once
 * per tick and threads a reusable sampling record through it, so the sampled
 * rejection adds no per-bearing `Map`/geometry churn (AH-0MWGUN4P2003003P
 * precedent).
 *
 * ## Aim / fire reasoning (AC3)
 *
 * {@link planSteering} keeps the **direct** bearing (offset `0`) as the
 * highest-progress candidate, so an aimed combat behaviour that is safe and
 * within range points the hull straight at its target and coasts, keeping the
 * forward-firing weapon on the enemy, instead of aiming only by accident of
 * its travel direction.
 *
 * ## Seam-aware aim (AH-0MVT2VZR7000GS15)
 *
 * {@link bearingTo} and {@link interceptPoint} accept an optional
 * {@link WrapWorld}. With one, deltas follow the **shortest wrapped path** and
 * the lead solve measures time of flight on the torus, so aim and lead cross a
 * seam when that route is shorter (firing off one edge to arrive from the
 * opposite one). The maths is the shared `src/utils/wrapGeometry.ts`
 * implementation — this module adds no second seam model. Omitting the world
 * keeps the legacy raw Euclidean result, bit-for-bit.
 *
 * ## Class-sampled aim (AH-0MWR051U6003BDB9)
 *
 * {@link interceptPoint} is a constant-velocity lead.
 * {@link interceptPointClassAware} is its sibling that advances the target along
 * its **movement-class** trajectory (`advanceHazardMotion`, the predictor's
 * single definition of each class's motion) and re-estimates the time of flight
 * from the sampled point, so a homing chaser, a committed diver, an attacking
 * patroller or a reversing formation is led where it will actually fly. It
 * reduces to {@link interceptPoint} bit-for-bit for `roamer`, an unknown class,
 * a disabled motion model or a stationary target, and shares the sampler's
 * bounded step budget and reusable scratch.
 *
 * @module src/ai/framework/competent/steering
 */

import type { BotSteeringIntent } from '../../botDecision';
import type { BotSnapshot } from '../../botSnapshot';
import type {
  BotWorld,
  BotHazardPoint,
  BotWorldPoint,
  IncomingFireThreat,
} from '../worldModel';
import type { CompetentBotTunables } from './tunables';
import {
  resolveFrictionDeceleration,
  resolvePlayerSpeed,
  resolveReverseAcceleration,
  resolveReverseMaxSpeed,
} from './tunables';
import {
  wrapPosition,
  wrappedAxisDelta,
  wrappedBearing,
  wrappedDistance,
  type WrapWorld,
} from '../../../utils/wrapGeometry';
import { routeAxisDelta } from '../wrapGeometry';
import {
  HAZARD_MOTION_MAX_SAMPLES,
  HAZARD_MOTION_SAMPLE_STEP,
  advanceHazardMotion,
  closestApproachFromDelta,
  isKnownMovementClass,
  predictMinimumSeparation,
  type HazardMotionScratch,
} from '../hazardMotionModel';
import type { EnemyMovementClass } from '../../../core/configTypes';
import type { CommittedBearingState } from '../commitment';

/** Epsilon for float comparisons. */
const EPS = 1e-6;

/**
 * The "no wrap model" world: a non-positive axis means the wrap helpers pass
 * coordinates through and a formation never reflects (see `wrapGeometry`).
 * Used by the sampled intercept when the caller supplies no torus.
 */
const NO_WRAP_WORLD: WrapWorld = { width: 0, height: 0 };

/** A clearance evaluation for one candidate bearing. */
export interface DirectionSafety {
  /** Whether taking this bearing risks a collision. */
  readonly safe: boolean;
  /** Predicted minimum clearance (px); clamped to the clearance cap. */
  readonly clearance: number;
}

/** An all-false intent (the bot holds station). */
export function idleIntent(): BotSteeringIntent {
  return {
    up: false,
    down: false,
    left: false,
    right: false,
    dirX: 0,
    dirY: 0,
    thrust: false,
    longTravel: false,
    reverse: false,
  };
}

/** Normalises a vector, returning the zero vector for a zero/NaN input. */
export function normalise(x: number, y: number): BotWorldPoint {
  const len = Math.hypot(x, y);
  if (!Number.isFinite(len) || len < EPS) return { x: 0, y: 0 };
  return { x: x / len, y: y / len };
}

/** Unit bearing from `from` toward `to`.
 *
 * With a {@link WrapWorld} the bearing follows the **shortest wrapped path**
 * (seam-aware aim), so a target across an edge is pointed at through that
 * edge; without one the legacy raw bearing is returned unchanged.
 */
export function bearingTo(
  from: BotWorldPoint,
  to: BotWorldPoint,
  world?: WrapWorld,
): BotWorldPoint {
  if (world) return wrappedBearing(from, to, world);
  return normalise(to.x - from.x, to.y - from.y);
}

/**
 * Solves the **intercept point** for a moving target and a finite-speed
 * projectile (AH-0MV1DUSM2005HL98 · AC2).
 *
 * The classic lead rule: the target advances by its velocity over the total
 * engagement time — the ship's estimated time-to-align (`alignSeconds`) plus
 * the projectile's time-of-flight to the predicted point — and the flight
 * time is re-estimated from the predicted point each iteration, so the
 * solution converges. Returns the enemy position unchanged when its velocity
 * is zero (so a stationary target reduces exactly to the legacy aim).
 *
 * Pure and deterministic: the same inputs always yield the same point.
 * `projectileSpeed <= 0` (unknown) leaves the target at its current position
 * after accounting only for `alignSeconds`.
 *
 * ## Seam-aware lead (AH-0MVT2VZR7000GS15)
 *
 * With a {@link WrapWorld} the solve runs on the torus: the predicted point is
 * the target advanced by its velocity, wrapped onto the playfield, and the
 * shot's time of flight is measured along the **shortest wrapped route** to
 * it. A lead solution that must cross a seam is therefore still produced, and
 * a stationary target reduces to its position wrapped onto the torus (so the
 * caller's wrapped bearing aims along the short route). Without a world the
 * legacy raw Euclidean solve is unchanged.
 *
 * @param shooter — the firing ship's position.
 * @param target — the target's current position.
 * @param targetVelocity — the target's velocity (px/s).
 * @param projectileSpeed — the projectile's speed (px/s).
 * @param alignSeconds — estimated time for the ship to finish its turn.
 * @param iterations — refine passes; one or more (clamped).
 * @param world — optional torus; omit for the legacy raw solve.
 */
export function interceptPoint(
  shooter: BotWorldPoint,
  target: BotWorldPoint,
  targetVelocity: BotWorldPoint,
  projectileSpeed: number,
  alignSeconds: number,
  iterations: number,
  world?: WrapWorld,
): BotWorldPoint {
  const align = Math.max(0, Number.isFinite(alignSeconds) ? alignSeconds : 0);
  const steps = Math.max(1, Math.floor(iterations));
  const hasSpeed = Number.isFinite(projectileSpeed) && projectileSpeed > EPS;
  // The predicted point is the target advanced by its velocity, kept on the
  // torus when a wrap world is supplied (its duplicate is equivalent, and an
  // on-world point keeps the returned intercept point meaningful).
  const predict = (t: number): BotWorldPoint => {
    const x = target.x + targetVelocity.x * t;
    const y = target.y + targetVelocity.y * t;
    return world ? wrapPosition(x, y, world) : { x, y };
  };
  let t = align;
  for (let i = 0; i < steps; i += 1) {
    const predicted = predict(t);
    if (!hasSpeed) return predicted;
    const flight = world
      ? wrappedDistance(shooter, predicted, world) / projectileSpeed
      : Math.hypot(predicted.x - shooter.x, predicted.y - shooter.y) /
        projectileSpeed;
    t = align + flight;
  }
  return predict(t);
}

/**
 * Walks a target's **movement-class trajectory** from its current position for
 * `t` seconds, advancing at most `maxSteps` samples over at most `horizon`
 * seconds of class motion, and leaves the sampled state in `state` (reused,
 * never replaced).
 *
 * The class model is trusted only for the predictor's horizon: past
 * `horizon` the target is extrapolated at the velocity the sampled path ended
 * with, so a long shot at a reversing formation cannot be over-led by a
 * speculative bounce (AH-0MWR051U6003BDB9 · AC3). The step size is the
 * predictor's nominal `HAZARD_MOTION_SAMPLE_STEP`, stretched to cover the
 * window when the step cap binds — the same discipline
 * `predictMinimumSeparation` applies to its horizon. No allocation and no wall
 * clock.
 *
 * @returns whether a `formation` path reflected at an arena bound (the only
 *   class whose sampled path can stay on its fitted velocity: a formation that
 *   does not reflect **is** the legacy straight-line lead).
 */
function walkHazardClass(
  movementClass: EnemyMovementClass,
  state: HazardMotionScratch,
  target: BotWorldPoint,
  velocity: BotWorldPoint,
  shooter: BotWorldPoint,
  t: number,
  horizon: number,
  maxSteps: number,
  world: WrapWorld,
): boolean {
  state.x = target.x;
  state.y = target.y;
  state.vx = velocity.x;
  state.vy = velocity.y;
  const window = Math.max(0, Math.min(t, horizon));
  const wanted = Math.max(1, Math.ceil(window / HAZARD_MOTION_SAMPLE_STEP));
  const steps = Math.min(maxSteps, wanted);
  const dt = window > 0 ? window / steps : 0;
  const tracksReflection = movementClass === 'formation';
  let reflected = false;
  for (let i = 0; i < steps; i += 1) {
    const vx = state.vx;
    const vy = state.vy;
    advanceHazardMotion(movementClass, state, shooter.x, shooter.y, dt, world);
    if (
      tracksReflection &&
      (Math.sign(state.vx) !== Math.sign(vx) ||
        Math.sign(state.vy) !== Math.sign(vy))
    ) {
      reflected = true;
    }
  }
  // Beyond the trust window the model contributes nothing new: continue along
  // the heading it ended on (the fitted velocity for a straight class).
  const remainder = Math.max(0, t - window);
  if (remainder > 0) {
    state.x += state.vx * remainder;
    state.y += state.vy * remainder;
  }
  return reflected;
}

/** A sampled class-state point, wrapped onto the torus when one is supplied. */
function classStatePoint(
  state: HazardMotionScratch,
  world?: WrapWorld,
): BotWorldPoint {
  return world ? wrapPosition(state.x, state.y, world) : { x: state.x, y: state.y };
}

/**
 * The legacy {@link interceptPoint} solve, with an optional torus — the exact
 * fallback every unsupported case delegates to (AH-0MWR051U6003BDB9 · AC3).
 */
function legacyInterceptPoint(
  shooter: BotWorldPoint,
  target: BotWorldPoint,
  targetVelocity: BotWorldPoint,
  projectileSpeed: number,
  alignSeconds: number,
  iterations: number,
  world?: WrapWorld,
): BotWorldPoint {
  return world
    ? interceptPoint(
        shooter,
        target,
        targetVelocity,
        projectileSpeed,
        alignSeconds,
        iterations,
        world,
      )
    : interceptPoint(
        shooter,
        target,
        targetVelocity,
        projectileSpeed,
        alignSeconds,
        iterations,
      );
}

/**
 * Solves the **class-aware intercept point**: the lead target is advanced along
 * its movement-class trajectory instead of a straight line
 * (AH-0MWR051U6003BDB9 · AC3).
 *
 * `interceptPoint` is a constant-velocity lead: it never consults the movement
 * class, so a curving chaser, a committed diver, an attacking patroller or a
 * reversing formation is led along a line it will not fly. This sibling solve
 * advances the target with {@link advanceHazardMotion} — the predictor's
 * single definition of each class's motion — re-estimating the time of flight
 * from the sampled point on every pass, so the shot is aimed where a curving
 * target will actually be.
 *
 * ## Exact fallbacks
 *
 * There is no behavioural change unless the target has a **moving estimate**
 * and a **sampled class**: `roamer`, an unknown/absent class, a disabled
 * motion model (`tunables.hazardMotionModelEnabled = false`), no positive
 * `hazardPredictionHorizon` trust window, a `formation` whose path never
 * reaches an arena bound (it flew exactly its fitted velocity, the same rule
 * the predictor applies to a straight class path) or a stationary target all
 * delegate to {@link interceptPoint}, so their result is bit-for-bit the legacy
 * solve (including the wrapped stationary aim).
 *
 * ## Bounded, allocation-free sampling
 *
 * The sampler reuses the predictor's step grid and scratch discipline: at
 * most `HAZARD_MOTION_MAX_SAMPLES` class steps in total, split across the
 * (clamped) iteration passes, so raising `iterations` can never multiply the
 * per-tick budget beyond the predictor's own worst case. The class model is
 * trusted only for the predictor's configured
 * `hazardPredictionHorizon` of lead time; beyond it the target continues on
 * the heading the sampled path ended with, so a long shot at a reversing
 * formation is never over-led by a speculative bounce. Callers on the per-tick
 * path pass a reusable {@link HazardMotionScratch} to avoid allocating sampler
 * state. No wall clock, no RNG: repeated calls on the same inputs return
 * identical points.
 *
 * ## Seam-aware
 *
 * With a {@link WrapWorld} the sampled trajectory pursues the ship on the
 * wrapped shortest route, the shot's time of flight is measured wrapped, and
 * the returned point is wrapped onto the torus (AH-0MVT2VZR7000GS15
 * preserved).
 *
 * @param shooter — the firing ship's position.
 * @param target — the target's current position.
 * @param targetVelocity — the target's fitted velocity (px/s).
 * @param movementClass — the target's movement class, when known.
 * @param projectileSpeed — the projectile's speed (px/s).
 * @param alignSeconds — estimated time for the ship to finish its turn.
 * @param iterations — refinement passes; clamped to `[1, HAZARD_MOTION_MAX_SAMPLES]`.
 * @param tunables — the competent tunables (motion-model toggle and the
 *   predictor's trust horizon).
 * @param world — optional torus; omit for the legacy raw solve.
 * @param scratch — optional reusable sampler state (allocation-free per tick).
 */
export function interceptPointClassAware(
  shooter: BotWorldPoint,
  target: BotWorldPoint,
  targetVelocity: BotWorldPoint,
  movementClass: EnemyMovementClass | undefined,
  projectileSpeed: number,
  alignSeconds: number,
  iterations: number,
  tunables: Pick<
    CompetentBotTunables,
    'hazardMotionModelEnabled' | 'hazardPredictionHorizon'
  >,
  world?: WrapWorld,
  scratch?: HazardMotionScratch,
): BotWorldPoint {
  // The class model is trusted for the predictor's configured horizon: past
  // it the target continues straight (see `walkHazardClass`). A missing or
  // non-physical horizon leaves no trust window, so the legacy solve stands.
  const classHorizon =
    Number.isFinite(tunables.hazardPredictionHorizon) &&
    tunables.hazardPredictionHorizon > 0
      ? tunables.hazardPredictionHorizon
      : 0;
  // Exact fallbacks: the legacy solve, bit-for-bit.
  if (
    !tunables.hazardMotionModelEnabled ||
    classHorizon <= 0 ||
    !isKnownMovementClass(movementClass) ||
    movementClass === 'roamer' ||
    (targetVelocity.x === 0 && targetVelocity.y === 0)
  ) {
    return legacyInterceptPoint(
      shooter,
      target,
      targetVelocity,
      projectileSpeed,
      alignSeconds,
      iterations,
      world,
    );
  }
  const align = Math.max(0, Number.isFinite(alignSeconds) ? alignSeconds : 0);
  // Clamp the pass count so `passes × steps-per-pass` can never exceed the
  // predictor's total sample budget (bounded work per decision tick).
  const passes = Math.min(
    HAZARD_MOTION_MAX_SAMPLES,
    Math.max(1, Math.floor(iterations)),
  );
  const stepsPerPass = Math.max(1, Math.floor(HAZARD_MOTION_MAX_SAMPLES / passes));
  const hasSpeed = Number.isFinite(projectileSpeed) && projectileSpeed > EPS;
  const modelWorld = world ?? NO_WRAP_WORLD;
  // Reuse the caller's per-tick state when supplied: a fresh record per engage
  // tick is pure churn on the hot path.
  const state: HazardMotionScratch = scratch ?? { x: 0, y: 0, vx: 0, vy: 0 };

  // `projectileSpeed <= 0` (unknown) matches the legacy solve: the target
  // advances only by the alignment term and stops.
  if (!hasSpeed) {
    const reflected = walkHazardClass(
      movementClass,
      state,
      target,
      targetVelocity,
      shooter,
      align,
      classHorizon,
      stepsPerPass,
      modelWorld,
    );
    // A formation that never reaches a bound flew exactly its fitted velocity
    // over the lead window — the legacy straight-line solve, bit-for-bit (the
    // same rule the predictor applies to a straight class path).
    return movementClass === 'formation' && !reflected
      ? legacyInterceptPoint(
          shooter,
          target,
          targetVelocity,
          projectileSpeed,
          alignSeconds,
          iterations,
          world,
        )
      : classStatePoint(state, world);
  }

  let t = align;
  for (let pass = 0; pass < passes; pass += 1) {
    walkHazardClass(
      movementClass,
      state,
      target,
      targetVelocity,
      shooter,
      t,
      classHorizon,
      stepsPerPass,
      modelWorld,
    );
    const flight = world
      ? wrappedDistance(shooter, state, world) / projectileSpeed
      : Math.hypot(state.x - shooter.x, state.y - shooter.y) / projectileSpeed;
    t = align + flight;
  }
  const reflected = walkHazardClass(
    movementClass,
    state,
    target,
    targetVelocity,
    shooter,
    t,
    classHorizon,
    stepsPerPass,
    modelWorld,
  );
  // A formation that never reaches a bound flew exactly its fitted velocity
  // over the lead window — the legacy straight-line solve, bit-for-bit.
  return movementClass === 'formation' && !reflected
    ? legacyInterceptPoint(
        shooter,
        target,
        targetVelocity,
        projectileSpeed,
        alignSeconds,
        iterations,
        world,
      )
    : classStatePoint(state, world);
}

/**
 * Whether a hazard threatens the player right now (AH-0MVI4QDN90037DIN ·
 * AC2; class-shaped sampling AH-0MWM0C9F9006HNXV).
 *
 * With prediction enabled and a non-zero velocity estimate, the hazard is a
 * threat when the player (moving at `vx`/`vy`) and the hazard are predicted to
 * come within `threatRadius` inside the hazard's threat window. Prediction runs
 * through {@link predictMinimumSeparation}, so with the motion model enabled
 * the hazard is followed along its **movement-class trajectory** (a chaser's
 * pursuit, a diver's dive, a patroller's attack run, a formation's edge
 * reversal) over the **class-scaled horizon** (`hazardClassHorizonScale`; the
 * non-committing classes stay at the configured `hazardPredictionHorizon`) and
 * the minimum separation over that sampled path decides the threat. With the motion model disabled or the
 * class unknown the solve is the previous fixed-velocity closest approach on
 * the configured horizon, bit-for-bit. Otherwise (prediction off, or the
 * hazard is stationary/untracked) it is a threat when it is inside
 * `dangerMargin`, exactly today's positional rule.
 *
 * Shared by {@link evaluateDirection} and the `engage` behaviour's kiting
 * gate, which therefore apply one definition of an imminent hazard collision
 * (AH-0MWM0CB2Q003Y6AB).
 */
export function hazardThreatensPlayer(
  player: { readonly x: number; readonly y: number; readonly vx: number; readonly vy: number },
  hazard: BotHazardPoint,
  t: CompetentBotTunables,
): boolean {
  const hx = hazard.x;
  const hy = hazard.y;
  const hvx = hazard.vx ?? 0;
  const hvy = hazard.vy ?? 0;
  const moving = hvx !== 0 || hvy !== 0;
  // The arena is a torus: a hazard just across a seam is close, not most of a
  // playfield away (AH-0MVT2W2D9002BOHO).
  const torus: WrapWorld = {
    width: t.playfieldWidth,
    height: t.playfieldHeight,
  };
  if (!t.hazardPredictionEnabled || !moving) {
    // A bounded hazard (`wrapAware: false`) never crosses a seam, so its
    // reachable route is the raw straight line (AH-0MXROBKRU0035UDM).
    const dx = routeAxisDelta(player.x, hx, hazard.wrapAware, torus.width);
    const dy = routeAxisDelta(player.y, hy, hazard.wrapAware, torus.height);
    return Math.hypot(dx, dy) < t.dangerMargin;
  }
  // One sampled predictive test for every hazard class; the disabled and
  // unknown-class paths inside it reproduce the fixed-velocity solve exactly.
  return (
    predictMinimumSeparation(player, hazard, t, torus).separation <
    t.threatRadius
  );
}

/**
 * A hazard exempt from the **predictive** collision test
 * (AH-0MVI4QDN90037DIN · AC2; refined by AH-0MX2HTNV3004IKEV · AC2).
 *
 * The `engage` behaviour deliberately flies toward its target, so predicting a
 * collision with it would reject the aim bearing and break engagement **while
 * the bearing aims through it**. On any other bearing the target's future body
 * is a real obstacle and is avoided predictively like any moving hazard, so a
 * figure-of-8 boss's path cannot be flown into. The positional
 * `dangerMargin` rule applies on every bearing.
 */
export interface HazardExemption {
  readonly x: number;
  readonly y: number;
  readonly id?: number;
  /**
   * Refine the exemption to only the bearings that aim **through** the hazard
   * (AH-0MX2HTNV3004IKEV · AC2). When `true`, a bearing that does not aim
   * through the exempt hazard loses the exemption, so the hazard's future body
   * is avoided like any other moving body. Default/absent keeps the full
   * exemption (the pre-change behaviour, still used for regular enemies, whose
   * engagement exemption the hazard-motion sweep relies on).
   */
  readonly refineFutureWhenNotAimedThrough?: boolean;
}

/**
 * Whether `hazard` is one of the callers' deliberately-targeted hazards
 * (AH-0MVI4QDN90037DIN · AC2).
 *
 * Shared so the steering fan and the `engage` kiting gate agree on which
 * hazard is the engagement target rather than each carrying its own identity
 * rule (AH-0MWM0CB2Q003Y6AB).
 */
export function isHazardExempt(
  hazard: BotHazardPoint,
  exemptions?: readonly HazardExemption[],
): boolean {
  if (!exemptions || exemptions.length === 0) return false;
  return exemptions.some((exempt) =>
    hazard.id !== undefined && exempt.id !== undefined
      ? hazard.id === exempt.id
      : exempt.x === hazard.x && exempt.y === hazard.y,
  );
}

/**
 * Whether the **predictive** collision test should be skipped for `hazard` on
 * the current bearing.
 *
 * A matching exemption skips the test (the engagement target is deliberately
 * flown at). An exemption that also sets `refineFutureWhenNotAimedThrough`
 * skips it only when `aimedThrough` is true, so on every other bearing the
 * target's future body is treated as an ordinary moving hazard
 * (AH-0MX2HTNV3004IKEV · AC2). Exemptions are tried in order; the first match
 * decides.
 */
function exemptionSkipsPredictive(
  hazard: BotHazardPoint,
  exemptions: readonly HazardExemption[] | undefined,
  aimedThrough: boolean,
): boolean {
  if (!exemptions || exemptions.length === 0) return false;
  for (const exempt of exemptions) {
    const match =
      hazard.id !== undefined && exempt.id !== undefined
        ? hazard.id === exempt.id
        : exempt.x === hazard.x && exempt.y === hazard.y;
    if (!match) continue;
    if (exempt.refineFutureWhenNotAimedThrough === true && !aimedThrough) {
      return false;
    }
    return true;
  }
  return false;
}

/**
 * Evaluates one candidate bearing for safety and clearance.
 *
 * @param dirX — unit x component of the candidate bearing.
 * @param dirY — unit y component of the candidate bearing.
 * @param world — the derived world (player, hazards, incoming fire).
 * @param t — the competent tunables.
 * @param exemptHazards — hazards exempt from the predictive test (the
 *   engagement target); they keep only the positional rule.
 * @param derived — the per-tick direction-independent geometry built by
 *   {@link buildSteeringDerived}. When supplied it must have been built with
 *   the **same** `world` and `t`; the fan supplies it so the wrapped deltas and
 *   distances are computed once per tick instead of once per bearing
 *   (AH-0MWGUN4P2003003P). Omitting it recomputes the geometry inline, exactly
 *   as before (bit-identical), so a single call behaves identically.
 */
export function evaluateDirection(
  dirX: number,
  dirY: number,
  world: BotWorld,
  t: CompetentBotTunables,
  exemptHazards?: readonly HazardExemption[],
  derived?: SteeringDerived,
): DirectionSafety {
  const player = world.player;
  if (!player) return { safe: false, clearance: 0 };

  const px = player.x;
  const py = player.y;
  // Candidate-speed term: the ship's live `maxSpeed` when the snapshot carries
  // it, else the `playerSpeed` default/override (AH-0MV85WGA9005B080 · AC1).
  const speed = resolvePlayerSpeed(t, player.thruster?.maxSpeed);
  const pvx = dirX * speed;
  const pvy = dirY * speed;
  let clearance = t.clearanceCap;
  let safe = true;
  // The torus the prediction runs on (the arena is a four-edge wrap).
  const torus: WrapWorld = derived
    ? derived.torus
    : { width: t.playfieldWidth, height: t.playfieldHeight };

  // No distance-to-edge clearance term: on the wrap-around arena an edge is
  // **not** a wall — the ship crosses it and reappears on the opposite side
  // (AH-0MVT2VYN40076JKX) — so an edge must not discount, reject or out-score
  // a bearing (AH-0MXROBAX0002NNT0). Clearance comes only from genuine
  // hazards and incoming fire below.

  // Hazards (enemies, asteroids, boss): reactive keep-away plus, when the bot
  // has a velocity estimate and prediction is on, the **one sampled predictive
  // test** against where the hazard will be (AH-0MVI4QDN90037DIN · AC2;
  // sampled prediction AH-0MWM0CB2Q003Y6AB). Stationary or untracked hazards
  // keep exactly the positional rule, as does an exempt (engagement-target)
  // hazard. The wrapped delta and distance are direction-independent, so the
  // fan precomputes them once (`derived`); a single call recomputes them inline
  // (bit-identical).
  const hazardEntries = derived
    ? derived.hazards
    : deriveHazards(player, world.hazards, torus);
  // Reused across every bearing of this call, so the sampled test allocates no
  // per-hazard state (the fan supplies its own per-tick records).
  const hazardScratch: HazardMotionScratch =
    derived?.hazardScratch ?? { x: 0, y: 0, vx: 0, vy: 0 };
  const candidateMotion =
    derived?.candidateMotion ?? { x: 0, y: 0, vx: 0, vy: 0 };
  candidateMotion.x = px;
  candidateMotion.y = py;
  candidateMotion.vx = pvx;
  candidateMotion.vy = pvy;
  // The positional clearance min over every hazard is direction-independent, so
  // it is collapsed to one comparison when the fan supplies `derived`
  // (`min` is exact regardless of order).
  if (derived && derived.nearestHazardDistance < clearance) {
    clearance = derived.nearestHazardDistance;
  }
  for (const entry of hazardEntries) {
    const hazard = entry.hazard;
    const hdx = entry.rx;
    const hdy = entry.ry;
    const d = entry.distance;
    if (!derived && d < clearance) clearance = d;
    if (d < t.dangerMargin && hdx * dirX + hdy * dirY > 0) {
      safe = false;
    }
    const hvx = hazard.vx ?? 0;
    const hvy = hazard.vy ?? 0;
    // A matching exemption skips the predictive test (the engagement target is
    // deliberately flown at). With `refineFutureWhenNotAimedThrough` it skips
    // only bearings that aim through the target, so a figure-of-8 boss's future
    // body cannot be flown into on any other bearing
    // (AH-0MX2HTNV3004IKEV · AC2). The positional danger rule below still
    // applies on all bearings.
    if (
      t.hazardPredictionEnabled &&
      (hvx !== 0 || hvy !== 0) &&
      !exemptionSkipsPredictive(
        hazard,
        exemptHazards,
        hdx * dirX + hdy * dirY > 0,
      )
    ) {
      // The one shared predictive test: the same call the kiting gate makes
      // through `hazardThreatensPlayer`. `hdx`/`hdy`/`d` are this tick's
      // precomputed relative position, so nothing is re-derived per bearing.
      const prediction = predictMinimumSeparation(
        candidateMotion,
        hazard,
        t,
        torus,
        { rx: hdx, ry: hdy, distance: d, scratch: hazardScratch },
      );
      // An early-out reports a proven lower bound; the positional distance is a
      // tighter (and safe) clearance score for a hazard that cannot reach the
      // ship inside the horizon.
      const predictedClearance =
        prediction.mode === 'early-out' ? d : prediction.separation;
      if (predictedClearance < clearance) clearance = predictedClearance;
      if (prediction.time > EPS && prediction.separation < t.threatRadius) {
        safe = false;
      }
    }
  }

  // Incoming fire (in-flight bullets and fire-tell shots): reject a bearing
  // predicted to cross a shot's path inside the horizon, or that drives
  // toward a shot already inside the threat radius. The wrapped delta and
  // distance are direction-independent and precomputed by the fan.
  const shotEntries = derived
    ? derived.shots
    : deriveShots(player, world.incomingFire, torus);
  if (derived && derived.nearestShotDistance < clearance) {
    clearance = derived.nearestShotDistance;
  }
  for (const entry of shotEntries) {
    const shot = entry.shot;
    const sdx = entry.rx;
    const sdy = entry.ry;
    const d = entry.distance;
    if (!derived && d < clearance) clearance = d;
    if (d < t.threatRadius && sdx * dirX + sdy * dirY > 0) {
      safe = false;
    }
    const ca = closestApproachFromDelta(
      sdx,
      sdy,
      shot.velocity.x - pvx,
      shot.velocity.y - pvy,
      t.firePredictionHorizon,
    );
    if (ca.distance < clearance) clearance = ca.distance;
    if (ca.t > EPS && ca.distance < t.threatRadius) safe = false;
  }

  return {
    safe,
    clearance: Number.isFinite(clearance) ? clearance : t.clearanceCap,
  };
}

/**
 * The ship's motion at one candidate bearing, in the record the sampled
 * predictive test consumes (AH-0MWM0CB2Q003Y6AB). Mutable by design: the fan
 * overwrites one per-tick record per bearing instead of allocating per hazard.
 */
export interface SteeringCandidateMotion {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

/** One hazard with its **direction-independent** geometry from the player. */
export interface DerivedHazard {
  readonly hazard: BotHazardPoint;
  /**
   * Relative x delta from the player to the hazard on the route it can take
   * (wrapped for a seam-aware hazard, raw for a bounded one).
   */
  readonly rx: number;
  /** Relative y delta from the player to the hazard on its reachable route. */
  readonly ry: number;
  /** `Math.hypot(rx, ry)` — the positional distance on that route. */
  readonly distance: number;
}

/** One incoming shot with its direction-independent geometry from the player. */
export interface DerivedShot {
  readonly shot: IncomingFireThreat;
  readonly rx: number;
  readonly ry: number;
  readonly distance: number;
}

/**
 * Per-tick, direction-independent steering geometry
 * (AH-0MWGUN4P2003003P).
 *
 * The 17-bearing steering fan re-derives, for every hazard and every shot,
 * the wrapped delta from the player and its distance — geometry that is the
 * **same for all 17 bearings**. Building it once per decision tick (instead of
 * once per bearing) removes the 17x redundant `wrappedAxisDelta`/`Math.hypot`
 * work without changing any arithmetic: every value is the exact same double
 * the per-bearing loop used to compute.
 */
export interface SteeringDerived {
  /** The player the geometry is relative to (or `null` for an empty world). */
  readonly player: BotWorld['player'];
  /** The torus the deltas were wrapped on. */
  readonly torus: WrapWorld;
  /** Every hazard, in world order, with its relative geometry. */
  readonly hazards: readonly DerivedHazard[];
  /** Every predicted incoming shot, in world order, with its geometry. */
  readonly shots: readonly DerivedShot[];
  /**
   * Reused candidate-motion record for the sampled predictive test: the fan
   * overwrites the ship's position/velocity once per bearing instead of
   * allocating a player record for every hazard of every bearing
   * (AH-0MWM0CB2Q003Y6AB).
   */
  readonly candidateMotion: SteeringCandidateMotion;
  /**
   * Reused class-model sampling state for the sampled predictive test: one
   * record for the whole tick, never one per hazard or per bearing
   * (AH-0MWM0CB2Q003Y6AB).
   */
  readonly hazardScratch: HazardMotionScratch;
  /**
   * `min` hazard distance for this tick (the collapsed positional clearance
   * contribution). `Infinity` when there are no hazards.
   */
  readonly nearestHazardDistance: number;
  /**
   * `min` shot distance for this tick (the collapsed positional clearance
   * contribution). `Infinity` when there is no incoming fire.
   */
  readonly nearestShotDistance: number;
}

/** Derives every hazard's wrapped relative position from `player`. */
function deriveHazards(
  player: BotWorldPoint,
  hazards: readonly BotHazardPoint[],
  torus: WrapWorld,
): DerivedHazard[] {
  const derived: DerivedHazard[] = [];
  for (const hazard of hazards) {
    // Judge each hazard on the route it can actually take: a bounded hazard
    // (`wrapAware: false`) is measured on the raw straight line, so a
    // seam-crossing shortcut never makes it look nearer (AH-0MXROBKRU0035UDM).
    const rx = routeAxisDelta(player.x, hazard.x, hazard.wrapAware, torus.width);
    const ry = routeAxisDelta(player.y, hazard.y, hazard.wrapAware, torus.height);
    derived.push({ hazard, rx, ry, distance: Math.hypot(rx, ry) });
  }
  return derived;
}

/** Derives every incoming shot's wrapped relative position from `player`. */
function deriveShots(
  player: BotWorldPoint,
  shots: readonly IncomingFireThreat[],
  torus: WrapWorld,
): DerivedShot[] {
  const derived: DerivedShot[] = [];
  for (const shot of shots) {
    const rx = wrappedAxisDelta(player.x, shot.source.x, torus.width);
    const ry = wrappedAxisDelta(player.y, shot.source.y, torus.height);
    derived.push({ shot, rx, ry, distance: Math.hypot(rx, ry) });
  }
  return derived;
}

/**
 * Builds the per-tick {@link SteeringDerived} geometry for `world` under the
 * same torus `t` that {@link evaluateDirection} evaluates on. Build it **once**
 * per decision tick and thread it through the whole steering fan so the
 * wrapped deltas and distances are computed once rather than 17 times
 * (AH-0MWGUN4P2003003P).
 */
export function buildSteeringDerived(
  world: BotWorld,
  t: CompetentBotTunables,
): SteeringDerived {
  const torus: WrapWorld = {
    width: t.playfieldWidth,
    height: t.playfieldHeight,
  };
  const player = world.player;
  if (!player) {
    return {
      player: null,
      torus,
      hazards: [],
      shots: [],
      candidateMotion: { x: 0, y: 0, vx: 0, vy: 0 },
      hazardScratch: { x: 0, y: 0, vx: 0, vy: 0 },
      nearestHazardDistance: Number.POSITIVE_INFINITY,
      nearestShotDistance: Number.POSITIVE_INFINITY,
    };
  }
  const hazards = deriveHazards(player, world.hazards, torus);
  const shots = deriveShots(player, world.incomingFire, torus);
  let nearestHazardDistance = Number.POSITIVE_INFINITY;
  for (const entry of hazards) {
    if (entry.distance < nearestHazardDistance) nearestHazardDistance = entry.distance;
  }
  let nearestShotDistance = Number.POSITIVE_INFINITY;
  for (const entry of shots) {
    if (entry.distance < nearestShotDistance) nearestShotDistance = entry.distance;
  }
  return {
    player,
    torus,
    hazards,
    shots,
    // One record per tick, reused for every bearing and every hazard
    // (AH-0MWM0CB2Q003Y6AB).
    candidateMotion: { x: player.x, y: player.y, vx: player.vx, vy: player.vy },
    hazardScratch: { x: 0, y: 0, vx: 0, vy: 0 },
    nearestHazardDistance,
    nearestShotDistance,
  };
}

/** Clamps `value` into `[min, max]`. */
function clampValue(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

/** The unsigned angle (radians) between two unit vectors, in `[0, π]`. */
function bearingDrift(
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  return Math.acos(clampValue(ax * bx + ay * by, -1, 1));
}

/**
 * Applies the committed-course bearing hysteresis across a seam crossing
 * (AH-0MXROBEEW009EF79 · AC3).
 *
 * The state lives in {@link BotMemory.committedBearing}; every field is
 * updated in place, so this adds no per-tick allocation and never reads a
 * clock. A seam crossing is a raw jump of more than half the torus on either
 * axis between consecutive decision ticks.
 *
 * - On the crossing tick the previous tick's chosen bearing becomes the held
 *   course when the wrapped objective bearing drifted by at most
 *   `committedBearingToleranceRad`; a larger genuine geometry change re-chooses
 *   immediately.
 * - While held, the course is carried until the window
 *   (`postSeamCrossingWindowSeconds`) expires, the wrapped objective drifts
 *   beyond the tolerance, or the carried bearing becomes unsafe — a genuine
 *   threat releases it immediately (the invalidation rule of
 *   `commitment.ts`).
 */
function applyCommittedCourse(
  fresh: BotWorldPoint,
  objectiveUnit: BotWorldPoint | null,
  world: BotWorld,
  t: CompetentBotTunables,
  exemptHazards: readonly HazardExemption[] | undefined,
  derived: SteeringDerived,
  state: CommittedBearingState,
  dt: number,
): BotWorldPoint {
  const player = world.player;
  if (!player) return fresh;
  const width = derived.torus.width;
  const height = derived.torus.height;
  const crossed =
    state.hasPrevious &&
    ((width > 0 && Math.abs(player.x - state.prevX) > width / 2) ||
      (height > 0 && Math.abs(player.y - state.prevY) > height / 2));
  const hasObjective =
    objectiveUnit !== null &&
    (objectiveUnit.x !== 0 || objectiveUnit.y !== 0);
  const step = Number.isFinite(dt) && dt > 0 ? dt : 0;

  if (
    t.postSeamCrossingWindowSeconds > 0 &&
    t.committedBearingToleranceRad > 0
  ) {
    if (crossed && state.hasPrevious) {
      // The bearing chosen just before the crossing becomes the held course,
      // but only if the post-crossing wrapped objective geometry is still
      // within the configured hysteresis of it; a larger genuine geometry
      // change re-chooses immediately.
      const crossingDrift = hasObjective
        ? bearingDrift(state.lastX, state.lastY, objectiveUnit.x, objectiveUnit.y)
        : 0;
      if (crossingDrift <= t.committedBearingToleranceRad) {
        state.holding = true;
        state.heldX = state.lastX;
        state.heldY = state.lastY;
        state.heldSeconds = 0;
      } else {
        state.holding = false;
      }
    } else if (state.holding) {
      state.heldSeconds += step;
      const drift = hasObjective
        ? bearingDrift(state.heldX, state.heldY, objectiveUnit.x, objectiveUnit.y)
        : 0;
      if (
        state.heldSeconds >= t.postSeamCrossingWindowSeconds ||
        drift > t.committedBearingToleranceRad
      ) {
        state.holding = false;
      }
    }
  } else {
    state.holding = false;
  }

  let chosen = fresh;
  if (state.holding) {
    // A genuine threat invalidates the carry immediately: an unsafe carried
    // bearing is released to the fresh (safe) decision.
    const heldSafe = evaluateDirection(
      state.heldX,
      state.heldY,
      world,
      t,
      exemptHazards,
      derived,
    ).safe;
    if (heldSafe) {
      chosen = { x: state.heldX, y: state.heldY };
    } else {
      state.holding = false;
    }
  }

  // Record this tick for the next crossing / source of the held course.
  state.hasPrevious = true;
  state.prevX = player.x;
  state.prevY = player.y;
  state.lastX = chosen.x;
  state.lastY = chosen.y;
  return chosen;
}

/**
 * Picks a bearing from the fan around `objective` that is safe and best
 * trades progress for clearance; falls back to the greatest-clearance
 * bearing when none is safe.
 *
 * The per-tick {@link SteeringDerived} geometry is built **once** here and
 * threaded through every fan bearing, so the wrapped deltas/distances are not
 * recomputed 17 times (AH-0MWGUN4P2003003P).
 *
 * @param objective — the desired bearing (a direction, not a point), or
 *   `null` for a pure clearance search.
 * @param exemptHazards — hazards exempt from the predictive test.
 */
export function chooseSteeringDirection(
  objective: BotWorldPoint | null,
  world: BotWorld,
  t: CompetentBotTunables,
  exemptHazards?: readonly HazardExemption[],
  prebuiltDerived?: SteeringDerived,
  courseState?: CommittedBearingState,
  courseDt = 0,
): BotWorldPoint {
  const player = world.player;
  if (!player) return { x: 0, y: 0 };

  const objectiveUnit = objective ? normalise(objective.x, objective.y) : null;
  const baseAngle = objectiveUnit
    ? Math.atan2(objectiveUnit.y, objectiveUnit.x)
    : 0;

  let bestSafe: { dir: BotWorldPoint; score: number } | null = null;
  let bestLeastBad: { dir: BotWorldPoint; clearance: number; progress: number } | null =
    null;

  // Direction-independent geometry is the same for every bearing: build it once.
  const derived = prebuiltDerived ?? buildSteeringDerived(world, t);

  for (const offsetDeg of t.fanDegrees) {
    const angle = baseAngle + (offsetDeg * Math.PI) / 180;
    const dir = { x: Math.cos(angle), y: Math.sin(angle) };
    const evaluation = evaluateDirection(
      dir.x,
      dir.y,
      world,
      t,
      exemptHazards,
      derived,
    );
    const progress = objectiveUnit
      ? dir.x * objectiveUnit.x + dir.y * objectiveUnit.y
      : 0;

    if (evaluation.safe) {
      const clearanceScore =
        Math.min(evaluation.clearance, t.clearanceCap) / t.clearanceCap;
      const score =
        t.progressWeight * progress + t.clearanceWeight * clearanceScore;
      if (!bestSafe || score > bestSafe.score + EPS) {
        bestSafe = { dir, score };
      }
    } else if (
      !bestLeastBad ||
      evaluation.clearance > bestLeastBad.clearance + EPS ||
      (Math.abs(evaluation.clearance - bestLeastBad.clearance) <= EPS &&
        progress > bestLeastBad.progress + EPS)
    ) {
      bestLeastBad = { dir, clearance: evaluation.clearance, progress };
    }
  }

  const fresh = bestSafe
    ? bestSafe.dir
    : bestLeastBad
      ? bestLeastBad.dir
      : (objectiveUnit ?? { x: 0, y: 0 });
  if (!courseState) return fresh;
  return applyCommittedCourse(
    fresh,
    objectiveUnit,
    world,
    t,
    exemptHazards,
    derived,
    courseState,
    courseDt,
  );
}



/**
 * Forward-model thrust decision (mirrors the legacy AC10 behaviour): the ship
 * coasts on friction, so it only thrusts while its stopping distance still
 * fits before the arrival radius.
 */
export function mayThrust(
  snapshot: BotSnapshot,
  t: CompetentBotTunables,
  distance: number,
  arrivalRadius: number,
): boolean {
  const player = snapshot.player;
  if (!player) return false;
  // Stopping distance: the ship's live `frictionDeceleration` when the
  // snapshot carries it, else the `frictionDeceleration` default/override
  // (AH-0MV85WGA9005B080 · AC2).
  const friction = resolveFrictionDeceleration(
    t,
    player.thruster?.frictionDeceleration,
  );
  if (friction <= 0) return true;
  const speed = Math.hypot(player.vx, player.vy);
  const gap = Math.max(0, distance - arrivalRadius);
  const stoppingDistance = (speed * speed) / (2 * friction);
  return stoppingDistance <= gap;
}

/**
 * Reverse-brake decision (AC1/AC2): whether to request **reverse** thrust to
 * decelerate toward `distance` instead of only coasting on friction.
 *
 * Reverse braking is reserved for **imminent overshoot**: it only fires when
 * the remaining gap to the target falls within the imminent-overshoot
 * threshold (`reverseImminentOvershootGap`), the forward model would already
 * overshoot ({@link mayThrust} is `false`), the ship still has speed to
 * shed, and the reverse thruster is enabled.  During a normal approach the
 * ship coasts on friction; reverse is a trouble-correcting action, not a
 * positioning tool.
 *
 * ## Reverse forward model (AH-0MV85WGOO0066I9X · AC1)
 *
 * The correction itself is modelled with the ship's **live reverse physics**
 * instead of being omitted: a reverse press decelerates the ship at the
 * snapshot's `reverseAcceleration` (the game model suppresses friction while
 * the press is held, so `a_r` alone does the work), giving a reverse-assisted
 * stopping distance `v² / (2a_r)`.  Reverse is only requested when that
 * distance actually fits inside the remaining gap — a press that cannot stop
 * the ship in time is futile and is not emitted (the pre-change model fired
 * regardless).  The snapshot's `reverseMaxSpeed` bounds the correction to the
 * ship's configured retro envelope: the bot only reverse-brakes while the
 * approach speed is at or below the cap, so a player who capped the retro
 * lower sees the bot reserve it for gentler corrections.
 */
export function mayReverse(
  snapshot: BotSnapshot,
  t: CompetentBotTunables,
  distance: number,
  arrivalRadius: number,
): boolean {
  if (!t.reverseBrakeEnabled) return false;
  const player = snapshot.player;
  if (!player) return false;
  const speed = Math.hypot(player.vx, player.vy);
  if (speed <= EPS) return false;
  const gap = Math.max(0, distance - arrivalRadius);
  // Imminent-overshoot gate: only brake within the threshold.
  if (gap > t.reverseImminentOvershootGap) return false;
  if (gap <= EPS) return false;
  if (mayThrust(snapshot, t, distance, arrivalRadius)) return false;

  // ── Reverse forward model (AH-0MV85WGOO0066I9X · AC1) ───────────
  // A reverse press decelerates at the live reverse acceleration (friction is
  // suppressed while reverse is held in the game model), so the stop distance
  // is v²/(2·a_r) — the mirror of the friction forward model in mayThrust.
  const reverseAcceleration = resolveReverseAcceleration(
    t,
    player.thruster?.reverseAcceleration,
  );
  if (reverseAcceleration <= 0) return false;
  // The correction is bounded by the ship's configured retro envelope: the
  // bot only reverse-brakes while the approach speed is at or below the live
  // reverse max speed. A lowered cap deliberately restricts the bot's reverse
  // braking to gentler corrections (matching the player's tuning).
  const reverseMaxSpeed = resolveReverseMaxSpeed(
    t,
    player.thruster?.reverseMaxSpeed,
  );
  if (reverseMaxSpeed < 0) return false;
  if (speed > reverseMaxSpeed) return false;
  const reverseStoppingDistance =
    (speed * speed) / (2 * reverseAcceleration);
  // The reverse-assisted stop must fit inside the remaining gap; otherwise
  // the press cannot correct the overshoot and is not requested.
  return reverseStoppingDistance <= gap;
}

/** Options for {@link planSteering}. */
export interface SteerPlanOptions {
  /** Whether to thrust when aligned with the objective. */
  readonly thrust: boolean;
  /** Whether the objective is a long-travel leg. */
  readonly longTravel: boolean;
  /**
   * Hazards exempt from the predictive collision test (the engagement
   * target; AH-0MVI4QDN90037DIN · AC2). They keep only the positional rule.
   */
  readonly exemptHazards?: readonly HazardExemption[];
  /**
   * Whether to travel the objective with **reverse** thrust (kiting / brake
   * assist; AH-0MV1J0OHP0072XA5). Defaults to `false`.
   */
  readonly reverse?: boolean;
  /**
   * Whether this plan is an **aim** plan — the ship is holding its weapon axis
   * on a target (AH-0MV1DUSM2005HL98 · AC3). The governor perturbs aim plans
   * with the seeded `skill` error and leaves every other plan exact. Defaults
   * to `false`.
   */
  readonly aim?: boolean;
  /**
   * Whether the plan is **holding station** (AH-0MWW2PFU8001J0PM · RAC2).
   *
   * Normally an off-objective bearing forces the throttle on while the ship
   * turns, so a path-around actually moves. A holding ship must not move at
   * all, so `hold` suppresses that rule: the intent never presses a throttle,
   * whatever bearing the fan chose, and the hull only rotates. Defaults to
   * `false` (the pre-posture rule).
   */
  readonly hold?: boolean;
  /**
   * Whether an **aim** plan's bearing is authoritative for the firing axis
   * (AH-0MX8QSRT8000GPL8 audit rejection). Gated at the call site by
   * `CompetentBotTunables.aimLockEnabled`, so the compiled defaults keep their
   * pre-change behaviour. When on and {@link aim} is true, the intent's
   * bearing is exactly the aim objective instead of the fan's travel bearing,
   * so the fixed-forward guns stay on the target while the ship drives or
   * holds station.
   */
  readonly aimLock?: boolean;
  /**
   * Per-run committed-course bearing state (AH-0MXROBEEW009EF79). Supplied by
   * the behaviour from {@link BotMemory.committedBearing} so the bearing chosen
   * before a seam crossing is carried across it. Omitted keeps the stateless
   * pre-change fan.
   */
  readonly courseState?: CommittedBearingState;
  /** Injected seconds since the previous decision tick (ages the carry). */
  readonly dt?: number;
}

/**
 * Plans a safe steering intent toward `objective` (a direction).
 *
 * The chosen bearing is the direct objective when it is safe and best, or a
 * clearance-preserving offset (a predictive path-around) when it is not.
 * Thrust is forced on while pathing around an obstacle so the dodge actually
 * moves, and otherwise follows {@link SteerPlanOptions.thrust}.
 */
export function planSteering(
  objective: BotWorldPoint,
  world: BotWorld,
  t: CompetentBotTunables,
  options: SteerPlanOptions,
): BotSteeringIntent {
  const objectiveUnit = normalise(objective.x, objective.y);
  if (objectiveUnit.x === 0 && objectiveUnit.y === 0) return idleIntent();

  // An aim plan's bearing IS the weapon axis: when the aim lock is on, the
  // objective bearing is authoritative and the safety fan (a travel planner)
  // cannot take the guns off the target (AH-0MX8QSRT8000GPL8). The behaviour
  // only requests the lock while it has a live target and is not repositioning
  // for a boss attack, so a genuine emergency still runs the fan.
  const aimLock = options.aim === true && options.aimLock === true;
  let chosen: BotWorldPoint;
  if (aimLock) {
    chosen = objectiveUnit;
    // Keep the carry state's seam detector current without letting an aim-lock
    // tick open a hold: the next travel tick must not see a stale pre-crossing
    // player position across the seam.
    const state = options.courseState;
    const player = world.player;
    if (state && player) {
      state.holding = false;
      state.hasPrevious = true;
      state.prevX = player.x;
      state.prevY = player.y;
      state.lastX = objectiveUnit.x;
      state.lastY = objectiveUnit.y;
    }
  } else {
    chosen = chooseSteeringDirection(
      objectiveUnit,
      world,
      t,
      options.exemptHazards,
      undefined,
      options.courseState,
      options.dt ?? 0,
    );
  }
  const aligned =
    chosen.x * objectiveUnit.x + chosen.y * objectiveUnit.y >= 0.98;
  // A holding ship never presses a throttle, even when the safety fan offsets
  // the bearing (AH-0MWW2PFU8001J0PM · RAC2) — otherwise the path-around rule
  // would drive it off station as soon as its nose reached the offset bearing.
  const thrust = options.hold === true ? false : options.thrust || !aligned;
  return buildIntent(
    chosen.x,
    chosen.y,
    thrust,
    options.longTravel,
    options.reverse === true,
    options.aim === true,
  );
}

/**
 * Builds a {@link BotSteeringIntent} from a direction. The vector is
 * normalised and the cardinal booleans are its nearest-cardinal projection
 * (kept for the `fourDirectional` scheme and existing consumers).
 */
export function buildIntent(
  dirX: number,
  dirY: number,
  thrust = true,
  longTravel = false,
  reverse = false,
  aim = false,
): BotSteeringIntent {
  const unit = normalise(dirX, dirY);
  const cardinal =
    Math.abs(unit.x) >= Math.abs(unit.y)
      ? unit.x >= 0
        ? { up: false, down: false, left: false, right: true }
        : { up: false, down: false, left: true, right: false }
      : unit.y >= 0
        ? { up: false, down: true, left: false, right: false }
        : { up: true, down: false, left: false, right: false };
  return { ...cardinal, dirX: unit.x, dirY: unit.y, thrust, longTravel, reverse, aim };
}
