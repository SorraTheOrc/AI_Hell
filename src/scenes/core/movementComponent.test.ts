/**
 * MovementComponent contract and registry tests (AH-0MXCEYVHC003W1BN).
 *
 * The contract is the pure, seeded `step(state, dt) → {x, y}` policy that
 * every enemy movement path will eventually be expressed as; the registry
 * owns component lookup, per-entity state and runtime swaps. These tests
 * cover registration, lookup by id, creation with a seeded rng, per-entity
 * state isolation and swap-state-reset — no Phaser boot, no entity files.
 */

import { describe, expect, it } from 'vitest';

import { createSeededRng } from '../../core/rng';
import {
  MovementComponentRegistry,
  type MovementComponent,
} from './movementComponent';

// ── Test components ─────────────────────────────────────────────────

/**
 * A deterministic wiggle component: seeds `phase` from the rng, then
 * advances it by `dt` each step. Used to prove seeded determinism.
 */
function wiggleComponent(id = 'wiggle'): MovementComponent {
  return {
    id,
    seedState(state, rng) {
      state['phase'] = rng();
    },
    step(state, dt) {
      const phase = (state['phase'] as number) + dt;
      state['phase'] = phase;
      return { x: Math.cos(phase), y: Math.sin(phase) };
    },
  };
}

/** A component that counts ticks in its state — used for swap-leak tests. */
function counterComponent(id = 'counter'): MovementComponent {
  return {
    id,
    step(state, dt) {
      state['ticks'] = ((state['ticks'] as number) ?? 0) + 1;
      return { x: dt * 10, y: 0 };
    },
  };
}

// ── Registration and lookup ─────────────────────────────────────────

describe('MovementComponentRegistry — registration and lookup', () => {
  it('register then get returns the registered component', () => {
    const registry = new MovementComponentRegistry();
    const component = wiggleComponent();
    registry.register(component);
    expect(registry.get('wiggle')).toBe(component);
  });

  it('get returns undefined for an unregistered id', () => {
    const registry = new MovementComponentRegistry();
    expect(registry.get('missing')).toBeUndefined();
  });

  it('registering the same id twice is rejected', () => {
    const registry = new MovementComponentRegistry();
    registry.register(wiggleComponent());
    expect(() => registry.register(wiggleComponent())).toThrow(/wiggle/);
  });

  it('registering a component with an empty id is rejected', () => {
    const registry = new MovementComponentRegistry();
    expect(() => registry.register({ id: '', step: () => ({ x: 0, y: 0 }) })).toThrow();
  });

  it('different ids coexist independently', () => {
    const registry = new MovementComponentRegistry();
    const wiggle = wiggleComponent('wiggle');
    const counter = counterComponent('counter');
    registry.register(wiggle);
    registry.register(counter);
    expect(registry.get('wiggle')).toBe(wiggle);
    expect(registry.get('counter')).toBe(counter);
  });
});

// ── Creation with a seeded rng ──────────────────────────────────────

describe('MovementComponentRegistry — creation with a seeded rng', () => {
  it('create returns a live handle whose step follows the component', () => {
    const registry = new MovementComponentRegistry();
    registry.register(counterComponent());
    const handle = registry.create('counter', createSeededRng(1));
    expect(handle.componentId).toBe('counter');
    expect(handle.step(0.5)).toEqual({ x: 5, y: 0 });
    expect(handle.step(0.5)).toEqual({ x: 5, y: 0 });
  });

  it('create throws for an unregistered component id', () => {
    const registry = new MovementComponentRegistry();
    expect(() => registry.create('missing', createSeededRng(1))).toThrow(/missing/);
  });

  it('the same seed produces identical trajectories; different seeds diverge', () => {
    const trace = (seed: number) => {
      const registry = new MovementComponentRegistry();
      registry.register(wiggleComponent());
      const handle = registry.create('wiggle', createSeededRng(seed));
      return Array.from({ length: 5 }, () => handle.step(0.1));
    };
    const a = trace(42);
    const b = trace(42);
    const c = trace(43);
    expect(a).toEqual(b); // deterministic under the same seed
    expect(a).not.toEqual(c); // the seed actually matters
  });

  it('each entity gets a fresh, independent state object', () => {
    const registry = new MovementComponentRegistry();
    registry.register(counterComponent());
    const one = registry.create('counter', createSeededRng(7));
    const two = registry.create('counter', createSeededRng(7));
    expect(one.state).not.toBe(two.state);
    one.step(0.1);
    one.step(0.1);
    expect(one.state['ticks']).toBe(2);
    expect(two.state['ticks']).toBeUndefined(); // no cross-entity leak
  });
});

// ── Swap resets state ───────────────────────────────────────────────

describe('MovementComponentRegistry — swap resets state', () => {
  it('swap switches the live handle to the new component on the next tick', () => {
    const registry = new MovementComponentRegistry();
    registry.register(counterComponent());
    registry.register(wiggleComponent());
    const handle = registry.create('counter', createSeededRng(3));
    handle.step(0.1);
    registry.swap(handle.entityId, 'wiggle');
    expect(handle.componentId).toBe('wiggle');
    // Stepping the old handle now runs the wiggle policy, not the counter.
    const moved = handle.step(0.1);
    expect(moved.x).not.toBe(1); // counter would return dt * 10 = 1
    expect(Number.isFinite(moved.x)).toBe(true);
    expect(Number.isFinite(moved.y)).toBe(true);
  });

  it('swap resets state — no stale phase/tick leak from the previous component', () => {
    const registry = new MovementComponentRegistry();
    registry.register(counterComponent());
    registry.register(wiggleComponent());
    const handle = registry.create('counter', createSeededRng(3));
    handle.step(0.1);
    handle.step(0.1);
    handle.step(0.1);
    expect(handle.state['ticks']).toBe(3);

    registry.swap(handle.entityId, 'wiggle');
    // Fresh state: the counter's ticks are gone, and the wiggle phase comes
    // from the seeded rng — not from anything the counter left behind.
    expect(handle.state['ticks']).toBeUndefined();
    expect(typeof handle.state['phase']).toBe('number');

    // Swap back: the counter restarts from a clean state too.
    registry.swap(handle.entityId, 'counter');
    expect(handle.state['phase']).toBeUndefined();
    handle.step(0.1);
    expect(handle.state['ticks']).toBe(1); // would be 4 with a stale leak
  });

  it('swap throws for an unknown entity or unknown component', () => {
    const registry = new MovementComponentRegistry();
    registry.register(counterComponent());
    const handle = registry.create('counter', createSeededRng(1));
    expect(() => registry.swap('ghost-entity', 'counter')).toThrow(/ghost-entity/);
    expect(() => registry.swap(handle.entityId, 'ghost-component')).toThrow(/ghost-component/);
  });

  it('two entities can hold different components and swap independently', () => {
    const registry = new MovementComponentRegistry();
    registry.register(counterComponent('counter'));
    registry.register(counterComponent('counter2'));
    const a = registry.create('counter', createSeededRng(1));
    const b = registry.create('counter2', createSeededRng(1));
    a.step(0.1);
    registry.swap(a.entityId, 'counter2');
    expect(a.componentId).toBe('counter2');
    expect(b.componentId).toBe('counter2'); // b was never touched
    expect(a.state).not.toBe(b.state);
  });
});
