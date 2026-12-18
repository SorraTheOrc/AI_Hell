/**
 * Roster balance guards for the weapon catalogue
 * (F2, child AH-0MXF0K5ON00627E1 of epic AH-0MXEIDMD40018VSV).
 *
 * F1 (`AH-0MXF0JVBR00755C7`) made `category` first-class and pinned *which*
 * category each shipped weapon belongs to. This suite pins the **balance** the
 * producer confirmed on top of it:
 *
 * - the three drawn categories are equal — `rapid` 5, `long` 5, `area` 5 — so
 *   the hold-full choice can guarantee one of each (the epic's 75 % rule, F5);
 * - the `exempt` set is exactly `{cannon, rear_guard, broadside}` — the
 *   permanent/positional weapons that never enter the drawn pool;
 * - the four category lists partition the roster: no weapon id is missing from
 *   every category and no id is counted twice.
 *
 * ## Why read the CSV rather than the runtime catalogue
 *
 * The counts are a statement about the *authored data* — designers retune
 * `src/data/weapons.csv` by hand — so the grouping is read from the parsed
 * catalogue (`parseWeaponCatalogue`) rather than from
 * {@link WEAPON_CATEGORY_WEAPONS}, which is itself derived from the runtime
 * catalogue. Deriving the guard from the same value it would be checking would
 * let a guard fallback (a weapon whose CSV row failed validation and fell back
 * to a code default) pass silently; instead the parsed rows are asserted
 * **first** and the runtime lists are asserted to agree with them afterwards.
 *
 * ## Failure diagnostics
 *
 * Every assertion carries a message naming the offending category and the count
 * it found (or the id that was missing/doubled), because "the roster drifted"
 * on its own tells a designer nothing about which row to look at.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { parseWeaponCatalogue } from '../core/csv';
import {
  WEAPON_CATEGORY_IDS,
  WEAPON_CATEGORY_WEAPONS,
  WEAPON_IDS,
  type WeaponCategory,
  type WeaponId,
} from '../utils/weapons';

const DATA_DIR = resolve(__dirname);
const WEAPONS_CSV = readFileSync(resolve(DATA_DIR, 'weapons.csv'), 'utf8');
const PATTERNS_CSV = readFileSync(resolve(DATA_DIR, 'weapon-patterns.csv'), 'utf8');

/** The producer-confirmed roster balance (epic Q2 Option B, 2026-12-08). */
const DRAWN_COUNT = 5;
/** The weapons that are never drawn — the permanent default plus the two positional shots. */
const EXEMPT_SET: readonly WeaponId[] = ['cannon', 'rear_guard', 'broadside'];

/** The categories drawn by the hold-full choice, in {@link WEAPON_CATEGORY_IDS} order. */
const DRAWN_CATEGORIES: readonly WeaponCategory[] = ['rapid', 'long', 'area'];

/** Every weapon id grouped by the `category` cell of `weapons.csv`. */
function groupCsvRowsByCategory(): Record<string, WeaponId[]> {
  const { catalogue, errors } = parseWeaponCatalogue(WEAPONS_CSV, PATTERNS_CSV);

  // A row that fails validation is dropped, which would silently shift a count;
  // the balance guard must never be measured against a partial table.
  expect(errors, `weapons.csv failed to parse: ${errors.join(' | ')}`).toStrictEqual(
    [],
  );

  const grouped: Record<string, WeaponId[]> = {};
  for (const [id, definition] of Object.entries(catalogue)) {
    const members = (grouped[definition.category] ??= []);
    members.push(id as WeaponId);
  }
  return grouped;
}

/** A diagnostic naming the category and the count the guard actually found. */
function countMessage(category: string, found: number): string {
  return (
    `category "${category}" holds ${found} weapon(s) ` +
    `(expected ${DRAWN_COUNT}); the roster has drifted from the confirmed balance`
  );
}

const grouped = groupCsvRowsByCategory();

describe('weapon category counts (AH-0MXF0K5ON00627E1)', () => {
  it('holds five weapons in each of the three drawn categories', () => {
    for (const category of DRAWN_CATEGORIES) {
      const found = grouped[category] ?? [];
      expect(found.length, countMessage(category, found.length)).toBe(DRAWN_COUNT);
    }
  });

  it('holds the three drawn categories equal to one another', () => {
    // The equality is the invariant the hold-full guarantee depends on; the
    // absolute count above catches the case where all three drift together.
    const counts = DRAWN_CATEGORIES.map(
      (category) => grouped[category]?.length ?? 0,
    );

    expect(
      counts,
      `drawn-category counts are not equal: ${DRAWN_CATEGORIES.map(
        (category, index) => `${category}=${counts[index]}`,
      ).join(', ')}`,
    ).toStrictEqual([DRAWN_COUNT, DRAWN_COUNT, DRAWN_COUNT]);
  });

  it('exempts exactly cannon, rear_guard and broadside', () => {
    const found = [...(grouped.exempt ?? [])].sort();
    const expected = [...EXEMPT_SET].sort();
    const extra = found.filter((id) => !expected.includes(id));
    const missing = expected.filter((id) => !found.includes(id));

    expect(found).toStrictEqual(expected);
    // Redundant on a green run, but a failure must name the row a designer has
    // to fix rather than only showing two sorted lists.
    expect(
      {
        extra: extra.length ? `${extra.join(', ')} is/are exempt` : 'none',
        missing: missing.length ? `${missing.join(', ')} is/are not exempt` : 'none',
      },
      'exempt set drift',
    ).toStrictEqual({ extra: 'none', missing: 'none' });
  });

  it('classifies every weapon into exactly one category, with none missing or doubled', () => {
    const seen = new Map<WeaponId, string[]>();
    for (const category of WEAPON_CATEGORY_IDS) {
      for (const id of grouped[category] ?? []) {
        seen.set(id, [...(seen.get(id) ?? []), category]);
      }
    }

    const unclassified = WEAPON_IDS.filter((id) => !seen.has(id));
    const doubled = [...seen].filter(([, categories]) => categories.length !== 1);
    const unknown = [...seen.keys()].filter((id) => !WEAPON_IDS.includes(id));

    expect(
      unclassified,
      `weapon(s) in no category: ${unclassified.join(', ') || 'none'}`,
    ).toStrictEqual([]);
    expect(
      doubled.map(([id, categories]) => `${id} → ${categories.join('+')}`),
      `weapon(s) counted in more than one category: ${doubled.length}`,
    ).toStrictEqual([]);
    expect(
      unknown,
      `weapon id(s) absent from the catalogue: ${unknown.join(', ') || 'none'}`,
    ).toStrictEqual([]);
    expect(seen.size, 'weapons.csv row count').toBe(WEAPON_IDS.length);
  });
});

describe('weapon category lists agree with weapons.csv (AH-0MXF0K5ON00627E1)', () => {
  it('derives the same membership as the authored CSV', () => {
    for (const category of WEAPON_CATEGORY_IDS) {
      const fromCsv = [...(grouped[category] ?? [])].sort();
      const fromRuntime = [...WEAPON_CATEGORY_WEAPONS[category]].sort();

      expect(
        fromRuntime,
        `WEAPON_CATEGORY_WEAPONS.${category} disagrees with weapons.csv`,
      ).toStrictEqual(fromCsv);
    }
  });

  it('partitions the roster, so no weapon is missing from or double-counted across lists', () => {
    const memberships = new Map<WeaponId, WeaponCategory[]>();
    for (const category of WEAPON_CATEGORY_IDS) {
      for (const id of WEAPON_CATEGORY_WEAPONS[category]) {
        memberships.set(id, [...(memberships.get(id) ?? []), category]);
      }
    }

    const doubled = [...memberships].filter(([, categories]) => categories.length !== 1);
    expect(
      doubled.map(([id, categories]) => `${id} → ${categories.join('+')}`),
      `weapon(s) in more than one runtime category list: ${doubled.length}`,
    ).toStrictEqual([]);
    expect([...memberships.keys()].sort()).toStrictEqual(
      [...WEAPON_IDS].sort(),
    );
  });
});