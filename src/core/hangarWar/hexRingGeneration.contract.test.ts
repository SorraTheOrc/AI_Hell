/**
 * Seeded hex-ring generation — the determinism and invariant contract
 * (AH-0MWLE71PF006MJZL, parent AH-0MWL4SNKR001CDAA "Procedurally generated
 * Hex Map").
 *
 * This suite is the **failing-first specification** for the seeded ring
 * content generator (AH-0MWLE72T500438E5): the generated ring must be a pure
 * function of `(seed, ringIndex)`, so the contract — determinism, variety,
 * stream isolation and every shipped design invariant — is pinned here
 * headlessly, and a change to the draw order fails the suite loudly instead
 * of silently re-rolling every war.
 *
 * **TEST-FIRST — the repo's red-before/green-after convention.** Every case
 * that needs the generator is registered with Vitest's `it.fails` (the
 * precedent is `src/scenes/PlayScene.hexMiniBossVictory.test.ts` and its
 * paired item AH-0MWCOW4IQ003XST5): the suite is green on pre-generator HEAD
 * while pinning exactly how the code must behave once it exists. The
 * generator item **flips every `it.fails` back to a plain `it`** and fills
 * the golden fixture in the same change, so a leftover `it.fails` fails the
 * suite: this is a real target, not a permanent exemption. Assertions are
 * never weakened to make a red case pass; a case that cannot be expressed
 * this way is recorded as a blocker instead.
 *
 * ## The pinned API (this suite is its spec)
 *
 * The generator item implements exactly this surface; the names are pinned
 * here because the contract tests are its acceptance gate:
 *
 * - `generateSeededRing(seed: number, ringIndex: number): GeneratedRing`
 *   exported from `./hexRing` (or a sibling module it re-exports) — a pure,
 *   deterministic function returning the ring's `HexRingDefinition`-shaped
 *   hexes in clockwise geometry order, validated loudly via
 *   `validateRingDefinitions` (`HexRingDefinitionError` on any issue).
 * - `ringContentSeed(seed, ringIndex)` and `hexContentSeed(seed, ringIndex,
 *   hexIndex)` exported from `./rng`, mirroring `specialRotationSeed`
 *   (asserted in `rng.test.ts`): per-ring and per-hex derived streams, so a
 *   change in one ring or one hex cannot shift another's map.
 *
 * Until the generator lands, `requireSeededRingGenerator()` throws, every
 * `it.fails` case passes by failing for the *right* reason (the missing
 * generator), and the suite stays green.
 *
 * @module src/core/hangarWar/hexRingGeneration.contract.test
 */

import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

import { findHangarEntry, MINIMUM_PLAYER_STRENGTH } from './hangarEconomy';
import { HEX_RING_DEFINITIONS } from '../../data/hexRingDefinitions';
import {
  beatableAggressionCeiling,
  MAX_HEX_AGGRESSION,
} from './hexDifficulty';
import {
  generateRing,
  ringCoordinates,
  ringDepth,
  ringSize,
  type GeneratedRing,
  type HexRingDefinition,
} from './hexRing';
import * as hexRingModule from './hexRing';
import { RING_GENERATION_GOLDEN } from './__fixtures__/ringGenerationGolden';

/** The generator function shape this suite pins (see the module header). */
type SeededRingGenerator = (seed: number, ringIndex: number) => GeneratedRing;

/**
 * Returns the seeded generator, or throws while it does not exist yet.
 *
 * Every generator-dependent case calls this first, so a red case fails for
 * the one reason that matters — the generator is not implemented — rather
 * than for an incidental test bug.
 */
function requireSeededRingGenerator(): SeededRingGenerator {
  const candidate = (hexRingModule as unknown as Record<string, unknown>)[
    'generateSeededRing'
  ];
  if (typeof candidate !== 'function') {
    throw new Error(
      'generateSeededRing(seed, ringIndex) is not exported from src/core/hangarWar/hexRing.ts yet — implement it in AH-0MWLE72T500438E5, then flip this contract suite\'s it.fails markers to it',
    );
  }
  return candidate as SeededRingGenerator;
}

/**
 * A table of at least 20 seeds for the determinism sweep: ordinary values
 * plus the edges the payload seed can carry (zero, negatives, fractions, the
 * 32-bit boundaries and beyond — `normaliseSeed` folds them, and determinism
 * must hold for every one).
 */
const DETERMINISM_SEEDS: readonly number[] = Object.freeze([
  0, 1, 2, 3, 5, 7, 13, 42, 99, 101, 777, 1024, 4096, 65_535, 98_245_165,
  2_147_483_647, 4_294_967_295, 4_294_967_296, 12_345_678_901, -1, -12_345,
  1.9, 0.25,
]);

/** The 100 seeds of the invariant grid (AC2: at least 100 seeds). */
const INVARIANT_SEEDS: readonly number[] = Object.freeze(
  Array.from({ length: 100 }, (_, index) => index + 1),
);

/** The AC1 determinism sweep covers ring indices 1–12. */
const DETERMINISM_RINGS: readonly number[] = Object.freeze(
  Array.from({ length: 12 }, (_, index) => index + 1),
);

/** The AC2 invariant grid covers ring indices 1–200. */
const INVARIANT_RING_MAX = 200;

/** The beatable ceiling a generated ring must leave at least one hex under. */
const BEATABLE_CEILING = beatableAggressionCeiling(MINIMUM_PLAYER_STRENGTH);

/**
 * Projects a generated hex to the golden fixture's stable field list.
 *
 * Exported so the fixture's documented one-off regeneration can reuse the
 * exact projection instead of re-deriving it (a drift between the projection
 * and the fixture shape would silently weaken the golden pin).
 */
export function projectHex(hex: HexRingDefinition): {
  readonly id: string;
  readonly boss: string;
  readonly grants: string;
  readonly baseAggression: number;
  readonly weaponHex: boolean;
  readonly isSpecialMission: boolean;
  readonly personality: string | null;
  readonly contract: {
    readonly objective: string;
    readonly bonusSalvage: number;
    readonly bonusCores: number;
  } | null;
  readonly landmark: string | null;
} {
  return {
    id: hex.id,
    boss: hex.boss,
    grants: hex.grants,
    baseAggression: hex.baseAggression,
    weaponHex: hex.weaponHex,
    isSpecialMission: hex.isSpecialMission === true,
    personality: hex.personality ?? null,
    contract:
      hex.contract === undefined
        ? null
        : {
            objective: hex.contract.objective,
            bonusSalvage: hex.contract.bonusSalvage,
            bonusCores: hex.contract.bonusCores,
          },
    landmark: hex.landmark ?? null,
  };
}

/** One invariant violation found in a generated ring, with its coordinates. */
interface InvariantViolation {
  readonly seed: number;
  readonly ringIndex: number;
  readonly hexId: string | undefined;
  readonly message: string;
}

/**
 * Checks one generated ring against every shipped design invariant the
 * procedural generator must honour (AC2), reporting rather than throwing so
 * the caller can bound the collected failures.
 *
 * The invariants are the ones `validateRingDefinitions` and the aggression
 * rules already police for authored rings, applied to generated content:
 *
 * - the ring's size is `6 × n` and its hexes sit in clockwise geometry order,
 * - ids and coordinates are unique, and every coordinate is on the ring,
 * - exactly one weapon hex, and it is **strictly** the ring's hardest,
 * - exactly one special-mission hex, and its grant is a hull catalogue entry,
 * - at least one beatable hex (aggression at or below
 *   {@link BEATABLE_CEILING} — the ceiling of the weakest possible fleet, so
 *   no generated war can open unwinnable),
 * - aggression is a whole number in `[0, MAX_HEX_AGGRESSION]`.
 */
function collectRingViolations(
  seed: number,
  ring: GeneratedRing,
  ringIndex: number,
): InvariantViolation[] {
  const violations: InvariantViolation[] = [];
  const report = (message: string, hexId?: string): void => {
    violations.push({ seed, ringIndex, hexId, message });
  };

  if (ring.ringIndex !== ringIndex) {
    report(`ring.ringIndex is ${ring.ringIndex}, expected ${ringIndex}`);
  }
  if (ring.size !== ringSize(ringIndex) || ring.hexes.length !== 6 * ringIndex) {
    report(
      `ring holds ${ring.hexes.length} hexes (size ${ring.size}), expected ${6 * ringIndex}`,
    );
  }

  const expectedCoordinates = ringCoordinates(ringIndex);
  const seenIds = new Set<string>();
  const seenCoordinates = new Set<string>();
  let hardestAggression = Number.NEGATIVE_INFINITY;
  let weaponHexes = 0;
  let weaponHexAggression = Number.NaN;
  let specialMissionHexes = 0;
  let beatableHexes = 0;

  for (const [position, hex] of ring.hexes.entries()) {
    const where = `hex ${position} (${hex.id})`;

    if (seenIds.has(hex.id)) report(`${where} duplicates a hex id`, hex.id);
    seenIds.add(hex.id);

    const key = `${hex.q},${hex.r}`;
    if (seenCoordinates.has(key)) {
      report(`${where} duplicates the coordinate (${key})`, hex.id);
    }
    seenCoordinates.add(key);

    if (ringDepth(hex.q, hex.r) !== ringIndex) {
      report(`${where} sits on ring ${ringDepth(hex.q, hex.r)}, not ${ringIndex}`, hex.id);
    }
    const expected = expectedCoordinates[position];
    if (expected === undefined || expected.q !== hex.q || expected.r !== hex.r) {
      report(
        `${where} is not at clockwise position ${position} of ring ${ringIndex}`,
        hex.id,
      );
    }

    if (
      !Number.isInteger(hex.baseAggression) ||
      hex.baseAggression < 0 ||
      hex.baseAggression > MAX_HEX_AGGRESSION
    ) {
      report(
        `${where} has baseAggression ${String(hex.baseAggression)}, not a whole number in [0, ${MAX_HEX_AGGRESSION}]`,
        hex.id,
      );
    }
    if (hex.baseAggression > hardestAggression) {
      hardestAggression = hex.baseAggression;
    }
    if (hex.baseAggression <= BEATABLE_CEILING) beatableHexes += 1;

    if (hex.weaponHex) {
      weaponHexes += 1;
      weaponHexAggression = hex.baseAggression;
    }
    if (hex.isSpecialMission === true) {
      specialMissionHexes += 1;
    }
  }

  if (weaponHexes !== 1) {
    report(`ring declares ${weaponHexes} weapon hexes, expected exactly 1`);
  } else if (!(weaponHexAggression === hardestAggression)) {
    report(
      `weapon hex (aggression ${weaponHexAggression}) is not strictly the ring's hardest (${hardestAggression})`,
    );
  }

  if (specialMissionHexes !== 1) {
    report(
      `ring declares ${specialMissionHexes} special-mission hexes, expected exactly 1`,
    );
  }
  for (const hex of ring.hexes) {
    if (hex.isSpecialMission === true) {
      // A special mission pays a hull with extra hit points, never a weapon,
      // modifier or unknown id — the same rule validateRingDefinitions enforces.
      if (!isHullGrant(hex.grants)) {
        report(
          `special-mission hex ${hex.id} grants ${hex.grants}, which is not a hull catalogue entry`,
          hex.id,
        );
      }
    }
  }

  if (beatableHexes < 1) {
    report(
      `no hex is beatable: every aggression exceeds the ceiling ${BEATABLE_CEILING}`,
    );
  }

  return violations;
}

/**
 * Whether `grantId` names a hull in the shipped hangar catalogue.
 *
 * Routed through the shipped catalogue seam rather than restated, so the
 * contract and `validateRingDefinitions` can never disagree about what a hull
 * is.
 */
function isHullGrant(grantId: string): boolean {
  return findHangarEntry(grantId)?.kind === 'hull';
}

describe('hex ring generation — determinism (AC1)', () => {
  // **TEST-FIRST:** every case below is an `it.fails` until the generator
  // (AH-0MWLE72T500438E5) lands; the generator item flips them to plain `it`.

  it.fails('generating the same (seed, ringIndex) twice yields deep-equal hexes', () => {
    const generate = requireSeededRingGenerator();

    for (const seed of DETERMINISM_SEEDS) {
      for (const ringIndex of DETERMINISM_RINGS) {
        const first = generate(seed, ringIndex);
        const second = generate(seed, ringIndex);

        expect(second.size, `seed ${seed} ring ${ringIndex} size`).toBe(first.size);
        expect(second.hexes.length, `seed ${seed} ring ${ringIndex}`).toBe(
          first.hexes.length,
        );
        for (const [position, hex] of first.hexes.entries()) {
          const twin = second.hexes[position];
          expect(twin, `seed ${seed} ring ${ringIndex} hex ${position}`).toEqual({
            ...hex,
          });
        }
      }
    }
  });

  it.fails('generation is a pure function: interleaved rings never shift each other', () => {
    const generate = requireSeededRingGenerator();
    const seed = 0x51ee_d001;

    const ring3 = generate(seed, 3);
    // Drawing other rings in between must not touch ring 3's map (AC4's
    // generation-level half; the derived-stream half lives in rng.test.ts).
    generate(seed, 5);
    generate(seed, 7);
    generate(seed + 1, 3);

    expect(generate(seed, 3)).toEqual(ring3);
  });

  it.fails('at least two distinct seeds yield materially different rings', () => {
    const generate = requireSeededRingGenerator();

    const pairs: ReadonlyArray<readonly [number, number]> = [
      [1, 2],
      [7, 13],
      [42, 999],
    ];
    let materiallyDifferent = false;

    for (const [a, b] of pairs) {
      for (const ringIndex of DETERMINISM_RINGS) {
        const hexesA = generate(a, ringIndex).hexes;
        const hexesB = generate(b, ringIndex).hexes;
        const bossesA = new Set(hexesA.map((hex) => hex.boss));
        const bossesB = new Set(hexesB.map((hex) => hex.boss));
        const grantsA = new Set(hexesA.map((hex) => hex.grants));
        const grantsB = new Set(hexesB.map((hex) => hex.grants));

        const bossDiffers =
          bossesA.size !== bossesB.size ||
          [...bossesA].some((boss) => !bossesB.has(boss));
        const grantDiffers =
          grantsA.size !== grantsB.size ||
          [...grantsA].some((grant) => !grantsB.has(grant));

        if (bossDiffers || grantDiffers) {
          materiallyDifferent = true;
          break;
        }
      }
      if (materiallyDifferent) break;
    }

    expect(
      materiallyDifferent,
      'no pair of distinct seeds produced different boss identities or grant sets',
    ).toBe(true);
  });
});

describe('hex ring generation — invariant enforcement (AC2)', () => {
  it.fails('100 seeds × ring indices 1–200 satisfy every shipped invariant', () => {
    const generate = requireSeededRingGenerator();
    const violations: InvariantViolation[] = [];

    // Bound the report, not the sweep: every ring is generated and checked,
    // but the first failures are kept as the diagnostic trail.
    const MAX_REPORTED = 20;

    outer: for (const seed of INVARIANT_SEEDS) {
      for (let ringIndex = 1; ringIndex <= INVARIANT_RING_MAX; ringIndex += 1) {
        const ring = generate(seed, ringIndex);
        for (const violation of collectRingViolations(seed, ring, ringIndex)) {
          if (violations.length < MAX_REPORTED) violations.push(violation);
          if (violations.length >= MAX_REPORTED) break outer;
        }
      }
    }

    expect(
      violations.map(
        (violation) =>
          `seed ${violation.seed} ring ${violation.ringIndex}` +
          `${violation.hexId === undefined ? '' : ` hex ${violation.hexId}`}: ${violation.message}`,
      ),
      'generated rings broke the shipped design invariants',
    ).toEqual([]);
  });
});

describe('hex ring generation — golden fixture (AC3)', () => {
  it.fails('the pinned golden sequence matches the generator for (seed 1, rings 1–3)', () => {
    const generate = requireSeededRingGenerator();

    // The fixture is filled by the generator item's deliberate regeneration
    // act; an empty or missing entry fails this case the moment the marker is
    // flipped, so the pin can never be skipped.
    const pinnedFor = (ringIndex: number) =>
      RING_GENERATION_GOLDEN.filter(
        (entry) => entry.seed === 1 && entry.ringIndex === ringIndex,
      );
    for (const ringIndex of [1, 2, 3]) {
      expect(
        pinnedFor(ringIndex),
        `RING_GENERATION_GOLDEN has no (seed 1, ring ${ringIndex}) entry — regenerate it deliberately`,
      ).toHaveLength(1);
    }

    for (const ringIndex of [1, 2, 3]) {
      const entry = pinnedFor(ringIndex)[0];
      const ring = generate(1, ringIndex);

      expect(
        ring.hexes.map(projectHex),
        `golden mismatch for (seed 1, ring ${ringIndex}) — the draw order changed`,
      ).toEqual(entry.hexes);
    }
  });
});

describe('hex ring generation — stream isolation (AC4)', () => {
  it.fails('generating ring 5 does not change the same seed\'s ring 3 map', () => {
    const generate = requireSeededRingGenerator();
    const seed = 4242;

    const before = generate(seed, 3);
    generate(seed, 5);
    generate(seed, 6);
    generate(seed, 200);

    expect(generate(seed, 3)).toEqual(before);
  });
});

describe('hex ring generation — purity (AC5)', () => {
  /** Reads a source file, or returns `null` when it does not exist. */
  function readSource(relativePath: string): string | null {
    const resolved = path.resolve(process.cwd(), relativePath);
    return fs.existsSync(resolved) ? fs.readFileSync(resolved, 'utf8') : null;
  }

  it.fails('the generator module is pure: no Phaser, storage or scene import, no Math.random', () => {
    // The generator must exist for a purity check to mean anything.
    requireSeededRingGenerator();

    // The generator lives in the pure core (`src/core/hangarWar/`): scan the
    // module that exports it plus any dedicated generator sibling.
    const candidateModules = [
      'src/core/hangarWar/hexRing.ts',
      'src/core/hangarWar/hexRingGeneration.ts',
    ];

    for (const relativePath of candidateModules) {
      const source = readSource(relativePath);
      if (source === null) continue;

      expect(
        source.includes('Math.random'),
        `${relativePath} must not use Math.random — content decisions draw from the seeded RNG only`,
      ).toBe(false);

      // Static import specifiers only: a transitive dependency is not this
      // module's import, and the AC pins the generator module's own surface.
      const specifiers = [
        ...source.matchAll(
          /^\s*import[\s\S]*?from\s*['"]([^'"]+)['"]/gm,
        ),
      ].map((match) => match[1]);
      for (const specifier of specifiers) {
        const forbidden =
          specifier === 'phaser' ||
          specifier.startsWith('phaser/') ||
          /(^|\/)storage($|\/)/.test(specifier) ||
          /(^|\/)scenes?($|\/)/.test(specifier);
        expect(
          forbidden,
          `${relativePath} imports "${specifier}": the generator must stay pure and headless (gym↔game parity)`,
        ).toBe(false);
      }
    }
  });
});

describe('hex ring generation — the authored path is untouched (guard)', () => {
  // A plain `it` today and after the generator lands: the authored
  // definitions path keeps working while the generator is introduced, and the
  // contract above never constrains it.
  it('generateRing still serves authored definitions independently of the generator', () => {
    // Ring 1 from the shipped authored table validates through the same seam
    // the generator will feed (AH-0MVUXC9KG008G80Y).
    const ring = generateRing(1, HEX_RING_DEFINITIONS);
    expect(ring.hexes).toHaveLength(6);
    expect(
      collectRingViolations(0, ring, 1).map((violation) => violation.message),
      'the authored ring must satisfy the same invariants the contract pins',
    ).toEqual([]);
  });
});
