/**
 * Docs guard for the hangar price ladder and the now-reachable fusions
 * (parent AH-0MWWGFDE1001FW4J, docs child AH-0MWWMIN6L009TKDX).
 *
 * The producer-approved price ladder promoted the eleven formerly grant-only
 * weapons to purchasable, which also makes the three authored weapon-evolution
 * pairings reachable through play (the ring-2 halves `arc`, `mortar` and
 * `options` are now sellable). Three surfaces must describe what shipped:
 *
 * - `README.md` and `docs/BALANCING.md` — the **eleven-row** price ladder with
 *   `minRing`, the authored price and the **derived** weight, plus the rule
 *   that prices are authored, never derived from `weapons.csv` tuning.
 * - `docs/Game Design Document.md` §4.4 — the three curated fusions are
 *   reachable through purchases with `OWNED_EVOLUTION_MIN_LEVEL` unchanged at 2.
 * - `src/utils/weaponEvolutions.ts` — the module header describes the fusions
 *   as reachable, not dead data.
 *
 * Every expected number is derived from the shipped `WEAPON_UNLOCK_ECONOMY`
 * and `purchaseWeight`, so the docs cannot silently disagree with the code
 * (`priceLadderDocs` mirrors the sibling docs guards, e.g.
 * `weaponEvolutionDocs.test.ts`).
 */
import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

import { WEAPON_UNLOCK_ECONOMY } from './data/hangarCatalogue';
import { purchaseWeight } from './core/hangarWar/hangarEconomy';
import type { WeaponId } from './utils/weapons';

const read = (relativePath: string): string =>
  fs.readFileSync(path.resolve(process.cwd(), relativePath), 'utf8');

const README = read('README.md');
const BALANCING = read('docs/BALANCING.md');
const GDD = read('docs/Game Design Document.md');
const EVOLUTIONS_MODULE = read('src/utils/weaponEvolutions.ts');

/** The eleven ids the producer's price ladder promoted to purchasable. */
const LADDER_IDS: readonly WeaponId[] = [
  'dual',
  'rear_guard',
  'shard_swarm',
  'rapid',
  'heavy_slug',
  'options',
  'broadside',
  'mortar',
  'railgun',
  'nova',
  'arc',
];

/** One economy row plus its derived weight. */
function ladderRow(id: WeaponId): {
  readonly minRing: number;
  readonly minerals: number;
  readonly cores: number;
  readonly weight: number;
} {
  const row = WEAPON_UNLOCK_ECONOMY[id];
  expect(row, `WEAPON_UNLOCK_ECONOMY.${id}`).toBeDefined();
  return {
    minRing: row!.minRing,
    minerals: row!.price.minerals,
    cores: row!.price.cores,
    weight: purchaseWeight(row!.price),
  };
}

/**
 * The trimmed cells of the price-ladder table row whose first cell is
 * `\`id\``. The ladder table is located by its `Derived weight` header so an
 * unrelated table (e.g. the weapon-tuning tables) can never be mistaken for
 * it. Returns `null` when the document carries no such row.
 */
function tableRowCells(doc: string, id: WeaponId): string[] | null {
  const lines = doc
    .split('\n')
    // A row may sit inside a blockquote (`> | \`id\` | …`), as in the README.
    .map((line) => line.replace(/^[\s>]+/, ''));
  const header = lines.findIndex((line) => /\|\s*Derived weight\s*\|/i.test(line));
  if (header < 0) return null;
  const row = lines
    .slice(header + 1)
    .find((line) => line.startsWith(`| \`${id}\``));
  return row === undefined ? null : row.split('|').map((cell) => cell.trim());
}

describe('the price ladder is documented with minRing, price and derived weight (AH-0MWWMIN6L009TKDX)', () => {
  it.each([
    ['README.md', README],
    ['docs/BALANCING.md', BALANCING],
  ])('%s carries all eleven rows with minRing, price and the derived weight', (_label, doc) => {
    for (const id of LADDER_IDS) {
      const row = ladderRow(id);
      const cells = tableRowCells(doc, id);
      expect(cells, `missing table row for ${id}`).not.toBeNull();
      // The authored inputs and the derived (never authored) weight.
      expect(cells, `${id} minRing`).toContain(String(row.minRing));
      expect(cells, `${id} price`).toContain(
        `${row.minerals} / ${row.cores}`,
      );
      expect(cells, `${id} derived weight`).toContain(String(row.weight));
    }
  });

  it.each([
    ['README.md', README],
    ['docs/BALANCING.md', BALANCING],
  ])('%s states that prices are authored, never derived from weapons.csv tuning', (_label, doc) => {
    expect(doc).toMatch(/authored/i);
    expect(doc).toMatch(/never derived from[^.\n]*weapons\.csv/i);
  });

  it('BALANCING records the calibration anchors (hardened_plating 180 → hull-3 720)', () => {
    expect(BALANCING).toContain('hardened_plating');
    expect(BALANCING).toContain('hull-3');
    expect(BALANCING).toMatch(/180/);
    expect(BALANCING).toMatch(/720/);
  });
});

describe('the GDD records the fusions as reachable through purchases (AH-0MWWMIN6L009TKDX)', () => {
  it('states the three pairings are reachable through purchases', () => {
    expect(GDD).toMatch(/reachable through purchases/i);
  });

  it('keeps OWNED_EVOLUTION_MIN_LEVEL at 2 (unchanged)', () => {
    expect(GDD).toContain('OWNED_EVOLUTION_MIN_LEVEL');
    expect(GDD).toMatch(/OWNED_EVOLUTION_MIN_LEVEL[^.\n]*\b2\b/);
    expect(GDD).toMatch(/unchanged/i);
  });
});

describe('the weaponEvolutions module header describes reachable, not dead, fusions (AH-0MWWMIN6L009TKDX)', () => {
  it('drops the "no runtime firing effect" dead-data framing', () => {
    expect(EVOLUTIONS_MODULE).not.toMatch(/no runtime firing effect/i);
  });

  it('records that the pairings are reachable through the hangar ladder', () => {
    const headerEnd = EVOLUTIONS_MODULE.indexOf('@module');
    const header = EVOLUTIONS_MODULE.slice(0, headerEnd);
    expect(header).toMatch(/reachable/i);
    expect(header).toMatch(/hangar|purchase/i);
  });
});
