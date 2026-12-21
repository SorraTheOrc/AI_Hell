/**
 * Generator-backed ring definitions for tests and fixtures.
 *
 * The authored ring table has been retired: every ring (1 and 2 included) is
 * now produced by the seed-aware procedural generator. This fixture pins one
 * representative seed for the test suite and exposes those generated rings
 * under the shapes the old authored table used, so tests read the generator as
 * the single content source.
 *
 * @module src/core/hangarWar/__fixtures__/generatedRings
 */

import {
  findRingDefinition,
  ringDefinitionsFor,
  type HexRingDefinition,
} from '../hexRing';

/**
 * The pinned content seed for test rings. Chosen to exercise the shipped
 * variety axes (personalities, contracts, landmarks) with distinct grants,
 * ring-1's Wave Laser weapon hex and the special-mission hull rewards.
 */
export const GENERATED_RINGS_SEED = 994_383;

/** Ring 1 generated at {@link GENERATED_RINGS_SEED}. */
export const GENERATED_RING_1: readonly HexRingDefinition[] =
  ringDefinitionsFor(GENERATED_RINGS_SEED, 1);

/** Ring 2 generated at {@link GENERATED_RINGS_SEED}. */
export const GENERATED_RING_2: readonly HexRingDefinition[] =
  ringDefinitionsFor(GENERATED_RINGS_SEED, 2);

/** Ring 3 generated at {@link GENERATED_RINGS_SEED} (the variety sample). */
export const GENERATED_RING_3: readonly HexRingDefinition[] =
  ringDefinitionsFor(GENERATED_RINGS_SEED, 3);

/** Rings 1 and 2 combined, in ring order (the old authored table shape). */
export const GENERATED_RING_DEFINITIONS: readonly HexRingDefinition[] =
  Object.freeze([...GENERATED_RING_1, ...GENERATED_RING_2]);

/** The generated definitions of `ringIndex` at `seed` (default pinned seed). */
export function generatedRingDefinitions(
  ringIndex: number,
  seed: number = GENERATED_RINGS_SEED,
): readonly HexRingDefinition[] {
  return ringDefinitionsFor(seed, ringIndex);
}

/** Looks a generated definition up by hex id at `seed` (default pinned seed). */
export function findGeneratedRingDefinition(
  id: string,
  seed: number = GENERATED_RINGS_SEED,
): HexRingDefinition | undefined {
  const match = /^hex-r(\d+)-/.exec(id);
  if (!match) return undefined;
  const ringIndex = Number(match[1]);
  return findRingDefinition(seed, ringIndex, id);
}
