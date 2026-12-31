/**
 * Hangar-war deployment launch-data tests (AH-0MVUXC2DD003HN0I).
 *
 * A deployment is pure data: the hangar-resolved loadout, the target hex's
 * aggression-selected campaign level and a deterministic seed. These tests
 * pin the resolution rules (weakest unheld hex, aggression → level, hull +
 * modifier lives) and the defensive launch-data guard that keeps a malformed
 * payload from turning the arcade run into something else.
 */

import { describe, expect, it, vi } from 'vitest';

import { MAX_LIVES, MAX_LEVEL } from '../../core/GameState';
import { MAX_EQUIPMENT_SLOTS, POWER_UP_SLOT_CAP } from '../../core/constants';
import { VALID_HANGAR_WAR_PAYLOAD } from '../../core/hangarWar/fixtures';
import type { HangarWarPayload } from '../../core/hangarWar/types';
import { createInMemoryHangarWarStorage } from '../../core/hangarWar/storage';
import { HANGAR_CATALOGUE } from '../../data/hangarCatalogue';
import { purchaseHangarEntry } from './hangarScreen';
import {
  buyHangarUpgrade,
  createDefaultPayload,
  loadHangarWarPayload,
  saveHangarWarPayload,
} from '../../core/hangarWar/hangarWarStore';
import {
  DEPLOYMENT_WAVE_COUNT,
  HANGAR_WAR_DEPLOYMENT_KIND,
  applyHangarWarDeployment,
  applyHullSpeedToShipConfig,
  buildHangarDeployment,
  deploymentLevelForAggression,
  deploymentRingIndex,
  readHangarWarDeployment,
  selectDeploymentHex,
  truncateCampaignForDeployment,
  type HangarWarDeployment,
} from './hangarDeployment';
import { availableDropIdsAtRing } from '../../core/hangarWar/availability';
import { loadShipConfig } from '../../core/config';
import { LEVELS, type LevelDefinition, type WaveDefinition } from '../../waves/Formations';
import { buildSequencedLevels } from '../../waves/sequencedLevels';

/** Deep, detached copy of a fixture payload. */
function clone(payload: HangarWarPayload): HangarWarPayload {
  return JSON.parse(JSON.stringify(payload)) as HangarWarPayload;
}

/**
 * A war with a fielded fleet (hull-2 + plating, two starting weapons) and two
 * unheld hexes of different aggression, so every resolution rule is exercised.
 */
function fieldedPayload(): HangarWarPayload {
  const payload = clone(VALID_HANGAR_WAR_PAYLOAD);
  return {
    ...payload,
    hangar: {
      ...payload.hangar,
      unlockedHulls: ['hull-1', 'hull-2'],
      unlockedWeapons: ['spread', 'wave_laser'],
      // The bought wave laser's plan (parent AH-0MX6S3ZQ1009CRMS).
      ownedPlans: { weapons: ['wave_laser'], powerUps: [] },
      ownedModifiers: ['hardened_plating'],
      activeHull: 'hull-2',
      activeLoadout: {
        startingWeapons: ['spread', 'wave_laser'],
        modifiers: ['hardened_plating'],
      },
    },
    ring: {
      ringIndex: 1,
      hexes: [
        {
          id: 'hex-held',
          q: 1,
          r: 0,
          held: true,
          aggression: 0,
          defender: null,
          bossDefeated: true,
          grantedWeapon: 'waveLaser',
        },
        {
          id: 'hex-easy',
          q: 0,
          r: 1,
          held: false,
          aggression: 2,
          defender: null,
          bossDefeated: false,
          grantedWeapon: null,
        },
        {
          id: 'hex-hard',
          q: -1,
          r: 0,
          held: false,
          aggression: 8,
          defender: null,
          bossDefeated: false,
          grantedWeapon: 'ricochet',
        },
      ],
    },
  };
}

describe('deploymentLevelForAggression (AH-0MVUXC2DD003HN0I)', () => {
  it('maps aggression 0 to the shipped opening level', () => {
    expect(deploymentLevelForAggression(0)).toBe(1);
  });

  it('advances one campaign level per point of aggression', () => {
    expect(deploymentLevelForAggression(1)).toBe(2);
    expect(deploymentLevelForAggression(3)).toBe(4);
    expect(deploymentLevelForAggression(5)).toBe(6);
  });

  it('clamps at the campaign maximum', () => {
    expect(deploymentLevelForAggression(MAX_LEVEL)).toBe(MAX_LEVEL);
    expect(deploymentLevelForAggression(MAX_LEVEL + 99)).toBe(MAX_LEVEL);
  });

  it('is total for negative, fractional and non-finite aggression', () => {
    expect(deploymentLevelForAggression(-5)).toBe(1);
    expect(deploymentLevelForAggression(3.9)).toBe(4);
    expect(deploymentLevelForAggression(Number.NaN)).toBe(1);
    expect(deploymentLevelForAggression(Number.POSITIVE_INFINITY)).toBe(1);
  });
});

describe('selectDeploymentHex (AH-0MVUXC2DD003HN0I)', () => {
  it('picks the weakest unheld hex by default', () => {
    expect(selectDeploymentHex(fieldedPayload())?.id).toBe('hex-easy');
  });

  it('never picks a held hex while an unheld one remains, even if it is calmer', () => {
    const payload = fieldedPayload();
    // hex-held has aggression 0 and is the calmest hex overall.
    expect(selectDeploymentHex(payload)?.id).not.toBe('hex-held');
  });

  it('honours an explicitly requested hex', () => {
    expect(selectDeploymentHex(fieldedPayload(), 'hex-hard')?.id).toBe('hex-hard');
  });

  it('falls back to the weakest hex of the ring when every hex is held', () => {
    const payload = fieldedPayload();
    payload.ring.hexes = payload.ring.hexes.map((hex) => ({ ...hex, held: true }));
    expect(selectDeploymentHex(payload)?.id).toBe('hex-held');
  });

  it('returns null for a ring with no hexes', () => {
    expect(selectDeploymentHex(createDefaultPayload(1))).toBeNull();
  });

  it('ignores an unknown requested hex id', () => {
    expect(selectDeploymentHex(fieldedPayload(), 'no-such-hex')?.id).toBe('hex-easy');
  });
});

describe('buildHangarDeployment (AH-0MVUXC2DD003HN0I)', () => {
  it('builds the minimal starting kit for a fresh war', () => {
    const deployment = buildHangarDeployment(createDefaultPayload(7));
    expect(deployment.kind).toBe(HANGAR_WAR_DEPLOYMENT_KIND);
    expect(deployment.hexId).toBeNull();
    expect(deployment.aggression).toBe(0);
    expect(deployment.startLevel).toBe(1);
    expect(deployment.hullId).toBe('hull-1');
    expect(deployment.startingLives).toBe(3);
    expect(deployment.speedMultiplier).toBe(1);
    // A fresh war is granted no free slot weapon (AH-0MXBCFE36007SV9C): the
    // first deployment flies only the always-mounted cannon, so the starting
    // loadout is empty.
    expect(deployment.startingWeapons).toEqual([]);
    expect(deployment.modifiers).toEqual([]);
  });

  it('resolves the hangar loadout: active hull stats, starting weapons and modifiers', () => {
    const deployment = buildHangarDeployment(fieldedPayload());
    expect(deployment.hexId).toBe('hex-easy');
    expect(deployment.aggression).toBe(2);
    expect(deployment.startLevel).toBe(3);
    expect(deployment.hullId).toBe('hull-2');
    // Bulwark Hull: 4 lives, 0.85× speed; Hardened Plating adds one life.
    expect(deployment.startingLives).toBe(5);
    expect(deployment.speedMultiplier).toBe(0.85);
    expect(deployment.startingWeapons).toEqual(['spread', 'wave_laser']);
    expect(deployment.modifiers).toEqual(['hardened_plating']);
  });

  it('caps the hull + modifier lives at the run maximum', () => {
    const payload = fieldedPayload();
    payload.hangar.activeHull = 'hull-2';
    // Two copies of the modifier cannot be owned, but a corrupt save can list
    // the id twice; the cap keeps the deployment inside the shipped maximum.
    payload.hangar.activeLoadout.modifiers = [
      'hardened_plating',
      'hardened_plating',
    ];
    expect(buildHangarDeployment(payload).startingLives).toBe(MAX_LIVES);
  });

  it('selects the difficulty from an explicitly requested hex', () => {
    const deployment = buildHangarDeployment(fieldedPayload(), {
      hexId: 'hex-hard',
    });
    expect(deployment.hexId).toBe('hex-hard');
    expect(deployment.aggression).toBe(8);
    // Aggression 8 selects the ninth campaign level (1 + aggression).
    expect(deployment.startLevel).toBe(9);
  });

  it('ramps the target hex\'s aggression with the ring\'s capture progress (AH-0MWFDQ9EY004NO4X)', () => {
    // The producer's ruling: a ring is relatively low at 0 owned hexes and
    // rises \"a little\" as the player takes hexes in it. The deployment is the
    // place the ramp lands, so the tinted aggression must be visible here — it
    // is the number the hangar screen shows and PlayScene launches at.
    const fresh = fieldedPayload();
    // A fresh ring (one of three hexes held) is below the first ramp step, so
    // the authored aggression stands (the ramp is proportional, not per hex).
    expect(
      buildHangarDeployment(fresh, { hexId: 'hex-hard' }).aggression,
    ).toBe(8);

    const captured = fieldedPayload();
    captured.ring.hexes = captured.ring.hexes.map((hex) => {
      if (hex.id !== 'hex-hard') return { ...hex, held: true };
      return hex;
    });
    const ramped = buildHangarDeployment(captured, { hexId: 'hex-hard' });
    // Two of three hexes held: one point of the authored two-point ramp, so the
    // weapon hex deploys at the frontier ceiling and one level higher.
    expect(ramped.aggression).toBe(9);
    expect(ramped.startLevel).toBe(deploymentLevelForAggression(9));
    expect(ramped.startLevel).toBeGreaterThan(
      deploymentLevelForAggression(8),
    );
  });

  it('derives the same seed for the same war and target', () => {
    const first = buildHangarDeployment(fieldedPayload());
    const second = buildHangarDeployment(fieldedPayload());
    expect(second.seed).toBe(first.seed);
    expect(Number.isInteger(first.seed)).toBe(true);
    expect(first.seed).toBeGreaterThanOrEqual(0);
  });

  it('derives a different seed per target aggression', () => {
    const easy = buildHangarDeployment(fieldedPayload(), { hexId: 'hex-easy' });
    const hard = buildHangarDeployment(fieldedPayload(), { hexId: 'hex-hard' });
    expect(hard.seed).not.toBe(easy.seed);
  });

  it('honours an explicit seed override (tests and replay)', () => {
    const deployment = buildHangarDeployment(fieldedPayload(), { seed: 4242 });
    expect(deployment.seed).toBe(4242);
  });

  it('never mutates the payload it resolves from', () => {
    const payload = fieldedPayload();
    const before = JSON.stringify(payload);
    buildHangarDeployment(payload);
    expect(JSON.stringify(payload)).toBe(before);
  });

  it('carries a detached copy of the war it was launched from', () => {
    // AH-0MVUXCBBK004EJIP: the run resolves its capture and its between-sortie
    // tick against exactly the war the map showed — including an injected
    // payload the versioned store never sees.
    const payload = fieldedPayload();
    const deployment = buildHangarDeployment(payload);
    expect(deployment.payload).toEqual(payload);
    expect(deployment.payload).not.toBe(payload);
    expect(readHangarWarDeployment(deployment)!.payload).toEqual(payload);
  });
});

describe('readHangarWarDeployment (AH-0MVUXC2DD003HN0I)', () => {
  it('returns null for the arcade run (absent or non-deployment launch data)', () => {
    expect(readHangarWarDeployment(undefined)).toBeNull();
    expect(readHangarWarDeployment(null)).toBeNull();
    expect(readHangarWarDeployment('hangar-war')).toBeNull();
    expect(readHangarWarDeployment({ demo: false })).toBeNull();
    expect(readHangarWarDeployment({ kind: 'other', startLevel: 1 })).toBeNull();
  });

  it('returns null when the deployment does not state its difficulty', () => {
    expect(
      readHangarWarDeployment({ kind: HANGAR_WAR_DEPLOYMENT_KIND }),
    ).toBeNull();
    expect(
      readHangarWarDeployment({
        kind: HANGAR_WAR_DEPLOYMENT_KIND,
        startLevel: 'hard',
      }),
    ).toBeNull();
  });

  it('round-trips a built deployment', () => {
    const deployment = buildHangarDeployment(fieldedPayload(), {
      hexId: 'hex-hard',
    });
    expect(readHangarWarDeployment(deployment)).toEqual(deployment);
  });

  it('drops an unusable carried payload instead of rejecting the deployment', () => {
    const read = readHangarWarDeployment({
      kind: HANGAR_WAR_DEPLOYMENT_KIND,
      startLevel: 1,
      // An incompatible schema marker: the store's parser rejects it whole, so
      // the deployment simply carries no payload and the run falls back to the
      // stored war.
      payload: { version: 99, hangar: {} },
    });
    expect(read).not.toBeNull();
    expect(read!.payload).toBeUndefined();
  });

  it('normalises out-of-range and wrong-typed fields', () => {
    const read = readHangarWarDeployment({
      kind: HANGAR_WAR_DEPLOYMENT_KIND,
      hexId: 7,
      aggression: -3,
      startLevel: 99,
      seed: 'nope',
      hullId: '',
      startingLives: 99,
      speedMultiplier: -1,
      startingWeapons: ['spread', 3, ''],
      modifiers: ['hardened_plating', null],
    });
    expect(read).not.toBeNull();
    expect(read!.hexId).toBeNull();
    expect(read!.aggression).toBe(0);
    expect(read!.startLevel).toBe(MAX_LEVEL);
    expect(read!.seed).toBe(0);
    expect(read!.hullId).toBe('hull-1');
    expect(read!.startingLives).toBe(MAX_LIVES);
    expect(read!.speedMultiplier).toBe(1);
    expect(read!.startingWeapons).toEqual(['spread']);
    expect(read!.modifiers).toEqual(['hardened_plating']);
  });
});

/**
 * The deployment's resolved equipment cap (parent AH-0MWEUSVJ1007EXJY, slice
 * AH-0MY7ZCJ2Z003F8WT).
 *
 * The cap is **launch data**: the pure economy resolver publishes one number on
 * the deployment, so the run slice consumes it without re-deriving it. There is
 * no second stored bay field and no new storage key — the active hull id stays
 * the single source of truth (producer answer Q3 = a).
 */
describe('the deployment carries the resolved equipment cap (AH-0MY7ZCJ2Z003F8WT)', () => {
  /** A war flying the grant-only upgrade-bay hull. */
  function bayPayload(): HangarWarPayload {
    const payload = fieldedPayload();
    payload.hangar.unlockedHulls = ['hull-1', 'hull-5'];
    payload.hangar.activeHull = 'hull-5';
    return payload;
  }

  it('publishes the base cap for a hull with no authored bays', () => {
    const deployment = buildHangarDeployment(fieldedPayload());
    expect(deployment.hullId).toBe('hull-2');
    expect(deployment.equipmentCap).toBe(POWER_UP_SLOT_CAP);
  });

  it('publishes the base cap plus the authored bays for the bay hull', () => {
    const deployment = buildHangarDeployment(bayPayload());
    expect(deployment.hullId).toBe('hull-5');
    expect(deployment.equipmentCap).toBe(POWER_UP_SLOT_CAP + 1);
  });

  it('round-trips the cap through the launch-data guard', () => {
    const deployment = buildHangarDeployment(bayPayload());
    expect(readHangarWarDeployment(deployment)!.equipmentCap).toBe(
      POWER_UP_SLOT_CAP + 1,
    );
  });

  it('reads a legacy deployment record with no cap field as the base cap', () => {
    const read = readHangarWarDeployment({
      kind: HANGAR_WAR_DEPLOYMENT_KIND,
      startLevel: 1,
    });
    expect(read).not.toBeNull();
    // Presence-based parsing: an absent field is the base, never NaN or 0.
    expect(read!.equipmentCap).toBe(POWER_UP_SLOT_CAP);
  });

  it('clamps an out-of-range cap into [base, ceiling]', () => {
    const read = (equipmentCap: unknown): number =>
      readHangarWarDeployment({
        kind: HANGAR_WAR_DEPLOYMENT_KIND,
        startLevel: 1,
        equipmentCap,
      })!.equipmentCap;

    expect(read(MAX_EQUIPMENT_SLOTS + 1)).toBe(MAX_EQUIPMENT_SLOTS);
    expect(read(POWER_UP_SLOT_CAP - 1)).toBe(POWER_UP_SLOT_CAP);
    // The same defensive posture as the other launch stats: a wrong-typed or
    // non-finite field reads as the base rather than poisoning the run.
    expect(read('seven')).toBe(POWER_UP_SLOT_CAP);
    expect(read(Number.NaN)).toBe(POWER_UP_SLOT_CAP);
  });

  it('writes no bay field to the persisted war payload (Q3 = a)', () => {
    const deployment = buildHangarDeployment(bayPayload());
    const serialised = JSON.stringify(deployment.payload);
    // The cap is resolved launch data only: the stored war keeps the active
    // hull id as the single source of truth, so no bay/cap key is ever written.
    expect(serialised).not.toContain('upgradeBays');
    expect(serialised).not.toContain('equipmentCap');
  });
});

describe('applyHangarWarDeployment (AH-0MVUXC2DD003HN0I)', () => {
  it('applies the starting lives and weapons through the shared seams', () => {
    const deployment = buildHangarDeployment(fieldedPayload());
    const setStartingLives = vi.fn();
    const equipWeapon = vi.fn();
    const applyWeapon = vi.fn();
    applyHangarWarDeployment(
      {
        getPlayer: () => ({ equipWeapon }),
        setStartingLives,
        getEffectsRegistry: () => ({ applyWeapon }),
      },
      deployment,
    );
    expect(setStartingLives).toHaveBeenCalledWith(5);
    // Each capped starting weapon is granted to the registry **and** to the
    // player through the one shared permanent-grant seam, so the HUD renders
    // the same state the player holds (AH-0MWCFKHWD002RKX9).
    expect(applyWeapon.mock.calls).toEqual([
      ['spread', true],
      ['wave_laser', true],
    ]);
    expect(equipWeapon.mock.calls).toEqual([
      ['spread', true],
      ['wave_laser', true],
    ]);
  });

  it('keeps today\'s player-only grant when no registry seam is supplied', () => {
    // Pure callers and older launch data pass no registry: the deployments
    // must stay total and equivalent to the pre-fix behaviour.
    const deployment = buildHangarDeployment(fieldedPayload());
    const setStartingLives = vi.fn();
    const equipWeapon = vi.fn();

    applyHangarWarDeployment(
      { getPlayer: () => ({ equipWeapon }), setStartingLives },
      deployment,
    );

    expect(equipWeapon.mock.calls).toEqual([
      ['spread', true],
      ['wave_laser', true],
    ]);
  });

  it('equips nothing for an empty loadout, so the run keeps only the cannon', () => {
    // Model the legacy / post-battle-reset state: the starter is owned but the
    // loadout is empty, which stays a legal deployment (AH-0MVZJ6V1J001DA9D).
    const payload = createDefaultPayload(7);
    payload.hangar.activeLoadout = { startingWeapons: [], modifiers: [] };
    const deployment = buildHangarDeployment(payload);
    const setStartingLives = vi.fn();
    const equipWeapon = vi.fn();
    const applyWeapon = vi.fn();

    applyHangarWarDeployment(
      {
        getPlayer: () => ({ equipWeapon }),
        setStartingLives,
        getEffectsRegistry: () => ({ applyWeapon }),
      },
      deployment,
    );

    expect(deployment.startingWeapons).toEqual([]);
    expect(equipWeapon).not.toHaveBeenCalled();
    expect(applyWeapon).not.toHaveBeenCalled();
    // The hull's run stats still apply: only the extra weapons are gone.
    expect(setStartingLives).toHaveBeenCalledWith(3);
  });

  it('still applies the lives when the player has not spawned yet', () => {
    const deployment = buildHangarDeployment(fieldedPayload());
    const setStartingLives = vi.fn();
    applyHangarWarDeployment(
      { getPlayer: () => null, setStartingLives },
      deployment,
    );
    expect(setStartingLives).toHaveBeenCalledWith(5);
  });

  it('trims a starting-weapon list to the six-slot cap (AH-0MVVF0POV001JNKX)', () => {
    // A fleet may own and equip more weapons than a run can hold; the
    // deployment applies them through the shared pool so a run can never start
    // above `POWER_UP_SLOT_CAP` counted kinds (parent AH-0MVLIJT3M005HPHF).
    const deployment = {
      ...buildHangarDeployment(fieldedPayload()),
      startingWeapons: [
        'spread',
        'dual',
        'rapid',
        'wave_laser',
        'ricochet',
        'cluster',
        'options',
      ] as const,
    };
    const setStartingLives = vi.fn();
    const equipWeapon = vi.fn();
    const applyWeapon = vi.fn();

    applyHangarWarDeployment(
      {
        getPlayer: () => ({ equipWeapon }),
        setStartingLives,
        getEffectsRegistry: () => ({ applyWeapon }),
      },
      deployment,
    );

    const cappedIds = [
      'spread',
      'dual',
      'rapid',
      'wave_laser',
      'ricochet',
      'cluster',
    ];
    // The cap is applied once, before granting, and both seams receive
    // exactly the admitted kinds in the same order.
    expect(equipWeapon.mock.calls.map(([id]) => id)).toEqual(cappedIds);
    expect(applyWeapon.mock.calls.map(([id]) => id)).toEqual(cappedIds);
    expect(equipWeapon.mock.calls.every(([, permanent]) => permanent === true)).toBe(
      true,
    );
    expect(applyWeapon.mock.calls.every(([, permanent]) => permanent === true)).toBe(
      true,
    );
  });

  it('scales the ship config by the hull speed multiplier', () => {
    const base = loadShipConfig();
    const deployment = buildHangarDeployment(fieldedPayload());
    const scaled = applyHullSpeedToShipConfig(base, deployment);
    expect(scaled.maxSpeed).toBeCloseTo(base.maxSpeed * 0.85, 5);
    expect(scaled.thrustAcceleration).toBeCloseTo(
      base.thrustAcceleration * 0.85,
      5,
    );
    expect(scaled.asteroidsReverseMaxSpeed).toBeCloseTo(
      base.asteroidsReverseMaxSpeed * 0.85,
      5,
    );
    // The untouched tuning and rendering values are carried through.
    expect(scaled.frictionDeceleration).toBe(base.frictionDeceleration);
    expect(scaled.shipSize).toBe(base.shipSize);
    // The input config is never mutated.
    expect(base.maxSpeed).not.toBeCloseTo(scaled.maxSpeed, 5);
  });

  it('leaves a 1x hull ship config unchanged', () => {
    const base = loadShipConfig();
    const deployment = buildHangarDeployment(createDefaultPayload(1));
    const scaled = applyHullSpeedToShipConfig(base, deployment);
    expect(scaled).toEqual(base);
    expect(scaled).not.toBe(base);
  });
});

describe('truncateCampaignForDeployment (AH-0MWDCBVQ700579WS)', () => {
  /** A `DEPLOYMENT_WAVE_COUNT`-wide level with ten authored waves. */
  function authoredLevel(): LevelDefinition {
    return {
      level: 1,
      name: 'Authored',
      waves: Array.from({ length: 10 }, (_, index) => {
        const wave: WaveDefinition = {
          groups: [{
            enemyKey: 'scout',
            formation: 'v',
            count: index + 1,
            spacingX: 30,
            spacingY: 26,
            startX: 100,
            startY: 100,
          }],
          shootEnabled: index >= 3,
        };
        // The shipped authored shape: the mini-boss flag lives on wave 10.
        if (index === 9) wave.miniBoss = true;
        return wave;
      }),
    };
  }

  /** True when `wave` carries the mini-boss flag. */
  const isMiniBoss = (wave: WaveDefinition): boolean => wave.miniBoss === true;

  it('keeps the first five waves and makes wave 5 the mini-boss wave', () => {
    const [level] = truncateCampaignForDeployment([authoredLevel()]);
    expect(level.waves).toHaveLength(DEPLOYMENT_WAVE_COUNT);
    // Waves 1–4 keep their authored content and carry no mini-boss flag.
    level.waves.slice(0, DEPLOYMENT_WAVE_COUNT - 1).forEach((wave, index) => {
      expect(wave.groups).toEqual([{
        enemyKey: 'scout',
        formation: 'v',
        count: index + 1,
        spacingX: 30,
        spacingY: 26,
        startX: 100,
        startY: 100,
      }]);
      expect(wave.shootEnabled).toBe(index >= 3);
      expect(isMiniBoss(wave)).toBe(false);
    });
    // Wave 5 is the level's single mini-boss encounter.
    expect(isMiniBoss(level.waves[DEPLOYMENT_WAVE_COUNT - 1])).toBe(true);
    expect(level.waves.filter(isMiniBoss)).toHaveLength(1);
  });

  it('flags the last wave when a level has fewer than five waves', () => {
    const short: LevelDefinition = {
      level: 2,
      name: 'Short',
      waves: [
        { groups: [{ enemyKey: 'scout', formation: 'v', count: 2, spacingX: 30, spacingY: 26, startX: 100, startY: 100 }], shootEnabled: false },
        { groups: [{ enemyKey: 'tank', formation: 'rect', count: 1, spacingX: 52, spacingY: 46, startX: 100, startY: 100 }], shootEnabled: false },
        { groups: [{ enemyKey: 'scout', formation: 'v', count: 3, spacingX: 30, spacingY: 26, startX: 100, startY: 100 }], shootEnabled: false },
      ],
    };
    const [level] = truncateCampaignForDeployment([short]);
    expect(level.waves).toHaveLength(3);
    expect(level.waves.filter(isMiniBoss)).toHaveLength(1);
    expect(isMiniBoss(level.waves[2])).toBe(true);
    expect(isMiniBoss(level.waves[0])).toBe(false);
    expect(isMiniBoss(level.waves[1])).toBe(false);
  });

  it('truncates every level of the static LEVELS campaign', () => {
    const campaign = truncateCampaignForDeployment(LEVELS);
    expect(campaign).toHaveLength(LEVELS.length);
    for (const level of campaign) {
      expect(level.waves).toHaveLength(DEPLOYMENT_WAVE_COUNT);
      expect(level.waves.filter(isMiniBoss)).toHaveLength(1);
      expect(isMiniBoss(level.waves[DEPLOYMENT_WAVE_COUNT - 1])).toBe(true);
    }
  });

  it('truncates every level of the sequenced campaign', () => {
    const sequenced = buildSequencedLevels();
    expect(sequenced.length).toBeGreaterThan(0);
    const campaign = truncateCampaignForDeployment(sequenced);
    expect(campaign).toHaveLength(sequenced.length);
    for (const level of campaign) {
      expect(level.waves).toHaveLength(DEPLOYMENT_WAVE_COUNT);
      expect(level.waves.filter(isMiniBoss)).toHaveLength(1);
      expect(isMiniBoss(level.waves[DEPLOYMENT_WAVE_COUNT - 1])).toBe(true);
    }
  });

  it('is a pure transform: the authored campaign is never mutated', () => {
    const snapshot = JSON.stringify(LEVELS);
    truncateCampaignForDeployment(LEVELS);
    expect(JSON.stringify(LEVELS)).toBe(snapshot);
    // The arcade campaign keeps its ten waves and its wave-10 mini-boss.
    expect(LEVELS[0].waves).toHaveLength(10);
    expect(LEVELS[0].waves.every((wave, index) =>
      isMiniBoss(wave) === (index === 9),
    )).toBe(true);
  });

  it("never changes difficulty: kept waves' groups and shoot flags match the source", () => {
    const source = authoredLevel();
    const [level] = truncateCampaignForDeployment([source]);
    source.waves.slice(0, DEPLOYMENT_WAVE_COUNT).forEach((wave, index) => {
      expect(level.waves[index].groups).toEqual(wave.groups);
      expect(level.waves[index].shootEnabled).toBe(wave.shootEnabled);
    });
    // Fresh objects: mutating the output cannot touch the authored data.
    expect(level.waves[0]).not.toBe(source.waves[0]);
  });
});

// ── Permanent levels through build/apply (AH-0MWI5AG1X0007XZH) ────────────
//
// A deployment carries the hangar's bought permanent levels as launch data and
// grants them onto the run player through the **one** permanent-grant seam, so
// `Player.getWeaponLevels()` / `getPowerUpLevels()` — the accessors the
// victory-time capture snapshot reads — report the bought levels with no
// capture-side change. Only permanent grants are made: no temporary/timed
// stack is ever opened.

describe('hangar deployment permanent levels (AH-0MWI5AG1X0007XZH)', () => {
  /**
   * The fielded fleet with **two purchases** on `wave_laser` (through the real
   * purchase path, so its level is base 1 → 2 → 3) and two persisted power-up
   * levels (the hangar's owned rows: a power-up's level row is its ownership
   * record).
   */
  function upgradedPayload(): HangarWarPayload {
    const payload = fieldedPayload();
    payload.hangar.bankedMinerals = 5_000;
    payload.hangar.bankedCores = 20;
    const first = buyHangarUpgrade(payload, 'wave_laser', { ringIndex: 1 });
    const second = buyHangarUpgrade(first.payload, 'wave_laser', { ringIndex: 1 });
    return {
      ...second.payload,
      hangar: {
        ...second.payload.hangar,
        powerUpLevels: [
          { id: 'bomb', level: 2 },
          { id: 'magnet', level: 1 },
        ],
      },
    };
  }

  it('carries the bought levels with the loadout (base level 1 for an unupgraded weapon)', () => {
    const deployment = buildHangarDeployment(upgradedPayload());

    expect(deployment.weaponLevels).toEqual([
      { id: 'spread', level: 1 },
      { id: 'wave_laser', level: 3 },
    ]);
    expect(deployment.powerUpLevels).toEqual([
      { id: 'bomb', level: 2 },
      { id: 'magnet', level: 1 },
    ]);
  });

  it('does not carry a level for a weapon outside the loadout', () => {
    const payload = upgradedPayload();
    payload.hangar.weaponLevels!.push({ id: 'dual', level: 3 });

    const deployment = buildHangarDeployment(payload);

    // The run never carries `dual`, so its level has nothing to strengthen.
    expect(deployment.weaponLevels.map((row) => row.id)).toEqual([
      'spread',
      'wave_laser',
    ]);
  });

  it('grants every bought level through the shared permanent-grant seam (AC3)', () => {
    const deployment = buildHangarDeployment(upgradedPayload());
    const applyWeapon = vi.fn().mockReturnValue(true);
    const applyCollect = vi.fn();
    const equipWeapon = vi.fn();
    const collectPowerUp = vi.fn();

    applyHangarWarDeployment(
      {
        getPlayer: () => ({ equipWeapon, collectPowerUp }),
        getEffectsRegistry: () => ({ applyWeapon, applyCollect }),
      },
      deployment,
    );

    // One permanent grant per level: the run-scoped permanent level rises
    // exactly to the hangar's bought level (spread base 1 + wave_laser 3).
    expect(applyWeapon.mock.calls).toEqual([
      ['spread', true],
      ['wave_laser', true],
      ['wave_laser', true],
      ['wave_laser', true],
    ]);
    expect(equipWeapon.mock.calls).toEqual(applyWeapon.mock.calls);
    expect(applyCollect.mock.calls).toEqual([
      ['bomb', true],
      ['bomb', true],
      ['magnet', true],
    ]);
    // The registry owns the level store, so the player fallback never doubles
    // the grant.
    expect(collectPowerUp).not.toHaveBeenCalled();
  });

  it('grants the player-only fallback without an effect registry', () => {
    const deployment = buildHangarDeployment(upgradedPayload());
    const equipWeapon = vi.fn();
    const collectPowerUp = vi.fn();

    applyHangarWarDeployment(
      { getPlayer: () => ({ equipWeapon, collectPowerUp }) },
      deployment,
    );

    expect(equipWeapon.mock.calls).toEqual([
      ['spread', true],
      ['wave_laser', true],
      ['wave_laser', true],
      ['wave_laser', true],
    ]);
    expect(collectPowerUp.mock.calls).toEqual([
      ['bomb', true],
      ['bomb', true],
      ['magnet', true],
    ]);
  });

  it('counts power-up levels against the shared six-slot cap (parity)', () => {
    const base = buildHangarDeployment(upgradedPayload());
    const weapons = [
      'spread',
      'dual',
      'rapid',
      'wave_laser',
      'ricochet',
      'cluster',
    ] as const;
    const deployment = {
      ...base,
      startingWeapons: [...weapons],
      weaponLevels: weapons.map((id) => ({ id, level: 1 })),
      powerUpLevels: [{ id: 'bomb' as const, level: 2 }],
    };
    const applyWeapon = vi.fn().mockReturnValue(true);
    const applyCollect = vi.fn();

    applyHangarWarDeployment(
      {
        getPlayer: () => ({ equipWeapon: vi.fn() }),
        getEffectsRegistry: () => ({ applyWeapon, applyCollect }),
      },
      deployment,
    );

    // The six weapons fill the pool, so the upgraded power-up is trimmed: the
    // cap applies to the whole pre-grant list, not per kind.
    expect(applyWeapon).toHaveBeenCalledTimes(POWER_UP_SLOT_CAP);
    expect(applyCollect).not.toHaveBeenCalled();
  });

  it('replays the levels through a save/load round-trip (AC2)', () => {
    const storage = createInMemoryHangarWarStorage();
    saveHangarWarPayload(upgradedPayload(), storage);

    const replayed = buildHangarDeployment(loadHangarWarPayload(storage)!);

    expect(replayed.weaponLevels).toEqual([
      { id: 'spread', level: 1 },
      { id: 'wave_laser', level: 3 },
    ]);
    expect(replayed.powerUpLevels).toEqual([
      { id: 'bomb', level: 2 },
      { id: 'magnet', level: 1 },
    ]);
  });

  it('round-trips the levels through the defensive launch-data guard (AC3)', () => {
    const deployment = buildHangarDeployment(upgradedPayload());

    const read = readHangarWarDeployment(JSON.parse(JSON.stringify(deployment)));

    expect(read).not.toBeNull();
    expect(read!.weaponLevels).toEqual(deployment.weaponLevels);
    expect(read!.powerUpLevels).toEqual(deployment.powerUpLevels);
  });

  it('normalises corrupt launch-data levels instead of rejecting the deployment (AC5)', () => {
    const read = readHangarWarDeployment({
      kind: HANGAR_WAR_DEPLOYMENT_KIND,
      startLevel: 2,
      weaponLevels: [
        { id: 'spread', level: 99 },
        { id: 'spread', level: 2 },
        { id: 'shield', level: 2 },
        null,
        'junk',
      ],
      powerUpLevels: [
        { id: 'bomb', level: 2 },
        { id: 'extra_life', level: 2 },
        { id: 'wave_laser', level: 2 },
        { id: 'magnet', level: 0 },
      ],
    });

    expect(read).not.toBeNull();
    // The storage ceiling is the campaign MAX_LEVEL (a grant-raised row above
    // the purchase ladder persists; AH-0MXWT7FDM000Q2DH), so a corrupt 99
    // clamps down to MAX_LEVEL.
    expect(read!.weaponLevels).toEqual([
      { id: 'spread', level: MAX_LEVEL },
    ]);
    expect(read!.powerUpLevels).toEqual([{ id: 'bomb', level: 2 }]);
  });

  it('carries no levels for a deployment built from a pre-upgrade save', () => {
    const deployment = buildHangarDeployment(fieldedPayload());

    // Every carried weapon is granted at its base level and no power-up level
    // exists, so the run is exactly today's.
    expect(deployment.weaponLevels.every((row) => row.level === 1)).toBe(true);
    expect(deployment.powerUpLevels).toEqual([]);
  });
});

// ── Power-up ownership reaches the deployment (AH-0MWKT12BT001106T) ───────
//
// Parent AH-0MWKT12BT001106T (child AH-0MWKXPIWL007VB8E, red-first). Buying a
// power-up seeds its level-1 row in one payload write, so the **existing**
// deploy grant carries it onto the run `Player` on the very next deployment —
// and a bought upgrade travels the same path.
//
// RED until the power-up unlock kind + owned set + purchase seeding land.

interface DeploymentPowerUpView {
  readonly id: string;
  readonly kind: string;
  readonly powerUpId?: string;
  readonly minRing: number;
}

/** The first authored power-up unlock, read structurally (red-first). */
function shippedPowerUpUnlock(): DeploymentPowerUpView {
  const unlocks = (HANGAR_CATALOGUE as unknown as readonly DeploymentPowerUpView[]).filter(
    (entry) => entry.kind === 'power-up',
  );
  expect(unlocks.length, 'authored power-up unlock entries').toBeGreaterThan(0);
  return unlocks[0];
}

/** A funded fleet past every ring gate, so a purchase always succeeds. */
function fundedPowerUpPayload(): HangarWarPayload {
  const payload = fieldedPayload();
  payload.hangar.bankedMinerals = 1_000_000;
  payload.hangar.bankedCores = 10_000;
  payload.ring = { ...payload.ring, ringIndex: 3 };
  return payload;
}

describe('hangar deployment — power-up ownership (AH-0MWKT12BT001106T, red-first)', () => {
  it('carries the seeded level-1 row of a bought power-up into the deployment', () => {
    const unlock = shippedPowerUpUnlock();
    const powerUpId = (unlock.powerUpId ?? unlock.id) as string;

    const purchased = purchaseHangarEntry(fundedPowerUpPayload(), unlock.id);
    expect(purchased.ok).toBe(true);

    const deployment = buildHangarDeployment(purchased.payload);

    // The first sortie after buying starts with the power-up at its base level.
    expect(deployment.powerUpLevels).toEqual([{ id: powerUpId, level: 1 }]);
  });

  it('grants the raised level of a bought-then-upgraded power-up onto the run player', () => {
    const unlock = shippedPowerUpUnlock();
    const powerUpId = (unlock.powerUpId ?? unlock.id) as string;

    const purchased = purchaseHangarEntry(fundedPowerUpPayload(), unlock.id);
    expect(purchased.ok).toBe(true);

    const upgraded = buyHangarUpgrade(purchased.payload, powerUpId, { ringIndex: 3 });
    expect(upgraded.ok).toBe(true);
    expect(upgraded.reason).toBeNull();

    const deployment = buildHangarDeployment(upgraded.payload);
    // One purchase step above the seeded base: level 1 → 2.
    expect(deployment.powerUpLevels).toEqual([{ id: powerUpId, level: 2 }]);

    const applyCollect = vi.fn();
    applyHangarWarDeployment(
      {
        getPlayer: () => ({ equipWeapon: vi.fn(), collectPowerUp: vi.fn() }),
        getEffectsRegistry: () => ({
          applyWeapon: vi.fn().mockReturnValue(true),
          applyCollect,
        }),
      },
      deployment,
    );

    // One permanent grant per bought level — exactly what the run's
    // `getPowerUpLevels()` reads when it starts.
    expect(applyCollect.mock.calls).toEqual([
      [powerUpId, true],
      [powerUpId, true],
    ]);
  });
});

/**
 * No free starter weapon — first-deployment contract
 * (AH-0MXBCFE36007SV9C, superseding AH-0MWWM4YSH00078CI).
 *
 * A fresh war is granted no free slot weapon, so every seed's first deployment
 * must carry an empty starting loadout and fly only the always-mounted
 * `cannon`. This pins the end-to-end seam from `createDefaultPayload` through
 * `buildHangarDeployment`.
 */
describe('buildHangarDeployment — no free starter weapon (AH-0MXBCFE36007SV9C)', () => {
  it('deploys a fresh war with no slot weapon for every seed', () => {
    for (const seed of [0, 7, 42, 1234]) {
      const payload = createDefaultPayload(seed);
      expect(
        buildHangarDeployment(payload).startingWeapons,
        `seed ${seed}`,
      ).toEqual([]);
    }
  });
});

/**
 * Bought evolutions travel with the deployment (AH-0MX4WTJVP009TPT5 AC1).
 *
 * The hangar's `unlockedEvolutions` is the only source of the run's purchase
 * permission: a deployment carries it, a launch payload without it grants
 * nothing, and the player seam receives exactly the bought ids.
 */
describe('hangar deployment bought evolutions (AH-0MX4WTJVP009TPT5)', () => {
  /** A payload with `unlockedEvolutions` overridden. */
  function payloadBought(bought: string[] | undefined): HangarWarPayload {
    const payload = fieldedPayload();
    if (bought === undefined) {
      delete (payload.hangar as { unlockedEvolutions?: string[] })
        .unlockedEvolutions;
    } else {
      payload.hangar.unlockedEvolutions = bought;
    }
    return payload;
  }

  it('carries the bought set from the hangar into the deployment', () => {
    const deployment = buildHangarDeployment(
      payloadBought(['chain_ricochet', 'fan_escort']),
    );
    expect(deployment.evolutions).toEqual(['chain_ricochet', 'fan_escort']);
  });

  it('carries nothing for a save written before evolutions were purchasable', () => {
    expect(buildHangarDeployment(payloadBought(undefined)).evolutions).toEqual(
      [],
    );
    expect(buildHangarDeployment(payloadBought([])).evolutions).toEqual([]);
  });

  it('drops an unknown evolved id from launch data (defensive parsing)', () => {
    const deployment = buildHangarDeployment(
      payloadBought(['chain_ricochet', 'not_a_fusion']),
    );
    const read = readHangarWarDeployment(
      JSON.parse(JSON.stringify(deployment)),
    )!;
    expect(read.evolutions).toEqual(['chain_ricochet']);

    const forged = {
      ...JSON.parse(JSON.stringify(deployment)),
      evolutions: ['not_a_fusion', 42, null, '  '],
    };
    expect(readHangarWarDeployment(forged)!.evolutions).toEqual([]);
    // A launch payload with no field at all reads as nothing bought.
    const missing = { ...JSON.parse(JSON.stringify(deployment)) };
    delete missing.evolutions;
    expect(readHangarWarDeployment(missing)!.evolutions).toEqual([]);
  });

  it('grants the bought evolutions to the player through the shared seam', () => {
    const deployment = buildHangarDeployment(
      payloadBought(['chain_ricochet', 'fan_escort']),
    );
    const grantPurchasedEvolutions = vi.fn();
    applyHangarWarDeployment(
      {
        getPlayer: () => ({
          equipWeapon: vi.fn(),
          grantPurchasedEvolutions,
        }),
      },
      deployment,
    );
    expect(grantPurchasedEvolutions).toHaveBeenCalledWith([
      'chain_ricochet',
      'fan_escort',
    ]);
  });

  it('stays total for a player without the evolution seam', () => {
    const deployment = buildHangarDeployment(payloadBought(['chain_ricochet']));
    expect(() =>
      applyHangarWarDeployment({ getPlayer: () => ({ equipWeapon: vi.fn() }) }, deployment),
    ).not.toThrow();
  });
});

/** A deployment carrying only the ring inputs under test. */
function deploymentForRing(
  hexId: string | null,
  payloadRingIndex: unknown,
  includePayload = true,
): HangarWarDeployment {
  const base = buildHangarDeployment(fieldedPayload());
  if (!includePayload) {
    const withoutPayload: HangarWarDeployment = { ...base };
    delete (withoutPayload as { payload?: HangarWarPayload }).payload;
    return { ...withoutPayload, hexId };
  }
  return {
    ...base,
    hexId,
    payload: {
      ...base.payload!,
      ring: {
        ringIndex: payloadRingIndex as number,
        hexes: [],
      },
    },
  };
}

describe('deploymentRingIndex (AH-0MXCJO9F0002K66D)', () => {
  it('AC1 — reads the ring encoded by the generated hex id first', () => {
    expect(deploymentRingIndex(deploymentForRing('hex-r2-4', 1))).toBe(2);
    expect(deploymentRingIndex(deploymentForRing('hex-r3-12', undefined))).toBe(
      3,
    );
  });

  it('AC1 — reads the ring of a hex-id deployment without a carried payload', () => {
    expect(deploymentRingIndex(deploymentForRing('hex-r2-1', 0, false))).toBe(
      2,
    );
  });

  it('AC1 — falls back to the payload ring when the hex id carries no ring', () => {
    expect(deploymentRingIndex(deploymentForRing(null, 2))).toBe(2);
    expect(deploymentRingIndex(deploymentForRing('hex-easy', 3))).toBe(3);
    expect(deploymentRingIndex(deploymentForRing('hex-r0-1', 2))).toBe(2);
    expect(deploymentRingIndex(deploymentForRing('hex-r2-0', 2))).toBe(2);
  });

  it('AC1/AC5 — an unresolvable ring defaults to ring 1 and never empties the pool', () => {
    const cases = [
      deploymentForRing(null, undefined),
      deploymentForRing(null, 0),
      deploymentForRing('unknown', -4),
      deploymentForRing('unknown', 2.5),
      deploymentForRing('unknown', Number.NaN),
      deploymentForRing('unknown', Number.POSITIVE_INFINITY),
      deploymentForRing('unknown', '2'),
      deploymentForRing(null, 0, false),
      {
        ...buildHangarDeployment(fieldedPayload()),
        hexId: 'not-a-hex',
        payload: { ring: undefined },
      } as unknown as HangarWarDeployment,
      {} as unknown as HangarWarDeployment,
    ];
    for (const deployment of cases) {
      const ring = deploymentRingIndex(deployment);
      expect(ring).toBe(1);
      expect(availableDropIdsAtRing(ring).size).toBeGreaterThan(0);
    }
    expect(deploymentRingIndex(null)).toBe(1);
    expect(deploymentRingIndex(undefined)).toBe(1);
  });

  it('AC1 — passes a valid positive integer payload ring through', () => {
    expect(deploymentRingIndex(deploymentForRing('unknown', 3))).toBe(3);
  });
});
