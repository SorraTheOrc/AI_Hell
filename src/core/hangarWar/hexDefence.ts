/**
 * Pure hex-defence resolver and frontier aggression clock
 * (AH-0MVUXCA0J0011W88, part of **Build Candidate D — Hangar War**).
 *
 * Design of record: `docs/OUTER_LOOP_CANDIDATES.md` Candidate D — *New systems
 * required*:
 *
 * - **Frontier aggression clock** — "each between-run tick raises border
 *   aggression and lets the AI attack a held hex, retaking it unless the player
 *   defeats the attacking neighbour first".
 * - **Algorithmic defence resolution** — "a taken hex falls or holds by
 *   comparing stored numbers (defender rating vs. attacking force ×
 *   aggression) — **no simulated battle**".
 *
 * Intake assumption A4 is explicit that the defence report is post-tick, never
 * live: the defending bot is **never flown**, so there is no battle loop, no
 * ticks of combat and nothing a demo could stall in. This module therefore
 * contains no Phaser, no run code and no collision/physics of any kind — every
 * result is arithmetic over the payload's stored numbers.
 *
 * ## The resolver ({@link resolveDefence})
 *
 * ```
 * aggressionMultiplier = 100 + aggressionPercentPerPoint × aggression   (%)
 * jitter               = ±jitterPercent                                 (%)
 * attackStrength       = round(attackingForce × multiplier × (100 + jitter) / 10000)
 * skillBonus           = Σ bonus of the defender's skills matching the attacker type
 * effectiveRating      = defenderRating + skillBonus
 * held                 = effectiveRating ≥ attackStrength
 * margin               = effectiveRating − attackStrength
 * ```
 *
 * - **Aggression is a multiplier, aggression `0` is neutral.** A hex's stored
 *   aggression scales the attacking force, so the same attacker that a bot
 *   could hold at aggression `0` takes the hex once the frontier has risen.
 *   The design's "attacking force × aggression" is this multiplier, and it is
 *   always ≥ `100` % — aggression never makes an attack weaker.
 * - **Seeded jitter is a bounded ± draw** from the shared seeded stream
 *   (`./rng`), so a replay reproduces every hold and fall bit-for-bit while a
 *   defence is not a foregone conclusion. `jitterPercent: 0` (a tuning
 *   override) makes the resolver a plain comparison, which is what the table
 *   tests pin.
 * - **A tie holds the line.** Matching the attack is a defence, so
 *   `effectiveRating === attackStrength` is a hold with `margin: 0` — the
 *   player only loses a hex the AI *beats* on the stored numbers.
 * - **Defending-bot skills are flat rating bonuses keyed by attacker type**
 *   (AH-0MVWZYJ740037EZ1). The attacker's type is the **generated boss identity
 *   of the attacking neighbour hex**, which the map's known-ahead intel already
 *   shows, so no new enemy taxonomy exists. A skill trained against that boss
 *   adds its stored `bonus` to the effective rating *before* the comparison; a
 *   non-matching skill contributes nothing, so an attack against any other boss
 *   is resolved exactly as it was before skills existed, and an **untyped**
 *   attack (an origin hex with no ring definition) resolves unmodified.
 *   Skills are stored numbers only — they never consume the seeded jitter
 *   stream, so a replay of the same payload/seed/tick reproduces every hold and
 *   fall. The resolution publishes the stored rating, the effective rating, the
 *   summed bonus and the applied skills, so the report can show both and a hold
 *   that *depended* on a skill is distinguishable from an unmodified one.
 * - **Everything is total.** Negative, fractional and non-finite inputs
 *   collapse to `0` (or are truncated), so a corrupt payload can never throw
 *   inside a resolution pass.
 *
 * ## The hangar assault ({@link resolveHangarAssault})
 *
 * The ring-end counterpart, shipped for `AH-0MVUVL2O2006W4QK`: when the
 * ring's final hex is captured, the massed counter-attack on the
 * hangar is resolved from the same stored numbers (`HangarAssaultInput`
 * mirrors `DefenceInput`): the defender side is the held-ring defender sum
 * ({@link heldRingDefenderSum}), the attacker side is the base massed force
 * derived from the ring's stored aggression ({@link massedAssaultBase}) scaled
 * by the **same** `aggressionPercentPerPoint` multiplier and bounded seeded
 * jitter — a tie
 * holds the line and the hangar falls only when the assault beats the stored
 * defence. Both ring-side numbers have a derivation here, so no caller
 * re-derives one. The capture-cycle gate (not this module) triggers the
 * assault and applies its consequence (ring won / hangar-falls reset).
 *
 * Every result carries the whole calculation ({@link DefenceResolution}), not
 * just the outcome: the defence report (B6) renders exactly these numbers, which
 * is the design's mitigation for *opaque defence*.
 *
 * ## The tick ({@link runFrontierTick})
 *
 * One tick is the transition that runs between runs:
 *
 * 1. **Aggression is redistributed inside a strength-derived budget.** The
 *    tick resolves the player's strength from the payload's own hangar
 *    ({@link resolvePlayerStrength} — no new persisted field), derives the
 *    ring's budget ({@link ringAggressionBudget}) and the aggression the
 *    current fleet is expected to clear ({@link beatableAggressionCeiling}),
 *    then moves points between hexes with {@link redistributeAggression}. A
 *    rise on one hex is paid for by a fall on another, every aggression stays
 *    a whole number in `[0, maxAggression]`, and at least one hex remains at
 *    or below the beatable ceiling. The mass is stable while the fleet is
 *    stable and grows only as the fleet grows; the tuning knobs
 *    (`gainPerStrengthPoint`, `redistributionCap`, `beatableCeilingSlack`)
 *    live in {@link DEFAULT_FRONTIER_TUNING}.
 *
 *    **Pay to grow (AH-0MXDWODBK009GAV3).** Only an *eligible* hex may be a
 *    redistribution **sink** ({@link hexAggressionEligibleToReceive}): an
 *    unheld hex, or a held hex whose defender carries a persisted upgrade
 *    ({@link defenderHasPersistedUpgrades}). An owned, un-upgraded hex may
 *    still fall (it is a source) but never rises on its own; the beatable-hex
 *    guarantee overrides that as a last resort when no eligible sink exists.
 *
 *    Immediately after that redistribution the tick enforces the
 *    **failed-attack weakening** ({@link FrontierTickOptions.failedAttackHexId}):
 *    a tick told that the sortie which just ended attacked a hex and **lost**
 *    caps that hex at {@link weakenedAggression} of its attack-time aggression,
 *    so the retry faces a weaker defender. See *A failed attack weakens the
 *    hex* below.
 * 2. **Queued attacks are resolved first** — the payload's `pendingAttacks`
 *    ("resolved next sortie") are evaluated against the redistributed
 *    aggression and consumed. A queued attack whose hex is no longer held, or
 *    that has no answerable neighbour, is dropped rather than retried, so the
 *    queue can never deadlock. The **one-attack-per-origin** rule applies here
 *    too: an attack whose only unheld neighbour was already used as the origin
 *    of an earlier attack resolved this tick is dropped for the same reason.
 * 3. **The frontier opens a new front by telegraphing it** (AH-0MXCHSUB60010V8J,
 *    producer answers 2026-12-14) — when the seeded draw passes the tuning's
 *    attack chance, a wave of attacks is **queued** into `pendingAttacks`
 *    rather than resolved in this tick, so the map's green `INCOMING` arrows
 *    show the threat before the player commits a deployment. The wave's size
 *    scales with the number of player-held hexes (`1 + floor(heldHexes /
 *    heldHexesPerExtraAttack)`), and a tick that resolved a queued wave also
 *    opens the next one.
 *
 * ## Who attacks, and where from
 *
 * An attack is always launched from an **unheld neighbouring hex of the same
 * ring** ({@link attackingNeighbour}), and the record names it. That is the
 * design's answerability rule: the player can go and defeat that neighbour to
 * stop the pressure. Consequences, all deliberate:
 *
 * - **An attacked hex defends, it does not attack** (AH-0MWH3A87Z005LLOX). A
 *   tick may be told which hex the player is currently attacking
 *   ({@link FrontierTickOptions.playerAttackingHexId} — the deployment's
 *   target). While supplied, that hex is **excluded from origin selection** on
 *   both launch paths (the queued attack and the frontier draw): a hex that is
 *   fighting the player off is too busy defending to press a neighbouring
 *   player-held hex. Only the *origin* is suppressed — if the target still has
 *   another unheld neighbour, the attack rides from it exactly as the selection
 *   order names next. A target whose **only** origin is the excluded hex draws
 *   no attack at all this tick (the same "unanswerable attacks are dropped"
 *   rule as below, and a queued entry is consumed rather than retried). The
 *   exclusion is a per-tick argument, never persisted, so it applies to that
 *   sortie's single tick and the hex otherwise behaves as today.
 *
 * - **One attack per AI hex, per wave/tick** (AH-0MXNV14NK004769S). No AI hex
 *   launches more than one attack in a single tick, on **both** launch paths:
 *   the telegraphed wave bars origins already used by the wave (a target whose
 *   only unheld neighbour is used draws no attack and the wave is simply
 *   smaller), and the queued-attack resolution bars origins already used by an
 *   attack resolved earlier in the same tick (a queued attack with no unused
 *   origin left is dropped, consistent with the "unanswerable attacks are
 *   dropped" rule). A hex may attack a different target in a **later** wave —
 *   the cap is per tick, never across the whole war — and the massed
 *   counter-attack ({@link resolveHangarAssault}) is out of scope.
 *
 * - A held hex with **no** unheld neighbour is not attacked this tick. Once
 *   every hex of the ring is held there is no neighbour left to strike from, so
 *   a secured ring draws no attacks — the ring's win state is quiet by
 *   construction, and the tick itself performs **no hangar assault pass**.
 *   The massed counter-attack is instead resolved separately by
 *   {@link resolveHangarAssault} when the ring's final hex is captured (the
 *   shipped capture-cycle gate, `AH-0MVUVL2O2006W4QK`); this module owns the
 *   arithmetic, not the trigger.
 * - The attacking force comes from the **origin's** aggression, and the
 *   **target's** aggression multiplies it, so both ends of the border matter.
 * - Ties between equally aggressive neighbours are settled by sorted id rather
 *   than by array order, so a reordered payload replays identically.
 *
 * ## The AI picks strategic targets
 *
 * Which held hex a telegraphed wave attacks is a **strategic** choice, not a
 * uniform draw (AH-0MXCHFD8W008IS7A, producer clarification 2026-12-14). The
 * shared {@link rankAttackTargets} helper orders the attackable held hexes
 * most-strategic-first, deterministically:
 *
 * 1. **Fewest player-held borders first.** A held hex's borders are its
 *    adjacent held hexes (one-step axial adjacency, the same
 *    {@link areNeighbours} geometry the rest of the ring uses). A hex the
 *    player has not surrounded (an isolated foothold) is the softest target,
 *    so a hex bordered by two other held hexes is attacked only when the softer
 *    ones are out of reach.
 * 2. **Weakest defender first.** Among equally bordered targets the defending
 *    bot's stored `defenceRating` wins ascending — the AI strikes the weakest
 *    garrison before the strongest. A missing defender counts as `0` (the
 *    weakest possible garrison).
 * 3. **Ascending hex id** settles every remaining tie — pure arithmetic over
 *    stored ids/held/coordinates/defenceRating, so no array order can change
 *    the choice and the seeded stream is left untouched by the ranking.
 *
 * The frontier wave takes the top ranked targets, subject to the
 * **one-attack-per-origin** rule (AH-0MXNV14NK004769S): an origin already used
 * by the wave is a hard exclusion, so a target whose only unheld neighbour is
 * used draws no attack and the wave is simply smaller; the `GymHexWar` harness
 * tick double calls the same helper (no gym-local copy), so the game and the
 * gym cannot drift.
 *
 * ## A failed attack weakens the hex
 *
 * Candidate D's *partial progress* promise — a bad run "still … still **lowers
 * that hex's aggression** (you killed defenders)" — is owned by the shipped
 * tick (AH-0MX2J3RET00715E5), so the game and every gym get the rule by
 * construction:
 *
 * - **Input.** {@link FrontierTickOptions.failedAttackHexId} is the hex the
 *   player's **lost** sortie attacked: one more transient per-tick argument
 *   derived from the deployment (exactly like `playerAttackingHexId`),
 *   normalised the same way — `null`, omitted and an unknown id all reproduce
 *   today's payload and record byte-for-byte. It is consumed, never persisted.
 * - **Rule.** After the conserving redistribution the hex is capped at
 *   {@link weakenedAggression} of its **attack-time** (pre-tick) aggression,
 *   `max(0, attackTimeAggression − 1)`. No `FrontierTuning` knob can make the
 *   drop zeroable, a hex already at aggression `0` (campaign level 1) stays at
 *   `0`, and the cap never **raises** a hex the redistribution already took
 *   further down — it is a cap, not an assignment.
 * - **Composition.** The cap rebalances no other hex, no RNG is drawn and no
 *   wall clock is read, so the seeded stream (and every attack around it) is
 *   unchanged. The hex's published {@link AggressionDelta} spans its whole
 *   pre-tick → post-tick movement, so a capped fall counts in `fell`. Because
 *   the cap is a local, post-redistribution subtraction, the ring's total is
 *   never **above** its strength-derived budget and sits below it for that
 *   single tick by exactly the cap's drop: one point when the clock left the
 *   hex at its attack-time aggression, and one point plus every point the
 *   redistribution had just moved onto that hex (at most
 *   `redistributionCap + 1`) when it had raised it. The next tick's
 *   redistribution restores the budget as shipped ("the defenders you killed
 *   are replaced"), so the departure never outlives the tick, and lowering a
 *   hex can only improve the beatable-hex guarantee.
 * - **The lost point is moved, not lost** (AH-0MXCHFD8W008IS7A). A failed
 *   attack is a **trade-off**: the point the loss takes off the attacked hex is
 *   moved onto the enemy hex that most directly threatens the player's
 *   holdings, selected by {@link selectReinforcedHex} — the unheld hex (never
 *   the attacked one) with the most edges bordering player-held hexes, ties by
 *   highest aggression then ascending id. The attacked hex still ends at its
 *   {@link weakenedAggression} cap only when the cap actually removed a point:
 *   a hex the redistribution had already taken to or below its cap (above the
 *   floor) loses nothing, so nothing is transferred for it and the ring total
 *   stays at the baseline. When the clock had **raised** the attacked hex the
 *   cap removes more than one point while the fixed one-point transfer returns
 *   only one, so the ring ends `removed − 1` below the budget for that tick (the
 *   accepted departure documented in `aggressionInvariants`). At the floor (`0`)
 *   nothing can be taken off the attacked hex, yet the receiver still gains one
 *   (producer answer Q3 = B), so that one tick's total rises by one. A receiver
 *   already at `maxAggression` is skipped, and when no eligible unheld hex
 *   remains the point is not transferred (today's behaviour). Pure arithmetic
 *   over stored ids/aggression/held/coordinates — no RNG draw and no wall-clock
 *   read — so the seeded stream and every replay are unchanged, and the game
 *   and the `GymHexWar` harness double call the same helper.
 * - **Record.** When the cap actually lowered the hex, the tick publishes
 *   {@link FrontierTickRecord.weakenedHex} (hex id, attack-time aggression,
 *   post-tick aggression) so the defence report and the hex map announce the
 *   game's own figures instead of re-deriving one. When the transfer fired it
 *   publishes {@link FrontierTickRecord.reinforcedHex} (receiver id, aggression
 *   before and after) for the report's `HEX REINFORCED` line.
 *
 * Only the **defeat** path qualifies: a won deployment, a notional/AI attack
 * and an abandoned run pass nothing and stay byte-identical to today.
 *
 * ## Striking first defuses a queued attack
 *
 * The pre-emptive counter-push (AH-0MWR34PFI008LYGQ, parent
 * AH-0MWL7P5T50030229) makes the design's *strike first* promise mechanical: a
 * **winning** deployment whose target is a queued attack's **natural
 * pre-redistribution origin** cancels that attack inside the tick.
 *
 * - **Input.** {@link FrontierTickOptions.deploymentWon} is `true` only for a
 *   **won** deployment, normalised with a `false` default. Like
 *   `playerAttackingHexId` it is a transient per-tick argument derived from the
 *   deployment, never persisted — no payload field is added and no schema
 *   version is bumped, so a save written before this rule loads and resolves
 *   exactly as today.
 * - **Check.** For each queued attack the tick derives the origin the attack
 *   **would** have launched from — from the **input** payload, before this
 *   tick's redistribution, and with **no** origin exclusion — so the question is
 *   literally "would this attack have originated at the hex I am attacking?".
 *   Only when `deploymentWon` is `true` and that origin equals
 *   `playerAttackingHexId` is the attack defused.
 * - **Rule.** A defused attack is cancelled outright: no
 *   {@link HexDefenceRecord}, the target's defence is **not** resolved, the
 *   queue entry is still consumed as today, and the cancellation is published
 *   on {@link FrontierTickRecord.defusals} (attacked hex, origin id, force).
 *   Defusal wins over the fair-origin fallback, so a defused attack never
 *   re-originates from another unheld neighbour and the announcement is true.
 *   A **loss** (or `deploymentWon !== true`) resolves exactly as today, the
 *   fair-origin rule intact.
 * - **Determinism.** The check is pure arithmetic over stored ids and
 *   aggression: it draws nothing from the seeded streams, so a defusal leaves
 *   the jitter and the frontier-attack draw (order and value) unchanged.
 * - **Accepted caveat** (intake Q3, producer-approved): the pre-redistribution
 *   origin can differ from the origin the resolver would use after
 *   redistribution, so a defusal may name an origin today's resolver would not
 *   have attacked from. That is deliberate — the player struck the hex that was
 *   about to hit them.
 *
 * ## Determinism (replay)
 *
 * The payload carries one stored `seed`; the clock is injected
 * ({@link FrontierClock}, seed + tick) rather than read from the wall clock, and
 * every draw is derived from `(seed, tick)` — with each attack's jitter drawn
 * from a stream mixed with its hex id, so it is independent of resolution order
 * and of how many other hexes were attacked. The same payload, seed and tick
 * therefore always produce the same record and the same next payload: a replay
 * reproduces every hold and fall.
 *
 * The transition is **pure**: the input payload is never mutated (the returned
 * payload is a detached copy), which is what lets the gym, the map and the
 * report share one implementation (AGENTS.md gym↔game parity). The defence
 * report (AH-0MVUXCBBK004EJIP) renders this record — `buildDefenceReport` in
 * `./defenceReport` copies every number straight out of it, so no scene
 * re-derives a figure. The returned payload also advances the war's own
 * `frontierTick` ({@link frontierClockFor}), so a between-sortie tick resumed
 * from the persisted payload always continues this war's clock. The
 * `GymHexWar` harness keeps its deterministic control-surface stand-in
 * (`./fakeFrontierClock`) for its `take hex → leave bot → tick` surface, but
 * renders its report view from **this** resolver's record.
 *
 * @module src/core/hangarWar/hexDefence
 */

import { normaliseSeed } from '../rng';
import { createHangarWarRng } from './rng';
import {
  areNeighbours,
  findRingDefinition,
  ringDefinitionsFor,
  ringDepth,
  ringSize,
  type AxialCoordinate,
} from './hexRing';
import { MINIMUM_PLAYER_STRENGTH, resolvePlayerStrength } from './hangarEconomy';
import { beatableAggressionCeiling } from './hexDifficulty';
import type {
  DefenceSkill,
  DefenderUpgradeSnapshot,
  HangarWarPayload,
  HexRingState,
  HexState,
  PendingAttack,
} from './types';

/** The two outcomes of an algorithmic defence. */
export type DefenceOutcome = 'held' | 'fell';

/**
 * The stored numbers a defence is decided from — nothing else is consulted.
 *
 * The shape is fixed by the work item: the resolver never sees a payload, a
 * scene or a bot, only the four numbers the design names.
 */
export interface DefenceInput {
  /**
   * The defending bot's stored rating — the hull's hangar-upgrade rating plus
   * the run's permanent-upgrade contribution at capture time
   * (AH-0MWH42DWQ004SAOJ), never a live battle.
   */
  readonly defenderRating: number;
  /** The AI's attacking force before the hex's aggression scales it. */
  readonly attackingForce: number;
  /** The attacked hex's frontier aggression (the attack multiplier). */
  readonly aggression: number;
  /** Deterministic seed for the bounded jitter draw. */
  readonly seed: number;
  /**
   * The attacker's type — the authored **boss identity of the attacking
   * neighbour hex** — or `null`/omitted when the origin has no generated boss
   * (AH-0MVWZYJ740037EZ1).
   *
   * A defence is always launched from an unheld neighbouring hex of the same
   * ring, and that hex's boss is the identity the defending bot's skills are
   * trained against. An untyped attack (a partial save, a hex with no authored
   * definition) resolves **unmodified** — documented, total behaviour.
   */
  readonly attackerType?: string | null;
  /**
   * The defending bot's stored special skills. A skill whose `bossType`
   * matches {@link attackerType} adds its flat `bonus` to the effective rating;
   * a non-matching skill contributes nothing, so a non-matching attack is
   * resolved exactly as it was before skills existed.
   */
  readonly skills?: readonly DefenceSkill[];
}

/**
 * A completed defence calculation: the outcome **and** every number behind it.
 *
 * This is the record the defence report (B6) renders, so it never has to
 * re-derive a figure the resolver already computed.
 */
export interface DefenceResolution {
  /** `held` when the defender matched or beat the attack, else `fell`. */
  readonly outcome: DefenceOutcome;
  /** The defender rating used (normalised non-negative integer). */
  readonly defenderRating: number;
  /**
   * The **effective** defender rating the comparison used
   * (`defenderRating + skillBonusTotal`).
   *
   * Published beside the stored {@link defenderRating} so the defence report can
   * show both: a hold that depended on a matching skill is distinguishable from
   * an unmodified one (AH-0MVWZYJ740037EZ1 AC2).
   */
  readonly effectiveDefenderRating: number;
  /** Summed flat bonus of every skill whose boss type matched (0 = none). */
  readonly skillBonusTotal: number;
  /** The skills actually applied (matching, usable ones only). */
  readonly appliedSkills: readonly DefenceSkill[];
  /** The attacking force used, before aggression and jitter. */
  readonly attackingForce: number;
  /** The aggression used (normalised non-negative integer). */
  readonly aggression: number;
  /** The aggression multiplier applied, in percent (`100` = neutral). */
  readonly aggressionMultiplierPercent: number;
  /** The bounded seeded jitter applied, in percent (`0` = none). */
  readonly jitterPercent: number;
  /** The force actually faced, after aggression and jitter. */
  readonly attackStrength: number;
  /**
   * `effectiveDefenderRating − attackStrength` (negative exactly when the hex
   * fell). A hold that needed a skill therefore shows a margin the stored
   * rating alone would not have reached.
   */
  readonly margin: number;
}

/** Data-driven balance knobs for the resolver and the frontier clock. */
export interface FrontierTuning {
  /** Smallest aggression rise one tick applies to every hex. */
  readonly aggressionRiseMin: number;
  /** Largest aggression rise one tick applies to every hex. */
  readonly aggressionRiseMax: number;
  /** Aggression ceiling (a hex never rises past this). */
  readonly maxAggression: number;
  /** Percent added to the attack per point of the hex's aggression. */
  readonly aggressionPercentPerPoint: number;
  /** Bounded seeded jitter applied to the attack, in percent (0 disables). */
  readonly jitterPercent: number;
  /**
   * Chance a tick opens a new front, in percent (100 = always). The shipped
   * default is raised above the original 70 % (AH-0MXCHSUB60010V8J).
   */
  readonly attackChancePercent: number;
  /** Force of an attack launched from a zero-aggression neighbour. */
  readonly baseAttackingForce: number;
  /** Force added per point of the attacking neighbour's aggression. */
  readonly forcePerOriginAggression: number;
  /**
   * Ring aggression mass added per point of player strength above the minimum
   * fleet (the strength → budget knob). `0` makes the budget depend only on a
   * ring's base mass.
   */
  readonly gainPerStrengthPoint?: number;
  /**
   * Most aggression points the clock may move between hexes in one tick when
   * the ring is at its budget (a rise on one hex forces a fall on another).
   */
  readonly redistributionCap?: number;
  /**
   * Aggression beyond the strength-derived beatable ceiling that the budget
   * reservation allows, so the mover always has room to leave one beatable hex.
   */
  readonly beatableCeilingSlack?: number;
  /**
   * Every this many player-held hexes adds one attack to a tick's telegraphed
   * frontier wave: the wave opens `1 + floor(heldHexes / heldHexesPerExtraAttack)`
   * attacks (a floor of one), capped at the number of attackable held hexes.
   * `1` makes the wave as large as the held-hex count. Defaults to `3`.
   */
  readonly heldHexesPerExtraAttack?: number;
}

/**
 * The shipped frontier tuning.
 *
 * Deliberately legible: aggression rises `1`–`2` a tick to a ceiling of `9`, an
 * attack is scaled `+15` % per point of the target's aggression and jittered
 * `±10` %, and it is launched with `2 + origin aggression` force. That is what
 * makes a zero-aggression hex holdable by the basic hull (rating `2`) and a
 * risen one need the upgraded hull — the pressure the ring is built around.
 * Every value is overridable per call (tests pin exact numbers by injecting a
 * tuning), so balancing never requires touching the resolver.
 */
export const DEFAULT_FRONTIER_TUNING: FrontierTuning = Object.freeze({
  aggressionRiseMin: 1,
  aggressionRiseMax: 2,
  maxAggression: 9,
  aggressionPercentPerPoint: 15,
  jitterPercent: 10,
  attackChancePercent: 85,
  baseAttackingForce: 2,
  forcePerOriginAggression: 1,
  gainPerStrengthPoint: 1,
  redistributionCap: 2,
  beatableCeilingSlack: 0,
  heldHexesPerExtraAttack: 3,
});

/**
 * The injectable frontier clock: the seed and the number of ticks elapsed.
 *
 * Time is **injected**, never read from `Date.now()`: a replay supplies the same
 * clock and reaches the same frontier state. The clock carries the seed it
 * derives its streams from, so a caller may inject a different seed than the
 * payload's (e.g. a tournament replay) without rewriting the payload.
 */
export interface FrontierClock {
  /** Normalised 32-bit unsigned seed the per-tick streams derive from. */
  readonly seed: number;
  /** Number of frontier ticks elapsed (0 before the first tick). */
  readonly tick: number;
}

/** One resolution of a single attacked hex, as recorded for the tick. */
export interface HexDefenceRecord extends DefenceResolution {
  /** The attacked hex. */
  readonly hexId: string;
  /** Id of the unheld neighbouring hex the attack was launched from. */
  readonly attackerOriginId: string;
  /** Axial coordinate of that neighbour (the hex the player can strike back at). */
  readonly attackerOrigin: AxialCoordinate;
  /**
   * The attacker's type as resolved for this attack: the attacking neighbour
   * hex's authored `boss`, or `null` when that origin has no authored
   * definition (an untyped attack, which resolves unmodified).
   */
  readonly attackerType: string | null;
  /**
   * The defender's stored run-upgrade snapshot at resolution time
   * (parent AH-0MWH42DWQ004SAOJ, C6 AH-0MWH730I0011PY9).
   *
   * Carried additively so the between-sortie report can publish the bot's
   * armour/firepower/systems breakdown even on a **fall**, where
   * `applyDefence` clears the defender from the post-tick payload. Absent for
   * an un-upgraded defender (the report then stays byte-identical to today).
   *
   * Only the **raw rows** ride the record — bucket arithmetic stays in the
   * one reducer (`defenderStatBuckets` / `defenderUpgradeBreakdown` in
   * `./hangarEconomy`), which the report model calls; the resolver never
   * derives a bucket or a rating here (AC5 no-divergent-copy).
   */
  readonly upgradeSnapshot?: DefenderUpgradeSnapshot;
  /**
   * Whether the attack was queued in the payload (`'pending'`) or opened by
   * this tick (`'frontier'`). Frontier draws now queue their waves, so every
   * shipped resolution travels the `'pending'` path; `'frontier'` is retained
   * for the record's existing consumers.
   */
  readonly source: 'pending' | 'frontier';
}

/**
 * A queued attack the player defused by winning at its natural origin
 * (AH-0MWR34PFI008LYGQ, parent AH-0MWL7P5T50030229).
 *
 * Striking first is mechanically real: a **winning** deployment whose target is
 * the hex a queued attack would have launched from cancels that attack inside
 * the tick. The record names the numbers the defusal used — the attacked hex,
 * the origin the attack would have ridden from and the force that never
 * launched — so the defence report announces the cancellation verbatim instead
 * of re-deriving it.
 */
export interface DefusalRecord {
  /** The hex the cancelled attack would have hit. */
  readonly hexId: string;
  /** Id of the unheld neighbouring hex the attack would have launched from. */
  readonly originId: string;
  /** The force that never launched. */
  readonly force: number;
}

/**
 * A hex the enemy reinforced with the point a failed attack took off its target
 * (AH-0MXCHFD8W008IS7A).
 *
 * The transfer makes a lost sortie a real trade-off: the aggression that leaves
 * the attacked hex is not lost to the ring but moved onto the enemy hex that
 * most directly threatens the player's holdings (see
 * {@link selectReinforcedHex}). Published so the defence report's
 * `HEX REINFORCED` line and the map copy the tick's own figures instead of
 * re-deriving the rule.
 */
export interface ReinforcedHexRecord {
  /** The unheld hex that received the point. */
  readonly hexId: string;
  /** The receiver's aggression just before the transfer. */
  readonly from: number;
  /** The receiver's aggression just after the transfer. */
  readonly to: number;
}

/** A hex the player's failed attack weakened on the tick that followed it. */
export interface WeakenedHexRecord {
  /** The hex the lost sortie attacked. */
  readonly hexId: string;
  /**
   * The hex's aggression when the attack was launched (its pre-tick stored
   * value) — the number the cap is derived from.
   */
  readonly attackTimeAggression: number;
  /** The hex's aggression after the tick (published only when the cap lowered
   * it, so always at most `attackTimeAggression − 1`).
   */
  readonly aggression: number;
}

/** The structured record of one frontier tick (what the defence report renders). */
export interface FrontierTickRecord {
  /** The clock tick index this record belongs to. */
  readonly tick: number;
  /** The player strength the tick distributed aggression within. */
  readonly playerStrength: number;
  /** The ring's aggression budget (the total it carries after the tick). */
  readonly aggressionBudget: number;
  /** The highest aggression regarded as beatable this tick. */
  readonly beatableCeiling: number;
  /** Per-hex aggression changes this tick (only the hexes that moved). */
  readonly deltas: readonly AggressionDelta[];
  /** How many hexes rose in aggression this tick. */
  readonly rose: number;
  /** How many hexes fell in aggression this tick. */
  readonly fell: number;
  /**
   * The minerals this tick banked from the hexes the player still holds —
   * `HEX_INCOME_MINERALS_PER_AGGRESSION × aggression`, summed over the ring's
   * post-tick held hexes (AH-0MWL8CDGN005878A). `0` when no hex is held.
   *
   * Published so the report/map announces the payout verbatim and no surface
   * re-derives it; the same total was already added to
   * `payload.hangar.bankedMinerals` by {@link runFrontierTick}.
   */
  readonly hexIncome: number;
  /**
   * The hex the player's **failed** sortie attacked, as weakened by this tick
   * (AH-0MX2J3RET00715E5), or absent when the tick was told nothing or the cap
   * changed no stored value.
   *
   * Published additively so the defence report's `HEX WEAKENED` line and the
   * hex map copy the tick's own figures — `attackTimeAggression` →
   * `aggression` — instead of re-deriving the rule. Absent for a won
   * deployment, a notional/AI attack, an unknown hex id and an omitted input,
   * which keeps those ticks byte-identical to today.
   */
  readonly weakenedHex?: WeakenedHexRecord;
  /**
   * The enemy hex a failed attack reinforced with the point its loss took off
   * the attacked hex (AH-0MXCHFD8W008IS7A), or absent when no transfer fired.
   *
   * Published additively (the {@link weakenedHex} precedent) so the defence
   * report's `HEX REINFORCED: <hex> AGG <from> → <to>` line and the hex map
   * copy the tick's own figures instead of re-deriving the rule. Omitted when
   * no failed attack was declared, no eligible unheld receiver could accept the
   * point, or the attacked hex is unknown — which keeps those ticks
   * byte-identical to today.
   */
  readonly reinforcedHex?: ReinforcedHexRecord;
  /**
   * Every queued attack a **winning** deployment defused at its natural origin
   * (AH-0MWR34PFI008LYGQ), in queue order; absent when nothing was defused.
   *
   * Additive and **omitted when empty** (the {@link weakenedHex} precedent), so
   * an ordinary tick's record stays deep-equal to the pre-change behaviour. A
   * defused attack produces no {@link HexDefenceRecord} — its target's defence
   * is never resolved — and the queue entry is still consumed as today.
   */
  readonly defusals?: readonly DefusalRecord[];
  /** Every defence resolved this tick, weakest margin last (empty when quiet). */
  readonly attacks: readonly HexDefenceRecord[];
}

/** The result of one frontier tick: the next payload, the next clock, the record. */
export interface FrontierTickResult {
  /** A detached payload with the tick's rise and any hold/fall applied. */
  readonly payload: HangarWarPayload;
  /** The clock advanced by exactly one tick. */
  readonly clock: FrontierClock;
  /** What happened this tick, so the report never re-derives a number. */
  readonly record: FrontierTickRecord;
}

/** Optional per-call overrides (both default to the shipped behaviour). */
export interface FrontierTickOptions {
  /** The clock to apply; defaults to `createFrontierClock(payload.seed)`.
   */
  readonly clock?: FrontierClock;
  /** Balance knobs; defaults to {@link DEFAULT_FRONTIER_TUNING}. */
  readonly tuning?: FrontierTuning;
  /**
   * Explicit player strength for a harness or test; defaults to the payload's
   * own hangar (`resolvePlayerStrength`), so no shipped call site passes it.
   */
  readonly playerStrength?: number;
  /**
   * Explicit beatable ceiling for a harness or test; defaults to the value the
   * player strength resolves (`beatableAggressionCeiling`).
   */
  readonly beatableCeiling?: number;
  /**
   * The hex the player is currently attacking (the deployment's target), or
   * `null`/omitted for today's behaviour.
   *
   * A hex that is fighting the player off is **too busy defending to attack**:
   * while supplied, this id is excluded from origin selection on both launch
   * paths, so the tick never records it as an attack origin. Only the origin is
   * suppressed — a target with another unheld neighbour is still attacked from
   * that neighbour, and a target whose only origin was excluded draws no attack
   * (a queued entry is consumed rather than retried). Never persisted: the
   * caller derives it from the deployment, so no payload field is added.
   */
  readonly playerAttackingHexId?: string | null;
  /**
   * The hex the player's **lost** sortie attacked (the deployment's target), or
   * `null`/omitted when the previous sortie was won, was notional or did not
   * happen (AH-0MX2J3RET00715E5).
   *
   * A failed attack is partial progress: after the conserving redistribution the
   * tick caps this hex at {@link weakenedAggression} of its attack-time
   * aggression (`max(0, attackTimeAggression − 1)`), so the next attempt faces
   * a weaker defender, and publishes the result on
   * {@link FrontierTickRecord.weakenedHex}. The point the loss takes off the hex
   * is then **moved** onto the enemy hex that most directly threatens the
   * player's holdings ({@link selectReinforcedHex}), published on
   * {@link FrontierTickRecord.reinforcedHex} (AH-0MXCHFD8W008IS7A) only when
   * the cap actually removed a point or the attacked hex sits at the floor `0`,
   * where no point can be taken yet the receiver still gains one (producer
   * answer Q3 = B). Normalised
   * exactly like {@link playerAttackingHexId}: a non-string, an empty string or
   * an id that the ring does not know leaves every aggression byte-identical to
   * today's behaviour. Never persisted — the caller derives it from the
   * deployment, so no payload field is added and the seeded stream draws nothing
   * extra.
   */
  readonly failedAttackHexId?: string | null;
  /**
   * `true` when the sortie that just ended **won** its deployment at
   * {@link playerAttackingHexId}, or omitted/`false` for a loss, a notional/AI
   * attack, an abandoned run or today's behaviour (AH-0MWR34PFI008LYGQ).
   *
   * A winning deployment at the natural pre-redistribution origin of a queued
   * attack **defuses** that attack: it produces no {@link HexDefenceRecord}, the
   * target's defence is not resolved on this tick, and the cancellation is
   * published on {@link FrontierTickRecord.defusals}. Defusal wins over the
   * shipped fair-origin fallback (a defused attack never re-originates from
   * another unheld neighbour), because the origin is derived from the **input**
   * payload with no exclusion — the check asks "would this attack have
   * originated at the hex I am attacking?". A loss (or any
   * `deploymentWon !== true`) resolves exactly as today, fair-origin rule
   * intact.
   *
   * **Transient, never persisted.** Like {@link playerAttackingHexId} and
   * {@link failedAttackHexId}, the caller derives it from the deployment, so no
   * payload field is added, no schema version is bumped and a save written
   * before this rule loads and resolves exactly as today. The check is pure
   * arithmetic and consumes **no** seeded draw, so a defusal leaves the attack
   * and jitter streams (and every draw after it) unchanged.
   */
  readonly deploymentWon?: boolean;
}

/** Multiplier applied to the attack per point of aggression (percent). */
const AGGRESSION_MULTIPLIER_BASE_PERCENT = 100;

/**
 * Minerals a held hex pays per tick, per point of its frontier aggression
 * (AH-0MWL8CDGN005878A, producer Q1).
 *
 * **Balance knob.** A held hex pays `HEX_INCOME_MINERALS_PER_AGGRESSION ×
 * aggression` every between-sortie tick, so the ring compounds into the
 * weapons and upgrades the player buys instead of only granting a one-off
 * capture reward. At `20`, a fully held ring 1 (`Σ aggression = 17`) pays
 * `340`/tick — far above the `WIN_BONUS_MINERALS` bonus and the measured
 * ~24-minerals-per-deployment anchor (AH-0MWCOWTOR00994NA); the producer chose
 * that rate (Q1), so any retune of this one constant is a balance change, not
 * a schema change (no migration is needed — the income is derived from the
 * already-persisted `held`/`aggression` fields).
 */
export const HEX_INCOME_MINERALS_PER_AGGRESSION = 20;

/**
 * The minimal hex shape {@link hexIncome} reads: ownership and aggression.
 *
 * A stored {@link HexState} satisfies it structurally, so a caller passes the
 * ring's hexes directly; the fields are optional so the rule is total over a
 * partial/corrupt payload.
 */
export interface HexIncomeSource {
  /** Whether the player holds the hex; anything but `true` pays nothing. */
  readonly held?: boolean;
  /** The hex's frontier aggression (normalised to a non-negative integer). */
  readonly aggression?: number;
}

/** Tick-stream mixer: a distinct stream per `(seed, tick)`. */
const TICK_SEED_MIX = 0x9e37_79b9;

/** FNV-1a offset basis, used to mix a hex id into its own stream. */
const FNV_OFFSET_BASIS = 0x811c_9dc5;

/** FNV-1a prime. */
const FNV_PRIME = 0x0100_0193;

/** `value` as a non-negative whole number; anything unusable collapses to `0`. */
function toCount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  const integer = Math.trunc(value);
  return integer < 0 ? 0 : integer;
}

/** Normalises a transient per-tick hex-id option (`null` when unusable). */
function optionHexId(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

/** Normalises a tuning so a partial/hostile override cannot invert the rules. */
function normaliseTuning(tuning: FrontierTuning): Required<FrontierTuning> {
  const riseMin = toCount(tuning.aggressionRiseMin);
  const riseMax = Math.max(riseMin, toCount(tuning.aggressionRiseMax));
  return {
    aggressionRiseMin: riseMin,
    aggressionRiseMax: riseMax,
    maxAggression: Math.max(riseMax, toCount(tuning.maxAggression)),
    aggressionPercentPerPoint: toCount(tuning.aggressionPercentPerPoint),
    jitterPercent: Math.min(100, toCount(tuning.jitterPercent)),
    attackChancePercent: Math.min(100, toCount(tuning.attackChancePercent)),
    baseAttackingForce: toCount(tuning.baseAttackingForce),
    forcePerOriginAggression: toCount(tuning.forcePerOriginAggression),
    gainPerStrengthPoint: toCount(
      tuning.gainPerStrengthPoint ?? DEFAULT_FRONTIER_TUNING.gainPerStrengthPoint,
    ),
    redistributionCap: toCount(
      tuning.redistributionCap ?? DEFAULT_FRONTIER_TUNING.redistributionCap,
    ),
    beatableCeilingSlack: toCount(
      tuning.beatableCeilingSlack ?? DEFAULT_FRONTIER_TUNING.beatableCeilingSlack,
    ),
    heldHexesPerExtraAttack: Math.max(
      1,
      toCount(
        tuning.heldHexesPerExtraAttack ??
          DEFAULT_FRONTIER_TUNING.heldHexesPerExtraAttack,
      ),
    ),
  };
}

/** The per-tick stream seed, derived without state so ticks are order-free. */
function tickSeed(seed: number, tick: number): number {
  return (seed ^ Math.imul(tick, TICK_SEED_MIX)) >>> 0;
}

/**
 * Mixes a hex id into a stream seed, so each hex's jitter is its own.
 *
 * FNV-1a over the id keeps the draw independent of the ring's array order and
 * of how many other hexes were resolved first — the property that makes a
 * replay reproduce every hold and fall.
 */
function hexSeed(seed: number, hexId: string): number {
  let hash = FNV_OFFSET_BASIS;
  for (let index = 0; index < hexId.length; index += 1) {
    hash ^= hexId.charCodeAt(index);
    hash = Math.imul(hash, FNV_PRIME) >>> 0;
  }
  return (seed ^ hash) >>> 0;
}

/** Detached copy, so a tick can never mutate the caller's payload. */
function clonePayload(payload: HangarWarPayload): HangarWarPayload {
  return JSON.parse(JSON.stringify(payload)) as HangarWarPayload;
}

/**
 * Creates the injectable frontier clock.
 *
 * @param seed — the stored (or supplied) war seed; normalised to 32 bits.
 * @param tick — ticks already elapsed (default `0`).
 * @returns the clock to pass to {@link runFrontierTick}.
 */
export function createFrontierClock(seed: number, tick = 0): FrontierClock {
  return Object.freeze({
    seed: normaliseSeed(seed),
    tick: Math.max(0, toCount(tick)),
  });
}

/**
 * Advances the frontier clock by `ticks` ticks.
 *
 * Total by design: a negative, fractional or non-finite step advances by
 * `max(0, floor(ticks))`, so a corrupt step can never rewind the frontier.
 *
 * @param clock — the clock to advance.
 * @param ticks — how many ticks to add (default `1`).
 * @returns a new clock (the input is untouched).
 */
export function advanceClock(clock: FrontierClock, ticks = 1): FrontierClock {
  const step = Number.isFinite(ticks) ? Math.max(0, Math.floor(ticks)) : 0;
  if (step === 0) return clock;
  return Object.freeze({ seed: clock.seed, tick: clock.tick + step });
}

/**
 * The clock the payload's own frontier position names.
 *
 * The payload carries `frontierTick` (advanced by {@link runFrontierTick}), so a
 * caller never has to thread a clock through scene transitions: a tick applied
 * to a freshly loaded payload always resumes the war's own clock. A save
 * written before the between-sortie tick landed has no `frontierTick` and
 * reads as tick `0`, and the clock's seed is the payload's stored war seed.
 *
 * @param payload — the war payload (read only).
 * @returns the clock the payload is currently at.
 */
export function frontierClockFor(payload: HangarWarPayload): FrontierClock {
  return createFrontierClock(payload.seed, payload.frontierTick ?? 0);
}

/**
 * The ring's base aggression mass.
 *
 * With a war seed the mass is the **generated** `baseAggression` total — the
 * seed-aware definitions source ({@link ringDefinitionsFor},
 * AH-0MWLE74ZV002QDS5 / AH-0MWLE7628003D0V5) is the single content source the
 * ring was materialised from, so the mass is the starting shape the clock
 * redistributes on top of, for any ring index.
 *
 * A stored ring carries the hexes of every ring the player rushed past (a
 * ring-4 payload stores rings 1–4), so each ring present is read from the same
 * generated source and the masses summed. Without a seed, or when the stored
 * hexes do not describe complete generated rings (a partial or synthetic
 * ring), it falls back to the ring's current total.
 *
 * @param ring — the ring to measure.
 * @param seed — the war's payload seed (optional; without it the current
 *   total is the base).
 * @returns the base (or current) aggression mass.
 */
export function authoredRingBaseMass(
  ring: HexRingState,
  seed?: number,
): number {
  if (
    typeof seed === 'number' &&
    Number.isFinite(seed) &&
    ringSize(ring.ringIndex) > 0 &&
    ring.hexes.length > 0
  ) {
    // Group the stored hexes by the ring they belong to (their geometry depth)
    // and require each one to match its generated ring exactly.
    const countsByRing = new Map<number, number>();
    for (const hex of ring.hexes) {
      const depth = ringDepth(hex.q, hex.r);
      if (depth < 1) continue;
      countsByRing.set(depth, (countsByRing.get(depth) ?? 0) + 1);
    }
    let stored = 0;
    for (const count of countsByRing.values()) stored += count;
    if (stored === ring.hexes.length) {
      let baseMass = 0;
      let matches = true;
      for (const [depth, count] of countsByRing) {
        const definitions = ringDefinitionsFor(seed, depth);
        if (definitions.length !== count) {
          matches = false;
          break;
        }
        for (const definition of definitions) {
          baseMass += toCount(definition.baseAggression);
        }
      }
      if (matches) return baseMass;
    }
  }
  return ring.hexes.reduce(
    (sum, hex) => sum + toCount(hex.aggression),
    0,
  );
}

/**
 * The whole-ring aggression budget the player's strength supports.
 *
 * `authoredBaseMass + round(gainPerStrengthPoint × (strength − minimum))`,
 * clamped to the ring's absolute capacity and to a capacity that always leaves
 * room for one beatable hex (`maxAggression × (count − 1) + ceiling`). The
 * minimum fleet therefore carries exactly the base mass, a stronger
 * fleet carries more, and a fleet that does not grow never sees the mass grow.
 *
 * Total: a corrupt strength or ceiling collapses to the base mass /
 * the maximum rather than throwing.
 *
 * @param strength — the resolved player strength.
 * @param ring — the ring being budgeted.
 * @param tuning — balance knobs (defaults to the shipped tuning).
 * @param beatableCeiling — the ceiling the budget must leave room for
 *   (defaults to `maxAggression`, i.e. no reservation).
 * @returns the ring's aggression budget.
 */
export function ringAggressionBudget(
  strength: number,
  ring: HexRingState,
  tuning: FrontierTuning = DEFAULT_FRONTIER_TUNING,
  beatableCeiling: number = tuning.maxAggression,
  seed?: number,
): number {
  const rules = normaliseTuning(tuning);
  const count = ring.hexes.length;
  const baseMass = authoredRingBaseMass(ring, seed);
  const strengthPoints =
    typeof strength === 'number' && Number.isFinite(strength)
      ? Math.max(0, Math.floor(strength) - MINIMUM_PLAYER_STRENGTH)
      : 0;
  const gain = Math.round(
    strengthPoints * (rules.gainPerStrengthPoint ?? 0),
  );
  const raw = baseMass + gain;

  const ceiling =
    typeof beatableCeiling === 'number' && Number.isFinite(beatableCeiling)
      ? Math.max(0, Math.floor(beatableCeiling))
      : rules.maxAggression;
  const effectiveCeiling = Math.min(
    rules.maxAggression,
    ceiling + (rules.beatableCeilingSlack ?? 0),
  );
  const capacityWithBeatable =
    count > 0
      ? rules.maxAggression * (count - 1) + effectiveCeiling
      : 0;
  const absoluteCap = rules.maxAggression * count;

  return Math.max(0, Math.min(absoluteCap, capacityWithBeatable, raw));
}

/**
 * Whether a defender carries any persisted upgrade — the canonical emptiness
 * check of {@link HexDefender.upgradeSnapshot} (AH-0MXDWODBK009GAV3, AC5).
 *
 * `null`, `undefined` and a snapshot whose three row lists are all empty all
 * read as "no upgrades"; a present non-empty row list in `weaponLevels`,
 * `powerUpLevels` or `consumablePools` reads as "upgraded". Total and pure
 * over absent or partial snapshots, so a save written before the snapshot
 * landed can never throw here. The same predicate gates the capture cycle's
 * storage of the snapshot (`captureCycle.ts`) and the redistribution sink
 * eligibility below, so "has upgrades" has one definition.
 *
 * @param snapshot — the defender's persisted upgrade snapshot (may be absent).
 * @returns `true` when the snapshot carries at least one non-empty row list.
 */
export function defenderHasPersistedUpgrades(
  snapshot: DefenderUpgradeSnapshot | null | undefined,
): boolean {
  if (snapshot === null || snapshot === undefined) return false;
  const nonEmpty = (rows: readonly unknown[] | undefined): boolean =>
    Array.isArray(rows) && rows.length > 0;
  return (
    nonEmpty(snapshot.weaponLevels) ||
    nonEmpty(snapshot.powerUpLevels) ||
    nonEmpty(snapshot.consumablePools)
  );
}

/**
 * Whether a hex may **receive** aggression in the conserving frontier clock —
 * the single pay-to-grow rule (AH-0MXDWODBK009GAV3), consumed by the game and
 * every gym through {@link redistributeAggression}.
 *
 * - An **unheld** hex is always eligible (AC3 — the enemy frontier's
 *   redistribution is unchanged).
 * - A **held** hex is eligible only when its defender carries a persisted
 *   upgrade ({@link defenderHasPersistedUpgrades}): an owned, un-upgraded hex
 *   never grows on its own (AC1). The player pays for growth by upgrading the
 *   defender, which writes `HexDefender.upgradeSnapshot`.
 *
 * The rule reads the already-persisted `HexState.held` / `HexDefender.upgradeSnapshot`,
 * so no new payload field and no schema bump is needed and a save written
 * before the rule reads as "un-upgraded" (AC5). Total and pure: a hex with an
 * absent held flag or defender is treated as unheld / un-upgraded respectively.
 *
 * **Richness extension point (producer Q3, 2026-12-15):** the promise is "an
 * owned hex rises only when it is upgraded, or when its region's mineral
 * richness raises it". When AH-0MXDY2SPZ000MM62 lands, a held hex whose
 * richness band shifts/ramps its aggression joins the eligible cases here —
 * no scene re-derives the rule.
 *
 * @param hex — the persisted hex state (`held` plus optional `defender`).
 * @returns `true` when the hex may be a redistribution sink this tick.
 */
export function hexAggressionEligibleToReceive(
  hex: Partial<Pick<HexState, 'held' | 'defender'>>,
): boolean {
  if (hex.held !== true) return true;
  return defenderHasPersistedUpgrades(hex.defender?.upgradeSnapshot);
}

/** One hex's aggression before a redistribution. */
export interface AggressionHex {
  /** Stable hex id. */
  readonly id: string;
  /** The hex's current aggression. */
  readonly aggression: number;
  /**
   * Whether this hex may be selected as a **sink** (receive aggression points)
   * — {@link hexAggressionEligibleToReceive}. Absence reads as `true`, so
   * hand-built inputs and fixtures keep the pre-eligibility behaviour; the
   * frontier tick always passes the real per-hex state.
   */
  readonly eligibleToReceive?: boolean;
}

/** One hex's change in a redistribution (so a report can render what moved). */
export interface AggressionDelta {
  /** The hex that changed. */
  readonly hexId: string;
  /** Aggression before the tick. */
  readonly from: number;
  /** Aggression after the tick. */
  readonly to: number;
  /** `to − from` (negative when the hex fell). */
  readonly delta: number;
}

/** The input to {@link redistributeAggression}. */
export interface RedistributeAggressionInput {
  /** The ring's hexes and their current aggressions. */
  readonly hexes: readonly AggressionHex[];
  /** The strength-derived aggression budget the ring should carry. */
  readonly budget: number;
  /** The highest aggression still regarded as beatable. */
  readonly beatableCeiling: number;
  /** Deterministic seed for the mover's ordering. */
  readonly seed: number;
  /** Frontier tick index (part of the seeded stream). */
  readonly tick: number;
  /** Balance knobs (defaults to the shipped tuning). */
  readonly tuning?: FrontierTuning;
}

/** The result of a redistribution. */
export interface RedistributedAggression {
  /** Aggression by hex id after the tick. */
  readonly aggressions: ReadonlyMap<string, number>;
  /** Every hex whose aggression changed. */
  readonly deltas: readonly AggressionDelta[];
  /** The budget actually applied (clamped so a beatable hex is always feasible). */
  readonly budget: number;
}

/**
 * Moves a ring's aggression around inside its budget — the conserving frontier
 * clock's one mechanic.
 *
 * - **At budget** points are **moved**, never created: up to the tuning's
 *   `redistributionCap` points travel from the most aggressive hex to the least
 *   aggressive, so a rise on one hex always costs another hex of the same ring.
 * - **Below budget** the shortfall is added to the least aggressive hexes that
 *   are **eligible sinks**; **above budget** the excess is removed from the most
 *   aggressive hexes (eligibility does not shield a hex from losing points).
 *   Neither ever crosses `[0, maxAggression]`.
 * - **Sink eligibility (pay to grow, AH-0MXDWODBK009GAV3).** A hex with
 *   `eligibleToReceive === false` — an owned hex whose defender carries no
 *   persisted upgrade ({@link hexAggressionEligibleToReceive}) — is never
 *   chosen as a below-budget recipient or an at-budget trade sink; it may
 *   still be a source. The below-budget top-up has **no** override: an
 *   undershooting total is acceptable, since the budget is a target not a floor.
 * - **Beatable guarantee** afterwards: while no hex is at or below the beatable
 *   ceiling, the mover keeps trading points from the lowest hex to a hex with
 *   room, so the runtime result always leaves a deployment the current fleet
 *   can clear. (The applied budget is clamped to a capacity that makes this
 *   feasible — with `n` hexes at most `maxAggression × (n − 1) + ceiling`.)
 *   **Last-resort override (producer Q4, 2026-12-15):** the guarantee wins —
 *   when no eligible hex can take the point, the trade falls back to an
 *   ineligible sink rather than leaving every hex above the ceiling.
 *
 * The input is never mutated; every choice is derived from the existing seeded
 * stream (`tickSeed` mixed with each hex id), so reordering the input yields the
 * same per-id result and a replay is identical.
 *
 * @param input — the ring, budget, ceiling and tick to redistribute.
 * @returns the next aggressions, the per-hex deltas and the applied budget.
 */
export function redistributeAggression(
  input: RedistributeAggressionInput,
): RedistributedAggression {
  const rules = normaliseTuning(input.tuning ?? DEFAULT_FRONTIER_TUNING);
  const max = rules.maxAggression;
  const cap = rules.redistributionCap ?? 0;

  const byId = new Map<string, number>();
  const eligibility = new Map<string, boolean>();
  for (const hex of input.hexes) {
    if (byId.has(hex.id)) continue;
    byId.set(hex.id, Math.min(max, Math.max(0, toCount(hex.aggression))));
    // Absent eligibility reads as `true`: hand-built inputs keep today's rule.
    eligibility.set(hex.id, hex.eligibleToReceive !== false);
  }
  const canReceive = (id: string): boolean => eligibility.get(id) !== false;
  const ids = [...byId.keys()].sort();
  const count = ids.length;
  const initial = new Map(byId);
  if (count === 0) {
    return { aggressions: new Map(), deltas: [], budget: 0 };
  }

  const ceiling =
    typeof input.beatableCeiling === 'number' &&
    Number.isFinite(input.beatableCeiling)
      ? Math.max(0, Math.trunc(input.beatableCeiling))
      : 0;
  const effectiveCeiling = Math.min(max, ceiling);

  // Order-free, seeded tie-breaking: each hex's own stream decides its place.
  const stream = tickSeed(normaliseSeed(input.seed), input.tick);
  const priority = new Map<string, number>();
  for (const id of ids) priority.set(id, hexSeed(stream, id));
  const seededCompare = (a: string, b: string): number => {
    const pa = priority.get(a) as number;
    const pb = priority.get(b) as number;
    if (pa !== pb) return pa < pb ? -1 : 1;
    return a < b ? -1 : a > b ? 1 : 0;
  };

  const values = new Map(byId);
  const sum = (): number => {
    let total = 0;
    for (const id of ids) total += values.get(id) as number;
    return total;
  };

  /** The most (dir `1`) or least (dir `-1`) aggressive candidate. */
  const extreme = (candidates: readonly string[], dir: 1 | -1): string | null => {
    let best: string | null = null;
    for (const id of candidates) {
      if (best === null) {
        best = id;
        continue;
      }
      const value = values.get(id) as number;
      const bestValue = values.get(best) as number;
      if (dir > 0 ? value > bestValue : value < bestValue) best = id;
      else if (value === bestValue && seededCompare(id, best) < 0) best = id;
    }
    return best;
  };

  const applyMove = (from: string, to: string): void => {
    values.set(from, (values.get(from) as number) - 1);
    values.set(to, (values.get(to) as number) + 1);
  };

  const hasBeatable = (): boolean => {
    for (const id of ids) {
      if ((values.get(id) as number) <= effectiveCeiling) return true;
    }
    return false;
  };

  const absoluteCap = max * count;
  // Leave room for one beatable hex so the guarantee is always satisfiable.
  const feasibleCap = max * (count - 1) + effectiveCeiling;
  const target = Math.max(
    0,
    Math.min(absoluteCap, feasibleCap, toCount(input.budget)),
  );

  let total = sum();
  if (total < target) {
    let need = target - total;
    while (need > 0) {
      // Only eligible sinks may be topped up; no override here (producer Q4:
      // the last-resort override belongs to the beatable guarantee alone).
      const recipients = ids.filter(
        (id) => (values.get(id) as number) < max && canReceive(id),
      );
      if (recipients.length === 0) break;
      const recipient = extreme(recipients, -1) as string;
      values.set(recipient, (values.get(recipient) as number) + 1);
      need -= 1;
      total += 1;
    }
  } else if (total > target) {
    let excess = total - target;
    while (excess > 0) {
      const sources = ids.filter((id) => (values.get(id) as number) > 0);
      if (sources.length === 0) break;
      const source = extreme(sources, 1) as string;
      values.set(source, (values.get(source) as number) - 1);
      excess -= 1;
      total -= 1;
    }
  } else {
    // At budget: trade points from the most aggressive hex to the least.
    for (let moved = 0; moved < cap; moved += 1) {
      const sources = ids.filter((id) => (values.get(id) as number) > 0);
      const sinks = ids.filter(
        (id) => (values.get(id) as number) < max && canReceive(id),
      );
      if (sources.length === 0 || sinks.length === 0) break;
      const source = extreme(sources, 1) as string;
      const sinkCandidates = sinks.filter((id) => id !== source);
      if (sinkCandidates.length === 0) break;
      const sink = extreme(sinkCandidates, -1) as string;
      if ((values.get(source) as number) - (values.get(sink) as number) <= 1) break;
      applyMove(source, sink);
    }
  }

  // Beatable invariant: keep trading until at least one hex qualifies.
  let guard = 0;
  while (!hasBeatable() && guard < absoluteCap + count) {
    guard += 1;
    const sources = ids.filter((id) => (values.get(id) as number) > 0);
    if (sources.length === 0) break;
    const source = extreme(sources, -1) as string;
    const sinkPool = ids.filter(
      (id) => id !== source && (values.get(id) as number) < max,
    );
    const eligibleSinks = sinkPool.filter(canReceive);
    // Last-resort override (producer Q4): the beatable guarantee wins, so an
    // ineligible sink is used only when no eligible hex can take the point.
    const sinkCandidates = eligibleSinks.length > 0 ? eligibleSinks : sinkPool;
    if (sinkCandidates.length === 0) break;
    const sink = extreme(sinkCandidates, 1) as string;
    applyMove(source, sink);
  }

  const deltas: AggressionDelta[] = [];
  const aggressions = new Map<string, number>();
  for (const id of ids) {
    const from = initial.get(id) as number;
    const to = values.get(id) as number;
    aggressions.set(id, to);
    if (from !== to) deltas.push({ hexId: id, from, to, delta: to - from });
  }

  return { aggressions, deltas, budget: target };
}

/**
 * The aggression a hex defends at on the tick after a **failed** attack on it —
 * the one shared, pure failed-attack cap rule (AH-0MX2J3RET00715E5).
 *
 * Candidate D's *partial progress* promise: losing a sortie still lowers the
 * attacked hex's aggression ("you killed defenders"), so the retry is easier.
 * The rule is exactly one point off the hex's **attack-time** aggression and
 * never below the campaign-level floor `0`:
 *
 * ```
 * weakenedAggression(a) = max(0, trunc(a) − 1)
 * ```
 *
 * Total and pure: a negative, fractional, `NaN` or infinite input collapses to
 * `0` (`weakenedAggression(0) = 0`), nothing is mutated, no RNG is drawn and no
 * clock is read. Exported as one helper so the harness tick double
 * (`./fakeFrontierClock`) applies the same rule instead of a copy, and so the
 * game and every gym weaken a hex identically by construction.
 *
 * It is the **cap** the tick applies after the conserving redistribution: the
 * tick stores `min(postRedistribution, weakenedAggression(attackTime))`, so a
 * hex the redistribution already took further down is never raised back up.
 *
 * @param attackTimeAggression — the hex's aggression when the attack launched.
 * @returns the capped aggression (`max(0, attackTimeAggression − 1)`).
 */
export function weakenedAggression(attackTimeAggression: number): number {
  return Math.max(0, toCount(attackTimeAggression) - 1);
}

/** The held hexes of `hexes` that share an edge with `hex`, excluding itself. */
function heldBorderCount(hex: HexState, hexes: readonly HexState[]): number {
  let count = 0;
  for (const other of hexes) {
    if (other.id === hex.id || other.held !== true) continue;
    if (areNeighbours(hex, other)) count += 1;
  }
  return count;
}

/**
 * The enemy hex a failed attack reinforces — the single shared selection rule
 * (AH-0MXCHFD8W008IS7A, producer answer Q1).
 *
 * A lost sortie's aggression is **moved**, not evaporated: the point that
 * leaves the attacked hex is given to the enemy hex that most directly
 * threatens the player's holdings. The producer's rule, stated once here so the
 * game, the report and the `GymHexWar` harness double cannot drift:
 *
 * 1. **Unheld only.** Reinforcing a held hex would make the mechanic
 *    unreadable, and a held hex cannot be the threatened frontier hex the rule
 *    describes. Ties in any later step never reach a held candidate.
 * 2. **Never the attacked hex.** The hex the player just lost against is the
 *    one that got weaker; it is excluded from the pool.
 * 3. **Most player-facing borders wins.** Borders are counted with the shared
 *    {@link areNeighbours} one-step axial adjacency over the same ring's held
 *    hexes, so no new geometry is introduced and the count is exactly "how many
 *    of my hexes does this enemy hex touch".
 * 4. **Ties break by highest aggression, then ascending hex id** — deterministic
 *    arithmetic over stored ids/aggression/held/coordinates. No RNG draw and no
 *    wall-clock read, so the seeded frontier stream and every replay are
 *    unchanged.
 * 5. **A receiver must be able to accept the point.** A hex already at
 *    `maxAggression` is skipped; when no eligible unheld hex remains the helper
 *    returns `null` and the caller transfers nothing (the tick keeps today's
 *    behaviour).
 *
 * Pure and total: the input is never mutated, and a corrupt/absent aggression
 * collapses to `0` (never throws).
 *
 * @param hexes — the ring's hexes (held, unheld and the attacked hex).
 * @param attackedHexId — the hex the player's lost sortie attacked.
 * @param maxAggression — the per-hex aggression ceiling (defaults to shipped).
 * @returns the hex to reinforce, or `null` when no eligible receiver exists.
 */
export function selectReinforcedHex(
  hexes: readonly HexState[],
  attackedHexId: string,
  maxAggression: number = DEFAULT_FRONTIER_TUNING.maxAggression,
): HexState | null {
  const max = toCount(maxAggression);
  let best: HexState | null = null;
  let bestBorders = -1;
  let bestAggression = -1;
  for (const candidate of hexes) {
    if (candidate.id === attackedHexId) continue;
    if (candidate.held === true) continue;
    const aggression = toCount(candidate.aggression);
    if (aggression >= max) continue;
    const borders = heldBorderCount(candidate, hexes);
    const wins =
      best === null ||
      borders > bestBorders ||
      (borders === bestBorders && aggression > bestAggression) ||
      (borders === bestBorders &&
        aggression === bestAggression &&
        candidate.id < best.id);
    if (wins) {
      best = candidate;
      bestBorders = borders;
      bestAggression = aggression;
    }
  }
  return best;
}

/**
 * The unheld neighbouring hex an attack on `hex` would be launched from.
 *
 * The frontier presses from the most aggressive unheld neighbour (the hardest
 * answer), with equally aggressive neighbours settled by id so the choice never
 * depends on array order. Neighbours are hexes of the **same payload ring**, so
 * the named origin is always a hex the player can deploy to.
 *
 * An optional exclusion names origin ids that may **not** launch the attack —
 * the hex the player is currently attacking (AH-0MWH3A87Z005LLOX). A tick that
 * is told which hex the player is attacking passes it here, so a hex that is
 * busy defending against the player cannot simultaneously press an attack on a
 * neighbouring held hex. Everything else is unchanged: the best remaining
 * unheld neighbour still wins, and `null` is reported when the attacked hex was
 * the only candidate.
 *
 * @param hex — the hex under pressure.
 * @param hexes — the ring's hexes.
 * @param excludedOriginIds — further origin ids that may not launch this attack
 *   (the player-attacking hex); `null`/omitted excludes nothing.
 * @returns the attacking neighbour, or `null` when the hex is unreachable this
 *   tick (no unheld neighbour in the ring — e.g. a fully secured ring — or every
 *   such neighbour is excluded).
 */
/**
 * A held target hex's defensive strength: its defending bot's stored
 * `defenceRating` (a missing defender counts as `0`, the weakest garrison).
 */
function attackTargetStrength(hex: HexState): number {
  return toCount(hex.defender?.defenceRating ?? 0);
}

/**
 * Rank attackable held hexes most-strategic-first — the single shared AI
 * target-selection rule (AH-0MXCHFD8W008IS7A, producer clarification
 * 2026-12-14).
 *
 * The producer's rule, stated once here so the game, the frontier tick and the
 * `GymHexWar` harness double cannot drift:
 *
 * 1. **Fewest player-held borders first** — borders are the candidate's
 *    adjacent held hexes ({@link heldBorderCount}, one-step axial adjacency),
 *    so a hex the player has not surrounded is attacked before one embedded in
 *    the player's holdings.
 * 2. **Weakest defender first** — lowest stored `defenceRating` ascending
 *    ({@link attackTargetStrength}); a missing defender counts as `0`.
 * 3. **Ascending hex id** breaks every remaining tie.
 *
 * Deterministic and order-free: the input is never mutated and the result does
 * not depend on array order. No RNG draw and no wall-clock read — the ranking
 * is pure arithmetic over stored ids/held/coordinates/defenceRating, so the
 * seeded frontier stream is untouched and every replay is exact.
 *
 * @param candidates — the attackable held hexes (the caller's eligible pool).
 * @param hexes — the ring's hexes, used to count each candidate's held borders.
 * @returns a new array, most strategic target first.
 */
export function rankAttackTargets(
  candidates: readonly HexState[],
  hexes: readonly HexState[],
): HexState[] {
  return [...candidates].sort((a, b) => {
    const borderDiff = heldBorderCount(a, hexes) - heldBorderCount(b, hexes);
    if (borderDiff !== 0) return borderDiff;
    const strengthDiff = attackTargetStrength(a) - attackTargetStrength(b);
    if (strengthDiff !== 0) return strengthDiff;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

export function attackingNeighbour(
  hex: HexState,
  hexes: readonly HexState[],
  excludedOriginIds: readonly string[] | null = null,
): HexState | null {
  let origin: HexState | null = null;
  for (const candidate of hexes) {
    if (candidate.id === hex.id || candidate.held) continue;
    if (excludedOriginIds?.includes(candidate.id)) continue;
    if (!areNeighbours(hex, candidate)) continue;
    if (
      origin === null ||
      candidate.aggression > origin.aggression ||
      (candidate.aggression === origin.aggression && candidate.id < origin.id)
    ) {
      origin = candidate;
    }
  }
  return origin;
}

/**
 * The matching skills a defence applies, and their summed flat bonus.
 *
 * A skill applies only when the attack has a type and the skill's `bossType`
 * equals it — so an untyped attack (no generated boss on the origin hex) gets no
 * bonus, and a non-matching attack is resolved exactly as before skills
 * existed. Total: a non-object entry, a blank/absent `bossType` or an unusable
 * `bonus` contributes nothing rather than throwing, and a negative bonus can
 * never weaken the defender.
 *
 * @param attackerType — the attack's type (the origin hex's generated boss).
 * @param skills — the defending bot's stored skills (may be absent).
 * @returns the applied skills (in stored order) and their summed bonus.
 */
function applicableSkills(
  attackerType: string | null | undefined,
  skills: readonly DefenceSkill[] | undefined,
): { applied: DefenceSkill[]; bonus: number } {
  const applied: DefenceSkill[] = [];
  let bonus = 0;
  if (typeof attackerType !== 'string' || attackerType === '') {
    return { applied, bonus };
  }
  if (!Array.isArray(skills)) return { applied, bonus };

  for (const skill of skills) {
    if (typeof skill !== 'object' || skill === null) continue;
    if (skill.bossType !== attackerType) continue;
    // A skill with no positive bonus applies nothing, so it is not reported as
    // having decided a hold it left untouched.
    const value = toCount(skill.bonus);
    if (value <= 0) continue;
    // A shallow copy, so a resolution is a detached snapshot of the stored
    // data: a caller that later mutates its skills array cannot rewrite a record
    // the report is rendering.
    applied.push({ ...skill, bonus: value });
    bonus += value;
  }
  return { applied, bonus };
}

/**
 * Resolves one defence from stored numbers — the algorithmic replacement for a
 * simulated battle.
 *
 * Deterministic for a given `{ defenderRating, attackingForce, aggression,
 * seed }`: the only randomness is the bounded seeded jitter, drawn from the
 * shared seeded stream. The input is never mutated and nothing outside the four
 * numbers (plus the optional attacker type and the defender's stored skills) is
 * consulted, which is what "no simulated battle" means here.
 *
 * A defending bot's **special skills** enter as stored numbers only
 * (AH-0MVWZYJ740037EZ1): a skill trained against the attacking boss identity
 * adds its flat bonus to the effective rating *before* the
 * `effectiveRating ≥ attackStrength` comparison, and the resolution publishes
 * the stored rating, the effective rating, the summed bonus and the skills
 * applied — so the report can show the numbers that actually decided the hold.
 * Skills never touch the jitter draw, so a replay is unchanged.
 *
 * @param input — the stored numbers the defence is decided from.
 * @param tuning — balance knobs (defaults to {@link DEFAULT_FRONTIER_TUNING}).
 * @returns the outcome and every number behind it.
 */
export function resolveDefence(
  input: DefenceInput,
  tuning: FrontierTuning = DEFAULT_FRONTIER_TUNING,
): DefenceResolution {
  const rules = normaliseTuning(tuning);
  const defenderRating = toCount(input.defenderRating);
  const attackingForce = toCount(input.attackingForce);
  const aggression = toCount(input.aggression);
  const { applied, bonus: skillBonusTotal } = applicableSkills(
    input.attackerType,
    input.skills,
  );
  const effectiveDefenderRating = defenderRating + skillBonusTotal;

  const aggressionMultiplierPercent =
    AGGRESSION_MULTIPLIER_BASE_PERCENT +
    rules.aggressionPercentPerPoint * aggression;

  const jitterPercent =
    rules.jitterPercent === 0
      ? 0
      : createHangarWarRng(input.seed).nextInt(2 * rules.jitterPercent + 1) -
        rules.jitterPercent;

  const attackStrength = Math.round(
    (attackingForce *
      aggressionMultiplierPercent *
      (AGGRESSION_MULTIPLIER_BASE_PERCENT + jitterPercent)) /
      (AGGRESSION_MULTIPLIER_BASE_PERCENT * AGGRESSION_MULTIPLIER_BASE_PERCENT),
  );
  const margin = effectiveDefenderRating - attackStrength;

  return {
    outcome: margin >= 0 ? 'held' : 'fell',
    defenderRating,
    effectiveDefenderRating,
    skillBonusTotal,
    appliedSkills: applied,
    attackingForce,
    aggression,
    aggressionMultiplierPercent,
    jitterPercent,
    attackStrength,
    margin,
  };
}

/** The two outcomes of an algorithmic hangar assault. */
export type AssaultOutcome = 'repelled' | 'fell';

/**
 * The stored numbers a hangar assault is decided from — nothing else is
 * consulted.
 *
 * Mirrors {@link DefenceInput}: the defender side is the **sum of the held
 * ring hexes' defender ratings**, the attacker side is the **base massed
 * force** derived from the ring's stored numbers ({@link massedAssaultBase}),
 * and the ring's frontier aggression scales it exactly as a hex's aggression
 * scales a defence attack. The resolver never sees a payload, a scene or a
 * battle — only the four numbers the design names, so the same replay rule
 * that pins a hex defence pins the assault.
 */
export interface HangarAssaultInput {
  /** Sum of the held ring hexes' defending bot ratings (stored numbers only). */
  readonly defenderSum: number;
  /** The base massed force, derived from the ring's stored numbers. */
  readonly attackerBase: number;
  /** The ring's frontier aggression (the assault multiplier's driver). */
  readonly aggression: number;
  /** Deterministic seed for the bounded jitter draw. */
  readonly seed: number;
}

/**
 * A completed hangar assault: the outcome **and** every number behind it.
 *
 * Mirrors {@link DefenceResolution} — this is the record the defence report
 * renders when the ring's final hex is captured, so it never has to re-derive
 * a figure the resolver already computed (the reporting slice reads these
 * fields as-is).
 */
export interface HangarAssaultResolution {
  /** `repelled` when the hangar matched or beat the assault, else `fell`. */
  readonly outcome: AssaultOutcome;
  /** The held-ring defender sum used (normalised non-negative integer). */
  readonly defenderSum: number;
  /** The base massed force used, before aggression and jitter. */
  readonly attackerBase: number;
  /** The ring aggression used (normalised non-negative integer). */
  readonly aggression: number;
  /** The aggression multiplier applied, in percent (`100` = neutral). */
  readonly aggressionMultiplierPercent: number;
  /** The bounded seeded jitter applied, in percent (`0` = none). */
  readonly jitterPercent: number;
  /** The force actually faced, after aggression and jitter. */
  readonly attackStrength: number;
  /** `defenderSum − attackStrength` (negative exactly when the hangar fell). */
  readonly margin: number;
}

/**
 * The base massed force the frontier presses the hangar with.
 *
 * Derived from the ring's **stored numbers only**: the sum of its hexes'
 * current frontier aggression (the producer Q2 answer A "sum of ring hex
 * aggression" option). The whole frontier is the mass that presses the
 * hangar, so a risen ring presses harder than a quiet one and no player
 * strength is consulted — the defender already brings the fleet; the assault
 * is the frontier's own stored pressure. The capture-cycle gate feeds this
 * base, the held-ring defender sum, a ring aggression figure and the war seed
 * into {@link resolveHangarAssault}.
 *
 * Total: a hex with a negative, fractional or non-finite aggression collapses
 * to `0`, so a corrupt payload can never throw inside an assault pass.
 *
 * @param ring — the fully held ring being assaulted.
 * @returns the frontier's base massed force.
 */
export function massedAssaultBase(ring: HexRingState): number {
  return ring.hexes.reduce((sum, hex) => sum + toCount(hex.aggression), 0);
}

/**
 * The defender side of a hangar assault: the held ring's stored defence.
 *
 * The other half of the assault's stored numbers — the sum of the **held**
 * hexes' defending-bot ratings, exactly as the frontier tick compares a hex's
 * own rating against an attack. Only `held` hexes contribute, so a stale
 * defender left on an unheld hex (a corrupt payload) never strengthens the
 * hangar, and nothing but the stored ratings is consulted.
 *
 * The capture-cycle gate pairs it with {@link massedAssaultBase} to build a
 * {@link HangarAssaultInput}, so neither the game nor the `GymHexWar` gym ever
 * re-derives the figure (the gym↔game parity rule).
 *
 * Total: a negative or non-finite rating contributes `0` and a fractional one
 * is truncated, as {@link toCount} leaves it — so a corrupt payload can never
 * throw inside an assault pass.
 *
 * @param ring — the ring being defended (fully held when the assault fires).
 * @returns the sum of the held hexes' stored defender ratings.
 */
export function heldRingDefenderSum(ring: HexRingState): number {
  return ring.hexes.reduce(
    (sum, hex) => (hex.held ? sum + toCount(hex.defender?.defenceRating) : sum),
    0,
  );
}

/**
 * The minerals the player's held hexes pay on one between-sortie tick
 * (AH-0MWL8CDGN005878A).
 *
 * `Σ over hexes where held: HEX_INCOME_MINERALS_PER_AGGRESSION × aggression`.
 * It is **pure arithmetic over stored numbers** (the design-of-record's
 * algorithmic-economy rule, `docs/OUTER_LOOP_CANDIDATES.md` Candidate D): it
 * consumes **no RNG** (so it never shifts the seeded frontier stream and a
 * replay stays byte-identical) and **no wall clock**, and it is total — a
 * non-held hex contributes `0`, and a corrupt, negative or fractional
 * aggression collapses to a non-negative integer via {@link toCount}.
 *
 * **Timing.** {@link runFrontierTick} calls this **after** the tick's
 * aggression redistribution and after every AI attack has resolved, so the
 * income is read from the ring's **post-tick** state: a hex lost to an attack
 * this tick pays nothing (producer Q2 = b). No new persisted field is required
 * — the rule reads the already-stored `held`/`aggression`, so a save written
 * before the income landed ticks as soon as it is loaded.
 *
 * @param hexes — the ring's hexes (normally the post-tick payload's ring).
 * @returns the banked mineral income, a non-negative whole number.
 */
export function hexIncome(hexes: readonly HexIncomeSource[]): number {
  if (!Array.isArray(hexes)) return 0;
  let total = 0;
  for (const hex of hexes) {
    if (hex === null || typeof hex !== 'object') continue;
    if (hex.held !== true) continue;
    total += HEX_INCOME_MINERALS_PER_AGGRESSION * toCount(hex.aggression);
  }
  return toCount(total);
}

/**
 * Resolves the hangar assault from stored numbers — the ring-end counterpart
 * to {@link resolveDefence}.
 *
 * The arithmetic is **exactly** the hex resolver's: the base massed force is
 * scaled by the ring's aggression (`100 + aggressionPercentPerPoint ×
 * aggression` percent), jittered by the same bounded seeded draw, and compared
 * against the held-ring defender sum. **A tie holds the line** (`margin: 0`
 * repels) and the hangar falls only when the assault *beats* the stored
 * defence. Deterministic for a given `{ defenderSum, attackerBase, aggression,
 * seed }` — the only randomness is the seeded jitter, drawn from the same
 * stream as `resolveDefence`; the input is never mutated and nothing outside
 * the four numbers is consulted ("no simulated battle" here too).
 *
 * @param input — the stored numbers the assault is decided from.
 * @param tuning — balance knobs (defaults to {@link DEFAULT_FRONTIER_TUNING}).
 * @returns the outcome and every number behind it.
 */
export function resolveHangarAssault(
  input: HangarAssaultInput,
  tuning: FrontierTuning = DEFAULT_FRONTIER_TUNING,
): HangarAssaultResolution {
  const rules = normaliseTuning(tuning);
  const defenderSum = toCount(input.defenderSum);
  const attackerBase = toCount(input.attackerBase);
  const aggression = toCount(input.aggression);

  const aggressionMultiplierPercent =
    AGGRESSION_MULTIPLIER_BASE_PERCENT +
    rules.aggressionPercentPerPoint * aggression;

  const jitterPercent =
    rules.jitterPercent === 0
      ? 0
      : createHangarWarRng(input.seed).nextInt(2 * rules.jitterPercent + 1) -
        rules.jitterPercent;

  const attackStrength = Math.round(
    (attackerBase *
      aggressionMultiplierPercent *
      (AGGRESSION_MULTIPLIER_BASE_PERCENT + jitterPercent)) /
      (AGGRESSION_MULTIPLIER_BASE_PERCENT * AGGRESSION_MULTIPLIER_BASE_PERCENT),
  );
  const margin = defenderSum - attackStrength;

  return {
    outcome: margin >= 0 ? 'repelled' : 'fell',
    defenderSum,
    attackerBase,
    aggression,
    aggressionMultiplierPercent,
    jitterPercent,
    attackStrength,
    margin,
  };
}

/**
 * Resolves one attack against a hex in `payload`, or reports it unanswerable.
 *
 * Unanswerable means the target is no longer held, or it has no unheld
 * neighbouring hex to be attacked from — both are stale, and the caller drops
 * them rather than retrying (a queue that can never resolve must not deadlock).
 *
 * @param payload — the (detached) payload being ticked.
 * @param hexId — the attacked hex.
 * @param force — the attacking force.
 * @param source — whether the attack was queued or opened this tick.
 * @param clock — the tick being applied (its seed and index derive the jitter).
 * @param tuning — normalised balance knobs.
 * @param excludedOriginIds — origin ids barred from launching this attack (the
 *   hex the player is attacking), or `null` for no exclusion.
 * @returns the record, or `null` when the attack cannot be resolved.
 */
function resolveAttack(
  payload: HangarWarPayload,
  hexId: string,
  force: number,
  source: HexDefenceRecord['source'],
  clock: FrontierClock,
  tuning: FrontierTuning,
  excludedOriginIds: readonly string[] | null = null,
): HexDefenceRecord | null {
  const hex = payload.ring.hexes.find((candidate) => candidate.id === hexId);
  if (!hex || !hex.held) return null;

  const origin = attackingNeighbour(hex, payload.ring.hexes, excludedOriginIds);
  if (origin === null) return null;

  // The attacker's type is the **generated boss identity of the origin hex** —
  // the same identity the map's known-ahead intel already shows, so no new
  // enemy taxonomy is authored (AH-0MVWZYJ740037EZ1). A hex with no authored
  // definition has no identity, and the attack resolves unmodified.
  const attackerType =
    findRingDefinition(payload.seed, payload.ring.ringIndex, origin.id)?.boss ??
    null;

  const resolution = resolveDefence(
    {
      defenderRating: hex.defender?.defenceRating ?? 0,
      attackingForce: force,
      aggression: hex.aggression,
      seed: hexSeed(tickSeed(clock.seed, clock.tick), hex.id),
      attackerType,
      skills: hex.defender?.skills ?? [],
    },
    tuning,
  );

  return {
    ...resolution,
    hexId: hex.id,
    attackerOriginId: origin.id,
    attackerOrigin: { q: origin.q, r: origin.r },
    attackerType,
    // The defender's upgrade snapshot rides the record so the defence report
    // can render the bot's breakdown for a fall (C6), when the post-tick
    // payload has already cleared the defender.
    ...(hex.defender?.upgradeSnapshot !== undefined
      ? { upgradeSnapshot: hex.defender.upgradeSnapshot }
      : {}),
    source,
  };
}

/**
 * Applies a resolved defence to the detached payload: a fallen hex loses its
 * hold and its defending bot, and nothing else.
 *
 * The hex's boss/grant progress and its aggression are kept — losing a hex never
 * rewinds the hangar (the design's "the hangar never regresses").
 *
 * @param payload — the detached payload being ticked (mutated in place).
 * @param record — the resolved defence.
 */
function applyDefence(
  payload: HangarWarPayload,
  record: HexDefenceRecord,
): void {
  if (record.outcome !== 'fell') return;
  const hex = payload.ring.hexes.find(
    (candidate) => candidate.id === record.hexId,
  );
  if (!hex) return;
  hex.held = false;
  hex.defender = null;
}

/**
 * Merges one hex's full pre-tick → post-tick movement into the tick's deltas.
 *
 * Replaces any mover entry for the same hex, omits a zero-length move (so a
 * `0 → 0` floor never publishes a phantom fall) and re-sorts by hex id, so a
 * record carrying a capped or reinforced hex is as deterministic as one without.
 * Used for the failed-attack cap (the attacked hex) and the transfer (the
 * reinforced hex), so both movements are truthful in `deltas`.
 *
 * @param deltas — the mover's deltas (never mutated).
 * @param hexId — the hex whose movement is being merged.
 * @param from — the hex's pre-tick aggression.
 * @param to — the hex's post-tick aggression.
 * @returns the merged, id-sorted deltas.
 */
function withAggressionDelta(
  deltas: readonly AggressionDelta[],
  hexId: string,
  from: number,
  to: number,
): AggressionDelta[] {
  const merged = deltas.filter((delta) => delta.hexId !== hexId);
  if (from !== to) merged.push({ hexId, from, to, delta: to - from });
  merged.sort((a, b) => (a.hexId < b.hexId ? -1 : a.hexId > b.hexId ? 1 : 0));
  return merged;
}

/**
 * Runs one frontier tick: raise border aggression, resolve the AI's attack, and
 * report every number behind the result.
 *
 * The input payload is never mutated; the returned payload is detached. The
 * transition is deterministic from the payload's stored seed and the injected
 * clock (see the module docs), so a replay reproduces every hold and fall.
 *
 * A secured ring (every hex held) has no unheld neighbour to launch from, so a
 * tick on it raises aggression and reports **no attacks** — there is no hangar
 * defence pass (producer decision 2026-10-30, Q2 = a).
 *
 * **Owned hexes provide minerals** (AH-0MWL8CDGN005878A). At the end of the tick
 * — after redistribution and after every attack resolves — the ring's still-held
 * hexes pay `hexIncome(next.ring.hexes)` into the persistent balance
 * (`next.hangar.bankedMinerals`), and that amount is published on the record as
 * {@link FrontierTickRecord.hexIncome}. The payout is pure arithmetic over
 * stored numbers (no RNG draw, no wall clock), so the whole transition remains
 * deterministic and a replay reproduces it exactly.
 *
 * **A failed attack weakens the attacked hex** (AH-0MX2J3RET00715E5). A tick
 * told which hex the just-lost sortie attacked caps that hex at
 * {@link weakenedAggression} of its attack-time aggression, after the
 * conserving redistribution and before any attack resolves. The input is
 * transient like `playerAttackingHexId`: `null`, omitted and an unknown id all
 * leave the payload and record byte-identical to today.
 *
 * **The lost point is moved, not lost** (AH-0MXCHFD8W008IS7A). After the cap the
 * tick moves the lost point onto the enemy hex that most directly threatens the
 * player's holdings — {@link selectReinforcedHex}: the unheld hex (never the
 * attacked one) bordering the most player-held hexes, ties by highest
 * aggression then ascending id — and publishes it on
 * {@link FrontierTickRecord.reinforcedHex}. The transfer fires only when the cap
 * actually removed a point (so the cap's point is the transferred point and a
 * one-point failure above the floor conserves the ring's total) or when the
 * attacked hex sits at the floor (`0`), where nothing can be taken yet the
 * receiver still gains one (producer answer Q3 = B), so that one tick's total
 * rises by one. A hex the redistribution had already taken to or below its cap
 * above the floor loses nothing and transfers nothing (the ring total stays at
 * the baseline), while a hex the clock had **raised** is capped by more than one
 * point and the fixed one-point transfer returns only one, so the ring ends
 * `removed − 1` below the budget for that tick. A maxed receiver is skipped and,
 * when no eligible receiver remains, nothing is transferred. Pure arithmetic —
 * no RNG draw, no wall clock — so the seeded stream and every replay are
 * unchanged; the next tick's redistribution restores the strength-derived
 * budget.
 *
 * **The frontier telegraphs its attacks** (AH-0MXCHSUB60010V8J). A passing
 * frontier draw no longer resolves its attack in the same tick: it queues the
 * wave into `pendingAttacks`, so the attack lands on the next tick's `pending`
 * path and the map's green `INCOMING` arrow + tooltip (and the pre-emptive
 * counter-push) publish the threat before the player commits a deployment. The
 * wave's size scales with the player's holdings (`1 + floor(heldHexes /
 * heldHexesPerExtraAttack)`, default 3), and the shipped attack chance is
 * raised above 70 % (default 85).
 *
 * @param payload — the ring state to advance.
 * @param options — the injected clock and optional balance overrides.
 * @returns the next payload, the next clock and the tick's record.
 */
export function runFrontierTick(
  payload: HangarWarPayload,
  options: FrontierTickOptions = {},
): FrontierTickResult {
  const tuning = normaliseTuning(options.tuning ?? DEFAULT_FRONTIER_TUNING);
  const clock = options.clock ?? createFrontierClock(payload.seed);
  const next = clonePayload(payload);
  const tickRng = createHangarWarRng(tickSeed(clock.seed, clock.tick));

  // An attacked hex defends, it does not attack (AH-0MWH3A87Z005LLOX): the hex
  // the player is currently attacking is barred from being an attack origin on
  // every path below. Derived purely from the argument, so the tick stays pure
  // and replayable, and `null` reproduces today's behaviour exactly.
  const playerAttackingHexId = optionHexId(options.playerAttackingHexId);
  const excludedOriginIds =
    playerAttackingHexId === null ? null : [playerAttackingHexId];
  const failedAttackHexId = optionHexId(options.failedAttackHexId);
  const deploymentWon = options.deploymentWon === true;

  // The frontier is sized from the fleet that will actually deploy: strength
  // comes from the already-persisted hangar, so no call site threads a new
  // parameter and no new payload field is needed.
  const playerStrength =
    options.playerStrength ?? resolvePlayerStrength(next.hangar);
  const beatableCeiling =
    options.beatableCeiling ??
    beatableAggressionCeiling(playerStrength, tuning.maxAggression);
  const aggressionBudget = ringAggressionBudget(
    playerStrength,
    next.ring,
    tuning,
    beatableCeiling,
    next.seed,
  );

  // Redistribute inside the budget rather than raising every hex toward the
  // ceiling: a rise on one hex is paid for by a fall on another, and at least
  // one hex always remains at or below the beatable ceiling.
  const redistribution = redistributeAggression({
    hexes: next.ring.hexes.map((hex) => ({
      id: hex.id,
      aggression: hex.aggression,
      // Pay to grow (AH-0MXDWODBK009GAV3): an owned, un-upgraded hex is never a
      // sink; the single rule lives in `hexAggressionEligibleToReceive`.
      eligibleToReceive: hexAggressionEligibleToReceive(hex),
    })),
    budget: aggressionBudget,
    beatableCeiling,
    seed: clock.seed,
    tick: clock.tick,
    tuning,
  });
  for (const hex of next.ring.hexes) {
    hex.aggression = redistribution.aggressions.get(hex.id) ?? toCount(hex.aggression);
  }

  // A failed attack weakens the hex it attacked (AH-0MX2J3RET00715E5). The
  // transient input names the lost sortie's target; the tick caps that hex at
  // `max(0, attack-time aggression − 1)` **after** the conserving redistribution
  // and before attacks resolve/income banks. It is a cap, never an assignment:
  // a hex the clock already took further down is left there and nothing is
  // drawn from the seeded streams. Omitted/null/unknown ids leave the deltas and
  // aggressions byte-identical to today's behaviour. The point the cap takes off
  // the attacked hex is then **moved** onto the enemy hex that most threatens
  // the player's holdings (AH-0MXCHFD8W008IS7A, `selectReinforcedHex`), so above
  // the floor the ring total is conserved and at the floor it rises by one
  // (producer Q3 = B); the next tick's redistribution restores the budget.
  let deltas: readonly AggressionDelta[] = redistribution.deltas;
  let weakenedHex: WeakenedHexRecord | undefined;
  let reinforcedHex: ReinforcedHexRecord | undefined;
  if (failedAttackHexId !== null) {
    const attacked = next.ring.hexes.find((hex) => hex.id === failedAttackHexId);
    const stored = payload.ring.hexes.find(
      (hex) => hex.id === failedAttackHexId,
    );
    if (attacked !== undefined && stored !== undefined) {
      // Assumption A2: only the tick writes aggression, so the stored value at
      // tick time is the aggression the hex defended at when the attack
      // launched — read straight from the (unmutated) input payload.
      const attackTimeAggression = Math.min(
        tuning.maxAggression,
        toCount(stored.aggression),
      );
      const capped = weakenedAggression(attackTimeAggression);
      // The failure removed a point only when the cap actually pulls the hex
      // below where the redistribution left it. A hex the clock had already
      // taken to or below its cap (above the floor) loses nothing, so the
      // transfer below must not fire for it (AH-0MXCK2QGQ003P2E1, parent AC2).
      const capRemoved = attacked.aggression > capped;
      if (capRemoved) {
        attacked.aggression = capped;
        deltas = withAggressionDelta(
          deltas,
          attacked.id,
          attackTimeAggression,
          capped,
        );
        // A hex at the campaign-level floor (`0`) cannot be weakened: it stays
        // at 0 and publishes nothing, so no `0 → 0` line is ever drawn.
        if (capped < attackTimeAggression) {
          weakenedHex = {
            hexId: attacked.id,
            attackTimeAggression,
            aggression: capped,
          };
        }
      }

      // A failed attack is a **trade-off**, not a one-way weakening
      // (AH-0MXCHFD8W008IS7A, producer Q1/Q2/Q3). The point the loss takes off
      // the attacked hex is moved onto the enemy hex that most directly
      // threatens the player's holdings, selected by the shared
      // {@link selectReinforcedHex} helper (the same helper the harness double
      // calls, so the game and the gym cannot drift). The attacked hex ends at
      // its cap as shipped. The transfer fires only when the cap actually
      // removed a point — so a one-point failure above the floor conserves the
      // ring's total — or when the attacked hex sits at the campaign floor
      // (`0`), where nothing can be taken yet the receiver still gains one
      // (Q3 = B), so the ring total rises by one for that tick. A hex the clock
      // had raised is capped by more than one point and the fixed one-point
      // transfer returns only one, so the ring ends `removed − 1` below the
      // budget for that tick (the accepted departure documented in
      // `aggressionInvariants`); a hex the clock had already taken to or below
      // its cap above the floor has no source point, so nothing is transferred.
      // Pure arithmetic — no RNG draw and no wall-clock read — so the seeded
      // stream is unchanged.
      if (capRemoved || capped === 0) {
        const receiver = selectReinforcedHex(
          next.ring.hexes,
          attacked.id,
          tuning.maxAggression,
        );
        if (receiver !== null) {
          const before = toCount(receiver.aggression);
          const after = Math.min(tuning.maxAggression, before + 1);
          receiver.aggression = after;
          // The receiver's pre-tick figure comes from the unmutated input payload,
          // so its delta spans the whole tick (redistribution + transfer) and the
          // two movements stay truthful in `deltas`.
          const storedReceiver = payload.ring.hexes.find(
            (hex) => hex.id === receiver.id,
          );
          const receiverPreTick = Math.min(
            tuning.maxAggression,
            toCount(storedReceiver?.aggression),
          );
          deltas = withAggressionDelta(
            deltas,
            receiver.id,
            receiverPreTick,
            after,
          );
          reinforcedHex = { hexId: receiver.id, from: before, to: after };
        }
      }
    }
  }
  const rose = deltas.filter((delta) => delta.delta > 0).length;
  const fell = deltas.filter((delta) => delta.delta < 0).length;

  const attacks: HexDefenceRecord[] = [];
  const defusals: DefusalRecord[] = [];
  const pending: readonly PendingAttack[] = next.pendingAttacks ?? [];
  // One attack per AI hex (AH-0MXNV14NK004769S): origins an earlier attack of
  // this tick already resolved from are barred from the later ones, so no two
  // attacks land from the same hex in one tick. A queued attack with no unused
  // origin left is dropped — the same "unanswerable attacks are dropped" rule
  // as a stale entry — and the queue is consumed either way.
  const resolvedOriginIds: string[] = [...(excludedOriginIds ?? [])];
  for (const attack of pending) {
    // Pre-emptive counter-push (AH-0MWR34PFI008LYGQ, parent AH-0MWL7P5T50030229):
    // a **winning** deployment at a queued attack's natural origin defuses it
    // outright. The origin is derived from the **input** payload (before this
    // tick's redistribution) with **no** origin exclusion, so the check asks the
    // literal question the design promises — "would this attack have launched
    // from the hex I just won at?". Defusal wins over the fair-origin fallback:
    // the attack is cancelled, never re-originated from another unheld
    // neighbour, so the report's announcement is true.
    //
    // Accepted caveat (intake Q3, producer-approved): the pre-redistribution
    // origin can differ from the origin the resolver would have used after
    // redistribution, so a defusal may name an origin today's resolver would not
    // have attacked from. That is deliberate — the player struck the hex that
    // was about to hit them. The check is pure arithmetic over stored ids and
    // aggression: it draws nothing from the seeded streams, so the 70 % frontier
    // draw after it is unchanged.
    const inputTarget =
      deploymentWon && playerAttackingHexId !== null
        ? payload.ring.hexes.find((hex) => hex.id === attack.hexId)
        : undefined;
    const naturalOrigin =
      inputTarget?.held === true
        ? attackingNeighbour(inputTarget, payload.ring.hexes)
        : null;
    if (
      naturalOrigin !== null &&
      naturalOrigin.id === playerAttackingHexId
    ) {
      defusals.push({
        hexId: attack.hexId,
        originId: naturalOrigin.id,
        force: attack.force,
      });
      continue;
    }

    const record = resolveAttack(
      next,
      attack.hexId,
      attack.force,
      'pending',
      clock,
      tuning,
      resolvedOriginIds,
    );
    if (record === null) continue;
    resolvedOriginIds.push(record.attackerOriginId);
    attacks.push(record);
    applyDefence(next, record);
  }
  // Consume every queued attack, including the stale ones that could not be
  // resolved: a queue entry is due once, and a stale one must not persist.
  next.pendingAttacks = [];

  // Telegraphing (AH-0MXCHSUB60010V8J, producer answers 2026-12-14): a passing
  // frontier draw **queues** its attacks into `pendingAttacks` instead of
  // resolving them in the same tick. They land on the next tick's `pending`
  // path, so the map's green `INCOMING` arrow and its hover tooltip show the
  // threat — and its origin — before the player spends a deployment, and the
  // pre-emptive counter-push (a win at the natural origin) can defuse it. No
  // longer gated on "nothing was queued": every passing tick opens a new wave,
  // so a tick that resolves the previous wave (red `PAST` arrows) also
  // telegraphs the next one (green `INCOMING` arrows). The wave's size scales
  // with the player's holdings (`1 + floor(heldHexes /
  // heldHexesPerExtraAttack)`), so a larger ring is pressed from more sides.
  // Targets are distinct held hexes picked without replacement from the
  // strategically ranked attackable list (`rankAttackTargets`: fewest
  // player-held borders, then weakest defender, then ascending id). **One
  // attack per AI hex** (AH-0MXNV14NK004769S): origins already used by the
  // wave are a hard exclusion, so a target whose only unheld neighbour is
  // already used draws no attack and the wave is simply smaller — a single AI
  // hex never threatens several held hexes in one wave. The target choice draws
  // no RNG — only the wave's attack-chance roll above does — so the rank is
  // deterministic and every replay is exact.
  // The queued force is frozen from the origin's aggression at queue time —
  // the same figure the pending intel and the green tooltip publish.
  if (tickRng.nextInt(100) < tuning.attackChancePercent) {
    const heldCount = next.ring.hexes.filter((hex) => hex.held).length;
    const attackCount =
      1 + Math.floor(heldCount / tuning.heldHexesPerExtraAttack);
    const attackable = rankAttackTargets(
      next.ring.hexes.filter(
        (hex) =>
          hex.held &&
          attackingNeighbour(hex, next.ring.hexes, excludedOriginIds) !== null,
      ),
      next.ring.hexes,
    );

    const queued: PendingAttack[] = [];
    const usedOriginIds: string[] = [...(excludedOriginIds ?? [])];
    let remaining = [...attackable];
    for (
      let index = 0;
      index < attackCount && remaining.length > 0;
      index += 1
    ) {
      const target = remaining[0];
      if (target === undefined) break;
      remaining = remaining.filter((hex) => hex.id !== target.id);
      // One attack per AI hex (AH-0MXNV14NK004769S): `usedOriginIds` already
      // carries `excludedOriginIds`, and origins this wave has taken are a
      // **hard** exclusion — no fallback reuse. A target whose only unheld
      // neighbour is used draws no attack this wave; the wave is simply smaller.
      const origin = attackingNeighbour(target, next.ring.hexes, usedOriginIds);
      if (origin === null) continue;
      queued.push({
        hexId: target.id,
        force:
          tuning.baseAttackingForce +
          toCount(origin.aggression) * tuning.forcePerOriginAggression,
      });
      usedOriginIds.push(origin.id);
    }
    next.pendingAttacks = queued;
  }

  // The tick advances the payload's own frontier clock position, so the next
  // between-sortie tick resumes this war's clock without a caller threading one
  // through the scenes (AH-0MVUXCBBK004EJIP). `frontierClockFor(next)` therefore
  // returns exactly the returned `clock`.
  next.frontierTick = clock.tick + 1;

  // Owned hexes provide minerals (AH-0MWL8CDGN005878A): bank one tick's income
  // from the ring **after** redistribution and attacks, so a hex lost this tick
  // pays nothing (producer Q2 = b). Pure arithmetic, no RNG draw — the seeded
  // aggression/attack streams are untouched. The balance is clamped to a
  // non-negative integer on write, and the same amount is published on the
  // record so the report/map announces exactly what was banked.
  const income = hexIncome(next.ring.hexes);
  next.hangar.bankedMinerals = toCount(next.hangar.bankedMinerals) + income;

  return {
    payload: next,
    clock: advanceClock(clock, 1),
    record: {
      tick: clock.tick,
      playerStrength,
      aggressionBudget,
      beatableCeiling,
      deltas,
      rose,
      fell,
      hexIncome: income,
      ...(weakenedHex === undefined ? {} : { weakenedHex }),
      ...(reinforcedHex === undefined ? {} : { reinforcedHex }),
      ...(defusals.length === 0 ? {} : { defusals }),
      attacks,
    },
  };
}
