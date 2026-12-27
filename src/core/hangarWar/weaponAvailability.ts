/**
 * Matchup weapon availability for generated hex names (AH-0MXC4LAS70023RD3).
 *
 * A hex's authored `strengths`/`weaknesses` (published as known-ahead intel
 * and load-bearing in combat, AH-0MWL5376H001WJFZ) only makes sense when the
 * player can actually field the named weapon at that hex's ring. The ring rule
 * itself lives once in `./availability` (AH-0MXCJO07I007KBPQ, shared with the
 * in-run drop pool); **this** module layers the matchup alias normalisation
 * (`normaliseMatchupWeaponId`, e.g. `waveLaser` → `wave_laser`) and the
 * validator's `unlockRing` reporting on top of it, so the validator, the intel
 * and the drop pool cannot disagree and no scene, data file or test keeps a
 * second ring-1/ring-2 weapon list.
 *
 * Everything here is pure (no Phaser, no storage, no run code), so the
 * validator and the game share one rule (AGENTS.md gym↔game parity).
 *
 * @module src/core/hangarWar/weaponAvailability
 */

import {
  HANGAR_CATALOGUE,
  isPurchasableEntry,
  type HangarEntry,
  type StartingWeaponDefinition,
} from '../../data/hangarCatalogue';
import { normaliseMatchupWeaponId } from './hexMatchup';
import {
  ALWAYS_MOUNTED_WEAPON_ID,
  availableWeaponIdsAtRing,
  isWeaponAvailableAtRing,
} from './availability';

export { ALWAYS_MOUNTED_WEAPON_ID, availableWeaponIdsAtRing };

/** The availability verdict for one weapon at one ring. */
export interface WeaponAvailability {
  /** True when the player can field the weapon at that ring. */
  readonly available: boolean;
  /**
   * The lowest ring index at which the weapon is purchasable, or `null` when
   * it is never sold (grant-only, unlisted, or the always-mounted `cannon`).
   */
  readonly unlockRing: number | null;
}

/**
 * Finds the catalogue `weapon` entry for an already-normalised weapon id.
 * Evolution rows are deliberately not matched: a fusion is not an authored
 * matchup weapon.
 */
function findWeaponEntry(
  id: string,
  catalogue: readonly HangarEntry[],
): StartingWeaponDefinition | undefined {
  return catalogue.find(
    (entry): entry is StartingWeaponDefinition =>
      entry.kind === 'weapon' && (entry.id === id || entry.weaponId === id),
  );
}

/**
 * Reports whether an authored matchup weapon is available to the player at
 * `ringIndex`, and — when it is not — the ring at which it becomes purchasable
 * so the validator's message can name it.
 *
 * The id is normalised through the shared alias table first; a blank, missing
 * or non-string id is unavailable with no unlock ring.
 *
 * @param weaponId — the authored (or canonical) weapon id.
 * @param ringIndex — the hex's ring.
 * @param catalogue — the shop catalogue (defaults to the shipped one).
 * @returns the availability verdict.
 */
export function weaponAvailabilityAtRing(
  weaponId: unknown,
  ringIndex: number,
  catalogue: readonly HangarEntry[] = HANGAR_CATALOGUE,
): WeaponAvailability {
  const id = normaliseMatchupWeaponId(weaponId);
  if (id === null) return { available: false, unlockRing: null };
  if (id === ALWAYS_MOUNTED_WEAPON_ID) {
    return { available: true, unlockRing: null };
  }
  const entry = findWeaponEntry(id, catalogue);
  if (entry === undefined || !isPurchasableEntry(entry)) {
    return { available: false, unlockRing: null };
  }
  return {
    available: isWeaponAvailableAtRing(id, ringIndex, catalogue),
    unlockRing: entry.minRing,
  };
}

/**
 * Whether `weaponId` (after shared alias normalisation) is available to the
 * player at `ringIndex`: the always-mounted `cannon` or a purchasable catalogue
 * weapon unlocked at or below that ring.
 *
 * @param weaponId — the authored (or canonical) weapon id.
 * @param ringIndex — the hex's ring.
 * @param catalogue — the shop catalogue (defaults to the shipped one).
 * @returns true when the player can field the weapon at that ring.
 */
export function isMatchupWeaponAvailableAtRing(
  weaponId: unknown,
  ringIndex: number,
  catalogue: readonly HangarEntry[] = HANGAR_CATALOGUE,
): boolean {
  return weaponAvailabilityAtRing(weaponId, ringIndex, catalogue).available;
}
