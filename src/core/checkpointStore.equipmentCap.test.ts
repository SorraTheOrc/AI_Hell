/**
 * The checkpoint trim honours the run's equipment cap
 * (AH-0MY7ZD3S5007H4HE, parent AH-0MWEUSVJ1007EXJY).
 *
 * `capCheckpointLoadout` takes the run cap, so a resumed bay run keeps the
 * capacity its hull authorises while a base run still never admits a seventh
 * counted kind. `saveCheckpoint` threads the cap through the same save-side
 * gate.
 *
 * @module core/checkpointStore.equipmentCap.test
 */

import { describe, expect, it } from 'vitest';

import { MAX_EQUIPMENT_SLOTS, POWER_UP_SLOT_CAP } from './constants';
import type { PowerUpId } from '../powerups/types';
import type { WeaponId } from '../utils/weapons';
import {
  capCheckpointLoadout,
  saveCheckpoint,
  type Checkpoint,
  type CheckpointStorage,
} from './checkpointStore';

/** An in-memory storage adapter (no localStorage in unit tests). */
function memoryStorage(): CheckpointStorage & { value: string | null } {
  return {
    value: null,
    getItem(_key: string) {
      return this.value;
    },
    setItem(_key: string, value: string) {
      this.value = value;
    },
    removeItem() {
      this.value = null;
    },
  };
}

/** A minimal checkpoint carrying the supplied permanent grants. */
function checkpointWith(
  weaponIds: readonly string[],
  powerUpIds: readonly string[] = [],
): Checkpoint {
  return {
    version: 1,
    level: 2,
    wave: 1,
    lives: 3,
    score: 0,
    minerals: 0,
    mineralHoldCapacity: 5,
    weaponLevels: weaponIds.map((id) => ({ id: id as WeaponId, level: 1 })),
    powerUpLevels: powerUpIds.map((id) => ({ id: id as PowerUpId, level: 1 })),
    runSeed: 1,
    savedAt: '2026-12-29T00:00:00.000Z',
  };
}

/** Eight distinct counted kinds — two more than the ceiling admits. */
const EIGHT_KINDS = [
  'spread',
  'dual',
  'rapid',
  'wave_laser',
  'ricochet',
  'cluster',
  'options',
  'nova',
] as const;

describe('capCheckpointLoadout takes the run cap (AH-0MY7ZD3S5007H4HE)', () => {
  it('a base run never admits a seventh counted kind', () => {
    const bounded = capCheckpointLoadout(checkpointWith(EIGHT_KINDS));

    expect(bounded.weaponLevels).toHaveLength(POWER_UP_SLOT_CAP);
    expect(bounded.weaponLevels.map((row) => row.id)).toEqual(
      EIGHT_KINDS.slice(0, POWER_UP_SLOT_CAP),
    );
  });

  it('a raised run (cap 7) keeps its seventh kind', () => {
    const bounded = capCheckpointLoadout(
      checkpointWith(EIGHT_KINDS),
      POWER_UP_SLOT_CAP + 1,
    );

    expect(bounded.weaponLevels).toHaveLength(POWER_UP_SLOT_CAP + 1);
    expect(bounded.weaponLevels.map((row) => row.id)).toContain('options');
  });

  it('the ceiling run (cap 8) keeps eight kinds but never a ninth', () => {
    const nine = [...EIGHT_KINDS, 'mortar'] as const;
    const bounded = capCheckpointLoadout(checkpointWith(nine), MAX_EQUIPMENT_SLOTS);

    expect(bounded.weaponLevels).toHaveLength(MAX_EQUIPMENT_SLOTS);
    expect(bounded.weaponLevels.map((row) => row.id)).not.toContain('mortar');
  });

  it('power-up entries are trimmed against the same cap', () => {
    const powerUps = [
      'shield',
      'bomb',
      'speed_boost',
      'phase_shift',
      'magnet',
      'mineral_scoop',
      'teleport',
    ] as const;
    const checkpoint = checkpointWith(['spread'], powerUps);

    const base = capCheckpointLoadout(checkpoint);
    expect(base.powerUpLevels).toHaveLength(POWER_UP_SLOT_CAP - 1);

    // Cap 7: the weapon takes one slot, so six power-ups fit — the raised
    // run keeps its sixth kind (`mineral_scoop`, which the base trims) and
    // still never admits an eighth kind (`teleport`).
    const raised = capCheckpointLoadout(checkpoint, 7);
    expect(raised.powerUpLevels).toHaveLength(POWER_UP_SLOT_CAP);
    expect(raised.powerUpLevels.map((row) => row.id)).toContain('mineral_scoop');
    expect(raised.powerUpLevels.map((row) => row.id)).not.toContain('teleport');
  });
});

describe('saveCheckpoint threads the run cap (AH-0MY7ZD3S5007H4HE)', () => {
  it('persists a base run bounded at the base cap', () => {
    const storage = memoryStorage();
    saveCheckpoint(checkpointWith(EIGHT_KINDS), storage);

    const saved = JSON.parse(storage.value!) as Checkpoint;
    expect(saved.weaponLevels).toHaveLength(POWER_UP_SLOT_CAP);
  });

  it('persists a bay run bounded at the deployed cap', () => {
    const storage = memoryStorage();
    saveCheckpoint(checkpointWith(EIGHT_KINDS), storage, 7);

    const saved = JSON.parse(storage.value!) as Checkpoint;
    expect(saved.weaponLevels).toHaveLength(POWER_UP_SLOT_CAP + 1);
    expect(saved.weaponLevels.map((row) => row.id)).toContain('options');
  });
});