/**
 * Enemy movement wiring tests (AH-0MXCF2Q1F0054NCU).
 *
 * The contract/registry tests live in `movementComponent.test.ts` and the
 * per-component arithmetic tests next to each component module. This file
 * covers the **wiring** added when `BaseEnemy` began consuming the registry:
 *
 * - the archetype → component-id map and the shared registry,
 * - the registry's deterministic pre-seed context (so an entity's
 *   offset-derived initial state costs no extra rng draw),
 * - `release()`, so destroyed enemies do not leak registry entries,
 * - the Swarm registry adapter and the Diver adapter's config preservation.
 *
 * No Phaser boot and no entity files: everything here is pure core code.
 */

import { describe, expect, it } from 'vitest';

import { createSeededRng } from '../../core/rng';
import {
  ARCHETYPE_MOVEMENT_IDS,
  ENEMY_MOVEMENT_REGISTRY,
  createEnemyMovementRegistry,
  movementComponentIdForArchetype,
} from './enemyMovement';
import { MovementComponentRegistry } from './movementComponent';
import {
  PHASER_ORBIT_ID,
  PHASER_ORBIT_RADIUS_PX,
  PHASER_ORBIT_SPEED_RAD_PER_SECOND,
} from './phaserOrbit';
import {
  SCOUT_WIGGLE_ID,
  seedScoutWiggle,
} from './scoutWiggle';
import { TANK_HOLD_MOVE_ID } from './tankHoldMove';
import {
  SWARM_CLUSTER_DRIFT_ID,
  seedSwarmClusterDrift,
  step as stepSwarmClusterDrift,
  type SwarmClusterDriftStepResult,
} from './swarmClusterDrift';
import {
  DIVER_STATE_MACHINE_ID,
  DiverState,
} from './diverStateMachine';

// ── Archetype → component mapping ───────────────────────────────────

describe('enemy movement — archetype resolution', () => {
  it('maps every formation archetype to its registered component id', () => {
    expect(movementComponentIdForArchetype('phaser')).toBe(PHASER_ORBIT_ID);
    expect(movementComponentIdForArchetype('swarm')).toBe(SWARM_CLUSTER_DRIFT_ID);
    expect(movementComponentIdForArchetype('diver')).toBe(DIVER_STATE_MACHINE_ID);
  });

  it('gives the Scout and Tank no default component — they ride the shared movement path (AH-0MXCE2E58004JS1U, AH-0MXCE2EP9003COUD)', () => {
    expect(movementComponentIdForArchetype('scout')).toBeUndefined();
    expect(movementComponentIdForArchetype('tank')).toBeUndefined();
  });

  it('returns undefined for an archetype with no movement component', () => {
    expect(movementComponentIdForArchetype('boss')).toBeUndefined();
    expect(movementComponentIdForArchetype('asteroid')).toBeUndefined();
  });

  it('creates a registry that resolves every mapped component', () => {
    const registry = createEnemyMovementRegistry();
    for (const id of Object.values(ARCHETYPE_MOVEMENT_IDS)) {
      expect(registry.get(id)).toBeDefined();
    }
  });

  it('exposes a shared registry consumed by every entity', () => {
    expect(ENEMY_MOVEMENT_REGISTRY.get(SCOUT_WIGGLE_ID)).toBeDefined();
    expect(ENEMY_MOVEMENT_REGISTRY.get(DIVER_STATE_MACHINE_ID)).toBeDefined();
  });
});

// ── Registry: deterministic pre-seed context ────────────────────────

describe('MovementComponentRegistry — pre-seed context', () => {
  it('writes the seed context into the state before seedState runs', () => {
    const registry = new MovementComponentRegistry();
    let observed: unknown;
    registry.register({
      id: 'capture',
      seedState(state) {
        observed = state['clusterIndex'];
      },
      step: () => ({ x: 0, y: 0 }),
    });

    registry.create('capture', createSeededRng(1), { clusterIndex: 7 });

    expect(observed).toBe(7);
  });

  it('keeps the Scout seed draw identical to the pure seeder', () => {
    const handle = createEnemyMovementRegistry().create(
      SCOUT_WIGGLE_ID,
      createSeededRng(9),
    );

    expect(handle.state['phase']).toBe(seedScoutWiggle(createSeededRng(9)).phase);
  });

  it('uses the Phaser offset-derived phase without drawing from the rng', () => {
    let draws = 0;
    const rng = (): number => {
      draws += 1;
      return 0.5;
    };

    const handle = createEnemyMovementRegistry().create(
      PHASER_ORBIT_ID,
      rng,
      { initialPhase: Math.PI },
    );

    // The shipped Phaser's start angle comes from its formation offset, not
    // from chance, so wiring it must not consume a gameplay rng draw.
    expect(handle.state['phase']).toBe(Math.PI);
    expect(draws).toBe(0);
    expect(handle.state['initialPhase']).toBeUndefined();
  });

  it('advances the pre-seeded phaser phase at the shipped orbital speed', () => {
    const handle = createEnemyMovementRegistry().create(
      PHASER_ORBIT_ID,
      createSeededRng(4),
      { initialPhase: 0 },
    );

    const offset = handle.step(1);

    expect(offset.x).toBeCloseTo(
      PHASER_ORBIT_RADIUS_PX * Math.cos(PHASER_ORBIT_SPEED_RAD_PER_SECOND),
      9,
    );
    expect(offset.y).toBeCloseTo(
      PHASER_ORBIT_RADIUS_PX * Math.sin(PHASER_ORBIT_SPEED_RAD_PER_SECOND),
      9,
    );
  });
});

// ── Registry: release ───────────────────────────────────────────────

describe('MovementComponentRegistry — release', () => {
  it('removes an entity registration and is idempotent', () => {
    const registry = createEnemyMovementRegistry();
    const handle = registry.create(SCOUT_WIGGLE_ID, createSeededRng(1));
    expect(registry.size).toBe(1);

    registry.release(handle.entityId);

    expect(registry.size).toBe(0);
    expect(() => registry.swap(handle.entityId, TANK_HOLD_MOVE_ID)).toThrow(
      /not registered/,
    );
    expect(() => registry.release(handle.entityId)).not.toThrow();
  });
});

// ── Swarm adapter ───────────────────────────────────────────────────

describe('swarmClusterDrift registry adapter', () => {
  it('seeds exactly like the pure seeder, including the cluster index', () => {
    const handle = createEnemyMovementRegistry().create(
      SWARM_CLUSTER_DRIFT_ID,
      createSeededRng(21),
      { clusterIndex: 2 },
    );

    const expected = seedSwarmClusterDrift(createSeededRng(21), 2);
    expect(handle.state['clusterPhase']).toBe(expected.clusterPhase);
    expect(handle.state['clusterBias']).toBe(expected.clusterBias);
    expect(handle.state['nextSplitTime']).toBe(expected.nextSplitTime);
  });

  it('matches the pure step tick for tick, including split draws', () => {
    const entityRng = createSeededRng(33);
    const handle = createEnemyMovementRegistry().create(
      SWARM_CLUSTER_DRIFT_ID,
      entityRng,
      { clusterIndex: 1 },
    );

    const pureRng = createSeededRng(33);
    let pure: SwarmClusterDriftStepResult = {
      ...seedSwarmClusterDrift(pureRng, 1),
      x: 0,
      y: 0,
    };

    for (let i = 0; i < 200; i++) {
      handle.state['spacingX'] = 28;
      handle.state['spacingY'] = 24;
      const offset = handle.step(0.05);
      pure = stepSwarmClusterDrift(pure, 0.05, 28, 24, pureRng);
      expect(offset.x).toBeCloseTo(pure.x, 12);
      expect(offset.y).toBeCloseTo(pure.y, 12);
    }
  });
});

// ── Diver adapter ───────────────────────────────────────────────────

describe('diverStateMachine registry adapter', () => {
  it('preserves the pre-seeded entity config through seeding', () => {
    const handle = createEnemyMovementRegistry().create(
      DIVER_STATE_MACHINE_ID,
      createSeededRng(3),
      {
        _formationOffset: { row: 2, col: -1 },
        _pauseDuration: 1.5,
        _diveSpeed: 200,
        _playfieldHeight: 480,
      },
    );

    expect(handle.state['_formationOffset']).toEqual({ row: 2, col: -1 });
    expect(handle.state['_pauseDuration']).toBe(1.5);
    expect(handle.state['_diveSpeed']).toBe(200);
    expect(handle.state['_playfieldHeight']).toBe(480);
    expect(handle.state['_state']).toBe(DiverState.FORMATION);
  });
});
