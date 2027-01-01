/**
 * Single source of tuning for the structured competent bot
 * (AH-0MUY08WX3000ZEVO, AC5).
 *
 * Every magic number the competent goals/behaviours use lives here, so the
 * decision model can be tuned (and later style-matched) without hunting
 * through the code. The values are deliberately conservative and mirror the
 * shipped ship config (`frictionDeceleration: 100`) and playfield size used
 * by the legacy decision layer.
 *
 * The predictive hazard knobs include the **second-order motion model**
 * toggle (`hazardMotionModelEnabled`, AH-0MWM0C7ZR001YJRE): on, the bot fits
 * each hazard's velocity and curvature from a bounded position history and the
 * class-shaped sampler (AH-0MWM0C9F9006HNXV) predicts along the class path;
 * off reproduces the pre-change constant-velocity estimate and fixed-velocity
 * solve bit-for-bit for the sweep's control arm. It **ships on**
 * (AH-0MWOKL79Z0051ZXO) on that sweep's evidence — see the field docs.
 *
 * The **per-class horizon scale** (`hazardClassHorizonScale`,
 * AH-0MWM0CB2Q003Y6AB) is what makes that sampler usable: each movement class
 * multiplies `hazardPredictionHorizon` by its own window — `roamer` exactly the
 * configured horizon, the curving/threatening classes longer — so a hazard that
 * can still turn onto the ship is judged over a window long enough to see the
 * contact.
 *
 * @module src/ai/framework/competent/tunables
 */

import type { CommitmentTunables } from '../commitment';
import type { BotRotationConfig } from '../../botSnapshot';
import type { BotWorldTunables } from '../worldModel';
import { PLAYER_BULLET_SPEED } from '../../../core/constants';
import { angularStopDisplacement } from '../../../utils/movementModel';

/**
 * Per-movement-class multiplier applied to `hazardPredictionHorizon` by the
 * class-shaped sampler (AH-0MWM0CB2Q003Y6AB).
 *
 * A hazard whose threat is a **discrete event later in the window** — a diver
 * committing to its dive, a patroller switching from patrol to an attack run —
 * needs a longer threat window than the configured horizon, otherwise the model
 * never sees the event it exists to predict. The classes whose threat is a
 * *continuous* closing geometry (`chaser`) or a straight line (`roamer`,
 * `formation`) keep exactly `hazardPredictionHorizon`. The scale is only applied
 * when `hazardMotionModelEnabled` is on; the disabled path always uses the
 * configured horizon (bit-for-bit the pre-change solve).
 *
 * Each default is a deliberate choice, documented on
 * {@link COMPETENT_BOT_TUNABLES}:
 *
 * - `chaser` (1.0) — pure pursuit: the pursuit geometry is fully visible inside
 *   the configured horizon, and a longer window only widens the "threatened"
 *   set (the chaser will still be behind you however you turn), which makes the
 *   pilot kite instead of fight — the `promo-ghost-hunt` over-dodge this value
 *   replays (AH-0MWOKL79Z0051ZXO);
 * - `diver` (1.4) — commits to a straight dive at the ship, arriving later than
 *   a crossing hazard;
 * - `patroller` (1.25) — straight patrol, then a straight attack run;
 * - `formation` (1.0) — linear drift with an arena-edge reversal: it cannot
 *   turn onto the ship, so it gets the configured horizon. (The earlier 1.15
 *   encoded the arena harness's old *swaying* formation profile, which swung
 *   back toward the ship; AH-0MWOKL79Z0051ZXO reconciled the harness with this
 *   model, so the re-approach rationale no longer applies.)
 * - `roamer` (1.0) — linear extrapolation, the configured horizon unchanged.
 */
export interface HazardClassHorizonScale {
  /** Horizon multiplier for `chaser` hazards (default `1`, the configured horizon). */
  readonly chaser: number;
  /** Horizon multiplier for `diver` hazards (default `1.4`). */
  readonly diver: number;
  /** Horizon multiplier for `patroller` hazards (default `1.25`). */
  readonly patroller: number;
  /** Horizon multiplier for `formation` hazards (default `1`). */
  readonly formation: number;
  /** Horizon multiplier for `roamer` hazards — the control (default `1`). */
  readonly roamer: number;
}

/** Tuning for the structured competent bot. */
export interface CompetentBotTunables {
  // ── Priority bands (AC1) ────────────────────────────────────────
  /**
   * Base utility of the hard-constraint survival goal. It sits far above the
   * objective bands so an urgent threat outranks every objective, while the
   * steering safety filter ({@link ./steering}) is the actual never-suicide
   * guarantee.
   */
  survivalBase: number;
  /** Utility added per unit of (0..1) survival urgency. */
  survivalUrgencyPort: number;
  /**
   * Base utility of the `secure-life` band: an offered/on-screen Extra Life
   * while below the life cap. It sits below survival and above minerals so a
   * free life is never traded for another objective (AH-0MV03GXZQ00801T4).
   */
  lifeBase: number;
  /**
   * Base utility of the boss-focus band: a live boss inside the enemy seek
   * range. It sits below survival and `secure-life` (never trade a life for the
   * boss) and above every collection band, so the bot commits to the boss
   * instead of diverting to minerals or power-ups during the encounter
   * (AH-0MVBMESIE003YQ68 · AC2).
   *
   * The band spans `[bossBase, bossBase + prioritySpan]`, so it must clear the
   * collection bands' maximum (`mineralBase + prioritySpan`) and stay under
   * `lifeBase`. At the shipped defaults that is 5.0–5.5, above minerals
   * (4.0–4.5) and power-ups (3.0–3.75) and below `lifeBase` (6).
   */
  bossBase: number;
  /** Base utility of the mineral-collection band. */
  mineralBase: number;
  /** Base utility of the power-up band (below minerals, AC1 order). */
  powerUpBase: number;
  /** Base utility of the enemy-engagement band. */
  enemyBase: number;
  /** Base utility of the asteroid-engagement band (lowest combat band). */
  asteroidBase: number;
  /** Base utility of the reposition/idle fallback band. */
  repositionBase: number;
  /**
   * Utility span across a band: a nearer target scores higher within its
   * band, but the span stays below one band so the operator's priority order
   * (minerals > power-ups > enemies > asteroids) is never violated.
   */
  prioritySpan: number;
  /** Extra enemy-band utility at full wave pressure (focus fire late). */
  enemyWavePressurePort: number;

  // ── Two-layer objective model (AH-0MWJ1680Z001QYV2) ─────────────
  /**
   * Whether the competent brain runs the two-layer primary/secondary model.
   * `false` restores the pre-change flat single-layer selection, which is the
   * purposefulness baseline the metric compares against (AC5).
   */
  layeringEnabled: boolean;
  /**
   * Minimum soak (seconds) of a primary objective before a secondary may
   * divert from it. Longer = stickier primary courses (AC1).
   */
  primaryMinHoldSeconds: number;
  /**
   * Minimum soak (seconds) of a secondary diversion before the bot swaps to a
   * different secondary — rate-limits secondary churn (AC2).
   */
  secondaryMinHoldSeconds: number;
  /**
   * Diversion payoff (`[0, 1]`) a secondary must clear before it may preempt
   * the primary. A lone gold mineral or ordinary power-up sits below it, so
   * presence alone never displaces the primary (AC3).
   */
  diversionThreshold: number;
  /**
   * Highest primary urgency (`[0, 1]`) at which a diversion is still allowed;
   * above it (late in a timed wave) the bot holds its course and finishes the
   * wave (AC2/AC3 wave-pressure focus).
   */
  secondaryUrgencyCap: number;
  /**
   * Mineral value a single red **deposit** is worth (`MINERAL_DEPOSIT_VALUE`).
   * Normalises the mineral goal's value-aware weight and the mineral cluster
   * diversion payoff to `[0, 1]`, so a red deposit is the strongest mineral
   * opportunity and the mineral band stays inside its utility span (AC4).
   */
  mineralDepositValue: number;
  /** Radius (px) within which co-located minerals count as a cluster (AC3). */
  mineralClusterRadius: number;
  /**
   * Dynamic prioritisation: at or above this many live non-asteroid enemies a
   * secondary's payoff earns no relaxation. Below it the payoff is relaxed
   * toward 1 as the screen clears, so the bot sweeps up minerals/power-ups
   * once the threat thins out (producer guidance, AH-0MWJ1680Z001QYV2).
   */
  diversionRelaxEnemyCount: number;
  /**
   * Dynamic prioritisation: how much a wave with plenty of time left
   * (low wave pressure) relaxes a secondary's payoff toward collecting, in
   * `[0, 1]`. `0` disables the time signal; `1` makes a fresh wave fully
   * opportunistic.
   */
  diversionOpportunityWeight: number;
  /**
   * Thin-screen collection licence (AH-0MY6201HX008YXIR): the strict upper
   * bound on the **combined** live non-boss enemy + live asteroid count at
   * which a timed wave with plenty of time left grants collection willingness
   * (a relaxation of the payoff and a break-off through the `engage-enemy`
   * hard primary for `collect-mineral` / `collect-powerup` only). The boss is
   * excluded from the tally and keeps its own hard primary.
   *
   * `0` is the kill switch: the licence never applies, and both the
   * relaxation and the hard-primary refusal reproduce the pre-change
   * behaviour exactly. Off in the compiled factory defaults; the shipped
   * `Default` preset turns it on at `8`.
   */
  collectionLicenceBodyThreshold: number;
  /**
   * Minimum "plenty of time" fraction (`1 - wavePressure`) a running timed
   * wave must still have left for the collection licence to apply, in
   * `[0, 1]`. A wave near its time limit, or a source with no wave clock
   * (`wave.active !== true`), grants no licence whatever the body count
   * (AH-0MY6201HX008YXIR · AC1).
   */
  collectionLicenceMinPlentyTime: number;
  /**
   * Strength of the thin-screen collection licence's relaxation of the
   * diversion payoff, in `[0, 1]` (AH-0MY6201HX008YXIR · AC1/AC3). Under the
   * licence the relaxation is `plentyTime × this value`, so a pickup inside
   * the opportunistic radius clears `diversionThreshold` while a far ordinary
   * pickup does not (it cannot clear on relaxation alone). `0` is a neutral
   * factory default; the shipped `Default` preset sets it to `0.4`.
   */
  collectionLicenceRelaxation: number;
  /**
   * Minimum soak (seconds) the `engage-enemy` primary must have been held
   * before the thin-screen collection licence may break it off
   * (AH-0MY6201HX008YXIR, the purposefulness churn guard). `0` adds no extra
   * requirement beyond `primaryMinHoldSeconds`; the shipped `Default` preset
   * sets `9` so a fight is not abandoned for every stray pickup.
   */
  collectionLicenceMinHoldSeconds: number;
  /**
   * Opportunistic-collection radius (px): the wrapped distance from the ship
   * inside which a pickup's diversion payoff starts rising as it gets closer.
   * At the ship the proximity term is fully available; at this radius it is
   * zero. This is what lets an ordinary power-up / weapon drop or a lone gold
   * dot earn a diversion when it is genuinely cheap to take
   * (AH-0MWXMI93200916Z7 · AC2).
   */
  opportunisticRange: number;
  /**
   * How much proximity alone can raise a pickup's diversion payoff, in
   * `[0, 1]`. The proximity term is blended with the content worth so a
   * nearby ordinary pickup can clear `diversionThreshold` while a strong drop
   * still out-earns it. `0` is the kill switch: it reproduces the pre-change
   * content-value-only payoff exactly (the A/B lever the measurement uses).
   */
  opportunisticProximityWeight: number;
  /**
   * No-U-turn guard, in `[0, 1]`: the fraction of the proximity term a pickup
   * lying **behind** the ship's heading still earns. `0` means a pickup the
   * bot would have to turn back for earns no proximity bonus, so proximity can
   * never reward a U-turn (the churn guard the producer's earlier objection
   * requires, AH-0MWJ1680Z001QYV2). `1` disables the heading guard.
   */
  opportunisticUTurnFactor: number;
  /**
   * How much lying **on the route** to the engaged enemy can raise a pickup's
   * diversion payoff, in `[0, 1]` (AH-0MXLSW8A6009B3KE · AC1/AC4). The
   * on-route alignment (`1` on the ship→enemy line, falling to `0` across
   * `onRouteCorridorWidth` px laterally) is scaled by this weight and blended
   * as `cheapness = max(proximity, onRoute * weight)`, so the term can only
   * add willingness — a pickup between the ship and the enemy it is engaging
   * is cheap because the bot is already flying that way, not because it is
   * near. `0` is the kill switch that reproduces the pre-change payoff
   * bit-for-bit.
   */
  onRouteDiversionWeight: number;
  /**
   * Half-width (px) of the on-route corridor around the ship→engaged-enemy
   * line: a pickup sitting on the line earns full lateral alignment, falling
   * linearly to `0` at this cross-track distance (AH-0MXLSW8A6009B3KE · AC1).
   * `0` disables the lateral window (only an exactly on-line pickup aligns).
   */
  onRouteCorridorWidth: number;
  /**
   * Along-route window (px) **beyond the engaged enemy** over which the
   * on-route bonus falls to `0` (AH-0MXLSW8A6009B3KE · AC1). In front of the
   * enemy the bonus rises with along-route coverage of the ship→enemy
   * segment; behind the ship it is zero (`0` here means nothing beyond the
   * enemy earns the bonus).
   */
  onRouteBeyondEnemyWindow: number;
  /**
   * Weight of the enemy threat-pressure signal in the `engage-enemy` urgency
   * composition, in `[0, 1]`. The urgency is
   * `clamp01(wavePressure + enemyThreatPressureWeight * threatPressure)`, so a
   * threat-heavy screen focuses fire even while plenty of wave time remains.
   * `0` reproduces the pre-change wave-pressure-only urgency.
   */
  enemyThreatPressureWeight: number;
  /**
   * Radius (px) **behind** the ship within which a mineral can attract a slow
   * reverse retreat while the bot keeps firing at the enemy it is engaging
   * (AH-0MXLSW8A6009B3KE review). Backing away under reverse thrust keeps the
   * fixed-forward guns on the enemy (the nose stays on the aim bearing), so a
   * mineral lying behind the ship can be swept up without breaking the fight.
   * `0` is the kill switch that restores the pre-change hold/coast posture.
   */
  reverseIntoMineralsRange: number;
  /**
   * Lateral half-width (px) of the strip directly behind the ship that the
   * straight reverse retreat sweeps (AH-0MXLSW8A6009B3KE review). Because the
   * nose stays on the enemy, reverse thrust only travels along the enemy line
   * extended backwards; a mineral farther off that line would be missed, so
   * only minerals within this cross-track corridor count as "behind" the
   * ship. Defaults to the ship+pickup overlap tolerance (`25` px).
   */
  reverseIntoMineralsCorridorWidth: number;
  /**
   * Spare weapon reach (px) the reverse retreat leaves before the engaged
   * enemy leaves the weapon's reach (AH-0MXLSW8A6009B3KE review). A mineral is
   * only backed into when `distance + mineralDistance <= weaponRange - margin`,
   * so the bot never backs out of firing range before reaching it (and never
   * oscillates between backing and closing).
   */
  reverseIntoMineralsRangeMargin: number;
  /**
   * Gentle backing speed cap (px/s) for the reverse-into-minerals retreat
   * (AH-0MXLSW8A6009B3KE review): the bot requests reverse only while its
   * actual backward speed is below this cap and coasts on friction above it,
   * so it backs in slowly instead of sprinting backwards. The ship's own
   * `reverseMaxSpeed` still bounds the motion.
   */
  reverseIntoMineralsSpeed: number;

  // ── Ranges (px) ─────────────────────────────────────────────────
  /** Radius within which a live Extra Life drop is pursued. */
  lifeSeekRange: number;
  /** Radius within which a mineral is pursued. */
  mineralSeekRange: number;
  /** Radius within which a power-up is pursued. */
  powerUpSeekRange: number;
  /** Radius within which a live enemy is pursued. */
  enemySeekRange: number;
  /** Radius within which an asteroid is engaged. */
  asteroidSeekRange: number;
  /**
   * Preferred standoff for combat targets. Inside it the engage behaviour
   * holds its fire axis (aims and coasts) rather than closing further.
   */
  engagementRange: number;
  /**
   * Hysteresis band (px) around {@link engagementRange}
   * (AH-0MWT4BBYO0085CN8 · RAC2).
   *
   * Once the engage behaviour is inside its standoff it stays inside until the
   * target is `engagementRange + engagementRangeHysteresis` away; once outside
   * it keeps closing until it is back inside `engagementRange`. A `0` band is
   * the pre-change single-boundary rule — thrust and reverse toggle every time
   * the distance crosses the boundary, which is the forward/backward lunge the
   * producer saw.
   */
  engagementRangeHysteresis: number;
  /**
   * Whether the engage standoff is derived from the ship's per-weapon reaches
   * (AH-0MXLUFS5T001G8DJ).
   *
   * On (default), the standoff maximises how many active weapons are in range
   * at the engagement distance (ties broken toward the longer reach), clamped
   * against `engagementRange` (or the content profile's override). A
   * single-weapon loadout, a snapshot without `weaponReaches`, and the off
   * switch all use the `engagementRange` ceiling unchanged, so the behaviour is
   * cheaply reversible and the coverage rule is one documented toggle.
   */
  weaponAwareEngagementEnabled: boolean;
  /** Distance within which a collection target counts as reached. */
  collectArrivalRadius: number;
  /**
   * Whether the bot may use the retro thruster to brake onto a collection
   * target (AH-0MWJ1680Z001QYV2 audit rejection).
   *
   * Off by default: pickups are collected on contact, so braking to arrive at
   * one is precisely the "trying to be very precise with its positioning"
   * behaviour the producer rejected. The bot flies through the pickup and
   * accepts the overshoot; turn it on to restore retro-brake collection.
   */
  collectReverseBrake: boolean;
  /**
   * Overshoot allowance (px) for collection (AH-0MWJ1680Z001QYV2 audit
   * rejection). A mineral/power-up the ship has just passed — it is within
   * this distance and behind the ship's velocity vector — drops out of the
   * collection target set, so the bot lets it go instead of turning back for
   * it. It becomes collectable again once it is ahead.
   *
   * **Opt-in (`0` = off)**: the producer asked for overshoot tolerance, but
   * measurement showed that letting go of passed pickups costs the ring-2
   * one-level economy half its captured sorties (a bot that stops sweeping
   * picks up fewer minerals, so it upgrades more slowly). The pass-through
   * collection (no retro-braking onto a pickup) and the reposition band stop
   * deliver the "stop micro-positioning with thrusters" intent without that
   * cost; this knob lets a producer try the stricter behaviour in the gym.
   */
  collectOvershootMargin: number;
  /** Distance (px) the bot keeps from a hazard (keep-away). */
  dangerMargin: number;
  /** Distance (px) within which the ship's centre is at risk from a shot. */
  threatRadius: number;
  /** Distance (px) beyond which the steer objective is a long-travel leg. */
  longTravelDistance: number;
  /**
   * Arrival radius (px) of the idle-time sweep: the ship stops thrusting once
   * it is within this distance of the moving patrol point. It is the old
   * "idle band" radius, kept as the sweep's stopping tolerance
   * (AH-0MX8U1T4T006UYOG).
   */
  repositionRadius: number;
  /**
   * Radius (px) of the idle-time sweep orbit around the playfield centre
   * (AH-0MX8U1T4T006UYOG · AC2). While nothing is actionable the reposition
   * fallback patrols this circle instead of returning a zero intent, so the
   * ship always has a purpose on screen. `0` collapses the orbit onto the
   * centre (the old idle-at-centre posture) and is the documented sweep kill
   * switch.
   */
  patrolRadius: number;
  /**
   * Angular speed (rad/s) of the idle-time sweep orbit
   * (AH-0MX8U1T4T006UYOG · AC2). The patrol point advances this fast around
   * the centre, so the ship circles the arena rather than freezing on station.
   * `0` stops the orbit from advancing (the sweep becomes a fixed station); it
   * is only useful together with a non-zero {@link patrolRadius}.
   */
  patrolAngularSpeed: number;
  /**
   * Whether the idle posture is a **lifecycle patrol** instead of the centre
   * drift (AH-0MX8U1UHA008Y0OQ).
   *
   * On, while nothing is actionable *and* the snapshot reports a run-lifecycle
   * gap (`wave.active` false — between waves, the transition pause — or
   * `wave.spawning` — the wormhole spawn window), the bot commits the
   * `patrol` goal and sweeps the **next spawn region** (the quadrant farthest
   * from the ship, the max-clearance rule `placeWavePortal` uses) instead of
   * the centre orbit. That is the documented precedence: leftover pickups are
   * still swept first by the collection goals, then the spawn-region patrol,
   * then the centre drift.
   *
   * Off in the compiled factory defaults, so every pre-change measurement
   * (activity, aim-accuracy, engagement, oscillation and gym parity fixtures)
   * stays byte-for-byte unchanged; the shipped `Default` preset turns it on,
   * so the game and every gym fly the lifecycle posture.
   */
  lifecyclePatrolEnabled: boolean;

  // ── Motion / prediction ─────────────────────────────────────────
  /**
   * Assumed player speed (px/s) used for candidate-direction prediction.
   *
   * A **default/override**, never the ship's truth (AH-0MV85WGA9005B080): the
   * snapshot's live `maxSpeed` wins when present and this value is left at its
   * compiled default; an explicit tuning override (a value differing from the
   * compiled default, e.g. via GymBotTuning) wins over the live config.
   * Precedence: explicit override > live ship config > compiled default.
   */
  playerSpeed: number;
  /**
   * The ship's **primary travelling-shot** speed (px/s) used as the projectile
   * speed in the aim intercept's time of flight (AH-0MWR04ZDU0005O8J · AC2).
   *
   * A **default/override**, never the ship's truth, mirroring
   * {@link playerSpeed}: the snapshot's live shot speed
   * (`BotPlayer.shotSpeed`, sourced from `Player.getProjectileSpeed()`) wins
   * while this stays at its compiled default, and an explicit override wins
   * over the live value. Precedence: explicit override > live ship config >
   * compiled default (`PLAYER_BULLET_SPEED`, 350 px/s). It replaces the
   * enemy-bullet tell constant (`assumedBulletSpeed`, 200 px/s) that was
   * previously misused as the ship's time of flight; that constant still
   * models enemy fire tells (see {@link assumedBulletSpeed}).
   */
  shotSpeed: number;
  /** Look-ahead window (seconds) for incoming-fire prediction. */
  firePredictionHorizon: number;
  /**
   * Assumed **enemy-bullet** speed (px/s) for fire-tell shots.
   *
   * This models the shot an enemy inside an advance cue is about to fire — the
   * world model's fire-tell prediction and the legacy risk solve. It is **not**
   * the ship's aim time-of-flight input: that is the ship's own live projectile
   * speed ({@link shotSpeed}) since AH-0MWR04ZDU0005O8J · AC2.
   */
  assumedBulletSpeed: number;
  /**
   * The ship's coasting deceleration (px/s²) for the forward model.
   *
   * A **default/override**, never the ship's truth (AH-0MV85WGA9005B080): the
   * snapshot's live `frictionDeceleration` wins when present and this value is
   * left at its compiled default; an explicit tuning override (a value
   * differing from the compiled default, e.g. via GymBotTuning) wins over the
   * live config. Precedence: explicit override > live ship config > compiled
   * default.
   */
  frictionDeceleration: number;
  /** Time window (seconds) within which a threatening shot is "urgent". */
  survivalUrgencyHorizon: number;

  // ── Predictive hazard avoidance (AH-0MVI4QDN90037DIN) ─────────────
  /**
   * Whether steering evaluates hazards (enemies, asteroids, boss) as **moving**
   * bodies using their bot-side velocity estimate (AC2). When off — or when a
   * hazard has no/zero estimate — the positional `dangerMargin` rule applies
   * exactly as before.
   */
  hazardPredictionEnabled: boolean;
  /**
   * Look-ahead window (seconds) for hazard-collision prediction (AC2): a
   * bearing is unsafe when the ship and a moving hazard are predicted to come
   * within `threatRadius` inside this window.
   *
   * This is the **base** window: with `hazardMotionModelEnabled` on, a hazard is
   * judged over this × its class's `hazardClassHorizonScale` (plus a bounded
   * curvature boost for the drift classes); the disabled path uses exactly this
   * value for every hazard.
   */
  hazardPredictionHorizon: number;
  /**
   * Whether the bot-side hazard tracker fits **velocity and curvature** from a
   * bounded position history (AH-0MWM0C7ZR001YJRE · AC1/AC2) instead of the
   * single first difference, and whether steering predicts each hazard along
   * its movement-class trajectory (AH-0MWM0C9F9006HNXV). `false` reproduces the
   * pre-change constant-velocity estimate and fixed-velocity closest-approach
   * solve bit-for-bit, which is the sweep's control arm. A hazard with
   * insufficient history (cold start) falls back to the constant-velocity
   * estimate either way.
   *
   * **Ships on** since AH-0MWOKL79Z0051ZXO, on the seeded per-class sweep
   * evidence (`src/ai/eval/hazardMotionSweep.test.ts`): the class-shaped model
   * strictly reduces avoidable enemy-body contacts for the curving classes,
   * never regresses the chaser, and is provably invisible for the straight-line
   * controls. The earlier dark default existed because the chaser model (a
   * constant-turn-rate arc fitted from the last two position deltas) predicted a
   * threat on every escape bearing, making the pilot over-dodge a pursuer; that
   * model is now pure pursuit. `hazardMotionModel.test.ts` pins the default —
   * change it only with fresh sweep evidence.
   */
  hazardMotionModelEnabled: boolean;
  /**
   * Per-movement-class horizon multiplier for the class-shaped sampler
   * (AH-0MWM0CB2Q003Y6AB): `hazardPredictionHorizon` × the class's scale, plus
   * a bounded curvature boost, is the threat window a class-shaped hazard is
   * sampled over. `roamer` stays at exactly the configured horizon; the
   * curving/threatening classes get a longer window (see
   * {@link HazardClassHorizonScale} for each documented default). Consumed by
   * every hazard consumer through the one sampled predictive test, and only
   * when `hazardMotionModelEnabled` is on.
   */
  hazardClassHorizonScale: HazardClassHorizonScale;

  // ── Aim lead prediction (AH-0MV1DUSM2005HL98) ────────────────────
  /**
   * Whether the engage behaviour leads a moving target (AC2). When enabled
   * the aim objective is the iterated intercept point rather than the enemy's
   * current position; a stationary enemy is unaffected either way, so this is
   * safe to leave on.
   */
  aimLeadEnabled: boolean;
  /**
   * Whether the lead velocity comes from the bot-side hazard tracker
   * (AH-0MWR04X10002VNDG · AC1).
   *
   * On (the default), `engage` resolves its target's velocity from the tracked
   * hazard estimate (`BotWorld.hazards[].vx/vy`, matched by the target's stable
   * `id`) — the same estimate the hazard predictor consumes — before the raw
   * snapshot velocity. That is the only motion a scripted formation/`chaser`/
   * `diver`/`patroller` target exposes, so those targets are led.
   *
   * Off reproduces the pre-change snapshot-velocity-only lead bit-for-bit: the
   * aim-accuracy harness's pinned baseline is measured that way, so the fixture
   * remains a recorded observation of the pre-change solve even after this
   * feature ships. It is a control, not a designer knob.
   */
  aimLeadFromTracker: boolean;
  /**
   * Estimated time (seconds) for the ship to finish its turn onto the target
   * bearing, used as the alignment term in the intercept solve (AC2).
   *
   * A **default/override**, never the ship's truth (AH-0MWR04ZDU0005O8J · AC2):
   * while it stays at its compiled default the alignment term is **derived**
   * from the ship's live rotation model ({@link deriveTurnAlignSeconds} over
   * the snapshot's `BotPlayer.rotation`), and this constant is used only when
   * the snapshot carries no rotation config (the no-config fallback). An
   * explicit override (a value differing from the compiled default) wins over
   * the live derivation. Precedence: explicit override > live ship config >
   * compiled default.
   */
  aimLeadAlignSeconds: number;
  /** Iteration count for the intercept solve (AC2); ≥1. */
  aimLeadIterations: number;

  // ── Engagement posture (AH-0MX8U1TT60084LW7) ────────────────────
  /**
   * Whether the engage behaviour holds its firing line on the **nearest
   * hittable** target, whatever posture it is in (AH-0MX8U1TT60084LW7 · AC1/
   * AC2).
   *
   * On (the default), `engage` screens its candidate set with the shared
   * fire-solution solve — reach-aware (the live weapon range from the snapshot)
   * and seam-aware (the torus route) — and targets a hittable body in
   * preference to one it cannot hit from where it is, so the nose is never held
   * on an unhittable enemy while a hittable one exists. Among hittable
   * candidates the ordering is the usual weighted proximity choice, refined by
   * the hold-station line-of-fire preference when {@link holdFireEnabled} is on
   * (RAC4). With no hittable candidate the ordinary weighted choice stands and
   * the ship closes the distance.
   *
   * Off reproduces the pre-change target choice exactly (the weighted
   * nearest/threat pick, with the line-of-fire preference only under
   * `holdFireEnabled`), which is the control arm the engagement baseline was
   * recorded from. It is a posture switch, not a second targeting rule: the
   * hittability judgement is the one shared `resolveFireSolution` solve the
   * hold-station posture already uses.
   *
   * Off in the compiled factory defaults — like {@link holdFireEnabled} — so
   * every pre-change measurement (aim-accuracy, oscillation, activity,
   * ring-timing and gym parity fixtures) stays byte-for-byte unchanged; the
   * shipped `Default` preset turns it on, so the game and every gym fly the
   * standing posture.
   */
  engagementPostureEnabled: boolean;
  /**
   * Whether a **driving AIM plan's** bearing is authoritative for the firing
   * axis (AH-0MX8QSRT8000GPL8 audit rejection).
   *
   * The ship's guns are fixed forward, so the nose is both the travel bearing
   * and the weapon axis. The steering fan normally re-points the nose to dodge
   * hazards, incoming fire and to maximise clearance — which, for an engaged
   * bot, silently takes the guns **off the enemy** it committed to shoot: the
   * committed goal stays `engage-enemy` while the nose spends most of the run
   * 40–80° away from any enemy, so `aim` reads true but the shots leave along
   * a dodge bearing.
   *
   * On, a driving aim plan keeps its objective bearing whenever that bearing
   * is safe under the ordinary hazard/incoming-fire test; the fan's *soft*
   * clearance preference can no longer outvote it. When the bearing is
   * genuinely unsafe the ordinary fan still runs, so a real path-around still
   * happens.
   *
   * The **hold-station** posture deliberately keeps the ordinary fan: the
   * recorded per-class accuracy matrix showed that locking a held aim onto the
   * solved lead point cost diver/patroller hits (the lead solve and the
   * path-around interact there), while the shipped-preset skirmish still
   * improves because the driving posture arrives already aimed. See
   * docs/BOT_FRAMEWORK.md §9.21 for the measured evidence.
   *
   * Off in the compiled factory defaults so every pre-change measurement
   * (aim-accuracy, oscillation, activity, ring-timing and gym parity fixtures)
   * stays byte-for-byte unchanged; the shipped `Default` preset turns it on, so
   * the game, the promo capture and every gym hold the firing line.
   */
  aimLockEnabled: boolean;
  /**
   * Whether an enemy on screen is the **undivertable** primary
   * (AH-0MX8QSRT8000GPL8): while `engage-enemy` is valid, a mineral, power-up
   * or asteroid secondary may not interrupt it. The producer's target is that
   * the demo bot is aiming at an enemy on the overwhelming majority of the
   * ticks an enemy is on screen; a payoff-gated diversion is by definition a
   * tick spent not shooting, so the fight wins until the screen is clear of
   * enemies (collection then resumes on the leftover pickups).
   *
   * Off in the compiled factory defaults so every pre-change fixture stays
   * byte-identical; the shipped `Default` preset turns it on.
   */
  engagementPriorityEnabled: boolean;

  // ── Hold-station posture (AH-0MWW2PFU8001J0PM · RAC2–RAC4) ───────
  /**
   * Whether the engage behaviour holds station while it has a firing solution
   * (AH-0MWW2PFU8001J0PM · RAC2).
   *
   * On, the ship stops driving around the standoff: while it is calm (nothing
   * threatening the hull) and a shot from where it is would connect with a
   * hazard inside {@link holdFireHorizonSeconds}, `engage` requests **no**
   * forward or reverse thrust — it only rotates onto the solved aim bearing.
   * It moves again only when it has no firing solution (RAC3) or when a threat
   * overrides the posture.
   *
   * Off in the compiled factory defaults, so every pre-change measurement
   * (aim-accuracy, oscillation, arena and gym parity fixtures) is byte-for-byte
   * unchanged; the shipped `Default` preset turns it on. It is the posture
   * counterpart of the damping toggle, deliberately opt-in for the same
   * baseline-preservation reason.
   */
  holdFireEnabled: boolean;
  /**
   * Horizon (seconds) inside which a shot must connect for the bot to hold
   * station (AH-0MWW2PFU8001J0PM · RAC2).
   *
   * The producer's rule: "only move if there is no likely hit within the next
   * 1 s". The comparison covers the time to finish the turn (derived from the
   * live rotation model) plus the shot's time of flight to the class-sampled
   * intercept point, so a distant or fast target that the shot would reach too
   * late does not justify holding.
   */
  holdFireHorizonSeconds: number;
  /**
   * Corridor half-width (px) of the shot line used for the line-of-fire target
   * preference (AH-0MWW2PFU8001J0PM · RAC4).
   *
   * A hazard whose centre comes within this distance of the solved shot line is
   * "on the line": among hittable candidates the behaviour prefers the line
   * that covers more hazards, so a shot that sweeps a formation is valued over
   * a shot at a single nearer body. `0` disables the preference (hittability
   * only).
   */
  holdFireLineRadiusPx: number;

  // ── Fire discipline (AH-0MX5DHSYB004ZYXR) ─────────────────────
  /**
   * Whether the demo/attract bot holds its fire unless a live target is on its
   * firing line — the 2026-11-25 "never fire at nothing" discipline
   * (AH-0MWPOET5A002IPTP), now a tunable.
   *
   * Off (the shipped default): the bot fires on the same automatic beat a
   * player holding the trigger gets, even while it collects, evades or
   * repositions — shots into empty space are accepted. On: the shared
   * `hasFireLine` gate suppresses the bot's auto-fire unless a live body is
   * ahead of the muzzle, inside the active weapon's reach, and on the shot's
   * line (reach-aware, torus-aware). The beat clock keeps advancing while
   * fire is withheld either way.
   *
   * The scene reads this field through the single `botFireAllowed` seam
   * (`CombatCoreScene.botFireAllowedByTuning`), so `PlayScene` (demo),
   * `GymBotTuning` and the headless arena cannot diverge. The compiled factory
   * default is off so the shipped behaviour is fire-like-a-player.
   */
  fireDisciplineEnabled: boolean;

  // ── Reverse thruster (AH-0MV1J0OHP0072XA5) ──────────────────────
  /** Whether the bot may use reverse thrust to brake (AC1). */
  reverseBrakeEnabled: boolean;
  /**
   * Gap (px) within which reverse braking fires — the "imminent overshoot"
   * threshold.  During a normal approach the ship coasts on friction until
   * the remaining gap falls below this value, at which point reverse is
   * requested to shed the remaining speed (AC2).
   */
  reverseImminentOvershootGap: number;
  /**
   * Standoff distance (px) inside which an engaged target is too close and
   * the bot retreats under reverse thrust while keeping its nose on the aim
   * target (kiting; AC3).  Kiting only fires when a genuine threat is present
   * (incoming threatening shot or imminent collision), not merely by proximity.
   */
  reverseRetreatRange: number;
  /**
   * Length (ms) of one hazard-driven retro **kite** correction
   * (AH-0MY8QWVK20045ADQ).
   *
   * `0` (the compiled factory default): the kite holds reverse for as long as
   * the hazard stays a predicted threat — `hazardThreatensPlayer` keeps
   * reporting a threat while the bodies are still inside `threatRadius`, so
   * the retro thruster sits down for most of a fight. Non-zero: one
   * threatening episode buys a bounded reverse **burst** of at most this many
   * milliseconds, and the kite then rests until the threat has cleared, so the
   * retro corrects the encounter instead of sustaining a retreat. A
   * threatening incoming shot still kites for as long as it threatens (a shot
   * is not a collision episode).
   */
  reverseKiteBurstMs: number;
  /**
   * Whether the class-shaped hazard sampler predicts an **anchored** hazard —
   * a free-path archetype (Scout, Tank, Phaser, Swarm, Sine Waver) whose motion
   * is a bounded shape about its spawn anchor — along the arc its own fitted
   * turn rate describes, instead of the `formation` class model's straight
   * drift (AH-0MYAIN37B0072UMH). `false` runs the class model for those hazards
   * exactly as before, which is what every pre-change measurement fixture was
   * recorded with.
   *
   * Off in the compiled factory defaults so every pinned pre-change fixture
   * stays byte-identical; the shipped `Default` preset turns it on.
   */
  anchoredHazardArcsEnabled: boolean;
  /**
   * Reverse-thrust acceleration (px/s²) assumed by the reverse forward model
   * (AH-0MV85WGOO0066I9X · AC1).
   *
   * A **default/override**, never the ship's truth: the snapshot's live
   * `reverseAcceleration` wins when present and this value is left at its
   * compiled default; an explicit tuning override (a value differing from the
   * compiled default, e.g. via GymBotTuning) wins over the live config.
   * Precedence: explicit override > live ship config > compiled default.  The
   * compiled default (200) matches the shipped ship config
   * (`asteroidsReverseThrustAcceleration: 200` in `src/core/configDefaults.ts`),
   * so a ship running defaults behaves bit-for-bit as before.
   */
  reverseAcceleration: number;
  /**
   * Reverse speed cap (px/s) bounding the bot's reverse-brake corrections
   * (AH-0MV85WGOO0066I9X · AC1).
   *
   * A **default/override**, never the ship's truth: the snapshot's live
   * `reverseMaxSpeed` wins when present and this value is left at its compiled
   * default; an explicit tuning override wins over the live config.
   * Precedence: explicit override > live ship config > compiled default.  The
   * compiled default (120) matches the shipped ship config
   * (`asteroidsReverseMaxSpeed: 120`).  The bot only requests reverse braking
   * while the ship's approach speed is within its configured retro envelope
   * (at or below this cap) — a correction belongs inside the ship's tuned
   * reverse cruise, so a lowered cap deliberately restricts the bot's reverse
   * braking to gentler corrections.
   */
  reverseMaxSpeed: number;

  // ── Steering scoring ────────────────────────────────────────────
  /**
   * Candidate bearings (degrees offset from the objective bearing) the
   * steering filter samples for a predictive path-around. `0` (the direct
   * bearing) is always tried first.
   */
  fanDegrees: readonly number[];
  /** Weight of objective progress in the candidate score. */
  progressWeight: number;
  /** Weight of clearance in the candidate score. */
  clearanceWeight: number;
  /** Clearance (px) above which extra clearance earns no more score. */
  clearanceCap: number;

  // ── Playfield ───────────────────────────────────────────────────
  /** Playfield width (px). */
  playfieldWidth: number;
  /** Playfield height (px). */
  playfieldHeight: number;

  // ── Boundary behaviour ──────────────────────────────────────────
  /**
   * Post-seam-crossing window (seconds) — the bounded window after a screen
   * edge crossing within which the bot must keep making progress toward its
   * committed target: no heading reversal (U-turn) and no bearing flip away
   * from the target (AH-0MXRLSINN007930D · AC1/AC8, harness child
   * AH-0MXROB5L0005E88T).
   *
   * A **measurement window**, not a physics knob: the boundary-confusion
   * harness (`src/ai/eval/boundaryConfusion`) reads this field so the
   * before/after figure has no magic number in the harness or its tests.
   * The compiled default (1 s at 60 Hz ≈ 60 ticks) is long enough to cover
   * the hesitation the producer saw live and short enough that a deliberate
   * course change later in the run is never attributed to the crossing.
   */
  postSeamCrossingWindowSeconds: number;
  /**
   * Committed-course bearing hysteresis (radians) across a seam crossing
   * (AH-0MXROBEEW009EF79 · AC3). When the ship crosses a screen edge, the
   * bearing chosen on the tick before the crossing is carried across it while
   * the wrapped objective geometry of the next tick stays within this angular
   * tolerance; a larger genuine geometry change re-chooses immediately. The
   * carry is bounded by {@link postSeamCrossingWindowSeconds} and released
   * immediately when the carried bearing becomes unsafe (a genuine threat).
   *
   * `0` is the kill switch: the carry is disabled entirely. Off in the compiled
   * defaults so every pre-change measurement stays byte-identical; the shipped
   * `Default` preset turns it on (0.35 rad), the same convention as
   * `aimLockEnabled`.
   */
  committedBearingToleranceRad: number;

  // ── Framework integration ───────────────────────────────────────
  /** Commitment/hysteresis overrides for the competent brain (AC1). */
  commitment: Partial<CommitmentTunables>;
  /** World-model overrides. */
  world: Partial<BotWorldTunables>;
}

/** Default tuning for the structured competent bot. */
export const COMPETENT_BOT_TUNABLES: CompetentBotTunables = {
  survivalBase: 10,
  survivalUrgencyPort: 5,
  lifeBase: 6,
  bossBase: 5,
  mineralBase: 4,
  powerUpBase: 3,
  enemyBase: 2,
  asteroidBase: 1,
  repositionBase: 0.1,
  prioritySpan: 0.5,
  enemyWavePressurePort: 0.4,

  layeringEnabled: true,
  primaryMinHoldSeconds: 0.6,
  secondaryMinHoldSeconds: 0.35,
  diversionThreshold: 0.5,
  secondaryUrgencyCap: 0.75,
  mineralDepositValue: 10,
  mineralClusterRadius: 120,
  diversionRelaxEnemyCount: 3,
  diversionOpportunityWeight: 0.7,
  // Off in the compiled factory defaults so every pre-change fixture stays
  // byte-identical; the shipped Default preset sets the threshold to 8
  // (AH-0MY6201HX008YXIR).
  collectionLicenceBodyThreshold: 0,
  collectionLicenceMinPlentyTime: 0.5,
  collectionLicenceRelaxation: 0,
  collectionLicenceMinHoldSeconds: 0,
  opportunisticRange: 180,
  opportunisticProximityWeight: 0.8,
  opportunisticUTurnFactor: 0,
  // Retuned more eager (review, AH-0MXLSW8A6009B3KE): full-weight on-route
  // cheapness across a wider corridor and beyond window, while 0 remains the
  // exact pre-change kill switch.
  onRouteDiversionWeight: 1,
  onRouteCorridorWidth: 120,
  onRouteBeyondEnemyWindow: 250,
  enemyThreatPressureWeight: 1,
  // Slow reverse retreat into minerals behind the ship while firing (review,
  // AH-0MXLSW8A6009B3KE): range 0 disables the behaviour.
  reverseIntoMineralsRange: 240,
  reverseIntoMineralsCorridorWidth: 25,
  reverseIntoMineralsRangeMargin: 60,
  reverseIntoMineralsSpeed: 45,

  lifeSeekRange: 600,
  mineralSeekRange: 600,
  powerUpSeekRange: 600,
  enemySeekRange: 800,
  asteroidSeekRange: 400,
  engagementRange: 140,
  // Factory default is off; the shipped `Default` bot-tuning preset enables it
  // (AH-0MWT4BBYO0085CN8), so pre-existing arena/harness baselines that fly the
  // compiled defaults stay byte-identical while the game gets the damping.
  engagementRangeHysteresis: 0,
  // On by default: the bot closes to a distance that covers as much of its
  // active loadout as possible, clamped by `engagementRange`
  // (AH-0MXLUFS5T001G8DJ). Turn off to restore the fixed max-reach standoff.
  weaponAwareEngagementEnabled: true,
  collectArrivalRadius: 18,
  collectReverseBrake: false,
  collectOvershootMargin: 0,
  dangerMargin: 70,
  threatRadius: 55,
  longTravelDistance: 250,
  repositionRadius: 90,
  patrolRadius: 160,
  patrolAngularSpeed: 0.6,
  // Off in the compiled defaults so every pre-change measurement stays
  // byte-identical; the shipped `Default` preset turns the lifecycle patrol on
  // (AH-0MX8U1UHA008Y0OQ).
  lifecyclePatrolEnabled: false,

  playerSpeed: 175,
  // The ship's primary travelling shot flies at PLAYER_BULLET_SPEED; imported
  // rather than duplicated so the bot layer carries no physics constant
  // (AH-0MWR04ZDU0005O8J · AC2).
  shotSpeed: PLAYER_BULLET_SPEED,
  firePredictionHorizon: 0.9,
  assumedBulletSpeed: 200,
  frictionDeceleration: 100,
  survivalUrgencyHorizon: 0.5,

  // Prediction can only make the bot safer, so it ships on with a modest
  // look-ahead (AC2); a stationary hazard is unaffected either way.
  hazardPredictionEnabled: true,
  hazardPredictionHorizon: 0.6,
  // **On** since AH-0MWOKL79Z0051ZXO, on the seeded per-class sweep evidence
  // (`src/ai/eval/hazardMotionSweep.test.ts`): the second-order (velocity +
  // curvature) hazard tracker and the class-shaped trajectory sampler strictly
  // reduce avoidable enemy-body contacts for `chaser`/`diver`/`patroller`, never
  // regress the chaser, and are provably invisible for the straight-line
  // `roamer`/`formation` controls. The earlier dark default
  // (AH-0MWM0C9F9006HNXV) existed because the chaser model — a constant-turn-rate
  // arc taken from the last two position deltas — predicted a threat on every
  // escape bearing, so the pilot hovered beside a pursuer instead of fleeing it;
  // that model is now pure pursuit (the shipped ghost steering's own rule).
  // Off still reproduces the single-difference estimate and the fixed-velocity
  // solve bit-for-bit (AH-0MWM0C7ZR001YJRE · AC2, the sweep's control arm).
  // Pinned by hazardMotionModel.test.ts — change only with fresh sweep evidence.
  hazardMotionModelEnabled: true,
  // Per-class threat-window multipliers for the class-shaped sampler
  // (AH-0MWM0CB2Q003Y6AB). Only a class whose threat is a **discrete commit
  // later in the window** needs a longer look-ahead (`diver`, `patroller`); a
  // continuous closing geometry (`chaser`) or a straight line (`roamer`,
  // `formation`) stays at exactly `hazardPredictionHorizon` — a longer chaser
  // window only makes the pilot over-dodge a pursuer (AH-0MWOKL79Z0051ZXO,
  // `promo-ghost-hunt`). Applied only with the motion model on, so the disabled
  // path keeps the configured horizon bit-for-bit.
  hazardClassHorizonScale: Object.freeze({
    chaser: 1,
    diver: 1.4,
    patroller: 1.25,
    formation: 1,
    roamer: 1,
  }),

  aimLeadEnabled: true,
  aimLeadFromTracker: true,
  aimLeadAlignSeconds: 0.25,
  aimLeadIterations: 3,

  // Off in the compiled defaults so every pre-existing baseline stays
  // byte-identical (the ring-timing/activity/accuracy fixtures all fly this
  // brain); the shipped `Default` preset turns the standing engagement posture
  // on (AH-0MX8U1TT60084LW7).
  engagementPostureEnabled: false,

  // Off in the compiled defaults so every pre-existing baseline stays
  // byte-identical; the shipped `Default` preset holds the firing line on the
  // committed target (AH-0MX8QSRT8000GPL8 audit rejection).
  aimLockEnabled: false,
  engagementPriorityEnabled: false,

  // Off in the compiled defaults so every pre-change measurement stays
  // byte-identical; the shipped `Default` preset enables the posture
  // (AH-0MWW2PFU8001J0PM · RAC2/RAC7).
  holdFireEnabled: false,
  holdFireHorizonSeconds: 1,
  holdFireLineRadiusPx: 14,

  // Fire like a player by default (AH-0MX5DHSYB004ZYXR). The 2026-11-25
  // fire-discipline gate is now opt-in; enabling it restores the
  // `hasFireLine` hold-fire posture unchanged.
  fireDisciplineEnabled: false,

  reverseBrakeEnabled: true,
  reverseImminentOvershootGap: 36, // 2 × collectArrivalRadius (18)
  reverseRetreatRange: 90,
  // Off in the compiled factory defaults so every pinned pre-change fixture
  // stays byte-identical; the shipped `Default` preset sets the burst window.
  reverseKiteBurstMs: 0,
  // Off in the compiled factory defaults so every pinned pre-change fixture
  // (the arena/oscillation control arms record a moving `formation` scout)
  // stays byte-identical; the shipped `Default` preset turns the anchored
  // free-path arc model on (AH-0MYAIN37B0072UMH).
  anchoredHazardArcsEnabled: false,
  // Shipped ship-config defaults (asteroidsReverseThrustAcceleration /
  // asteroidsReverseMaxSpeed in src/core/configDefaults.ts); see the field
  // docs for the default/override precedence (AH-0MV85WGOO0066I9X).
  reverseAcceleration: 200,
  reverseMaxSpeed: 120,

  fanDegrees: Object.freeze([
    0, 15, -15, 30, -30, 45, -45, 60, -60, 90, -90, 120, -120, 150, -150, 180,
  ]),
  progressWeight: 1,
  clearanceWeight: 0.6,
  clearanceCap: 300,

  playfieldWidth: 960,
  playfieldHeight: 540,

  postSeamCrossingWindowSeconds: 1,
  committedBearingToleranceRad: 0,

  commitment: {
    // A committed objective is sticky: a challenger needs a clear margin and
    // the incumbent must have been held for the human-scale minimum.
    minCommitSeconds: 0.25,
    switchMargin: 0.15,
    challengerPersistenceSeconds: 0.15,
  },
  world: {},
};

/** Returns a fresh tunables object with `overrides` applied. */
export function resolveCompetentTunables(
  overrides: Partial<CompetentBotTunables> = {},
): CompetentBotTunables {
  return {
    ...COMPETENT_BOT_TUNABLES,
    ...overrides,
    commitment: {
      ...COMPETENT_BOT_TUNABLES.commitment,
      ...(overrides.commitment ?? {}),
    },
    hazardClassHorizonScale: {
      ...COMPETENT_BOT_TUNABLES.hazardClassHorizonScale,
      ...(overrides.hazardClassHorizonScale ?? {}),
    },
    world: {
      ...COMPETENT_BOT_TUNABLES.world,
      ...(overrides.world ?? {}),
    },
  };
}

/**
 * Resolves the candidate-prediction speed (px/s) for a live ship, honouring
 * the physics precedence **explicit tuning override > live ship config >
 * compiled default** (AH-0MV85WGA9005B080 · AC1).
 *
 * `playerSpeed` is a default/override, not the ship's truth: a value that
 * differs from the compiled default is an explicit override and wins;
 * otherwise the snapshot's live `maxSpeed` is used when present, falling back
 * to the compiled default. At the shipped defaults the live ship, the
 * compiled default and (unchanged) tuning all coincide at `175`, so a ship
 * running defaults behaves bit-for-bit as before (default-equivalence).
 */
export function resolvePlayerSpeed(
  t: CompetentBotTunables,
  liveMaxSpeed?: number,
): number {
  if (t.playerSpeed !== COMPETENT_BOT_TUNABLES.playerSpeed) {
    return t.playerSpeed;
  }
  if (liveMaxSpeed !== undefined && Number.isFinite(liveMaxSpeed)) {
    return liveMaxSpeed;
  }
  return t.playerSpeed;
}

/**
 * Resolves the ship's projectile speed (px/s) for the aim intercept's time of
 * flight, honouring the physics precedence **explicit tuning override > live
 * ship config > compiled default** (AH-0MWR04ZDU0005O8J · AC2), mirroring
 * {@link resolvePlayerSpeed}.
 *
 * `shotSpeed` is a default/override, not the ship's truth: a value that
 * differs from the compiled default is an explicit override and wins;
 * otherwise the snapshot's live shot speed is used when present, falling back
 * to the compiled `PLAYER_BULLET_SPEED`. This replaces the pre-change reuse of
 * `assumedBulletSpeed` (200 px/s, an **enemy**-bullet tell constant) as the
 * ship's time of flight, which over-estimated the lead by 75 % at the shipped
 * 350 px/s shot.
 *
 * @param t - the resolved competent tunables.
 * @param liveShotSpeed - the snapshot player's live shot speed, when exposed.
 */
export function resolveShotSpeed(
  t: CompetentBotTunables,
  liveShotSpeed?: number,
): number {
  if (t.shotSpeed !== COMPETENT_BOT_TUNABLES.shotSpeed) {
    return t.shotSpeed;
  }
  if (
    liveShotSpeed !== undefined &&
    Number.isFinite(liveShotSpeed) &&
    liveShotSpeed > 0
  ) {
    return liveShotSpeed;
  }
  return t.shotSpeed;
}

/**
 * Derives the aim solve's alignment term (seconds) from the ship's **live
 * rotation model** (AH-0MWR04ZDU0005O8J · AC2).
 *
 * The term is the rotation model's characteristic re-orientation time: spin the
 * hull up from rest to its live top rate at `rotationAcceleration`, then coast
 * that spin back to rest at `rotationDeceleration`. The coast half is the
 * existing closed-form {@link angularStopDisplacement} primitive (the same one
 * the inertia-aware turn release uses), converted to time at the average rate
 * of a constant deceleration:
 *
 * ```text
 * alignSeconds = rotationSpeed / rotationAcceleration
 *              + 2 · |angularStopDisplacement(rotationSpeed, rotationDeceleration)|
 *                / rotationSpeed
 * ```
 *
 * A slower-accelerating ship therefore waits longer before its shot leaves on
 * the solved bearing, and a crisper stop shortens the wait. The shipped
 * defaults (`rotationSpeed` 3 rad/s, `rotationAcceleration` 12 rad/s²,
 * `rotationDeceleration` 60 rad/s²) give 0.30 s.
 *
 * Pure and deterministic: a function of the supplied config only. An
 * incomplete or non-physical config (non-finite, zero or negative rate) falls
 * back to the compiled `aimLeadAlignSeconds` constant — the documented
 * no-config fallback.
 *
 * @param rotation - the ship's live rotation tuning from the snapshot seam.
 */
export function deriveTurnAlignSeconds(rotation: BotRotationConfig): number {
  const fallback = COMPETENT_BOT_TUNABLES.aimLeadAlignSeconds;
  const topSpeed = Math.abs(rotation.rotationSpeed);
  const accel = rotation.rotationAcceleration;
  const decel = rotation.rotationDeceleration;
  if (!Number.isFinite(topSpeed) || topSpeed <= 0) return fallback;
  if (!Number.isFinite(accel) || accel <= 0) return fallback;
  if (!Number.isFinite(decel) || decel <= 0) return fallback;
  const spinUpSeconds = topSpeed / accel;
  const coastSeconds =
    (2 * Math.abs(angularStopDisplacement(topSpeed, decel))) / topSpeed;
  return spinUpSeconds + coastSeconds;
}

/**
 * Resolves the aim solve's alignment term (seconds), honouring the same
 * physics precedence as {@link resolveShotSpeed}: **explicit tuning override >
 * live ship config > compiled default** (AH-0MWR04ZDU0005O8J · AC2).
 *
 * `aimLeadAlignSeconds` is a default/override, not the ship's truth: a value
 * that differs from the compiled default is an explicit override and wins;
 * otherwise the ship's live rotation config is used to derive the turn time
 * ({@link deriveTurnAlignSeconds}), falling back to the compiled constant when
 * the snapshot carries no rotation config. At the shipped defaults the derived
 * term (0.30 s) replaces the previously hard-coded 0.25 s constant.
 *
 * @param t - the resolved competent tunables.
 * @param rotation - the snapshot player's live rotation tuning, when exposed.
 */
export function resolveAimAlignSeconds(
  t: CompetentBotTunables,
  rotation?: BotRotationConfig,
): number {
  if (t.aimLeadAlignSeconds !== COMPETENT_BOT_TUNABLES.aimLeadAlignSeconds) {
    return t.aimLeadAlignSeconds;
  }
  if (rotation !== undefined) return deriveTurnAlignSeconds(rotation);
  return t.aimLeadAlignSeconds;
}

/**
 * Resolves the coasting deceleration (px/s²) for the forward model, honouring
 * the physics precedence **explicit tuning override > live ship config >
 * compiled default** (AH-0MV85WGA9005B080 · AC2).
 *
 * `frictionDeceleration` is a default/override, not the ship's truth: a value
 * that differs from the compiled default is an explicit override and wins;
 * otherwise the snapshot's live `frictionDeceleration` is used when present,
 * falling back to the compiled default. At the shipped defaults the live
 * ship, the compiled default and (unchanged) tuning all coincide at `100`, so
 * a ship running defaults behaves bit-for-bit as before
 * (default-equivalence).
 */
export function resolveFrictionDeceleration(
  t: CompetentBotTunables,
  liveFrictionDeceleration?: number,
): number {
  if (t.frictionDeceleration !== COMPETENT_BOT_TUNABLES.frictionDeceleration) {
    return t.frictionDeceleration;
  }
  if (
    liveFrictionDeceleration !== undefined &&
    Number.isFinite(liveFrictionDeceleration)
  ) {
    return liveFrictionDeceleration;
  }
  return t.frictionDeceleration;
}

/**
 * Resolves the reverse-thrust acceleration (px/s²) for the reverse forward
 * model, honouring the physics precedence **explicit tuning override > live
 * ship config > compiled default** (AH-0MV85WGOO0066I9X · AC1).
 *
 * `reverseAcceleration` is a default/override, not the ship's truth: a value
 * that differs from the compiled default is an explicit override and wins;
 * otherwise the snapshot's live `reverseAcceleration` is used when present,
 * falling back to the compiled default. At the shipped defaults the live
 * ship, the compiled default and (unchanged) tuning all coincide at `200`.
 */
export function resolveReverseAcceleration(
  t: CompetentBotTunables,
  liveReverseAcceleration?: number,
): number {
  if (t.reverseAcceleration !== COMPETENT_BOT_TUNABLES.reverseAcceleration) {
    return t.reverseAcceleration;
  }
  if (
    liveReverseAcceleration !== undefined &&
    Number.isFinite(liveReverseAcceleration)
  ) {
    return liveReverseAcceleration;
  }
  return t.reverseAcceleration;
}

/**
 * Resolves the reverse speed cap (px/s) bounding the bot's reverse-brake
 * corrections, honouring the physics precedence **explicit tuning override >
 * live ship config > compiled default** (AH-0MV85WGOO0066I9X · AC1).
 *
 * `reverseMaxSpeed` is a default/override, not the ship's truth: a value that
 * differs from the compiled default is an explicit override and wins;
 * otherwise the snapshot's live `reverseMaxSpeed` is used when present,
 * falling back to the compiled default. At the shipped defaults the live
 * ship, the compiled default and (unchanged) tuning all coincide at `120`.
 */
export function resolveReverseMaxSpeed(
  t: CompetentBotTunables,
  liveReverseMaxSpeed?: number,
): number {
  if (t.reverseMaxSpeed !== COMPETENT_BOT_TUNABLES.reverseMaxSpeed) {
    return t.reverseMaxSpeed;
  }
  if (
    liveReverseMaxSpeed !== undefined &&
    Number.isFinite(liveReverseMaxSpeed)
  ) {
    return liveReverseMaxSpeed;
  }
  return t.reverseMaxSpeed;
}
