/**
 * Goal and behaviour registries for the bot framework.
 *
 * A goal and a behaviour are **data**: they register under an id and the core
 * never needs a `switch`/`if`-chain over their identities. Adding a new goal
 * or behaviour is therefore a registration call in content, not an edit to
 * the core selector (AC2).
 *
 * - A **goal** scores the current situation (`utility`) and knows whether it
 *   still applies (`isValid`) and whether it is done (`isAchieved`). It names
 *   the behaviour that executes it (`behaviourId`).
 * - A **behaviour** turns a committed goal into a steering intent. It returns
 *   `null` when it cannot act this tick, letting the policy fall through.
 *
 * The {@link Registry} preserves registration order, which makes tie-breaks
 * deterministic.
 *
 * @module src/ai/framework/registry
 */

import type { BotSnapshot } from '../botSnapshot';
import type { BotSteeringIntent } from '../botDecision';
import type { BotMemory } from './memory';
import type { GoalLayer } from './commitment';
import type { BotWorld } from './worldModel';

/** The per-tick view handed to goals (and to behaviours via their context). */
export interface BotGoalView {
  /** The read-only game state. */
  readonly snapshot: BotSnapshot;
  /** The derived world model / predictions for this tick. */
  readonly world: BotWorld;
  /** The run's memory (commitment, tick count, goal scratch). */
  readonly memory: BotMemory;
  /** Injected seconds since the previous decision tick. */
  readonly dt: number;
}

/** The view plus the committed goal a behaviour is executing. */
export interface BotBehaviourContext extends BotGoalView {
  /** The goal this behaviour was selected for. */
  readonly goal: BotGoal;
}

/**
 * A goal: a scored intention. Utility is any finite comparable number —
 * higher wins; {@link resolveGoalCandidates} maps it through the commitment
 * mechanism.
 */
export interface BotGoal {
  /** Stable registry id (also the tie-break key). */
  readonly id: string;
  /** Id of the behaviour that executes this goal. */
  readonly behaviourId: string;
  /** Utility for the current view; higher wins. Must be finite. */
  utility(view: BotGoalView): number;
  /** Whether the goal's premise still holds (invalidation). Default `true`. */
  isValid?(view: BotGoalView): boolean;
  /** Whether the goal is done (release). Default `false`. */
  isAchieved?(view: BotGoalView): boolean;
  /**
   * Objective layer (AH-0MWJ1680Z001QYV2 · AC1/AC3). Default `'primary'`.
   * Only the two-layer selector reads it; the flat selector ignores it.
   */
  readonly layer?: GoalLayer;
  /**
   * Whether this is a **hard** primary (survival / secure-life / boss): it
   * pre-empts any running secondary immediately and blocks diversion while
   * it is valid (AC1).
   */
  readonly hardPrimary?: boolean;
  /**
   * The primary's own urgency in `[0, 1]` (0 = idle). A secondary may only
   * divert while this stays at or below the diversion urgency cap (AC2).
   */
  urgency?(view: BotGoalView): number;
  /**
   * A secondary's diversion payoff in `[0, 1]`: how much it is worth
   * interrupting the primary for, independent of its raw band utility. It
   * must clear the diversion threshold to preempt the primary (AC3).
   */
  diversionPayoff?(view: BotGoalView): number;
  /**
   * Whether this **hard primary** permits a whitelisted break-off diversion
   * (AH-0MX2HTNV3004IKEV · AC4). The boss primary permits exactly one — a
   * boss-strong weapon — while every other hard primary blocks all diversions.
   * Default `false`.
   */
  readonly permitsBossBreakOff?: boolean;
  /**
   * Whether this **secondary** is the boss-strong-weapon break-off
   * (AH-0MX2HTNV3004IKEV · AC4): the one diversion a boss hard primary allows.
   * Read only against a primary that sets `permitsBossBreakOff`.
   */
  isBossBreakOff?(view: BotGoalView): boolean;
  /**
   * Whether this **hard primary** permits a `collect-mineral` /
   * `collect-powerup` diversion while the thin-screen collection licence
   * holds (AH-0MY6201HX008YXIR · AC2). Only `engage-enemy` declares it; the
   * boss, survival and secure-life primaries never do.
   */
  permitsCollectionBreakOff?(view: BotGoalView): boolean;
  /**
   * Whether this **secondary** is a collection diversion eligible for the
   * licence break-off above (AH-0MY6201HX008YXIR · AC2). Set on
   * `collect-mineral` and `collect-powerup` only, so a collision-path
   * asteroid cannot break off the fight.
   */
  readonly isCollectionBreakOff?: boolean;
  /**
   * Whether this hard primary is the `engage-enemy` fight the thin-screen
   * collection licence softens (AH-0MY6201HX008YXIR). A running collection
   * diversion may finish while the licence lapses, but a boss, survival or
   * secure-life primary still pre-empts it immediately.
   */
  readonly isCollectionLicencePrimary?: boolean;
  /**
   * Whether this primary is the **idle** fallback (reposition) — no real
   * objective. When the primary is idle the diversion threshold does not gate
   * a collection, so the bot still gathers pickups when the field is clear.
   */
  readonly idle?: boolean;
}

/** A behaviour: executes a committed goal and returns an intent (or `null`). */
export interface BotBehaviour {
  /** Stable registry id, referenced by {@link BotGoal.behaviourId}. */
  readonly id: string;
  /**
   * Runs the behaviour for the committed goal.
   *
   * @returns the steering intent, or `null` when the behaviour cannot act
   *   this tick (the policy then falls back).
   */
  run(context: BotBehaviourContext): BotSteeringIntent | null;
}

/** A registrable item with a stable string id. */
export interface Identified {
  readonly id: string;
}

/**
 * A tiny ordered registry keyed by id.
 *
 * Registration is append-only and preserves insertion order; inserting a
 * duplicate id throws so a content typo fails loudly rather than silently
 * shadowing an existing goal/behaviour.
 */
export class Registry<T extends Identified> {
  private readonly items = new Map<string, T>();

  /** Registers an item; throws when its id is already registered. */
  register(item: T): this {
    if (this.items.has(item.id)) {
      throw new Error(`Registry already has an item with id "${item.id}"`);
    }
    this.items.set(item.id, item);
    return this;
  }

  /** Registers many items in order. */
  registerAll(items: Iterable<T>): this {
    for (const item of items) this.register(item);
    return this;
  }

  /** The item with `id`, or `undefined`. */
  get(id: string): T | undefined {
    return this.items.get(id);
  }

  /** The item with `id`, throwing when it is missing. */
  require(id: string): T {
    const item = this.items.get(id);
    if (!item) {
      throw new Error(`Registry has no item with id "${id}"`);
    }
    return item;
  }

  /** Whether an item with `id` is registered. */
  has(id: string): boolean {
    return this.items.has(id);
  }

  /** Every item in registration order (a fresh array each call). */
  all(): readonly T[] {
    return [...this.items.values()];
  }

  /** Every id in registration order. */
  ids(): readonly string[] {
    return [...this.items.keys()];
  }

  /** Number of registered items. */
  get size(): number {
    return this.items.size;
  }
}

/** Registry of goals. */
export type GoalRegistry = Registry<BotGoal>;

/** Registry of behaviours. */
export type BehaviourRegistry = Registry<BotBehaviour>;

/** Creates an empty goal registry. */
export function createGoalRegistry(goals: Iterable<BotGoal> = []): GoalRegistry {
  return new Registry<BotGoal>().registerAll(goals);
}

/** Creates an empty behaviour registry. */
export function createBehaviourRegistry(
  behaviours: Iterable<BotBehaviour> = [],
): BehaviourRegistry {
  return new Registry<BotBehaviour>().registerAll(behaviours);
}
