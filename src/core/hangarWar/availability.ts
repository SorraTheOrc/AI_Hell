/**
 * The **one** ring-availability rule for Hangar War (Hex War)
 * (AH-0MXCJO07I007KBPQ, parent AH-0MXCGXMUC009G97Q).
 *
 * The hangar shop gates every purchasable weapon and the sold power-ups behind
 * the authored `minRing` in `src/data/hangarCatalogue.ts`. The in-run drop pool
 * and the boss-intel matchup listings must use that **same** gate, so a ring-1
 * run can never drop (or promise) an item the shop deliberately withholds.
 * This module owns that rule once; every consumer reads it:
 *
 * - the Hex War field drops (`src/scenes/core/dropLayer.ts`) and reward
 *   surfaces (`src/powerups/choice.ts`) use (parent AH-0MXCGXMUC009G97Q)
 *   {@link availableDropIdsAtRing} / {@link isDropAvailableAtRing}; a
 *   Skirmish and every drop-bearing gym pass no ring input, so they run the
 *   same shared seams unfiltered (gym↔game parity);
 * - the boss-intel availability consumer (AH-0MXC4LAS70023RD3, via
 *   `./weaponAvailability`) uses {@link availableWeaponIdsAtRing} /
 *   {@link isWeaponAvailableAtRing}.
 *
 * The rule, at ring `N` (normalised through {@link normaliseRingIndex}):
 *
 * - a purchasable `weapon` or `power-up` catalogue entry is available when its
 *   authored `minRing <= N`;
 * - a **grant-only** entry (`minRing >= GRANT_ONLY_MIN_RING`, i.e.
 *   `isPurchasableEntry` false) is never available;
 * - the always-mounted `cannon` is always available in the **weapon** set
 *   (excluded from the catalogue via `HANGAR_EXCLUDED_WEAPON_IDS` because it is
 *   never sold), but it is never a **drop**;
 * - a shipped drop id with **no** catalogue row (the field-pickup-only
 *   power-ups and the `reset` utility) stays available at every ring;
 * - `evolution` rows are fusions, never drops or matchup weapons, so they are
 *   not part of either set.
 *
 * Nothing here hard-codes a ring-1/ring-2 list: the sets are derived from
 * `HANGAR_CATALOGUE`, `isPurchasableEntry`, `HANGAR_EXCLUDED_WEAPON_IDS` and
 * the shipped drop-id universe in `src/core/rules.ts`, so a reprice or regate
 * is a data-only edit. Everything is pure (no Phaser, no storage, no run
 * code), so the game, the gyms and the validators share one rule (AGENTS.md
 * gym↔game parity).
 *
 * @module src/core/hangarWar/availability
 */

import {
  HANGAR_CATALOGUE,
  HANGAR_EXCLUDED_WEAPON_IDS,
  isPurchasableEntry,
  type HangarEntry,
  type PowerUpUnlockDefinition,
  type StartingWeaponDefinition,
} from '../../data/hangarCatalogue';
import { POWER_UP_WEIGHT_IDS, WEAPON_WEIGHT_IDS } from '../rules';
import type { DropId } from '../../powerups/types';

/**
 * The weapon every ship mounts without buying it: excluded from the shop
 * catalogue (`HANGAR_EXCLUDED_WEAPON_IDS`) but always fielded, so it is always
 * available in the weapon set at every ring — and never a drop.
 */
export const ALWAYS_MOUNTED_WEAPON_ID = 'cannon';

/**
 * Every id the shipped drop tables can spawn (`rules.ts`): the power-up weights
 * plus the weapon weights. This is the **drop** universe the ring filter
 * narrows; it is not a ring list.
 */
export const SHIPPED_DROP_IDS: readonly DropId[] = [
  ...POWER_UP_WEIGHT_IDS,
  ...WEAPON_WEIGHT_IDS,
];

const SHIPPED_DROP_ID_SET: ReadonlySet<string> = new Set<string>(
  SHIPPED_DROP_IDS,
);

const EXCLUDED_WEAPON_ID_SET: ReadonlySet<string> = new Set<string>(
  HANGAR_EXCLUDED_WEAPON_IDS,
);

/**
 * Normalises a ring index into the rule's domain. Total: a non-finite,
 * non-integer, negative or `0` ring index resolves to ring `1`, so a malformed
 * or missing deployment ring can never throw or empty the pool.
 *
 * @param ringIndex — the candidate ring index.
 * @returns a positive integer ring index (ring `1` when malformed).
 */
export function normaliseRingIndex(ringIndex: unknown): number {
  if (
    typeof ringIndex === 'number' &&
    Number.isFinite(ringIndex) &&
    Number.isInteger(ringIndex) &&
    ringIndex >= 1
  ) {
    return ringIndex;
  }
  return 1;
}

/**
 * Finds the `weapon` or `power-up` catalogue row for an id. Evolution, hull and
 * modifier rows are deliberately not matched as gated drops.
 */
function findGatedCatalogueEntry(
  id: string,
  catalogue: readonly HangarEntry[],
): StartingWeaponDefinition | PowerUpUnlockDefinition | undefined {
  return catalogue.find(
    (
      entry,
    ): entry is StartingWeaponDefinition | PowerUpUnlockDefinition =>
      (entry.kind === 'weapon' &&
        (entry.id === id || entry.weaponId === id)) ||
      (entry.kind === 'power-up' &&
        (entry.id === id || entry.powerUpId === id)),
  );
}

/**
 * Whether a weapon can be fielded at `ringIndex`: the always-mounted `cannon`
 * or a purchasable `weapon` catalogue entry whose `minRing` is at or below the
 * normalised ring. Grant-only entries and non-weapon rows are never available.
 *
 * @param weaponId — the canonical weapon id.
 * @param ringIndex — the ring index (normalised through
 *   {@link normaliseRingIndex}).
 * @param catalogue — the shop catalogue (defaults to the shipped one).
 * @returns true when the player can field the weapon at that ring.
 */
export function isWeaponAvailableAtRing(
  weaponId: unknown,
  ringIndex: number,
  catalogue: readonly HangarEntry[] = HANGAR_CATALOGUE,
): boolean {
  if (typeof weaponId !== 'string') return false;
  const id = weaponId.trim();
  if (id === '') return false;
  if (id === ALWAYS_MOUNTED_WEAPON_ID) return true;

  const entry = catalogue.find(
    (candidate): candidate is StartingWeaponDefinition =>
      candidate.kind === 'weapon' &&
      (candidate.id === id || candidate.weaponId === id),
  );
  if (entry === undefined || !isPurchasableEntry(entry)) return false;
  return entry.minRing <= normaliseRingIndex(ringIndex);
}

/**
 * The weapon ids the player can field at `ringIndex`: the always-mounted
 * `cannon` plus every purchasable `weapon` catalogue entry whose authored
 * `minRing` is at or below the normalised ring. Derived from the shop
 * catalogue, never a hard-coded roster.
 *
 * @param ringIndex — the ring index (normalised through
 *   {@link normaliseRingIndex}).
 * @param catalogue — the shop catalogue (defaults to the shipped one).
 * @returns the available canonical weapon ids.
 */
export function availableWeaponIdsAtRing(
  ringIndex: number,
  catalogue: readonly HangarEntry[] = HANGAR_CATALOGUE,
): ReadonlySet<string> {
  const ring = normaliseRingIndex(ringIndex);
  const ids = new Set<string>([ALWAYS_MOUNTED_WEAPON_ID]);
  for (const entry of catalogue) {
    if (entry.kind !== 'weapon') continue;
    if (!isPurchasableEntry(entry)) continue;
    if (entry.minRing <= ring) {
      ids.add(entry.id);
      ids.add(entry.weaponId);
    }
  }
  return ids;
}

/**
 * Whether a drop id is in the ring-available pool at `ringIndex`.
 *
 * A shipped drop with a `weapon`/`power-up` catalogue row follows the row's
 * `minRing` and `isPurchasableEntry`; a shipped drop with **no** catalogue row
 * (`reset` and the field-pickup-only power-ups) is available at every ring; the
 * excluded always-mounted `cannon` is never a drop; and a grant-only entry,
 * non-drop catalogue row (hull, evolution, modifier) or unknown id is
 * unavailable.
 *
 * @param dropId — the drop id to test.
 * @param ringIndex — the ring index (normalised through
 *   {@link normaliseRingIndex}).
 * @param catalogue — the shop catalogue (defaults to the shipped one).
 * @returns true when the drop is available at that ring.
 */
export function isDropAvailableAtRing(
  dropId: unknown,
  ringIndex: number,
  catalogue: readonly HangarEntry[] = HANGAR_CATALOGUE,
): boolean {
  if (typeof dropId !== 'string') return false;
  const id = dropId.trim();
  if (id === '' || EXCLUDED_WEAPON_ID_SET.has(id)) return false;

  const gated = findGatedCatalogueEntry(id, catalogue);
  if (gated !== undefined) {
    if (!isPurchasableEntry(gated)) return false;
    return gated.minRing <= normaliseRingIndex(ringIndex);
  }

  if (catalogue.some((entry) => entry.id === id)) return false;
  return SHIPPED_DROP_ID_SET.has(id);
}

/**
 * The drop ids available at `ringIndex`: the shipped drop universe filtered by
 * {@link isDropAvailableAtRing}. Derived from the catalogue, never a
 * hard-coded ring list.
 *
 * @param ringIndex — the ring index (normalised through
 *   {@link normaliseRingIndex}).
 * @param catalogue — the shop catalogue (defaults to the shipped one).
 * @param dropIds — the candidate drop universe (defaults to the shipped
 *   `rules.ts` weights); injectable so fixture catalogues can be exercised.
 * @returns the available drop ids at that ring.
 */
export function availableDropIdsAtRing(
  ringIndex: number,
  catalogue: readonly HangarEntry[] = HANGAR_CATALOGUE,
  dropIds: readonly DropId[] = SHIPPED_DROP_IDS,
): ReadonlySet<DropId> {
  const ring = normaliseRingIndex(ringIndex);
  const ids = new Set<DropId>();
  for (const id of dropIds) {
    if (isDropAvailableAtRing(id, ring, catalogue)) ids.add(id);
  }
  return ids;
}
