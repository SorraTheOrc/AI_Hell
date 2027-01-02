/**
 * Hex ring model and generator tests (AH-0MVUXC9KG008G80Y).
 *
 * These tests pin the **geometry** (ring *n* = `6 × n` hexes, clockwise ring
 * membership, adjacency) and the **generator contract** (rings are generated
 * from the war seed in any ring index, with no code change). The authored ring
 * table and CSV seeds were retired (AH-0MWLE773R001WCC2, pinned absent by
 * `src/data/hexRingSingleSource.test.ts`); here every ring is built from
 * synthetic definitions so the generator is exercised independently of the
 * bundled data — including a ring 3 that no code mentions.
 */

import { describe, expect, it } from 'vitest';

import {
  AXIAL_DIRECTIONS,
  HEX_LANDMARK_IDS,
  HEX_PERSONALITY_IDS,
  HEX_PERSONALITY_MECHANICS,
  HexRingDefinitionError,
  areNeighbours,
  createRingState,
  generateRing,
  generateSeededRing,
  hexNeighbours,
  isHexLandmarkId,
  isHexPersonalityId,
  ringCoordinates,
  ringDefinitionsFor,
  ringDepth,
  ringSize,
  ringWeaponHex,
  validateRingDefinitions,
  type HexContractDefinition,
  type HexRingDefinition,
} from './hexRing';
import { normaliseMatchupWeaponId } from './hexMatchup';
import { HANGAR_WAR_VERSION, parseHangarWarPayload } from './hangarWarStore';
import { availableWeaponIdsAtRing } from './weaponAvailability';
import { resolveHexGrant } from './captureCycle';
import { findHangarEntry } from './hangarEconomy';

/** The six ring-1 coordinates, clockwise from the eastern corner. */
const RING_ONE_COORDINATES: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [1, -1],
  [0, -1],
  [-1, 0],
  [-1, 1],
  [0, 1],
];

/**
 * Builds a complete, valid set of definitions for `ringIndex` from the ring
 * geometry: the last coordinate is the ring's weapon hex and its hardest hex.
 */
function definitionsFor(ringIndex: number): HexRingDefinition[] {
  const coordinates = ringCoordinates(ringIndex);
  return coordinates.map((coordinate, index) => {
    const weaponHex = index === coordinates.length - 1;
    return {
      id: `hex-r${ringIndex}-${index + 1}`,
      q: coordinate.q,
      r: coordinate.r,
      ringIndex,
      boss: `boss-r${ringIndex}-${index + 1}`,
      strengths: ['cannon'],
      weaknesses: ['spread'],
      grants: `grant-r${ringIndex}-${index + 1}`,
      weaponHex,
      baseAggression: weaponHex ? 9 : 1 + (index % 5),
    };
  });
}

/** A copy of `definitions` with `id` replaced at `index`. */
function withDefinition(
  definitions: readonly HexRingDefinition[],
  index: number,
  override: Partial<HexRingDefinition>,
): HexRingDefinition[] {
  return definitions.map((definition, position) =>
    position === index ? { ...definition, ...override } : definition,
  );
}

describe('ringSize', () => {
  it('applies the design rule ring n holds 6 × n hexes', () => {
    expect(ringSize(1)).toBe(6);
    expect(ringSize(2)).toBe(12);
    expect(ringSize(3)).toBe(18);
  });

  it('is total: the hangar and malformed indices are not rings', () => {
    expect(ringSize(0)).toBe(0);
    expect(ringSize(-3)).toBe(0);
    expect(ringSize(1.5)).toBe(0);
    expect(ringSize(Number.NaN)).toBe(0);
    expect(ringSize(Number.POSITIVE_INFINITY)).toBe(0);
  });
});

describe('ringDepth', () => {
  it('places the hangar at the centre and the ring offsets one step out', () => {
    expect(ringDepth(0, 0)).toBe(0);
    for (const [q, r] of RING_ONE_COORDINATES) {
      expect(ringDepth(q, r), `(${q}, ${r}) is ring 1`).toBe(1);
    }
  });

  it('matches the cube distance for ring 2 and ring 3 coordinates', () => {
    for (let ringIndex = 2; ringIndex <= 3; ringIndex++) {
      for (const coordinate of ringCoordinates(ringIndex)) {
        expect(ringDepth(coordinate.q, coordinate.r)).toBe(ringIndex);
      }
    }
  });
});

describe('ringCoordinates', () => {
  it('walks ring 1 clockwise from the eastern corner', () => {
    expect(ringCoordinates(1).map(({ q, r }) => [q, r])).toEqual(
      RING_ONE_COORDINATES.map(([q, r]) => [q, r]),
    );
  });

  it('generates 6 × n unique coordinates on the ring for rings 1–3', () => {
    for (let ringIndex = 1; ringIndex <= 3; ringIndex++) {
      const coordinates = ringCoordinates(ringIndex);
      expect(coordinates).toHaveLength(6 * ringIndex);
      const keys = coordinates.map(({ q, r }) => `${q},${r}`);
      expect(new Set(keys).size, `ring ${ringIndex} uniqueness`).toBe(
        keys.length,
      );
      for (const coordinate of coordinates) {
        expect(ringDepth(coordinate.q, coordinate.r)).toBe(ringIndex);
      }
    }
  });

  it('orders each ring as a closed cycle of adjacent hexes', () => {
    for (let ringIndex = 1; ringIndex <= 3; ringIndex++) {
      const coordinates = ringCoordinates(ringIndex);
      for (let index = 0; index < coordinates.length; index++) {
        const next = coordinates[(index + 1) % coordinates.length];
        expect(
          areNeighbours(coordinates[index], next),
          `ring ${ringIndex} step ${index}`,
        ).toBe(true);
      }
    }
  });

  it('is empty for a value that is not a ring', () => {
    expect(ringCoordinates(0)).toEqual([]);
    expect(ringCoordinates(-1)).toEqual([]);
    expect(ringCoordinates(2.5)).toEqual([]);
  });
});

describe('hexNeighbours / areNeighbours', () => {
  it('reports the six axial directions around a hex', () => {
    const neighbours = hexNeighbours({ q: 0, r: 0 });
    expect(neighbours).toHaveLength(AXIAL_DIRECTIONS.length);
    const keys = neighbours.map(({ q, r }) => `${q},${r}`);
    expect(new Set(keys).size).toBe(AXIAL_DIRECTIONS.length);
    for (const neighbour of neighbours) {
      expect(ringDepth(neighbour.q, neighbour.r)).toBe(1);
    }
  });

  it('is symmetric, exclusive and rejects non-adjacent hexes', () => {
    const a = { q: 1, r: 0 };
    const b = { q: 1, r: -1 };
    const far = { q: -1, r: 0 };
    expect(areNeighbours(a, b)).toBe(true);
    expect(areNeighbours(b, a)).toBe(true);
    expect(areNeighbours(a, far)).toBe(false);
    expect(areNeighbours(a, a)).toBe(false);
  });
});

describe('generateRing', () => {
  it('generates ring 1 (6 hexes) in clockwise geometry order', () => {
    const definitions = definitionsFor(1);
    const ring = generateRing(1, definitions);

    expect(ring.ringIndex).toBe(1);
    expect(ring.size).toBe(6);
    expect(ring.hexes).toHaveLength(6);
    expect(ring.hexes.map(({ q, r }) => [q, r])).toEqual(
      RING_ONE_COORDINATES.map(([q, r]) => [q, r]),
    );
  });

  it('generates ring 2 (12 hexes) from definitions, not hand-placed code', () => {
    const definitions = definitionsFor(2);
    const ring = generateRing(2, definitions);

    expect(ring.size).toBe(12);
    expect(new Set(ring.hexes.map((hex) => hex.id))).toEqual(
      new Set(definitions.map((hex) => hex.id)),
    );
    for (const coordinate of ringCoordinates(2)) {
      expect(
        ring.hexes.some(
          (hex) => hex.q === coordinate.q && hex.r === coordinate.r,
        ),
        `generated (${coordinate.q}, ${coordinate.r})`,
      ).toBe(true);
    }
  });

  it('generates rings 1–3 (6/12/18) from one data table with no code change', () => {
    const allDefinitions = [
      ...definitionsFor(1),
      ...definitionsFor(2),
      ...definitionsFor(3),
    ];

    expect(generateRing(1, allDefinitions).size).toBe(6);
    expect(generateRing(2, allDefinitions).size).toBe(12);
    expect(generateRing(3, allDefinitions).size).toBe(18);
  });

  it('keeps every authored intel field on the generated hex', () => {
    const definitions = definitionsFor(1);
    const ring = generateRing(1, definitions);
    for (const hex of ring.hexes) {
      const authored = definitions.find((definition) => definition.id === hex.id);
      expect(authored).toBeDefined();
      expect(hex).toEqual(authored);
    }
  });

  it('rejects a ring with no authored definitions', () => {
    expect(() => generateRing(3, definitionsFor(1))).toThrow(
      HexRingDefinitionError,
    );
    try {
      generateRing(3, definitionsFor(1));
    } catch (error) {
      const ringError = error as HexRingDefinitionError;
      expect(ringError.ringIndex).toBe(3);
      const missing = ringError.issues.filter(
        (issue) => issue.kind === 'missing-hex',
      );
      expect(missing).toHaveLength(18);
      expect(
        ringError.issues.map((issue) => issue.kind),
      ).toContain('weapon-hex-count');
      expect(ringError.message).toContain('Ring 3');
    }
  });

  it('rejects a non-ring index', () => {
    expect(() => generateRing(0, [])).toThrow(HexRingDefinitionError);
  });
});

describe('validateRingDefinitions', () => {
  it('accepts a complete ring and ignores definitions for other rings', () => {
    const combined = [...definitionsFor(1), ...definitionsFor(2)];
    expect(validateRingDefinitions(1, combined)).toEqual({
      ok: true,
      issues: [],
    });
    expect(validateRingDefinitions(2, combined).ok).toBe(true);
  });

  it('reports duplicate coordinates and the coordinate left uncovered', () => {
    const definitions = definitionsFor(1);
    const duplicated = withDefinition(definitions, 1, {
      q: definitions[0].q,
      r: definitions[0].r,
    });
    const { ok, issues } = validateRingDefinitions(1, duplicated);

    expect(ok).toBe(false);
    const kinds = issues.map((issue) => issue.kind);
    expect(kinds).toContain('duplicate-coordinate');
    expect(kinds).toContain('missing-hex');
  });

  it('reports duplicate ids', () => {
    const definitions = withDefinition(definitionsFor(1), 1, {
      id: definitionsFor(1)[0].id,
    });
    const kinds = validateRingDefinitions(1, definitions).issues.map(
      (issue) => issue.kind,
    );
    expect(kinds).toContain('duplicate-id');
  });

  it('reports a hex whose coordinates sit on another ring', () => {
    const definitions = withDefinition(definitionsFor(1), 0, { r: -2 });
    const { issues } = validateRingDefinitions(1, definitions);
    const wrongRing = issues.find((issue) => issue.kind === 'wrong-ring');
    expect(wrongRing).toBeDefined();
    expect(wrongRing!.message).toContain('ring 2');
  });

  it('requires exactly one weapon hex per ring', () => {
    const none = definitionsFor(1).map((hex) => ({ ...hex, weaponHex: false }));
    expect(
      validateRingDefinitions(1, none).issues.map((issue) => issue.kind),
    ).toContain('weapon-hex-count');

    const two = definitionsFor(1).map((hex, index) => ({
      ...hex,
      weaponHex: index === 0 || index === 1,
    }));
    expect(
      validateRingDefinitions(1, two).issues.map((issue) => issue.kind),
    ).toContain('weapon-hex-count');
  });

  it('requires the weapon hex to be strictly the ring hardest', () => {
    const definitions = definitionsFor(1);
    const weaponIndex = definitions.findIndex((hex) => hex.weaponHex);
    const weakened = withDefinition(definitions, weaponIndex, {
      baseAggression: 2,
    });
    const issue = validateRingDefinitions(1, weakened).issues.find(
      (candidate) => candidate.kind === 'weapon-hex-not-hardest',
    );
    expect(issue).toBeDefined();
    expect(issue!.hexId).toBe(definitions[weaponIndex].id);
  });

  it('reports malformed definitions instead of throwing', () => {
    const definitions = definitionsFor(1);
    const malformed = [
      ...definitions.slice(1),
      { ...definitions[0], baseAggression: -1, boss: '' },
    ];
    const { ok, issues } = validateRingDefinitions(1, malformed);
    expect(ok).toBe(false);
    const invalid = issues.filter((issue) => issue.kind === 'invalid-definition');
    expect(invalid.length).toBeGreaterThanOrEqual(2);
  });
});

/**
 * Matchup-list validation (AH-0MWL88F1G0025IQ1 tests, guard landed by
 * AH-0MWL88JJM004ORZS — Phase 1 of 5 of AH-0MWL5376H001WJFZ).
 *
 * The authored `strengths`/`weaknesses` lists are mechanically load-bearing, so
 * `validateRingDefinitions` must reject the two ways a hand-authored list can
 * silently break the rule at load time (parent AC3):
 *
 * - an entry that resolves to **no catalogue weapon** (after the shared
 *   `waveLaser` → `wave_laser` alias normalisation), and
 * - a weapon that appears in **both** lists of the **same** hex (the rule can no
 *   longer say unambiguously whether the boss resists or is weak to it).
 *
 * The tests were authored red-first under the repo's `it.fails` convention (see
 * `src/core/levelScaling.test.ts`) and flipped back to `it` when the guard
 * landed. Each failure names the offending hex id **and** the offending entry,
 * so a bad edit is actionable without re-reading the data.
 */
describe('matchup-list validation (AH-0MWL88F1G0025IQ1, TEST-FIRST)', () => {
  /**
   * The first validation issue attributed to `hexId` (the checks under test are
   * per-hex), so an unrelated issue elsewhere in the ring does not mask it.
   */
  function issueForHex(
    issues: ReturnType<typeof validateRingDefinitions>['issues'],
    hexId: string,
  ) {
    return issues.find((issue) => issue.hexId === hexId);
  }

  it(
    'rejects an authored matchup id that resolves to no catalogue weapon, naming the hex id and entry',
    () => {
      const definitions = definitionsFor(1);
      const offender = definitions[0].id;
      const bad = withDefinition(definitions, 0, {
        weaknesses: ['not-a-catalogue-weapon'],
      });

      const { ok, issues } = validateRingDefinitions(1, bad);

      expect(ok).toBe(false);
      const issue = issueForHex(issues, offender);
      expect(issue).toBeDefined();
      expect(issue!.message).toContain(offender);
      expect(issue!.message).toContain('not-a-catalogue-weapon');
      // Fails loudly at load: generating the ring throws, naming both the hex
      // id and the offending entry in the error message.
      expect(() => generateRing(1, bad)).toThrow(offender);
      expect(() => generateRing(1, bad)).toThrow('not-a-catalogue-weapon');
    },
  );

  it(
    'rejects a weapon authored in both lists of the same hex, naming the hex id and entry',
    () => {
      // `nova` is a real, ring-2 catalogue weapon, so on a ring-2 hex only the
      // same-hex overlap (not the unknown-id or ring-availability rule) can
      // reject this ring.
      const ringTwo = definitionsFor(2);
      const offender = ringTwo[0].id;
      const bad = withDefinition(ringTwo, 0, {
        strengths: ['nova'],
        weaknesses: ['nova'],
      });

      const { ok, issues } = validateRingDefinitions(2, bad);

      expect(ok).toBe(false);
      const issue = issueForHex(issues, offender);
      expect(issue).toBeDefined();
      expect(issue!.message).toContain(offender);
      expect(issue!.message).toContain('nova');
      // Fails loudly at load: generating the ring throws, naming both the hex
      // id and the offending entry in the error message.
      expect(() => generateRing(2, bad)).toThrow(offender);
      expect(() => generateRing(2, bad)).toThrow('nova');
    },
  );
});

/**
 * Matchup weapon availability (AH-0MXC4LAS70023RD3).
 *
 * A boss's authored strength/weakness names are only actionable when the
 * player can field them at that hex's ring, so `validateRingDefinitions`
 * rejects a matchup entry naming a weapon that is not available at the hex's
 * ring (always-mounted `cannon`, or a purchasable weapon unlocked at or below
 * that ring).
 */
describe('matchup weapon availability (AH-0MXC4LAS70023RD3)', () => {
  it('rejects a ring-1 hex naming a ring-2-only weapon, naming the hex, entry and unlock ring', () => {
    const definitions = withDefinition(definitionsFor(1), 0, {
      weaknesses: ['nova'],
    });
    const offender = definitions[0];

    const { ok, issues } = validateRingDefinitions(1, definitions);

    expect(ok).toBe(false);
    const issue = issues.find(
      (candidate) =>
        candidate.kind === 'matchup-weapon-not-available' &&
        candidate.hexId === offender.id,
    );
    expect(issue).toBeDefined();
    expect(issue!.message).toContain(offender.id);
    expect(issue!.message).toContain('nova');
    // The message also names the ring the weapon becomes available at.
    expect(issue!.message).toContain('ring 2');
    // Fails loudly at load.
    expect(() => generateRing(1, definitions)).toThrow(HexRingDefinitionError);
    expect(() => generateRing(1, definitions)).toThrow('nova');
  });

  it('rejects a ring-2-only weapon in either list of a ring-1 hex', () => {
    for (const [field, weapon] of [
      ['strengths', 'arc'],
      ['weaknesses', 'mortar'],
    ] as const) {
      const definitions = withDefinition(definitionsFor(1), 2, {
        [field]: [weapon],
      });
      const issue = validateRingDefinitions(1, definitions).issues.find(
        (candidate) =>
          candidate.kind === 'matchup-weapon-not-available' &&
          candidate.hexId === definitions[2].id,
      );
      expect(issue, `${field}: ${weapon}`).toBeDefined();
      expect(issue!.message).toContain(weapon);
    }
  });

  it('accepts a ring-2 hex naming a ring-1 weapon', () => {
    const definitions = withDefinition(definitionsFor(2), 0, {
      weaknesses: ['spread'],
    });
    expect(validateRingDefinitions(2, definitions)).toEqual({
      ok: true,
      issues: [],
    });
  });

  it('accepts the always-mounted cannon at every ring', () => {
    for (const ringIndex of [1, 2, 3]) {
      const definitions = withDefinition(definitionsFor(ringIndex), 0, {
        strengths: ['cannon'],
      });
      expect(
        validateRingDefinitions(ringIndex, definitions),
        `ring ${ringIndex}`,
      ).toEqual({ ok: true, issues: [] });
    }
  });

  it('generated rings across many seeds publish only weapons available at their ring', () => {
    const seeds = [1, 2, 3, 7, 42, 4242, 99_983, 1_234_567];
    const ringIndices = [1, 2, 3, 5, 8];
    for (const seed of seeds) {
      for (const ringIndex of ringIndices) {
        const definitions = ringDefinitionsFor(seed, ringIndex);
        const available = availableWeaponIdsAtRing(ringIndex);
        for (const definition of definitions) {
          for (const weapon of [
            ...definition.strengths,
            ...definition.weaknesses,
          ]) {
            const id = normaliseMatchupWeaponId(weapon);
            expect(
              id !== null && available.has(id),
              `seed ${seed} ring ${ringIndex} ${definition.id}: ${weapon}`,
            ).toBe(true);
          }
        }
        const { ok, issues } = validateRingDefinitions(ringIndex, definitions);
        expect(
          issues.filter(
            (issue) => issue.kind === 'matchup-weapon-not-available',
          ),
          `seed ${seed} ring ${ringIndex}`,
        ).toEqual([]);
        expect(ok, `seed ${seed} ring ${ringIndex}`).toBe(true);
      }
    }
  });
});

describe('hex variety vocabulary (AH-0MVWZYQN8007SXIG)', () => {
  /** A valid ring-1 contract: an objective and a positive salvage bonus. */
  const SAMPLE_CONTRACT: HexContractDefinition = Object.freeze({
    objective: 'Break the siege line and take the hex',
    bonusSalvage: 120,
    bonusCores: 1,
  });

  /** Issue kinds reported for `definitions`, so a test reads one list. */
  function issueKinds(
    definitions: readonly HexRingDefinition[],
  ): readonly string[] {
    return validateRingDefinitions(1, definitions).issues.map(
      (issue) => issue.kind,
    );
  }

  it('publishes the bounded personality vocabulary, with exactly the two mechanics', () => {
    expect([...HEX_PERSONALITY_IDS]).toEqual([
      'sentinel',
      'berserker',
      'tempest',
      'nebula',
      'summoner',
    ]);
    // Q1 = b caps the shared combat mechanics at the design's two reference
    // examples, so the shared core can never grow an unbounded mechanic set.
    expect([...HEX_PERSONALITY_MECHANICS]).toEqual(['nebula', 'summoner']);
    for (const mechanic of HEX_PERSONALITY_MECHANICS) {
      expect(isHexPersonalityId(mechanic)).toBe(true);
    }
    // The two-pass `fortress` landmark was retired (AH-0MY058T11009BCYE): the
    // vocabulary is the `cache` set-piece alone.
    expect([...HEX_LANDMARK_IDS]).toEqual(['cache']);
  });

  it('accepts every authored personality id on an otherwise valid ring', () => {
    for (const personality of HEX_PERSONALITY_IDS) {
      const definitions = withDefinition(definitionsFor(1), 0, { personality });
      expect(
        validateRingDefinitions(1, definitions),
        `${personality} is an authored personality`,
      ).toEqual({ ok: true, issues: [] });
    }
  });

  it('accepts an optional contract and the cache landmark on a ring', () => {
    const withVariety = [
      { personality: 'nebula' as const, contract: SAMPLE_CONTRACT },
      { contract: SAMPLE_CONTRACT },
      { landmark: 'cache' as const },
    ];
    let definitions = definitionsFor(1);
    withVariety.forEach((override, index) => {
      definitions = withDefinition(definitions, index, override);
    });
    expect(validateRingDefinitions(1, definitions)).toEqual({
      ok: true,
      issues: [],
    });
  });

  it('rejects an unknown personality id loudly', () => {
    const definitions = withDefinition(definitionsFor(1), 0, {
      personality: 'sneaky' as never,
    });
    const issues = validateRingDefinitions(1, definitions).issues;
    const unknown = issues.find(
      (issue) => issue.kind === 'unknown-personality',
    );
    expect(unknown).toBeDefined();
    expect(unknown!.hexId).toBe(definitions[0].id);
    expect(unknown!.message).toContain('sneaky');
  });

  it('rejects a malformed contract instead of repairing it', () => {
    const malformed: unknown[] = [
      'not a contract',
      { bonusSalvage: 10, bonusCores: 1 },
      { objective: '   ', bonusSalvage: 10, bonusCores: 1 },
      { objective: 'no reward', bonusSalvage: 0, bonusCores: 0 },
      { objective: 'negative', bonusSalvage: -5, bonusCores: 1 },
      { objective: 'fractional', bonusSalvage: 1.5, bonusCores: 1 },
      { objective: 'bad cores', bonusSalvage: 10, bonusCores: '1' },
    ];
    for (const contract of malformed) {
      const definitions = withDefinition(definitionsFor(1), 0, {
        contract: contract as HexContractDefinition,
      });
      expect(
        issueKinds(definitions),
        `contract ${JSON.stringify(contract)} is rejected`,
      ).toContain('invalid-contract');
    }
  });

  it('rejects an unknown landmark id, the retired `fortress` included', () => {
    for (const landmark of ['tower', 'fortress']) {
      const definitions = withDefinition(definitionsFor(1), 0, {
        landmark: landmark as never,
      });
      const issue = validateRingDefinitions(1, definitions).issues.find(
        (candidate) => candidate.kind === 'invalid-landmark',
      );
      expect(issue, `${landmark} is not a landmark id`).toBeDefined();
      expect(issue!.hexId).toBe(definitions[0].id);
    }
  });

  it('rejects a cache landmark on the ring weapon hex', () => {
    const definitions = definitionsFor(1);
    const weaponIndex = definitions.findIndex((hex) => hex.weaponHex);
    const cacheWeaponHex = withDefinition(definitions, weaponIndex, {
      landmark: 'cache',
    });
    const issue = validateRingDefinitions(1, cacheWeaponHex).issues.find(
      (candidate) => candidate.kind === 'landmark-weapon-hex',
    );
    expect(issue).toBeDefined();
    expect(issue!.hexId).toBe(definitions[weaponIndex].id);
  });

  it('rejects a second landmark of the same kind on one ring', () => {
    let definitions = withDefinition(definitionsFor(1), 0, {
      landmark: 'cache',
    });
    definitions = withDefinition(definitions, 1, { landmark: 'cache' });
    const issue = validateRingDefinitions(1, definitions).issues.find(
      (candidate) => candidate.kind === 'duplicate-landmark',
    );
    expect(issue).toBeDefined();
    expect(issue!.hexId).toBe(definitions[1].id);
    expect(issue!.message).toContain(definitions[0].id);
  });

  it('keeps a variety-free ring valid (rings 1 and 2 stay backward compatible)', () => {
    for (const ringIndex of [1, 2]) {
      const definitions = definitionsFor(ringIndex);
      expect(validateRingDefinitions(ringIndex, definitions)).toEqual({
        ok: true,
        issues: [],
      });
    }
  });

  it('recognises authored ids through its guards', () => {
    expect(isHexPersonalityId('nebula')).toBe(true);
    expect(isHexPersonalityId('Nebula')).toBe(false);
    expect(isHexPersonalityId(undefined)).toBe(false);
    expect(isHexLandmarkId('cache')).toBe(true);
    // The retired two-pass landmark is not a landmark any more (AC1).
    expect(isHexLandmarkId('fortress')).toBe(false);
    expect(isHexLandmarkId('tower')).toBe(false);
  });
});

describe('createRingState', () => {
  it('starts every hex unheld at its authored aggression', () => {
    const definitions = definitionsFor(2);
    const state = createRingState(2, definitions);

    expect(state.ringIndex).toBe(2);
    expect(state.hexes).toHaveLength(12);
    expect(state.hexes.map((hex) => ({ id: hex.id, q: hex.q, r: hex.r }))).toEqual(
      generateRing(2, definitions).hexes.map(({ id, q, r }) => ({ id, q, r })),
    );
    for (const hex of state.hexes) {
      const authored = definitions.find(
        (definition) => definition.id === hex.id,
      )!;
      expect(hex.held).toBe(false);
      expect(hex.aggression).toBe(authored.baseAggression);
      expect(hex.defender).toBeNull();
      expect(hex.bossDefeated).toBe(false);
      expect(hex.grantedWeapon).toBeNull();
    }
  });

  it('refuses to build a ring from malformed definitions that claim the ring', () => {
    // Ring 1 is claimed but only two of its six hexes are described.
    expect(() => createRingState(1, definitionsFor(1).slice(0, 2))).toThrow(
      HexRingDefinitionError,
    );
  });

  it('generates a positive ring beyond the authored table from the seed', () => {
    const seed = 4242;
    const state = createRingState(3, [], seed);

    expect(state.ringIndex).toBe(3);
    expect(state.hexes).toHaveLength(18);
    expect(state.hexes.map((hex) => ({ id: hex.id, q: hex.q, r: hex.r }))).toEqual(
      ringDefinitionsFor(seed, 3).map(({ id, q, r }) => ({ id, q, r })),
    );
    for (const hex of state.hexes) {
      const definition = ringDefinitionsFor(seed, 3).find(
        (entry) => entry.id === hex.id,
      )!;
      expect(hex.held).toBe(false);
      expect(hex.aggression).toBe(definition.baseAggression);
      expect(hex.defender).toBeNull();
      expect(hex.bossDefeated).toBe(false);
      expect(hex.grantedWeapon).toBeNull();
    }
  });

  it('degrades safely for a non-positive or corrupt ring index instead of throwing', () => {
    for (const corrupt of [0, -1, 2.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() =>
        createRingState(corrupt as number, definitionsFor(1)),
      ).not.toThrow();
      expect(createRingState(corrupt as number, definitionsFor(1))).toEqual({
        ringIndex: 1,
        hexes: [],
      });
    }
  });
});

/**
 * Seeded mineral-richness generation and save migration (AH-0MXH1A9B500170MA,
 * parent AH-0MXDY2SPZ000MM62).
 *
 * **TEST-FIRST.** These cases are authored before
 * `src/core/hangarWar/hexRichness.ts` exists, wrapped in Vitest's `it.fails`
 * (the repo's red-before/green-after convention — see
 * `src/core/hangarWar/hexRichness.test.ts`). The implementation item
 * **AH-0MXH1AAV40085NB3** creates the module, assigns the rating in
 * `createRingState` and parses it in the store, then **flips every `it.fails`
 * here back to a plain `it`**. A leftover `it.fails` then fails the suite.
 *
 * Contract pinned here:
 *
 * - `createRingState` gives every hex it builds exactly one rating from
 *   `richnessFor(seed, ringIndex, hex.id)` — both the seeded generated ring and
 *   the explicit-definitions ring built with a seed.
 * - A stored hex with no rating field (an old save) reads as `low` through
 *   `mineralRichnessFor`, the field stays absent (field-presence migration) and
 *   `HANGAR_WAR_VERSION` does not bump.
 * - A stored valid rating survives a save round-trip; an unusable stored rating
 *   resolves to `low` instead of failing the load.
 */
describe('createRingState — mineral richness (AH-0MXH1A9B500170MA, TEST-FIRST)', () => {
  const RICHNESS_IDS = ['high', 'medium', 'low'] as const;
  type MineralRichness = (typeof RICHNESS_IDS)[number];

  /** The `hexRichness.ts` surface these cases pin (not yet present). */
  interface HexRichnessContract {
    mineralRichnessFor?: (value: unknown) => MineralRichness;
    richnessFor?: (
      seed: number,
      ringIndex: number,
      hexId: string,
    ) => MineralRichness;
  }

  /**
   * Non-literal specifier so TypeScript does not resolve the (not yet existing)
   * module at type-check time.
   */
  const HEX_RICHNESS_MODULE = './hexRichness';

  /** Loads `./hexRichness`; throws (=> expected red) while it is absent. */
  async function loadHexRichness(): Promise<HexRichnessContract> {
    return (await import(HEX_RICHNESS_MODULE)) as unknown as HexRichnessContract;
  }

  /** Fails with the missing export named when `richnessFor` is absent. */
  function requireRichnessFor(
    contract: HexRichnessContract,
  ): (seed: number, ringIndex: number, hexId: string) => MineralRichness {
    const generate = contract.richnessFor;
    if (typeof generate !== 'function') {
      throw new Error(
        'Missing richnessFor(seed, ringIndex, hexId) in ' +
          'src/core/hangarWar/hexRichness.ts — the seeded richness generator ' +
          'does not exist yet.',
      );
    }
    return generate.bind(contract);
  }

  /** Fails with the missing export named when `mineralRichnessFor` is absent. */
  function requireNormaliser(
    contract: HexRichnessContract,
  ): (value: unknown) => MineralRichness {
    const resolve = contract.mineralRichnessFor;
    if (typeof resolve !== 'function') {
      throw new Error(
        'Missing mineralRichnessFor(value) in src/core/hangarWar/hexRichness.ts ' +
          '— the total richness normaliser does not exist yet.',
      );
    }
    return resolve.bind(contract);
  }

  /** The stored (or parsed) rating, read loosely while the field is new. */
  function ratingOf(hex: unknown): unknown {
    return (hex as { richness?: unknown }).richness;
  }

  /** A raw stored hex as an old save wrote it — no rating field. */
  function storedHex(
    overrides: Record<string, unknown> = {},
  ): Record<string, unknown> {
    return {
      id: 'hex-1',
      q: 1,
      r: 0,
      held: false,
      aggression: 2,
      defender: null,
      bossDefeated: false,
      grantedWeapon: null,
      ...overrides,
    };
  }

  /** A raw stored payload carrying `hexes` under ring 1. */
  function storedPayload(
    hexes: Array<Record<string, unknown>>,
  ): Record<string, unknown> {
    return {
      version: HANGAR_WAR_VERSION,
      seed: 123,
      hangar: {
        bankedMinerals: 0,
        bankedCores: 0,
        unlockedHulls: ['hull-1'],
        unlockedWeapons: [],
        ownedModifiers: [],
        activeHull: 'hull-1',
        activeLoadout: { startingWeapons: [], modifiers: [] },
      },
      ring: { ringIndex: 1, hexes },
      pendingAttacks: [],
    };
  }

  it.fails(
    'gives every hex of a generated ring exactly one seeded rating',
    async () => {
      const richnessFor = requireRichnessFor(await loadHexRichness());

      for (const seed of [7, 123, 4242, 987654321]) {
        for (const ringIndex of [1, 2, 3]) {
          const state = createRingState(ringIndex, [], seed);
          expect(state.hexes.length, `ring ${ringIndex} size`).toBe(
            ringSize(ringIndex),
          );
          for (const hex of state.hexes) {
            const rating = ratingOf(hex);
            expect(
              RICHNESS_IDS,
              `${hex.id} carries exactly one vocabulary rating`,
            ).toContain(rating);
            expect(rating, `${hex.id} rating is the seeded draw`).toBe(
              richnessFor(seed, ringIndex, hex.id),
            );
          }
        }
      }
    },
  );

  it.fails(
    'gives every hex of an explicit-definitions ring built with a seed its seeded rating',
    async () => {
      const richnessFor = requireRichnessFor(await loadHexRichness());
      const seed = 4242;
      const state = createRingState(2, definitionsFor(2), seed);

      expect(state.hexes.length).toBe(ringSize(2));
      for (const hex of state.hexes) {
        expect(ratingOf(hex), `${hex.id} rating`).toBe(
          richnessFor(seed, 2, hex.id),
        );
      }
    },
  );

  it.fails(
    'reads a stored hex with no rating field as low, with no schema-version bump',
    async () => {
      const normalise = requireNormaliser(await loadHexRichness());

      // Save compatibility: no schema-version bump (parent AC12).
      expect(HANGAR_WAR_VERSION).toBe(1);

      const loaded = parseHangarWarPayload(
        storedPayload([storedHex(), storedHex({ id: 'hex-2', q: 0, r: 1 })]),
      );
      expect(loaded).not.toBeNull();
      expect(loaded!.version).toBe(HANGAR_WAR_VERSION);
      expect(loaded!.ring.hexes).toHaveLength(2);
      for (const hex of loaded!.ring.hexes) {
        // Field-presence migration: an absent field stays absent, never
        // back-filled, and reads as the lowest band.
        expect('richness' in hex, `${hex.id} has no stored rating`).toBe(false);
        expect(
          normalise(ratingOf(hex)),
          `${hex.id} reads as low`,
        ).toBe('low');
      }
    },
  );

  it.fails(
    'preserves a stored rating across a save round-trip and degrades an unusable one to low',
    async () => {
      const normalise = requireNormaliser(await loadHexRichness());

      const loaded = parseHangarWarPayload(
        storedPayload([
          storedHex({ id: 'hex-high', richness: 'high' }),
          storedHex({ id: 'hex-medium', q: 0, r: 1, richness: 'medium' }),
          storedHex({ id: 'hex-bogus', q: -1, r: 0, richness: 'ultra' }),
        ]),
      );
      expect(loaded).not.toBeNull();
      expect(loaded!.version).toBe(HANGAR_WAR_VERSION);
      expect(loaded!.ring.hexes).toHaveLength(3);

      expect(ratingOf(loaded!.ring.hexes[0])).toBe('high');
      expect(ratingOf(loaded!.ring.hexes[1])).toBe('medium');
      expect(normalise(ratingOf(loaded!.ring.hexes[2]))).toBe('low');

      // Parsing the migrated payload again keeps the valid ratings (field
      // presence, no version increment).
      const reparsed = parseHangarWarPayload(loaded);
      expect(reparsed).not.toBeNull();
      expect(reparsed!.version).toBe(HANGAR_WAR_VERSION);
      expect(ratingOf(reparsed!.ring.hexes[0])).toBe('high');
      expect(ratingOf(reparsed!.ring.hexes[1])).toBe('medium');
      expect(normalise(ratingOf(reparsed!.ring.hexes[2]))).toBe('low');
    },
  );
});

/**
 * The ring's weapon-hex lookup (AH-0MWLE79AF0014AHJ): one pure helper over the
 * seed-aware generator so the gym and the game resolve "the ring's weapon hex"
 * from the same source instead of a hard-coded fixture id.
 */
describe('ringWeaponHex (AH-0MWLE79AF0014AHJ)', () => {
  it('returns the generator’s single weapon hex for a seed and ring index', () => {
    for (const seed of [1, 4242, 994_383]) {
      for (const ringIndex of [1, 2, 3, 7]) {
        const definitions = ringDefinitionsFor(seed, ringIndex);
        const weaponHexes = definitions.filter((hex) => hex.weaponHex);
        expect(weaponHexes).toHaveLength(1);
        expect(ringWeaponHex(seed, ringIndex)).toEqual(weaponHexes[0]);
      }
    }
  });

  it('is deterministic for the same (seed, ringIndex)', () => {
    expect(ringWeaponHex(4242, 2)).toEqual(ringWeaponHex(4242, 2));
  });

  it('is total: an invalid ring index resolves to undefined instead of throwing', () => {
    for (const invalid of [0, -1, 2.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => ringWeaponHex(1, invalid as number)).not.toThrow();
      expect(ringWeaponHex(1, invalid as number)).toBeUndefined();
    }
  });

  it('tracks the seed: distinct seeds can put the weapon hex on different ids', () => {
    const ids = new Set(
      [1, 2, 3, 4, 5, 6, 7, 8].map((seed) => ringWeaponHex(seed, 1)?.id),
    );
    expect(ids.size).toBeGreaterThan(1);
  });
});

/**
 * Generated-ring invariants and grant economy across many seeds
 * (AH-0MWLE79AF0014AHJ AC1): the generator's invariant validation and grant
 * resolution must hold for every seed and large ring index, not just the one
 * fixture.
 */
describe('generated-ring invariants and grant economy across many seeds (AH-0MWLE79AF0014AHJ)', () => {
  it('validates every generated ring across many seeds and large ring indices', () => {
    const seeds = [1, 2, 3, 7, 42, 4242, 99_983, 1_234_567];
    const ringIndices = [1, 2, 3, 5, 8, 13, 21];
    for (const seed of seeds) {
      for (const ringIndex of ringIndices) {
        const ring = generateSeededRing(seed, ringIndex);
        const { ok, issues } = validateRingDefinitions(ringIndex, ring.hexes);
        expect(issues, `seed ${seed} ring ${ringIndex}`).toEqual([]);
        expect(ok, `seed ${seed} ring ${ringIndex}`).toBe(true);
        expect(ring.hexes, `seed ${seed} ring ${ringIndex} size`).toHaveLength(
          ringSize(ringIndex),
        );
        expect(
          ring.hexes.filter((hex) => hex.weaponHex),
          `seed ${seed} ring ${ringIndex} weapon hexes`,
        ).toHaveLength(1);
        expect(
          ring.hexes.filter((hex) => hex.isSpecialMission === true),
          `seed ${seed} ring ${ringIndex} special mission hexes`,
        ).toHaveLength(1);
        expect(
          new Set(ring.hexes.map((hex) => hex.id)).size,
          `seed ${seed} ring ${ringIndex} unique ids`,
        ).toBe(ring.hexes.length);
        expect(
          new Set(ring.hexes.map((hex) => `${hex.q},${hex.r}`)).size,
          `seed ${seed} ring ${ringIndex} unique coordinates`,
        ).toBe(ring.hexes.length);
      }
    }
  });

  it('resolves every generated grant to a catalogue entry with a matching kind', () => {
    for (let seed = 1; seed <= 12; seed += 1) {
      for (const ringIndex of [1, 2, 3, 6, 12]) {
        const ring = generateSeededRing(seed, ringIndex);
        for (const hex of ring.hexes) {
          const grant = resolveHexGrant(hex.grants);
          expect(
            grant,
            `seed ${seed} ring ${ringIndex} hex ${hex.id} grant ${hex.grants}`,
          ).not.toBeNull();
          const entry = findHangarEntry(grant!.entryId);
          expect(
            entry,
            `seed ${seed} ring ${ringIndex} hex ${hex.id} grant entry`,
          ).not.toBeNull();
          expect(
            grant!.kind,
            `seed ${seed} ring ${ringIndex} hex ${hex.id} grant kind`,
          ).toBe(entry!.kind);
        }
      }
    }
  });
});
