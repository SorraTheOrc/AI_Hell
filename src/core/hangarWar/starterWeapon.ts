/**
 * Randomised per-war starter weapon (AH-0MWWM4ZQE0069NB5, parent
 * AH-0MWW69GDL002OQV6).
 *
 * A fresh Hangar War no longer always opens with the Spread Cannon. Instead the
 * war's seed **draws** one starter from every purchasable ring-1 weapon in the
 * hangar catalogue, records it on the hangar (`HangarState.starterWeaponId`),
 * owns it at no cost and auto-equips it in the fresh payload's initial loadout,
 * so the very first deployment flies it (producer answers Q1–Q3, 2026-11-25).
 *
 * This module is the **one** home of the draw, the pool and the resolution
 * rule, so the fresh-payload, ownership, consumption and screen paths cannot
 * each re-derive "what is the war's starter" and drift:
 *
 * - {@link starterWeaponPool} — the eligible catalogue entries: a `weapon`
 *   entry that is ring-1 (`minRing <= 1`) and purchasable (never grant-only).
 *   It iterates the catalogue, so AH-0MWW6PNA5008NC91 grows the pool by growing
 *   the catalogue — there is no hard-coded list here.
 * - {@link drawStarterWeaponId} — the seeded draw over that pool, through the
 *   war's existing `createHangarWarRng` stream (`./rng`). Same seed ⇒ same
 *   starter, which keeps replays, traversal tests and the gym-parity harness
 *   deterministic; there is deliberately no `Math.random()`.
 * - {@link resolveStarterWeaponId} — the war's recorded starter, falling back to
 *   the legacy `STARTER_WEAPON_ID` (`spread`) for a save written before the
 *   field landed (or a corrupt/unknown id). Pure and non-throwing, so a bad
 *   save can never leave the fleet without a free weapon.
 *
 * Everything here is pure: no storage access, no scene state, no run code.
 *
 * @module src/core/hangarWar/starterWeapon
 */

import { createHangarWarRng } from './rng';
import type { HangarState } from './types';
import {
  HANGAR_CATALOGUE,
  STARTER_WEAPON_ID,
  isPurchasableEntry,
  type HangarEntry,
  type StartingWeaponDefinition,
} from '../../data/hangarCatalogue';

/**
 * The draw pool: every **purchasable ring-1 weapon** in the catalogue, in
 * catalogue order.
 *
 * `spread` itself is eligible (it is a purchasable ring-1 weapon), so a fresh
 * war can still start with the Spread Cannon by chance; "randomised" does not
 * mean "never spread". Grant-only entries (`GRANT_ONLY_MIN_RING`) and every
 * non-weapon kind are excluded, so a special-mission reward or a hull/power-up
 * can never be drawn as the starter.
 *
 * @param catalogue — the unlock tree (defaults to the shipped catalogue).
 * @returns the eligible weapon entries, in catalogue order.
 */
export function starterWeaponPool(
  catalogue: readonly HangarEntry[] = HANGAR_CATALOGUE,
): StartingWeaponDefinition[] {
  return catalogue.filter(
    (entry): entry is StartingWeaponDefinition =>
      entry.kind === 'weapon' &&
      entry.minRing <= 1 &&
      isPurchasableEntry(entry),
  );
}

/**
 * Draws the war's starter weapon id from the seed.
 *
 * Pure and total: the draw is the seeded hangar-war stream's
 * `pick` over {@link starterWeaponPool}, so the same seed always yields the
 * same id and independent calls (fresh catalogue copies) agree. An empty pool
 * falls back to the legacy `STARTER_WEAPON_ID`, so a degenerate catalogue still
 * yields a flyable, owned starter rather than throwing.
 *
 * @param seed — the war seed (any finite number; the stream normalises it).
 * @param catalogue — the unlock tree (defaults to the shipped catalogue).
 * @returns the drawn starter weapon id.
 */
export function drawStarterWeaponId(
  seed: number,
  catalogue: readonly HangarEntry[] = HANGAR_CATALOGUE,
): string {
  const rng = createHangarWarRng(seed);
  return rng.pick(starterWeaponPool(catalogue))?.id ?? STARTER_WEAPON_ID;
}

/**
 * The war's starter weapon id: the recorded per-war starter when present and a
 * known catalogue weapon, else the legacy `STARTER_WEAPON_ID` (`spread`).
 *
 * Field-presence migration: a save written before `HangarState.starterWeaponId`
 * landed carries no field and resolves to `spread` (its stored starter), while
 * a corrupt/unknown value degrades to the same fallback rather than throwing —
 * so the fleet can never be left without a free, owned weapon.
 *
 * @param hangar — the persistent hangar (read only).
 * @param catalogue — the unlock tree (defaults to the shipped catalogue).
 * @returns the starter weapon id for this war.
 */
export function resolveStarterWeaponId(
  hangar: Pick<HangarState, 'starterWeaponId'>,
  catalogue: readonly HangarEntry[] = HANGAR_CATALOGUE,
): string {
  const recorded = hangar.starterWeaponId;
  if (typeof recorded === 'string' && recorded.trim() !== '') {
    const id = recorded.trim();
    const known = catalogue.some(
      (entry) => entry.kind === 'weapon' && entry.id === id,
    );
    if (known) return id;
  }
  return STARTER_WEAPON_ID;
}
