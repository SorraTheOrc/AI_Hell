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

/**
 * Selling the halves makes a fusion **buyable**, never switched on: the
 * resolver fuses only a pairing whose own row was purchased
 * (`hangar.unlockedEvolutions`, AH-0MX4WTJVP009TPT5), so a surface that
 * promises a half-pair fuses on its own contradicts the shipped gate and
 * sends a player looking for a fusion the resolver answers with
 * `not-purchased`.
 *
 * The ladder paragraph is the one place each document explains *why* the
 * halves matter, so it is where the promise can go stale: this guard requires
 * every surface to name the purchased-evolution state and forbids the
 * auto-fuse wording this item shipped before the supersession
 * (AH-0MWWGFDE1001FW4J AC7, audit rejection 2026-12-05).
 */
/**
 * `spread` is the one original row whose price *moved*: it shipped free as
 * the legacy starter and was priced 100 / 1 beside its siblings
 * (AH-0MXBCFMZE008TDVZ) before this ladder extended the tree. A surface that
 * still frames it as a *current* free row contradicts the catalogue, and the
 * fan_escort calibration argument depends on its price too.
 *
 * Deliberately stricter than the ladder-table guard above: that table is read
 * cell-by-cell from the shipped economy, while this catches the surrounding
 * prose, which is where this item's audit rejection (2026-12-15) found the
 * stale "unchanged byte-for-byte (`spread` free, …)" claim.
 */
describe('the ladder docs keep the original four rows in step with the catalogue (AH-0MWWGFDE1001FW4J AC7)', () => {
  const ORIGINAL_IDS: readonly WeaponId[] = [
    'spread',
    'wave_laser',
    'ricochet',
    'cluster',
  ];

  it('prices every original row in docs/BALANCING.md exactly as the catalogue does', () => {
    for (const id of ORIGINAL_IDS) {
      const row = ladderRow(id);
      expect(BALANCING, `${id} price in docs/BALANCING.md`).toContain(
        `\`${id}\` ${row.minerals} / ${row.cores}`,
      );
    }
  });

  it.each([
    ['README.md', README],
    ['docs/BALANCING.md', BALANCING],
    ['docs/Game Design Document.md', GDD],
  ])('%s never presents `spread` as a currently free row', (_label, doc) => {
    // The stale BALANCING phrasings this item shipped before the fix: the
    // "unchanged byte-for-byte (`spread` free, …)" sentence and the
    // fan_escort paragraph's "`spread` half is the free starter".
    expect(doc).not.toMatch(/`spread`\s+free\b/i);
    expect(doc).not.toMatch(/`spread`\s+half is the free\b/i);
  });
});

describe('the ladder docs sell the fusions instead of switching them on (AH-0MWWGFDE1001FW4J AC7)', () => {
  const CATALOGUE = read('src/data/hangarCatalogue.ts');

  const SURFACES: ReadonlyArray<readonly [string, string]> = [
    ['README.md', README],
    ['docs/BALANCING.md', BALANCING],
    ['docs/Game Design Document.md', GDD],
    ['src/data/hangarCatalogue.ts', CATALOGUE],
  ];

  it.each(SURFACES)('%s names the purchased-evolution state', (_label, doc) => {
    expect(doc).toContain('unlockedEvolutions');
  });

  it.each(SURFACES)('%s never claims a half-pair fuses without buying it', (_label, doc) => {
    // The three stale phrasings this item shipped before AH-0MX4WTJVP009TPT5.
    expect(doc).not.toMatch(/purchased-and-upgraded pair now fuses/i);
    expect(doc).not.toMatch(/therefore fuses them in a real run/i);
    expect(doc).not.toMatch(
      /halves that switch the (?:three )?(?:authored )?(?:owned-tier )?fusions on/i,
    );
  });

  it.each([
    ['README.md', README],
    ['docs/BALANCING.md', BALANCING],
  ])('%s states the halves only make the fusion buyable', (_label, doc) => {
    expect(doc).toMatch(/buyable/i);
    expect(doc).toMatch(/EVOLUTION_MIN_HALF_LEVEL/);
  });
});
