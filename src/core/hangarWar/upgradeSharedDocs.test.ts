/**
 * Docs guard: the shared permanent-upgrade rule (parent AH-0MXNRPS0Y0062M4X).
 *
 * The upgrade architecture lives once in `src/core/hangarWar/upgradeShared.ts`
 * and is consumed by the hangar player path (`hangarEconomy.ts`) and the bot
 * upgrade path (`botUpgrade.ts`). This guard pins the documentation claims the
 * refactor's final item (AH-0MXNVN6530001059) is accountable for:
 *
 * - every module docstring names the shared module and the parent item;
 * - the gym↔game parity matrix records the shared rule and why no gym
 *   divergence is introduced;
 * - the repo-wide duplicate-body guard still pins the shared functions to the
 *   one shared module.
 *
 * Like the sibling `consumptionDocs.test.ts`, this is a deliberate docs grep:
 * it asserts the canonical documentation, not runtime behaviour.
 */

import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const read = (relativePath: string): string =>
  fs.readFileSync(path.resolve(process.cwd(), relativePath), 'utf8');

const UPGRADE_SHARED = read('src/core/hangarWar/upgradeShared.ts');
const HANGAR_ECONOMY = read('src/core/hangarWar/hangarEconomy.ts');
const BOT_UPGRADE = read('src/core/hangarWar/botUpgrade.ts');
const GYM_PARITY = read('docs/GYM_PARITY.md');
const EQUIVALENCE_GUARD = read('src/scenes/core/CombatScene.equivalence.test.ts');

const PARENT = 'AH-0MXNRPS0Y0062M4X';

/** The module docstring block ahead of the first import. */
const moduleDocstring = (source: string): string => {
  const start = source.indexOf('/**');
  const end = source.indexOf('*/', start);
  return start === -1 || end === -1 ? '' : source.slice(start, end + 2);
};

const HANGAR_WAR_SECTION = (() => {
  const start = GYM_PARITY.indexOf('## Hangar War rows');
  const end = GYM_PARITY.indexOf('\n## ', start + 1);
  return start === -1 ? '' : GYM_PARITY.slice(start, end === -1 ? undefined : end);
})();

describe('shared upgrade rule documentation (AH-0MXNRPS0Y0062M4X)', () => {
  it('documents the one shared flow in the shared module docstring', () => {
    const doc = moduleDocstring(UPGRADE_SHARED);
    expect(doc).toContain(PARENT);
    expect(doc).toMatch(/hangar/i);
    expect(doc).toMatch(/bot/i);
  });

  it('names the shared module in the hangar path module docstring', () => {
    const doc = moduleDocstring(HANGAR_ECONOMY);
    expect(doc).toContain('upgradeShared');
    expect(doc).toContain(PARENT);
  });

  it('names the shared module in the bot path module docstring', () => {
    const doc = moduleDocstring(BOT_UPGRADE);
    expect(doc).toContain('upgradeShared');
    expect(doc).toContain(PARENT);
  });

  it('records the shared upgrade rule in the gym parity matrix', () => {
    expect(HANGAR_WAR_SECTION).toContain(PARENT);
    expect(HANGAR_WAR_SECTION).toContain('upgradeShared');
    expect(HANGAR_WAR_SECTION).toMatch(/no gym divergence|no divergence/i);
    // The gym's leave-bot upgrade parity still runs the shipped path.
    expect(HANGAR_WAR_SECTION).toContain('defenderUpgradeBreakdown');
  });

  it('keeps the repo-wide duplicate-body guard pinning the shared functions', () => {
    for (const fn of [
      'upgradePrice',
      'nextLevelPrice',
      'evaluateUpgrade',
      'applyUpgrade',
      'upgradeRowKind',
      'buildUpgradeRow',
    ]) {
      expect(EQUIVALENCE_GUARD).toContain(
        `['${fn}', 'src/core/hangarWar/upgradeShared.ts']`,
      );
    }
  });
});
