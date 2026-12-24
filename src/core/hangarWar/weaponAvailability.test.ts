/**
 * Weapon-availability rule tests (AH-0MXC4LAS70023RD3).
 *
 * The boss matchup lists are authored data, but the **names** must be weapons
 * the player can actually field when attacking that hex's ring. This suite
 * pins the one pure rule that decides it, derived from the shop's own data
 * (`HANGAR_CATALOGUE` / `minRing` / `isPurchasableEntry` /
 * `HANGAR_EXCLUDED_WEAPON_IDS`) rather than a second hard-coded weapon list:
 *
 * - the always-mounted `cannon` is available at every ring (it is excluded
 *   from the shop catalogue because it is never sold, but it is always fielded);
 * - a purchasable `weapon` entry is available from its authored `minRing` up;
 * - a grant-only entry is never available;
 * - an `evolution` row is not an authored matchup weapon;
 * - authored aliases normalise through the shared alias table.
 */

import { describe, expect, it } from 'vitest';

import {
  ALWAYS_MOUNTED_WEAPON_ID,
  availableWeaponIdsAtRing,
  isMatchupWeaponAvailableAtRing,
  weaponAvailabilityAtRing,
} from './weaponAvailability';
import {
  GRANT_ONLY_MIN_RING,
  HANGAR_CATALOGUE,
  isPurchasableEntry,
  type HangarEntry,
  type StartingWeaponDefinition,
} from '../../data/hangarCatalogue';

/** Every catalogue `weapon` entry (the shop's own roster). */
function catalogueWeapons(
  catalogue: readonly HangarEntry[] = HANGAR_CATALOGUE,
): StartingWeaponDefinition[] {
  return catalogue.filter(
    (entry): entry is StartingWeaponDefinition => entry.kind === 'weapon',
  );
}

/** The first shipped purchasable weapon whose `minRing` is exactly `ring`. */
function aWeaponUnlockingAt(ring: number): StartingWeaponDefinition {
  const found = catalogueWeapons().find(
    (entry) => isPurchasableEntry(entry) && entry.minRing === ring,
  );
  expect(found, `a shipped weapon unlocks at ring ${ring}`).toBeDefined();
  return found!;
}

describe('weapon availability at a ring (AH-0MXC4LAS70023RD3)', () => {
  it('always makes the always-mounted cannon available at every ring', () => {
    expect(ALWAYS_MOUNTED_WEAPON_ID).toBe('cannon');
    for (const ringIndex of [1, 2, 3]) {
      expect(
        availableWeaponIdsAtRing(ringIndex).has('cannon'),
        `cannon at ring ${ringIndex}`,
      ).toBe(true);
      expect(isMatchupWeaponAvailableAtRing('cannon', ringIndex)).toBe(true);
    }
  });

  it('derives the set from the shop catalogue: cannon plus every purchasable weapon unlocked by that ring', () => {
    for (const ringIndex of [1, 2, 3]) {
      const available = availableWeaponIdsAtRing(ringIndex);
      const expected = catalogueWeapons()
        .filter(
          (entry) => isPurchasableEntry(entry) && entry.minRing <= ringIndex,
        )
        .map((entry) => entry.id);
      expect(available, `ring ${ringIndex}`).toEqual(
        new Set([ALWAYS_MOUNTED_WEAPON_ID, ...expected]),
      );
    }
  });

  it('gates a weapon to its authored minRing', () => {
    const ringOneWeapon = aWeaponUnlockingAt(1);
    const ringTwoWeapon = aWeaponUnlockingAt(2);

    expect(isMatchupWeaponAvailableAtRing(ringOneWeapon.id, 1)).toBe(true);
    expect(isMatchupWeaponAvailableAtRing(ringOneWeapon.id, 2)).toBe(true);
    expect(isMatchupWeaponAvailableAtRing(ringTwoWeapon.id, 1)).toBe(false);
    expect(isMatchupWeaponAvailableAtRing(ringTwoWeapon.id, 2)).toBe(true);
    expect(weaponAvailabilityAtRing(ringTwoWeapon.id, 1)).toEqual({
      available: false,
      unlockRing: 2,
    });
    expect(weaponAvailabilityAtRing(ringTwoWeapon.id, 2)).toEqual({
      available: true,
      unlockRing: 2,
    });
  });

  it('normalises authored aliases through the shared alias table', () => {
    // `waveLaser` is the authored spelling of `wave_laser`: the availability
    // answer must be the same for both spellings.
    for (const ringIndex of [1, 2]) {
      expect(
        isMatchupWeaponAvailableAtRing('waveLaser', ringIndex),
        `waveLaser at ring ${ringIndex}`,
      ).toBe(isMatchupWeaponAvailableAtRing('wave_laser', ringIndex));
    }
    expect(isMatchupWeaponAvailableAtRing('waveLaser', 1)).toBe(true);
  });

  it('treats an unknown, blank or non-string id as unavailable', () => {
    for (const candidate of ['not-a-weapon', '', '   ', null, undefined, 7]) {
      expect(
        isMatchupWeaponAvailableAtRing(candidate, 1),
        `${String(candidate)} is unavailable`,
      ).toBe(false);
      expect(weaponAvailabilityAtRing(candidate, 1)).toEqual({
        available: false,
        unlockRing: null,
      });
    }
  });

  it('never makes a grant-only entry available at any ring', () => {
    const grantOnly: StartingWeaponDefinition = {
      id: 'grant-only-blaster',
      kind: 'weapon',
      weaponId: 'grant-only-blaster' as StartingWeaponDefinition['weaponId'],
      name: 'Grant-only Blaster',
      description: 'A reward target, never sold',
      price: { minerals: 0, cores: 0 },
      minRing: GRANT_ONLY_MIN_RING,
      starter: false,
    };
    const catalogue: readonly HangarEntry[] = [grantOnly];

    for (const ringIndex of [1, 2, GRANT_ONLY_MIN_RING]) {
      expect(
        isMatchupWeaponAvailableAtRing(grantOnly.id, ringIndex, catalogue),
        `grant-only at ring ${ringIndex}`,
      ).toBe(false);
    }
    expect(weaponAvailabilityAtRing(grantOnly.id, 1, catalogue)).toEqual({
      available: false,
      unlockRing: null,
    });
  });

  it('does not treat an evolution row as an authored matchup weapon', () => {
    const evolutions = HANGAR_CATALOGUE.filter(
      (entry) => entry.kind === 'evolution',
    );
    expect(evolutions.length).toBeGreaterThan(0);
    for (const evolution of evolutions) {
      for (const ringIndex of [1, 2]) {
        expect(
          isMatchupWeaponAvailableAtRing(evolution.id, ringIndex),
          `${evolution.id} at ring ${ringIndex}`,
        ).toBe(false);
      }
    }
  });
});
