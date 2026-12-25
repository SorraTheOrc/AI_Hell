/**
 * Hex variety **landmark** acceptance tests (AH-0MWEW4RVP002LIP4, part of the
 * post-MVP **hex variety** epic AH-0MVWZYQN8007SXIG).
 *
 * Pins epic **AC4** for the landmark axis (Q3 = a) as it stands after the
 * two-pass `fortress` landmark was retired (AH-0MY058T11009BCYE): **every** hex
 * — the cache and an ordinary hex alike — is held on its **first** successful
 * capture, no capture-pass count is ever recorded, and a `cache` hex still pays
 * bonus salvage **instead of** granting, so the fleet's owned sets never change
 * and the ring's one-weapon-hex rule still holds. Ring geometry and the `6 × n`
 * generator are untouched.
 *
 * The resolution runs against the shipped pure resolver (`./captureCycle`) with
 * the authored variety sample ring, so the game and every gym resolve the same
 * code (AGENTS.md gym↔game parity).
 *
 * These cases were written as `it.fails` red contracts by
 * AH-0MWEW4RVP002LIP4 and flipped to `it` when the landmark axis landed
 * (AH-0MWEW5I1F006CLCH) — they are the axis's acceptance gate.
 */

import { describe, expect, it } from 'vitest';

import { resolveHexCapture, type HexCaptureInput } from './captureCycle';
import { VARIETY_RING_DEFINITIONS } from './__fixtures__/ringFixtures';
import { createRingState, HEX_LANDMARK_IDS } from './hexRing';
import { HANGAR_WAR_FIXTURE_VERSION } from './fixtures';
import type { HangarWarPayload, HexState } from './types';

/** An unheld ring-3 payload built from the authored variety sample. */
function varietyPayload(): HangarWarPayload {
  return {
    version: HANGAR_WAR_FIXTURE_VERSION,
    seed: 991,
    hangar: {
      bankedMinerals: 100,
      bankedCores: 2,
      unlockedHulls: ['hull-1', 'hull-2'],
      unlockedWeapons: ['spread'],
      ownedModifiers: [],
      activeHull: 'hull-1',
      activeLoadout: { startingWeapons: ['spread'], modifiers: [] },
    },
    ring: createRingState(3, VARIETY_RING_DEFINITIONS),
    pendingAttacks: [],
    bestScore: 0,
  };
}

/** A boss victory at `hexId`, with no run salvage to bank. */
function captureAt(hexId: string): HexCaptureInput {
  return {
    hexId,
    defenderHullId: 'hull-1',
    salvage: {
      runId: 'run-variety',
      checkpointId: 'boss',
      minerals: 0,
      cores: 0,
    },
    definitions: VARIETY_RING_DEFINITIONS,
  };
}

/** The persisted state of `hexId` in `payload`. */
function hexState(payload: HangarWarPayload, hexId: string): HexState {
  const hex = payload.ring.hexes.find((candidate) => candidate.id === hexId);
  expect(hex, `${hexId} is in the ring`).toBeDefined();
  return hex as HexState;
}

/** The generated sample's cache and an ordinary hex. */
const CACHE_HEX_ID = VARIETY_RING_DEFINITIONS.find(
  (definition) => definition.landmark === 'cache',
)!.id;
const ORDINARY_HEX_ID = VARIETY_RING_DEFINITIONS.find(
  (definition) =>
    definition.landmark === undefined &&
    definition.contract === undefined &&
    definition.isSpecialMission !== true &&
    definition.weaponHex !== true,
)!.id;

describe('hex variety landmarks — one capture holds every hex (AC3)', () => {
  it('names only `cache` as a landmark id', () => {
    expect([...HEX_LANDMARK_IDS]).toEqual(['cache']);
    // The retired two-pass `fortress` id is gone from the sample ring too.
    expect(
      VARIETY_RING_DEFINITIONS.filter(
        (definition) => definition.landmark === ('fortress' as never),
      ),
    ).toHaveLength(0);
  });

  it('holds a cache-marked hex on its first successful capture', () => {
    const result = resolveHexCapture(varietyPayload(), captureAt(CACHE_HEX_ID));
    expect(result.ok).toBe(true);
    const cache = hexState(result.payload, CACHE_HEX_ID);
    expect(cache.held).toBe(true);
    // No capture-pass progress is recorded any more.
    expect(cache).not.toHaveProperty('capturePasses');
  });

  it('holds an ordinary hex after a single pass and records no passes', () => {
    const payload = varietyPayload();
    const result = resolveHexCapture(payload, captureAt(ORDINARY_HEX_ID));
    expect(result.ok).toBe(true);
    const hex = hexState(result.payload, ORDINARY_HEX_ID);
    expect(hex.held).toBe(true);
    expect(hex).not.toHaveProperty('capturePasses');
  });

  it('never refuses a capture as fortress-incomplete', () => {
    // Sweep every hex of the sample ring with one capture each: every capture
    // succeeds and holds its hex (no hex is left one-pass-short).
    let payload = varietyPayload();
    for (const definition of VARIETY_RING_DEFINITIONS) {
      const result = resolveHexCapture(payload, captureAt(definition.id));
      expect(result.ok, `${definition.id} captured in one go`).toBe(true);
      expect(result.reason, `${definition.id} refusal reason`).toBeNull();
      payload = result.payload;
      expect(hexState(payload, definition.id).held).toBe(true);
      expect(hexState(payload, definition.id)).not.toHaveProperty(
        'capturePasses',
      );
    }
  });
});

describe('hex variety landmarks — cache (AC4, Q3 = a)', () => {
  it('pays the cache bonus instead of granting', () => {
    const payload = varietyPayload();
    const result = resolveHexCapture(payload, captureAt(CACHE_HEX_ID));

    expect(result.ok).toBe(true);
    expect(result.grant).toBeNull();
    const cache = hexState(result.payload, CACHE_HEX_ID);
    expect(cache.held).toBe(true);
    expect(cache.grantedWeapon).toBeNull();
    // The payout is the resolver's own published constant: assert the effect
    // (a bonus banked on top of the run's salvage) rather than the number.
    expect(result.payload.hangar.bankedMinerals).toBeGreaterThan(
      payload.hangar.bankedMinerals,
    );
  });

  it('adds nothing to the fleet when a cache pays out', () => {
    const payload = varietyPayload();
    const result = resolveHexCapture(payload, captureAt(CACHE_HEX_ID));

    expect(result.payload.hangar.unlockedHulls).toEqual(
      payload.hangar.unlockedHulls,
    );
    expect(result.payload.hangar.unlockedWeapons).toEqual(
      payload.hangar.unlockedWeapons,
    );
    expect(result.payload.hangar.ownedModifiers).toEqual(
      payload.hangar.ownedModifiers,
    );
  });
});
