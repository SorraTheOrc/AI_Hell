/**
 * Hold-full category-draw policy (F6, AH-0MXF0K6XG008WR7Z).
 *
 * Pins the shared 75 % one-from-each-category hold-full guarantee, the 25 %
 * legacy weighted fallback, the preserved modifiers (1.35× owned-upgrade
 * weighting, six-slot gate, field-pickup-only exclusion) and the untouched
 * field-drop weighting.
 */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  CATEGORY_GUARANTEE_RATE,
  GUARANTEED_WEAPON_CATEGORIES,
  drawWithCategoryGuarantee,
  guaranteedCategoryOf,
  shouldUseCategoryGuarantee,
} from '../categoryDraw';
import {
  CHOICE_POOL,
  OWNED_UPGRADE_BONUS_WEIGHT,
  buildChoiceCandidates,
  choiceCandidateWeight,
  createRandomChoiceStrategy,
  type ChoiceContext,
  type ChoiceOption,
} from '../choice';
import { DEFAULT_WEAPON_WEIGHT, DEFAULT_RULES } from '../../core/rules';
import { WeightedRandomSpawner } from '../spawner';
import { SLOTS_FULL_EXEMPT_IDS } from '../slots';

/** Deterministic 32-bit PRNG (mulberry32) — reproducible seeded draws. */
function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Returns the supplied RNG values in order, repeating the last one. */
function sequenceRng(values: readonly number[]): () => number {
  let index = 0;
  return () => values[Math.min(index++, values.length - 1)] ?? 0;
}

/**
 * A seeded RNG whose first draw is forced below the guarantee threshold, so
 * every draw takes the guaranteed branch while the per-slot draws stay seeded.
 */
function guaranteedRng(seed: number): () => number {
  const base = mulberry32(seed);
  let first = true;
  return () => {
    if (first) {
      first = false;
      return 0;
    }
    return base();
  };
}

/** The guarantee category of an option (null for power-ups/exempt weapons). */
function categoryOf(option: ChoiceOption) {
  return guaranteedCategoryOf(option);
}

function categoriesOf(options: readonly ChoiceOption[]): string[] {
  return options
    .map((option) => categoryOf(option))
    .filter((category): category is NonNullable<typeof category> => category !== null)
    .sort();
}

describe('category-draw policy (F6, AH-0MXF0K6XG008WR7Z)', () => {
  describe('75 / 25 split', () => {
    it('uses a 75 % guarantee rate over the three drawn categories only', () => {
      expect(CATEGORY_GUARANTEE_RATE).toBe(0.75);
      expect(GUARANTEED_WEAPON_CATEGORIES).toEqual(['rapid', 'long', 'area']);
      expect(GUARANTEED_WEAPON_CATEGORIES).not.toContain('exempt');
    });

    it('takes the deterministic split at the 0.75 boundary', () => {
      expect(shouldUseCategoryGuarantee(() => 0)).toBe(true);
      expect(shouldUseCategoryGuarantee(() => 0.749999)).toBe(true);
      expect(shouldUseCategoryGuarantee(() => 0.75)).toBe(false);
      expect(shouldUseCategoryGuarantee(() => 0.999999)).toBe(false);
    });

    it('is deterministic from the injected rng: < 0.75 guarantees one per category', () => {
      const candidates = buildChoiceCandidates(CHOICE_POOL, {
        weaponLevels: [],
        powerUpLevels: [],
      });
      const options = drawWithCategoryGuarantee(
        candidates,
        3,
        sequenceRng([0.7499, 0, 0, 0]),
        choiceCandidateWeight,
      );
      expect(options).toHaveLength(3);
      expect(categoriesOf(options)).toEqual(['area', 'long', 'rapid']);
      // Each guaranteed category slot picks the first weighted candidate of
      // that category (rng 0): one per bucket, never two from one family.
      for (const category of GUARANTEED_WEAPON_CATEGORIES) {
        const first = candidates.find(
          (option) => guaranteedCategoryOf(option) === category,
        )!;
        expect(options.map((o) => o.id)).toContain(first.id);
      }
    });

    it('is deterministic from the injected rng: >= 0.75 takes the legacy weighted draw', () => {
      const candidates = buildChoiceCandidates(CHOICE_POOL, {
        weaponLevels: [],
        powerUpLevels: [],
      });
      // First draw 0.75 declines the guarantee; the three zero draws then
      // reproduce today's weighted draw (first remaining candidate each pick).
      const options = drawWithCategoryGuarantee(
        candidates,
        3,
        sequenceRng([0.75, 0, 0, 0]),
        choiceCandidateWeight,
      );
      expect(options.map((o) => o.id)).toEqual(
        candidates.slice(0, 3).map((o) => o.id),
      );
    });

    it('splits ~75/25 across seeded draws and guarantees one per category on every guarantee roll', () => {
      const strategy = createRandomChoiceStrategy();
      const context: ChoiceContext = {
        weaponLevels: [],
        powerUpLevels: [],
      };
      const draws = 5000;
      let guaranteed = 0;
      let legacy = 0;

      for (let seed = 1; seed <= draws; seed += 1) {
        const base = mulberry32(seed);
        let firstRoll: number | undefined;
        const rng = (): number => {
          const value = base();
          if (firstRoll === undefined) firstRoll = value;
          return value;
        };
        const options = strategy.choose(3, rng, context);
        expect(options, `seed ${seed}`).toHaveLength(3);

        if (firstRoll! < CATEGORY_GUARANTEE_RATE) {
          guaranteed += 1;
          expect(categoriesOf(options), `seed ${seed}`).toEqual([
            'area',
            'long',
            'rapid',
          ]);
          for (const option of options) {
            expect(
              option.kind === 'weapon' || option.kind === 'weapon-level',
              `seed ${seed} (${option.id})`,
            ).toBe(true);
          }
        } else {
          legacy += 1;
        }
      }

      expect(guaranteed / draws).toBeGreaterThan(0.72);
      expect(guaranteed / draws).toBeLessThan(0.78);
      expect(legacy / draws).toBeGreaterThan(0.22);
      expect(legacy / draws).toBeLessThan(0.28);
      expect(guaranteed + legacy).toBe(draws);
    });
  });

  describe('category membership and exclusions', () => {
    it('maps weapon and weapon-level options to their category, never exempt or power-ups', () => {
      expect(
        guaranteedCategoryOf({ id: 'spread', kind: 'weapon' }),
      ).toBe('rapid');
      expect(
        guaranteedCategoryOf({ id: 'spread', kind: 'weapon-level' }),
      ).toBe('rapid');
      expect(
        guaranteedCategoryOf({ id: 'wave_laser', kind: 'weapon' }),
      ).toBe('long');
      expect(
        guaranteedCategoryOf({ id: 'nova', kind: 'weapon-level' }),
      ).toBe('area');
      for (const exempt of ['cannon', 'rear_guard', 'broadside']) {
        expect(
          guaranteedCategoryOf({ id: exempt, kind: 'weapon' }),
          exempt,
        ).toBeNull();
      }
      expect(
        guaranteedCategoryOf({ id: 'shield', kind: 'powerup' }),
      ).toBeNull();
      expect(
        guaranteedCategoryOf({ id: 'shield', kind: 'power-up-level' }),
      ).toBeNull();
    });

    it('never draws an exempt weapon as a guaranteed category slot', () => {
      const strategy = createRandomChoiceStrategy([
        'rear_guard',
        'broadside',
        'spread',
        'wave_laser',
        'nova',
      ]);
      const options = strategy.choose(3, () => 0);
      expect(options.map((o) => o.id)).toEqual(['spread', 'wave_laser', 'nova']);
      expect(options.map((o) => o.id)).not.toContain('rear_guard');
      expect(options.map((o) => o.id)).not.toContain('broadside');
    });

    it('never offers the field-pickup-only Extra Life under the guarantee', () => {
      const strategy = createRandomChoiceStrategy();
      for (let seed = 1; seed <= 200; seed += 1) {
        const options = strategy.choose(
          3,
          guaranteedRng(seed),
          { weaponLevels: [], powerUpLevels: [] },
        );
        expect(options.map((o) => o.id)).not.toContain('extra_life');
      }
    });

    it('degrades to the legacy draw when a category has no eligible candidate', () => {
      const strategy = createRandomChoiceStrategy([
        'spread',
        'wave_laser',
        'rear_guard',
        'shield',
      ]);
      // No area candidate exists, so the guarantee cannot be satisfied; the
      // legacy weighted draw still returns the full three options.
      const options = strategy.choose(3, () => 0);
      expect(options).toHaveLength(3);
      expect(options.map((o) => o.id)).toEqual([
        'spread',
        'wave_laser',
        'rear_guard',
      ]);
    });
  });

  describe('preserved modifiers', () => {
    it('respects the six-slot gate and draws owned level-ups as guaranteed category slots', () => {
      const fullSlots: ChoiceContext = {
        weaponLevels: [
          { id: 'spread', level: 2 },
          { id: 'wave_laser', level: 1 },
          { id: 'nova', level: 1 },
        ],
        powerUpLevels: [
          { id: 'shield', level: 1 },
          { id: 'bomb', level: 1 },
          { id: 'speed_boost', level: 1 },
        ],
      };
      const strategy = createRandomChoiceStrategy();
      const options = strategy.choose(3, () => 0, fullSlots);

      expect(options.map((o) => o.id)).toEqual([
        'spread',
        'wave_laser',
        'nova',
      ]);
      // Every guaranteed option is the owned weapon's level-up (the gate has
      // removed every unowned base pick), so an owned upgrade is never
      // suppressed by the guarantee.
      expect(options.map((o) => o.kind)).toEqual([
        'weapon-level',
        'weapon-level',
        'weapon-level',
      ]);
      expect(options.map((o) => o.level)).toEqual([3, 2, 2]);
    });

    it('never leaks a gated-out base pick when the guarantee falls back at full slots', () => {
      const fullWeapons: ChoiceContext = {
        weaponLevels: [
          { id: 'spread', level: 1 },
          { id: 'dual', level: 1 },
          { id: 'rapid', level: 1 },
          { id: 'wave_laser', level: 1 },
          { id: 'ricochet', level: 1 },
          { id: 'cluster', level: 1 },
        ],
        powerUpLevels: [],
      };
      const allowed = new Set<string>([
        'spread',
        'dual',
        'rapid',
        'wave_laser',
        'ricochet',
        'cluster',
        ...SLOTS_FULL_EXEMPT_IDS.filter((id) => CHOICE_POOL.includes(id)),
      ]);
      const strategy = createRandomChoiceStrategy();
      for (let seed = 1; seed <= 200; seed += 1) {
        const options = strategy.choose(3, guaranteedRng(seed), fullWeapons);
        expect(options).toHaveLength(3);
        for (const option of options) {
          // Owned level-ups plus the catalogue's available-when-full entries.
          expect(allowed.has(option.id), option.id).toBe(true);
        }
      }
    });

    it('applies the 1.35× owned-upgrade weight inside a guaranteed category slot', () => {
      // The rapid bucket holds one owned level-up (spread, 1.35×) and one
      // unowned base weapon (dual, 1.0×); long and area each hold a single
      // candidate. Under the guarantee, rapid must still be weighted 1.35×.
      const pool = ['spread', 'dual', 'wave_laser', 'nova'] as const;
      const context: ChoiceContext = {
        weaponLevels: [{ id: 'spread', level: 1 }],
      };
      const strategy = createRandomChoiceStrategy(pool);
      const draws = 8000;
      let owned = 0;
      let unowned = 0;

      for (let seed = 1; seed <= draws; seed += 1) {
        const options = strategy.choose(3, guaranteedRng(seed), context);
        const rapid = options.find((o) => categoryOf(o) === 'rapid')!;
        expect(rapid).toBeDefined();
        if (rapid.kind === 'weapon-level') owned += 1;
        else unowned += 1;
      }

      expect(owned + unowned).toBe(draws);
      expect(owned).toBeGreaterThan(0);
      expect(unowned).toBeGreaterThan(0);
      const ratio = owned / unowned;
      expect(Math.abs(ratio / OWNED_UPGRADE_BONUS_WEIGHT - 1)).toBeLessThan(
        0.04,
      );
      const probability = owned / draws;
      const expected =
        OWNED_UPGRADE_BONUS_WEIGHT / (1 + OWNED_UPGRADE_BONUS_WEIGHT);
      expect(Math.abs(probability - expected)).toBeLessThan(0.03);
    });

    it('applies the 1.35× owned-upgrade weight to the slots beyond the three categories', () => {
      // Four requested slots: the first three are one per category; the
      // remaining slot is drawn from the leftover candidates with the same
      // weighted policy (owned shield level-up 1.35× vs unowned bomb 1.0×).
      const pool = ['spread', 'wave_laser', 'nova', 'magnet', 'bomb'] as const;
      const context: ChoiceContext = {
        powerUpLevels: [{ id: 'magnet', level: 1 }],
      };
      const strategy = createRandomChoiceStrategy(pool);
      const draws = 8000;
      let owned = 0;
      let unowned = 0;

      for (let seed = 1; seed <= draws; seed += 1) {
        const options = strategy.choose(4, guaranteedRng(seed), context);
        expect(options).toHaveLength(4);
        expect(categoriesOf(options)).toEqual(['area', 'long', 'rapid']);
        const extra = options.find(
          (o) => o.kind === 'power-up-level' || o.id === 'bomb',
        )!;
        if (extra.kind === 'power-up-level') owned += 1;
        else unowned += 1;
      }

      expect(owned + unowned).toBe(draws);
      expect(owned).toBeGreaterThan(0);
      expect(unowned).toBeGreaterThan(0);
      const ratio = owned / unowned;
      expect(Math.abs(ratio / OWNED_UPGRADE_BONUS_WEIGHT - 1)).toBeLessThan(
        0.04,
      );
    });

    it('never drops an owned weapon upgrade out of its category bucket', () => {
      const context: ChoiceContext = {
        weaponLevels: [{ id: 'nova', level: 3 }],
      };
      const candidates = buildChoiceCandidates(CHOICE_POOL, context);
      const areaCandidates = candidates.filter(
        (o) => guaranteedCategoryOf(o) === 'area',
      );
      expect(
        areaCandidates.some(
          (o) => o.id === 'nova' && o.kind === 'weapon-level',
        ),
      ).toBe(true);
      // The unowned base entry is suppressed (offered once, as the level-up),
      // and the guaranteed area slot can never pick the base duplicate.
      expect(
        areaCandidates.some((o) => o.id === 'nova' && o.kind === 'weapon'),
      ).toBe(false);
    });
  });

  describe('field drops stay on today\'s weighting', () => {
    it('leaves the shared field-drop weights untouched', () => {
      expect(DEFAULT_WEAPON_WEIGHT).toBe(2);
      for (const id of Object.keys(DEFAULT_RULES.weaponWeights) as (keyof typeof DEFAULT_RULES.weaponWeights)[]) {
        expect(DEFAULT_RULES.weaponWeights[id], id).toBe(DEFAULT_WEAPON_WEIGHT);
      }
    });

    it('does not impose the category guarantee on the shared field-drop spawner', () => {
      // Equal-weight field drops stay uniform across one weapon per category:
      // no one-from-each constraint is applied outside the hold-full choice.
      const spawner = new WeightedRandomSpawner(
        ['spread', 'wave_laser', 'nova'],
        mulberry32(99),
      );
      const counts = new Map<string, number>();
      const draws = 3000;
      for (let i = 0; i < draws; i += 1) {
        const id = spawner.next();
        counts.set(id, (counts.get(id) ?? 0) + 1);
      }
      for (const count of counts.values()) {
        expect(Math.abs(count / draws - 1 / 3)).toBeLessThan(0.04);
      }
    });

    it('keeps the field-drop modules free of the hold-full category policy', () => {
      const read = (path: string) =>
        readFileSync(resolve(process.cwd(), path), 'utf8');
      for (const path of ['src/powerups/spawner.ts', 'src/core/rules.ts']) {
        const source = read(path);
        expect(source, path).not.toContain('categoryDraw');
        expect(source, path).not.toContain('CATEGORY_GUARANTEE');
      }
    });
  });
});
