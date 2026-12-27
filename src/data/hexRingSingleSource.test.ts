/**
 * The procedural ring generator is the single ring-content source
 * (AH-0MWLE773R001WCC2).
 *
 * The authored `HEX_RING_DEFINITIONS` table and the `hex-ring-*.csv` seeds are
 * retired: rings 1 and 2 generate from the war seed like every other ring, so
 * there is no second content source to drift. These tests pin that ownership
 * and the published map rules the generator must keep.
 */

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  createRingState,
  generateSeededRing,
  ringCoordinates,
  ringDepth,
  ringSize,
  validateRingDefinitions,
  type HexRingDefinition,
} from '../core/hangarWar/hexRing';
import { resolveHexGrant } from '../core/hangarWar/captureCycle';
import { buildHexMapModel } from '../core/hangarWar/hexIntel';
import { createDefaultPayload } from '../core/hangarWar/hangarWarStore';

/** A seed whose generated rings exercise every variety axis. */
const PINNED_SEED = 994_383;
const RING_INDICES = [1, 2, 3] as const;

/** The generated definitions of one ring at the pinned seed. */
function ring(index: number): readonly HexRingDefinition[] {
  return generateSeededRing(PINNED_SEED, index).hexes;
}

/** True when `path` exists relative to the repository's `src` directory. */
function sourceFileExists(name: string): boolean {
  return existsSync(resolve(__dirname, name));
}

describe('ring generator — single content source', () => {
  it('retires the authored table and the CSV ring seeds', () => {
    expect(sourceFileExists('hexRingDefinitions.ts')).toBe(false);
    expect(sourceFileExists('hex-ring-1.csv')).toBe(false);
    expect(sourceFileExists('hex-ring-2.csv')).toBe(false);
  });

  it('generates rings 1 and 2 from the seed like every other ring', () => {
    for (const seed of [0, 1, 77, PINNED_SEED, 123_456]) {
      for (const ringIndex of [1, 2, 3]) {
        const generated = generateSeededRing(seed, ringIndex);
        expect(generated.ringIndex).toBe(ringIndex);
        expect(generated.size, `seed ${seed} ring ${ringIndex}`).toBe(
          ringSize(ringIndex),
        );
        expect(generated.hexes).toHaveLength(6 * ringIndex);
        expect(validateRingDefinitions(ringIndex, generated.hexes)).toEqual({
          ok: true,
          issues: [],
        });
      }
    }
  });

  it('does not cap ring 1 or ring 2 at an authored ring count', () => {
    expect(createRingState(1, [], PINNED_SEED).hexes).toHaveLength(6);
    expect(createRingState(2, [], PINNED_SEED).hexes).toHaveLength(12);
    expect(createRingState(4, [], PINNED_SEED).hexes).toHaveLength(24);
  });

  it('keeps the 6 × n geometry and coordinate ring membership untouched', () => {
    for (const ringIndex of [1, 2, 3]) {
      const generated = ring(ringIndex);
      expect(generated.map((hex) => hex.id)).toEqual(
        ringCoordinates(ringIndex).map(
          (_, index) => `hex-r${ringIndex}-${index + 1}`,
        ),
      );
      for (const hex of generated) {
        expect(ringDepth(hex.q, hex.r), hex.id).toBe(ringIndex);
      }
    }
  });

  it('publishes the known-ahead map promise for every generated hex', () => {
    const payload = createDefaultPayload(PINNED_SEED);
    payload.ring = createRingState(1, [], PINNED_SEED);
    const model = buildHexMapModel(payload, { definitions: ring(1) });

    for (const definition of ring(1)) {
      const intel = model.hexes.find((hex) => hex.id === definition.id);
      expect(intel, definition.id).toBeDefined();
      expect(intel!.boss).toBe(definition.boss);
      expect(intel!.strengths).toEqual(definition.strengths);
      expect(intel!.weaknesses).toEqual(definition.weaknesses);
      expect(intel!.aggression).toBe(definition.baseAggression);
      expect(intel!.grants).toBe(definition.grants);
    }
  });
});

describe('ring generator — published design rules', () => {
  it('publishes exactly one weapon hex per ring, and it is the hardest', () => {
    for (const ringIndex of RING_INDICES) {
      const hexes = ring(ringIndex);
      const weaponHexes = hexes.filter((hex) => hex.weaponHex === true);
      expect(weaponHexes, `ring ${ringIndex}`).toHaveLength(1);
      const max = Math.max(...hexes.map((hex) => hex.baseAggression));
      expect(weaponHexes[0].baseAggression).toBe(max);
      for (const other of hexes.filter((hex) => hex.id !== weaponHexes[0].id)) {
        expect(other.baseAggression).toBeLessThan(weaponHexes[0].baseAggression);
      }
    }
  });

  it('publishes exactly one special-mission hex per ring granting a hull', () => {
    for (const ringIndex of RING_INDICES) {
      const hexes = ring(ringIndex);
      const special = hexes.filter((hex) => hex.isSpecialMission === true);
      expect(special, `ring ${ringIndex}`).toHaveLength(1);
      expect(resolveHexGrant(special[0].grants)?.kind).toBe('hull');
    }
  });

  it('generates every variety axis (personality, contract, landmark) at a pinned seed', () => {
    for (const ringIndex of RING_INDICES) {
      const hexes = ring(ringIndex);
      // Personality axis — at least one generated personality.
      expect(
        hexes.some((hex) => hex.personality !== undefined),
        `ring ${ringIndex} personality`,
      ).toBe(true);
      // Contract axis — one objective with a real payout.
      const contract = hexes.find((hex) => hex.contract !== undefined)!.contract!;
      expect(contract.objective.length).toBeGreaterThan(0);
      expect(contract.bonusSalvage + contract.bonusCores).toBeGreaterThan(0);
      // Landmark axis — one cache set-piece and no retired fortress landmark
      // (AH-0MY058T11009BCYE retired the two-pass `fortress`).
      expect(
        hexes.filter((hex) => (hex.landmark as string | undefined) === 'fortress'),
        `ring ${ringIndex} places no fortress`,
      ).toHaveLength(0);
      expect(
        hexes.filter((hex) => hex.landmark === 'cache'),
        `ring ${ringIndex} cache`,
      ).toHaveLength(1);
      const cache = hexes.find((hex) => hex.landmark === 'cache')!;
      expect(cache.weaponHex).toBe(false);
    }
  });

  it('resolves every generated grant to a catalogue entry', () => {
    for (const ringIndex of RING_INDICES) {
      for (const definition of ring(ringIndex)) {
        const grant = resolveHexGrant(
          definition.grants,
          undefined,
          definition.landmark ?? null,
        );
        if (definition.landmark === 'cache') {
          expect(grant, `${definition.id} cache pays out`).toBeNull();
        } else {
          expect(
            grant,
            `${definition.id} grant ${definition.grants}`,
          ).not.toBeNull();
        }
      }
    }
  });
});
