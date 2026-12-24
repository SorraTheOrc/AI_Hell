/**
 * Hex ring fixtures: ring 1 (6 hexes) and ring 2 (12 hexes)
 * (AH-0MVUXC94N008MV63, part of **Build Candidate D — Hangar War**;
 * promoted to the authored data definitions by AH-0MVUXC9KG008G80Y).
 *
 * Design of record: `docs/OUTER_LOOP_CANDIDATES.md` Candidate D — § Session
 * shape ("Ring *n* holds **6 × n* hexes**"; ring 2 is 12 hexes) and § Known-ahead
 * intel ("the player can see, for every hex: which **boss** holds it, what that
 * boss is **strong and weak against**, the **aggression** it is defended at, and
 * exactly **which weapon or upgrade it grants**"). Exactly one hex per ring
 * grants the ring's new weapon, and that hex is the ring's hardest (highest
 * aggression); the other hexes grant upgrades/strength.
 *
 * ## Why these live in `src/`, not in a test file
 *
 * They are the **verification harness's seed data**, not throwaway test data:
 * `GymHexWar` renders the deterministic sample built from them on first load,
 * and the later phase-B items build against the same documented shape — the
 * defence resolver (B3) resolves their stored numbers and the map (B4) draws
 * them. Since the ring model/generator landed (B2) the fixtures **derive from
 * the seeded generator** (`ringDefinitionsFor`), so the harness sample and
 * the ring the game generates can never drift; the
 * fixture-validation tests (`ringFixtures.test.ts`) pin the resulting shape so
 * a later item cannot silently change the contract.
 *
 * ## Shape
 *
 * A fixture carries everything the known-ahead intel publishes: stable id,
 * axial coordinates, ring membership, boss identity, the boss's strengths and
 * weaknesses, the reward the hex grants, and its base aggression. `weaponHex`
 * marks the single ring's-new-weapon hex (the hardest one). The **persisted**
 * payload (`./types`, `HexState`) is the subset written to storage; the gym
 * joins a payload hex to its fixture by id for the boss/weakness intel.
 *
 * ## The ring-3 variety sample (AH-0MWEW4ANW009GGX7)
 *
 * {@link VARIETY_RING_DEFINITIONS} is the generated ring-3 sample carrying the
 * three post-MVP variety axes (`AH-0MVWZYQN8007SXIG`: personalities, contracts
 * and ring landmarks) so the axis items and their tests share one generated
 * example instead of each inventing its own. Every generated ring carries those
 * axes, and the pinned seed exercises them in a fixed sample.
 *
 * @module src/core/hangarWar/__fixtures__/ringFixtures
 */

import {
  ringDefinitionsFor,
  type HexContractDefinition,
  type HexLandmarkId,
  type HexPersonalityId,
  type HexRingDefinition,
} from '../hexRing';
import { HANGAR_WAR_FIXTURE_VERSION } from '../fixtures';
import { createHangarWarRng } from '../rng';
import type { HangarWarPayload, HexState } from '../types';

/** A ring index with authored fixtures (later rings append here). */
export type RingIndex = 1 | 2 | 3;

/**
 * One hex's ring definition fixture.
 *
 * Field names deliberately match the design's known-ahead intel vocabulary so
 * the ring-model item (B2) can promote this shape to its data definitions
 * without a translation layer.
 */
export interface RingHexFixture {
  /** Stable hex id (also the persisted `HexState.id`). */
  readonly id: string;
  /** Axial hex coordinate `q`. */
  readonly q: number;
  /** Axial hex coordinate `r`. */
  readonly r: number;
  /** Ring the hex belongs to (1 or 2). */
  readonly ringIndex: RingIndex;
  /** Identity of the boss that holds the hex. */
  readonly boss: string;
  /** What the boss is strong against (locked before the player's life is spent). */
  readonly strengths: readonly string[];
  /** What the boss is weak against (the known-ahead strategy signal). */
  readonly weaknesses: readonly string[];
  /** Weapon or upgrade id the hex grants once it is taken. */
  readonly grants: string;
  /** True for the single hex that grants the ring's new weapon (the hardest hex). */
  readonly weaponHex: boolean;
  /** Frontier aggression the hex is defended at before any tick. */
  readonly baseAggression: number;
  /** Authored personality (variety axis, AH-0MWEW4ANW009GGX7), when authored. */
  readonly personality?: HexPersonalityId;
  /** Authored optional contract (variety axis), when the hex carries one. */
  readonly contract?: HexContractDefinition;
  /** Authored landmark set-piece (variety axis), when the hex is one. */
  readonly landmark?: HexLandmarkId;
}

/**
 * Re-exported ring membership predicate from the ring model
 * (`src/core/hangarWar/hexRing.ts`), so the fixtures and the generator can
 * never disagree about which ring a coordinate belongs to. 0 is the hangar, 1
 * is ring 1, 2 is ring 2, and ring *n* holds `6 × n` hexes.
 */
export { ringDepth } from '../hexRing';

/** The largest ring index the fixtures author (rings 1, 2 and the variety sample). */
type AuthoredRingIndex = RingIndex;

/** Narrows a definition's ring index to an authored ring (throws otherwise). */
function authoredRingIndex(ringIndex: number): AuthoredRingIndex {
  if (ringIndex !== 1 && ringIndex !== 2 && ringIndex !== 3) {
    throw new Error(
      `ringFixtures only supports authored rings 1–3, got ${ringIndex}`,
    );
  }
  return ringIndex;
}

/** Adapts one authored definition from the ring model to fixture shape. */
function toFixture(definition: HexRingDefinition): RingHexFixture {
  return Object.freeze({
    id: definition.id,
    q: definition.q,
    r: definition.r,
    ringIndex: authoredRingIndex(definition.ringIndex),
    boss: definition.boss,
    strengths: definition.strengths,
    weaknesses: definition.weaknesses,
    grants: definition.grants,
    weaponHex: definition.weaponHex,
    baseAggression: definition.baseAggression,
    ...(definition.personality === undefined
      ? {}
      : { personality: definition.personality }),
    ...(definition.contract === undefined
      ? {}
      : { contract: definition.contract }),
    ...(definition.landmark === undefined
      ? {}
      : { landmark: definition.landmark }),
  });
}

/** The pinned fixture content seed (matches the gym's default war seed). */
export const RING_FIXTURE_SEED = 994_383;

/**
 * The generator definitions one ring's fixtures are derived from. Every ring
 * (1–3) comes from the single seed-aware generator at the given seed.
 */
function definitionsForSeed(
  ringIndex: AuthoredRingIndex,
  seed: number,
): readonly HexRingDefinition[] {
  return ringDefinitionsFor(seed, ringIndex);
}

/**
 * The fixtures for one ring at `seed`, derived from the seed-aware generator
 * so the harness sample and the ring the game generates are the same content.
 */
function fixturesFor(ringIndex: AuthoredRingIndex, seed: number): readonly RingHexFixture[] {
  return Object.freeze(definitionsForSeed(ringIndex, seed).map(toFixture));
}

/**
 * The generated **variety sample** ring 3 at the pinned fixture seed: 18 hexes
 * from the same `6 × n` geometry every ring uses, carrying the three post-MVP
 * variety axes (personalities including both shared mechanics, contracts and
 * the fortress/cache landmarks) so the axis items and their tests share one
 * generated example.
 */
export const VARIETY_RING_DEFINITIONS: readonly HexRingDefinition[] =
  definitionsForSeed(3, RING_FIXTURE_SEED);

/**
 * Ring 1 — the six hexes surrounding the hangar, in the authored order (one
 * weapon hex, `hex-r1-6`, the ring's hardest, and five upgrade/strength
 * grants).
 */
export const RING_1_HEX_FIXTURES: readonly RingHexFixture[] = fixturesFor(
  1,
  RING_FIXTURE_SEED,
);

/**
 * Ring 2 — the twelve hexes around ring 1, in the authored order (one weapon
 * hex, `hex-r2-12`, the ring's hardest, and eleven distinct grants).
 */
export const RING_2_HEX_FIXTURES: readonly RingHexFixture[] = fixturesFor(
  2,
  RING_FIXTURE_SEED,
);

/**
 * Ring 3 — the eighteen-hex **variety sample** (AH-0MWEW4ANW009GGX7), carrying
 * authored personalities, contracts and landmarks. Fixture content, not
 * shipped data: the shipped table still authors rings 1 and 2 only.
 */
export const RING_3_HEX_FIXTURES: readonly RingHexFixture[] = fixturesFor(
  3,
  RING_FIXTURE_SEED,
);

/** Fixtures keyed by ring index, so a caller never hard-codes the table. */
const RING_FIXTURES_BY_RING: Readonly<
  Record<RingIndex, readonly RingHexFixture[]>
> = Object.freeze({
  1: RING_1_HEX_FIXTURES,
  2: RING_2_HEX_FIXTURES,
  3: RING_3_HEX_FIXTURES,
});

/** Fixture lookup by hex id, built once. */
const FIXTURE_BY_ID: ReadonlyMap<string, RingHexFixture> = new Map(
  [
    ...RING_1_HEX_FIXTURES,
    ...RING_2_HEX_FIXTURES,
    ...RING_3_HEX_FIXTURES,
  ].map((hex) => [hex.id, hex]),
);

/**
 * The fixtures for `ringIndex` at `seed` (defaults to the pinned fixture
 * seed), or an empty list for an unsupported ring index.
 */
export function ringFixtures(
  ringIndex: number,
  seed: number = RING_FIXTURE_SEED,
): readonly RingHexFixture[] {
  if (ringIndex !== 1 && ringIndex !== 2 && ringIndex !== 3) return [];
  if (seed === RING_FIXTURE_SEED) {
    return RING_FIXTURES_BY_RING[ringIndex as RingIndex] ?? [];
  }
  return fixturesFor(ringIndex as RingIndex, seed);
}

/** Looks a fixture up by its hex id (across both rings), or `undefined`. */
export function findRingHexFixture(id: string): RingHexFixture | undefined {
  return FIXTURE_BY_ID.get(id);
}

/**
 * Builds a deterministic, plausible ring payload for `ringIndex` from the
 * generator's ring for `seed`.
 *
 * The gym renders this when no payload is injected, so the harness is useful on
 * first load and reproducible for a scripted capture. Hexes keep the generated
 * clockwise order and identity; ownership, aggression jitter, defenders and
 * queued attacks are drawn from the shared seeded stream (`../rng`), so the
 * same seed always yields the same payload.
 *
 * @param seed — any finite number; normalised like every seeded stream.
 * @param ringIndex — the ring to build (defaults to ring 1).
 * @returns a complete payload (a fresh object on every call).
 */
export function createSampleHexWarPayload(
  seed: number,
  ringIndex: RingIndex = 1,
): HangarWarPayload {
  const rng = createHangarWarRng(seed);

  const hexes: HexState[] = ringFixtures(ringIndex, seed).map((fixture) => {
    const held = rng.next() < 0.5;
    return {
      id: fixture.id,
      q: fixture.q,
      r: fixture.r,
      held,
      aggression: fixture.baseAggression + rng.nextInt(3),
      defender: held
        ? {
            hullId: 'hull-1',
            defenceRating: 2 + rng.nextInt(6),
            bankedMinerals: rng.nextInt(30),
          }
        : null,
      bossDefeated: held,
      grantedWeapon: held ? fixture.grants : null,
    };
  });

  const pendingAttacks = hexes
    .filter((hex) => !hex.held)
    .slice(0, 2)
    .map((hex) => ({ hexId: hex.id, force: 1 + rng.nextInt(9) }));

  return {
    version: HANGAR_WAR_FIXTURE_VERSION,
    seed: rng.seed,
    hangar: {
      bankedMinerals: 40 + rng.nextInt(400),
      bankedCores: rng.nextInt(5),
      unlockedHulls: ['hull-1'],
      unlockedWeapons: ['spread'],
      ownedModifiers: [],
      activeHull: 'hull-1',
      activeLoadout: { startingWeapons: ['spread'], modifiers: [] },
    },
    ring: { ringIndex, hexes },
    pendingAttacks,
    bestScore: rng.nextInt(50_000),
  };
}
