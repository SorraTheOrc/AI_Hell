/**
 * Structural movement shapes — per-archetype gym behaviour
 * (AH-0MYAIN13C0079ZQW, **TEST-FIRST** child of epic
 * AH-0MYA3O5SQ00179KN "Enemy movement variation"; parent AC2, AC3, AC6).
 *
 * ## Why this file exists
 *
 * The unit contract in `src/scenes/core/movementPaths.structural.test.ts` pins
 * the five new `seed…/step…` pairs. This file pins what a player sees in the
 * **gym scene** that exercises each archetype: every in-scope archetype runs
 * its own structural path, the five free-path archetypes fly it anchored at
 * their spawn point (the shared formation `driftX` slide is dropped), and the
 * three tethered archetypes keep their exact slot return. Each case fails if
 * its archetype is reverted to the plain shared `driftX` oscillation (the
 * pre-change behaviour):
 *
 * - the archetype's `movementPathRun` would name the old path (or none), and
 * - the characteristic motion (diagonal travel, vertical column, circular
 *   orbit, spiral, diagonal wave) would collapse to a lateral-only slide.
 *
 * ## Red-before / green-after (the repo convention)
 *
 * Every new case was originally wrapped in Vitest's `it.fails` (cf.
 * `src/core/enemyConfig.test.ts` and `src/vfx/impactStateFeedback.test.ts`):
 * the five structural path ids and the free/tethered metadata did not exist
 * yet, so the bodies were red on pre-change HEAD while the suite stayed green.
 * **AH-0MYAIN24X003UT2E (free-path wiring) and AH-0MYAIN2NK006E2X0
 * (tethered formalisation) flipped every `it.fails` below back to a plain
 * `it`** once the shapes and wiring landed; a leftover `it.fails` then fails
 * the suite.
 *
 * ## Pinned gym contract
 *
 * | Archetype | Gym | Path id | Mode |
 * |-----------|-----|---------|------|
 * | Scout | `GymFodderEnemies` (`scout`) | `diagonal-run` | free |
 * | Tank | `GymFodderEnemies` (`tank`) | `vertical-patrol` | free |
 * | Phaser | `GymFodderEnemies` (`phaser`) | `circular-orbit` | free |
 * | Swarm | `GymFodderEnemies` (`swarm`) | `spiral` | free |
 * | Sine Waver | `GymSineWaver` | `diagonal-wave` | free |
 * | Swooper | `GymSwooper` | `swoop` | tethered |
 * | Looper | `GymLooper` | `loop` | tethered |
 * | march | `GymFodderEnemies` (`march`) | `MARCH_PATH_ID` = `march` | tethered |
 *
 * @module scenes/gym/structuralMovementGymParity.test
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import Phaser from 'phaser';

import { bootScene, type BootedGame } from '../../test/gameHarness';
import { DEFAULT_CONFIG } from '../../core/config';
import {
  DEFAULT_ENEMY_CONFIGS,
  loadEnemyConfig,
} from '../../core/enemyConfig';
import { resetConfigStore, seedConfigStore } from '../../core/configStore';
import type { MovementPathOffset } from '../core/movementPaths';
import type { MovementPathRun } from '../core/movementPaths';
import * as marchFormationModule from '../core/marchFormation';
import * as movementPathsModule from '../core/movementPaths';
import { GymFodderEnemies } from './GymFodderEnemies';
import { GymSineWaver } from './GymSineWaver';
import { GymSwooper } from './GymSwooper';
import { GymLooper } from './GymLooper';

const DT = 1 / 60;

/** Non-literal view of the not-yet-exported march classification. */
interface MarchClassificationModule {
  MARCH_PATH_ID?: string;
  MARCH_ANCHOR_MODE?: string;
}

const marchClassification = marchFormationModule as unknown as
  typeof marchFormationModule &
  MarchClassificationModule;

/** Non-literal view of the not-yet-exported free/tethered metadata. */
interface AnchorMetadataModule {
  MOVEMENT_PATH_ANCHOR_MODE?: Readonly<Record<string, string>>;
}

const anchorMetadata = movementPathsModule as unknown as
  typeof movementPathsModule &
  AnchorMetadataModule;

/** Red-first guard: the anchor metadata must exist and mark `pathId`. */
function expectAnchorMode(pathId: string, mode: 'free' | 'tethered'): void {
  const modes = anchorMetadata.MOVEMENT_PATH_ANCHOR_MODE;
  expect(
    modes,
    'Missing MOVEMENT_PATH_ANCHOR_MODE in src/scenes/core/movementPaths.ts ' +
      '(AH-0MYAIN1MD008QCAT).',
  ).toBeDefined();
  expect(modes![pathId], `${pathId} anchor mode`).toBe(mode);
}

/** The fields these behavioural probes read off a gym entity. */
interface ProbeEntity {
  x: number;
  y: number;
  movementPathRun?: MovementPathRun;
}

/** Reads an entity's grid offset through the protected-field view. */
function formationOffsetOf(entity: ProbeEntity): { row: number; col: number } {
  return (
    entity as unknown as {
      formationOffset: { row: number; col: number };
    }
  ).formationOffset;
}

/** The formation-gym surface shared by the dedicated gyms under test. */
interface FormationGymLike {
  formationEntities: readonly unknown[];
  readonly formationX: number;
  readonly formationY: number;
  tick(dt: number): void;
  finishSpawnAnimations(): void;
}

function idsOf(entity: ProbeEntity): string[] {
  return (entity.movementPathRun?.entries ?? []).map((entry) =>
    (entry as unknown as { id: string }).id,
  );
}

/** Peak-to-peak span of a numeric series. */
function span(values: readonly number[]): number {
  return Math.max(...values) - Math.min(...values);
}

/** Number of direction reversals (local extrema) in a series. */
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

interface GymSample {
  /** Path offsets recorded from the entity's run each frame. */
  offsets: MovementPathOffset[];
  /** Entity world positions each frame. */
  positions: Array<{ x: number; y: number }>;
  /** Formation base x each frame. */
  formationXs: number[];
  /** Formation base y each frame. */
  formationYs: number[];
}

/** Samples the first formation entity of `scene` for `frames` frames. */
function sampleEntity(scene: FormationGymLike, frames: number): GymSample {
  // Motion probe: suppress player auto-fire so a low-health archetype is not
  // destroyed mid-sample (which freezes its drawn position while the path run
  // keeps advancing).
  (scene as unknown as { autoFireEnabled: () => boolean }).autoFireEnabled =
    () => false;
  (scene as unknown as { setPlayerEnabled(enabled: boolean): boolean })
    .setPlayerEnabled(false);
  scene.finishSpawnAnimations();
  scene.tick(0);
  const entity = scene.formationEntities[0] as ProbeEntity;
  const offsets: MovementPathOffset[] = [];
  const positions: Array<{ x: number; y: number }> = [];
  const formationXs: number[] = [];
  const formationYs: number[] = [];
  for (let frame = 0; frame < frames; frame++) {
    scene.tick(DT);
    const run = entity.movementPathRun;
    offsets.push({ x: run?.x ?? 0, y: run?.y ?? 0 });
    positions.push({ x: entity.x, y: entity.y });
    formationXs.push(scene.formationX);
    formationYs.push(scene.formationY);
  }
  return { offsets, positions, formationXs, formationYs };
}

describe('structural movement — free-path archetypes in their gyms (AH-0MYAIN13C0079ZQW, test-first)', () => {
  let booted: BootedGame | null = null;

  beforeEach(() => {
    resetConfigStore();
    seedConfigStore(Object.values(DEFAULT_ENEMY_CONFIGS), DEFAULT_CONFIG);
  });

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    localStorage.clear();
    document.body.innerHTML = '';
  });

  /** Boots `GymFodderEnemies` with a fixed `enemyKey`. */
  async function bootFodder(key: string): Promise<GymFodderEnemies> {
    class Wrapper extends GymFodderEnemies {
      override init(_data?: { enemyKey?: string }): void {
        super.init({ enemyKey: key });
      }
    }
    Object.defineProperty(Wrapper, 'name', { value: `StructuralWrapper_${key}` });
    booted = await bootScene([Wrapper as unknown as typeof Phaser.Scene]);
    return booted.scene as unknown as GymFodderEnemies;
  }

  /** Boots a dedicated gym scene. */
  async function bootGym<T extends Phaser.Scene>(
    sceneClass: new (...args: never[]) => T,
  ): Promise<T> {
    booted = await bootScene([sceneClass as unknown as typeof Phaser.Scene]);
    return booted.scene as T;
  }

  it('Scout runs the diagonal run anchored at spawn (fails if reverted to plain driftX)', async () => {
    const scene = await bootFodder('scout');
    scene.finishSpawnAnimations();
    scene.tick(0);
    const entity = scene.formationEntities[0] as ProbeEntity;
    expect(idsOf(entity), 'Scout default path').toEqual(['diagonal-run']);

    const sample = await sampleEntity(scene, 180);
    const xs = sample.offsets.map((offset) => offset.x);
    const ys = sample.offsets.map((offset) => offset.y);
    expect(span(xs), 'diagonal run moves on x').toBeGreaterThan(1);
    expect(span(ys), 'diagonal run moves on y').toBeGreaterThan(1);

    // Anchored at spawn: the entity sits at a fixed spawn anchor plus its
    // path offset, while the formation base drifts on without it (plain
    // driftX would drag the entity along the formation base).
    expect(
      span(sample.formationXs),
      'the formation base must drift for the anchor check to mean anything',
    ).toBeGreaterThan(1);
    const anchorsX = sample.positions.map(
      (position, index) => position.x - sample.offsets[index]!.x,
    );
    const anchorsY = sample.positions.map(
      (position, index) => position.y - sample.offsets[index]!.y,
    );
    expect(span(anchorsX), 'Scout x anchor drifts with the formation').toBeLessThan(
      1e-6,
    );
    expect(span(anchorsY), 'Scout y anchor drifts with the formation').toBeLessThan(
      1e-6,
    );
  });

  it('Tank runs the vertical column patrol anchored at spawn (fails if reverted to plain driftX)', async () => {
    const scene = await bootFodder('tank');
    scene.finishSpawnAnimations();
    scene.tick(0);
    const entity = scene.formationEntities[0] as ProbeEntity;
    expect(idsOf(entity), 'Tank default path').toEqual(['vertical-patrol']);

    const sample = await sampleEntity(scene, 240);
    const xs = sample.offsets.map((offset) => offset.x);
    const ys = sample.offsets.map((offset) => offset.y);
    expect(
      xs.every((x) => x === 0),
      'vertical patrol never leaves its column',
    ).toBe(true);
    expect(span(ys), 'vertical patrol moves up and down').toBeGreaterThan(1);

    expect(span(sample.formationXs)).toBeGreaterThan(1);
    const anchorsX = sample.positions.map(
      (position, index) => position.x - sample.offsets[index]!.x,
    );
    const anchorsY = sample.positions.map(
      (position, index) => position.y - sample.offsets[index]!.y,
    );
    expect(span(anchorsX), 'Tank x anchor drifts with the formation').toBeLessThan(
      1e-6,
    );
    expect(span(anchorsY), 'Tank y anchor drifts with the formation').toBeLessThan(
      1e-6,
    );
  });

  it('Phaser runs the circular orbit anchored at spawn (fails if reverted to plain driftX)', async () => {
    const scene = await bootFodder('phaser');
    scene.finishSpawnAnimations();
    scene.tick(0);
    const entity = scene.formationEntities[0] as ProbeEntity;
    expect(idsOf(entity), 'Phaser default path').toEqual(['circular-orbit']);

    const sample = await sampleEntity(scene, 240);
    const radii = sample.offsets.map((offset) =>
      Math.hypot(offset.x, offset.y),
    );
    expect(radii[0], 'orbit radius is non-zero').toBeGreaterThan(0);
    expect(
      span(radii),
      'circular orbit holds a constant radius',
    ).toBeLessThan(1e-4);
  });

  it('Swarm runs the spiral anchored at spawn (fails if reverted to plain driftX)', async () => {
    const scene = await bootFodder('swarm');
    scene.finishSpawnAnimations();
    scene.tick(0);
    const entity = scene.formationEntities[0] as ProbeEntity;
    expect(idsOf(entity), 'Swarm default path').toEqual(['spiral']);

    const sample = await sampleEntity(scene, 360);
    const radii = sample.offsets.map((offset) =>
      Math.hypot(offset.x, offset.y),
    );
    const peak = Math.max(...radii);
    expect(peak, 'spiral radius is non-zero').toBeGreaterThan(0);
    expect(
      span(radii) / peak,
      'spiral radius winds in and out',
    ).toBeGreaterThan(0.05);
    expect(
      span(sample.offsets.map((offset) => offset.x)),
      'spiral moves on x',
    ).toBeGreaterThan(1);
    expect(
      span(sample.offsets.map((offset) => offset.y)),
      'spiral moves on y',
    ).toBeGreaterThan(1);
  });

  it('Sine Waver runs the diagonal wave anchored at spawn (fails if reverted to plain driftX)', async () => {
    const scene = await bootGym(GymSineWaver);
    (scene as unknown as { autoFireEnabled: () => boolean }).autoFireEnabled =
      () => false;
    scene.finishSpawnAnimations();
    scene.tick(0);
    const entity = scene.formationEntities[0] as ProbeEntity;
    expect(idsOf(entity), 'Sine Waver default path').toEqual(['diagonal-wave']);

    const sample = await sampleEntity(scene, 360);
    const xs = sample.offsets.map((offset) => offset.x);
    const ys = sample.offsets.map((offset) => offset.y);
    expect(span(xs), 'diagonal wave travels on x').toBeGreaterThan(1);
    expect(span(ys), 'diagonal wave travels on y').toBeGreaterThan(1);
    expect(
      extremaCount(ys),
      'the wave weaves faster than it travels',
    ).toBeGreaterThan(extremaCount(xs));

    expect(span(sample.formationXs)).toBeGreaterThan(1);
    const anchorsX = sample.positions.map(
      (position, index) => position.x - sample.offsets[index]!.x,
    );
    expect(
      span(anchorsX),
      'Sine Waver x anchor drifts with the formation',
    ).toBeLessThan(1e-6);
  });
});

describe('structural movement — tethered archetypes in their gyms (AH-0MYAIN13C0079ZQW, test-first)', () => {
  let booted: BootedGame | null = null;

  beforeEach(() => {
    resetConfigStore();
    seedConfigStore(Object.values(DEFAULT_ENEMY_CONFIGS), DEFAULT_CONFIG);
  });

  afterEach(() => {
    booted?.game.destroy(true);
    booted = null;
    localStorage.clear();
    document.body.innerHTML = '';
  });

  async function bootFodder(key: string): Promise<GymFodderEnemies> {
    class Wrapper extends GymFodderEnemies {
      override init(_data?: { enemyKey?: string }): void {
        super.init({ enemyKey: key });
      }
    }
    Object.defineProperty(Wrapper, 'name', {
      value: `StructuralTetheredWrapper_${key}`,
    });
    booted = await bootScene([Wrapper as unknown as typeof Phaser.Scene]);
    return booted.scene as unknown as GymFodderEnemies;
  }

  async function bootGym<T extends Phaser.Scene>(
    sceneClass: new (...args: never[]) => T,
  ): Promise<T> {
    booted = await bootScene([sceneClass as unknown as typeof Phaser.Scene]);
    return booted.scene as T;
  }

  it('Swooper keeps its tethered swoop excursion returning exactly to its slot', async () => {
    expectAnchorMode('swoop', 'tethered');
    const cfg = loadEnemyConfig('swooper');
    const scene = await bootGym(GymSwooper);
    scene.finishSpawnAnimations();
    scene.tick(0);
    const entity = scene.formationEntities[0] as ProbeEntity;
    expect(idsOf(entity), 'Swooper default path').toEqual(['swoop']);

    const sample = await sampleEntity(scene, 1500);
    const peak = Math.max(
      ...sample.offsets.map((offset) => Math.abs(offset.x) + Math.abs(offset.y)),
    );
    expect(peak, 'Swooper leaves its slot').toBeGreaterThan(1);

    // Every completed sortie lands back on the *exact* formation slot: the
    // offset is identically zero and the body sits on the slot to the last
    // bit (not merely near it, and not merely an idle frame).
    const offset = formationOffsetOf(entity);
    let returns = 0;
    for (let frame = 1; frame < sample.offsets.length; frame++) {
      const before = sample.offsets[frame - 1]!;
      const after = sample.offsets[frame]!;
      if (before.x === 0 && before.y === 0) continue;
      if (after.x !== 0 || after.y !== 0) continue;
      returns += 1;
      expect(sample.positions[frame]!.x).toBe(
        sample.formationXs[frame]! + offset.col * cfg.spacingX,
      );
      expect(sample.positions[frame]!.y).toBe(
        sample.formationYs[frame]! + offset.row * cfg.spacingY,
      );
    }
    expect(
      returns,
      'Swooper rejoins its slot exactly every sortie cycle',
    ).toBeGreaterThanOrEqual(2);
  });

  it('Looper keeps its tethered loop excursion returning exactly to its slot', async () => {
    expectAnchorMode('loop', 'tethered');
    const cfg = loadEnemyConfig('looper');
    const scene = await bootGym(GymLooper);
    scene.finishSpawnAnimations();
    scene.tick(0);
    const entity = scene.formationEntities[0] as ProbeEntity;
    expect(idsOf(entity), 'Looper default path').toEqual(['loop']);

    const sample = await sampleEntity(scene, 600);
    const peak = Math.max(
      ...sample.offsets.map((offset) => Math.abs(offset.x) + Math.abs(offset.y)),
    );
    expect(peak, 'Looper leaves its slot').toBeGreaterThan(1);

    // Every figure-eight cycle closes on the exact formation slot: the offset
    // is identically zero and the body sits on the slot to the last bit.
    const offset = formationOffsetOf(entity);
    let returns = 0;
    for (let frame = 1; frame < sample.offsets.length; frame++) {
      const before = sample.offsets[frame - 1]!;
      const after = sample.offsets[frame]!;
      if (before.x === 0 && before.y === 0) continue;
      if (after.x !== 0 || after.y !== 0) continue;
      returns += 1;
      expect(sample.positions[frame]!.x).toBe(
        sample.formationXs[frame]! + offset.col * cfg.spacingX,
      );
      expect(sample.positions[frame]!.y).toBe(
        sample.formationYs[frame]! + offset.row * cfg.spacingY,
      );
    }
    expect(
      returns,
      'Looper rejoins its slot exactly every loop cycle',
    ).toBeGreaterThanOrEqual(2);
  });

  it('march is classified tethered and steps its grid without a free path', async () => {
    expect(
      marchClassification.MARCH_PATH_ID,
      'Missing MARCH_PATH_ID in src/scenes/core/marchFormation.ts.',
    ).toBe('march');
    expect(
      marchClassification.MARCH_ANCHOR_MODE,
      'march must be classified tethered explicitly.',
    ).toBe('tethered');

    const cfg = loadEnemyConfig('march');
    const scene = await bootFodder('march');
    const entity = scene.formationEntities[0] as ProbeEntity;
    expect(
      idsOf(entity),
      'march rides the formation grid, not a free movement path',
    ).toEqual([]);
    expect(cfg.formationKind).toBe('march');

    // Behavioural guard (fails if march reverts to the plain `driftX` slide):
    // the block holds still between discrete steps, steps one `marchStep` at
    // the full-strength cadence, and drops one `marchDrop` on the edge
    // reversal. Plain driftX slides on every sub-step frame and never drops.
    scene.finishSpawnAnimations();
    scene.tick(0);
    const step = cfg.marchStep ?? 20;
    const drop = cfg.marchDrop ?? 14;
    const startY = scene.formationY;
    // Sample sub-step frames regardless of the phase the boot left the block
    // in: a marching block holds between steps and moves exactly one `step`
    // when a step fires, while plain driftX slides by driftSpeed × dt (2 px)
    // on every frame and never holds.
    const deltas: number[] = [];
    let previousX = scene.formationX;
    for (let i = 0; i < 40; i++) {
      scene.tick(0.1);
      deltas.push(scene.formationX - previousX);
      previousX = scene.formationX;
    }
    expect(deltas.some((delta) => delta === 0), 'march holds between steps').toBe(
      true,
    );
    const moves = deltas.filter((delta) => delta !== 0);
    expect(moves.length, 'the block steps during the window').toBeGreaterThan(0);
    for (const delta of moves) {
      expect(Math.abs(delta), 'each step is one marchStep').toBeCloseTo(step, 5);
    }

    let dropped = false;
    for (let i = 0; i < 120 && !dropped; i++) {
      scene.tick(1.0);
      dropped = scene.formationY > startY;
    }
    expect(dropped, 'march drops a row at the arena edge').toBe(true);
    expect(scene.formationY - startY).toBeCloseTo(drop, 5);

    // The member is positioned from the live march grid base + its column
    // offset (the shared body wiggle adds up to ±2 px), not a free anchor.
    const offset = formationOffsetOf(entity);
    expect(
      Math.abs(entity.x - (scene.formationX + offset.col * cfg.spacingX)),
    ).toBeLessThanOrEqual(3);
    expect(
      Math.abs(entity.y - (scene.formationY + offset.row * cfg.spacingY)),
    ).toBeLessThanOrEqual(3);
  });
});
