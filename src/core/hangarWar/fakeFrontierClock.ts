/**
 * Deterministic fake frontier clock — the verification harness double for the
 * Candidate D frontier aggression clock (AH-0MVUXC94N008MV63, part of **Build
 * Candidate D — Hangar War**).
 *
 * Design of record: `docs/OUTER_LOOP_CANDIDATES.md` Candidate D — *New systems
 * required* ("**Frontier aggression clock** — each between-run tick raises
 * border aggression and lets the AI attack a held hex, retaking it unless the
 * player defeats the attacking neighbour first") and *Gym testability and the
 * bot* ("the frontier clock ... [is a] pure function[] and ship[s] in a
 * dedicated ... `GymHexWar` scene, so `take hex → leave bot → AI attacks → hex
 * holds or falls` is exercised end to end without a browser boot").
 *
 * ## This is a harness double, not the shipped clock
 *
 * The **shipped** frontier clock and defence resolver — `resolveDefence` and
 * `runFrontierTick` from `src/core/hangarWar/hexDefence.ts` — are item B3
 * (AH-0MVUXCA0J0011W88). They are table-driven, carry the full aggression
 * scaling and seeded jitter, and return the structured per-tick record the
 * defence report renders. This module deliberately does **not** implement that
 * contract: it gives the verification harness a deterministic tick source and a
 * deterministic stand-in transition, so `GymHexWar` can exercise its control
 * surface before the shipped resolver exists. B3 replaces `applyFakeFrontierTick`
 * at that seam; the gym's rendered record comes from the shipped clock.
 *
 * ## The "attacked hex defends" rule (AH-0MWH3A87Z005LLOX)
 *
 * The shipped tick can be told which hex the player is currently attacking and
 * bars it from being an attack origin. This double mirrors that exclusion so
 * the gym's `tick()` control surface stays consistent with the game rule: when a
 * `playerAttackingHexId` is supplied, a held target is only attacked if it has
 * an unheld neighbour that is **not** that hex. The candidate origin is found
 * with the **shipped** `attackingNeighbour` helper (never a copy of the rule) so
 * the exclusion is the shipped one. With no exclusion supplied the double keeps
 * today's behaviour byte-for-byte (the one-hex fixture therefore still ticks).
 *
 * ## The failed-attack weakening (AH-0MX2J41Z6007R2HR)
 *
 * The shipped tick also caps the hex a **lost** sortie attacked at
 * `max(0, attack-time aggression − 1)` so the retry faces a weaker defender.
 * This double applies the **same** cap through the shipped
 * `weakenedAggression` helper (never a gym-local copy): when a
 * `failedAttackHexId` is supplied, the declared hex is capped after the tick's
 * aggression rise, and the applied result publishes the `weakenedHex` record
 * (or nothing when the cap changed no stored value). `null`/omitted/unknown ids
 * keep today's payload and event byte-for-byte.
 *
 * ## The strategic reinforcement (AH-0MXCHFD8W008IS7A)
 *
 * The point a failed attack takes off the attacked hex is **moved** onto the
 * enemy hex that most directly threatens the player's holdings. This double
 * selects the receiver with the **shipped** `selectReinforcedHex` helper (never
 * a gym-local copy) and publishes the applied result on `reinforcedHex` (or
 * nothing when no eligible unheld receiver exists). The harness tick's rise is
 * its own stand-in, but the selection rule, the tie-breaks, the excluded
 * attacked hex and the `maxAggression` ceiling are the game's — and an injected
 * `tuning` is threaded to the same helper and cap the shipped tick uses, so a
 * gym and the game running one tuning reinforce identically.
 *
 * ## Strategic target selection (AH-0MXCHFD8W008IS7A)
 *
 * The shipped tick picks which held hex a telegraphed wave attacks with the
 * **shipped** `rankAttackTargets` helper (fewest player-held borders first,
 * then weakest defender, then ascending hex id — pure arithmetic, no RNG
 * draw). This double selects its own single attack target with that same
 * helper over its candidate list (never a gym-local copy of the rule), so the
 * gym and the game can never disagree on which hex is the strategic target.
 *
 * ## What is deterministic
 *
 * - **The clock** is `{ seed, tick }`; `advanceTicks(clock, n)` only increments
 *   `tick`, so the same seed always reaches the same tick after the same number
 *   of advances.
 * - **A tick's event** is a pure function of `(seed, tick, ring hexes)` — the
 *   per-tick stream is derived from the tick index, so reading tick 4 yields the
 *   same event whether the clock got there in one advance or four. Two harnesses
 *   with the same seed therefore produce byte-identical tick sequences.
 *
 * @module src/core/hangarWar/fakeFrontierClock
 */

import { normaliseSeed } from '../rng';
import { createHangarWarRng } from './rng';
import {
  DEFAULT_FRONTIER_TUNING,
  attackingNeighbour,
  selectReinforcedHex,
  rankAttackTargets,
  weakenedAggression,
  type FrontierTuning,
  type ReinforcedHexRecord,
  type WeakenedHexRecord,
} from './hexDefence';
import type { HangarWarPayload, HexState } from './types';

/** An immutable tick counter over the harness's deterministic stream. */
export interface FakeFrontierClock {
  /** Normalised 32-bit unsigned seed the per-tick streams derive from. */
  readonly seed: number;
  /** Number of frontier ticks elapsed (0 before the first tick). */
  readonly tick: number;
}

/** Deterministic tick-stream mixer; a distinct stream per `(seed, tick)`. */
const TICK_SEED_MIX = 0x9e37_79b9;

/** Derives the per-tick stream seed without state, so ticks are order-free. */
function tickSeed(seed: number, tick: number): number {
  return (seed ^ Math.imul(tick, TICK_SEED_MIX)) >>> 0;
}

/** Chance the AI pressures a held hex on a given tick (harness tuning only). */
const FAKE_ATTACK_CHANCE = 0.8;

/**
 * Creates the harness frontier clock at tick 0 (before any tick has elapsed).
 *
 * @param seed — any finite number; normalised to the shared 32-bit space.
 */
export function createFakeFrontierClock(seed: number): FakeFrontierClock {
  return Object.freeze({ seed: normaliseSeed(seed), tick: 0 });
}

/**
 * Advances `clock` by `ticks` frontier ticks.
 *
 * Total by design: a negative, fractional or non-finite step advances by
 * `max(0, floor(ticks))` (0 for non-finite), so a corrupt step can never rewind
 * the frontier or throw inside the harness.
 */
export function advanceTicks(
  clock: FakeFrontierClock,
  ticks: number,
): FakeFrontierClock {
  const step = Number.isFinite(ticks) ? Math.max(0, Math.floor(ticks)) : 0;
  if (step === 0) return clock;
  return Object.freeze({ seed: clock.seed, tick: clock.tick + step });
}

/** The AI's proposed attack on a held hex for one tick. */
export interface FrontierAttackProposal {
  /** The held hex the AI pressures. */
  readonly hexId: string;
  /** Attack force, compared against the defender rating by the harness rule. */
  readonly force: number;
}

/** One deterministic frontier tick's event. */
export interface FrontierTickEvent {
  /** The tick index this event belongs to. */
  readonly tick: number;
  /** Aggression rise applied to every ring hex this tick (`0`–`3`). */
  readonly aggressionRise: number;
  /** The AI's attack on a held hex, or `null` when it attacks nothing. */
  readonly attack: FrontierAttackProposal | null;
}

/** Optional per-tick inputs (both default to the harness's own behaviour). */
export interface FakeFrontierTickOptions {
  /**
   * The hex the player is currently attacking, or `null`/omitted.
   *
   * While supplied, that hex is barred as an attack origin — the ring's answer
   * to "an attacked hex defends, it does not attack" (AH-0MWH3A87Z005LLOX),
   * mirrored from the shipped tick. The exclusion is derived with the shipped
   * `attackingNeighbour` helper, so the gym owns no copy of the rule.
   */
  readonly playerAttackingHexId?: string | null;
  /**
   * The hex the player's **lost** sortie attacked, or `null`/omitted
   * (AH-0MX2J41Z6007R2HR).
   *
   * A failed attack is partial progress: after the tick's aggression rise this
   * hex is capped at the **shipped** {@link weakenedAggression} of its
   * attack-time aggression, so the retry faces a weaker defender — the same
   * rule the shipped `runFrontierTick` applies. The cap is the shipped helper,
   * never a gym-local copy; `null` reproduces the previous behaviour
   * byte-for-byte.
   */
  readonly failedAttackHexId?: string | null;
  /**
   * Balance knobs for the failed-attack rules, or the shipped tuning.
   *
   * The same `tuning.maxAggression` the shipped `runFrontierTick` passes to
   * `selectReinforcedHex` and uses to cap the receiver, so a gym and the game
   * running the same tuning reinforce the same hex by the same amount. Omitted
   * reproduces the shipped defaults exactly.
   */
  readonly tuning?: FrontierTuning;
}

/**
 * The deterministic event for `clock.tick` against `hexes`.
 *
 * Pure and total: aggression rises by `0`–`3`, and when at least one hex is
 * held the AI may (deterministically) pressure one of them. It never attacks an
 * unheld hex, so a retaken hex stops drawing attacks until the player takes it
 * back. When a {@link FakeFrontierTickOptions.playerAttackingHexId} is supplied,
 * a held hex whose only unheld neighbour is that hex is not attacked (see the
 * module docs).
 */
export function frontierTickEvent(
  clock: FakeFrontierClock,
  hexes: readonly HexState[],
  options: FakeFrontierTickOptions = {},
): FrontierTickEvent {
  const rng = createHangarWarRng(tickSeed(clock.seed, clock.tick));
  const aggressionRise = rng.nextInt(4);

  const playerAttackingHexId =
    typeof options.playerAttackingHexId === 'string' &&
    options.playerAttackingHexId !== ''
      ? options.playerAttackingHexId
      : null;
  const excludedOriginIds =
    playerAttackingHexId === null ? null : [playerAttackingHexId];

  const held = hexes.filter((hex) => hex.held);
  // With no exclusion this is exactly today's candidate list, so the default
  // path (and seed stream) is unchanged. With an exclusion a held hex is only
  // attackable while a non-excluded origin remains — the shipped rule.
  const candidates =
    excludedOriginIds === null
      ? held
      : held.filter(
          (hex) =>
            attackingNeighbour(hex, hexes, excludedOriginIds) !== null,
        );
  let attack: FrontierAttackProposal | null = null;
  if (candidates.length > 0 && rng.next() < FAKE_ATTACK_CHANCE) {
    // The shipped strategic target-selection rule (AH-0MXCHFD8W008IS7A): the
    // same `rankAttackTargets` helper the game's frontier draw calls, so the
    // gym owns no copy of the ranking.
    const target = rankAttackTargets(candidates, hexes)[0];
    if (target !== undefined) {
      // Bounded by the hex's stored aggression, so a harder frontier hits harder.
      attack = {
        hexId: target.id,
        force: 1 + rng.nextInt(target.aggression + 2),
      };
    }
  }

  return { tick: clock.tick, aggressionRise, attack };
}

/** The result of applying one frontier tick to a payload. */
export interface AppliedFrontierTick {
  /** A detached payload with the tick's aggression rise and any retake applied. */
  readonly payload: HangarWarPayload;
  /** The clock advanced by exactly one tick. */
  readonly clock: FakeFrontierClock;
  /** The event that was applied. */
  readonly event: FrontierTickEvent;
  /**
   * The hex the failed-attack rule weakened this tick, or absent when no
   * {@link FakeFrontierTickOptions.failedAttackHexId} was supplied or the cap
   * changed no stored value. The figures are the shipped
   * {@link weakenedAggression} rule's own.
   */
  readonly weakenedHex?: WeakenedHexRecord;
  /**
   * The enemy hex the failed-attack transfer reinforced this tick, or absent
   * when no {@link FakeFrontierTickOptions.failedAttackHexId} was supplied or
   * no eligible unheld receiver could accept the point (AH-0MXCHFD8W008IS7A).
   * The receiver is chosen by the **shipped** `selectReinforcedHex` helper, so
   * the harness double owns no copy of the selection rule.
   */
  readonly reinforcedHex?: ReinforcedHexRecord;
}

/** Detached copy, so applying a tick can never mutate the caller's payload. */
function clonePayload(payload: HangarWarPayload): HangarWarPayload {
  return JSON.parse(JSON.stringify(payload)) as HangarWarPayload;
}

/**
 * Applies one harness frontier tick to `payload` (B3's `runFrontierTick` stand-in).
 *
 * Every ring hex's aggression rises by the event's `aggressionRise`, and an
 * attacked hex is retaken when the attacking force **exceeds** the defending
 * bot's rating (the harness's readable stand-in for "stored numbers decide, no
 * simulated battle"). A held hex whose defender matches or beats the force
 * keeps the line. The input payload is never mutated.
 *
 * @param payload — the ring payload to advance.
 * @param clock — the tick to apply; the returned clock is advanced by one.
 * @param options — optional inputs; `playerAttackingHexId` bars the hex the
 *   player is attacking from being an attack origin (AH-0MWH3A87Z005LLOX), and
 *   `failedAttackHexId` caps the lost sortie's target at the shipped
 *   {@link weakenedAggression} of its attack-time aggression (AH-0MX2J41Z6007R2HR).
 */
export function applyFakeFrontierTick(
  payload: HangarWarPayload,
  clock: FakeFrontierClock,
  options: FakeFrontierTickOptions = {},
): AppliedFrontierTick {
  const event = frontierTickEvent(clock, payload.ring.hexes, options);
  const next = clonePayload(payload);
  // The same ceiling the shipped tick passes to `selectReinforcedHex` and uses
  // to cap the receiver (AH-0MXCK2VGY008EQIF), so the harness and the game
  // cannot pick or overshoot a different receiver under an injected tuning.
  const maxAggression = (
    options.tuning ?? DEFAULT_FRONTIER_TUNING
  ).maxAggression;

  for (const hex of next.ring.hexes) {
    hex.aggression = Math.max(0, hex.aggression + event.aggressionRise);
  }

  // A failed attack weakens the hex it attacked (AH-0MX2J41Z6007R2HR). The cap
  // is the **shipped** `weakenedAggression` helper, so the harness double and
  // the shipped tick cannot drift. The attack-time aggression is read from the
  // (unmutated) input payload, exactly like `runFrontierTick`.
  const failedAttackHexId =
    typeof options.failedAttackHexId === 'string' &&
    options.failedAttackHexId !== ''
      ? options.failedAttackHexId
      : null;
  let weakenedHex: WeakenedHexRecord | undefined;
  let reinforcedHex: ReinforcedHexRecord | undefined;
  if (failedAttackHexId !== null) {
    const attacked = next.ring.hexes.find(
      (hex) => hex.id === failedAttackHexId,
    );
    const stored = payload.ring.hexes.find(
      (hex) => hex.id === failedAttackHexId,
    );
    if (attacked !== undefined && stored !== undefined) {
      // Mirror the shipped `toCount` + ceiling normalisation so a corrupt or
      // above-ceiling stored value cannot publish a different attack-time
      // figure than `runFrontierTick`.
      const attackTimeAggression = Number.isFinite(stored.aggression)
        ? Math.min(
            maxAggression,
            Math.max(0, Math.trunc(stored.aggression)),
          )
        : 0;
      const capped = weakenedAggression(attackTimeAggression);
      // The failure removed a point only when the cap pulls the hex below what
      // the tick left it at; a hex already at or below its cap (above the
      // floor) is not weakened (AH-0MXCK2QGQ003P2E1).
      const capRemoved = attacked.aggression > capped;
      if (capRemoved) {
        attacked.aggression = capped;
        // A hex already at the campaign-level floor (`0`) stays at 0 and
        // publishes nothing, exactly like the shipped tick.
        if (capped < attackTimeAggression) {
          weakenedHex = {
            hexId: attacked.id,
            attackTimeAggression,
            aggression: capped,
          };
        }
      }

      // The lost point is moved onto the strategic enemy hex (AH-0MXCHFD8W008IS7A):
      // the receiver is chosen by the **shipped** `selectReinforcedHex` helper,
      // never a gym-local copy, so the harness double and the game cannot drift.
      // Mirror the shipped gate (AH-0MXCK2QGQ003P2E1): transfer only when the cap
      // actually removed a point, or when the attacked hex sits at the floor `0`
      // where nothing can be taken yet the receiver still gains one (Q3 = B).
      if (capRemoved || capped === 0) {
        const receiver = selectReinforcedHex(
          next.ring.hexes,
          attacked.id,
          maxAggression,
        );
        if (receiver !== null) {
          const before = Number.isFinite(receiver.aggression)
            ? Math.max(0, Math.trunc(receiver.aggression))
            : 0;
          const after = Math.min(maxAggression, before + 1);
          receiver.aggression = after;
          reinforcedHex = { hexId: receiver.id, from: before, to: after };
        }
      }
    }
  }

  if (event.attack) {
    const attacked = next.ring.hexes.find(
      (hex) => hex.id === event.attack!.hexId,
    );
    if (
      attacked?.held
      && attacked.defender
      && event.attack.force > attacked.defender.defenceRating
    ) {
      attacked.held = false;
      attacked.defender = null;
    }
  }

  return {
    payload: next,
    clock: advanceTicks(clock, 1),
    event,
    ...(weakenedHex === undefined ? {} : { weakenedHex }),
    ...(reinforcedHex === undefined ? {} : { reinforcedHex }),
  };
}
