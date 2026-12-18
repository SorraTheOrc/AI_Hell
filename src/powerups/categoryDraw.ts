/**
 * Hold-full category-draw policy (F6, parent AH-0MXEIDMD40018VSV).
 *
 * On **75 %** of hold-full selections the offered set contains **one weapon
 * from each** of the three drawn categories (`rapid` / `long` / `area`); the
 * remaining **25 %** uses the existing weighted draw unchanged. The guarantee
 * is a selection **policy**, not a second pool: it runs on the candidate list
 * already produced by `buildChoiceCandidates` (so the six-slot gate, the
 * field-pickup-only exclusion and the owned-upgrade base suppression are all
 * respected), weights each draw with the same `choiceCandidateWeight`
 * (owned-upgrade 1.35× bias) and never treats an `exempt` weapon (cannon,
 * rear_guard, broadside) as a category slot.
 *
 * Field drops are deliberately out of scope (producer Q3): `spawner.ts` and
 * `core/rules.ts` keep today's weighting and never import this module.
 *
 * The policy lives once here and is consumed by the shared hold-full strategy
 * (`choice.ts`), so `PlayScene` and every gym draw identically
 * (gym↔game parity, AH-0MUGZDTFX004RBD1). Every draw takes its randomness from
 * an injected RNG, keeping seeded tests deterministic.
 *
 * @module src/powerups/categoryDraw
 */

import { WEAPON_CATALOGUE, type WeaponId } from '../utils/weapons';

/**
 * Share of hold-full selections that use the one-from-each-category
 * guarantee. The remaining 25 % keeps today's weighted draw.
 */
export const CATEGORY_GUARANTEE_RATE = 0.75;

/** The three drawn weapon categories, in stable draw order. */
export const GUARANTEED_WEAPON_CATEGORIES = [
  'rapid',
  'long',
  'area',
] as const;

/** One of the three drawn (non-exempt) weapon categories. */
export type GuaranteedWeaponCategory =
  (typeof GUARANTEED_WEAPON_CATEGORIES)[number];

/** Minimal option shape the category policy reads. */
export interface CategoryDrawCandidate {
  readonly id: string;
  readonly kind: string;
}

/**
 * Whether this selection takes the one-from-each-category branch. Reads the
 * first `rng` draw: values below the rate (0.75) select the guarantee, values
 * at or above it select the legacy weighted draw.
 */
export function shouldUseCategoryGuarantee(
  rng: () => number,
  rate: number = CATEGORY_GUARANTEE_RATE,
): boolean {
  return rng() < rate;
}

/**
 * The guarantee category of a choice option, or `null` when it cannot be a
 * guaranteed slot: power-ups and power-up upgrades are not weapons, and
 * `exempt` weapons (`cannon`, `rear_guard`, `broadside`) are deliberately
 * outside the three families. Both unowned `weapon` entries and owned
 * `weapon-level` upgrades carry their weapon's category.
 */
export function guaranteedCategoryOf(
  option: CategoryDrawCandidate,
): GuaranteedWeaponCategory | null {
  if (option.kind !== 'weapon' && option.kind !== 'weapon-level') return null;
  if (!(option.id in WEAPON_CATALOGUE)) return null;
  const category = WEAPON_CATALOGUE[option.id as WeaponId].category;
  return category === 'exempt' ? null : category;
}

/**
 * Draws `count` distinct options by weighted sampling without replacement:
 * each draw picks an option with probability proportional to `weightOf`, then
 * removes it. Used for the legacy path, for each guaranteed category slot
 * (weighted within its category) and for any slots beyond the three
 * categories.
 */
export function drawWeightedOptions<T extends CategoryDrawCandidate>(
  candidates: readonly T[],
  count: number,
  rng: () => number,
  weightOf: (option: T) => number,
): T[] {
  const remaining = candidates.map((option) => ({
    option,
    weight: weightOf(option),
  }));
  const picked: T[] = [];
  const n = Math.max(0, Math.min(Math.floor(count), remaining.length));
  for (let i = 0; i < n; i++) {
    const total = remaining.reduce((sum, entry) => sum + entry.weight, 0);
    let threshold = rng() * total;
    let index = 0;
    // Advance past each entry's slice of the [0, total) range; the last entry
    // is the fallback (guards against rng() returning exactly 1).
    while (
      index < remaining.length - 1 &&
      threshold >= remaining[index].weight
    ) {
      threshold -= remaining[index].weight;
      index++;
    }
    picked.push(remaining[index].option);
    remaining.splice(index, 1);
  }
  return picked;
}

/**
 * Attempts the one-from-each-category pre-fill: one weighted pick from each of
 * `rapid`, `long` and `area` (in that stable order), then any remaining slots
 * (when `count > 3`) from the leftover candidates with the same weighting.
 *
 * Returns `null` without consuming RNG when the requested count is too small
 * or any category has no eligible candidate (for example because the six-slot
 * gate removed every member of that family) — the caller then falls back to
 * the legacy weighted draw.
 */
export function drawGuaranteedCategories<T extends CategoryDrawCandidate>(
  candidates: readonly T[],
  count: number,
  rng: () => number,
  weightOf: (option: T) => number,
): T[] | null {
  const n = Math.max(0, Math.min(Math.floor(count), candidates.length));
  if (n < GUARANTEED_WEAPON_CATEGORIES.length) return null;

  const buckets = new Map<GuaranteedWeaponCategory, T[]>();
  for (const category of GUARANTEED_WEAPON_CATEGORIES) {
    buckets.set(category, []);
  }
  for (const option of candidates) {
    const category = guaranteedCategoryOf(option);
    if (category !== null) buckets.get(category)!.push(option);
  }
  for (const category of GUARANTEED_WEAPON_CATEGORIES) {
    if (buckets.get(category)!.length === 0) return null;
  }

  const picked: T[] = [];
  const pickedSet = new Set<T>();
  for (const category of GUARANTEED_WEAPON_CATEGORIES) {
    const pick = drawWeightedOptions(
      buckets.get(category)!,
      1,
      rng,
      weightOf,
    )[0]!;
    picked.push(pick);
    pickedSet.add(pick);
  }

  if (picked.length < n) {
    const remaining = candidates.filter((option) => !pickedSet.has(option));
    picked.push(
      ...drawWeightedOptions(remaining, n - picked.length, rng, weightOf),
    );
  }
  return picked;
}

/**
 * The injectable-RNG hold-full entry point: consumes one draw to choose
 * between the 75 % guarantee and the 25 % legacy path. A short draw (fewer
 * than three slots, e.g. `GymLevel`'s single random pick or a weight probe)
 * keeps the legacy policy because it cannot contain one option per category.
 */
export function drawWithCategoryGuarantee<T extends CategoryDrawCandidate>(
  candidates: readonly T[],
  count: number,
  rng: () => number,
  weightOf: (option: T) => number,
  rate: number = CATEGORY_GUARANTEE_RATE,
): T[] {
  const n = Math.max(0, Math.min(Math.floor(count), candidates.length));
  if (n === 0) return [];
  if (
    n >= GUARANTEED_WEAPON_CATEGORIES.length &&
    shouldUseCategoryGuarantee(rng, rate)
  ) {
    const guaranteed = drawGuaranteedCategories(
      candidates,
      n,
      rng,
      weightOf,
    );
    if (guaranteed) return guaranteed;
  }
  return drawWeightedOptions(candidates, n, rng, weightOf);
}
