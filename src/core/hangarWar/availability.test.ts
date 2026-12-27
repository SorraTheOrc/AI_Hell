/**
 * Ring-availability rule tests (AH-0MXCJO07I007KBPQ, parent
 * AH-0MXCGXMUC009G97Q).
 *
 * The availability rule is derived from the hangar catalogue (`minRing`,
 * `isPurchasableEntry`, `HANGAR_EXCLUDED_WEAPON_IDS`) and the shipped drop-id
 * universe (`POWER_UP_WEIGHT_IDS` + `WEAPON_WEIGHT_IDS`), never from a second
 * hand-maintained ring-1/ring-2 list. Every expectation below is computed from
 * the shipped data so a reprice or regate flows through with no test edit.
 */

import { describe, expect, it } from 'vitest';

import {
  ALWAYS_MOUNTED_WEAPON_ID,
  availableDropIdsAtRing,
  availableWeaponIdsAtRing,
  isDropAvailableAtRing,
  isWeaponAvailableAtRing,
  normaliseRingIndex,
} from './availability';
import {
  GRANT_ONLY_MIN_RING,
  HANGAR_CATALOGUE,
  HANGAR_EXCLUDED_WEAPON_IDS,
  isPurchasableEntry,
  type HangarEntry,
  type PowerUpUnlockDefinition,
  type StartingWeaponDefinition,
} from '../../data/hangarCatalogue';
import { POWER_UP_WEIGHT_IDS, WEAPON_WEIGHT_IDS } from '../rules';
import type { DropId, PowerUpId } from '../../powerups/types';

const SHIPPED_DROP_IDS: readonly DropId[] = [
  ...POWER_UP_WEIGHT_IDS,
  ...WEAPON_WEIGHT_IDS,
];

function gatedCatalogueEntries(
  catalogue: readonly HangarEntry[] = HANGAR_CATALOGUE,
): (StartingWeaponDefinition | PowerUpUnlockDefinition)[] {
  return catalogue.filter(
    (entry): entry is StartingWeaponDefinition | PowerUpUnlockDefinition =>
      entry.kind === 'weapon' || entry.kind === 'power-up',
  );
}

function withheldDropIdsAtRing(
  ringIndex: number,
  catalogue: readonly HangarEntry[] = HANGAR_CATALOGUE,
): Set<string> {
  return new Set(
    gatedCatalogueEntries(catalogue)
      .filter(
        (entry) => !isPurchasableEntry(entry) || entry.minRing > ringIndex,
      )
      .map((entry) => entry.id),
  );
}

function expectedDropIdsAtRing(
  ringIndex: number,
  catalogue: readonly HangarEntry[] = HANGAR_CATALOGUE,
  dropIds: readonly DropId[] = SHIPPED_DROP_IDS,
): Set<DropId> {
  const withheld = withheldDropIdsAtRing(ringIndex, catalogue);
  return new Set(dropIds.filter((id) => !withheld.has(id)));
}

const ring3Weapon: StartingWeaponDefinition = {
  id: 'fixture-ring-3-blaster',
  kind: 'weapon',
  weaponId: 'fixture-ring-3-blaster' as StartingWeaponDefinition['weaponId'],
  name: 'Fixture Ring 3 Blaster',
  description: 'A fixture weapon gated behind ring 3',
  price: { minerals: 300, cores: 3 },
  minRing: 3,
  starter: false,
};

const ring3PowerUp: PowerUpUnlockDefinition = {
  id: 'fixture_ring_3_power',
  kind: 'power-up',
  powerUpId: 'fixture_ring_3_power' as PowerUpId,
  name: 'Fixture Ring 3 Power',
  description: 'A fixture power-up gated behind ring 3',
  price: { minerals: 300, cores: 3 },
  minRing: 3,
  starter: false,
};

describe('normaliseRingIndex', () => {
  it('passes through positive integer ring indices', () => {
    for (const ringIndex of [1, 2, 3, 7]) {
      expect(normaliseRingIndex(ringIndex)).toBe(ringIndex);
    }
  });

  it('is total: non-finite, non-integer, negative or zero resolves to ring 1', () => {
    for (const candidate of [
      0,
      -1,
      -5,
      1.5,
      2.0001,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      undefined,
      null,
      '2',
      {},
      [],
      true,
    ]) {
      expect(normaliseRingIndex(candidate), String(candidate)).toBe(1);
    }
  });
});

describe('availableWeaponIdsAtRing', () => {
  it('contains cannon plus every purchasable weapon entry unlocked by that ring', () => {
    for (const ringIndex of [1, 2, 3]) {
      const expected = gatedCatalogueEntries()
        .filter(
          (entry): entry is StartingWeaponDefinition =>
            entry.kind === 'weapon' &&
            isPurchasableEntry(entry) &&
            entry.minRing <= ringIndex,
        )
        .map((entry) => entry.id);
      expect(availableWeaponIdsAtRing(ringIndex), `ring ${ringIndex}`).toEqual(
        new Set([ALWAYS_MOUNTED_WEAPON_ID, ...expected]),
      );
    }
  });

  it('always includes the excluded, always-mounted cannon at every ring', () => {
    expect(HANGAR_EXCLUDED_WEAPON_IDS).toContain(ALWAYS_MOUNTED_WEAPON_ID);
    for (const ringIndex of [1, 2, 3, 0, -1, Number.NaN]) {
      expect(
        availableWeaponIdsAtRing(ringIndex).has(ALWAYS_MOUNTED_WEAPON_ID),
        `ring ${ringIndex}`,
      ).toBe(true);
      expect(isWeaponAvailableAtRing(ALWAYS_MOUNTED_WEAPON_ID, ringIndex)).toBe(
        true,
      );
    }
  });

  it('never includes a grant-only entry at any ring', () => {
    const grantOnly: StartingWeaponDefinition = {
      ...ring3Weapon,
      id: 'grant-only-fixture-blaster',
      weaponId:
        'grant-only-fixture-blaster' as StartingWeaponDefinition['weaponId'],
      minRing: GRANT_ONLY_MIN_RING,
    };
    const catalogue: readonly HangarEntry[] = [grantOnly];

    for (const ringIndex of [1, 2, 3, GRANT_ONLY_MIN_RING]) {
      expect(
        availableWeaponIdsAtRing(ringIndex, catalogue).has(grantOnly.id),
        `grant-only at ring ${ringIndex}`,
      ).toBe(false);
      expect(
        isWeaponAvailableAtRing(grantOnly.id, ringIndex, catalogue),
        `grant-only at ring ${ringIndex}`,
      ).toBe(false);
    }
  });

  it('makes a fixture minRing: 3 weapon appear at ring 3 but not rings 1-2', () => {
    const catalogue: readonly HangarEntry[] = [...HANGAR_CATALOGUE, ring3Weapon];

    expect(availableWeaponIdsAtRing(1, catalogue).has(ring3Weapon.id)).toBe(
      false,
    );
    expect(availableWeaponIdsAtRing(2, catalogue).has(ring3Weapon.id)).toBe(
      false,
    );
    expect(availableWeaponIdsAtRing(3, catalogue).has(ring3Weapon.id)).toBe(
      true,
    );
    expect(isWeaponAvailableAtRing(ring3Weapon.id, 2, catalogue)).toBe(false);
    expect(isWeaponAvailableAtRing(ring3Weapon.id, 3, catalogue)).toBe(true);
  });

  it('treats unknown, blank, non-string and non-weapon ids as unavailable', () => {
    for (const candidate of ['not-a-weapon', '', '   ', null, undefined, 7]) {
      expect(
        isWeaponAvailableAtRing(candidate, 1),
        String(candidate),
      ).toBe(false);
    }
    const hull = HANGAR_CATALOGUE.find((entry) => entry.kind === 'hull')!;
    const evolution = HANGAR_CATALOGUE.find(
      (entry) => entry.kind === 'evolution',
    )!;
    const powerUp = gatedCatalogueEntries().find(
      (entry) => entry.kind === 'power-up',
    )!;
    for (const id of [hull.id, evolution.id, powerUp.id]) {
      expect(isWeaponAvailableAtRing(id, 1), id).toBe(false);
    }
  });
});

describe('isDropAvailableAtRing', () => {
  it('matches the catalogue-derived availability for every shipped drop id', () => {
    for (const ringIndex of [1, 2, 3]) {
      const expected = expectedDropIdsAtRing(ringIndex);
      for (const id of SHIPPED_DROP_IDS) {
        expect(
          isDropAvailableAtRing(id, ringIndex),
          `${id} at ring ${ringIndex}`,
        ).toBe(expected.has(id));
      }
    }
  });

  it('makes a fixture minRing: 3 weapon and power-up available only from ring 3', () => {
    const catalogue: readonly HangarEntry[] = [
      ...HANGAR_CATALOGUE,
      ring3Weapon,
      ring3PowerUp,
    ];
    const fixtureIds = [ring3Weapon.id, ring3PowerUp.id] as const;

    for (const id of fixtureIds) {
      expect(isDropAvailableAtRing(id, 1, catalogue), `${id} at ring 1`).toBe(
        false,
      );
      expect(isDropAvailableAtRing(id, 2, catalogue), `${id} at ring 2`).toBe(
        false,
      );
      expect(isDropAvailableAtRing(id, 3, catalogue), `${id} at ring 3`).toBe(
        true,
      );
    }
  });

  it('never makes a grant-only drop available at any ring', () => {
    const grantOnlyWeapon: StartingWeaponDefinition = {
      ...ring3Weapon,
      id: 'grant-only-drop-weapon',
      weaponId:
        'grant-only-drop-weapon' as StartingWeaponDefinition['weaponId'],
      minRing: GRANT_ONLY_MIN_RING,
    };
    const grantOnlyPowerUp: PowerUpUnlockDefinition = {
      ...ring3PowerUp,
      id: 'grant_only_drop_power',
      powerUpId: 'grant_only_drop_power' as PowerUpId,
      minRing: GRANT_ONLY_MIN_RING,
    };
    const catalogue: readonly HangarEntry[] = [
      ...HANGAR_CATALOGUE,
      grantOnlyWeapon,
      grantOnlyPowerUp,
    ];

    for (const ringIndex of [1, 2, 3, GRANT_ONLY_MIN_RING]) {
      for (const id of [grantOnlyWeapon.id, grantOnlyPowerUp.id]) {
        expect(
          isDropAvailableAtRing(id, ringIndex, catalogue),
          `${id} at ring ${ringIndex}`,
        ).toBe(false);
      }
    }
  });

  it('never treats the always-mounted cannon as a drop', () => {
    for (const ringIndex of [1, 2, 3]) {
      expect(isDropAvailableAtRing(ALWAYS_MOUNTED_WEAPON_ID, ringIndex)).toBe(
        false,
      );
    }
  });

  it('treats unknown, blank, non-string and non-drop catalogue ids as unavailable', () => {
    for (const candidate of ['not-a-drop', '', '   ', null, undefined, 7]) {
      expect(isDropAvailableAtRing(candidate, 1), String(candidate)).toBe(false);
    }
    const evolution = HANGAR_CATALOGUE.find(
      (entry) => entry.kind === 'evolution',
    )!;
    const hull = HANGAR_CATALOGUE.find((entry) => entry.kind === 'hull')!;
    for (const id of [evolution.id, hull.id]) {
      expect(isDropAvailableAtRing(id, 1), id).toBe(false);
    }
  });
});

describe('availableDropIdsAtRing', () => {
  it('contains the ring-1 purchasable weapon drops, sold bomb and unlisted kinds', () => {
    const ring1 = availableDropIdsAtRing(1);

    const purchasableWeaponDropsRing1 = gatedCatalogueEntries().filter(
      (entry): entry is StartingWeaponDefinition =>
        entry.kind === 'weapon' &&
        isPurchasableEntry(entry) &&
        entry.minRing <= 1 &&
        SHIPPED_DROP_IDS.includes(entry.id as DropId),
    );
    expect(purchasableWeaponDropsRing1.length).toBeGreaterThan(0);
    for (const entry of purchasableWeaponDropsRing1) {
      expect(ring1.has(entry.id as DropId), entry.id).toBe(true);
    }

    const soldPowerUps = gatedCatalogueEntries().filter(
      (entry): entry is PowerUpUnlockDefinition =>
        entry.kind === 'power-up' &&
        isPurchasableEntry(entry) &&
        entry.minRing <= 1,
    );
    expect(soldPowerUps.length).toBeGreaterThan(0);
    for (const entry of soldPowerUps) {
      expect(ring1.has(entry.powerUpId), entry.powerUpId).toBe(true);
    }

    for (const id of POWER_UP_WEIGHT_IDS) {
      const hasRow = gatedCatalogueEntries().some(
        (entry) => entry.kind === 'power-up' && entry.powerUpId === id,
      );
      if (!hasRow) expect(ring1.has(id), `${id} has no catalogue row`).toBe(true);
    }

    for (const id of ['reset', 'extra_life', 'mystery_ufo'] as const) {
      expect(ring1.has(id), `${id} is exempt`).toBe(true);
    }
  });

  it('withholds every drop whose catalogue entry is gated above the ring', () => {
    const ring1 = availableDropIdsAtRing(1);

    for (const entry of gatedCatalogueEntries()) {
      if (
        SHIPPED_DROP_IDS.includes(entry.id as DropId) &&
        (!isPurchasableEntry(entry) || entry.minRing > 1)
      ) {
        expect(ring1.has(entry.id as DropId), entry.id).toBe(false);
      }
    }

    for (const id of [
      'magnet',
      'nova',
      'arc',
      'mortar',
      'railgun',
      'broadside',
      'options',
    ] as const) {
      expect(ring1.has(id), id).toBe(false);
    }
  });

  it('matches the catalogue-derived expected drop set at every shipped ring', () => {
    for (const ringIndex of [1, 2, 3]) {
      expect(availableDropIdsAtRing(ringIndex), `ring ${ringIndex}`).toEqual(
        expectedDropIdsAtRing(ringIndex),
      );
    }
  });

  it('includes every ring-1 kind plus ring-2 purchasable entries at ring 2 and higher', () => {
    const ring1 = availableDropIdsAtRing(1);
    const ring2 = availableDropIdsAtRing(2);

    for (const id of ring1) {
      expect(ring2.has(id), id).toBe(true);
    }

    const ring2Entries = gatedCatalogueEntries().filter(
      (entry) =>
        SHIPPED_DROP_IDS.includes(entry.id as DropId) &&
        isPurchasableEntry(entry) &&
        entry.minRing === 2,
    );
    expect(ring2Entries.length).toBeGreaterThan(0);
    for (const entry of ring2Entries) {
      expect(ring2.has(entry.id as DropId), entry.id).toBe(true);
    }

    expect(availableDropIdsAtRing(3)).toEqual(ring2);
  });

  it('adds a fixture minRing: 3 catalogue entry to the pool only at ring 3', () => {
    const catalogue: readonly HangarEntry[] = [
      ...HANGAR_CATALOGUE,
      ring3Weapon,
      ring3PowerUp,
    ];
    const fixtureDropIds = [
      ...SHIPPED_DROP_IDS,
      ring3Weapon.id as DropId,
      ring3PowerUp.id as DropId,
    ];

    for (const id of [ring3Weapon.id, ring3PowerUp.id] as const) {
      expect(
        availableDropIdsAtRing(1, catalogue, fixtureDropIds).has(
          id as DropId,
        ),
        `${id} at ring 1`,
      ).toBe(false);
      expect(
        availableDropIdsAtRing(2, catalogue, fixtureDropIds).has(
          id as DropId,
        ),
        `${id} at ring 2`,
      ).toBe(false);
      expect(
        availableDropIdsAtRing(3, catalogue, fixtureDropIds).has(
          id as DropId,
        ),
        `${id} at ring 3`,
      ).toBe(true);
    }
  });

  it('never contains the excluded cannon or a grant-only entry', () => {
    const grantOnly: StartingWeaponDefinition = {
      ...ring3Weapon,
      id: 'grant-only-pool-weapon',
      weaponId:
        'grant-only-pool-weapon' as StartingWeaponDefinition['weaponId'],
      minRing: GRANT_ONLY_MIN_RING,
    };
    const catalogue: readonly HangarEntry[] = [...HANGAR_CATALOGUE, grantOnly];
    const dropIds = [...SHIPPED_DROP_IDS, grantOnly.id as DropId];

    for (const ringIndex of [1, 2, 3, GRANT_ONLY_MIN_RING]) {
      const available = availableDropIdsAtRing(ringIndex, catalogue, dropIds);
      expect(
        available.has(ALWAYS_MOUNTED_WEAPON_ID as DropId),
        `cannon at ring ${ringIndex}`,
      ).toBe(false);
      expect(
        available.has(grantOnly.id as DropId),
        `grant-only at ring ${ringIndex}`,
      ).toBe(false);
    }
  });

  it('is total: a malformed ring resolves to the non-empty ring-1 pool', () => {
    const ring1Drops = availableDropIdsAtRing(1);
    const ring1Weapons = availableWeaponIdsAtRing(1);
    expect(ring1Drops.size).toBeGreaterThan(0);
    expect(ring1Weapons.size).toBeGreaterThan(1);

    for (const candidate of [
      0,
      -1,
      -7,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      undefined,
      null,
      '2',
      {},
    ]) {
      expect(
        availableDropIdsAtRing(candidate as number),
        String(candidate),
      ).toEqual(ring1Drops);
      expect(
        availableWeaponIdsAtRing(candidate as number),
        String(candidate),
      ).toEqual(ring1Weapons);
      expect(
        isDropAvailableAtRing('bomb', candidate as number),
        `bomb at ${String(candidate)}`,
      ).toBe(isDropAvailableAtRing('bomb', 1));
    }
  });
});
