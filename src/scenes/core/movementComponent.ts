/**
 * MovementComponent contract and registry (AH-0MXCEYVHC003W1BN).
 *
 * Enemy movement has historically lived inside each entity's
 * `applyFormationPosition` override, so the only way to vary an enemy's
 * path was to edit (or subclass) the entity. This module introduces the
 * shared seam that makes motion a **swappable component**:
 *
 * - {@link MovementComponent} — a pure, seeded `step(state, dt) → {x, y}`
 *   policy identified by an `id`. It carries no hidden state; everything it
 *   needs between ticks lives in the per-entity `state` object it is
 *   handed, so the same component can drive many entities independently.
 * - {@link MovementComponentRegistry} — owns component registration, lookup
 *   by id, per-entity state and runtime swaps.
 * - {@link MovementHandle} — a live per-entity view. It always resolves the
 *   entity's *current* component, so a `swap` takes effect on the next
 *   tick without re-plumbing the caller.
 *
 * ## Entity wiring (AH-0MXCF2Q1F0054NCU)
 *
 * `BaseEnemy` consumes the registry: it resolves its component id from the
 * archetype map in `scenes/core/enemyMovement`, `create`s a handle with the
 * entity's seeded rng and releases the registration when the entity is
 * destroyed. An entity can pass a **pre-seed context** to `create` (see
 * {@link MovementComponentRegistry.create}) with the deterministic initial
 * values only that entity knows — e.g. the Phaser's offset-derived orbit
 * phase or the Swarm's cluster index — so wiring a component does not change
 * the number or order of gameplay rng draws.
 *
 * ## Determinism
 *
 * A component must never call `Math.random()`: the only randomness it may
 * use comes from the seeded `rng` handed to {@link
 * MovementComponentRegistry.create}. Seeded components implement the
 * optional {@link MovementComponent.seedState} hook, which the registry
 * calls with a fresh state object on creation **and** on every swap. Two
 * runs seeded identically therefore produce identical motion, and a swap
 * can never inherit another component's rng draw sequence.
 *
 * ## State isolation
 *
 * Every `create` allocates a brand-new state object for that entity, and
 * every `swap` **replaces** the state object rather than mutating it. A
 * swapped entity therefore starts from the new component's seeded initial
 * state — no stale phase, tick counter or heading can leak across the
 * switch.
 *
 * ## Single-threaded
 *
 * JavaScript gameplay runs on one thread and every method here is
 * synchronous with no `await`/callbacks, so each operation completes
 * atomically with respect to other gameplay code. No locking is needed or
 * provided; the registry is not intended to be shared across workers.
 *
 * @module scenes/core/movementComponent
 */

/** Seeded random source — the same `() => number` seam used by `src/core/rng`. */
export type MovementRng = () => number;

/** Per-entity component state; each component documents the keys it owns. */
export type MovementState = Record<string, unknown>;

/** A movement delta/position returned by one {@link MovementComponent.step}. */
export interface MovementVector {
  x: number;
  y: number;
}

/**
 * A pure, seeded movement policy.
 *
 * `step` may read and update the per-entity `state` object, but must derive
 * its result only from that state, `dt` and (at seeding time) the rng. It
 * must be free of module-level mutable state and of `Math.random()`.
 */
export interface MovementComponent {
  /** Stable identifier used by the registry, e.g. `"scout-wiggle"`. */
  readonly id: string;
  /**
   * Advances the component by `dt` seconds and returns the resulting
   * position/delta.
   */
  step(state: MovementState, dt: number): MovementVector;
  /**
   * Optional deterministic initialiser. Called with a **fresh** state object
   * on creation and again on every swap, so seeded phase/offset values are
   * reproducible and never inherited from the previous component.
   */
  seedState?(state: MovementState, rng: MovementRng): void;
}

/**
 * Live per-entity view of a registered component.
 *
 * A handle is not a snapshot: {@link MovementHandle.componentId},
 * {@link MovementHandle.state} and {@link MovementHandle.step} always
 * resolve the entity's current registration, so
 * {@link MovementComponentRegistry.swap} is visible through handles the
 * caller already holds.
 */
export interface MovementHandle {
  /** Registry-assigned identity of this entity, unique within its registry. */
  readonly entityId: string;
  /** Id of the component currently driving the entity. */
  readonly componentId: string;
  /** The entity's current component state (replaced on swap). */
  readonly state: MovementState;
  /** Advances one tick using the entity's current component. */
  step(dt: number): MovementVector;
}

/** One entity's registration: current component, retained rng and state. */
interface EntityEntry {
  entityId: string;
  component: MovementComponent;
  /** Retained so a swap can reseed the new component deterministically. */
  rng: MovementRng;
  state: MovementState;
}

/** Live {@link MovementHandle} backed by the registry's entry for an entity. */
class RegisteredMovementHandle implements MovementHandle {
  constructor(private readonly entry: EntityEntry) {}

  get entityId(): string {
    return this.entry.entityId;
  }

  get componentId(): string {
    return this.entry.component.id;
  }

  get state(): MovementState {
    return this.entry.state;
  }

  step(dt: number): MovementVector {
    return this.entry.component.step(this.entry.state, dt);
  }
}

/**
 * Registry of movement components and their per-entity instances.
 *
 * Typical use:
 *
 * ```ts
 * const registry = new MovementComponentRegistry();
 * registry.register(scoutWiggle);
 * const handle = registry.create('scout-wiggle', rng);
 * // …each tick:
 * const { x, y } = handle.step(dt);
 * // runtime swap — takes effect on the next step, state reset:
 * registry.swap(handle.entityId, 'tank-hold-move');
 * ```
 */
export class MovementComponentRegistry {
  private readonly components = new Map<string, MovementComponent>();
  private readonly entities = new Map<string, EntityEntry>();
  private nextEntityOrdinal = 0;

  /**
   * Registers a component under its `id`.
   *
   * @throws Error if the id is empty/whitespace or already registered —
   *   silently overwriting would make an already-created entity's motion
   *   change identity, so replacement is rejected.
   */
  register(component: MovementComponent): void {
    const id = component?.id;
    if (typeof id !== 'string' || id.trim() === '') {
      throw new Error('MovementComponentRegistry.register: component id must be a non-empty string');
    }
    if (this.components.has(id)) {
      throw new Error(`MovementComponentRegistry.register: component "${id}" is already registered`);
    }
    this.components.set(id, component);
  }

  /** Returns the component registered under `id`, or `undefined`. */
  get(id: string): MovementComponent | undefined {
    return this.components.get(id);
  }

  /**
   * Creates a fresh entity instance of component `id`.
   *
   * The entity receives a brand-new state object, seeded through the
   * component's optional {@link MovementComponent.seedState} hook using
   * `rng`. The rng is retained for a later {@link swap}.
   *
   * `seed` is an optional **pre-seed context** merged into the fresh state
   * *before* `seedState` runs. It carries the deterministic initial values
   * only the owning entity knows (e.g. the Phaser's offset-derived orbit
   * phase, the Swarm's cluster index or the Diver's configured pause/dive
   * tuning) so a component can honour them **without drawing an extra value
   * from `rng`** — wiring an entity therefore never perturbs the gameplay
   * rng sequence.
   *
   * @throws Error if `id` is not registered or `rng` is not a function.
   */
  create(id: string, rng: MovementRng, seed?: MovementState): MovementHandle {
    const component = this.components.get(id);
    if (!component) {
      throw new Error(`MovementComponentRegistry.create: component "${id}" is not registered`);
    }
    if (typeof rng !== 'function') {
      throw new Error('MovementComponentRegistry.create: rng must be a function');
    }
    const entry: EntityEntry = {
      entityId: `movement-${++this.nextEntityOrdinal}`,
      component,
      rng,
      state: { ...(seed ?? {}) },
    };
    component.seedState?.(entry.state, rng);
    this.entities.set(entry.entityId, entry);
    return new RegisteredMovementHandle(entry);
  }

  /**
   * Removes an entity's registration and frees its component state.
   *
   * Called by `BaseEnemy.destroy()` so a long run does not accumulate one
   * entry per enemy that ever existed. Idempotent: releasing an unknown
   * entity is a no-op (a double teardown must not throw).
   */
  release(entityId: string): void {
    this.entities.delete(entityId);
  }

  /** Number of live entity registrations (telemetry and tests). */
  get size(): number {
    return this.entities.size;
  }

  /**
   * Switches an existing entity to component `newId`.
   *
   * The entity's state object is **replaced** and seeded afresh from the
   * rng retained at creation, so no phase/counter from the previous
   * component can survive. Handles held by the caller see the new component
   * on their next `step`.
   *
   * A swap has no pre-seed context (the previous entity's initial values
   * belonged to the old component), so the new component starts from its
   * rng-derived initial state — exactly the "no stale phase" contract.
   *
   * @throws Error if the entity or component id is unknown.
   */
  swap(entityId: string, newId: string): MovementHandle {
    const entry = this.entities.get(entityId);
    if (!entry) {
      throw new Error(`MovementComponentRegistry.swap: entity "${entityId}" is not registered`);
    }
    const component = this.components.get(newId);
    if (!component) {
      throw new Error(`MovementComponentRegistry.swap: component "${newId}" is not registered`);
    }
    entry.component = component;
    entry.state = {};
    component.seedState?.(entry.state, entry.rng);
    return new RegisteredMovementHandle(entry);
  }
}
