/**
 * Docs guard for the pre-emptive counter-push promoted to normative prose
 * (AH-0MWR34V840025HNA, parent AH-0MWL7P5T50030229).
 *
 * The implementation slices have shipped: a queued frontier attack publishes the
 * **origin** it would launch from and the strike-or-hold trade, and a winning
 * deployment at that origin **defuses** it (`HexPendingAttackIntel.originId`,
 * `FrontierTickOptions.deploymentWon`, `FrontierTickRecord.defusals` and the
 * report's `defusalLine`). This guard pins the documents of record to that
 * shipped state so they cannot silently regress to the old "Proposed, not
 * shipped" pointer, or to describing the two shipped siblings as "planned".
 *
 * It follows the sibling docs-grep convention (`weaponEvolutionDocs.test.ts`,
 * `outerLoopCandidatesDocs.test.ts`): it asserts headings, ids and required
 * terms, never prose wording, so the sections stay freely editable.
 *
 * Acceptance criteria validated:
 *
 * - AC1: GDD §8.2 describes the origin panel and the defusal rule as shipped
 *   behaviour and no longer calls the counter-push "Proposed, not shipped".
 * - AC2: the §8.2 prose no longer describes AH-0MWH48IEG00929GQ or
 *   AH-0MWH3A87Z005LLOX as planned, and it references the §8.3 entry and
 *   `docs/OUTER_LOOP_CANDIDATES.md` Candidate D's anti-checklist section.
 * - AC3: `docs/OUTER_LOOP_CANDIDATES.md` Candidate D records the counter-push
 *   as shipped, and the `docs/GYM_PARITY.md` `GymHexWar` row records the origin
 *   panel and the defusal rule.
 * - AC4: the README and `docs/dev/gameplay-capture.md` describe the origin
 *   panel and the defusal rule where they describe the frontier tick.
 * - AC6: the §8.3 entry text is referenced, never rewritten, by this slice.
 */

import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const ROOT = process.cwd();
const GDD_PATH = path.resolve(ROOT, 'docs/Game Design Document.md');
const OUTER_LOOP_PATH = path.resolve(ROOT, 'docs/OUTER_LOOP_CANDIDATES.md');
const GYM_PARITY_PATH = path.resolve(ROOT, 'docs/GYM_PARITY.md');
const README_PATH = path.resolve(ROOT, 'README.md');
const GAMEPLAY_CAPTURE_PATH = path.resolve(ROOT, 'docs/dev/gameplay-capture.md');

/** The parent feature and the two shipped siblings the prose names. */
const PARENT_ID = 'AH-0MWL7P5T50030229';
const REINFORCE_ID = 'AH-0MWH48IEG00929GQ';
const FAIRNESS_ID = 'AH-0MWH3A87Z005LLOX';

const read = (filePath: string): string => fs.readFileSync(filePath, 'utf8');

/** Slices a markdown document between two headings, asserting both exist. */
function slice(doc: string, start: string, end: string): string {
  const from = doc.indexOf(start);
  expect(from, `missing section: ${start}`).toBeGreaterThanOrEqual(0);
  const to = doc.indexOf(end, from + start.length);
  expect(to, `missing section end: ${end}`).toBeGreaterThan(from);
  return doc.slice(from, to);
}

const gdd = read(GDD_PATH);

/**
 * The §8.2 "The defence resolver and the frontier tick" subsection — where the
 * old "Proposed, not shipped" blockquote lived and where the normative prose
 * now sits — up to the next `####` heading.
 */
const counterPushSection = slice(
  gdd,
  '#### The defence resolver and the frontier tick',
  '#### Defending-bot skills',
);

const outerLoop = read(OUTER_LOOP_PATH);

/** Candidate D's body, up to the next level-2 heading. */
const candidateDBody = (() => {
  const heading = '## Candidate D — Hangar War';
  const from = outerLoop.indexOf(heading);
  expect(from, `missing: ${heading}`).toBeGreaterThanOrEqual(0);
  const rest = outerLoop.slice(from + heading.length);
  const next = /\n##\s+/.exec(rest);
  return next ? rest.slice(0, next.index) : rest;
})();

describe('GDD §8.2 promotes the pre-emptive counter-push to normative prose (AH-0MWR34V840025HNA)', () => {
  it('no longer carries the "Proposed, not shipped" pointer (AC1)', () => {
    expect(counterPushSection).not.toMatch(/proposed, not shipped/i);
  });

  it('describes the counter-push as shipped with its work-item id (AC1)', () => {
    expect(counterPushSection).toMatch(/pre-emptive counter-push/i);
    expect(counterPushSection).toMatch(/shipped/i);
    expect(counterPushSection).toContain(PARENT_ID);
  });

  it('documents the origin panel and the strike-or-hold trade (AC1)', () => {
    expect(counterPushSection).toMatch(/origin/i);
    expect(counterPushSection).toMatch(/aggression/i);
    expect(counterPushSection).toMatch(/strike/i);
    expect(counterPushSection).toMatch(/hold/i);
    // The queued attack's origin and the strike-or-hold trade now ride the
    // ring's green incoming arrow and its hover tooltip — the `PENDING ATTACK`
    // text block is gone (AH-0MXCHSUB60010V8J).
    expect(counterPushSection).toMatch(/green incoming\s+arrow/i);
    expect(counterPushSection).toMatch(/tooltip/i);
    expect(counterPushSection).not.toMatch(/PENDING ATTACK:/);
    // The frontier tick telegraphs the wave into the queue, so the green arrow
    // renders in real play (producer answers 2026-12-14).
    expect(counterPushSection).toMatch(/telegraph/i);
    expect(counterPushSection).toMatch(/heldHexes/);
  });

  it('documents the defusal on a win and the loss path (AC1)', () => {
    expect(counterPushSection).toMatch(/defus/i);
    expect(counterPushSection).toMatch(/winning/i);
    expect(counterPushSection).toMatch(/loss/i);
  });

  it('names both shipped siblings without calling them planned (AC2)', () => {
    expect(counterPushSection).toContain(REINFORCE_ID);
    expect(counterPushSection).toContain(FAIRNESS_ID);
    expect(counterPushSection).not.toMatch(/planned/i);
  });

  it('references the §8.3 entry and the Candidate D anti-checklist section (AC2)', () => {
    expect(counterPushSection).toMatch(/§8\.3/);
    expect(counterPushSection).toContain('OUTER_LOOP_CANDIDATES.md');
    expect(counterPushSection).toMatch(/anti-checklist/i);
    expect(counterPushSection).toMatch(/Candidate D/i);
  });

  it('leaves the §8.3 entry to its own work item rather than rewriting it (AC6)', () => {
    // §8.3 remains the recorded backlog entry; the §8.2 prose points at the
    // item that owns its text instead of duplicating it.
    expect(gdd).toMatch(/####\s+Pre-emptive counter-push/i);
    expect(counterPushSection).toContain('AH-0MWL7VOJZ009F5F0');
  });
});

describe('Candidate D records the counter-push as shipped (AH-0MWR34V840025HNA)', () => {
  it('records it in the build status with its work-item id (AC3)', () => {
    const buildStatus = slice(
      candidateDBody,
      '### Build status',
      '### Fantasy / pitch',
    );
    expect(buildStatus).toMatch(/counter-push/i);
    expect(buildStatus).toMatch(/shipped/i);
    expect(buildStatus).toContain(PARENT_ID);
  });

  it('records the origin panel and the defusal rule in the anti-checklist section (AC3)', () => {
    const antiChecklist = slice(
      candidateDBody,
      '### Known-ahead intel and anti-checklist mitigations',
      '### Defending-bot skills',
    );
    expect(antiChecklist).toMatch(/pre-emptive counter-push/i);
    expect(antiChecklist).toContain(PARENT_ID);
    expect(antiChecklist).toMatch(/origin/i);
    expect(antiChecklist).toMatch(/strike-or-hold/i);
  });
});

describe('The GymHexWar parity row records the counter-push (AH-0MWR34V840025HNA)', () => {
  it('names the origin panel, the defusal rule and the control surface (AC3)', () => {
    const row = read(GYM_PARITY_PATH)
      .split('\n')
      .find((line) => line.startsWith('| `GymHexWar` |'));
    expect(row, 'GymHexWar matrix row').toBeDefined();
    expect(row).toContain(PARENT_ID);
    expect(row).toMatch(/origin/i);
    expect(row).toMatch(/defus/i);
    expect(row).toContain('setDeploymentWon');
    expect(row).toMatch(/deploymentWon/);
  });
});

describe('The README describes the shipped origin panel and defusal rule (AH-0MWR34V840025HNA)', () => {
  const readme = read(README_PATH);

  it('names the origin panel and the strike-or-hold trade on the HexMapScene row (AC4)', () => {
    const scene = slice(readme, '- `HexMapScene`', '\n- `BotUpgradeScene`');
    expect(scene).toMatch(/origin/i);
    expect(scene).toMatch(/strike-or-hold trade/i);
    expect(scene).toContain(PARENT_ID);
  });

  it('records the defusal announcement on the HexMapScene row (AC4)', () => {
    const scene = slice(readme, '- `HexMapScene`', '\n- `BotUpgradeScene`');
    expect(scene).toMatch(/defus/i);
    expect(scene).toContain('DEFUSED');
  });
});

describe('The gameplay-capture guide records the counter-push control surface (AH-0MWR34V840025HNA)', () => {
  it('names the deployment-outcome control and the defusal line (AC4)', () => {
    const gameplayCapture = read(GAMEPLAY_CAPTURE_PATH);
    const gymHexWar = slice(
      gameplayCapture,
      '- **`GymHexWar`** — the hex ring.',
      'Both scenes consume the shared capture',
    );
    expect(gymHexWar).toContain(PARENT_ID);
    expect(gymHexWar).toContain('setDeploymentWon');
    expect(gymHexWar).toMatch(/defus/i);
  });
});
