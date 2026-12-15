/**
 * Docs guard for the two complementary lists and the weapon scrap-and-refund
 * rule (parent AH-0MXB0G6V4002V0Z4, AC9; docs child AH-0MXB2CE700006GH7).
 *
 * The hangar's right-hand deployment selector presents the equipped kit
 * (`LOADOUT`) and the owned-but-unequipped kit (`BUILD`) as two complementary
 * lists over hulls, starting weapons, power-ups and modifiers, and unequipping a
 * fitted weapon is a **scrap** that credits the price actually paid for that
 * build. This guard pins those player-facing rules in the canonical surfaces —
 * the GDD §8.1 plan/economy section and its two-list presentation paragraph,
 * the GDD §8.2 hangar-and-its-economy section, the README's `HangarScene`
 * bullet and the `GymHangar` row of `docs/GYM_PARITY.md` — so the prose cannot
 * silently drift back to the retired `EQUIP` heading, the retired
 * `Nothing to equip — …` hint or the superseded "unequipping refunds nothing"
 * claim (parent assumption A2, superseded for weapons by AC4).
 *
 * Like the sibling docs guards (`hangarSlotDocs.test.ts`,
 * `consumptionDocs.test.ts`, …), this is a deliberate docs grep: it asserts the
 * canonical documentation (the AC), not runtime behaviour. The runtime rule is
 * covered by `equipPricing.test.ts`, `hangarScreen.*.test.ts` and
 * `GymHangar.test.ts`. `CHANGELOG.md` is deliberately absent — the ship skill's
 * release pipeline owns it and keeps its historical entries.
 *
 * UK English throughout, per the project convention.
 */

import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const ROOT = process.cwd();

const read = (relativePath: string): string => {
  const file = path.resolve(ROOT, relativePath);
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
};

const GDD = read('docs/Game Design Document.md');
const README = read('README.md');
const GYM_PARITY = read('docs/GYM_PARITY.md');
const BALANCING = read('docs/BALANCING.md');
const HANGAR_ECONOMY = read('src/core/hangarWar/hangarEconomy.ts');

/** A `####` subsection of the GDD, from its heading to the next `####`. */
function gddSubsection(gdd: string, heading: string): string {
  const start = gdd.indexOf(heading);
  expect(start, `the GDD has the ${heading} subsection`).toBeGreaterThan(-1);
  const end = gdd.indexOf('\n#### ', start + 1);
  return gdd.slice(start, end === -1 ? undefined : end);
}

/** The README's `HangarScene` bullet (the hangar's user-facing description). */
function readmeHangarBullet(readme: string): string {
  const start = readme.indexOf('- `HangarScene` —');
  expect(start, 'the README has a HangarScene bullet').toBeGreaterThan(-1);
  const end = readme.indexOf('\n\n', start + 1);
  return readme.slice(start, end === -1 ? undefined : end);
}

/** The `GymHangar` matrix row of `docs/GYM_PARITY.md`. */
function gymParityHangarRow(parity: string): string {
  const start = parity.indexOf('| `GymHangar` |');
  expect(start, 'docs/GYM_PARITY.md has a GymHangar matrix row').toBeGreaterThan(-1);
  const end = parity.indexOf('\n', start);
  return parity.slice(start, end === -1 ? undefined : end);
}

describe('the LOADOUT/BUILD two-list model and weapon scrap refund are documented (AH-0MXB2CE700006GH7)', () => {
  const plansSection = gddSubsection(GDD, '#### Plans, per-sortie equip and upgrades');
  const hangarEconomySection = gddSubsection(GDD, '#### The hangar and its economy');

  it('GDD §8.1 describes LOADOUT vs BUILD and the BUILD heading and hint', () => {
    expect(plansSection).toMatch(/`LOADOUT`/);
    expect(plansSection).toMatch(/`BUILD`/);
    expect(plansSection).toMatch(/owned-but-unequipped|owned but unequipped/i);
    expect(plansSection).toContain('Nothing to build — purchase plans on the left');
    // The retired heading and hint must not come back.
    expect(plansSection).not.toMatch(/`EQUIP`/);
    expect(plansSection).not.toContain('Nothing to equip');
  });

  it('GDD §8.1 records the scrap-and-refund rule and never "refunds nothing"', () => {
    expect(plansSection).toMatch(/scraps? its build/i);
    expect(plansSection).toMatch(/price\s+actually\s+paid/i);
    expect(plansSection).toMatch(/`0`\s+for a starter/i);
    expect(plansSection).toMatch(/plan and (every bought level|its bought level)/i);
    expect(plansSection).toMatch(/never returns more minerals than it cost/i);
    expect(plansSection).not.toMatch(/refunds? nothing/i);
  });

  it('GDD §8.2 records the two lists and the scrap refund in the ring economy', () => {
    expect(hangarEconomySection).toMatch(/`LOADOUT`/);
    expect(hangarEconomySection).toMatch(/`BUILD`/);
    expect(hangarEconomySection).toMatch(/scrap/i);
    expect(hangarEconomySection).toMatch(/refunds? `0`|refund `0`/i);
    expect(hangarEconomySection).toContain(
      'Nothing to build — purchase plans on the left',
    );
  });

  it('the README HangarScene bullet describes the two lists and the refund', () => {
    const bullet = readmeHangarBullet(README);
    expect(bullet).toMatch(/`LOADOUT` list/);
    expect(bullet).toMatch(/`BUILD` list/);
    expect(bullet).toContain('Nothing to build — purchase plans on the left');
    expect(bullet).toMatch(/scraps its build and returns the price/i);
    expect(bullet).not.toContain('Nothing to equip');
  });

  it('docs/GYM_PARITY.md records the gym rendering the same two lists and refund state', () => {
    const row = gymParityHangarRow(GYM_PARITY);
    expect(row).toMatch(/`LOADOUT`/);
    expect(row).toMatch(/`BUILD`/);
    expect(row).toContain('scraps its build and returns the price');
    expect(row).toContain('parent AH-0MXB0G6V4002V0Z4 AC4');
  });

  it('no canonical documentation still says unequipping a weapon refunds nothing', () => {
    const docsDir = path.resolve(ROOT, 'docs');
    const docFiles = fs
      .readdirSync(docsDir)
      .filter((file) => file.endsWith('.md'))
      .map((file) => [`docs/${file}`, read(`docs/${file}`)] as const);
    const surfaces: ReadonlyArray<readonly [string, string]> = [
      ['README.md', README],
      ...docFiles,
    ];
    const retired = /unequip\w*[^.]{0,120}\brefunds?\s+nothing\b/i;
    for (const [name, text] of surfaces) {
      expect(text, `${name} still describes unequipping as refunding nothing`).not.toMatch(
        retired,
      );
    }
  });

  it('the shared economy comment documents the refund, not a no-refund rule', () => {
    expect(HANGAR_ECONOMY).toMatch(/scraps? (a|the)? ?fitted weapon's build/i);
    expect(HANGAR_ECONOMY).toMatch(/crediting exactly the price paid/i);
    expect(HANGAR_ECONOMY).not.toMatch(/no refund/i);
  });

  it('docs/BALANCING.md names the paid shop by its shipped BUILD heading', () => {
    expect(BALANCING).toMatch(/paid\s+`BUILD`/);
    expect(BALANCING).not.toMatch(/paid\s+`EQUIP`/);
  });
});
