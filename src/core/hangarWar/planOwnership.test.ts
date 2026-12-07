/**
 * Plan ownership, migration and sortie-survival contract
 * (parent AH-0MX6S3ZQ1009CRMS, child AH-0MX7OTVSQ009L63A).
 *
 * A weapon/power-up **plan** is the permanent, one-off purchase of the ability
 * to build a kind. These tests pin the foundation every later child reads:
 *
 * 1. the optional `ownedPlans` record migrates by field presence, with no
 *    schema-version bump and no existing unlock lost (grandfathering);
 * 2. an absent record stays absent on a round-trip (byte-for-byte);
 * 3. one pure `ownsPlan` predicate is the single source of plan ownership;
 * 4. `consumeDeployedShip` spends the built kind but never the plan, so plan
 *    ownership survives every sortie.
 */

import { describe, expect, it } from 'vitest';

import {
  consumeDeployedShip,
  ownsPlan,
} from './hangarEconomy';
import {
  createDefaultPayload,
  parseHangarWarPayload,
  saveHangarWarPayload,
} from './hangarWarStore';
import { createInMemoryHangarWarStorage } from './storage';
import { resolveStarterWeaponId } from './starterWeapon';
import { HANGAR_CATALOGUE } from '../../data/hangarCatalogue';
import type { HangarWarPayload } from './types';

/** A payload with no `ownedPlans` field at all (a pre-plan save). */
function legacyPayload(seed = 7): Record<string, unknown> {
  const payload = createDefaultPayload(seed) as unknown as Record<string, unknown>;
  const hangar = { ...(payload.hangar as Record<string, unknown>) };
  delete hangar.ownedPlans;
  return { ...payload, hangar };
}

describe('owned-plans migration (AH-0MX6S3ZQ1009CRMS AC1)', () => {
  it('grandfathers an already-owned weapon into plan ownership', () => {
    const legacy = legacyPayload();
    const hangar = legacy.hangar as Record<string, unknown>;
    hangar.unlockedWeapons = ['spread', 'wave_laser'];

    const parsed = parseHangarWarPayload(legacy);
    expect(parsed).not.toBeNull();
    expect(parsed!.hangar.ownedPlans?.weapons).toContain('wave_laser');
    // The legacy starter is owned through the owned set and is not written into
    // the plan record, so a minimal save keeps `ownedPlans` absent and
    // round-trips byte-for-byte (AH-0MXBCFMZE008TDVZ reads the owned set).
    expect(parsed!.hangar.ownedPlans?.weapons).not.toContain('spread');
    // No schema-version bump.
    expect(parsed!.version).toBe(1);
  });

  it('grandfathers a level-row-only kind into plan ownership', () => {
    const legacy = legacyPayload();
    const hangar = legacy.hangar as Record<string, unknown>;
    hangar.weaponLevels = [{ id: 'ricochet', level: 2 }];
    hangar.powerUpLevels = [{ id: 'magnet', level: 3 }];

    const parsed = parseHangarWarPayload(legacy);
    expect(parsed!.hangar.ownedPlans?.weapons).toContain('ricochet');
    expect(parsed!.hangar.ownedPlans?.powerUps).toContain('magnet');
  });

  it('grandfathers an already-owned power-up into plan ownership', () => {
    const legacy = legacyPayload();
    const hangar = legacy.hangar as Record<string, unknown>;
    hangar.unlockedPowerUps = ['magnet'];

    const parsed = parseHangarWarPayload(legacy);
    expect(parsed!.hangar.ownedPlans?.powerUps).toContain('magnet');
  });

  it('reads an absent record as owning no plans and keeps it absent', () => {
    const legacy = legacyPayload(); // minimal: nothing owned beyond the hull

    const parsed = parseHangarWarPayload(legacy);
    expect(parsed!.hangar.ownedPlans).toBeUndefined();
    // No free weapon exists any more (AH-0MXBCFMZE008TDVZ), so the legacy
    // fallback id is not plan-owned until it is bought or migrated.
    expect(ownsPlan(parsed!.hangar, 'spread')).toBe(false);
  });

  it('round-trips a minimal save byte-for-byte without gaining the field', () => {
    const legacy = legacyPayload();
    const parsed = parseHangarWarPayload(legacy)!;

    const storage = createInMemoryHangarWarStorage();
    saveHangarWarPayload(parsed, storage);
    const raw = storage.getItem('ai_hell_hangar_war')!;
    expect(raw).not.toContain('ownedPlans');
  });

  it('round-trips an explicit plan record', () => {
    const payload: HangarWarPayload = createDefaultPayload(11);
    payload.hangar.ownedPlans = { weapons: ['cluster'], powerUps: ['magnet'] };

    const storage = createInMemoryHangarWarStorage();
    saveHangarWarPayload(payload, storage);
    const parsed = parseHangarWarPayload(
      JSON.parse(storage.getItem('ai_hell_hangar_war')!),
    )!;
    expect(parsed.hangar.ownedPlans?.weapons).toContain('cluster');
    expect(parsed.hangar.ownedPlans?.powerUps).toContain('magnet');
  });
});

describe('ownsPlan is the one plan-ownership source (AC1)', () => {
  it('reads plan ownership from the bought record, not the resolved starter id', () => {
    // AH-0MXBCFMZE008TDVZ removed the free-starter special case: the legacy
    // resolve may still *name* an id, but it grants no plan on its own.
    const hangar = createDefaultPayload().hangar;
    expect(ownsPlan(hangar, resolveStarterWeaponId(hangar))).toBe(false);

    hangar.ownedPlans = { weapons: ['spread'], powerUps: [] };
    expect(ownsPlan(hangar, resolveStarterWeaponId(hangar))).toBe(true);
  });

  it('does not grant plan ownership from the legacy fallback id alone', () => {
    const hangar = createDefaultPayload().hangar;
    delete hangar.starterWeaponId;
    expect(resolveStarterWeaponId(hangar)).toBe('spread');
    expect(ownsPlan(hangar, 'spread')).toBe(false);
  });

  it('is true for a plan in the owned record', () => {
    const hangar = createDefaultPayload().hangar;
    hangar.ownedPlans = { weapons: ['cluster'], powerUps: [] };
    expect(ownsPlan(hangar, 'cluster')).toBe(true);
  });

  it('is false for an unowned kind', () => {
    const hangar = createDefaultPayload().hangar;
    const starter = resolveStarterWeaponId(hangar);
    const unowned = HANGAR_CATALOGUE.find(
      (entry) =>
        entry.kind === 'weapon' &&
        entry.id !== starter &&
        !hangar.unlockedWeapons.includes(entry.id),
    )!;
    expect(ownsPlan(hangar, unowned.id)).toBe(false);
  });

  it('is false for an unknown id', () => {
    const hangar = createDefaultPayload().hangar;
    expect(ownsPlan(hangar, 'not-a-real-weapon')).toBe(false);
  });
});

describe('consumeDeployedShip preserves plans (AC1/AC4)', () => {
  it('removes the built weapon but keeps its plan', () => {
    const hangar = createDefaultPayload().hangar;
    hangar.unlockedWeapons = ['spread', 'cluster'];
    hangar.ownedPlans = { weapons: ['cluster'], powerUps: [] };
    hangar.activeLoadout = { startingWeapons: ['cluster'], modifiers: [] };

    const after = consumeDeployedShip(hangar, {
      hullId: 'hull-1',
      startingWeapons: ['cluster'],
      modifiers: [],
    });

    // The sortie spent the build…
    expect(after.unlockedWeapons).not.toContain('cluster');
    // …but the plan survives, so it can be re-fitted or upgraded.
    expect(ownsPlan(after, 'cluster')).toBe(true);
    expect(after.ownedPlans?.weapons).toContain('cluster');
  });
});
