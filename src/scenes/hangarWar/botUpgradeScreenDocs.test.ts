/**
 * Docs guard: the laid-out bot-upgrade screen is documented (AH-0MXGI0S79008N6ZO).
 *
 * The held-hex `UPGRADE DEFENCES` screen was rebuilt in the hangar's framed
 * design language (parent AH-0MXG6O7RE0003O0V). Four passages describe that
 * screen, and this guard keeps them on the same shipped facts:
 *
 * - the `botUpgradeScreen.ts` module JSDoc;
 * - the `README.md` `BotUpgradeScene` bullet;
 * - the bot-upgrade notes of `docs/GYM_PARITY.md`;
 * - Candidate D's *Strengthen a hex's defence* section of
 *   `docs/OUTER_LOOP_CANDIDATES.md`.
 *
 * Like the sibling docs guards (`hangarWeaponDetailDocs.test.ts`,
 * `counterPushDocs.test.ts`), this is a deliberate docs grep: structure and
 * required terms only, never prose wording. The section set and headings are
 * cross-checked against the shipped constants, so a renamed panel cannot leave
 * the docs describing a screen that no longer exists. It also asserts the two
 * claims the change must not weaken: the screen is game-only (a gym renders the
 * same model/renderer read-only) and every verdict/price/level/purchase still
 * comes from the pure `botUpgrade` module through `buyBotUpgrade` + the
 * versioned `ai_hell_hangar_war` payload.
 */

import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

import {
  BOT_UPGRADE_ACTIONS_HEADING,
  BOT_UPGRADE_DETAIL_HEADING,
  BOT_UPGRADE_INTEL_HEADING,
  BOT_UPGRADE_SECTION_RECTS,
  BOT_UPGRADE_SEND_HEADING,
  BOT_UPGRADE_SHIP_HEADING,
} from './botUpgradeScreen';

const read = (relativePath: string): string =>
  fs.readFileSync(path.resolve(process.cwd(), relativePath), 'utf8');

const README = read('README.md');
const GYM_PARITY = read('docs/GYM_PARITY.md');
const OUTER_LOOP = read('docs/OUTER_LOOP_CANDIDATES.md');
const SCREEN_MODULE = read('src/scenes/hangarWar/botUpgradeScreen.ts');

/** The module-level JSDoc block of a source file (up to its `@module` tag). */
function moduleJsdoc(source: string): string {
  const start = source.indexOf('/**');
  const tag = source.indexOf('@module');
  if (start < 0 || tag < 0) return '';
  const close = source.indexOf('*/', tag);
  return close < 0 ? source.slice(start) : source.slice(start, close);
}

/** The README's `BotUpgradeScene` bullet, read up to the next bullet. */
function readmeBotUpgradeBullet(readme: string): string {
  const start = readme.indexOf('- `BotUpgradeScene` —');
  expect(start, 'the README has a BotUpgradeScene bullet').toBeGreaterThan(-1);
  const next = readme.indexOf('\n- `', start + 1);
  return next < 0 ? readme.slice(start) : readme.slice(start, next);
}

/** Every `docs/GYM_PARITY.md` bot-upgrade note row (control surface + layout). */
function gymParityBotUpgradeNotes(text: string): string {
  return text
    .split('\n')
    .filter((line) => line.startsWith('| Bot-upgrade '))
    .join('\n');
}

/** Candidate D's body, up to the next level-2 heading. */
function candidateDSection(text: string): string {
  const start = text.indexOf('## Candidate D');
  if (start < 0) return '';
  const next = text.indexOf('\n## ', start + 1);
  return next < 0 ? text.slice(start) : text.slice(start, next);
}

/** The five headings the shipped registry renders, in reading order. */
const SHIPPED_HEADINGS = [
  BOT_UPGRADE_INTEL_HEADING,
  BOT_UPGRADE_SEND_HEADING,
  BOT_UPGRADE_DETAIL_HEADING,
  BOT_UPGRADE_SHIP_HEADING,
  BOT_UPGRADE_ACTIONS_HEADING,
];

/** Describes the shipped section set, rect table and shared helpers. */
function expectLayoutPassage(passage: string): void {
  for (const heading of SHIPPED_HEADINGS) {
    expect(passage, `names the shipped ${heading} panel`).toContain(heading);
  }
  expect(passage).toContain('BOT_UPGRADE_SECTION_RECTS');
  expect(passage).toContain('sectionPanel');
  expect(passage).toContain('hangarWindowMax');
  expect(passage).toMatch(/read-only/i);
  expect(passage).toContain('HANGAR_SECTION_RECTS');
}

describe('the shipped constants are the documented section set (AH-0MXGI0S79008N6ZO)', () => {
  it('renders the five documented headings, in reading order', () => {
    expect(SHIPPED_HEADINGS).toEqual([
      'HEX INTEL',
      'SEND AN UPGRADE',
      'OPTION DETAIL',
      'SHIP LOADOUT',
      'ACTIONS',
    ]);
  });

  it('publishes exactly those five rect-table keys', () => {
    expect(Object.keys(BOT_UPGRADE_SECTION_RECTS)).toEqual([
      'hex-intel',
      'send',
      'detail',
      'ship',
      'actions',
    ]);
  });
});

describe('the botUpgradeScreen.ts module JSDoc describes the laid-out screen (AH-0MXGI0S79008N6ZO)', () => {
  const jsdoc = moduleJsdoc(SCREEN_MODULE);

  it('names the four panels, the single rect table and the shared helpers', () => {
    expectLayoutPassage(jsdoc);
    expect(jsdoc).toContain('buildBotUpgradeSections');
  });

  it('documents the reserved purchase-message region', () => {
    expect(jsdoc).toContain('BOT_UPGRADE_MESSAGE_RECT');
    expect(jsdoc).toMatch(/never moves a catalogue row/i);
  });

  it('keeps the purchase on the pure module and the versioned payload', () => {
    expect(jsdoc).toContain('buyBotUpgrade');
    expect(jsdoc).toContain('ai_hell_hangar_war');
  });
});

describe('the README BotUpgradeScene bullet describes the laid-out screen (AH-0MXGI0S79008N6ZO)', () => {
  const bullet = readmeBotUpgradeBullet(README);

  it('names the four panels, the single rect table and the shared helpers', () => {
    expectLayoutPassage(bullet);
  });

  it('states the catalogue scrolls and the focused row has a detail panel', () => {
    expect(bullet).toMatch(/scroll/i);
    expect(bullet).toMatch(/OPTION DETAIL/);
    expect(bullet).toMatch(/never shifts the list/i);
  });

  it('keeps the verdict/price/level and purchase claims', () => {
    expect(bullet).toContain('src/core/hangarWar/botUpgrade.ts');
    expect(bullet).toContain('buyBotUpgrade');
    expect(bullet).toContain('ai_hell_hangar_war');
  });
});

describe('docs/GYM_PARITY.md records the bot-upgrade layout (AH-0MXGI0S79008N6ZO)', () => {
  const notes = gymParityBotUpgradeNotes(GYM_PARITY);

  it('names the layout item and the four panels', () => {
    expect(notes).toContain('AH-0MXGI0S79008N6ZO');
    expectLayoutPassage(notes);
  });

  it('states the screen is game-only and a gym would render it read-only', () => {
    expect(notes).toMatch(/game-only surface/i);
    expect(notes).toContain('isUpgradeVisible()');
    expect(notes).toContain('buildBotUpgradeScreenModel');
    expect(notes).toContain('renderBotUpgradeScreen');
  });

  it('keeps the pure module and purchase claims', () => {
    expect(notes).toContain('src/core/hangarWar/botUpgrade');
    expect(notes).toContain('buyBotUpgrade');
    expect(notes).toContain('ai_hell_hangar_war');
  });
});

describe("Candidate D's *Strengthen a hex's defence* section describes the laid-out screen (AH-0MXGI0S79008N6ZO)", () => {
  const section = candidateDSection(OUTER_LOOP);

  it('names the four panels, the single rect table and the shared helpers', () => {
    expectLayoutPassage(section);
  });

  it('documents the fixed purchase-message region', () => {
    expect(section).toContain('BOT_UPGRADE_MESSAGE_RECT');
  });

  it('keeps the game-only gym statement and the purchase path', () => {
    expect(section).toMatch(/read-only\s+`?GymHexWar`?|read-only/i);
    expect(section).toContain('buyBotUpgrade');
    expect(section).toContain('ai_hell_hangar_war');
  });
});
