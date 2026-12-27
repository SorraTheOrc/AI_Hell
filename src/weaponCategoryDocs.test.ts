/**
 * Docs guard for the weapon category model (F7, parent AH-0MXEIDMD40018VSV,
 * AC6).
 *
 * The three drawn categories (`rapid`, `long`, `area` — 5/5/5), the exempt
 * set (`cannon`, `rear_guard`, `broadside`), the two new area weapons (Quake,
 * Depth Charge), the category SFX registers and the 75 % one-from-each hold-full
 * guarantee are authored/shipped in code and data. This guard pins the design
 * and audio docs to that model so the prose cannot drift from the shipped
 * catalogue:
 *
 * - GDD §4.4 carries the category table (every weapon's category, the 5/5/5
 *   balance, the exempt set, the new weapons and the 75 % rule);
 * - `docs/AUDIO_DESIGN_CHAPTER.md` §9 records the three category registers and
 *   the new baked cues;
 * - `docs/AUDIO_TONEFORGE_CUE_MAPPING.md` records the new cues in the cue
 *   table, the recipe table and the register table;
 * - `docs/GYM_PARITY.md` records the shared category policy and its launchers.
 */
import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

import {
  AOE_RADII,
  WEAPON_CATEGORY_REGISTERS,
  WEAPON_CATEGORY_WEAPONS,
  type WeaponCategory,
} from './utils/weapons';

const read = (relativePath: string): string =>
  fs.readFileSync(path.resolve(process.cwd(), relativePath), 'utf8');

const GDD = read('docs/Game Design Document.md');
const AUDIO_CHAPTER = read('docs/AUDIO_DESIGN_CHAPTER.md');
const CUE_MAPPING = read('docs/AUDIO_TONEFORGE_CUE_MAPPING.md');
const GYM_PARITY = read('docs/GYM_PARITY.md');

const CATEGORIES: readonly WeaponCategory[] = [
  'rapid',
  'long',
  'area',
  'exempt',
];

/** Slice `source` from `start` heading up to the first `end` marker. */
function slice(source: string, start: string, end: string): string {
  const from = source.indexOf(start);
  expect(from, `missing start marker ${JSON.stringify(start)}`).toBeGreaterThan(
    -1,
  );
  const to = source.indexOf(end, from + start.length);
  expect(to, `missing end marker ${JSON.stringify(end)}`).toBeGreaterThan(from);
  return source.slice(from, to);
}

/** The markdown table row whose first cell is the bold category name. */
function categoryRow(section: string, category: WeaponCategory): string {
  return (
    section
      .split('\n')
      .find((line) => line.startsWith(`| **${category}** |`)) ?? ''
  );
}

/** Backticked weapon ids in a table row, in order. */
function documentedMembers(row: string): string[] {
  return [...row.matchAll(/`([a-z_]+)`/g)].map((match) => match[1]);
}

const GDD_CATEGORY_SECTION = slice(
  GDD,
  '**Weapon category model',
  '| ID | Name | Effect | Icon Suggestion |',
);
const AUDIO_REGISTER_SECTION = slice(
  AUDIO_CHAPTER,
  '## 9. Weapon category SFX registers',
  '\n---\n',
);
const PARITY_SECTION = slice(
  GYM_PARITY,
  '## Weapon category model parity',
  '## Maintenance contract',
);

describe('GDD §4.4 documents the weapon category model (F7 AC1)', () => {
  it('lists every catalogue weapon under exactly its shipped category', () => {
    for (const category of CATEGORIES) {
      const row = categoryRow(GDD_CATEGORY_SECTION, category);
      expect(row, `GDD missing the ${category} row`).toBeTruthy();
      expect(
        documentedMembers(row).sort(),
        `GDD ${category} members`,
      ).toEqual([...WEAPON_CATEGORY_WEAPONS[category]].sort());
    }
  });

  it('states the 5/5/5 balance and the exact exempt set', () => {
    expect(GDD_CATEGORY_SECTION).toContain(
      'rapid = 5, long = 5, area = 5',
    );
    expect(GDD_CATEGORY_SECTION).toContain(
      '`{cannon, rear_guard, broadside}`',
    );
    expect(WEAPON_CATEGORY_WEAPONS.rapid).toHaveLength(5);
    expect(WEAPON_CATEGORY_WEAPONS.long).toHaveLength(5);
    expect(WEAPON_CATEGORY_WEAPONS.area).toHaveLength(5);
    expect([...WEAPON_CATEGORY_WEAPONS.exempt].sort()).toEqual([
      'broadside',
      'cannon',
      'rear_guard',
    ]);
  });

  it('lists the two new area weapons in the catalogue tables', () => {
    expect(GDD).toContain('| A4 | **Quake** |');
    expect(GDD).toContain('| A5 | **Depth Charge** |');
    expect(GDD_CATEGORY_SECTION).toContain('**Quake**');
    expect(GDD_CATEGORY_SECTION).toContain('**Depth Charge**');
    // The AOE radii are read from the catalogue so a deliberate radius retune
    // (AH-0MXTO6GDK003K79Y raised Quake 40 → 50 px) cannot leave stale prose.
    expect(GDD_CATEGORY_SECTION).toContain(`**${AOE_RADII.quake} px**`);
    expect(GDD_CATEGORY_SECTION).toContain(`**${AOE_RADII.depth_charge} px**`);
  });

  it('records the 75 % one-from-each hold-full guarantee', () => {
    expect(GDD_CATEGORY_SECTION).toContain('**75 %**');
    expect(GDD_CATEGORY_SECTION).toContain('**25 %**');
    expect(GDD_CATEGORY_SECTION).toContain('src/powerups/categoryDraw.ts');
    expect(GDD_CATEGORY_SECTION).toContain('1.35×');
  });

  it('detects a weapon dropped from a documented category row', () => {
    const areaRow = categoryRow(GDD_CATEGORY_SECTION, 'area');
    expect(
      documentedMembers(areaRow.replace('`quake`', '')).sort(),
    ).not.toEqual([...WEAPON_CATEGORY_WEAPONS.area].sort());
  });
});

describe('audio docs record the category registers and new baked cues (F7 AC2)', () => {
  it('AUDIO_DESIGN_CHAPTER §9 maps every category to its register and members', () => {
    for (const category of ['rapid', 'long', 'area'] as const) {
      const row = categoryRow(AUDIO_REGISTER_SECTION, category);
      expect(row, `audio chapter missing the ${category} row`).toBeTruthy();
      expect(
        documentedMembers(row).sort(),
        `audio chapter ${category} members`,
      ).toEqual([...WEAPON_CATEGORY_WEAPONS[category]].sort());
      expect(
        row.toLowerCase(),
        `audio chapter ${category} register`,
      ).toContain(WEAPON_CATEGORY_REGISTERS[category]);
    }
    expect(AUDIO_REGISTER_SECTION).toContain(
      'The **exempt** weapons (`cannon`, `rear_guard`, `broadside`) carry no category',
    );
  });

  it('AUDIO_DESIGN_CHAPTER §9 records the four new baked cues', () => {
    const cues: ReadonlyArray<[string, string, number]> = [
      ['playQuakeFireSound', 'aihell-quake-fire', 32297],
      ['playQuakeImpactSound', 'aihell-quake-impact', 32298],
      ['playDepthChargeFireSound', 'aihell-depth-charge-fire', 32299],
      ['playDepthChargeImpactSound', 'aihell-depth-charge-impact', 32300],
    ];
    for (const [cue, recipe, seed] of cues) {
      expect(AUDIO_REGISTER_SECTION, cue).toContain(`\`${cue}\``);
      expect(AUDIO_REGISTER_SECTION, recipe).toContain(`\`${recipe}\``);
      expect(AUDIO_REGISTER_SECTION, `${recipe} seed`).toContain(`| ${seed} |`);
    }
  });

  it('AUDIO_TONEFORGE_CUE_MAPPING records the new cues in both tables', () => {
    const cues: ReadonlyArray<[string, string, number]> = [
      ['playQuakeFireSound', 'aihell-quake-fire', 32297],
      ['playQuakeImpactSound', 'aihell-quake-impact', 32298],
      ['playDepthChargeFireSound', 'aihell-depth-charge-fire', 32299],
      ['playDepthChargeImpactSound', 'aihell-depth-charge-impact', 32300],
    ];
    for (const [cue, recipe, seed] of cues) {
      expect(CUE_MAPPING, `cue row ${cue}`).toContain(`| \`${cue}\` |`);
      expect(CUE_MAPPING, `recipe row ${recipe}`).toMatch(
        new RegExp(`\\| \`${recipe}\` \\| \`${cue}\`[^\\n]*\\| ${seed} \\|`),
      );
    }
  });

  it('AUDIO_TONEFORGE_CUE_MAPPING records the category register table', () => {
    const registerSection = slice(
      CUE_MAPPING,
      '## Weapon category SFX registers',
      '## Control API and helpers',
    );
    for (const category of ['rapid', 'long', 'area'] as const) {
      const row = categoryRow(registerSection, category);
      expect(row, `cue mapping missing the ${category} register row`).toBeTruthy();
      expect(
        row.toLowerCase(),
        `cue mapping ${category} register`,
      ).toContain(WEAPON_CATEGORY_REGISTERS[category]);
    }
    expect(registerSection).toContain('`playQuakeFireSound`');
    expect(registerSection).toContain('`playDepthChargeFireSound`');
    expect(registerSection).toContain('×0.80');
  });
});

describe('GYM_PARITY documents the shared category policy (F7 AC3)', () => {
  it('records the authored categories, the new area weapons and the 75 % rule', () => {
    expect(PARITY_SECTION).toContain('**5/5/5**');
    expect(PARITY_SECTION).toContain('src/data/weapons.csv');
    expect(PARITY_SECTION).toContain('src/utils/weapons.ts');
    expect(PARITY_SECTION).toContain('**Quake**');
    expect(PARITY_SECTION).toContain('**Depth Charge**');
    expect(PARITY_SECTION).toContain('**75 % one-from-each-category**');
    expect(PARITY_SECTION).toContain('src/powerups/categoryDraw.ts');
  });

  it('names the shared hold-full choice launchers and the unchanged 25 % path', () => {
    for (const launcher of [
      'PlayScene.openMineralChoice',
      'GymFormationScene.openMineralChoice',
      'GymWeaponLeveling.openMineralChoice',
      'GymPowerUpLeveling.openMineralChoice',
    ]) {
      expect(PARITY_SECTION, launcher).toContain(launcher);
    }
    expect(PARITY_SECTION).toContain('25 % legacy draw');
    expect(PARITY_SECTION).toContain('1.35×');
  });
});
