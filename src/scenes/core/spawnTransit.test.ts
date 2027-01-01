/**
 * Unit tests for the shared wormhole-transit destination seam
 * (AH-0MVRMHQC9003VDNN).
 *
 * `resolveSpawnTransitTarget` is the single definition of the rule every
 * spawn site runs: **autonomous-mover exemption → orbital live slot →
 * grid-slot/offset fallback**. It is pure — no Phaser, no scene state, no
 * mutation — so this file asserts it directly. The free-path archetypes'
 * classification as autonomous movers (AH-0MYAIN37B0072UMH) is covered at the
 * bottom of this file. The cross-scene behaviour that
 * consumes it is covered by the scene suites and the red-before parity tests
 * (`src/scenes/gym/spawnParity.test.ts`).
 *
 * @module scenes/core/spawnTransit (AH-0MVRMHQC9003VDNN)
 */

import { describe, expect, it, vi } from 'vitest';

import {
  classifySpawnTransitMover,
  resolveSpawnTransitTarget,
  type SpawnTransitEntity,
  type SpawnTransitInput,
} from './spawnTransit';
import {
  FREE_PATH_ARCHETYPE_PATH_ID,
  advanceMovementPath,
  createMovementPathRun,
  type FreePathArchetype,
  type MovementPathId,
} from './movementPaths';
import { createSeededRng } from '../../core/rng';

const BASE = { x: 100, y: 50 } as const;
const OFFSET = { row: 1, col: -2 } as const;
const SPACING_X = 30;
const SPACING_Y = 40;

/** The grid-slot fallback for {@link BASE}/{@link OFFSET}: base + offset × spacing. */
const GRID_SLOT = {
  x: BASE.x + OFFSET.col * SPACING_X,
  y: BASE.y + OFFSET.row * SPACING_Y,
} as const;

/** A plain entity with no optional capabilities. */
const plainEntity = (): SpawnTransitEntity => ({});

/** Builds a transit request, defaulting every field the resolver reads. */
function request(
  entity: SpawnTransitEntity,
  overrides: Partial<Omit<SpawnTransitInput, 'entity'>> = {},
): SpawnTransitInput {
  return {
    entity,
    transit: true,
    base: BASE,
    offset: OFFSET,
    spacingX: SPACING_X,
    spacingY: SPACING_Y,
    ...overrides,
  };
}

describe('resolveSpawnTransitTarget — the shared transit-destination rule', () => {
  it('exempts an autonomous mover from transit even when it exposes an orbital slot', () => {
    // The Raider-style autonomous entity drives its own position; a
    // destination would fight its motion, so the rule reports "spawn in
    // place" before it ever looks at the orbital seam.
    const formationSlot = vi.fn(() => ({ x: 1, y: 2 }));
    const entity: SpawnTransitEntity = {
      autonomousPositioning: true,
      formationSlot,
    };

    expect(resolveSpawnTransitTarget(request(entity))).toBeUndefined();
    expect(formationSlot).not.toHaveBeenCalled();
  });

  it('resolves a non-orbital entity to the grid slot from base + offset × spacing', () => {
    expect(resolveSpawnTransitTarget(request(plainEntity()))).toEqual(GRID_SLOT);
  });

  it('resolves an orbital entity to its live formationSlot(), not the grid slot', () => {
    const orbitalSlot = { x: 260.5, y: -70.25 };
    const formationSlot = vi.fn(() => orbitalSlot);
    const entity: SpawnTransitEntity = { formationSlot };

    const target = resolveSpawnTransitTarget(request(entity));

    expect(target).toEqual(orbitalSlot);
    // Prove the assertion distinguishes the branches: the orbital slot is
    // deliberately nowhere near the grid slot.
    expect(target).not.toEqual(GRID_SLOT);
  });

  it('passes the supplied base to formationSlot() and binds the entity as this', () => {
    const formationSlot = vi.fn(function (
      this: SpawnTransitEntity,
      _baseX: number,
      _baseY: number,
    ) {
      return { x: this === entity ? 1 : 0, y: this === entity ? 1 : 0 };
    });
    const entity: SpawnTransitEntity = { formationSlot };

    const target = resolveSpawnTransitTarget(request(entity));

    expect(formationSlot).toHaveBeenCalledWith(BASE.x, BASE.y);
    expect(target).toEqual({ x: 1, y: 1 });
  });

  it('re-resolves the live slot on every call so a moving orbit is tracked', () => {
    let phase = 0;
    const entity: SpawnTransitEntity = {
      formationSlot: () => {
        phase += 1;
        return { x: BASE.x + phase * 10, y: BASE.y };
      },
    };

    const first = resolveSpawnTransitTarget(request(entity));
    const second = resolveSpawnTransitTarget(request(entity));

    expect(first).toEqual({ x: BASE.x + 10, y: BASE.y });
    expect(second).toEqual({ x: BASE.x + 20, y: BASE.y });
    expect(second).not.toEqual(first);
  });

  it('reports no transit for an in-place spawn (no wormhole origin)', () => {
    // Boss minions are not part of the wave's wormhole entry: the site passes
    // `transit: false`, and the resolver's "spawn in place" answer must win
    // over both the orbital and the grid branches.
    const formationSlot = vi.fn(() => ({ x: 1, y: 2 }));

    expect(
      resolveSpawnTransitTarget(
        request({ formationSlot }, { transit: false }),
      ),
    ).toBeUndefined();
    expect(
      resolveSpawnTransitTarget(request(plainEntity(), { transit: false })),
    ).toBeUndefined();
    expect(formationSlot).not.toHaveBeenCalled();
  });

  it('treats the base as caller-owned: the march base and the drift base resolve identically', () => {
    // The scene owns *which* base is current (marchState when the wave is a
    // march block, the drift base otherwise); the rule only applies the
    // offset relative to whatever base it is given.
    const marchBase = { x: 240, y: 90 };
    const driftBase = { x: 240, y: 90 };
    const plain = plainEntity();

    const marchTarget = resolveSpawnTransitTarget(
      request(plain, { base: marchBase }),
    )!;
    expect(marchTarget).toEqual({
      x: marchBase.x + OFFSET.col * SPACING_X,
      y: marchBase.y + OFFSET.row * SPACING_Y,
    });
    expect(
      resolveSpawnTransitTarget(request(plain, { base: driftBase })),
    ).toEqual(marchTarget);

    // ...and tracking a moving base moves the destination by the same delta
    // (the scene's per-frame march/drift motion is followed).
    const movedBase = { x: marchBase.x + 20, y: marchBase.y + 14 };
    const moved = resolveSpawnTransitTarget(
      request(plain, { base: movedBase }),
    )!;
    expect(moved.x - marchTarget.x).toBe(20);
    expect(moved.y - marchTarget.y).toBe(14);
  });

  it('places a zero offset exactly on the base', () => {
    expect(
      resolveSpawnTransitTarget(
        request(plainEntity(), { offset: { row: 0, col: 0 } }),
      ),
    ).toEqual({ x: BASE.x, y: BASE.y });
  });

  it('never mutates the entity it reads', () => {
    const formationSlot = vi.fn(() => ({ x: 7, y: 8 }));
    const entity: SpawnTransitEntity = {
      autonomousPositioning: false,
      formationSlot,
    };
    const snapshot = { ...entity, formationSlot };

    resolveSpawnTransitTarget(request(entity));
    resolveSpawnTransitTarget(request(entity, { transit: false }));

    expect(entity).toEqual(snapshot);
    expect(Object.keys(entity).sort()).toEqual(
      Object.keys(snapshot).sort(),
    );
  });
});

// ── Free-path archetypes are autonomous movers (AH-0MYAIN37B0072UMH) ──

describe('classifySpawnTransitMover — the free-path archetypes', () => {
  /** The five free-path archetypes the epic defined, in roster order. */
  const FREE_PATH_ARCHETYPES: readonly FreePathArchetype[] = [
    'scout',
    'tank',
    'phaser',
    'swarm',
    'sine-waver',
  ];

  /** An entity flying `id`'s free path, seeded exactly like the game seeds it. */
  const freePathEntity = (id: MovementPathId, seed = 9): SpawnTransitEntity => ({
    movementPathRun: createMovementPathRun({ id }, createSeededRng(seed)),
  });

  it('covers the five archetypes the epic names, each on its own free shape', () => {
    expect(Object.keys(FREE_PATH_ARCHETYPE_PATH_ID).sort()).toEqual(
      [...FREE_PATH_ARCHETYPES].sort(),
    );
    expect(new Set(Object.values(FREE_PATH_ARCHETYPE_PATH_ID)).size).toBe(5);
  });

  it.each(FREE_PATH_ARCHETYPES)(
    'classifies %s as an autonomous mover (never a formation-slot target)',
    (archetype) => {
      const entity = freePathEntity(FREE_PATH_ARCHETYPE_PATH_ID[archetype]);

      expect(classifySpawnTransitMover(entity)).toBe('autonomous');
    },
  );

  it.each(FREE_PATH_ARCHETYPES)(
    'transits %s to its own live anchored position, not the formation grid slot',
    (archetype) => {
      const run = createMovementPathRun(
        { id: FREE_PATH_ARCHETYPE_PATH_ID[archetype] },
        createSeededRng(9),
      );
      const entity: SpawnTransitEntity = { movementPathRun: run };
      const target = resolveSpawnTransitTarget(request(entity))!;

      expect(target).toEqual({
        x: BASE.x + OFFSET.col * SPACING_X + (run.x - run.initialX),
        y: BASE.y + OFFSET.row * SPACING_Y + (run.y - run.initialY),
      });
      // The destination is the entity's own motion, not the grid slot: once the
      // seeded phase has moved off its spawn point, a slot target would pin it.
      if (run.x !== run.initialX || run.y !== run.initialY) {
        expect(target).not.toEqual(GRID_SLOT);
      }

      // Advancing the shape advances the destination by exactly the path delta,
      // so the transit tracks the entity's flight instead of a fixed slot.
      const before = { x: run.x, y: run.y };
      advanceMovementPath(run, 1 / 60);
      const next = resolveSpawnTransitTarget(request(entity))!;
      expect(next.x - target.x).toBeCloseTo(run.x - before.x, 9);
      expect(next.y - target.y).toBeCloseTo(run.y - before.y, 9);
    },
  );

  it('keeps a tethered archetype on the formation grid slot (the classification separates them)', () => {
    for (const id of ['swoop', 'loop'] as const) {
      const entity = freePathEntity(id);

      expect(classifySpawnTransitMover(entity)).toBe('slot');
      expect(resolveSpawnTransitTarget(request(entity))).toEqual(GRID_SLOT);
    }
  });

  it('still gives a Phaser (free path AND orbital seam) its own live orbital slot', () => {
    const run = createMovementPathRun(
      { id: FREE_PATH_ARCHETYPE_PATH_ID.phaser },
      createSeededRng(4),
    );
    const orbitalSlot = { x: 321, y: 123 };
    const formationSlot = vi.fn(() => orbitalSlot);
    const entity: SpawnTransitEntity = { movementPathRun: run, formationSlot };

    expect(classifySpawnTransitMover(entity)).toBe('autonomous');
    expect(resolveSpawnTransitTarget(request(entity))).toEqual(orbitalSlot);
    expect(formationSlot).toHaveBeenCalledWith(BASE.x, BASE.y);
  });

  it('reports the self-driven autonomous mover and the orbital and slot classes', () => {
    expect(classifySpawnTransitMover({ autonomousPositioning: true })).toBe(
      'autonomous',
    );
    expect(
      classifySpawnTransitMover({ formationSlot: () => ({ x: 0, y: 0 }) }),
    ).toBe('orbital');
    expect(classifySpawnTransitMover(plainEntity())).toBe('slot');
  });
});

// ── Free-path motion adds no enemy–enemy interaction (GDD §2.6) ──

describe('free-path transit adds no enemy–enemy collision (GDD §2.6)', () => {
  /**
   * GDD §2.6 — *Enemy pass-through*: enemies do not collide with or block one
   * another at any time. The free-path destination is a per-entity pure
   * function (its own run, its own anchor) with no neighbour input, so two
   * free-path enemies flying the same shape from the same anchor stay exactly
   * co-located: nothing in the shared seam repels, deflects or separates
   * them.
   */
  it.each(
    Object.entries(FREE_PATH_ARCHETYPE_PATH_ID) as ReadonlyArray<
      [FreePathArchetype, MovementPathId]
    >,
  )(
    'never separates two co-located %s enemies flying the same shape',
    (_archetype, pathId) => {
      const left: SpawnTransitEntity = {
        movementPathRun: createMovementPathRun({ id: pathId }, createSeededRng(7)),
      };
      const right: SpawnTransitEntity = {
        movementPathRun: createMovementPathRun({ id: pathId }, createSeededRng(7)),
      };

      // Overlapping bodies: any collision/separation assertion in the seam
      // would push their destinations apart on the very first call.
      const leftTarget = resolveSpawnTransitTarget(request(left))!;
      const rightTarget = resolveSpawnTransitTarget(request(right))!;
      expect(leftTarget).toEqual(rightTarget);

      // ...and they stay co-located as the shared shape advances both runs.
      advanceMovementPath(left.movementPathRun!, 1 / 60);
      advanceMovementPath(right.movementPathRun!, 1 / 60);
      expect(resolveSpawnTransitTarget(request(left))!).toEqual(
        resolveSpawnTransitTarget(request(right))!,
      );
    },
  );

  it('resolves each enemy from its own position, never from another enemy', () => {
    // A second, differently-positioned enemy must not move the first one's
    // destination: the resolver reads only the entity it is given.
    const solo: SpawnTransitEntity = {
      movementPathRun: createMovementPathRun(
        { id: FREE_PATH_ARCHETYPE_PATH_ID.scout },
        createSeededRng(3),
      ),
    };
    const alongside: SpawnTransitEntity = {
      movementPathRun: createMovementPathRun(
        { id: FREE_PATH_ARCHETYPE_PATH_ID.scout },
        createSeededRng(3),
      ),
    };
    const neighbour: SpawnTransitEntity = {
      movementPathRun: createMovementPathRun(
        { id: FREE_PATH_ARCHETYPE_PATH_ID.tank },
        createSeededRng(11),
      ),
    };

    const before = resolveSpawnTransitTarget(request(solo))!;
    // The neighbour resolves (and would be pushed around by a collision
    // system) between the two reads of the same entity.
    resolveSpawnTransitTarget(request(neighbour, { base: { x: 96, y: 54 } }));
    const after = resolveSpawnTransitTarget(request(alongside))!;

    expect(after).toEqual(before);
    expect(solo.movementPathRun!.x).toBe(solo.movementPathRun!.initialX);
  });
});
