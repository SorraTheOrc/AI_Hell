/**
 * Docs guard: the hangar weapon tooltip contract is documented
 * (AH-0MX4YDOAX009BQ8C, parent AH-0MX4WT5LB0015OZG AC11).
 *
 * A hangar weapon row explains what the weapon does and — on the purchase side
 * only — what the next upgrade changes. Three surfaces carry that contract: the
 * GDD's *Hangar economy and unlock tree* section (the user-facing documentation
 * that describes the screen), `docs/GYM_PARITY.md` (the `GymHangar` row proves
 * the overlay is shared, never a gym copy) and the module JSDoc of
 * `hangarScreen.ts`.
 *
 * These are deliberate docs greps — structure and required terms only, never
 * prose wording — matching `src/hangarAutoLoadoutDocs.test.ts`. Per AC3 every
 * path the docs name is checked to exist, so a doc can never point at a moved
 * file. The tooltip is stated to be **presentation only** with **no new
 * hand-written weapon copy**, which is AC2.
 */
import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const read = (relativePath: string): string =>
  fs.readFileSync(path.resolve(process.cwd(), relativePath), 'utf8');

const GDD = read('docs/Game Design Document.md');
const GYM_PARITY = read('docs/GYM_PARITY.md');
const HANGAR_SCREEN_MODULE = read('src/scenes/hangarWar/hangarScreen.ts');
const WEAPON_LEVELS = read('src/utils/weaponLevels.ts');
const HANGAR_CATALOGUE = read('src/data/hangarCatalogue.ts');

const exists = (relativePath: string): boolean =>
  fs.existsSync(path.resolve(process.cwd(), relativePath));

/** The module-level JSDoc block of a source file (up to its `@module` tag). */
function moduleJsdoc(source: string): string {
  const start = source.indexOf('/**');
  const tag = source.indexOf('@module');
  if (start < 0 || tag < 0) return '';
  const close = source.indexOf('*/', tag);
  return close < 0 ? source.slice(start) : source.slice(start, close);
}

/**
 * The GDD tooltip blockquote, anchored on its heading and read up to the next
 * authored sub-section — never the whole GDD, so the assertions cannot be
 * satisfied by an unrelated paragraph.
 */
function tooltipSection(): string {
  const anchor = 'A weapon row explains itself in a tooltip before it is bought';
  const start = GDD.indexOf(anchor);
  if (start < 0) return '';
  const next = GDD.indexOf('**Defending-bot skills', start);
  return next < 0 ? GDD.slice(start) : GDD.slice(start, next);
}

describe('the GDD states the weapon tooltip contract (AH-0MX4YDOAX009BQ8C)', () => {
  it('documents a tooltip subsection and names the feature and this doc item', () => {
    const section = tooltipSection();
    expect(section.trim().length).toBeGreaterThan(400);
    expect(section).toContain('AH-0MX4WT5LB0015OZG');
    expect(section).toContain('AH-0MX4YDIGV0047S60');
  });

  it('names the structured model and the two tooltip sides', () => {
    const section = tooltipSection();
    expect(section).toContain('buildHangarWeaponTooltip');
    expect(section).toContain('HangarWeaponTooltipSide');
    expect(section).toMatch(/purchase side/i);
    expect(section).toMatch(/equipped side/i);
  });

  it('states the purchase side shows the next-level delta and the cap', () => {
    const section = tooltipSection();
    expect(section).toMatch(/next level|next-level/i);
    expect(section).toMatch(/from → to/i);
    expect(section).toContain('MAX_PERMANENT_LEVEL');
    expect(section).toMatch(/no further level/i);
  });

  it('states the equipped side describes the current level with no delta or price', () => {
    const section = tooltipSection();
    expect(section).toMatch(/current permanent level/i);
    expect(section).toMatch(/no\b[^]*next-level delta and no price/i);
  });

  it('states no new hand-written weapon copy is introduced (AC2)', () => {
    const section = tooltipSection();
    expect(section).toMatch(/no new hand-written[\s>]*weapon copy is introduced/i);
  });

  it('states the tooltip is presentation only (AC2)', () => {
    const section = tooltipSection();
    expect(section).toMatch(/presentation only/i);
  });
});

describe('docs/GYM_PARITY.md records the shared tooltip overlay (AH-0MX4YDOAX009BQ8C)', () => {
  it('records the weapon tooltip in the provenance table', () => {
    expect(GYM_PARITY).toMatch(/Weapon tooltips recorded by/i);
    expect(GYM_PARITY).toContain('AH-0MX4WT5LB0015OZG');
  });

  it('records the tooltip on the GymHangar row', () => {
    const row = GYM_PARITY
      .split('\n')
      .find((candidate) => candidate.startsWith('| `GymHangar`'));
    expect(row).toBeDefined();
    expect(row).toMatch(/tooltip/i);
    expect(row).toContain('buildHangarWeaponTooltip');
  });
});

describe('the hangarScreen.ts module JSDoc documents the tooltip contract (AH-0MX4YDOAX009BQ8C)', () => {
  it('documents the tooltip, the two sides and the derived-from-catalogue copy', () => {
    const jsdoc = moduleJsdoc(HANGAR_SCREEN_MODULE);
    expect(jsdoc.trim().length).toBeGreaterThan(0);
    expect(jsdoc).toContain('buildHangarWeaponTooltip');
    expect(jsdoc).toContain('HangarWeaponTooltipSide');
    expect(jsdoc).toMatch(/purchase/i);
    expect(jsdoc).toMatch(/equipped/i);
    expect(jsdoc).toContain('WEAPON_UPGRADE_SPECS');
  });

  it('states no new hand-written copy and presentation-only (AC2)', () => {
    const jsdoc = moduleJsdoc(HANGAR_SCREEN_MODULE);
    expect(jsdoc).toMatch(/no new hand-written/i);
    expect(jsdoc).toMatch(/weapon copy/i);
    expect(jsdoc).toMatch(/presentation only/i);
  });
});

describe('every path the tooltip docs name exists (AC3)', () => {
  it.each([
    'src/scenes/hangarWar/hangarScreen.ts',
    'src/data/hangarCatalogue.ts',
    'src/utils/weaponLevels.ts',
    'src/scenes/gym/GymHangar.ts',
    'docs/GYM_PARITY.md',
    'docs/Game Design Document.md',
  ])('path exists: %s', (relativePath) => {
    expect(exists(relativePath)).toBe(true);
  });

  it('names symbols that are actually defined', () => {
    // The model and the two sides live in the screen module.
    expect(HANGAR_SCREEN_MODULE).toContain('export function buildHangarWeaponTooltip');
    expect(HANGAR_SCREEN_MODULE).toContain('export type HangarWeaponTooltipSide');
    expect(HANGAR_SCREEN_MODULE).toContain("'purchase' | 'equipped'");
    // The labels come from the upgrade specs and the copy from the catalogue.
    expect(WEAPON_LEVELS).toContain('export const WEAPON_UPGRADE_SPECS');
    expect(HANGAR_CATALOGUE).toContain('weaponId');
    expect(HANGAR_CATALOGUE).toContain('description');
  });
});
