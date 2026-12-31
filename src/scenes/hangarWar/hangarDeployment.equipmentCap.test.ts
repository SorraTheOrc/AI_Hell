/**
 * The deployment's pre-grant trim honours the resolved equipment cap
 * (AH-0MY7ZD3S5007H4HE, parent AH-0MWEUSVJ1007EXJY).
 *
 * `applyHangarWarDeployment` trims through
 * `capDropIdsToSlotPool(ids, deployment.equipmentCap)`, so a bay hull deploys
 * with one more counted kind than the base cap while a base hull still trims
 * at six. The trim is the **one** shared predicate the hangar screen also
 * reads (`admittedDeploymentDropIds`), so the displayed loadout can never
 * differ from the flown one.
 *
 * @module scenes/hangarWar/hangarDeployment.equipmentCap.test
 */

import { describe, expect, it, vi } from 'vitest';

import { MAX_EQUIPMENT_SLOTS, POWER_UP_SLOT_CAP } from '../../core/constants';
import { VALID_HANGAR_WAR_PAYLOAD } from '../../core/hangarWar/fixtures';
import type { HangarWarPayload } from '../../core/hangarWar/types';
import {
  admittedDeploymentDropIds,
  applyHangarWarDeployment,
  buildHangarDeployment,
  type HangarWarDeployment,
} from './hangarDeployment';

/** Deep, detached copy of a fixture payload. */
function clone(payload: HangarWarPayload): HangarWarPayload {
  return JSON.parse(JSON.stringify(payload)) as HangarWarPayload;
}

/** Seven distinct counted weapon kinds — one more than the base cap. */
const SEVEN_WEAPONS = [
  'spread',
  'dual',
  'rapid',
  'wave_laser',
  'ricochet',
  'cluster',
  'options',
] as const;

/** A war flying `hullId` with the seven-weapon starting loadout. */
function payloadWithHull(hullId: string): HangarWarPayload {
  const payload = clone(VALID_HANGAR_WAR_PAYLOAD);
  return {
    ...payload,
    hangar: {
      ...payload.hangar,
      unlockedHulls: ['hull-1', 'hull-2', hullId],
      unlockedWeapons: [...SEVEN_WEAPONS],
      ownedPlans: { weapons: [...SEVEN_WEAPONS], powerUps: [] },
      activeHull: hullId,
      activeLoadout: {
        startingWeapons: [...SEVEN_WEAPONS],
        modifiers: [],
      },
    },
  };
}

describe('the deployment trim follows deployment.equipmentCap (AH-0MY7ZD3S5007H4HE)', () => {
  it('a base hull trims the over-equipped loadout at the base cap', () => {
    const deployment = buildHangarDeployment(payloadWithHull('hull-2'));

    expect(deployment.equipmentCap).toBe(POWER_UP_SLOT_CAP);
    const admitted = admittedDeploymentDropIds(deployment);
    expect(admitted).toHaveLength(POWER_UP_SLOT_CAP);
    expect(admitted).not.toContain('options');
  });

  it('a bay hull admits the seventh kind', () => {
    const deployment = buildHangarDeployment(payloadWithHull('hull-5'));

    expect(deployment.equipmentCap).toBe(POWER_UP_SLOT_CAP + 1);
    const admitted = admittedDeploymentDropIds(deployment);
    expect(admitted).toHaveLength(POWER_UP_SLOT_CAP + 1);
    expect(admitted).toContain('options');
  });

  it('applyHangarWarDeployment grants exactly the admitted ids', () => {
    const deployment = buildHangarDeployment(payloadWithHull('hull-5'));
    const equipWeapon = vi.fn();
    const applyWeapon = vi.fn();

    applyHangarWarDeployment(
      {
        getPlayer: () => ({ equipWeapon }),
        setStartingLives: vi.fn(),
        getEffectsRegistry: () => ({ applyWeapon }),
      },
      deployment,
    );

    const granted = equipWeapon.mock.calls.map((call) => call[0]);
    expect(granted.sort(), 'the bay hull deploys every one of the seven kinds')
      .toEqual([...SEVEN_WEAPONS].sort());
  });

  it('the combined weapon + power-up list trims at the deployed cap', () => {
    // Eight counted kinds (seven weapons + one power-up) against the bay
    // hull's cap of 7: exactly one kind is trimmed, weapons first. The
    // power-up is `frenzy` — a level-bearing counted kind; consumables like
    // Shield are never grant rows, so they cannot exercise this path.
    const payload = payloadWithHull('hull-5');
    payload.hangar.powerUpLevels = [{ id: 'frenzy', level: 1 }];
    const deployment = buildHangarDeployment(payload);
    const admitted = admittedDeploymentDropIds(deployment);

    expect(deployment.equipmentCap).toBe(POWER_UP_SLOT_CAP + 1);
    // Weapons grant first: the seven weapons fill the cap of 7, so the
    // power-up is the kind trimmed (grant order preserved).
    expect(admitted).toHaveLength(POWER_UP_SLOT_CAP + 1);
    expect(admitted).toContain('options');
    expect(admitted).not.toContain('frenzy');
  });

  it('a maxed hull (ceiling 8) admits the full eight-kind list', () => {
    // The ceiling is authored through the deployment's cap field directly: the
    // trim admits eight kinds and would only trim a ninth.
    const payload = payloadWithHull('hull-5');
    payload.hangar.powerUpLevels = [{ id: 'frenzy', level: 1 }];
    const deployment: HangarWarDeployment = {
      ...buildHangarDeployment(payload),
      equipmentCap: MAX_EQUIPMENT_SLOTS,
    };
    const admitted = admittedDeploymentDropIds(deployment);

    expect(admitted).toHaveLength(MAX_EQUIPMENT_SLOTS);
    expect(admitted).toContain('options');
    expect(admitted).toContain('frenzy');
  });
});