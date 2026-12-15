/**
 * Docs guard for the hangar's shared six-slot trim and the paid `BUILD`
 * refusal (AH-0MXB390SP003VGMN, AC8; docs child AH-0MXC2S719006EYWG; the shop
 * was renamed from `EQUIP` to `BUILD` by parent AH-0MXB0G6V4002V0Z4).
 *
 * The grant path has always trimmed a Hangar War deployment to the six shared
 * loadout slots (`admittedDeploymentDropIds` / `capDropIdsToSlotPool`), but the
 * hangar screen labelled every selected weapon `EQUIPPED` and the paid shop
 * (then `EQUIP`, now `BUILD`) charged for a build the trim would immediately
 * discard. The fix makes
 * the display equal the grant — a trimmed weapon renders a non-actionable
 * `BLOCKED (SLOTS FULL)` row (exactly like a trimmed power-up) and a paid build
 * the trim would discard is refused with the explicit `slots-full` reason and
 * spends nothing.
 *
 * The player-facing contract therefore has to be discoverable in the four
 * canonical surfaces — the GDD §4.4 hangar-deployment paragraph,
 * `docs/BALANCING.md` "The six loadout slots", the `GymHangar` row of
 * `docs/GYM_PARITY.md` and the README's `HangarScene` bullet. This guard fails
 * if any of those statements is removed or weakened, so the prose cannot
 * silently drift back to the pre-fix story ("display and grant disagree").
 *
 * Like the sibling docs guards (`powerUpSlotsDocs.test.ts`,
 * `hangarAutoLoadoutDocs.test.ts` …), this is a deliberate docs grep: it
 * asserts the canonical documentation (the AC), not runtime behaviour. The
 * runtime behaviour is covered by `hangarScreen.test.ts`,
 * `hangarEquipCap.test.ts` and `GymHangar.test.ts`.
 *
 * UK English throughout, per the project convention.
 */

import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const ROOT = process.cwd();
const README_PATH = path.resolve(ROOT, 'README.md');
const GDD_PATH = path.resolve(ROOT, 'docs/Game Design Document.md');
const BALANCING_PATH = path.resolve(ROOT, 'docs/BALANCING.md');
const GYM_PARITY_PATH = path.resolve(ROOT, 'docs/GYM_PARITY.md');

const read = (file: string): string =>
  fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';

/** The README's `HangarScene` bullet (the hangar's user-facing description). */
function readmeHangarBullet(readme: string): string {
  const start = readme.indexOf('- `HangarScene` —');
  expect(start, 'the README has a HangarScene bullet').toBeGreaterThan(-1);
  const end = readme.indexOf('\n\n', start);
  return readme.slice(start, end === -1 ? undefined : end);
}

/** The GDD §4.4 "Loadout slots" subsection (before §4.4.1). */
function gddSlotsSection(gdd: string): string {
  const start = gdd.indexOf('#### Loadout slots');
  expect(start, 'the GDD has a "Loadout slots" subsection').toBeGreaterThan(-1);
  const end = gdd.indexOf('#### 4.4.1', start);
  return gdd.slice(start, end === -1 ? undefined : end);
}

/** The BALANCING section that records the cap (`### The six loadout slots`). */
function balancingSection(balancing: string): string {
  const start = balancing.indexOf('### The six loadout slots');
  expect(start, 'docs/BALANCING.md has a six loadout slots section').toBeGreaterThan(-1);
  const end = balancing.indexOf('\n### ', start + 1);
  return balancing.slice(start, end === -1 ? undefined : end);
}

/** The `GymHangar` matrix row of `docs/GYM_PARITY.md`. */
function gymParityHangarRow(parity: string): string {
  const start = parity.indexOf('| `GymHangar` |');
  expect(start, 'docs/GYM_PARITY.md has a GymHangar matrix row').toBeGreaterThan(-1);
  const end = parity.indexOf('\n', start);
  return parity.slice(start, end === -1 ? undefined : end);
}

describe('the hangar six-slot trim and paid BUILD refusal are documented (AH-0MXB390SP003VGMN)', () => {
  const readme = read(README_PATH);
  const gdd = read(GDD_PATH);
  const balancing = read(BALANCING_PATH);
  const parity = read(GYM_PARITY_PATH);

  it('the README HangarScene bullet records the trimmed LOADOUT rows and the paid refusal', () => {
    const bullet = readmeHangarBullet(readme);
    // The blocked marker the player sees on a trimmed weapon, mirroring a
    // trimmed power-up row.
    expect(bullet).toContain('BLOCKED (SLOTS FULL)');
    // Decided behaviour: only the paid shop is hard-capped (producer decision
    // C) — the free LOADOUT toggle keeps over-selecting.
    // The shop heading is `BUILD` since parent AH-0MXB0G6V4002V0Z4 renamed it.
    expect(bullet).toMatch(/paid\s+(`BUILD`|BUILD)/i);
    expect(bullet).toContain('slots-full');
    // The display-equals-grant promise, so the bullet cannot drift back to a
    // story where the screen and the flown loadout disagree.
    expect(bullet).toMatch(/display(ed)? loadout equals the flown one|trimmed|would discard/i);
  });

  it('the GDD §4.4 records the trim, the blocked row and the paid slots-full refusal', () => {
    const section = gddSlotsSection(gdd);
    expect(section).toContain('BLOCKED (SLOTS FULL)');
    expect(section).toContain('admittedDeploymentDropIds');
    expect(section).toContain('slots-full');
    expect(section).toMatch(/spends\s+\*\*no\*\* minerals|spends no minerals/i);
    // The free toggle keeps its documented over-selection.
    expect(section).toMatch(/over-select/i);
    // The reference names this work item so the decision stays traceable.
    expect(section).toContain('AH-0MXB390SP003VGMN');
  });

  it('docs/BALANCING.md records the blocked row and the paid-shop rule', () => {
    const section = balancingSection(balancing);
    expect(section).toContain('BLOCKED (SLOTS FULL)');
    expect(section).toContain('slots-full');
    expect(section).toMatch(/spends no minerals|no minerals/i);
    expect(section).toContain('AH-0MXB390SP003VGMN');
  });

  it('the docs/GYM_PARITY.md GymHangar row records the read-only blocked rows and refusal', () => {
    const row = gymParityHangarRow(parity);
    expect(row).toContain('BLOCKED (SLOTS FULL)');
    expect(row).toContain('slots-full');
    expect(row).toContain('AH-0MXB390SP003VGMN');
    // The gym renders the one shared model read-only — no divergent copy.
    expect(row).toContain('buildHangarScreenModel');
  });
});
