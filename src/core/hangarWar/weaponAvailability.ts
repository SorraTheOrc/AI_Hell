/**
 * Pure weapon-availability rule for generated hex matchup names
 * (AH-0MXC4LAS70023RD3).
 *
 * A hex's authored `strengths`/`weaknesses` (published as known-ahead intel
 * and load-bearing in combat, AH-0MWL5376H001WJFZ) only makes sense when the
 * player can actually field the named weapon at that hex's ring. This module
 * is the **one** home of that rule, derived from the shop's own data
 * (`HANGAR_CATALOGUE`, the authored `minRing` gates, `isPurchasableEntry` and
 * `HANGAR_EXCLUDED_WEAPON_IDS`) so the validator, the intel and any future
 * report cannot disagree — and no scene, data file or test keeps a second
 * ring-1/ring-2 weapon list.
 *
 * The rule, at ring `N`, is:
 *
 * - the always-mounted `cannon` is **always** available (it is excluded from
 *   the shop catalogue because it is never sold, but every ship flies it);
 * - a purchasable `weapon` catalogue entry is available when its authored
 *   `minRing <= N`;
 * - a **grant-only** entry is never available (its ring gate is the
 *   `GRANT_ONLY_MIN_RING` sentinel, beyond every generated ring);
 * - an `evolution` row is a fusion of two halves, never an authored matchup
 *   weapon, so it is not part of the available set.
 *
 * Matchup spellings are normalised through the shared alias table
 * (`normaliseMatchupWeaponId`, e.g. `waveLaser` → `wave_laser`) — never a
 * second mapping.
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

/**
 * The weapon every ship mounts without buying it: excluded from the shop
 * catalogue (`HANGAR_EXCLUDED_WEAPON_IDS`) but always fielded, so it is always
 * available to the player at every ring.
 */
export const ALWAYS_MOUNTED_WEAPON_ID = 'cannon';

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
 * The set of weapon ids the player can field at `ringIndex`: the always-mounted
 * `cannon` plus every purchasable `weapon` catalogue entry whose authored
 * `minRing` is at or below the ring. Derived from the shop catalogue, never a
 * hard-coded roster.
 *
 * @param ringIndex — the hex's ring (1 = the first ring).
 * @param catalogue — the shop catalogue (defaults to the shipped one).
 * @returns the available canonical weapon ids.
 */
export function availableWeaponIdsAtRing(
  ringIndex: number,
  catalogue: readonly HangarEntry[] = HANGAR_CATALOGUE,
): ReadonlySet<string> {
  const ids = new Set<string>([ALWAYS_MOUNTED_WEAPON_ID]);
  for (const entry of catalogue) {
    if (entry.kind !== 'weapon') continue;
    if (!isPurchasableEntry(entry)) continue;
    if (entry.minRing <= ringIndex) {
      ids.add(entry.id);
      ids.add(entry.weaponId);
    }
  }
  return ids;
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
  return { available: entry.minRing <= ringIndex, unlockRing: entry.minRing };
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
