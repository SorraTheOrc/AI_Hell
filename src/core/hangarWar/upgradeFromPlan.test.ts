/**
 * Upgrade plans from plan ownership contract
 * (parent AH-0MX6S3ZQ1009CRMS, child AH-0MX7OU1FH0057MGV).
 *
 * A permanent level belongs to the **plan**, not to the built weapon: the build
 * is spent by every sortie, so an upgrade must be admitted from plan ownership.
 * These tests pin that rule and its minerals-only price.
 */

import { describe, expect, it } from 'vitest';

import {
  MAX_PERMANENT_LEVEL,
  buyUpgrade,
  consumeDeployedShip,
  costToUpgrade,
  hangarPermanentLevels,
  ownsPlan,
  withPermanentLevels,
} from './hangarEconomy';
import { createDefaultPayload } from './hangarWarStore';
import type { HangarState } from './types';

const CONTEXT = { ringIndex: 1 };

/** A deterministic hangar with the legacy `spread` starter and an empty loadout. */
function baseHangar(): HangarState {
  const hangar = createDefaultPayload(0).hangar;
  hangar.unlockedWeapons = ['spread'];
  hangar.starterWeaponId = 'spread';
  hangar.activeLoadout = { startingWeapons: [], modifiers: [] };
  hangar.ownedPlans = undefined;
  hangar.bankedMinerals = 1_000;
  hangar.bankedCores = 7;
  return hangar;
}

/** A hangar that owns the `wave_laser` plan but no current build of it. */
function planOnlyHangar(): HangarState {
  const hangar = baseHangar();
  hangar.ownedPlans = { weapons: ['wave_laser'], powerUps: [] };
  return hangar;
}

describe('costToUpgrade — plan ownership admits the upgrade (AC4)', () => {
  it('admits an upgrade from an owned plan with no built weapon', () => {
    const hangar = planOnlyHangar();
    const levels = hangarPermanentLevels(hangar);

    // No build in unlockedWeapons, no level row — only the plan.
    expect(hangar.unlockedWeapons).not.toContain('wave_laser');
    expect(levels.weapons).toEqual([]);

    const check = costToUpgrade(hangar, 'wave_laser', levels, CONTEXT);
    expect(check.ok).toBe(true);
    expect(check.reason).toBeNull();
    // The first step is priced from the base level 1 → 150 minerals, 0 cores.
    expect(check.price).toEqual({ minerals: 150, cores: 0 });
  });

  it('refuses a kind whose plan is not owned', () => {
    const hangar = baseHangar();
    const check = costToUpgrade(
      hangar,
      'cluster',
      hangarPermanentLevels(hangar),
      CONTEXT,
    );
    expect(check).toMatchObject({ ok: false, reason: 'unowned' });
  });

  it('admits the free starter weapon as an owned plan', () => {
    const hangar = baseHangar();
    const check = costToUpgrade(
      hangar,
      'spread',
      hangarPermanentLevels(hangar),
      CONTEXT,
    );
    expect(check.ok).toBe(true);
  });
});

describe('buyUpgrade — minerals only, plan level raised (AC4)', () => {
  it('raises the plan level and spends minerals only', () => {
    const hangar = planOnlyHangar();
    const levels = hangarPermanentLevels(hangar);

    const result = buyUpgrade(hangar, 'wave_laser', levels, CONTEXT);

    expect(result.ok).toBe(true);
    expect(result.spent).toEqual({ minerals: 150, cores: 0 });
    expect(result.hangar.bankedMinerals).toBe(850);
    expect(result.hangar.bankedCores).toBe(7);
    expect(result.levels.weapons).toEqual([{ id: 'wave_laser', level: 2 }]);
    // The plan itself is untouched.
    expect(ownsPlan(result.hangar, 'wave_laser')).toBe(true);
  });

  it('keeps the shipped level curve and cap', () => {
    const hangar = planOnlyHangar();
    let levels = hangarPermanentLevels(hangar);
    let current = hangar;
    for (let step = 0; step < MAX_PERMANENT_LEVEL - 1; step += 1) {
      const result = buyUpgrade(current, 'wave_laser', levels, CONTEXT);
      expect(result.ok).toBe(true);
      current = result.hangar;
      levels = result.levels;
    }
    expect(levels.weapons).toEqual([
      { id: 'wave_laser', level: MAX_PERMANENT_LEVEL },
    ]);
    expect(costToUpgrade(current, 'wave_laser', levels, CONTEXT)).toMatchObject({
      ok: false,
      reason: 'capped',
    });
  });
});

describe('plan level survives a sortie (AC4)', () => {
  it('keeps the raised level after the build is consumed, and upgrades again', () => {
    const hangar = planOnlyHangar();
    const first = buyUpgrade(
      hangar,
      'wave_laser',
      hangarPermanentLevels(hangar),
      CONTEXT,
    );
    expect(first.ok).toBe(true);

    // Persist the raised level onto the hangar (the store's write path), then
    // fit the build (as the equip action would) so a sortie can spend it.
    const withLevel = withPermanentLevels(first.hangar, first.levels);
    const fitted: HangarState = {
      ...withLevel,
      unlockedWeapons: [...withLevel.unlockedWeapons, 'wave_laser'],
      activeLoadout: {
        ...withLevel.activeLoadout,
        startingWeapons: ['wave_laser'],
      },
    };
    const afterSortie = consumeDeployedShip(fitted, {
      hullId: 'hull-1',
      startingWeapons: ['wave_laser'],
      modifiers: [],
    });

    // The build is gone, but the plan and its bought level survive.
    expect(afterSortie.unlockedWeapons).not.toContain('wave_laser');
    expect(ownsPlan(afterSortie, 'wave_laser')).toBe(true);
    const survivingLevels = hangarPermanentLevels(afterSortie);
    expect(survivingLevels.weapons).toEqual([{ id: 'wave_laser', level: 2 }]);

    // The surviving plan can be upgraded again from plan ownership.
    const next = buyUpgrade(afterSortie, 'wave_laser', survivingLevels, CONTEXT);
    expect(next.ok).toBe(true);
    expect(next.spent.cores).toBe(0);
    expect(next.levels.weapons).toEqual([{ id: 'wave_laser', level: 3 }]);
  });
});
