/**
 * `BaseEnemy` movement-component wiring tests (AH-0MXCF2Q1F0054NCU).
 *
 * Proves the entity-side refactor:
 *
 * - Scout, Tank, Phaser, Swarm and Diver no longer override
 *   `applyFormationPosition`; the single `BaseEnemy` seam consumes a
 *   registered `MovementComponent` instead.
 * - Each archetype resolves its component id from the shared archetype map,
 *   with an explicit `movementId` config override.
 * - A live enemy's `movementId` can be reassigned: the new component takes
 *   effect on the next tick with fresh (re-seeded) state, so no phase leaks
 *   across the swap.
 * - A destroyed enemy releases its registry entry (no unbounded growth).
 * - The Swarm's wired motion is tick-for-tick identical to the extracted
 *   pure drift component.
 *
 * The archetype suites themselves (`Scout.test.ts`, `Tank.test.ts`,
 * `Phaser.test.ts`, `Swarm.test.ts`, `Diver.test.ts`) stay unchanged and are
 * the behaviour-preservation proof.
 */

import { afterEach, describe, expect, it } from 'vitest';
import Phaser from 'phaser';

import { bootScene, BootedGame } from '../test/gameHarness';
import { createSeededRng } from '../core/rng';
import { BaseEnemy } from './BaseEnemy';
import { Diver } from './Diver';
import {
  LOOPER_MOVEMENT_PATH,
  Looper,
} from './Looper';
import { PHASER_MOVEMENT_PATH, PhaserEntity } from './Phaser';
import { SCOUT_MOVEMENT_PATH, Scout } from './Scout';
import {
  SINEWAVER_MOVEMENT_PATH,
  SineWaver,
} from './SineWaver';
import { SWARM_MOVEMENT_PATH, Swarm } from './Swarm';
import {
  SWOOPER_MOVEMENT_PATH,
  Swooper,
} from './Swooper';
import { TANK_MOVEMENT_PATH, Tank } from './Tank';
import * as marchFormationModule from '../scenes/core/marchFormation';
import * as movementPathsModule from '../scenes/core/movementPaths';
import {
  FREE_PATH_ARCHETYPE_PATH_ID,
  FREE_PATH_ARCHETYPES,
  type MovementPathOffset,
  type MovementPathSpec,
} from '../scenes/core/movementPaths';
import {
  createEnemyMovementRegistry,
  ENEMY_MOVEMENT_REGISTRY,
  movementComponentIdForArchetype,
} from '../scenes/core/enemyMovement';
import {
  SCOUT_WIGGLE_ID,
  SCOUT_WIGGLE_RATE_RAD_PER_SECOND,
} from '../scenes/core/scoutWiggle';
import {
  TANK_BOB_AMPLITUDE_PX,
  TANK_BOB_FREQUENCY,
  TANK_DRIFT_PHASE_RATE,
  TANK_DRIFT_SPEED_FACTOR,
  TANK_FORMATION_DRIFT_SPEED,
  TANK_HOLD_MOVE_ID,
} from '../scenes/core/tankHoldMove';
import { PHASER_ORBIT_ID } from '../scenes/core/phaserOrbit';
import {
  SWARM_CLUSTER_DRIFT_ID,
  seedSwarmClusterDrift,
  step as stepSwarmClusterDrift,
  type SwarmClusterDriftStepResult,
} from '../scenes/core/swarmClusterDrift';
import { DIVER_STATE_MACHINE_ID } from '../scenes/core/diverStateMachine';

/** Minimal scene that only constructs the archetypes under test. */
class HarnessScene extends Phaser.Scene {
  constructor() {
    super('HarnessScene');
  }
}

const OFFSET = { row: 0, col: 0 };

describe('BaseEnemy movement seam (AH-0MXCF2Q1F0054NCU)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
  });

  /** Ticks one Scout through the base seam. */
  function makeScout(config: Partial<ConstructorParameters<typeof Scout>[1]> = {}): Scout {
    return new Scout(booted!.scene, {
      x: 100,
      y: 100,
      formationOffset: OFFSET,
      ...config,
    });
  }

  it('declares the single seam on BaseEnemy, not on the archetypes', () => {
    expect(typeof BaseEnemy.prototype.applyFormationPosition).toBe('function');
    for (const cls of [Scout, Tank, PhaserEntity, Swarm, Diver]) {
      expect(
        Object.prototype.hasOwnProperty.call(cls.prototype, 'applyFormationPosition'),
      ).toBe(false);
    }
  });

  it('resolves each archetype to its mapped component id', async () => {
    booted = await bootScene([HarnessScene]);
    const scene = booted.scene;

    const scout = makeScout();
    const tank = new Tank(scene, { x: 0, y: 0, formationOffset: OFFSET });
    const phaser = new PhaserEntity(scene, { x: 0, y: 0, formationOffset: OFFSET });
    const swarm = new Swarm(scene, { x: 0, y: 0, formationOffset: OFFSET }, 0);
    const diver = new Diver(scene, { x: 0, y: 0, formationOffset: OFFSET });

    expect(scout.movementId).toBe(null);
    expect(scout.movementPathRun, 'Scout rides the shared movement path').toBeDefined();
    expect(tank.movementId).toBe(null);
    expect(tank.movementPathRun, 'Tank rides the shared movement path').toBeDefined();
    expect(tank.movementPathRun?.entries.map((entry) => entry.id)).toEqual([
      'vertical-patrol',
    ]);
    expect(phaser.movementId).toBe(PHASER_ORBIT_ID);
    expect(
      phaser.movementPathRun?.entries.map((entry) => entry.id),
    ).toEqual(['circular-orbit']);
    expect(swarm.movementId).toBe(SWARM_CLUSTER_DRIFT_ID);
    expect(
      swarm.movementPathRun?.entries.map((entry) => entry.id),
      'Swarm layers the shared spiral path on its cluster drift',
    ).toEqual(['spiral']);
    expect(diver.movementId).toBe(DIVER_STATE_MACHINE_ID);

    for (const archetype of ['phaser', 'swarm', 'diver']) {
      expect(movementComponentIdForArchetype(archetype)).toBeDefined();
    }
    // The Scout and Tank default to the shared movement path, not a component.
    expect(movementComponentIdForArchetype('scout')).toBeUndefined();
    expect(movementComponentIdForArchetype('tank')).toBeUndefined();
  });

  it('honours a config movementId override and drives the entity with it', async () => {
    booted = await bootScene([HarnessScene]);
    const dt = 0.5;
    const scout = makeScout({ movementId: TANK_HOLD_MOVE_ID, rng: () => 0.5 });

    expect(scout.movementId).toBe(TANK_HOLD_MOVE_ID);

    scout.applyFormationPosition(100, 100, dt, 0, 0);

    // Fresh Tank state: driftPhase = 0.5 * dt, holdTimer = dt (no switch
    // yet), so the offset is the idle bob plus the initial +x drift.
    const bob =
      Math.cos(TANK_DRIFT_PHASE_RATE * dt * TANK_BOB_FREQUENCY) *
      TANK_BOB_AMPLITUDE_PX;
    const drift = TANK_FORMATION_DRIFT_SPEED * TANK_DRIFT_SPEED_FACTOR * dt;
    expect(scout.x).toBeCloseTo(100 + bob + drift, 9);
    expect(scout.y).toBe(100);
  });

  it('switches components at runtime with a freshly seeded state', async () => {
    booted = await bootScene([HarnessScene]);
    // Explicit component: the Scout's default motion is the shared movement
    // path, so this test wires `scout-wiggle` deliberately.
    const scout = makeScout({ rng: () => 0.25, movementId: SCOUT_WIGGLE_ID });

    // First Scout tick: seeded phase pi/2, advanced by dt * 2 rad.
    scout.applyFormationPosition(100, 100, 0.5, 0, 0);
    const phase = (Math.PI / 2) + SCOUT_WIGGLE_RATE_RAD_PER_SECOND * 0.5;
    expect(scout.x).toBeCloseTo(100 + Math.sin(phase) * 2, 9);

    // Swap to the Tank motion — the fresh Tank state starts its bob at
    // phase 0 (cos 0 = 1 → +2 px), not from the Scout's advanced phase.
    scout.movementId = TANK_HOLD_MOVE_ID;
    expect(scout.movementId).toBe(TANK_HOLD_MOVE_ID);
    scout.applyFormationPosition(100, 100, 0, 0, 0);
    expect(scout.x).toBeCloseTo(100 + TANK_BOB_AMPLITUDE_PX, 9);

    // Swap back: the Scout phase is re-seeded from the rng (pi/2), not the
    // stale pi/2 + 1 rad it had reached before the first swap.
    scout.movementId = SCOUT_WIGGLE_ID;
    scout.applyFormationPosition(100, 100, 0, 0, 0);
    expect(scout.x).toBeCloseTo(100 + Math.sin(Math.PI / 2) * 2, 9);
  });

  it('releases its registry entry on destroy()', async () => {
    booted = await bootScene([HarnessScene]);

    const before = ENEMY_MOVEMENT_REGISTRY.size;
    // Explicit component: the Scout's default motion is the shared movement
    // path (AH-0MXCE2E58004JS1U), which registers no component entry.
    const scout = makeScout({ movementId: SCOUT_WIGGLE_ID });
    expect(ENEMY_MOVEMENT_REGISTRY.size).toBe(before + 1);

    scout.destroy();

    expect(ENEMY_MOVEMENT_REGISTRY.size).toBe(before);
  });

  it('Swarm motion is tick-for-tick the registered drift component', async () => {
    booted = await bootScene([HarnessScene]);
    const spacingX = 28;
    const spacingY = 24;
    const baseX = 100;
    const baseY = 100;
    const dt = 0.05;

    const entityRng = createSeededRng(77);
    const swarm = new Swarm(
      booted.scene,
      { x: 0, y: 0, formationOffset: { row: 0, col: 1 }, rng: entityRng },
      1,
    );

    // The entity's component seeded from a fresh stream with the same seed
    // and cluster index, after consuming the same movement-path draw at
    // construction, then consumes that same stream for the splits.
    const pureRng = createSeededRng(77);
    movementPathsModule.createMovementPathRun(SWARM_MOVEMENT_PATH, pureRng);
    let pure: SwarmClusterDriftStepResult = {
      ...seedSwarmClusterDrift(pureRng, 1),
      x: 0,
      y: 0,
    };

    let switched = false;
    for (let i = 0; i < 160; i++) {
      pure = stepSwarmClusterDrift(pure, dt, spacingX, spacingY, pureRng);
      if (!switched && pure.nextSplitTime < 1) switched = true;
      swarm.applyFormationPosition(baseX, baseY, dt, spacingX, spacingY);
      expect(swarm.x).toBeCloseTo(baseX + spacingX + pure.x, 9);
      expect(swarm.y).toBeCloseTo(baseY + pure.y, 9);
    }
    // The run crossed at least one split (proving the rng wiring too).
    expect(switched).toBe(true);
  });

  it('Swarm rotation follows the drift direction through the base seam', async () => {
    booted = await bootScene([HarnessScene]);
    const spacingX = 28;
    const spacingY = 24;
    const baseX = 100;
    const baseY = 100;
    const dt = 0.05;

    const entityRng = createSeededRng(11);
    const swarm = new Swarm(
      booted.scene,
      { x: 0, y: 0, formationOffset: OFFSET, rng: entityRng },
      0,
    );

    const pureRng = createSeededRng(11);
    movementPathsModule.createMovementPathRun(SWARM_MOVEMENT_PATH, pureRng);
    let pure: SwarmClusterDriftStepResult = {
      ...seedSwarmClusterDrift(pureRng, 0),
      x: 0,
      y: 0,
    };
    pure = stepSwarmClusterDrift(pure, dt, spacingX, spacingY, pureRng);

    swarm.applyFormationPosition(baseX, baseY, dt, spacingX, spacingY);

    expect(swarm.bodyLayers[0].rotation).toBeCloseTo(
      Math.atan2(pure.y, pure.x) * 0.15,
      9,
    );
  });
});

// ── Per-component swap-in / swap-out ────────────────────────────────

/**
 * Every registered formation component (AH-0MXCF2UUN005QUAQ AC4).
 *
 * A constant rng makes every draw identical, so a re-seeded state is
 * reproducible whatever the draw order: the entity being swapped and the
 * fresh reference handle below seed the new component from the same values.
 */
const SWAP_RNG = (): number => 0.25;

const SWAP_COMPONENT_IDS = [
  SCOUT_WIGGLE_ID,
  TANK_HOLD_MOVE_ID,
  PHASER_ORBIT_ID,
  SWARM_CLUSTER_DRIFT_ID,
  DIVER_STATE_MACHINE_ID,
] as const;

/**
 * The offset a freshly created `componentId` handle produces after `ticks`
 * steps. Used as the reference trajectory for a swapped entity: equality
 * proves the new component started from a freshly seeded state, inequality
 * against the old component's continuation proves the motion changed.
 */
function freshTrajectory(
  componentId: string,
  ticks: number,
  dt: number,
): { x: number; y: number } {
  const registry = createEnemyMovementRegistry();
  const handle = registry.create(componentId, SWAP_RNG);
  let offset = { x: 0, y: 0 };
  for (let i = 0; i < ticks; i++) offset = handle.step(dt);
  return offset;
}

describe('Per-component swap-in / swap-out (AH-0MXCF2UUN005QUAQ AC4)', () => {
  let swapBooted: BootedGame | null = null;

  afterEach(() => {
    swapBooted?.game.destroy(true);
    swapBooted = null;
  });

  const SWAP_DT = 0.3;
  const WARMUP_TICKS = 4;
  const BASE = 100;

  /** Every ordered pair of distinct components — 20 swap-in / swap-out cases. */
  const pairs = SWAP_COMPONENT_IDS.flatMap((source) =>
    SWAP_COMPONENT_IDS.filter((target) => target !== source).map((target) => ({
      source,
      target,
    })),
  );

  it.each(pairs)(
    'a live enemy swapped from $source to $target matches a fresh $target mount',
    async ({ source, target }) => {
      swapBooted = await bootScene([HarnessScene]);
      const enemy = new Scout(swapBooted.scene, {
        x: BASE,
        y: BASE,
        formationOffset: OFFSET,
        movementId: source,
        rng: SWAP_RNG,
      });

      // Warm the source component up so its phase/timers are well past
      // their seeded values — stale state would then be visible below.
      for (let i = 0; i < WARMUP_TICKS; i++) {
        enemy.applyFormationPosition(BASE, BASE, SWAP_DT, 0, 0);
      }
      expect(enemy.movementId).toBe(source);

      enemy.movementId = target;
      expect(enemy.movementId).toBe(target);
      enemy.applyFormationPosition(BASE, BASE, SWAP_DT, 0, 0);

      // Swap-in: the first tick under the new component is exactly a fresh
      // mount's first tick — the registry replaced the state and re-seeded
      // it, so no phase/timer leaked across the switch.
      const fresh = freshTrajectory(target, 1, SWAP_DT);
      expect(enemy.x).toBeCloseTo(BASE + fresh.x, 9);
      expect(enemy.y).toBeCloseTo(BASE + fresh.y, 9);

      // Swap-out: the enemy is no longer on the source component's path.
      const continued = freshTrajectory(source, WARMUP_TICKS + 1, SWAP_DT);
      const distance =
        Math.abs(enemy.x - (BASE + continued.x)) +
        Math.abs(enemy.y - (BASE + continued.y));
      expect(distance).toBeGreaterThan(1e-6);

      enemy.destroy();
    },
  );
});

// ── Structural movement roster (AH-0MYAIN13C0079ZQW, test-first) ─────
//
// **RED-FIRST CONTRACT** for the "Enemy movement variation" epic
// (parent AH-0MYA3O5SQ00179KN, AC2/AC3/AC6). These cases pin the
// structural shapes and roster wiring. These cases were originally wrapped in
// Vitest's `it.fails` (the repo's red-before/green-after convention, cf.
// `src/core/enemyConfig.test.ts`) so the suite stayed green on pre-change
// HEAD. **AH-0MYAIN1MD008QCAT, AH-0MYAIN24X003UT2E and AH-0MYAIN2NK006E2X0
// flipped every `it.fails` back to a plain `it`** once the shapes, free-path
// wiring and tethered march classification landed.
//
// The surface these tests require:
//
// - `MOVEMENT_PATH_ANCHOR_MODE: Readonly<Record<MovementPathId, 'free' |
//   'tethered'>>` in `src/scenes/core/movementPaths.ts` (free: diagonal-run,
//   vertical-patrol, spiral, circular-orbit, diagonal-wave; tethered: the six
//   legacy shapes).
// - `MARCH_PATH_ID = 'march'` and `MARCH_ANCHOR_MODE = 'tethered'` in
//   `src/scenes/core/marchFormation.ts` (the classic grid-stepping descent is
//   the eighth roster path, tethered to the formation grid).
// - Per-archetype defaults: Scout `diagonal-run`, Tank `vertical-patrol`,
//   Phaser `circular-orbit`, Swarm `spiral`, Sine Waver `diagonal-wave`,
//   march `march`, Swooper `swoop`, Looper `loop` — eight distinct ids.

/** Non-literal view of the not-yet-exported march classification. */
interface MarchClassificationModule {
  MARCH_PATH_ID?: string;
  MARCH_ANCHOR_MODE?: string;
}

const marchClassification = marchFormationModule as unknown as
  typeof marchFormationModule &
  MarchClassificationModule;

/** Non-literal view of the not-yet-exported anchor metadata. */
interface AnchorMetadataModule {
  MOVEMENT_PATH_ANCHOR_MODE?: Readonly<Record<string, string>>;
}

const anchorMetadata = movementPathsModule as unknown as
  typeof movementPathsModule &
  AnchorMetadataModule;

/** Reads a spec or run-entry list's path ids (a list may layer >1 entry). */
function pathIdsOf(specs: readonly { id: string }[]): string[] {
  return specs.map((spec) => spec.id);
}

/** The eight in-scope archetypes, in roster order. */
const ROSTER = [
  {
    name: 'Scout',
    specs: () => SCOUT_MOVEMENT_PATH,
    expectedId: 'diagonal-run',
    mode: 'free',
  },
  {
    name: 'Tank',
    specs: () => TANK_MOVEMENT_PATH,
    expectedId: 'vertical-patrol',
    mode: 'free',
  },
  {
    name: 'Phaser',
    specs: () => PHASER_MOVEMENT_PATH,
    expectedId: 'circular-orbit',
    mode: 'free',
  },
  {
    name: 'Swarm',
    specs: () => SWARM_MOVEMENT_PATH,
    expectedId: 'spiral',
    mode: 'free',
  },
  {
    name: 'Sine Waver',
    specs: () => SINEWAVER_MOVEMENT_PATH,
    expectedId: 'diagonal-wave',
    mode: 'free',
  },
  {
    name: 'Swooper',
    specs: () => SWOOPER_MOVEMENT_PATH,
    expectedId: 'swoop',
    mode: 'tethered',
  },
  {
    name: 'Looper',
    specs: () => LOOPER_MOVEMENT_PATH,
    expectedId: 'loop',
    mode: 'tethered',
  },
] as const;

/** Steps a seeded run for `frames` x 1/60 s and records its offsets. */
function recordPathOffsets(
  specs: readonly MovementPathSpec[],
  seed: number,
  frames: number,
): MovementPathOffset[] {
  const run = movementPathsModule.createMovementPathRun(
    specs as never,
    createSeededRng(seed),
  );
  const out: MovementPathOffset[] = [];
  for (let i = 0; i < frames; i++) {
    const offset = movementPathsModule.advanceMovementPath(run, 1 / 60);
    out.push({ x: offset.x, y: offset.y });
  }
  return out;
}

/** Peak-to-peak span of one axis across a recorded trace. */
function span(values: readonly number[]): number {
  return Math.max(...values) - Math.min(...values);
}

/** Number of direction reversals (local extrema) in a trace. */
function extremaCount(values: readonly number[]): number {
  let count = 0;
  for (let i = 1; i < values.length - 1; i++) {
    const before = values[i]! - values[i - 1]!;
    const after = values[i + 1]! - values[i]!;
    if (before === 0 || after === 0) continue;
    if (Math.sign(before) !== Math.sign(after)) count += 1;
  }
  return count;
}

describe('structural movement roster — eight archetypes, eight unique paths (AH-0MYAIN13C0079ZQW, test-first)', () => {
  let booted: BootedGame | null = null;

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
  });

  it('maps every in-scope archetype to its own distinct path id', () => {
    const marchId = marchClassification.MARCH_PATH_ID;
    expect(
      marchId,
      'Missing MARCH_PATH_ID in src/scenes/core/marchFormation.ts — march ' +
        'has no explicit roster path identity (AH-0MYAIN2NK006E2X0).',
    ).toBe('march');

    const rows: Array<{
      name: string;
      ids: string[];
      expectedId: string;
    }> = ROSTER.map((entry) => ({
      name: entry.name,
      ids: pathIdsOf(entry.specs()),
      expectedId: entry.expectedId,
    }));
    rows.push({ name: 'march', ids: [marchId!], expectedId: 'march' });

    expect(rows, 'the roster must hold the eight in-scope archetypes').toHaveLength(
      8,
    );
    for (const row of rows) {
      expect(
        row.ids,
        `${row.name} must default to its own single structural path`,
      ).toEqual([row.expectedId]);
    }
    const allIds = rows.flatMap((row) => row.ids);
    expect(
      new Set(allIds).size,
      `no two archetypes may share a path (got ${allIds.join(', ')})`,
    ).toBe(8);
  });

  it('classifies every archetype free or tethered consistently', () => {
    const modes = anchorMetadata.MOVEMENT_PATH_ANCHOR_MODE;
    expect(
      modes,
      'Missing MOVEMENT_PATH_ANCHOR_MODE in src/scenes/core/movementPaths.ts ' +
        '(AH-0MYAIN1MD008QCAT).',
    ).toBeDefined();
    for (const entry of ROSTER) {
      expect(
        modes![entry.expectedId],
        `${entry.name} (${entry.expectedId}) anchor mode`,
      ).toBe(entry.mode);
    }
    expect(
      marchClassification.MARCH_ANCHOR_MODE,
      'march must be explicitly classified tethered in marchFormation.ts ' +
        '(AH-0MYAIN2NK006E2X0).',
    ).toBe('tethered');
  });

  it('publishes the same free-path archetype table the bot hazard model reads (AH-0MYAIN37B0072UMH)', () => {
    // `FREE_PATH_ARCHETYPE_PATH_ID` in the shared movement seam is what the bot
    // hazard layer classifies free-path archetypes by; it must name exactly the
    // archetypes the shipped entity classes fly a free path for, on the same
    // shape id, or the bot would predict the wrong motion for an archetype.
    const archetypeKeyByName: Record<string, string> = {
      Scout: 'scout',
      Tank: 'tank',
      Phaser: 'phaser',
      Swarm: 'swarm',
      'Sine Waver': 'sine-waver',
      Swooper: 'swooper',
      Looper: 'looper',
    };
    const fromRoster = ROSTER.map((entry) => ({
      archetype: archetypeKeyByName[entry.name],
      id: entry.expectedId,
      mode: entry.mode,
    }));
    const freeInRoster = fromRoster
      .filter((row) => row.mode === 'free')
      .map((row) => ({ archetype: row.archetype, id: row.id }))
      .sort((a, b) => a.archetype.localeCompare(b.archetype));
    const published = FREE_PATH_ARCHETYPES.map((archetype) => ({
      archetype,
      id: FREE_PATH_ARCHETYPE_PATH_ID[archetype],
    })).sort((a, b) => a.archetype.localeCompare(b.archetype));

    expect(published).toEqual(freeInRoster);
    expect(published).toHaveLength(5);
  });

  it(
    'gives every free archetype a path signature plain driftX cannot produce',
    () => {
      const byArchetype = new Map<string, (typeof ROSTER)[number]>(
        ROSTER.map((entry) => [entry.expectedId, entry] as [
          string,
          (typeof ROSTER)[number],
        ]),
      );
      const offsetsFor = (expectedId: string): MovementPathOffset[] => {
        const entry = byArchetype.get(expectedId)!;
        return recordPathOffsets(entry.specs(), 11, 600);
      };
      const xsOf = (trace: MovementPathOffset[]): number[] =>
        trace.map((offset) => offset.x);
      const ysOf = (trace: MovementPathOffset[]): number[] =>
        trace.map((offset) => offset.y);

      // Scout — diagonal run: both axes travel (a plain driftX wiggle is
      // lateral only).
      const scout = offsetsFor('diagonal-run');
      expect(span(xsOf(scout)), 'Scout diagonal-run x travel').toBeGreaterThan(1);
      expect(span(ysOf(scout)), 'Scout diagonal-run y travel').toBeGreaterThan(1);

      // Tank — vertical patrol: never leaves its column, moves up and down.
      const tank = offsetsFor('vertical-patrol');
      expect(
        tank.every((offset) => offset.x === 0),
        'Tank vertical-patrol never moves laterally',
      ).toBe(true);
      expect(span(ysOf(tank)), 'Tank vertical-patrol y travel').toBeGreaterThan(
        1,
      );

      // Phaser — continuous circular orbit: constant non-zero radius.
      const phaser = offsetsFor('circular-orbit');
      const phaserRadii = phaser.map((offset) =>
        Math.hypot(offset.x, offset.y),
      );
      expect(phaserRadii[0], 'Phaser orbit radius').toBeGreaterThan(0);
      expect(
        span(phaserRadii),
        'Phaser circular-orbit radius stays constant',
      ).toBeLessThan(1e-6);

      // Swarm — tight spiral: the radius winds in and out.
      const swarm = offsetsFor('spiral');
      const swarmRadii = swarm.map((offset) => Math.hypot(offset.x, offset.y));
      const swarmPeak = Math.max(...swarmRadii);
      expect(swarmPeak, 'Swarm spiral radius').toBeGreaterThan(0);
      expect(
        span(swarmRadii) / swarmPeak,
        'Swarm spiral radius varies',
      ).toBeGreaterThan(0.05);

      // Sine Waver — diagonal wave: travels diagonally while weaving faster
      // across the travel axis.
      const sineWaver = offsetsFor('diagonal-wave');
      expect(
        span(xsOf(sineWaver)),
        'Sine Waver diagonal-wave x travel',
      ).toBeGreaterThan(1);
      expect(
        span(ysOf(sineWaver)),
        'Sine Waver diagonal-wave y travel',
      ).toBeGreaterThan(1);
      expect(
        extremaCount(ysOf(sineWaver)),
        'Sine Waver weaves across its travel axis',
      ).toBeGreaterThan(extremaCount(xsOf(sineWaver)));
    },
  );

  it('keeps tethered archetypes returning exactly to their slot', () => {
    // Tethered archetypes (march is grid-stepped and asserted in the gym
    // tests) keep their slot-anchored excursions: Swooper's swoop and
    // Looper's loop both rejoin the slot exactly each cycle.
    const modes = anchorMetadata.MOVEMENT_PATH_ANCHOR_MODE;
    expect(
      modes,
      'Missing MOVEMENT_PATH_ANCHOR_MODE in src/scenes/core/movementPaths.ts ' +
        '(AH-0MYAIN1MD008QCAT).',
    ).toBeDefined();
    for (const [name, specs] of [
      ['Swooper', SWOOPER_MOVEMENT_PATH],
      ['Looper', LOOPER_MOVEMENT_PATH],
    ] as const) {
      const entry = ROSTER.find((candidate) => candidate.name === name)!;
      expect(modes![entry.expectedId], `${name} anchor mode`).toBe('tethered');
      const trace = recordPathOffsets(specs, 5, 3600);
      const peak = Math.max(
        ...trace.map((offset) => Math.abs(offset.x) + Math.abs(offset.y)),
      );
      expect(peak, `${name} must leave its slot`).toBeGreaterThan(1);
      // Count completed cycles: a frame that was off-slot returns to an
      // exactly-zero offset (not merely near-zero, and not just an idle frame
      // before the first excursion).
      let returns = 0;
      for (let i = 1; i < trace.length; i++) {
        const before = trace[i - 1]!;
        const after = trace[i]!;
        if (before.x === 0 && before.y === 0) continue;
        if (after.x === 0 && after.y === 0) returns += 1;
      }
      expect(
        returns,
        `${name} must rejoin its slot exactly every cycle (tethered)`,
      ).toBeGreaterThanOrEqual(2);
    }
  });

  it('constructs each changed archetype with its unique default path', async () => {
    // The entity seam must attach the new default spec, not just publish the
    // constant: a reverted archetype (old path or none) fails here.
    booted = await bootScene([HarnessScene]);
    const scene = booted.scene;
    const offset = { row: 0, col: 0 };
    const settled: Array<[string, string[]]> = [
      [
        'Scout',
        pathIdsOf(new Scout(scene, { x: 0, y: 0, formationOffset: offset }).movementPathRun?.entries ?? []),
      ],
      [
        'Tank',
        pathIdsOf(new Tank(scene, { x: 0, y: 0, formationOffset: offset }).movementPathRun?.entries ?? []),
      ],
      [
        'Phaser',
        pathIdsOf(new PhaserEntity(scene, { x: 0, y: 0, formationOffset: offset }).movementPathRun?.entries ?? []),
      ],
      [
        'Swarm',
        pathIdsOf(new Swarm(scene, { x: 0, y: 0, formationOffset: offset }, 0).movementPathRun?.entries ?? []),
      ],
      [
        'Sine Waver',
        pathIdsOf(new SineWaver(scene, { x: 0, y: 0, formationOffset: offset }).movementPathRun?.entries ?? []),
      ],
      [
        'Swooper',
        pathIdsOf(new Swooper(scene, { x: 0, y: 0, formationOffset: offset }).movementPathRun?.entries ?? []),
      ],
      [
        'Looper',
        pathIdsOf(new Looper(scene, { x: 0, y: 0, formationOffset: offset }).movementPathRun?.entries ?? []),
      ],
    ];
    for (const entry of ROSTER) {
      const found = settled.find(([name]) => name === entry.name);
      expect(found, `missing entity for ${entry.name}`).toBeDefined();
      expect(
        found![1],
        `${entry.name} default movement path`,
      ).toEqual([entry.expectedId]);
    }
  });
});
